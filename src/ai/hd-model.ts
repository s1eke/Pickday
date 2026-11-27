// 按需下载并持久化缓存的高清主体分割模型（IS-Net General-Use INT8，约 42.2 MB，MIT / 源自 Apache-2.0 DIS）
// - 存储优先使用 Cache API（PWA 与 Capacitor Android WebView 均支持离线读取），不可用时自动降级到 idb-keyval
// - 支持主站 HuggingFace + 国内镜像 hf-mirror.com 自动回退、流式进度回调与 AbortSignal 取消
// - 同时兼容本地预置（运行 `npm run models -- --hd` 生成的 `models/seg-model-hd.onnx`）
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval'

export type SegModelMode = 'standard' | 'hd'

export interface SegModelSpec {
  mode: SegModelMode
  inputSize: number
  mean: [number, number, number]
  std: [number, number, number]
}

export const STANDARD_SEG_SPEC: SegModelSpec = {
  mode: 'standard',
  inputSize: 384,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225],
}

export const HD_SEG_SPEC: SegModelSpec = {
  mode: 'hd',
  inputSize: 512,
  mean: [0.5, 0.5, 0.5],
  std: [1, 1, 1],
}

export const HD_MODEL_CACHE_NAME = 'pickday-hd-model-v1'
export const HD_MODEL_CACHE_KEY = 'https://pickday.local/models/seg-model-hd.onnx'
export const HD_MODEL_IDB_KEY = 'pickday:hd-seg-model-v1'
export const HD_MODEL_MODE_KEY = 'pickday:seg-model-mode'
export const HD_MODEL_LOCAL_FILE = 'models/seg-model-hd.onnx'
export const HD_MODEL_EXPECTED_BYTES = 44_229_662
export const HD_MODEL_MIN_BYTES = 20 * 1024 * 1024

export const HD_MODEL_SOURCES: readonly { label: string; url: string }[] = [
  {
    label: 'HuggingFace 镜像',
    url: 'https://hf-mirror.com/xrds/isnet-general-onnx-int8/resolve/main/onnx/model_quantized.onnx',
  },
  {
    label: 'HuggingFace 主站',
    url: 'https://huggingface.co/xrds/isnet-general-onnx-int8/resolve/main/onnx/model_quantized.onnx',
  },
]

export type HdModelSource = 'cache' | 'idb' | 'bundled' | 'none'

export interface HdModelState {
  available: boolean
  source: HdModelSource
  bytes: number
  preferredMode: SegModelMode
}

export interface HdDownloadProgress {
  loaded: number
  total: number
  percent: number
  sourceLabel: string
}

/** 粗校验 ONNX 二进制头（过滤 HTML 错误页、JSON 报错或截断文件） */
export function isLikelyValidOnnx(bytes: Uint8Array): boolean {
  if (bytes.byteLength < HD_MODEL_MIN_BYTES) return false
  const b0 = bytes[0]
  // 排除 HTML ('<'), JSON ('{'), 文本报错
  if (b0 === 0x3c || b0 === 0x7b || b0 === 0x5b) return false
  // ONNX ModelProto 为 Protobuf：首字节应为合法 wire tag（field 1..20，wire type 0/1/2/5）
  const wireType = b0 & 0x07
  const fieldNum = b0 >> 3
  if (fieldNum < 1 || fieldNum > 20) return false
  if (wireType !== 0 && wireType !== 1 && wireType !== 2 && wireType !== 5) return false
  return true
}

export function getPreferredSegMode(): SegModelMode {
  try {
    const raw = globalThis.localStorage?.getItem(HD_MODEL_MODE_KEY)
    return raw === 'hd' ? 'hd' : 'standard'
  } catch {
    return 'standard'
  }
}

export function setPreferredSegMode(mode: SegModelMode): void {
  try {
    globalThis.localStorage?.setItem(HD_MODEL_MODE_KEY, mode)
  } catch {
    // 隐私模式或存储受限时忽略持久化错误
  }
}

