// 所有数据都只存在本机 IndexedDB 里
import { get, promisifyRequest, set } from 'idb-keyval'
import { BUILTIN_STICKERS, isBuiltinId, renderBuiltinPngBlob } from './builtins'
import { evictImageUrl } from './images'
import { db, ids, read, rows, write } from './journal-db'
import type { CollectionRecord, Page, StickerItem, StickerMeta, TipItem } from './types'
import { uid } from './types'
import { buildZipBlob, isZipBlob, readZip, type ZipEntryInput } from './zip'

const PAGE = 'page:'
const SUMMARY = 'page-summary:'
const SUMMARY_READY = 'schema:page-summary-v1'
const IMG = 'img:'
const SOURCE = 'source:'
const META = 'sticker:'
const DRAFT = 'draft:'
const DRAFT_VERSION = 'draft-version:'
const THUMB = 'thumb:'
const COL = 'collection:'
const COL_THUMB = 'col-thumb:'
const LEGACY_LIBRARY = 'library'

export function emptyPage(date: string): Page {
  return { date, paper: 'grid', weather: 'unknown', mood: 'unknown', items: [], updatedAt: 0 }
}

export interface PageSummary extends Omit<Page, 'items'> {
  itemCount: number
  stickerCount: number
  commentCount: number
  snippet: string
}

export function summarizePage(page: Page): PageSummary {
  const { items, ...info } = page
  let stickerCount = 0
  let commentCount = 0
  let handwritten = ''
  let comment = ''
  let note = ''
  for (const item of items) {
    if (item.kind === 'sticker') {
      stickerCount++
      if (item.comment?.trim()) {
        commentCount++
        if (item.commentSource === 'user') handwritten ||= item.comment.trim()
        comment ||= item.comment.trim()
      }
    } else if (item.kind === 'tip') {
      note ||= item.text.trim()
    }
  }
  const snippet = (handwritten || note || comment).slice(0, 100)
  return { ...info, itemCount: items.length, stickerCount, commentCount, snippet }
}

export async function loadPage(date: string): Promise<Page> {
  return (await get<Page>(PAGE + date, db)) ?? emptyPage(date)
}

function putPage(store: IDBObjectStore, page: Page) {
  store.put(page, PAGE + page.date)
  store.put(summarizePage(page), SUMMARY + page.date)
  store.delete(THUMB + page.date)
}

export class PageConflictError extends Error {
  constructor() { super('这页手账已在其他窗口修改，请重新打开后再编辑') }
}

export class DraftConflictError extends Error {
  constructor() { super('草稿已在其他窗口更新、收好或舍弃') }
}

async function rejectStaleEdit(store: IDBObjectStore, date: string, updatedAt: number, base?: number) {
  const saved = (await read<PageSummary>(store, SUMMARY + date)) ?? (await read<Page>(store, PAGE + date))
  if (base !== undefined && (saved?.updatedAt ?? 0) !== base) throw new PageConflictError()
  if (saved && saved.updatedAt > updatedAt) throw new Error('这页手账已有更新，请重新打开后再修改')
}

export async function savePage(page: Page, base?: number): Promise<void> {
  await write(async (store) => {
    await rejectStaleEdit(store, page.date, page.updatedAt, base)
    putPage(store, page)
  })
}

/** 阅读器的改评语与同日照片导入共享事务锁，不互相覆盖。空串表示用户主动清空。 */
export async function saveStickerComment(date: string, itemId: string, comment: string, source: 'user' | 'auto' = 'user'): Promise<boolean> {
  return write(async (store) => {
    const page = await read<Page>(store, PAGE + date)
    const item = page?.items.find((it) => it.id === itemId)
    if (!page || item?.kind !== 'sticker') return false
    item.comment = comment
    item.commentSource = source
    page.updatedAt = Math.max(Date.now(), page.updatedAt + 1)
    putPage(store, page)
    return true
  })
}

export async function deletePage(date: string, updatedAt?: number, base?: number): Promise<void> {
  await write(async (store) => {
    if (updatedAt !== undefined) await rejectStaleEdit(store, date, updatedAt, base)
    store.delete(PAGE + date)
    store.delete(SUMMARY + date)
    store.delete(THUMB + date)
  })
}

