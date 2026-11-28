import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { memDb, evictSpy } = vi.hoisted(() => ({
  memDb: new Map<string, unknown>(),
  evictSpy: vi.fn(),
}))

vi.mock('idb-keyval', () => ({
  createStore: () => ({ name: 'mock-pickday-col-db' }),
  get: vi.fn(async (key: string) => memDb.get(key)),
  set: vi.fn(async (key: string, val: unknown) => {
    memDb.set(key, val)
  }),
  del: vi.fn(async (key: string) => {
    memDb.delete(key)
  }),
  keys: vi.fn(async () => Array.from(memDb.keys())),
  getMany: vi.fn(async (ks: string[]) => ks.map((k) => memDb.get(k))),
}))

vi.mock('../src/lib/builtins', () => ({
  BUILTIN_STICKERS: [],
  isBuiltinId: (id: string | undefined | null) => Boolean(id && id.startsWith('builtin:')),
  renderBuiltinPngBlob: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
}))

vi.mock('../src/lib/images', () => ({
  evictImageUrl: evictSpy,
}))

import {
  cleanOrphanStorage,
  deleteCollection,
  exportBackup,
  getCollectionThumb,
  getImage,
  importBackup,
  listCollections,
  loadCollection,
  saveCollection,
  saveCollectionThumb,
  saveImage,
  savePage,
  scanOrphanStorage,
} from '../src/lib/store'
import type { CollectionRecord, Page } from '../src/lib/types'
import { buildZipBlob } from '../src/lib/zip'

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
  }
}

function makeCollection(
  id: string,
  imgIds: string[],
  overrides: Partial<CollectionRecord> = {},
): CollectionRecord {
  return {
    id,
    title: `测试合集 ${id}`,
    startDate: '2026-11-01',
    endDate: '2026-11-28',
    rangePreset: 'thisMonth',
    layout: 'collage',
    paper: 'grid',
    seed: 101,
    includeDeco: false,
    stickers: imgIds.map((imgId, idx) => ({
      id: `${id}-s-${idx}`,
      imgId,
      date: `2026-11-${String(idx + 1).padStart(2, '0')}`,
      w: 150,
      h: 150,
    })),
    summary: {
      startDate: '2026-11-01',
      endDate: '2026-11-28',
      dateRangeLabel: '2026.11.01 – 11.28',
      recordedDays: imgIds.length,
      stickerCount: imgIds.length,
      commentCount: 0,
      topLabels: [],
      summaryLine: `拾起 ${imgIds.length} 枚日常贴纸`,
    },
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  }
}