function resolveBundledUrl(baseUrl?: string): string | null {
  try {
    if (baseUrl) {
      const norm = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/'
      return norm + HD_MODEL_LOCAL_FILE
    }
    if (typeof document !== 'undefined' && document.baseURI) {
      const base = new URL(import.meta.env.BASE_URL || './', document.baseURI).href
      return new URL(HD_MODEL_LOCAL_FILE, base).href
    }
    return null
  } catch {
    return null
  }
}

async function openHdCache(): Promise<Cache | null> {
  try {
    if (typeof caches === 'undefined') return null
    return await caches.open(HD_MODEL_CACHE_NAME)
  } catch {
    return null
  }
}

async function readFromCache(): Promise<ArrayBuffer | null> {
  const cache = await openHdCache()
  if (!cache) return null
  try {
    const res = await cache.match(HD_MODEL_CACHE_KEY)
    if (!res || !res.ok) return null
    const buf = await res.arrayBuffer()
    if (!isLikelyValidOnnx(new Uint8Array(buf))) {
      await cache.delete(HD_MODEL_CACHE_KEY).catch(() => undefined)
      return null
    }
    return buf
  } catch {
    return null
  }
}

async function readFromIdb(): Promise<ArrayBuffer | null> {
  try {
    const stored = await idbGet<ArrayBuffer | Uint8Array>(HD_MODEL_IDB_KEY)
    if (!stored) return null
    const u8 =
      stored instanceof Uint8Array
        ? stored
        : stored instanceof ArrayBuffer
          ? new Uint8Array(stored)
          : null
    if (!u8 || !isLikelyValidOnnx(u8)) {
      await idbDel(HD_MODEL_IDB_KEY).catch(() => undefined)
      return null
    }
    // 返回独立 ArrayBuffer 副本，便于安全 transfer 给 Worker
    return u8.slice().buffer
  } catch {
    return null
  }
}

async function probeBundled(baseUrl?: string): Promise<number> {
  const url = resolveBundledUrl(baseUrl)
  if (!url) return 0
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-cache' })
    if (!res.ok) return 0
    const ct = (res.headers.get('content-type') || '').toLowerCase()
    if (ct.includes('text/html')) return 0
    const len = Number(res.headers.get('content-length') || '0')
    return len >= HD_MODEL_MIN_BYTES ? len : 0
  } catch {
    return 0
  }
}

async function loadBundled(baseUrl?: string): Promise<ArrayBuffer | null> {
  const url = resolveBundledUrl(baseUrl)
  if (!url) return null
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const ct = (res.headers.get('content-type') || '').toLowerCase()
    if (ct.includes('text/html')) return null
    const buf = await res.arrayBuffer()
    if (!isLikelyValidOnnx(new Uint8Array(buf))) return null
    return buf
  } catch {
    return null
  }
}

/** 查询当前高清模型缓存状态与偏好模式 */
export async function getHdModelState(baseUrl?: string): Promise<HdModelState> {
  const preferredMode = getPreferredSegMode()

  // 1. Cache API
  const cache = await openHdCache()
  if (cache) {
    try {
      const res = await cache.match(HD_MODEL_CACHE_KEY)
      if (res && res.ok) {
        const headerLen = Number(res.headers.get('content-length') || '0')
        if (headerLen >= HD_MODEL_MIN_BYTES) {
          return { available: true, source: 'cache', bytes: headerLen, preferredMode }
        }
        const blob = await res.blob()
        if (blob.size >= HD_MODEL_MIN_BYTES) {
          return { available: true, source: 'cache', bytes: blob.size, preferredMode }
        }
      }
    } catch {
      // 忽略并检查下一存储层
    }
  }

  // 2. IndexedDB (idb-keyval)
  try {
    const stored = await idbGet<ArrayBuffer | Uint8Array>(HD_MODEL_IDB_KEY)
    const size = stored instanceof Uint8Array ? stored.byteLength : stored instanceof ArrayBuffer ? stored.byteLength : 0
    if (size >= HD_MODEL_MIN_BYTES) {
      return { available: true, source: 'idb', bytes: size, preferredMode }
    }
  } catch {
    // 忽略并检查本地预置
  }

  // 3. 本地预置 (可选 `npm run models -- --hd`)
  const bundledBytes = await probeBundled(baseUrl)
  if (bundledBytes >= HD_MODEL_MIN_BYTES) {
    return { available: true, source: 'bundled', bytes: bundledBytes, preferredMode }
  }

  return { available: false, source: 'none', bytes: 0, preferredMode }
}

