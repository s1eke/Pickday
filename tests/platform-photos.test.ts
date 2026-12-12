import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { gallery } = vi.hoisted(() => ({ gallery: vi.fn() }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, convertFileSrc: (p: string) => p },
}))
vi.mock('@capacitor/camera', () => ({
  Camera: { chooseFromGallery: gallery },
  MediaTypeSelection: { Photo: 'photo' },
}))
vi.mock('../src/ai/client', () => ({ warmup: async () => {} }))

type ShareWindow = EventTarget & { __PICKDAY_SHARED_PATHS__?: string[] }

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { userAgent: 'Android', platform: 'Linux' })
  vi.stubGlobal('fetch', vi.fn(async (path: string) => ({
    ok: !path.endsWith('broken'),
    blob: async () => new Blob([path]),
  })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('Android photo import', () => {
  it('preserves excess picker results in order for downstream batching and reports failures', async () => {
    const { pickPhotos, MAX_PICK_PHOTOS } = await import('../src/lib/platform')
    const paths = Array.from({ length: 8 }, (_, i) => 'picker-' + i)
    gallery.mockResolvedValueOnce({ results: [...paths, 'broken'].map((webPath) => ({ webPath })) })
    const notice = vi.fn()
    const output = await pickPhotos('album', notice)
    expect(gallery).toHaveBeenCalledWith(expect.objectContaining({ limit: MAX_PICK_PHOTOS }))
    expect(await Promise.all(output.map((blob) => blob.text()))).toEqual(paths)
    expect(notice).toHaveBeenCalledWith(expect.stringContaining('1 张'))
  })

  it('drains queued paths across the six-photo boundary, deduplicates and reports unreadable sources', async () => {
    const { listenSharedImages } = await import('../src/lib/platform')
    const target = window as ShareWindow
    const paths = Array.from({ length: 24 }, (_, i) => 'shared-' + i)
    target.__PICKDAY_SHARED_PATHS__ = [...paths, 'shared-0', 'shared-broken']
    const notice = vi.fn()
    const receive = vi.fn()
    const stop = listenSharedImages(receive, notice)
    try {
      target.dispatchEvent(new CustomEvent('pickday:shared-images', { detail: paths }))
      await vi.waitFor(() => expect(receive).toHaveBeenCalledOnce())
      const [blobs] = receive.mock.calls[0] as [Blob[]]
      expect(await Promise.all(blobs.map((blob) => blob.text()))).toEqual(paths)
      expect(target.__PICKDAY_SHARED_PATHS__).toBeUndefined()
      expect(notice).toHaveBeenCalledWith(expect.stringContaining('1 张'))
    } finally {
      stop()
    }
  })

  it('replays in-flight paths once when a new listener mounts before the old read finishes', async () => {
    const { listenSharedImages } = await import('../src/lib/platform')
    const target = window as ShareWindow
    target.__PICKDAY_SHARED_PATHS__ = ['remount']
    const stale = vi.fn()
    const current = vi.fn()
    const unsubscribe = listenSharedImages(stale)
    unsubscribe()
    const stop = listenSharedImages(current)
    try {
      await vi.waitFor(() => expect(current).toHaveBeenCalledOnce())
      expect(stale).not.toHaveBeenCalled()
      expect(target.__PICKDAY_SHARED_PATHS__).toBeUndefined()
    } finally {
      stop()
    }
  })
})
