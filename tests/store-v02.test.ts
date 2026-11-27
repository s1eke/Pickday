import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { memDb, evictSpy } = vi.hoisted(() => ({
  memDb: new Map<string, unknown>(),
  evictSpy: vi.fn(),
}))

vi.mock('idb-keyval', () => ({
  createStore: () => ({ name: 'mock-pickday-db' }),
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
  BUILTIN_STICKERS: [
    {
      imgId: 'builtin:polka-tape',
      w: 200,
      h: 80,
      label: '波点胶带',
      builtin: true,
      decorative: true,
      decoGroup: 'tape',
      createdAt: 0,
    },
  ],
  isBuiltinId: (id: string | undefined | null) => Boolean(id && id.startsWith('builtin:')),
  renderBuiltinPngBlob: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
}))

vi.mock('../src/lib/images', () => ({
  evictImageUrl: evictSpy,
}))

import {
  addToLibrary,
  cleanOrphanStorage,
  exportBackup,
  getImage,
  getThumb,
  importBackup,
  inspectBackup,
  listPages,
  loadLibrary,
  loadPage,
  saveImage,
  savePage,
  saveThumb,
  scanOrphanStorage,
  updateStickerMeta,
} from '../src/lib/store'
import type { Page, StickerMeta } from '../src/lib/types'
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

function makePage(date: string, updatedAt: number, imgId: string, comment: string): Page {
  return {
    date,
    paper: 'grid',
    weather: 'sunny',
    mood: 'happy',
    updatedAt,
    items: [
      {
        id: `st-${date}`,
        kind: 'sticker',
        imgId,
        w: 120,
        h: 120,
        x: 180,
        y: 260,
        rot: 0,
        scale: 1,
        comment,
      },
    ],
  }
}