/** 读取已缓存或本地预置的高清模型字节（返回独立 ArrayBuffer，可直接 transfer 给 Worker） */
export async function loadHdModelBytes(baseUrl?: string): Promise<ArrayBuffer | null> {
  const fromCache = await readFromCache()
  if (fromCache) return fromCache

  const fromIdb = await readFromIdb()
  if (fromIdb) return fromIdb

  return loadBundled(baseUrl)
}

async function persistHdModelBytes(bytes: Uint8Array): Promise<'cache' | 'idb'> {
  const cache = await openHdCache()
  if (cache) {
    try {
      const res = new Response(bytes.slice().buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(bytes.byteLength),
        },
      })
      await cache.put(HD_MODEL_CACHE_KEY, res)
      // 清理可能遗留的 IDB 副本，避免双份占空间
      await idbDel(HD_MODEL_IDB_KEY).catch(() => undefined)
      return 'cache'
    } catch {
      // Cache API 写入受限时回退至 IndexedDB
    }
  }

  try {
    await idbSet(HD_MODEL_IDB_KEY, bytes.slice().buffer)
    return 'idb'
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/quota|storage|disk|full/i.test(msg)) {
      throw new Error('设备剩余存储空间不足，无法保存高清模型（需要约 45 MB）')
    }
    throw new Error('无法将高清模型保存到本地缓存')
  }
}

async function fetchModelFromSource(
  source: { label: string; url: string },
  onProgress?: (p: HdDownloadProgress) => void,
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
  const total = headerTotal >= HD_MODEL_MIN_BYTES ? headerTotal : HD_MODEL_EXPECTED_BYTES

  if (!res.body) {
    const buf = await res.arrayBuffer()
    const out = new Uint8Array(buf)
    if (!isLikelyValidOnnx(out)) {
      throw new Error(`${source.label}下载的模型文件不完整或校验失败`)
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

  if (!isLikelyValidOnnx(combined)) {
    throw new Error(`${source.label}下载的模型文件不完整或校验失败`)
  }

  onProgress?.({ loaded, total: loaded, percent: 100, sourceLabel: source.label })
  return combined
}

/**
 * 流式下载高清 IS-Net 模型并持久化至本地（自动尝试镜像与主站回退）。
 */
export async function downloadHdModel(
  onProgress?: (p: HdDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<{ bytes: number; source: 'cache' | 'idb' }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('当前处于离线状态，请连接网络后再下载高清模型')
  }

  let lastErr: unknown = null
  for (const src of HD_MODEL_SOURCES) {
    if (signal?.aborted) {
      throw new DOMException('已取消下载', 'AbortError')
    }
    try {
      const bytes = await fetchModelFromSource(src, onProgress, signal)
      const persistedTo = await persistHdModelBytes(bytes)
      return { bytes: bytes.byteLength, source: persistedTo }
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new DOMException('已取消下载', 'AbortError')
      }
      lastErr = err
    }
  }

  const detail = lastErr instanceof Error ? lastErr.message : ''
  throw new Error(detail ? `高清模型下载失败：${detail}` : '高清模型下载失败，请检查网络连接后重试')
}

/** 删除本地缓存的高清模型并恢复为标准模式 */
export async function deleteHdModel(): Promise<void> {
  const cache = await openHdCache()
  if (cache) {
    await cache.delete(HD_MODEL_CACHE_KEY).catch(() => undefined)
  }
  await idbDel(HD_MODEL_IDB_KEY).catch(() => undefined)
  if (getPreferredSegMode() === 'hd') {
    setPreferredSegMode('standard')
  }
}

export function formatModelBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
