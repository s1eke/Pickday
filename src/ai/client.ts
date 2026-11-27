// 主线程侧的 Worker 封装（含按需高清分割模型自动同步与无缝降级）
import type { VisionClassifyOutput } from './cls-engine'
import {
  STANDARD_SEG_SPEC,
  getPreferredSegMode,
  loadHdModelBytes,
  setPreferredSegMode,
  type SegModelMode,
  type SegModelSpec,
} from './hd-model'

export type { SegModelMode, SegModelSpec }

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
let syncedSpec: SegModelSpec | null = null
let syncPromise: Promise<SegModelSpec> | null = null

function resolveAppBase(): string {
  return new URL(import.meta.env.BASE_URL, document.baseURI).href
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
    syncedSpec = null
    syncPromise = null
  }
  // base 用相对路径打包，Worker 里拿不到页面地址，所以由主线程算好传进去
  call('init', { base: resolveAppBase() })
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

async function applyModeToWorker(mode: SegModelMode): Promise<SegModelSpec> {
  getWorker()
  if (mode === 'hd') {
    try {
      const bytes = await loadHdModelBytes(resolveAppBase())
      if (bytes && bytes.byteLength > 0) {
        const spec = await call<SegModelSpec>(
          'setSegModel',
          { mode: 'hd', modelBytes: bytes },
          [bytes],
          90_000,
        )
        syncedSpec = spec
        return spec
      }
    } catch {
      // 高清模型读取或会话创建失败时静默回退到标准内置模型
    }
  }
  try {
    const spec = await call<SegModelSpec>('setSegModel', { mode: 'standard', modelBytes: null }, [], 30_000)
    syncedSpec = spec
    return spec
  } catch {
    syncedSpec = { ...STANDARD_SEG_SPEC }
    return syncedSpec
  }
}

/** 启动或重建 Worker 后，自动按用户偏好同步高清/标准分割模型；若高清模型缺失则无缝降级为标准模型 */
function ensureSegModeSynced(): Promise<SegModelSpec> {
  if (syncedSpec && worker) return Promise.resolve(syncedSpec)
  if (!syncPromise) {
    syncPromise = applyModeToWorker(getPreferredSegMode()).finally(() => {
      syncPromise = null
    })
  }
  return syncPromise
}

/** 获取当前实际生效的分割模型规格（尺寸与归一化参数），调用前自动同步用户偏好的高清模式 */
export async function getSegSpec(): Promise<SegModelSpec> {
  return ensureSegModeSynced()
}

/** 切换分割模型模式（'standard' | 'hd'）；若目标为 'hd' 但缓存不存在，则无缝回退至 'standard' */
export async function setSegModelMode(mode: SegModelMode): Promise<SegModelSpec> {
  if (syncPromise) {
    await syncPromise.catch(() => undefined)
  }
  const spec = await applyModeToWorker(mode)
  setPreferredSegMode(spec.mode)
  return spec
}

/** 空闲时提前把模型加载好（顺便让 Service Worker 把模型与词表缓存下来，之后离线可用） */
export async function warmup(): Promise<void> {
  getWorker()
  await ensureSegModeSynced().catch(() => undefined)
  return call<void>('warmup').catch(() => undefined)
}

export async function segment(data: Float32Array, size: number): Promise<{ mask: Float32Array; peak: number }> {
  getWorker()
  await ensureSegModeSynced().catch(() => undefined)
  return call('segment', { data, size }, [data.buffer], 90_000) // 首次可能要现下载或编译模型，给宽一点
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
