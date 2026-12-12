/** 逐通道检查空间变化，纯红这类高饱和色块也应该拒识。 */
export function hasColorVariation(rgba: Uint8ClampedArray): boolean {
  const n = rgba.length / 4
  if (n < 2) return false
  for (let c = 0; c < 3; c++) {
    let sum = 0
    let sumSq = 0
    for (let i = c; i < rgba.length; i += 4) {
      const v = rgba[i]
      sum += v
      sumSq += v * v
    }
    // 低阈值仅过滤近似纯色和微小压缩噪声，保留弱对比物体。
    if (sumSq / n - (sum / n) ** 2 >= 9) return true
  }
  return false
}

/** 用完整画面判断，中心取景框可能只覆盖一面墙。 */
export function hasPhotoDetail(photo: HTMLCanvasElement): boolean {
  const preview = document.createElement('canvas')
  preview.width = preview.height = 32
  const ctx = preview.getContext('2d')
  if (!ctx) return true
  ctx.drawImage(photo, 0, 0, 32, 32)
  return hasColorVariation(ctx.getImageData(0, 0, 32, 32).data)
}
