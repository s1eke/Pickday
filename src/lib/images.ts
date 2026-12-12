import { useEffect, useState } from 'react'
import { getBuiltinImageUrl, isBuiltinId } from './builtins'
import { getImage } from './store'
import { loadThumbnail, thumbnailSize, type ImageSize } from './sticker-thumbnail'

export const MAX_IMAGE_CACHE_ENTRIES = 100

export interface ImageCacheStats {
  maxEntries: number
  urlEntries: number
  elEntries: number
  nonBuiltinEntries: number
  evictedCount: number
}

interface UrlEntry {
  url: Promise<string | null>
  users: number
}

// 正在显示或解码的 URL 由使用者持有。只有最后一个使用者释放后才进入闲置 LRU。
// 同一 ID 的预览图和原图分开缓存，内置资源无需回收。
const active = new Map<string, UrlEntry>()
const idle = new Map<string, UrlEntry>()
const builtin = new Map<string, Promise<string | null>>()
const elCache = new Map<string, Promise<HTMLImageElement | null>>()
let maxCacheEntries = MAX_IMAGE_CACHE_ENTRIES
let evictedCount = 0

function revoke(entry: UrlEntry): void {
  void entry.url.then((url) => {
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
  })
}

function trimCaches(): void {
  while (idle.size > maxCacheEntries) {
    const first = idle.entries().next().value
    if (!first) break
    idle.delete(first[0])
    revoke(first[1])
    evictedCount++
  }
  // 导出使用的是解码后的全尺寸图片，避免让它们占满预览图的缓存预算。
  while (elCache.size > Math.min(12, maxCacheEntries)) {
    const id = elCache.keys().next().value
    if (id === undefined) break
    elCache.delete(id)
  }
}

export function configureImageCacheLimit(limit: number): void {
  maxCacheEntries = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 1
  trimCaches()
}

export function getImageCacheStats(): ImageCacheStats {
  const nonBuiltinEntries = idle.size + active.size
  return {
    maxEntries: maxCacheEntries,
    urlEntries: nonBuiltinEntries + builtin.size,
    elEntries: elCache.size,
    nonBuiltinEntries,
    evictedCount,
  }
}

interface ImageLease {
  url: Promise<string | null>
  release: () => void
}

/** 持有图片直到组件卸载或解码完成。释放幂等，旧版本的释放不会影响同名新图片。 */
export function acquireImageUrl(id: string, thumbnail?: ImageSize): ImageLease {
  if (isBuiltinId(id)) {
    const url = builtin.get(id) ?? Promise.resolve(getBuiltinImageUrl(id))
    builtin.set(id, url)
    return { url, release: () => {} }
  }
  const size = thumbnailSize(thumbnail)
  const key = (size ? 'thumb:' : 'full:') + id
  let entry = active.get(key) ?? idle.get(key)
  if (!entry) {
    const source = size
      ? loadThumbnail(() => getImage(id), size, () => !entry || entry.users > 0)
      : getImage(id)
    const url = source.then((blob) => (blob ? URL.createObjectURL(blob) : null)).catch(() => null)
    entry = { url, users: 0 }
    // 读取失败或排队期间已被取消，允许下一次挂载重试。
    void url.then((result) => {
      if (result) return
      if (idle.get(key) === entry) idle.delete(key)
      if (active.get(key) === entry) active.delete(key)
    })
  }
  idle.delete(key)
  active.set(key, entry)
  entry.users++
  let released = false
  return {
    url: entry.url,
    release() {
      if (released) return
      released = true
      if (--entry.users > 0) return
      if (active.get(key) !== entry) {
        revoke(entry)
        return
      }
      active.delete(key)
      idle.set(key, entry)
      trimCaches()
    },
  }
}

/** 一次性读缓存。需要在 DOM 中持有 URL 时应使用 useImageUrl 或 acquireImageUrl。 */
export function imageUrl(id: string): Promise<string | null> {
  const lease = acquireImageUrl(id)
  lease.release()
  return lease.url
}

export function primeImageUrl(id: string, blob: Blob): void {
  evictImageUrl(id)
  if (isBuiltinId(id)) {
    builtin.set(id, Promise.resolve(getBuiltinImageUrl(id)))
    return
  }
  idle.set('full:' + id, { url: Promise.resolve(URL.createObjectURL(blob)), users: 0 })
  trimCaches()
}

/** 删除或替换图片时失效两种尺寸。仍被引用的旧 URL 由最后一个使用者回收。 */
export function evictImageUrl(id: string): void {
  if (!id) return
  builtin.delete(id)
  elCache.delete(id)
  for (const key of ['full:' + id, 'thumb:' + id]) {
    active.delete(key)
    const entry = idle.get(key)
    if (!entry) continue
    idle.delete(key)
    revoke(entry)
  }
}

export function useImageUrl(id: string | undefined, thumbnail?: ImageSize): string | null {
  const [image, setImage] = useState<{ key: string; url: string | null } | null>(null)
  const w = thumbnail?.w
  const h = thumbnail?.h
  const key = `${id}@${w}x${h}`
  useEffect(() => {
    if (!id || isBuiltinId(id)) {
      setImage(null)
      return
    }
    const lease = acquireImageUrl(id, w && h ? { w, h } : undefined)
    let mounted = true
    void lease.url.then((url) => {
      if (mounted) setImage({ key, url })
    })
    return () => {
      mounted = false
      lease.release()
    }
  }, [id, w, h, key])
  if (!id) return null
  if (isBuiltinId(id)) return getBuiltinImageUrl(id)
  return image?.key === key ? image.url : null
}

/** 给 canvas 导出用的已解码图片。即使并行导出超过缓存容量也要等 onload 后才能释放 URL。 */
export function imageElement(id: string): Promise<HTMLImageElement | null> {
  const cached = elCache.get(id)
  if (cached) {
    elCache.delete(id)
    elCache.set(id, cached)
    return cached
  }
  const lease = acquireImageUrl(id)
  const decoded = lease.url.then((url) => {
    if (!url) return null
    return new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = url
    })
  }).finally(lease.release)
  elCache.set(id, decoded)
  trimCaches()
  void decoded.then((img) => {
    if (!img && elCache.get(id) === decoded) elCache.delete(id)
  })
  return decoded
}
