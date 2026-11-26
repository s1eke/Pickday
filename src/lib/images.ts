import { useEffect, useState } from 'react'
import { getImage } from './store'

// imgId -> objectURL，整个会话内复用
const urlCache = new Map<string, Promise<string | null>>()

export function imageUrl(id: string): Promise<string | null> {
  let p = urlCache.get(id)
  if (!p) {
    p = getImage(id).then((b) => (b ? URL.createObjectURL(b) : null))
    urlCache.set(id, p)
  }
  return p
}

/** 刚生成的图片直接登记，省一次读库 */
export function primeImageUrl(id: string, blob: Blob) {
  urlCache.set(id, Promise.resolve(URL.createObjectURL(blob)))
}

export function useImageUrl(id: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setUrl(null)
    if (id) imageUrl(id).then((u) => alive && setUrl(u))
    return () => {
      alive = false
    }
  }, [id])
  return url
}

const elCache = new Map<string, Promise<HTMLImageElement | null>>()

/** 给 canvas 导出用的已解码图片 */
export function imageElement(id: string): Promise<HTMLImageElement | null> {
  let p = elCache.get(id)
  if (!p) {
    p = imageUrl(id).then(
      (url) =>
        new Promise<HTMLImageElement | null>((resolve) => {
          if (!url) return resolve(null)
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = () => resolve(null)
          img.src = url
        }),
    )
    elCache.set(id, p)
  }
  return p
}
