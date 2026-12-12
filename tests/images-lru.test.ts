import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockImages = new Map<string, Blob>()

vi.mock('../src/lib/store', () => ({
  getImage: vi.fn(async (id: string) => mockImages.get(id) ?? null),
}))

vi.mock('../src/lib/builtins', () => ({
  isBuiltinId: (id: string | undefined | null) => Boolean(id && id.startsWith('builtin:')),
  getBuiltinImageUrl: (id: string) => (id.startsWith('builtin:') ? `/assets/${id.slice(8)}.webp` : null),
}))

import {
  MAX_IMAGE_CACHE_ENTRIES,
  configureImageCacheLimit,
  acquireImageUrl,
  imageElement,
  evictImageUrl,
  getImageCacheStats,
  imageUrl,
  primeImageUrl,
} from '../src/lib/images'
import { getImage } from '../src/lib/store'

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('images LRU cache & eviction', () => {
  let nextBlobId = 0
  let createdUrls: string[] = []
  let revokedUrls: string[] = []
  const trackedIds = new Set<string>()

  beforeEach(() => {
    mockImages.clear()
    nextBlobId = 0
    createdUrls = []
    revokedUrls = []
    trackedIds.clear()
    vi.mocked(getImage).mockClear()

    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const u = `blob:mock-pickday-${++nextBlobId}`
      createdUrls.push(u)
      return u
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u: string) => {
      revokedUrls.push(u)
    })
  })

  afterEach(async () => {
    for (const id of trackedIds) {
      evictImageUrl(id)
    }
    trackedIds.clear()
    configureImageCacheLimit(MAX_IMAGE_CACHE_ENTRIES)
    await flushMicrotasks()
    vi.restoreAllMocks()
  })

  it('evicts oldest non-builtin entry and revokes its ObjectURL when exceeding limit', async () => {
    configureImageCacheLimit(2)
    expect(getImageCacheStats().maxEntries).toBe(2)

    for (const id of ['img-a', 'img-b', 'img-c']) {
      trackedIds.add(id)
      mockImages.set(id, new Blob([id], { type: 'image/png' }))
    }

    const urlA = await imageUrl('img-a')
    const urlB = await imageUrl('img-b')
    expect(urlA).toBe('blob:mock-pickday-1')
    expect(urlB).toBe('blob:mock-pickday-2')
    expect(getImageCacheStats().nonBuiltinEntries).toBe(2)

    const beforeEvicted = getImageCacheStats().evictedCount
    const urlC = await imageUrl('img-c')
    await flushMicrotasks()

    expect(urlC).toBe('blob:mock-pickday-3')
    expect(getImageCacheStats().nonBuiltinEntries).toBe(2)
    expect(getImageCacheStats().evictedCount).toBe(beforeEvicted + 1)
    expect(revokedUrls).toContain(urlA)
    expect(revokedUrls).not.toContain(urlB)
    expect(revokedUrls).not.toContain(urlC)
  })

  it('refreshes entry recency on cache hit so least-recently-used entry is evicted', async () => {
    configureImageCacheLimit(2)
    for (const id of ['lru-1', 'lru-2', 'lru-3']) {
      trackedIds.add(id)
      mockImages.set(id, new Blob([id], { type: 'image/png' }))
    }

    const u1 = await imageUrl('lru-1')
    const u2 = await imageUrl('lru-2')

    // Access lru-1 again -> refreshes recency (lru-2 is now oldest)
    const u1Again = await imageUrl('lru-1')
    expect(u1Again).toBe(u1)
    expect(vi.mocked(getImage)).toHaveBeenCalledTimes(2)

    await imageUrl('lru-3')
    await flushMicrotasks()

    expect(revokedUrls).toContain(u2)
    expect(revokedUrls).not.toContain(u1)
  })

  it('never counts builtin URLs toward non-builtin limit and never revokes builtin URLs', async () => {
    configureImageCacheLimit(2)
    const builtinId = 'builtin:polka-tape'
    trackedIds.add(builtinId)

    const builtinUrl = await imageUrl(builtinId)
    expect(builtinUrl).toBe('/assets/polka-tape.webp')

    for (const id of ['u-a', 'u-b', 'u-c']) {
      trackedIds.add(id)
      primeImageUrl(id, new Blob([id], { type: 'image/webp' }))
    }
    await flushMicrotasks()

    const stats = getImageCacheStats()
    expect(stats.nonBuiltinEntries).toBe(2)
    expect(stats.urlEntries).toBe(3) // 2 non-builtin + 1 builtin

    // Lower limit to 1 -> evicts 1 more non-builtin, builtin stays intact
    configureImageCacheLimit(1)
    await flushMicrotasks()
    expect(getImageCacheStats().nonBuiltinEntries).toBe(1)

    // Explicit evict on builtin never calls revokeObjectURL
    evictImageUrl(builtinId)
    await flushMicrotasks()
    expect(revokedUrls).not.toContain(builtinUrl)
    expect(revokedUrls.every((u) => u.startsWith('blob:'))).toBe(true)
  })

  it('keeps pending and shared URLs alive until all consumers release, including after invalidation', async () => {
    configureImageCacheLimit(1)
    for (const id of ['visible', 'outside', 'far']) {
      trackedIds.add(id)
      mockImages.set(id, new Blob([id]))
    }
    const first = acquireImageUrl('visible')
    const second = acquireImageUrl('visible')
    await Promise.all([imageUrl('outside'), imageUrl('far')])
    const oldUrl = await first.url
    expect(await second.url).toBe(oldUrl)
    expect(revokedUrls).not.toContain(oldUrl)
    first.release()
    first.release()
    primeImageUrl('visible', new Blob(['new image']))
    await flushMicrotasks()
    expect(revokedUrls).not.toContain(oldUrl)
    const newUrl = await imageUrl('visible')
    expect(newUrl).not.toBe(oldUrl)
    second.release()
    await flushMicrotasks()
    expect(revokedUrls.filter((url) => url === oldUrl)).toHaveLength(1)
    expect(await imageUrl('visible')).toBe(newUrl)
  })

  it('does not revoke an image before canvas export can decode it', async () => {
    configureImageCacheLimit(1)
    const images: Array<{ src: string; onload: () => void }> = []
    vi.stubGlobal('Image', class {
      src = ''
      onload = () => {}
      constructor() { images.push(this) }
    })
    try {
      const ids = ['one', 'two', 'three']
      for (const id of ids) {
        trackedIds.add(id)
        mockImages.set(id, new Blob([id]))
      }
      const jobs = ids.map(imageElement)
      await flushMicrotasks()
      expect(images).toHaveLength(3)
      expect(revokedUrls).toHaveLength(0)
      for (const image of images) image.onload()
      expect(await Promise.all(jobs)).toEqual(images)
      await flushMicrotasks()
      expect(revokedUrls).toHaveLength(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
