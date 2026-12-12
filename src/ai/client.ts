// 主线程侧的 Worker 封装
import { del as idbDel } from 'idb-keyval'
import type { VisionClassifyOutput } from './cls-engine'

let worker: Worker | null = null
let seq = 0
let legacyCleaned = false
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()

function resolveAppBase(): string {
  return new URL(import.meta.env.BASE_URL, document.baseURI).href
}

/** 静默回收旧版本遗留的 42 MB 按需高清模型缓存，避免占用用户设备空间 */
function cleanupLegacyHdModelCache(): void {
  if (legacyCleaned) return
  legacyCleaned = true
  try {
    globalThis.localStorage?.removeItem('pickday:seg-model-mode')
  } catch {
    // ignore storage errors
  }
  if (typeof caches !== 'undefined') {
    caches.delete('pickday-hd-model-v1').catch(() => undefined)
  }
  idbDel('pickday:hd-seg-model-v1').catch(() => undefined)
}

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
    const p = pending.get(e.data.id)
    if (!p) return
    pending.delete(e.data.id)
    if (e.data.ok) p.resolve(e.data.result)
    else p.reject(new Error(e.data.error))
  }
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'AI 模块加载失败'))
    pending.clear()
    worker = null
  }
  // base 用相对路径打包，Worker 里拿不到页面地址，所以由主线程算好传进去
  void call('init', { base: resolveAppBase() }).catch(() => undefined)
  return worker
}

function call<T>(type: string, payload: object = {}, transfer: Transferable[] = [], timeoutMs = 0): Promise<T> {
  const w = worker ?? getWorker()
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    // 超时保护：网络很慢或模型加载卡住时不要让界面一直转圈
    const timer = timeoutMs
      ? setTimeout(() => {
          pending.delete(id)
          reject(new Error('AI 模块响应超时'))
        }, timeoutMs)
      : 0
    pending.set(id, {
      resolve: (v) => (clearTimeout(timer), resolve(v)),
      reject: (e) => (clearTimeout(timer), reject(e)),
    })
    w.postMessage({ id, type, ...payload }, transfer)
  })
}

/** 空闲时提前把模型加载好（顺便让 Service Worker 把模型与词表缓存下来，之后离线可用） */
export async function warmup(visionOnly = false): Promise<void> {
  cleanupLegacyHdModelCache()
  getWorker()
  return call<void>('warmup', { visionOnly }, [], 90_000)
}

export async function segment(data: Float32Array, size: number): Promise<{ mask: Float32Array; peak: number }> {
  getWorker()
  return call('segment', { data, size }, [data.buffer], 90_000) // 首次可能要现下载或编译模型，给宽一点
}

/** data 里连着放 count 个视角；返回开放词表概念得分、画面氛围与主体特征向量 */
export function classify(
  data: Float32Array,
  size: number,
  count: number,
  weights?: number[],
  firstEmbed?: Float32Array,
): Promise<VisionClassifyOutput> {
  getWorker()
  return call('classify', { data, size, count, weights, firstEmbed }, [data.buffer], 90_000)
}
