import { photoBlob, type DetailedCutoutResult, type StickerStyle } from '../../ai/cutout'
import { buildZipBlob, readZip } from '../../lib/zip'
import type { CaptureResult, MaskData } from './draft'

export function packMask(res: DetailedCutoutResult): MaskData {
  const alpha = new Uint8Array(res.rawMask.length)
  for (let i = 0; i < alpha.length; i++) alpha[i] = Math.round(Math.min(1, Math.max(0, res.rawMask[i])) * 255)
  return { width: res.maskW, height: res.maskH, ok: res.ok, alpha }
}

export function expandMask(mask: MaskData): Float32Array {
  return Float32Array.from(mask.alpha, (v) => v / 255)
}

export async function packSource(photo: HTMLCanvasElement, result: CaptureResult): Promise<Blob> {
  const jpeg = await photoBlob(photo)
  const { alpha, ...dims } = result.mask
  // 仅在明确选择保留时写入。JPEG 已清除 EXIF，蒙版使用单通道 RLE。
  const runs: number[] = []
  for (let i = 0; i < alpha.length;) {
    const start = i++
    while (i < alpha.length && alpha[i] === alpha[start] && i - start < 255) i++
    runs.push(i - start, alpha[start])
    if (runs.length >= alpha.length) break
  }
  const compressed = runs.length < alpha.length
  return buildZipBlob([
    { name: 'photo.jpg', data: new Uint8Array(await jpeg.arrayBuffer()) },
    { name: 'mask', data: compressed ? new Uint8Array(runs) : alpha },
    { name: 'recipe.json', data: JSON.stringify({ ...dims, compressed, style: result.style, mark: result.mark }) },
  ])
}

export async function unpackSource(source: Blob): Promise<{
  file: Blob; mask: MaskData; style: StickerStyle; mark?: boolean
}> {
  const files = await readZip(source)
  const photo = files.get('photo.jpg')
  const mask = files.get('mask')
  const info = JSON.parse(new TextDecoder().decode(files.get('recipe.json')))
  const { width, height, ok, style, mark } = info
  if (!photo || !mask || ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 1280)
    || !['outline', 'cream', 'stamp', 'clean', 'polaroid'].includes(style)) throw new Error('无法读取编辑素材')
  const alpha = new Uint8Array(width * height)
  if (info.compressed) {
    let pos = 0
    for (let i = 0; i < mask.length; i += 2) {
      const end = pos + mask[i]
      if (end > alpha.length || i + 1 >= mask.length || pos === end) throw new Error('蒙版数据异常')
      alpha.fill(mask[i + 1], pos, end)
      pos = end
    }
    if (pos !== alpha.length) throw new Error('蒙版不完整')
  } else {
    if (mask.length !== alpha.length) throw new Error('蒙版大小不符')
    alpha.set(mask)
  }
  return { file: new Blob([photo.slice()], { type: 'image/jpeg' }), mask: { width, height, alpha, ok: !!ok }, style, mark }
}
