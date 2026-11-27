import { useEffect, useState } from 'react'
import { getBuiltinSvgDataUrl, isBuiltinId } from './builtins'
import { getImage } from './store'

// imgId -> objectURL / dataURL，整个会话内复用
const urlCache = new Map<string, Promise<string | null>>()

export function imageUrl(id: string): Promise<string | null> {
  let p = urlCache.get(id)
  if (!p) {
    if (isBuiltinId(id)) {
      p = Promise.resolve(getBuiltinSvgDataUrl(id))
    } else {
      p = getImage(id).then((b) => (b ? URL.createObjectURL(b) : null))
    }
    urlCache.set(id, p)
  }
  return p
}

/** 刚生成的图片直接登记，省一次读库 */
export function primeImageUrl(id: string, blob: Blob) {
  urlCache.set(id, Promise.resolve(URL.createObjectURL(blob)))
}

export function useImageUrl(id: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (id && isBuiltinId(id) ? getBuiltinSvgDataUrl(id) : null))
  useEffect(() => {
    let alive = true
    if (!id) {
      setUrl(null)
      return
    }
    if (isBuiltinId(id)) {
      const builtinUrl = getBuiltinSvgDataUrl(id)
      urlCache.set(id, Promise.resolve(builtinUrl))
      setUrl(builtinUrl)
      return
    }
    setUrl(null)
    imageUrl(id).then((u) => alive && setUrl(u))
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
          img.onerror = () => {
            elCache.delete(id)
            resolve(null)
          }
          img.src = url
        }),
    )
    elCache.set(id, p)
  }
  return p
}