async function readPages(store: IDBObjectStore): Promise<Page[]> {
  // 大笔画页按键并发读取，避免一次 getAll 反序列化整个画册。
  const dates = await ids(store, PAGE)
  const pages = await Promise.all(dates.map((date) => read<Page>(store, PAGE + date)))
  return pages.filter((page): page is Page => page !== undefined)
}

export function listPages(): Promise<Page[]> {
  return db('readonly', async (store) => (await readPages(store)).reverse())
}

/** 只在首次升级时补建目录，和原页分开保存，浏览首页不再加载笔画坐标、贴纸与正文。 */
export async function listPageSummaries(): Promise<PageSummary[]> {
  if (!(await get(SUMMARY_READY, db))) {
    await write(async (store) => {
      if (await read(store, SUMMARY_READY)) return
      const existing = new Set(await ids(store, SUMMARY))
      const dates = await ids(store, PAGE)
      // 有数年旧手账时避免一次反序列化所有笔画。
      for (let i = 0; i < dates.length; i += 32) {
        const missing = dates.slice(i, i + 32).filter((date) => !existing.has(date))
        const pages = await Promise.all(missing.map((date) => read<Page>(store, PAGE + date)))
        for (const page of pages) if (page) store.put(summarizePage(page), SUMMARY + page.date)
      }
      store.put(true, SUMMARY_READY)
    })
  }
  return db('readonly', async (store) => (await rows<PageSummary>(store, SUMMARY)).reverse())
}

// 版本单独存放，校验时不必反序列化所有照片。0 表示尚未成功创建。
async function checkDraft(store: IDBObjectStore, id: string, expected: number) {
  const revision = await read<number>(store, DRAFT_VERSION + id)
  if ((revision ?? 0) !== expected) throw new DraftConflictError()
}

export function saveDraft<T extends object>(id: string, data: T, expected = 0): Promise<number> {
  return write(async (store) => {
    await checkDraft(store, id, expected)
    const draftVersion = expected + 1
    store.put({ ...data, draftVersion }, DRAFT + id)
    store.put(draftVersion, DRAFT_VERSION + id)
    return draftVersion
  })
}

export function loadDraft<T>(id: string): Promise<T | undefined> {
  return get<T>(DRAFT + id, db)
}

function removeDraft(store: IDBObjectStore, id: string) {
  store.delete(DRAFT + id)
  store.delete(DRAFT_VERSION + id)
}

export function deleteDraft(id: string, expected?: number): Promise<void> {
  return write(async (store) => {
    if (expected !== undefined) await checkDraft(store, id, expected)
    removeDraft(store, id)
  })
}

export function listDraftIds(): Promise<string[]> {
  return db('readonly', (store) => ids(store, DRAFT))
}

async function getBlob(key: string): Promise<Blob | null> {
  return (await get<Blob>(key, db)) ?? null
}

export async function saveImage(blob: Blob, id = uid()): Promise<string> {
  await set(IMG + id, blob, db)
  return id
}

export const getImage = (id: string): Promise<Blob | null> =>
  isBuiltinId(id) ? renderBuiltinPngBlob(id, 512) : getBlob(IMG + id)

export const getSource = (imgId: string): Promise<Blob | null> => getBlob(SOURCE + imgId)

function removeImage(store: IDBObjectStore, id: string) {
  store.delete(IMG + id)
  store.delete(SOURCE + id)
}

export async function deleteImage(id: string): Promise<void> {
  await write((store) => removeImage(store, id))
  evictImageUrl(id)
}

export const saveThumb = (date: string, blob: Blob) => set(THUMB + date, blob, db)
export const getThumb = (date: string) => getBlob(THUMB + date)

const thumbJobs = new Map<string, Promise<Blob | null>>()
let thumbQueue: Promise<unknown> = Promise.resolve()

