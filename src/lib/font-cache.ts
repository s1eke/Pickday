// 可选按需下载的离线手写字体包（霞鹜文楷屏幕阅读版 LXGW WenKai Screen，标准常用字子集约 2.1 MB，OFL 开源协议）
// - 存储优先使用 Cache API（pickday-font-v1），不可用时自动降级到 idb-keyval
// - 开关状态持久化到 localStorage（pickday:handfont-enabled），作用范围持久化到 pickday:handfont-scope（默认 global 全局生效）
// - 通过原生 FontFace API 注册为 "LXGW WenKai Screen"，并同步 html[data-handfont] / html[data-handfont-scope] 实现全局实时切换
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval'

export const FONT_FAMILY_NAME = 'LXGW WenKai Screen'
export const FONT_CACHE_NAME = 'pickday-font-v1'
export const FONT_CACHE_KEY = 'https://pickday.local/fonts/lxgw-wenkai-screen.woff2'
export const FONT_IDB_KEY = 'pickday:handfont-woff2-v1'
export const FONT_ENABLED_KEY = 'pickday:handfont-enabled'
export const FONT_SCOPE_KEY = 'pickday:handfont-scope'
export const FONT_EXPECTED_BYTES = 2_160_696
export const FONT_MIN_BYTES = 400 * 1024

export const FONT_SOURCES: readonly { label: string; url: string }[] = [
  {
    label: 'jsDelivr CDN',
    url: 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-subset@1.235.2/woff2/lxgwwenkaiscreen.subset.v1.235.standard.woff2',
  },
  {
    label: 'Fastly 镜像',
    url: 'https://fastly.jsdelivr.net/npm/lxgw-wenkai-subset@1.235.2/woff2/lxgwwenkaiscreen.subset.v1.235.standard.woff2',
  },
  {
    label: 'unpkg 镜像',
    url: 'https://unpkg.com/lxgw-wenkai-subset@1.235.2/woff2/lxgwwenkaiscreen.subset.v1.235.standard.woff2',
  },
]

export type FontCacheSource = 'cache' | 'idb' | 'none'
export type FontScope = 'global' | 'journal'

export interface FontCacheState {
  cached: boolean
  enabled: boolean
  loaded: boolean
  scope: FontScope
  source: FontCacheSource
  bytes: number
}

export interface FontDownloadProgress {
  loaded: number
  total: number
  percent: number
  sourceLabel: string
}

let activeFace: FontFace | null = null
let pendingInit: Promise<boolean> | null = null

/** 校验 WOFF2 二进制头魔数 ('wOF2' = 0x77 0x4f 0x46 0x32) 与最小体积 */
export function isLikelyValidWoff2(bytes: Uint8Array): boolean {
  if (bytes.byteLength < FONT_MIN_BYTES) return false
  return bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32
}

export function isFontEnabled(): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(FONT_ENABLED_KEY)
    return raw === '1' || raw === 'true'
  } catch {
    return false
  }
}

export function getFontScope(): FontScope {
  try {
    const raw = globalThis.localStorage?.getItem(FONT_SCOPE_KEY)
    return raw === 'journal' ? 'journal' : 'global'
  } catch {
    return 'global'
  }
}

function writeFontEnabledFlag(enabled: boolean): void {
  try {
    globalThis.localStorage?.setItem(FONT_ENABLED_KEY, enabled ? '1' : '0')
  } catch {
    /* 隐私模式或存储受限时忽略 */
  }
}

function writeFontScopeFlag(scope: FontScope): void {
  try {
    globalThis.localStorage?.setItem(FONT_SCOPE_KEY, scope)
  } catch {
    /* 隐私模式或存储受限时忽略 */
  }
}

function syncDocumentFontAttributes(active: boolean, scope: FontScope = getFontScope()): void {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.handfont = active ? 'on' : 'off'
      document.documentElement.dataset.handfontScope = scope
    }
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pickday:fontchange', { detail: { active, scope } }))
    }
  } catch {
    /* 忽略非浏览器环境异常 */
  }
}

/** 切换手写字体生效范围：global（整个应用与手账，默认）或 journal（仅手账内容与导出） */
export function setFontScope(scope: FontScope): void {
  const normalized: FontScope = scope === 'journal' ? 'journal' : 'global'
  writeFontScopeFlag(normalized)
  syncDocumentFontAttributes(activeFace !== null && isFontEnabled(), normalized)
}

async function openFontCache(): Promise<Cache | null> {
  try {
    if (typeof caches === 'undefined') return null
    return await caches.open(FONT_CACHE_NAME)
  } catch {
    return null
  }
}

