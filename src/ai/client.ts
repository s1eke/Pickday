// 主线程侧的 Worker 封装
import type { VisionClassifyOutput } from './cls-engine'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()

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
  const base = new URL(import.meta.env.BASE_URL, document.baseURI).href
  call('init', { base })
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
export function warmup(): Promise<void> {
  getWorker()
  return call<void>('warmup').catch(() => undefined)
}

export function segment(data: Float32Array, size: number): Promise<{ mask: Float32Array; peak: number }> {
  getWorker()
  return call('segment', { data, size }, [data.buffer], 90_000) // 首次可能要现下载模型，给宽一点
}

/** data 里连着放 count 个视角；返回开放词表概念得分、画面氛围与主体特征向量 */
export function classify(
  data: Float32Array,
  size: number,
  count: number,
  weights?: number[],
): Promise<VisionClassifyOutput> {
  getWorker()
  return call('classify', { data, size, count, weights }, [data.buffer], 90_000)
}