async function buildThumb(date: string, updatedAt: number): Promise<Blob | null> {
  const page = await loadPage(date)
  if (page.updatedAt !== updatedAt || !page.items.length) return null
  const { renderPage, canvasToBlob } = await import('./render')
  const blob = await canvasToBlob(await renderPage(page, 1), 'image/jpeg', 0.82)
  return write(async (store) => {
    // 渲染期间可能有新编辑、删除或备份恢复。旧任务不能覆盖新内容。
    const saved = (await read<PageSummary>(store, SUMMARY + date)) ?? (await read<Page>(store, PAGE + date))
    if (!saved || saved.updatedAt !== updatedAt) return null
    store.put(blob, THUMB + date)
    return blob
  })
}

/** 已缓存的封面直接返回。缺图时共享单个渲染任务，串行控制内存，不阻塞手账保存。 */
export function ensurePageThumb(date: string, updatedAt: number): Promise<Blob | null> {
  const key = date + '@' + updatedAt
  const existing = thumbJobs.get(key)
  if (existing) return existing
  const job = getThumb(date).then((cached) => {
    if (cached) return cached
    const next = thumbQueue.then(() => buildThumb(date, updatedAt))
    thumbQueue = next.catch(() => null)
    return next
  }).catch((error) => {
    console.warn('[thumb]', date, error)
    return null
  }).finally(() => thumbJobs.delete(key))
  thumbJobs.set(key, job)
  return job
}

// ---------- 时光合集 ----------

function newestFirst(a: { updatedAt: number; createdAt: number }, b: { updatedAt: number; createdAt: number }) {
  return b.updatedAt - a.updatedAt || b.createdAt - a.createdAt
}

export async function listCollections(): Promise<CollectionRecord[]> {
  return db('readonly', async (store) => (await rows<CollectionRecord>(store, COL)).sort(newestFirst))
}

export async function loadCollection(id: string): Promise<CollectionRecord | null> {
  return (await get<CollectionRecord>(COL + id, db)) ?? null
}

function putCollection(store: IDBObjectStore, col: CollectionRecord) {
  store.put(col, COL + col.id)
  store.delete(COL_THUMB + col.id)
}

export async function saveCollection(col: CollectionRecord): Promise<void> {
  await write((store) => putCollection(store, col))
}

export async function deleteCollection(id: string): Promise<void> {
  await write((store) => {
    store.delete(COL + id)
    store.delete(COL_THUMB + id)
  })
}

export const saveCollectionThumb = (id: string, blob: Blob) => set(COL_THUMB + id, blob, db)
export const getCollectionThumb = (id: string) => getBlob(COL_THUMB + id)

function isUserSticker(meta: StickerMeta) {
  return Boolean(meta?.imgId && !meta.builtin && !isBuiltinId(meta.imgId))
}

/** 旧版单数组按 imgId 拆分，整笔成功才删除旧键，失败可无损重试。 */
async function migrateLibrary(store: IDBObjectStore): Promise<void> {
  const legacy = await read<StickerMeta[]>(store, LEGACY_LIBRARY)
  if (!legacy) return
  const existing = new Set(await ids(store, META))
  for (const meta of legacy) {
    if (!isUserSticker(meta) || existing.has(meta.imgId)) continue
    store.put(meta, META + meta.imgId)
    existing.add(meta.imgId)
  }
  store.delete(LEGACY_LIBRARY)
}

/** 正常读取使用只读事务，首次发现旧键时才升级为迁移事务。 */
async function readLibrary<T>(run: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const result = await db('readonly', async (store) => {
    if (await promisifyRequest(store.count(LEGACY_LIBRARY))) return null
    return { data: await run(store) }
  })
  if (result) return result.data
  return write(async (store) => {
    await migrateLibrary(store)
    return run(store)
  })
}

function byCreatedAt(a: StickerMeta, b: StickerMeta) {
  return b.createdAt - a.createdAt
}

export async function loadLibrary(): Promise<StickerMeta[]> {
  const userStickers = await readLibrary((store) => rows<StickerMeta>(store, META))
  return [...userStickers.sort(byCreatedAt), ...BUILTIN_STICKERS]
}