async function readFontBytesFromCache(): Promise<ArrayBuffer | null> {
  const cache = await openFontCache()
  if (!cache) return null
  try {
    const res = await cache.match(FONT_CACHE_KEY)
    if (!res || !res.ok) return null
    const buf = await res.arrayBuffer()
    if (!isLikelyValidWoff2(new Uint8Array(buf))) {
      await cache.delete(FONT_CACHE_KEY).catch(() => undefined)
      return null
    }
    return buf
  } catch {
    return null
  }
}

async function readFontBytesFromIdb(): Promise<ArrayBuffer | null> {
  try {
    const stored = await idbGet<ArrayBuffer | Uint8Array>(FONT_IDB_KEY)
    if (!stored) return null
    const u8 =
      stored instanceof Uint8Array
        ? stored
        : stored instanceof ArrayBuffer
          ? new Uint8Array(stored)
          : null
    if (!u8 || !isLikelyValidWoff2(u8)) {
      await idbDel(FONT_IDB_KEY).catch(() => undefined)
      return null
    }
    return u8.slice().buffer
  } catch {
    return null
  }
}

async function readCachedFontBytes(): Promise<ArrayBuffer | null> {
  const fromCache = await readFontBytesFromCache()
  if (fromCache) return fromCache
  return readFontBytesFromIdb()
}

async function persistFontBytes(bytes: Uint8Array): Promise<'cache' | 'idb'> {
  const ownedBuf = bytes.slice().buffer
  const cache = await openFontCache()
  if (cache) {
    try {
      const res = new Response(ownedBuf, {
        status: 200,
        headers: {
          'Content-Type': 'font/woff2',
          'Content-Length': String(bytes.byteLength),
        },
      })
      await cache.put(FONT_CACHE_KEY, res)
      await idbDel(FONT_IDB_KEY).catch(() => undefined)
      return 'cache'
    } catch {
      /* Cache API 写入受限时回退至 IndexedDB */
    }
  }

  try {
    await idbSet(FONT_IDB_KEY, ownedBuf)
    return 'idb'
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/quota|storage|disk|full/i.test(msg)) {
      throw new Error('设备剩余存储空间不足，无法保存手写字体包')
    }
    throw new Error('无法将手写字体保存到本地缓存')
  }
}

function unloadFontFace(): void {
  if (activeFace) {
    try {
      if (typeof document !== 'undefined' && document.fonts) {
        document.fonts.delete(activeFace)
      }
    } catch {
      /* 忽略卸载异常 */
    }
    activeFace = null
  }
  syncDocumentFontAttributes(false)
}

/** 查询当前离线字体包缓存状态、启用开关与生效范围 */
export async function getFontCacheState(): Promise<FontCacheState> {
  const enabledPref = isFontEnabled()
  const scope = getFontScope()

  const cache = await openFontCache()
  if (cache) {
    try {
      const res = await cache.match(FONT_CACHE_KEY)
      if (res && res.ok) {
        const headerLen = Number(res.headers.get('content-length') || '0')
        if (headerLen >= FONT_MIN_BYTES) {
          return {
            cached: true,
            enabled: enabledPref,
            loaded: activeFace !== null,
            scope,
            source: 'cache',
            bytes: headerLen,
          }
        }
        const blob = await res.blob()
        if (blob.size >= FONT_MIN_BYTES) {
          return {
            cached: true,
            enabled: enabledPref,
            loaded: activeFace !== null,
            scope,
            source: 'cache',
            bytes: blob.size,
          }
        }
      }
    } catch {
      /* 忽略并检查 IDB 回退层 */
    }
  }

  try {
    const stored = await idbGet<ArrayBuffer | Uint8Array>(FONT_IDB_KEY)
    const size =
      stored instanceof Uint8Array ? stored.byteLength : stored instanceof ArrayBuffer ? stored.byteLength : 0
    if (size >= FONT_MIN_BYTES) {
      return {
        cached: true,
        enabled: enabledPref,
        loaded: activeFace !== null,
        scope,
        source: 'idb',
        bytes: size,
      }
    }
  } catch {
    /* 忽略 */
  }

  return {
    cached: false,
    enabled: false,
    loaded: false,
    scope,
    source: 'none',
    bytes: 0,
  }
}

