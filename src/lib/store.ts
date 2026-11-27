// 所有数据都只存在本机 IndexedDB 里
import { createStore, del, get, getMany, keys, set } from 'idb-keyval'
import { BUILTIN_STICKERS, isBuiltinId, renderBuiltinPngBlob } from './builtins'
import { evictImageUrl } from './images'
import type { Page, StickerMeta } from './types'
import { uid } from './types'
import { buildZipBlob, isZipBlob, readZip, type ZipEntryInput } from './zip'

const db = createStore('pickday-journal', 'kv')

const PAGE = 'page:'
const IMG = 'img:'
const THUMB = 'thumb:'
const LIB = 'library'

export function emptyPage(date: string): Page {
  return { date, paper: 'grid', weather: 'sunny', mood: 'happy', items: [], updatedAt: 0 }
}

export async function loadPage(date: string): Promise<Page> {
  return (await get<Page>(PAGE + date, db)) ?? emptyPage(date)
}

export async function savePage(page: Page): Promise<void> {
  await set(PAGE + page.date, page, db)
}

export async function deletePage(date: string): Promise<void> {
  await del(PAGE + date, db)
  await del(THUMB + date, db)
}

export async function listPages(): Promise<Page[]> {
  const ks = (await keys<string>(db)).filter((k) => typeof k === 'string' && k.startsWith(PAGE))
  const pages = (await getMany<Page>(ks, db)).filter((p): p is Page => !!p)
  return pages.sort((a, b) => (a.date < b.date ? 1 : -1))
}

// iOS 较老版本的 IndexedDB 存 Blob 不稳定，统一存 ArrayBuffer + type
interface StoredBlob {
  type: string
  buf: ArrayBuffer
}

async function putBlob(key: string, blob: Blob) {
  const rec: StoredBlob = { type: blob.type, buf: await blob.arrayBuffer() }
  await set(key, rec, db)
}

async function getBlob(key: string): Promise<Blob | null> {
  const rec = await get<StoredBlob>(key, db)
  return rec ? new Blob([rec.buf], { type: rec.type }) : null
}

export async function saveImage(blob: Blob, id = uid()): Promise<string> {
  await putBlob(IMG + id, blob)
  return id
}

export const getImage = (id: string): Promise<Blob | null> =>
  isBuiltinId(id) ? renderBuiltinPngBlob(id, 512) : getBlob(IMG + id)

export async function deleteImage(id: string): Promise<void> {
  evictImageUrl(id)
  await del(IMG + id, db)
}

export const saveThumb = (date: string, blob: Blob) => putBlob(THUMB + date, blob)
export const getThumb = (date: string) => getBlob(THUMB + date)

async function loadUserLibrary(): Promise<StickerMeta[]> {
  const raw = (await get<StickerMeta[]>(LIB, db)) ?? []
  return raw.filter((s) => s && !isBuiltinId(s.imgId) && !s.builtin)
}

export async function loadLibrary(): Promise<StickerMeta[]> {
  const userStickers = await loadUserLibrary()
  return [...userStickers, ...BUILTIN_STICKERS]
}

export async function addToLibrary(meta: StickerMeta): Promise<void> {
  if (isBuiltinId(meta.imgId) || meta.builtin) return
  const userStickers = await loadUserLibrary()
  await set(LIB, [meta, ...userStickers.filter((s) => s.imgId !== meta.imgId)], db)
}

