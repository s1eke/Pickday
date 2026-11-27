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

/** 更新自制贴纸的名称或分类（内置贴纸忽略） */
export async function updateStickerMeta(
  imgId: string,
  patch: Partial<Pick<StickerMeta, 'label' | 'category'>>,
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

async function mergeImportedPagesAndLibrary(pages: Page[], incomingLibrary: StickerMeta[] | undefined): Promise<void> {
  for (const p of pages) await savePage(p)
  const lib = await loadUserLibrary()
  const have = new Set(lib.map((s) => s.imgId))
  const merged = [
    ...lib,
    ...(incomingLibrary ?? []).filter((s) => s && !isBuiltinId(s.imgId) && !s.builtin && !have.has(s.imgId)),
  ]
  merged.sort((a, b) => b.createdAt - a.createdAt)
  await set(LIB, merged, db)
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

async function importBackupZip(file: Blob): Promise<{ pages: number; images: number }> {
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

  let imageCount = 0
  if (data.imageFiles && typeof data.imageFiles === 'object') {
    for (const [id, meta] of Object.entries(data.imageFiles)) {
      if (isBuiltinId(id) || !meta?.path) continue
      const cleanPath = meta.path.replace(/^\/+/, '')
      const bytes = files.get(found.prefix + cleanPath) ?? files.get(cleanPath)
      if (!bytes) continue
      const blob = new Blob([bytes.slice().buffer], { type: meta.type || 'application/octet-stream' })
      await saveImage(blob, id)
      evictImageUrl(id)
      imageCount++
    }
  } else if (data.images && typeof data.images === 'object') {
    for (const [id, url] of Object.entries(data.images)) {
      if (isBuiltinId(id)) continue
      const blob = await (await fetch(url)).blob()
      await saveImage(blob, id)
      evictImageUrl(id)
      imageCount++
    }
  }

  await mergeImportedPagesAndLibrary(data.pages, data.library)
  return { pages: data.pages.length, images: imageCount }
}

async function importBackupJson(file: Blob): Promise<{ pages: number; images: number }> {
  let data: BackupV1
  try {
    data = JSON.parse(await file.text()) as BackupV1
  } catch {
    throw new Error('不是拾光的备份文件')
  }
  if (!isSupportedBackupApp(data.app) || !Array.isArray(data.pages)) {
    throw new Error('不是拾光的备份文件')
  }
  let imageCount = 0
  for (const [id, url] of Object.entries(data.images ?? {})) {
    if (isBuiltinId(id)) continue
    const blob = await (await fetch(url)).blob()
    await saveImage(blob, id)
    evictImageUrl(id)
    imageCount++
  }
  await mergeImportedPagesAndLibrary(data.pages, data.library)
  return { pages: data.pages.length, images: imageCount }
}

/** 合并导入：自动识别 v2 .zip 与旧版 v1 .json 备份；同一天的手账以备份为准，贴纸库去重 */
export async function importBackup(file: Blob): Promise<{ pages: number; images: number }> {
  if (await isZipBlob(file)) {
    return importBackupZip(file)
  }
  return importBackupJson(file)
}

export async function requestPersist() {
  try {
    await navigator.storage?.persist?.()
  } catch {
    /* 不支持就算了 */
  }
}
