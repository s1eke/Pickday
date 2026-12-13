import { measureMaskBounds, resizeFloatMask } from '../ai/mask-refine'

// 只重采样描边所需的透明度。前景颜色仍由编辑器的局部修边会话维护。
export function prepareMaskOutline(
  mask: Float32Array,
  maskW: number,
  maskH: number,
  photoW: number,
  photoH: number,
) {
  const { hasForeground, box } = measureMaskBounds(mask, maskW, maskH, 0.04)
  if (!hasForeground) return null

  // 沿用 cutout.ts 的主体裁切余量和成品长边。先在原图坐标确定范围，
  // 再从工作蒙版直接插值到目标大小，避免生成整张原图大小的中间层。
  const x = Math.max(0, Math.floor(box.x * photoW / maskW) - 2)
  const y = Math.max(0, Math.floor(box.y * photoH / maskH) - 2)
  const width = Math.min(photoW, Math.ceil((box.x + box.w) * photoW / maskW) + 2) - x
  const height = Math.min(photoH, Math.ceil((box.y + box.h) * photoH / maskH) + 2) - y
  const scale = Math.min(1, 800 / Math.max(width, height))
  const innerW = Math.max(1, Math.round(width * scale))
  const innerH = Math.max(1, Math.round(height * scale))
  const radius = Math.max(5, Math.round(Math.max(innerW, innerH) * 0.024))
  const pad = radius + 3
  const w = innerW + 2 * pad
  const h = innerH + 2 * pad

  const sample = resizeFloatMask(mask, maskW, maskH, innerW, innerH, {
    x: x * maskW / photoW, y: y * maskH / photoH,
    w: width * maskW / photoW, h: height * maskH / photoH,
  })
  const alpha = new Uint8Array(w * h)
  for (let row = 0; row < innerH; row++) {
    const dst = (row + pad) * w + pad
    const src = row * innerW
    for (let col = 0; col < innerW; col++) alpha[dst + col] = Math.round(sample[src + col] * 255)
  }

  // 相对原图的绘制范围（含白边）。舞台和放大镜共用，贴着照片边界的白边允许越界。
  const kx = width / innerW / photoW
  const ky = height / innerH / photoH
  const frame = { x: x / photoW - pad * kx, y: y / photoH - pad * ky, w: w * kx, h: h * ky }
  return { alpha, w, h, radius, frame }
}
