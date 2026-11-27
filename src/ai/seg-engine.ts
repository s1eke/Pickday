// 端侧主体分割推理引擎（Worker 侧运行）：
// - 标准模式（默认内置）：`seg-model.onnx`（TRACER-TE3 384x384 uint8 权重量化，14.2MB，Apache-2.0）
// - 高清模式（按需下载）：IS-Net general-use INT8（默认 512x512 动态输入，42.2MB，MIT / 源自 Apache-2.0 DIS）
// - 统一使用 `onnxruntime-web/wasm` 单线程 SIMD 执行（避免打包 +14MB WebGPU jsep 二进制导致 APK 膨胀）
// - 切换模型时主动 release 旧会话释放内存，并直接输出真实校准 Sigmoid 概率 [0..1] 与峰值 `peak`
import * as ortDefault from 'onnxruntime-web/wasm'
import {
  HD_SEG_SPEC,
  STANDARD_SEG_SPEC,
  type SegModelMode,
  type SegModelSpec,
} from './hd-model'
import type { NormMode } from './mask-refine'

export type { SegModelMode, SegModelSpec }
export { HD_SEG_SPEC, STANDARD_SEG_SPEC }

export const SEG_MODEL_FILE = 'seg-model.onnx'
export const SEG_INPUT_SIZE = STANDARD_SEG_SPEC.inputSize
export const SEG_NORM_MODE: NormMode = 'imagenet'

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
  mode: SegModelMode
  spec: SegModelSpec
}

let baseUrl = ''
let ortMod: typeof ortDefault = ortDefault
let activeSpec: SegModelSpec = { ...STANDARD_SEG_SPEC }
let sessionPromise: Promise<ActiveSession> | null = null

/** 检测模型输入元信息是否锁定了固定空间边长（例如 384 或 1024）；动态维则返回 fallbackSize */
function resolveSessionInputSize(session: ortDefault.InferenceSession, fallbackSize: number): number {
  try {
    const metas = (session as unknown as {
      inputMetadata?: Array<{ shape?: ReadonlyArray<number | string> }>
    }).inputMetadata
    const shape = metas?.[0]?.shape
    if (shape && shape.length >= 4) {
      const h = shape[shape.length - 2]
      const w = shape[shape.length - 1]
      if (typeof h === 'number' && typeof w === 'number' && h > 0 && h === w) {
        return h
      }
    }
  } catch {
    // 某些运行环境未暴露 inputMetadata，直接采用预设尺寸
  }
  return fallbackSize
}

async function createWasmSession(
  uriOrBuffer: string | Uint8Array,
  mode: SegModelMode,
  baseSpec: SegModelSpec,
): Promise<ActiveSession> {
  const session = await ortMod.InferenceSession.create(uriOrBuffer as any, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
  const inputSize = resolveSessionInputSize(session, baseSpec.inputSize)
  const spec: SegModelSpec = {
    mode,
    inputSize,
    mean: [...baseSpec.mean] as [number, number, number],
    std: [...baseSpec.std] as [number, number, number],
  }
  return { session, provider: 'wasm', mode, spec }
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

/** 返回当前生效的分割模型规格 */
export function getActiveSegSpec(): SegModelSpec {
  return {
    mode: activeSpec.mode,
    inputSize: activeSpec.inputSize,
    mean: [...activeSpec.mean] as [number, number, number],
    std: [...activeSpec.std] as [number, number, number],
  }
}

/**
 * 切换分割模型模式：
 * - `'hd'`：加载传入的 IS-Net ONNX 字节并立即释放旧会话，避免移动端 WebView OOM；
 *   若字节缺失或加载失败，自动回退至 `'standard'` 且不抛错。
 * - `'standard'`：释放高清会话并切回内置 TRACER-TE3。
 */
export async function configureSegModel(
  mode: SegModelMode,
  modelBytes?: Uint8Array | ArrayBuffer | null,
): Promise<SegModelSpec> {
  ortMod.env.wasm.numThreads = 1

  if (mode === 'hd') {
    const bytes =
      modelBytes instanceof Uint8Array
        ? modelBytes
        : modelBytes instanceof ArrayBuffer
          ? new Uint8Array(modelBytes)
          : null

    if (bytes && bytes.byteLength > 0) {
      await releaseCurrentSession()
      try {
        const created = createWasmSession(bytes, 'hd', HD_SEG_SPEC)
        sessionPromise = created
        const active = await created
        activeSpec = active.spec
        return getActiveSegSpec()
      } catch {
        // 加载失败时静默回退到标准内置模型
        await releaseCurrentSession()
      }
    }
  }

  // 切回标准模式（若当前已在标准模式且有会话，无需重复重建）
  if (activeSpec.mode !== 'standard') {
    await releaseCurrentSession()
    activeSpec = { ...STANDARD_SEG_SPEC }
  }
  return getActiveSegSpec()
}

/** 从内存字节直接初始化会话（供 Node 离线校验与基准测试使用） */
export async function initSegEngineFromBuffer(
  modelBytes: Uint8Array,
  expectedSize = SEG_INPUT_SIZE,
  customOrt?: typeof ortDefault,
  mode: SegModelMode = 'standard',
): Promise<SegModelSpec> {
  if (customOrt) ortMod = customOrt
  ortMod.env.wasm.numThreads = 1
  await releaseCurrentSession()
  const baseSpec: SegModelSpec =
    mode === 'hd'
      ? { ...HD_SEG_SPEC, inputSize: expectedSize }
      : { ...STANDARD_SEG_SPEC, inputSize: expectedSize }
  sessionPromise = createWasmSession(modelBytes, mode, baseSpec)
  const active = await sessionPromise
  activeSpec = active.spec
  return getActiveSegSpec()
}

function getSegSession(): Promise<ActiveSession> {
  if (!sessionPromise) {
    activeSpec = { ...STANDARD_SEG_SPEC }
    sessionPromise = createWasmSession(baseUrl + 'models/' + SEG_MODEL_FILE, 'standard', STANDARD_SEG_SPEC)
    sessionPromise.catch(() => {
      sessionPromise = null
    })
  }
  return sessionPromise
}

/** 空闲预热当前分割模型（标准模式下同时触发 Service Worker 缓存） */
export async function warmupSegEngine(): Promise<void> {
  const active = await getSegSession()
  activeSpec = active.spec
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
 * - 显式只拉取主输出张量 `session.outputNames[0]`，避免 IS-Net 等多输出模型拷贝中间辅助监督图。
 */
export async function runSegment(data: Float32Array, size?: number): Promise<SegmentOutput> {
  const { session, provider, spec } = await getSegSession()
  activeSpec = spec
  const reqSize = size ?? spec.inputSize
  const runSize = spec.inputSize || reqSize
  const tensorData = reqSize === runSize ? data : resizeNchw3(data, reqSize, runSize)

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

  // 检测输出是否已经经过 Sigmoid（TRACER / IS-Net 主输出均已内置 Sigmoid 落在 [0, 1]；若外接 logits 模型则自动套一层 Sigmoid）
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

  const mask = outW === reqSize && outH === reqSize ? probRun : resizeMask2D(probRun, outW, outH, reqSize, reqSize)
  return { mask, peak, provider }
}
