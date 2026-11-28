// 端侧主体分割推理引擎（Worker 侧运行）：
// - 内置 `seg-model.onnx`（TRACER-TE3 384x384 uint8 权重量化，14.2MB，Apache-2.0）
// - 统一使用 `onnxruntime-web/wasm` 单线程 SIMD 执行（避免打包 +14MB WebGPU jsep 二进制导致 APK 膨胀）
// - 直接输出真实校准 Sigmoid 概率 [0..1] 与真实峰值 `peak`（绝不做无条件 min-max 拉伸）
import * as ortDefault from 'onnxruntime-web/wasm'

export const SEG_MODEL_FILE = 'seg-model.onnx'
export const SEG_INPUT_SIZE = 384

export type SegProvider = 'wasm'

export interface SegmentOutput {
  /** 长度为 size * size 的原始 Sigmoid 前景概率 [0..1]（不做无条件 min-max 拉伸） */
  mask: Float32Array
  /** 原始最大前景置信度 [0..1] */
  peak: number
  /** 实际使用的推理后端（本引擎仅打包 WASM 后端，如实上报 'wasm'） */
  provider: SegProvider
}

interface ActiveSession {
  session: ortDefault.InferenceSession
  provider: SegProvider
  inputSize: number
}

let baseUrl = ''
let ortMod: typeof ortDefault = ortDefault
let sessionPromise: Promise<ActiveSession> | null = null

async function createWasmSession(uriOrBuffer: string | Uint8Array, inputSize: number): Promise<ActiveSession> {
  const session = await ortMod.InferenceSession.create(uriOrBuffer as any, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
  return { session, provider: 'wasm', inputSize }
}

async function releaseCurrentSession(): Promise<void> {
  const prev = sessionPromise
  sessionPromise = null
  if (!prev) return
  try {
    const active = await prev
    await active.session.release()
  } catch {
    // 忽略旧会话释放或初始化失败
  }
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
  await releaseCurrentSession()
  sessionPromise = createWasmSession(modelBytes, expectedSize)
  await sessionPromise
}

function getSegSession(): Promise<ActiveSession> {
  if (!sessionPromise) {
    sessionPromise = createWasmSession(baseUrl + 'models/' + SEG_MODEL_FILE, SEG_INPUT_SIZE)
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

/** 当输入张量边长与模型预期尺寸不一致时，对 NCHW 3 通道张量做双线性重采样 */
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

function resizeMask2D(src: Float32Array, srcW: number, srcH: number, dstW: number, dstH: number): Float32Array {
  if (srcW === dstW && srcH === dstH) return src
  const out = new Float32Array(dstW * dstH)
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.max(0, ((y + 0.5) / dstH) * srcH - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(srcH - 1, y0 + 1)
    const wy = sy - y0
    const r0 = y0 * srcW
    const r1 = y1 * srcW
    const dr = y * dstW
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.max(0, ((x + 0.5) / dstW) * srcW - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(srcW - 1, x0 + 1)
      const wx = sx - x0
      out[dr + x] =
        (src[r0 + x0] * (1 - wx) + src[r0 + x1] * wx) * (1 - wy) +
        (src[r1 + x0] * (1 - wx) + src[r1 + x1] * wx) * wy
    }
  }
  return out
}

/**
 * 执行主体分割推理，返回原始校准 Sigmoid 概率 [0..1]（绝不做 min-max 拉伸）。
 */
export async function runSegment(data: Float32Array, size = SEG_INPUT_SIZE): Promise<SegmentOutput> {
  const { session, provider, inputSize } = await getSegSession()
  const runSize = inputSize || size
  const tensorData = size === runSize ? data : resizeNchw3(data, size, runSize)

  const inputName = session.inputNames[0]
  const outputName = session.outputNames[0]
  const input = new ortMod.Tensor('float32', tensorData, [1, 3, runSize, runSize])
  const outputs = await session.run({ [inputName]: input }, [outputName])
  const outTensor = outputs[outputName]
  const raw = outTensor.data as Float32Array
  const dims = outTensor.dims
  const outH = dims.length >= 2 ? Number(dims[dims.length - 2]) || runSize : runSize
  const outW = dims.length >= 1 ? Number(dims[dims.length - 1]) || runSize : runSize
  const outLen = Math.min(raw.length, outW * outH)

  // 检测输出是否已经经过 Sigmoid（TRACER 主输出已内置 Sigmoid 落在 [0, 1]；若外接 logits 模型则自动套一层 Sigmoid）
  let minVal = Infinity
  let maxVal = -Infinity
  for (let i = 0; i < outLen; i++) {
    const v = raw[i]
    if (v < minVal) minVal = v
    if (v > maxVal) maxVal = v
  }
  const isLogits = minVal < -0.02 || maxVal > 1.02

  const probRun = new Float32Array(outW * outH)
  let peak = 0
  if (isLogits) {
    for (let i = 0; i < outLen; i++) {
      const p = 1 / (1 + Math.exp(-raw[i]))
      probRun[i] = p
      if (p > peak) peak = p
    }
  } else {
    for (let i = 0; i < outLen; i++) {
      const v = raw[i]
      const p = v <= 0 ? 0 : v >= 1 ? 1 : v
      probRun[i] = p
      if (p > peak) peak = p
    }
  }

  const mask = outW === size && outH === size ? probRun : resizeMask2D(probRun, outW, outH, size, size)
  return { mask, peak, provider }
}
