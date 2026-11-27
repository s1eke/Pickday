// 所有数据都只存在本机 IndexedDB 里
import { createStore, del, get, getMany, keys, set } from 'idb-keyval'
import { BUILTIN_STICKERS, isBuiltinId, renderBuiltinPngBlob } from './builtins'
import type { Page, StickerMeta } from './types'
import { uid } from './types'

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
export const deleteImage = (id: string) => del(IMG + id, db)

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

interface Backup {
  app: 'pickday-journal' | 'xiaorizi-journal'
  version: 1
  exportedAt: number
  pages: Page[]
  library: StickerMeta[]
  images: Record<string, string> // imgId -> dataURL
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(fr.result as string)
    fr.onerror = () => reject(fr.error)
    fr.readAsDataURL(blob)
  })
}

export async function exportBackup(): Promise<Blob> {
  const pages = await listPages()
  const library = (await loadLibrary()).filter((s) => !isBuiltinId(s.imgId) && !s.builtin)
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
  const images: Record<string, string> = {}
  for (const id of ids) {
    if (isBuiltinId(id)) continue
    const blob = await getImage(id)
    if (blob) images[id] = await blobToDataUrl(blob)
  }
  const data: Backup = { app: 'pickday-journal', version: 1, exportedAt: Date.now(), pages, library, images }
  return new Blob([JSON.stringify(data)], { type: 'application/json' })
}

/** 合并导入：同一天的手账以备份为准，贴纸库去重 */
export async function importBackup(file: Blob): Promise<{ pages: number; images: number }> {
  const data = JSON.parse(await file.text()) as Backup
  if (((data.app as string) !== 'pickday-journal' && (data.app as string) !== 'xiaorizi-journal') || !Array.isArray(data.pages))
    throw new Error('不是拾光的备份文件')
  let imageCount = 0
  for (const [id, url] of Object.entries(data.images ?? {})) {
    if (isBuiltinId(id)) continue
    const blob = await (await fetch(url)).blob()
    await saveImage(blob, id)
    imageCount++
  }
  for (const p of data.pages) await savePage(p)
  const lib = await loadUserLibrary()
  const have = new Set(lib.map((s) => s.imgId))
  const merged = [
    ...lib,
    ...(data.library ?? []).filter((s) => s && !isBuiltinId(s.imgId) && !s.builtin && !have.has(s.imgId)),
  ]
  merged.sort((a, b) => b.createdAt - a.createdAt)
  await set(LIB, merged, db)
  return { pages: data.pages.length, images: imageCount }
}

export async function requestPersist() {
  try {
    await navigator.storage?.persist?.()
  } catch {
    /* 不支持就算了 */
  }
}
