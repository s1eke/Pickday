import { useEffect, useState } from 'react'
import { getBuiltinImageUrl, isBuiltinId } from './builtins'
import { getImage } from './store'

export const MAX_IMAGE_CACHE_ENTRIES = 100

export interface ImageCacheStats {
  maxEntries: number
  urlEntries: number
  elEntries: number
  nonBuiltinEntries: number
  evictedCount: number
}

// imgId -> objectURL / assetURL，按最近使用顺序（Map 插入序，末尾最新）维护有界 LRU
const urlCache = new Map<string, Promise<string | null>>()
const elCache = new Map<string, Promise<HTMLImageElement | null>>()

let maxCacheEntries = MAX_IMAGE_CACHE_ENTRIES
let evictedCount = 0

function touchEntry<V>(cache: Map<string, V>, id: string): V | undefined {
  const existing = cache.get(id)
  if (existing !== undefined) {
    cache.delete(id)
    cache.set(id, existing)
  }
  return existing
}

function revokePendingUrl(id: string, pending: Promise<string | null> | undefined): void {
  if (!pending || isBuiltinId(id)) return
  pending
    .then((url) => {
      if (url && url.startsWith('blob:')) {
        URL.revokeObjectURL(url)
      }
    })
    .catch(() => undefined)
}

function countNonBuiltin(cache: Map<string, unknown>): number {
  let count = 0
  for (const key of cache.keys()) {
    if (!isBuiltinId(key)) count++
  }
  return count
}

function evictOldestNonBuiltinUrl(): boolean {
  for (const [key, pending] of urlCache.entries()) {
    if (isBuiltinId(key)) continue
    urlCache.delete(key)
    elCache.delete(key)
    evictedCount++
    revokePendingUrl(key, pending)
    return true
  }
  return false
}

function evictOldestNonBuiltinEl(): boolean {
  for (const key of elCache.keys()) {
    if (isBuiltinId(key)) continue
    elCache.delete(key)
    return true
  }
  return false
}

function enforceUrlCacheLimit(): void {
  let nonBuiltin = countNonBuiltin(urlCache)
  while (nonBuiltin > maxCacheEntries) {
    if (!evictOldestNonBuiltinUrl()) break
    nonBuiltin--
  }
}

function enforceElCacheLimit(): void {
  let nonBuiltin = countNonBuiltin(elCache)
  while (nonBuiltin > maxCacheEntries) {
    if (!evictOldestNonBuiltinEl()) break
    nonBuiltin--
  }
}

/** 调整图片 LRU 缓存上限（用于测试或按设备内存调优），超出部分会立即淘汰最久未用项 */
export function configureImageCacheLimit(limit: number): void {
  if (!Number.isFinite(limit) || limit < 1) {
    maxCacheEntries = 1
  } else {
    maxCacheEntries = Math.floor(limit)
  }
  enforceUrlCacheLimit()
  enforceElCacheLimit()
}

/** 读取当前图片缓存统计（便于诊断与单元测试） */
export function getImageCacheStats(): ImageCacheStats {
  return {
    maxEntries: maxCacheEntries,
    urlEntries: urlCache.size,
    elEntries: elCache.size,
    nonBuiltinEntries: countNonBuiltin(urlCache),
    evictedCount,
  }
}

export function imageUrl(id: string): Promise<string | null> {
  const cached = touchEntry(urlCache, id)
  if (cached) return cached

  let p: Promise<string | null>
  if (isBuiltinId(id)) {
    p = Promise.resolve(getBuiltinImageUrl(id))
  } else {
    p = getImage(id)
      .then((b) => (b ? URL.createObjectURL(b) : null))
      .catch(() => {
        if (urlCache.get(id) === p) urlCache.delete(id)
        return null
      })
  }
  urlCache.set(id, p)
  if (!isBuiltinId(id)) {
    enforceUrlCacheLimit()
  }
  return p
}

/** 刚生成的图片直接登记，省一次读库 */
export function primeImageUrl(id: string, blob: Blob): void {
  evictImageUrl(id)
  if (isBuiltinId(id)) {
    urlCache.set(id, Promise.resolve(getBuiltinImageUrl(id)))
    return
  }
  urlCache.set(id, Promise.resolve(URL.createObjectURL(blob)))
  enforceUrlCacheLimit()
}

/** 释放已缓存的 ObjectURL 并从内存缓存移除，避免删图后内存泄漏 */
export function evictImageUrl(id: string): void {
  if (!id) return
  const pending = urlCache.get(id)
  urlCache.delete(id)
  elCache.delete(id)
  revokePendingUrl(id, pending)
}

export function useImageUrl(id: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (id && isBuiltinId(id) ? getBuiltinImageUrl(id) : null))
  useEffect(() => {
    let alive = true
    if (!id) {
      setUrl(null)
      return
    }
    if (isBuiltinId(id)) {
      const builtinUrl = getBuiltinImageUrl(id)
      urlCache.delete(id)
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

/** 给 canvas 导出用的已解码图片 */
export function imageElement(id: string): Promise<HTMLImageElement | null> {
  const cached = touchEntry(elCache, id)
  if (cached) {
    touchEntry(urlCache, id)
    return cached
  }

  const p = imageUrl(id).then(
    (url) =>
      new Promise<HTMLImageElement | null>((resolve) => {
        if (!url) return resolve(null)
        const img = new Image()
        img.onload = () => resolve(img)
        img.onerror = () => {
          if (elCache.get(id) === p) elCache.delete(id)
          resolve(null)
        }
        img.src = url
      }),
  )
  elCache.set(id, p)
  if (!isBuiltinId(id)) {
    enforceElCacheLimit()
  }
  return p
}