/** 仅取已展示页面使用的元数据，避免为少量贴纸解码整本向量库。 */
export function loadStickerMetas(imgIds: readonly string[]): Promise<StickerMeta[]> {
  const requested = [...new Set(imgIds)].filter((id) => !isBuiltinId(id))
  if (!requested.length) return Promise.resolve([])
  return readLibrary(async (store) => {
    const metas = await Promise.all(requested.map((id) => read<StickerMeta>(store, META + id)))
    return metas.filter((meta): meta is StickerMeta => meta !== undefined)
  })
}

export async function addToLibrary(meta: StickerMeta): Promise<void> {
  if (!isUserSticker(meta)) return
  await write(async (store) => {
    await migrateLibrary(store)
    store.put(meta, META + meta.imgId)
  })
}

function addAsset(store: IDBObjectStore, meta: StickerMeta, blob: Blob, source?: Blob) {
  if (!isUserSticker(meta) || !blob.size) throw new Error('贴纸数据不完整')
  // 新版本使用单独的键。若多个草稿意外得到同一 ID，宁可回滚也不能改写已用的图片。
  store.add(meta, META + meta.imgId)
  store.add(blob, IMG + meta.imgId)
  if (source) store.add(source, SOURCE + meta.imgId)
}

/** 修边写入新版本，其他页仍引用原图，撤销时只需切换回原 imgId。 */
export async function addStickerVersion(meta: StickerMeta, blob: Blob, source: Blob): Promise<void> {
  await write(async (store) => {
    await migrateLibrary(store)
    addAsset(store, meta, blob, source)
  })
}

export interface PhotoBatchEntry {
  meta: StickerMeta
  blob: Blob
  source?: Blob
  item: StickerItem
  date: string
}

/** 事务内读取最新页面并追加。重试以 item.id 去重，不会覆盖同日其他批次或重复添加。 */
export async function commitPhotoBatch(
  entries: PhotoBatchEntry[],
  draftId?: string,
  notes: { date: string; item: TipItem }[] = [],
  pageDefaults?: Pick<Page, 'date' | 'paper' | 'weather' | 'mood'>,
  draftVersion?: number,
): Promise<Page[]> {
  if (!entries.length) return []
  const dates = [...new Set(entries.map((entry) => entry.date))]
  return write(async (store) => {
    if (draftId !== undefined && draftVersion !== undefined) await checkDraft(store, draftId, draftVersion)
    await migrateLibrary(store)
    const saved = await Promise.all(dates.map((date) => read<Page>(store, PAGE + date)))
    const pages = new Map<string, Page>()
    dates.forEach((date, i) => {
      const page = saved[i] ?? emptyPage(date)
      if (!saved[i] && pageDefaults?.date === date) {
        page.paper = pageDefaults.paper
        page.weather = pageDefaults.weather
        page.mood = pageDefaults.mood
      }
      pages.set(date, page)
    })
    const changed = new Set<Page>()
    for (const { meta, blob, source, item, date } of entries) {
      if (!date || !item.id || item.imgId !== meta.imgId) throw new Error('贴纸与手账信息不一致')
      const page = pages.get(date)!
      const previous = page.items.find((it) => it.id === item.id)
      if (previous) {
        if (previous.kind !== 'sticker' || previous.imgId !== item.imgId) {
          throw new Error('贴纸编号冲突，草稿已保留')
        }
        continue
      }
      addAsset(store, { ...meta, journalDate: date }, blob, source)
      page.items.push(item)
      changed.add(page)
    }
    for (const { date, item } of notes) {
      const page = pages.get(date)
      if (page && !page.items.some((it) => it.id === item.id)) {
        page.items.push(item)
        changed.add(page)
      }
    }
    for (const page of changed) {
      page.updatedAt = Math.max(Date.now(), page.updatedAt + 1)
      putPage(store, page)
    }
    if (draftId !== undefined) removeDraft(store, draftId)
    return [...pages.values()]
  })
}