/** 若本地已缓存且开启了手写字体，将其加载并注册到 document.fonts（名称 "LXGW WenKai Screen"） */
export async function initCachedFont(): Promise<boolean> {
  if (!isFontEnabled()) {
    unloadFontFace()
    return false
  }
  if (activeFace) {
    syncDocumentFontAttributes(true)
    return true
  }
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
    return false
  }
  if (pendingInit) return pendingInit

  pendingInit = (async () => {
    try {
      const buf = await readCachedFontBytes()
      if (!buf) {
        syncDocumentFontAttributes(false)
        return false
      }
      if (!isFontEnabled()) {
        syncDocumentFontAttributes(false)
        return false
      }
      const face = new FontFace(FONT_FAMILY_NAME, buf, {
        style: 'normal',
        display: 'swap',
      })
      const loaded = await face.load()
      if (!isFontEnabled()) {
        syncDocumentFontAttributes(false)
        return false
      }
      document.fonts.add(loaded)
      activeFace = loaded
      syncDocumentFontAttributes(true)
      return true
    } catch {
      syncDocumentFontAttributes(false)
      return false
    } finally {
      pendingInit = null
    }
  })()

  return pendingInit
}

/** 供 Canvas 导出在绘制文字前等待缓存手写字体就绪（带超时兜底，不阻塞导出） */
export async function waitForCachedFont(timeoutMs = 800): Promise<void> {
  const tasks: Promise<unknown>[] = []
  if (isFontEnabled() && !activeFace) {
    tasks.push(initCachedFont().catch(() => false))
  }
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    tasks.push(document.fonts.ready.catch(() => undefined))
  }
  if (tasks.length === 0) return
  await Promise.race([Promise.all(tasks), new Promise((r) => setTimeout(r, timeoutMs))])
}

/** 开启或关闭已缓存的手写字体（立即生效，无需刷新页面） */
export async function setFontEnabled(enabled: boolean): Promise<boolean> {
  writeFontEnabledFlag(enabled)
  if (!enabled) {
    unloadFontFace()
    return false
  }
  return initCachedFont()
}

async function fetchFontFromSource(
  source: { label: string; url: string },
  onProgress?: (p: FontDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const res = await fetch(source.url, {
    signal,
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!res.ok) {
    throw new Error(`${source.label}返回状态 ${res.status}`)
  }

  const headerTotal = Number(res.headers.get('content-length') || '0')
  const total = headerTotal >= FONT_MIN_BYTES ? headerTotal : FONT_EXPECTED_BYTES

  if (!res.body) {
    const buf = await res.arrayBuffer()
    const out = new Uint8Array(buf)
    if (!isLikelyValidWoff2(out)) {
      throw new Error(`${source.label}下载的字体文件不完整或校验失败`)
    }
    onProgress?.({ loaded: out.byteLength, total: out.byteLength, percent: 100, sourceLabel: source.label })
    return out
  }

  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  let lastEmit = 0

  onProgress?.({ loaded: 0, total, percent: 0, sourceLabel: source.label })

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.byteLength > 0) {
        chunks.push(value)
        loaded += value.byteLength
        const now = Date.now()
        if (now - lastEmit >= 100 || loaded >= total) {
          lastEmit = now
          const percent = Math.min(99, Math.round((loaded / Math.max(total, loaded)) * 100))
          onProgress?.({ loaded, total: Math.max(total, loaded), percent, sourceLabel: source.label })
        }
      }
    }
  } catch (err) {
    reader.cancel().catch(() => undefined)
    throw err
  }

  const combined = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }

  if (!isLikelyValidWoff2(combined)) {
    throw new Error(`${source.label}下载的字体文件不完整或校验失败`)
  }

  onProgress?.({ loaded, total: loaded, percent: 100, sourceLabel: source.label })
  return combined
}

/** 按需流式下载霞鹜文楷手写字体并持久化至本地缓存（自动多源回退，下载后自动启用） */
export async function downloadCachedFont(
  onProgress?: (p: FontDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<{ bytes: number; source: 'cache' | 'idb' }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('当前处于离线状态，请连接网络后再下载手写字体包')
  }

  let lastErr: unknown = null
  for (const src of FONT_SOURCES) {
    if (signal?.aborted) {
      throw new DOMException('已取消下载', 'AbortError')
    }
    try {
      const bytes = await fetchFontFromSource(src, onProgress, signal)
      const persistedTo = await persistFontBytes(bytes)
      writeFontEnabledFlag(true)
      unloadFontFace()
      await initCachedFont()
      return { bytes: bytes.byteLength, source: persistedTo }
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new DOMException('已取消下载', 'AbortError')
      }
      lastErr = err
    }
  }

  const detail = lastErr instanceof Error ? lastErr.message : ''
  throw new Error(detail ? `字体包下载失败：${detail}` : '字体包下载失败，请检查网络连接后重试')
}

/** 删除本地缓存的字体包并卸载当前页面已加载的字体 */
export async function deleteCachedFont(): Promise<void> {
  unloadFontFace()
  writeFontEnabledFlag(false)
  const cache = await openFontCache()
  if (cache) {
    await cache.delete(FONT_CACHE_KEY).catch(() => undefined)
  }
  await idbDel(FONT_IDB_KEY).catch(() => undefined)
}

export function formatFontBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
