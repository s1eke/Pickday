// 端侧主体分割推理引擎（Worker 侧运行）：
// - 默认加载升级后的 Apache-2.0 模型 `seg-model.onnx`（TRACER-TE3 384x384 uint8 权重量化，14.2MB）
// - 支持 WebGPU -> WASM 执行后端自动降级，若主模型不可用可自动回退至 `u2netp.onnx`
// - 直接输出真实校准的 Sigmoid 概率 [0..1] 与真实峰值 `peak`，严禁无条件 min-max 拉伸（避免把无主体的纯背景噪点拉成假阳性）
import * as ortDefault from 'onnxruntime-web/wasm'
import type { NormMode } from './mask-refine'

export const SEG_MODEL_FILE = 'seg-model.onnx'
export const SEG_FALLBACK_MODEL_FILE = 'u2netp.onnx'
export const SEG_INPUT_SIZE = 384
export const SEG_NORM_MODE: NormMode = 'imagenet'

export type SegProvider = 'webgpu' | 'wasm'

export interface SegmentOutput {
  /** 长度为 size * size 的原始 Sigmoid 前景概率 [0..1]（不做无条件 min-max 拉伸） */
  mask: Float32Array
  /** 原始最大前景置信度 [0..1] */
  peak: number
  /** 实际使用的推理后端 */
  provider: SegProvider
}

interface ActiveSession {
  session: ortDefault.InferenceSession
  provider: SegProvider
  expectedSize: number
}

let baseUrl = ''
let ortMod: typeof ortDefault = ortDefault
let sessionPromise: Promise<ActiveSession> | null = null

function canTryWebGpu(): boolean {
  try {
    const g = globalThis as { navigator?: { gpu?: unknown } }
    return Boolean(g.navigator && g.navigator.gpu)
  } catch {
    return false
  }
}

