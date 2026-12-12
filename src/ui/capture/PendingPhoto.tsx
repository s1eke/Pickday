import { useEffect, useRef } from 'react'

// 先画一张小预览，避免把一批高分辨率相册原片一起挂成 img 常驻内存。
let pending = Promise.resolve()

export function PendingPhoto({ file }: { file: Blob }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let cancelled = false
    const draw = (img: CanvasImageSource, w: number, h: number) => {
      const canvas = ref.current
      if (!canvas || cancelled) return
      const ratio = Math.min(1, 360 / Math.max(w, h))
      canvas.width = Math.max(1, Math.round(w * ratio))
      canvas.height = Math.max(1, Math.round(h * ratio))
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
    }
    pending = pending.then(async () => {
      if (cancelled) return
      try {
        const img = await createImageBitmap(file, { resizeWidth: 300, resizeQuality: 'medium', imageOrientation: 'from-image' })
        try { draw(img, img.width, img.height) } finally { img.close() }
      } catch {
        if (cancelled) return
        const img = new Image()
        const url = URL.createObjectURL(file)
        try {
          img.src = url
          await img.decode()
          draw(img, img.naturalWidth, img.naturalHeight)
        } finally {
          URL.revokeObjectURL(url)
        }
      }
    }).catch(() => undefined) // 无法预览时由正式解码任务提供重试入口。
    return () => { cancelled = true }
  }, [file])
  return <canvas ref={ref} aria-hidden="true" />
}