/** 改名、分类及标记在同一事务内更新，避免并发的改名和装饰开关互相覆盖。 */
export async function updateStickerMeta(
  imgId: string,
  patch: Partial<Pick<StickerMeta, 'label' | 'category' | 'decorative'>>,
): Promise<StickerMeta | null> {
  if (!imgId || isBuiltinId(imgId)) return null
  return write(async (store) => {
    await migrateLibrary(store)
    const updated = await read<StickerMeta>(store, META + imgId)
    if (!updated) return null
    if ('label' in patch) {
      const trimmed = patch.label?.trim()
      if (trimmed) {
        updated.label = trimmed
        updated.labelSource = 'confirmed'
      } else {
        delete updated.label
        delete updated.labelSource
      }
    }
    if ('category' in patch) {
      const trimmed = patch.category?.trim()
      if (trimmed) updated.category = trimmed
      else delete updated.category
    }
    if ('decorative' in patch) {
      if (patch.decorative) updated.decorative = true
      else delete updated.decorative
    }
    store.put(updated, META + imgId)
    return updated
  })
}

/** 从贴纸库移除。手账或合集仍在引用时保留图片及其源文件。 */
export async function removeFromLibrary(imgId: string): Promise<void> {
  if (isBuiltinId(imgId)) return
  const removed = await write(async (store) => {
    await migrateLibrary(store)
    store.delete(META + imgId)
    const [pages, collections] = await Promise.all([readPages(store), rows<CollectionRecord>(store, COL)])
    if (collectPageImageIds(pages).has(imgId) || collectCollectionImageIds(collections).has(imgId)) return false
    removeImage(store, imgId)
    return true
  })
  if (removed) evictImageUrl(imgId)
}

// ---------- 孤儿图片与冗余缩略图清理 ----------

export interface OrphanScanResult {
  orphanImageIds: string[]
  orphanThumbDates: string[]
  totalBytes: number
}

async function findOrphans(store: IDBObjectStore): Promise<OrphanScanResult> {
  const [pages, libraryIds, collections, images, sources, thumbs, covers] = await Promise.all([
    readPages(store), ids(store, META), rows<CollectionRecord>(store, COL),
    ids(store, IMG), ids(store, SOURCE), ids(store, THUMB), ids(store, COL_THUMB),
  ])
  const refs = new Set([...libraryIds, ...collectPageImageIds(pages), ...collectCollectionImageIds(collections)])
  const pageDates = new Set(pages.map((p) => p.date))
  const collectionIds = new Set(collections.map((c) => c.id))
  const orphanImageIds = [...new Set([...images, ...sources])].filter((id) => !refs.has(id))
  const orphanThumbDates = [
    ...thumbs.filter((date) => !pageDates.has(date)),
    ...covers.filter((id) => !collectionIds.has(id)).map((id) => COL_THUMB + id),
  ]
  const orphanKeys = [
    ...orphanImageIds.flatMap((id) => [IMG + id, SOURCE + id]),
    ...orphanThumbDates.map(thumbKey),
  ]
  const sizes = await Promise.all(orphanKeys.map(async (key) => (await read<Blob>(store, key))?.size ?? 0))
  return { orphanImageIds, orphanThumbDates, totalBytes: sizes.reduce((sum, size) => sum + size, 0) }
}

function thumbKey(entry: string) {
  return entry.startsWith(COL_THUMB) ? entry : THUMB + entry
}

export function scanOrphanStorage(): Promise<OrphanScanResult> {
  return readLibrary(findOrphans)
}

/** 重新检查和清理同属一个事务，避免在扫描与删除之间误删刚恢复的图片。 */
export async function cleanOrphanStorage(): Promise<{
  removedImages: number
  removedThumbs: number
  freedBytes: number
}> {
  const scan = await write(async (store) => {
    await migrateLibrary(store)
    const result = await findOrphans(store)
    for (const id of result.orphanImageIds) removeImage(store, id)
    for (const entry of result.orphanThumbDates) store.delete(thumbKey(entry))
    return result
  })
  for (const id of scan.orphanImageIds) evictImageUrl(id)
  return {
    removedImages: scan.orphanImageIds.length,
    removedThumbs: scan.orphanThumbDates.length,
    freedBytes: scan.totalBytes,
  }
}

// ---------- 备份 / 恢复 ----------

const LAST_BACKUP_KEY = 'pickday:last-backup-at'