describe('store v0.2: backup conflict strategies, orphan GC, and decorative sticker meta', () => {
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

  it('toggles decorative attribute via updateStickerMeta and ignores builtins/unknowns', async () => {
    const meta: StickerMeta = {
      imgId: 'stk-1',
      w: 120,
      h: 100,
      label: '手绘小花',
      category: 'plant',
      createdAt: 1000,
    }
    await addToLibrary(meta)

    const marked = await updateStickerMeta('stk-1', { label: '小雏菊', decorative: true })
    expect(marked?.label).toBe('小雏菊')
    expect(marked?.decorative).toBe(true)

    const libAfterMark = await loadLibrary()
    expect(libAfterMark.find((s) => s.imgId === 'stk-1')?.decorative).toBe(true)

    // Unset decorative
    const unmarked = await updateStickerMeta('stk-1', { decorative: false })
    expect(unmarked?.decorative).toBeUndefined()

    // Builtins and unknown IDs are ignored
    expect(await updateStickerMeta('builtin:polka-tape', { label: '改名' })).toBeNull()
    expect(await updateStickerMeta('missing-id', { decorative: true })).toBeNull()
  })

  it('inspects ZIP v2 backup accurately without mutating DB and enforces overwrite / newer / missing_only strategies', async () => {
    // 1. Create source dataset and export as ZIP v2
    await saveImage(new Blob([new Uint8Array([10, 20, 30, 40])], { type: 'image/png' }), 'img-shared')
    await saveImage(new Blob([new Uint8Array([50, 60, 70, 80, 90])], { type: 'image/webp' }), 'img-only-old')
    await saveImage(new Blob([new Uint8Array([11, 22, 33])], { type: 'image/png' }), 'img-new-page')

    await addToLibrary({ imgId: 'img-shared', w: 100, h: 100, label: '拿铁', category: 'coffee', createdAt: 200 })
    await savePage(makePage('2026-05-01', 2000, 'img-shared', '备份里的5月1日'))
    await savePage(makePage('2026-05-02', 1000, 'img-only-old', '备份里的较旧5月2日'))
    await savePage(makePage('2026-05-03', 3000, 'img-new-page', '备份新增5月3日'))

    const backupZip = await exportBackup()

    // Reject garbage files, legacy JSON v1, and legacy xiaorizi-journal ZIPs
    await expect(inspectBackup(new Blob(['not a backup'], { type: 'application/json' }))).rejects.toThrow(/不是拾光/)
    const legacyV1Json = new Blob(
      [JSON.stringify({ app: 'pickday-journal', version: 1, exportedAt: 1, pages: [], library: [], images: {} })],
      { type: 'application/json' },
    )
    await expect(inspectBackup(legacyV1Json)).rejects.toThrow(/不是拾光/)
    const legacyAppZip = buildZipBlob([
      {
        name: 'manifest.json',
        data: JSON.stringify({ app: 'xiaorizi-journal', version: 2, exportedAt: 1, pages: [], library: [], imageFiles: {} }),
      },
    ])
    await expect(inspectBackup(legacyAppZip)).rejects.toThrow(/不是拾光/)

    // 2. Reset local DB to a different state with 2 conflicting dates (05-01 older locally, 05-02 newer locally)
    const setupLocalState = async () => {
      memDb.clear()
      evictSpy.mockClear()
      await saveImage(new Blob([new Uint8Array([1, 1, 1])], { type: 'image/png' }), 'img-local')
      await savePage(makePage('2026-05-01', 1500, 'img-local', '本地较旧5月1日'))
      await savePage(makePage('2026-05-02', 5000, 'img-local', '本地更新5月2日'))
      await saveThumb('2026-05-01', new Blob([new Uint8Array([9, 9])], { type: 'image/jpeg' }))
      await saveThumb('2026-05-02', new Blob([new Uint8Array([8, 8])], { type: 'image/jpeg' }))
    }

    await setupLocalState()
    const inspection = await inspectBackup(backupZip)
    expect(inspection.version).toBe(2)
    expect(inspection.totalPages).toBe(3)
    expect(inspection.newPages).toBe(1)
    expect(inspection.conflictPages).toBe(2)
    expect(inspection.conflictDates).toEqual(['2026-05-02', '2026-05-01'])
    expect(inspection.imageCount).toBe(3)
    expect(inspection.stickerCount).toBe(1)
    // Inspect does not write anything
    expect((await listPages()).map((p) => p.date)).toEqual(['2026-05-02', '2026-05-01'])

    // Strategy A: missing_only
    const resMissing = await importBackup(backupZip, { strategy: 'missing_only' })
    expect(resMissing.pages).toBe(1)
    expect(resMissing.skipped).toBe(2)
    expect((await loadPage('2026-05-01')).items[0]).toMatchObject({ comment: '本地较旧5月1日' })
    expect((await loadPage('2026-05-02')).items[0]).toMatchObject({ comment: '本地更新5月2日' })
    expect((await loadPage('2026-05-03')).items[0]).toMatchObject({ comment: '备份新增5月3日' })
    // Unreferenced image exclusive to skipped 05-02 page must not be written as orphan
    expect(await getImage('img-only-old')).toBeNull()

    // Strategy B: newer (05-01 incoming 2000 > local 1500 -> updated; 05-02 incoming 1000 < local 5000 -> kept)
    await setupLocalState()
    const resNewer = await importBackup(backupZip, { strategy: 'newer' })
    expect(resNewer.pages).toBe(2) // 05-01 + 05-03
    expect(resNewer.skipped).toBe(1) // 05-02
    expect((await loadPage('2026-05-01')).items[0]).toMatchObject({ comment: '备份里的5月1日' })
    expect((await loadPage('2026-05-02')).items[0]).toMatchObject({ comment: '本地更新5月2日' })
    expect(await getThumb('2026-05-01')).toBeNull() // invalidated on overwrite
    expect(await getThumb('2026-05-02')).not.toBeNull() // untouched
    expect(await getImage('img-only-old')).toBeNull() // skipped-only image not imported

    // Strategy C: overwrite (default)
    await setupLocalState()
    const resOverwrite = await importBackup(backupZip, { strategy: 'overwrite' })
    expect(resOverwrite.pages).toBe(3)
    expect(resOverwrite.skipped).toBe(0)
    expect((await loadPage('2026-05-02')).items[0]).toMatchObject({ comment: '备份里的较旧5月2日' })
    expect(await getThumb('2026-05-01')).toBeNull()
    expect(await getThumb('2026-05-02')).toBeNull()
    expect(await getImage('img-only-old')).not.toBeNull()
  })

  it('stores native Blob directly in IndexedDB and scans/cleans orphan images and stale thumbnails while preserving referenced assets', async () => {
    await saveImage(new Blob([new Uint8Array(100)], { type: 'image/png' }), 'img-page-used')
    expect(memDb.get('img:img-page-used')).toBeInstanceOf(Blob)
    await saveImage(new Blob([new Uint8Array(200)], { type: 'image/png' }), 'img-lib-used')
    await saveImage(new Blob([new Uint8Array(350)], { type: 'image/png' }), 'img-orphan-1')
    await saveImage(new Blob([new Uint8Array(150)], { type: 'image/webp' }), 'img-orphan-2')

    await savePage(makePage('2026-05-10', 1000, 'img-page-used', 'keep'))
    await addToLibrary({ imgId: 'img-lib-used', w: 80, h: 80, createdAt: 100 })
    await saveThumb('2026-05-10', new Blob([new Uint8Array(60)], { type: 'image/jpeg' }))
    await saveThumb('2026-04-01', new Blob([new Uint8Array(90)], { type: 'image/jpeg' })) // orphan thumb

    const scan = await scanOrphanStorage()
    expect(scan.orphanImageIds.sort()).toEqual(['img-orphan-1', 'img-orphan-2'])
    expect(scan.orphanThumbDates).toEqual(['2026-04-01'])
    expect(scan.totalBytes).toBe(350 + 150 + 90)

    const cleaned = await cleanOrphanStorage()
    expect(cleaned).toEqual({
      removedImages: 2,
      removedThumbs: 1,
      freedBytes: 590,
    })
    expect(evictSpy).toHaveBeenCalledWith('img-orphan-1')
    expect(evictSpy).toHaveBeenCalledWith('img-orphan-2')

    // Referenced images & thumbs survive
    expect(await getImage('img-page-used')).not.toBeNull()
    expect(await getImage('img-lib-used')).not.toBeNull()
    expect(await getThumb('2026-05-10')).not.toBeNull()

    // Re-scan is completely clean
    const afterScan = await scanOrphanStorage()
    expect(afterScan).toEqual({ orphanImageIds: [], orphanThumbDates: [], totalBytes: 0 })
  })
})