describe('store: collections CRUD, orphan GC protection, and backup/import round-trip', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

  beforeEach(() => {
    memDb.clear()
    evictSpy.mockClear()
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    if (originalLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc)
    } else {
      delete (globalThis as Record<string, unknown>).localStorage
    }
  })

  it('supports save, load, list (sorted by updatedAt desc), thumb storage, and cascade delete', async () => {
    const colA = makeCollection('col-a', ['img-a'], { createdAt: 1000, updatedAt: 2000 })
    const colB = makeCollection('col-b', ['img-b'], { createdAt: 1500, updatedAt: 4000, layout: 'specimen' })

    await saveCollection(colA)
    await saveCollection(colB)
    await saveCollectionThumb('col-a', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' }))
    await saveCollectionThumb('col-b', new Blob([new Uint8Array([5, 6, 7])], { type: 'image/jpeg' }))

    const listed = await listCollections()
    expect(listed.map((c) => c.id)).toEqual(['col-b', 'col-a'])

    const loadedB = await loadCollection('col-b')
    expect(loadedB?.layout).toBe('specimen')
    expect(await getCollectionThumb('col-b')).not.toBeNull()

    await deleteCollection('col-b')
    expect(await loadCollection('col-b')).toBeNull()
    expect(await getCollectionThumb('col-b')).toBeNull()
    expect((await listCollections()).map((c) => c.id)).toEqual(['col-a'])
  })

  it('protects collection-referenced images during orphan GC and cleans orphan col-thumb blobs', async () => {
    await saveImage(new Blob([new Uint8Array(120)], { type: 'image/png' }), 'img-col-only')
    await saveImage(new Blob([new Uint8Array(250)], { type: 'image/png' }), 'img-unreferenced')

    await saveCollection(makeCollection('col-keep', ['img-col-only']))
    await saveCollectionThumb('col-keep', new Blob([new Uint8Array(64)], { type: 'image/jpeg' }))
    await saveCollectionThumb('col-stale', new Blob([new Uint8Array(80)], { type: 'image/jpeg' }))

    const scan = await scanOrphanStorage()
    expect(scan.orphanImageIds).toEqual(['img-unreferenced'])
    expect(scan.orphanThumbDates).toEqual(['col-thumb:col-stale'])
    expect(scan.totalBytes).toBe(250 + 80)

    const cleaned = await cleanOrphanStorage()
    expect(cleaned).toEqual({
      removedImages: 1,
      removedThumbs: 1,
      freedBytes: 330,
    })

    // Collection-only image & active collection thumb survive GC
    expect(await getImage('img-col-only')).not.toBeNull()
    expect(await getCollectionThumb('col-keep')).not.toBeNull()
    // Orphan image & stale col-thumb removed
    expect(await getImage('img-unreferenced')).toBeNull()
    expect(await getCollectionThumb('col-stale')).toBeNull()
    expect(await scanOrphanStorage()).toEqual({ orphanImageIds: [], orphanThumbDates: [], totalBytes: 0 })
  })

  it('round-trips collections and collection-only images via exportBackup / importBackup while staying compatible with legacy v2 backups', async () => {
    await saveImage(new Blob([new Uint8Array([10, 20, 30])], { type: 'image/png' }), 'img-col-hero')
    await saveImage(new Blob([new Uint8Array([40, 50, 60])], { type: 'image/png' }), 'img-page-1')

    const page: Page = {
      date: '2026-11-10',
      paper: 'grid',
      weather: 'sunny',
      mood: 'happy',
      updatedAt: 2000,
      items: [
        {
          id: 'st-1',
          kind: 'sticker',
          imgId: 'img-page-1',
          w: 120,
          h: 120,
          x: 180,
          y: 260,
          rot: 0,
          scale: 1,
        },
      ],
    }
    await savePage(page)

    const col = makeCollection('col-roundtrip', ['img-col-hero', 'img-page-1'], {
      title: '十一月精选贴纸集',
      layout: 'poster',
      curateSeed: 4,
      stickers: [
        {
          id: 'col-roundtrip-s-0',
          imgId: 'img-col-hero',
          date: '2026-11-01',
          w: 150,
          h: 150,
          label: '手冲拿铁',
          category: 'coffee',
        },
        {
          id: 'col-roundtrip-s-1',
          imgId: 'img-page-1',
          date: '2026-11-10',
          w: 150,
          h: 150,
          label: '橘猫',
          category: 'cat',
        },
      ],
      summary: {
        startDate: '2026-11-01',
        endDate: '2026-11-28',
        dateRangeLabel: '2026.11.01 – 11.28',
        recordedDays: 2,
        stickerCount: 2,
        totalStickerCount: 2,
        commentCount: 0,
        topLabels: ['手冲拿铁'],
        summaryLine: '跨越 2 天拾起 2 枚贴纸',
      },
      updatedAt: 5000,
    })
    await saveCollection(col)

    const zip = await exportBackup()

    // Clear DB and restore
    memDb.clear()
    await importBackup(zip, { strategy: 'overwrite' })

    const restoredCols = await listCollections()
    expect(restoredCols).toHaveLength(1)
    expect(restoredCols[0].id).toBe('col-roundtrip')
    expect(restoredCols[0].title).toBe('十一月精选贴纸集')
    expect(restoredCols[0].layout).toBe('poster')
    expect(restoredCols[0].curateSeed).toBe(4)
    expect(restoredCols[0].stickers[0].category).toBe('coffee')
    expect(restoredCols[0].summary.totalStickerCount).toBe(2)
    expect(await getImage('img-col-hero')).not.toBeNull()
    expect(await getImage('img-page-1')).not.toBeNull()

    // Also verifies strategy='newer' respects collection updatedAt & invalidates stale thumb on overwrite
    await saveCollectionThumb('col-roundtrip', new Blob([new Uint8Array([7, 7])], { type: 'image/jpeg' }))
    await saveCollection({ ...col, title: '本地更旧版本', updatedAt: 1000 })
    await importBackup(zip, { strategy: 'newer' })
    expect((await loadCollection('col-roundtrip'))?.title).toBe('十一月精选贴纸集')
    expect(await getCollectionThumb('col-roundtrip')).toBeNull()

    // Legacy v2 backup without `collections` field still imports cleanly without touching existing collections
    const legacyV2Zip = buildZipBlob([
      {
        name: 'manifest.json',
        data: JSON.stringify({
          app: 'pickday-journal',
          version: 2,
          exportedAt: 100,
          pages: [],
          library: [],
          imageFiles: {},
        }),
      },
    ])
    await expect(importBackup(legacyV2Zip)).resolves.toEqual({ pages: 0, skipped: 0, images: 0 })
    expect(await loadCollection('col-roundtrip')).not.toBeNull()
  })
})
