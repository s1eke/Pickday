// 贴纸库的预览图仅用于屏幕显示。导出、分享与编辑仍读取原始图片。
export interface ImageSize {
  w: number
  h: number
}

const MAX_EDGE = 224

export function thumbnailSize(size?: ImageSize): ImageSize | null {
  if (!size || !Number.isFinite(size.w) || !Number.isFinite(size.h) || size.w <= 0 || size.h <= 0) return null
  const scale = MAX_EDGE / Math.max(size.w, size.h)
  if (scale >= 1) return null
  return { w: Math.max(1, Math.round(size.w * scale)), h: Math.max(1, Math.round(size.h * scale)) }
}

async function resize(blob: Blob, { w, h }: ImageSize): Promise<Blob> {
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(blob, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return blob
    ctx.drawImage(bitmap, 0, 0, w, h)
    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((value) => resolve(value ?? blob), 'image/webp', 0.86)
    })
  } catch {
    // WebView 不支持缩放解码、编码失败时仍然展示原图。
    return blob
  } finally {
    bitmap?.close()
  }
}

// 只让少量大图同时解码。排队期间已滚出视口的任务直接跳过。
const waiting: Array<() => void> = []
let running = 0
const MAX_PARALLEL = 3

export async function loadThumbnail(
  read: () => Promise<Blob | null>,
  size: ImageSize,
  wanted: () => boolean,
): Promise<Blob | null> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resume) => waiting.push(resume))
  else running++
  try {
    if (!wanted()) return null
    const blob = await read()
    if (!blob || !wanted()) return null
    if (typeof createImageBitmap !== 'function') return blob
    return await resize(blob, size)
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}