/** 更新自制贴纸的名称、分类或装饰属性（内置贴纸忽略） */
export async function updateStickerMeta(
  imgId: string,
  patch: Partial<Pick<StickerMeta, 'label' | 'category' | 'decorative'>>,
): Promise<StickerMeta | null> {
  if (!imgId || isBuiltinId(imgId)) return null
  const lib = await loadUserLibrary()
  const idx = lib.findIndex((s) => s.imgId === imgId)
  if (idx === -1) return null
  const current = lib[idx]
  if (current.builtin) return null

  const updated: StickerMeta = { ...current }
  if ('label' in patch) {
    const trimmed = patch.label?.trim()
    if (trimmed) updated.label = trimmed
    else delete updated.label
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

  const next = [...lib]
  next[idx] = updated
  await set(LIB, next, db)
  return updated
}

/** 从贴纸库删除；如果没有任何手账页在用这张图，就把图片（和它的原图）也删掉 */
export async function removeFromLibrary(imgId: string): Promise<void> {
  if (isBuiltinId(imgId)) return
  const lib = await loadUserLibrary()
  const meta = lib.find((s) => s.imgId === imgId)
  await set(
    LIB,
    lib.filter((s) => s.imgId !== imgId),
    db,
  )
  const pages = await listPages()
  const used = pages.some((p) => p.items.some((it) => it.kind === 'sticker' && it.imgId === imgId))
  if (used) return
  await deleteImage(imgId)
  if (meta?.photoId && !isBuiltinId(meta.photoId)) await deleteImage(meta.photoId)
}

// ---------- 孤儿图片与冗余缩略图清理 ----------

export interface OrphanScanResult {
  orphanImageIds: string[]
  orphanThumbDates: string[]
  totalBytes: number
}

/** 扫描 IndexedDB 中不再被任何手账页或贴纸库引用的孤儿图片与过期缩略图 */
export async function scanOrphanStorage(): Promise<OrphanScanResult> {
  const [allKeys, pages, library] = await Promise.all([keys<string>(db), listPages(), loadUserLibrary()])

  const referencedIds = new Set<string>()
  for (const s of library) {
    if (s.imgId && !isBuiltinId(s.imgId)) referencedIds.add(s.imgId)
    if (s.photoId && !isBuiltinId(s.photoId)) referencedIds.add(s.photoId)
  }

  const pageDates = new Set<string>()
  for (const p of pages) {
    if (p.date) pageDates.add(p.date)
    for (const it of p.items) {
      if (it.kind === 'sticker') {
        if (it.imgId && !isBuiltinId(it.imgId)) referencedIds.add(it.imgId)
        if (it.photoId && !isBuiltinId(it.photoId)) referencedIds.add(it.photoId)
      }
    }
  }

  const orphanImageIds: string[] = []
  const orphanThumbDates: string[] = []
  const orphanKeys: string[] = []

  for (const rawKey of allKeys) {
    if (typeof rawKey !== 'string') continue
    if (rawKey.startsWith(IMG)) {
      const id = rawKey.slice(IMG.length)
      if (!referencedIds.has(id)) {
        orphanImageIds.push(id)
        orphanKeys.push(rawKey)
      }
    } else if (rawKey.startsWith(THUMB)) {
      const date = rawKey.slice(THUMB.length)
      if (!pageDates.has(date)) {
        orphanThumbDates.push(date)
        orphanKeys.push(rawKey)
      }
    }
  }

  let totalBytes = 0
  if (orphanKeys.length > 0) {
    const records = await getMany<StoredBlob | undefined>(orphanKeys, db)
    for (const rec of records) {
      if (rec?.buf && typeof rec.buf.byteLength === 'number') {
        totalBytes += rec.buf.byteLength
      }
    }
  }

  return { orphanImageIds, orphanThumbDates, totalBytes }
}

/** 清理扫描出的所有孤儿图片与冗余缩略图，同时驱逐对应内存 ObjectURL */
export async function cleanOrphanStorage(): Promise<{
  removedImages: number
  removedThumbs: number
  freedBytes: number
}> {
  const scan = await scanOrphanStorage()
  for (const id of scan.orphanImageIds) {
    evictImageUrl(id)
    await del(IMG + id, db)
  }
  for (const date of scan.orphanThumbDates) {
    await del(THUMB + date, db)
  }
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

interface BackupV1 {
  app: 'pickday-journal' | 'xiaorizi-journal'
  version: 1
  exportedAt: number
  pages: Page[]
  library: StickerMeta[]
  images: Record<string, string> // imgId -> dataURL
}

interface BackupV2Manifest {
  app: 'pickday-journal' | 'xiaorizi-journal'
  version: 2
  exportedAt: number
  pages: Page[]
  library: StickerMeta[]
  imageFiles: Record<string, { path: string; type: string }>
}

function extForMime(type: string): string {
  const norm = type.split(';')[0].trim().toLowerCase()
  switch (norm) {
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

function safeImageBaseName(id: string, usedPaths: Set<string>, ext: string): string {
  const clean = id.replace(/[^a-zA-Z0-9._-]/g, '_') || 'img'
  let candidate = `images/${clean}.${ext}`
  let suffix = 1
  while (usedPaths.has(candidate)) {
    candidate = `images/${clean}_${suffix++}.${ext}`
  }
  usedPaths.add(candidate)
  return candidate
}

function isSupportedBackupApp(app: unknown): boolean {
  return app === 'pickday-journal' || app === 'xiaorizi-journal'
}

export async function exportBackup(): Promise<Blob> {
  const pages = await listPages()
  const library = await loadUserLibrary()
  const ids = new Set<string>()
  for (const s of library) {
    if (!isBuiltinId(s.imgId)) ids.add(s.imgId)
    if (s.photoId && !isBuiltinId(s.photoId)) ids.add(s.photoId)
  }
  for (const p of pages) {
    for (const it of p.items) {
      if (it.kind === 'sticker') {
        if (!isBuiltinId(it.imgId)) ids.add(it.imgId)
        if (it.photoId && !isBuiltinId(it.photoId)) ids.add(it.photoId)
      }
    }
  }

  const exportedAt = Date.now()
  const imageFiles: Record<string, { path: string; type: string }> = {}
  const imageEntries: ZipEntryInput[] = []
  const usedPaths = new Set<string>()

  for (const id of ids) {
    if (isBuiltinId(id)) continue
    const blob = await getImage(id)
    if (!blob) continue
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const type = blob.type || 'application/octet-stream'
    const ext = extForMime(type)
    const path = safeImageBaseName(id, usedPaths, ext)
    imageFiles[id] = { path, type }
    imageEntries.push({ name: path, data: bytes, modTime: exportedAt })
  }

  const manifest: BackupV2Manifest = {
    app: 'pickday-journal',
    version: 2,
    exportedAt,
    pages,
    library,
    imageFiles,
  }

  const entries: ZipEntryInput[] = [
    { name: 'manifest.json', data: JSON.stringify(manifest), modTime: exportedAt },
    ...imageEntries,
  ]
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
  imageFiles?: Record<string, { path: string; type: string }>
  images?: Record<string, string>
}

interface ParsedBackup {
  version: number
  exportedAt: number
  pages: Page[]
  library: StickerMeta[]
  imageIds: string[]
  readImageBlob: (id: string) => Promise<Blob | null>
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

async function parseBackupFile(file: Blob): Promise<ParsedBackup> {
  if (await isZipBlob(file)) {
    const files = await readZip(file)
    const found = findManifestInZip(files)
    if (!found) throw new Error('不是拾光的备份文件')

    let data: ParsedBackupManifest
    try {
      data = JSON.parse(new TextDecoder('utf-8').decode(found.bytes)) as ParsedBackupManifest
    } catch {
      throw new Error('不是拾光的备份文件')
    }

    if (!isSupportedBackupApp(data.app) || !Array.isArray(data.pages)) {
      throw new Error('不是拾光的备份文件')
    }

    const pages = dedupePagesByDate(data.pages)
    const library = (data.library ?? []).filter((s) => s && !isBuiltinId(s.imgId) && !s.builtin)

    if (data.imageFiles && typeof data.imageFiles === 'object') {
      const resolvedEntries = new Map<string, { bytes: Uint8Array; type: string }>()
      for (const [id, meta] of Object.entries(data.imageFiles)) {
        if (isBuiltinId(id) || !meta?.path) continue
        const cleanPath = meta.path.replace(/^\/+/, '')
        const bytes = files.get(found.prefix + cleanPath) ?? files.get(cleanPath)
        if (!bytes) continue
        resolvedEntries.set(id, { bytes, type: meta.type || 'application/octet-stream' })
      }
      return {
        version: typeof data.version === 'number' ? data.version : 2,
        exportedAt: typeof data.exportedAt === 'number' ? data.exportedAt : 0,
        pages,
        library,
        imageIds: Array.from(resolvedEntries.keys()),
        readImageBlob: async (id) => {
          const entry = resolvedEntries.get(id)
          if (!entry) return null
          return new Blob([entry.bytes.slice().buffer], { type: entry.type })
        },
      }
    }

    const inlineImages = data.images && typeof data.images === 'object' ? data.images : {}
    const imageIds = Object.keys(inlineImages).filter((id) => !isBuiltinId(id))
    return {
      version: typeof data.version === 'number' ? data.version : 2,
      exportedAt: typeof data.exportedAt === 'number' ? data.exportedAt : 0,
      pages,
      library,
      imageIds,
      readImageBlob: async (id) => {
        const url = inlineImages[id]
        if (!url) return null
        return (await fetch(url)).blob()
      },
    }
  }

  let data: BackupV1
  try {
    data = JSON.parse(await file.text()) as BackupV1
  } catch {
    throw new Error('不是拾光的备份文件')
  }
  if (!isSupportedBackupApp(data.app) || !Array.isArray(data.pages)) {
    throw new Error('不是拾光的备份文件')
  }

  const pages = dedupePagesByDate(data.pages)
  const library = (data.library ?? []).filter((s) => s && !isBuiltinId(s.imgId) && !s.builtin)
  const inlineImages = data.images && typeof data.images === 'object' ? data.images : {}
  const imageIds = Object.keys(inlineImages).filter((id) => !isBuiltinId(id))

  return {
    version: typeof data.version === 'number' ? data.version : 1,
    exportedAt: typeof data.exportedAt === 'number' ? data.exportedAt : 0,
    pages,
    library,
    imageIds,
    readImageBlob: async (id) => {
      const url = inlineImages[id]
      if (!url) return null
      return (await fetch(url)).blob()
    },
  }
}

function collectPageImageIds(pages: Page[]): Set<string> {
  const ids = new Set<string>()
  for (const p of pages) {
    for (const it of p.items) {
      if (it.kind === 'sticker') {
        if (it.imgId && !isBuiltinId(it.imgId)) ids.add(it.imgId)
        if (it.photoId && !isBuiltinId(it.photoId)) ids.add(it.photoId)
      }
    }
  }
  return ids
}

/** 预检备份文件（支持 ZIP v2 与旧版 JSON v1），不写入数据库，返回新增与冲突摘要 */
export async function inspectBackup(file: Blob): Promise<BackupInspection> {
  const [parsed, localPages] = await Promise.all([parseBackupFile(file), listPages()])
  const localDates = new Set(localPages.map((p) => p.date))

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

/** 合并导入：自动识别 v2 .zip 与旧版 v1 .json 备份；支持冲突策略并自动失效过期缩略图 */
export async function importBackup(
  file: Blob,
  opts?: { strategy?: ImportConflictStrategy },
): Promise<{ pages: number; skipped: number; images: number }> {
  const strategy: ImportConflictStrategy = opts?.strategy ?? 'overwrite'
  const [parsed, localPages, existingLib] = await Promise.all([
    parseBackupFile(file),
    listPages(),
    loadUserLibrary(),
  ])

  const localByDate = new Map(localPages.map((p) => [p.date, p]))
  const pagesToWrite: Page[] = []
  const skippedPages: Page[] = []
  const overwrittenDates: string[] = []

  for (const incoming of parsed.pages) {
    const local = localByDate.get(incoming.date)
    if (!local) {
      pagesToWrite.push(incoming)
      continue
    }

    if (strategy === 'overwrite') {
      pagesToWrite.push(incoming)
      overwrittenDates.push(incoming.date)
    } else if (strategy === 'newer') {
      if ((incoming.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
        pagesToWrite.push(incoming)
        overwrittenDates.push(incoming.date)
      } else {
        skippedPages.push(incoming)
      }
    } else {
      // missing_only
      skippedPages.push(incoming)
    }
  }

  const haveLibIds = new Set(existingLib.map((s) => s.imgId))
  const newLibStickers = parsed.library.filter((s) => !haveLibIds.has(s.imgId))

  // 若有被跳过的冲突页，避免把它独占的图片作为孤儿写入数据库
  const skippedOnlyImageIds = new Set<string>()
  if (skippedPages.length > 0) {
    const keptIds = collectPageImageIds(pagesToWrite)
    for (const s of parsed.library) {
      if (s.imgId && !isBuiltinId(s.imgId)) keptIds.add(s.imgId)
      if (s.photoId && !isBuiltinId(s.photoId)) keptIds.add(s.photoId)
    }
    for (const id of collectPageImageIds(skippedPages)) {
      if (!keptIds.has(id)) skippedOnlyImageIds.add(id)
    }
  }

  let imageCount = 0
  for (const id of parsed.imageIds) {
    if (isBuiltinId(id) || skippedOnlyImageIds.has(id)) continue
    const blob = await parsed.readImageBlob(id)
    if (!blob) continue
    await saveImage(blob, id)
    evictImageUrl(id)
    imageCount++
  }

  for (const p of pagesToWrite) {
    await savePage(p)
  }

  // 被覆盖的旧日期失效缩略图，让首页按需重新渲染最新封面
  for (const date of overwrittenDates) {
    await del(THUMB + date, db)
  }

  const mergedLib = [...existingLib, ...newLibStickers]
  mergedLib.sort((a, b) => b.createdAt - a.createdAt)
  await set(LIB, mergedLib, db)

  return {
    pages: pagesToWrite.length,
    skipped: skippedPages.length,
    images: imageCount,
  }
}

export async function requestPersist() {
  try {
    await navigator.storage?.persist?.()
  } catch {
    /* 不支持就算了 */
  }
}
