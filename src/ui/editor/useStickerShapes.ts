import { useEffect, useState } from 'react'
import { getImage } from '../../lib/store'
import type { Page } from '../../lib/types'
import { readStickerShape, type StickerShape } from './auto-layout'

// 只有预览排版时才读取已有贴纸。连续切换版式可复用同一组轮廓。
export function useStickerShapes(pages: Page[]) {
  const ids = [...new Set(pages.flatMap((p) => p.items.flatMap((it) =>
    it.kind === 'sticker' && !it.imgId.startsWith('builtin:') ? [it.imgId] : [],
  )))].slice(0, 36)
  const key = JSON.stringify(ids)
  const [shapes, setShapes] = useState(() => new Map<string, StickerShape>())
  useEffect(() => {
    let cancelled = false
    const next = new Map<string, StickerShape>()
    void (async () => {
      for (const id of JSON.parse(key) as string[]) {
        if (cancelled) return
        const blob = await getImage(id).catch(() => null)
        const shape = blob && await readStickerShape(blob)
        if (shape) next.set(id, shape)
      }
      if (!cancelled) setShapes(next)
    })()
    return () => { cancelled = true }
  }, [key])
  return shapes
}