async function createWithFallback(uriOrBuffer: string | Uint8Array, expectedSize: number): Promise<ActiveSession> {
  if (canTryWebGpu()) {
    try {
      const session = await ortMod.InferenceSession.create(uriOrBuffer as any, {
        executionProviders: ['webgpu', 'wasm'],
        graphOptimizationLevel: 'all',
      })
      return { session, provider: 'webgpu', expectedSize }
    } catch {
      // WebGPU 未注册或设备适配器不支持时静默回退到 WASM
    }
  }
  const session = await ortMod.InferenceSession.create(uriOrBuffer as any, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
  return { session, provider: 'wasm', expectedSize }
}

/** 初始化分割引擎（在 Worker 收到 init 消息时调用） */
export function initSegEngine(base: string, customOrt?: typeof ortDefault): void {
  baseUrl = base
  if (customOrt) ortMod = customOrt
  ortMod.env.wasm.numThreads = 1
}

/** 从内存字节直接初始化会话（供 Node 离线校验与基准测试使用） */
export async function initSegEngineFromBuffer(
  modelBytes: Uint8Array,
  expectedSize = SEG_INPUT_SIZE,
  customOrt?: typeof ortDefault,
): Promise<void> {
  if (customOrt) ortMod = customOrt
  ortMod.env.wasm.numThreads = 1
  sessionPromise = createWithFallback(modelBytes, expectedSize)
  await sessionPromise
}

function getSegSession(): Promise<ActiveSession> {
  if (!sessionPromise) {
    sessionPromise = createWithFallback(baseUrl + 'models/' + SEG_MODEL_FILE, SEG_INPUT_SIZE).catch(async () => {
      // 若 seg-model.onnx 尚未同步到位，优雅回退至旧版 320x320 u2netp.onnx
      return createWithFallback(baseUrl + 'models/' + SEG_FALLBACK_MODEL_FILE, 320)
    })
    sessionPromise.catch(() => {
      sessionPromise = null
    })
  }
  return sessionPromise
}

/** 空闲预热分割模型（并触发 Service Worker 缓存） */
export async function warmupSegEngine(): Promise<void> {
  await getSegSession()
}

/** 当输入张量边长与回退模型预期尺寸不一致时，对 NCHW 3 通道张量做双线性重采样 */
function resizeNchw3(src: Float32Array, srcSize: number, dstSize: number): Float32Array {
  if (srcSize === dstSize) return src
  const out = new Float32Array(3 * dstSize * dstSize)
  const srcPlane = srcSize * srcSize
  const dstPlane = dstSize * dstSize
  for (let c = 0; c < 3; c++) {
    const sOff = c * srcPlane
    const dOff = c * dstPlane
    for (let y = 0; y < dstSize; y++) {
      const sy = Math.min(srcSize - 1, Math.max(0, ((y + 0.5) / dstSize) * srcSize - 0.5))
      const y0 = Math.floor(sy)
      const y1 = Math.min(srcSize - 1, y0 + 1)
      const wy = sy - y0
      const r0 = sOff + y0 * srcSize
      const r1 = sOff + y1 * srcSize
      const dr = dOff + y * dstSize
      for (let x = 0; x < dstSize; x++) {
        const sx = Math.min(srcSize - 1, Math.max(0, ((x + 0.5) / dstSize) * srcSize - 0.5))
        const x0 = Math.floor(sx)
        const x1 = Math.min(srcSize - 1, x0 + 1)
        const wx = sx - x0
        out[dr + x] =
          (src[r0 + x0] * (1 - wx) + src[r0 + x1] * wx) * (1 - wy) +
          (src[r1 + x0] * (1 - wx) + src[r1 + x1] * wx) * wy
      }
    }
  }
  return out
}

function resizeMask2D(src: Float32Array, srcSize: number, dstSize: number): Float32Array {
  if (srcSize === dstSize) return src
  const out = new Float32Array(dstSize * dstSize)
  for (let y = 0; y < dstSize; y++) {
    const sy = Math.min(srcSize - 1, Math.max(0, ((y + 0.5) / dstSize) * srcSize - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(srcSize - 1, y0 + 1)
    const wy = sy - y0
    const r0 = y0 * srcSize
    const r1 = y1 * srcSize
    const dr = y * dstSize
    for (let x = 0; x < dstSize; x++) {
      const sx = Math.min(srcSize - 1, Math.max(0, ((x + 0.5) / dstSize) * srcSize - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(srcSize - 1, x0 + 1)
      const wx = sx - x0
      out[dr + x] =
        (src[r0 + x0] * (1 - wx) + src[r0 + x1] * wx) * (1 - wy) +
        (src[r1 + x0] * (1 - wx) + src[r1 + x1] * wx) * wy
    }
  }
  return out
}

/**
 * 执行显著性主体分割推理，返回原始校准 Sigmoid 概率 [0..1]（绝不做 min-max 拉伸）。
 */
export async function runSegment(data: Float32Array, size = SEG_INPUT_SIZE): Promise<SegmentOutput> {
  const { session, provider, expectedSize } = await getSegSession()
  const runSize = expectedSize || size
  const tensorData = size === runSize ? data : resizeNchw3(data, size, runSize)

  const input = new ortMod.Tensor('float32', tensorData, [1, 3, runSize, runSize])
  const outputs = await session.run({ [session.inputNames[0]]: input })
  const raw = outputs[session.outputNames[0]].data as Float32Array

  const runLen = runSize * runSize
  // 检测输出是否已经经过 Sigmoid（TRACER / U2Net 均已内置 Sigmoid 落在 [0, 1]；若外接 logits 模型则自动套一层 Sigmoid）
  let minVal = Infinity
  let maxVal = -Infinity
  for (let i = 0; i < runLen; i++) {
    const v = raw[i]
    if (v < minVal) minVal = v
    if (v > maxVal) maxVal = v
  }
  const isLogits = minVal < -0.02 || maxVal > 1.02

  const probRun = new Float32Array(runLen)
  let peak = 0
  if (isLogits) {
    for (let i = 0; i < runLen; i++) {
      const p = 1 / (1 + Math.exp(-raw[i]))
      probRun[i] = p
      if (p > peak) peak = p
    }
  } else {
    for (let i = 0; i < runLen; i++) {
      const v = raw[i]
      const p = v <= 0 ? 0 : v >= 1 ? 1 : v
      probRun[i] = p
      if (p > peak) peak = p
    }
  }

  const mask = runSize === size ? probRun : resizeMask2D(probRun, runSize, size)
  return { mask, peak, provider }
}