export function getLastBackupAt(): number | null {
  try {
    const raw = globalThis.localStorage?.getItem(LAST_BACKUP_KEY)
    if (!raw) return null
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

export function setLastBackupAt(ts: number): void {
  try {
    if (Number.isFinite(ts) && ts > 0) {
      globalThis.localStorage?.setItem(LAST_BACKUP_KEY, String(Math.floor(ts)))
    }
  } catch {
    /* 隐私模式或存储受限时忽略 */
  }
}

export type ImportConflictStrategy = 'overwrite' | 'newer' | 'missing_only'

export interface BackupInspection {
  version: number
  exportedAt: number
  totalPages: number
  newPages: number
  conflictPages: number
  conflictDates: string[]
  imageCount: number
  stickerCount: number
}

type BackupFileIndex = Record<string, { path: string; type: string }>

interface BackupV2Manifest {
  app: 'pickday-journal'
  version: 2
  exportedAt: number
  pages: Page[]
  library: StickerMeta[]
  collections?: CollectionRecord[]
  imageFiles: BackupFileIndex
  sourceFiles?: BackupFileIndex
}

function extForMime(type: string): string {
  const norm = type.split(';')[0].trim().toLowerCase()
  switch (norm) {
    case 'application/zip':
      return 'zip'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg'
    case 'image/gif':
      return 'gif'
    case 'image/avif':
      return 'avif'
    case 'image/svg+xml':
      return 'svg'
    default:
      return 'bin'
  }
}

function safeImageBaseName(id: string, usedPaths: Set<string>, ext: string, folder: string): string {
  const clean = id.replace(/[^a-zA-Z0-9._-]/g, '_') || 'img'
  let candidate = `${folder}/${clean}.${ext}`
  let suffix = 1
  while (usedPaths.has(candidate)) {
    candidate = `${folder}/${clean}_${suffix++}.${ext}`
  }
  usedPaths.add(candidate)
  return candidate
}

export async function exportBackup(): Promise<Blob> {
  // 同一事务读取所有引用与 Blob 快照，事务外再编码 ZIP，避免同时编辑造成缺图。
  const { pages, library, collections, assets } = await readLibrary(async (store) => {
    const [pages, library, collections] = await Promise.all([
      readPages(store), rows<StickerMeta>(store, META), rows<CollectionRecord>(store, COL),
    ])
    const imageIds = new Set([
      ...library.map((s) => s.imgId), ...collectPageImageIds(pages), ...collectCollectionImageIds(collections),
    ])
    const assets = await Promise.all([...imageIds].map(async (id) => {
      const [image, source] = await Promise.all([
        read<Blob>(store, IMG + id), read<Blob>(store, SOURCE + id),
      ])
      return { id, image, source }
    }))
    return { pages: pages.reverse(), library: library.sort(byCreatedAt), collections: collections.sort(newestFirst), assets }
  })

  const exportedAt = Date.now()
  const imageFiles: BackupFileIndex = Object.create(null)
  const sourceFiles: BackupFileIndex = Object.create(null)
  const entries: ZipEntryInput[] = []
  const usedPaths = new Set<string>()
  const append = async (id: string, blob: Blob, folder: 'images' | 'sources', index: BackupFileIndex) => {
    const type = blob.type || 'application/octet-stream'
    const path = safeImageBaseName(id, usedPaths, extForMime(type), folder)
    index[id] = { path, type }
    entries.push({ name: path, data: new Uint8Array(await blob.arrayBuffer()), modTime: exportedAt })
  }
  for (const { id, image, source } of assets) {
    if (image) await append(id, image, 'images', imageFiles)
    if (source) await append(id, source, 'sources', sourceFiles)
  }

  const manifest: BackupV2Manifest = {
    app: 'pickday-journal',
    version: 2,
    exportedAt,
    pages,
    library,
    ...(collections.length > 0 ? { collections } : {}),
    imageFiles,
    ...(Object.keys(sourceFiles).length ? { sourceFiles } : {}),
  }
  entries.unshift({ name: 'manifest.json', data: JSON.stringify(manifest), modTime: exportedAt })
  const zipBlob = buildZipBlob(entries)
  setLastBackupAt(exportedAt)
  return zipBlob
}

function findManifestInZip(files: Map<string, Uint8Array>): { bytes: Uint8Array; prefix: string } | null {
  const direct = files.get('manifest.json')
  if (direct) return { bytes: direct, prefix: '' }
  for (const [name, bytes] of files) {
    if (name.endsWith('/manifest.json') && !name.startsWith('__MACOSX/')) {
      return { bytes, prefix: name.slice(0, name.length - 'manifest.json'.length) }
    }
  }
  return null
}

interface ParsedBackupManifest {
  app?: unknown
  version?: number
  exportedAt?: number
  pages?: Page[]
  library?: StickerMeta[]
  collections?: CollectionRecord[]
  imageFiles?: BackupFileIndex
  sourceFiles?: BackupFileIndex
}

interface ParsedBackup {
  version: number
  exportedAt: number
  pages: Page[]
  library: StickerMeta[]
  collections: CollectionRecord[]
  imageIds: string[]
  readImageBlob: (id: string) => Blob | null
  readSourceBlob: (id: string) => Blob | null
}

function dedupePagesByDate(rawPages: Page[]): Page[] {
  const byDate = new Map<string, Page>()
  for (const p of rawPages) {
    if (!p || typeof p.date !== 'string' || !p.date) continue
    const prev = byDate.get(p.date)
    if (!prev || (p.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) {
      byDate.set(p.date, p)
    }
  }
  return Array.from(byDate.values())
}

function dedupeCollectionsById(rawCols: CollectionRecord[] | undefined): CollectionRecord[] {
  if (!Array.isArray(rawCols)) return []
  const byId = new Map<string, CollectionRecord>()
  for (const c of rawCols) {
    if (!c || typeof c.id !== 'string' || !c.id || !Array.isArray(c.stickers)) continue
    const prev = byId.get(c.id)
    if (!prev || (c.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) {
      byId.set(c.id, c)
    }
  }
  return Array.from(byId.values())
}

async function parseBackupFile(file: Blob): Promise<ParsedBackup> {
  if (!(await isZipBlob(file))) {
    throw new Error('不是拾光的备份文件')
  }

  const files = await readZip(file)
  const found = findManifestInZip(files)
  if (!found) throw new Error('不是拾光的备份文件')

  let data: ParsedBackupManifest
  try {
    data = JSON.parse(new TextDecoder('utf-8').decode(found.bytes)) as ParsedBackupManifest
  } catch {
    throw new Error('不是拾光的备份文件')
  }

  if (data.app !== 'pickday-journal' || !Array.isArray(data.pages)) {
    throw new Error('不是拾光的备份文件')
  }

  const pages = dedupePagesByDate(data.pages)
  const library = (data.library ?? []).filter(isUserSticker)
  const collections = dedupeCollectionsById(data.collections)
  const resolveFiles = (index?: BackupFileIndex) => {
    const entries = new Map<string, { bytes: Uint8Array; type: string }>()
    for (const [id, meta] of Object.entries(index ?? {})) {
      if (isBuiltinId(id) || !meta?.path) continue
      const path = meta.path.replace(/^\/+/, '')
      const bytes = files.get(found.prefix + path) ?? files.get(path)
      if (!bytes) throw new Error('备份文件不完整，缺少 ' + path)
      entries.set(id, { bytes, type: meta.type || 'application/octet-stream' })
    }
    return {
      ids: Array.from(entries.keys()),
      read: (id: string) => {
        const entry = entries.get(id)
        return entry ? new Blob([entry.bytes.slice().buffer], { type: entry.type }) : null
      },
    }
  }
  const images = resolveFiles(data.imageFiles)
  const sources = resolveFiles(data.sourceFiles)

  return {
    version: typeof data.version === 'number' ? data.version : 2,
    exportedAt: typeof data.exportedAt === 'number' ? data.exportedAt : 0,
    pages,
    library,
    collections,
    imageIds: images.ids,
    readImageBlob: images.read,
    readSourceBlob: sources.read,
  }
}

function collectPageImageIds(pages: Page[]): Set<string> {
  const ids = new Set<string>()
  for (const p of pages) {
    for (const it of p.items) {
      if (it.kind === 'sticker' && it.imgId && !isBuiltinId(it.imgId)) {
        ids.add(it.imgId)
      }
    }
  }
  return ids
}

function collectCollectionImageIds(collections: CollectionRecord[]): Set<string> {
  const ids = new Set<string>()
  for (const c of collections) {
    for (const s of c.stickers ?? []) {
      if (s.imgId && !isBuiltinId(s.imgId)) {
        ids.add(s.imgId)
      }
    }
  }
  return ids
}

/** 预检 ZIP v2 备份文件，不写入数据库，返回新增与冲突摘要 */
export async function inspectBackup(file: Blob): Promise<BackupInspection> {
  const [parsed, dates] = await Promise.all([parseBackupFile(file), db('readonly', (store) => ids(store, PAGE))])
  const localDates = new Set(dates)

  const conflictDates: string[] = []
  let newPages = 0

  for (const p of parsed.pages) {
    if (localDates.has(p.date)) {
      conflictDates.push(p.date)
    } else {
      newPages++
    }
  }
  conflictDates.sort((a, b) => (a < b ? 1 : -1))

  return {
    version: parsed.version,
    exportedAt: parsed.exportedAt,
    totalPages: parsed.pages.length,
    newPages,
    conflictPages: conflictDates.length,
    conflictDates,
    imageCount: parsed.imageIds.length,
    stickerCount: parsed.library.length,
  }
}

/** 冲突判断、写图、元数据和索引更新在同一事务内，空间不足时不会只恢复一半。 */
export async function importBackup(
  file: Blob,
  opts?: { strategy?: ImportConflictStrategy },
): Promise<{ pages: number; skipped: number; images: number }> {
  const strategy = opts?.strategy ?? 'overwrite'
  const parsed = await parseBackupFile(file)
  const result = await write(async (store) => {
    await migrateLibrary(store)
    const [localPages, localCollections, localMeta, localImages, localSources] = await Promise.all([
      readPages(store), rows<CollectionRecord>(store, COL),
      ids(store, META), ids(store, IMG), ids(store, SOURCE),
    ])
    const pageIndex = new Map(localPages.map((p) => [p.date, p]))
    const collectionIndex = new Map(localCollections.map((c) => [c.id, c]))
    const accept = (existing: { updatedAt: number } | undefined, incoming: { updatedAt: number }) =>
      !existing || strategy === 'overwrite' ||
      (strategy === 'newer' && (incoming.updatedAt ?? 0) > (existing.updatedAt ?? 0))

    const pages = parsed.pages.filter((p) => accept(pageIndex.get(p.date), p))
    const collections = parsed.collections.filter((c) => accept(collectionIndex.get(c.id), c))
    // 不写入仅被跳过的冲突页引用的图片，也不覆盖跳过页面引用的现有素材。
    const kept = new Set([
      ...collectPageImageIds(pages), ...collectCollectionImageIds(collections), ...parsed.library.map((s) => s.imgId),
    ])
    const stickers = new Set(localMeta)
    const images = new Set(localImages)
    const sources = new Set(localSources)
    const writtenIds: string[] = []
    for (const id of kept) {
      if (strategy === 'overwrite' || !images.has(id)) {
        const image = parsed.readImageBlob(id)
        if (image) {
          store.put(image, IMG + id)
          writtenIds.push(id)
        }
      }
      if (strategy === 'overwrite' || !sources.has(id)) {
        const source = parsed.readSourceBlob(id)
        if (source) store.put(source, SOURCE + id)
      }
    }
    for (const p of pages) putPage(store, p)
    for (const c of collections) putCollection(store, c)
    for (const meta of parsed.library) {
      if (strategy === 'overwrite' || !stickers.has(meta.imgId)) store.put(meta, META + meta.imgId)
    }
    return { pages: pages.length, skipped: parsed.pages.length - pages.length, writtenIds }
  })
  for (const id of result.writtenIds) evictImageUrl(id)
  return { pages: result.pages, skipped: result.skipped, images: result.writtenIds.length }
}

export async function requestPersist() {
  try {
    await navigator.storage?.persist?.()
  } catch {
    /* 不支持就算了 */
  }
}
