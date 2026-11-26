// Worker 侧开放词表视觉编码引擎：加载轻量 CLIP 视觉编码器 ONNX + 预计算中文词表/氛围向量做零样本余弦匹配
import * as ort from 'onnxruntime-web/wasm'
import type { VibeKey } from './comment'
import type { Category, ThingTraits } from './taxonomy'
import { l2Normalize } from './memory'

export interface VocabConceptMeta {
  name: string
  category: Category
  traits?: ThingTraits
}

export interface VocabVibeMeta {
  key: VibeKey
  label: string
}

export interface VocabMeta {
  version: number
  model: string
  license: string
  imageSize: number
  imageMean: [number, number, number]
  imageStd: [number, number, number]
  dim: number
  dtype: 'int8' | 'float16' | 'float32'
  /** 余弦相似度转概率的校准温度（默认 0.019，对应 scale ≈ 52.6） */
  temperature: number
  /** 开放集最低有效余弦相似度门槛（低于此说明画面模糊或不在常见范畴内，抑制乱猜） */
  minSim?: number
  /** 视觉氛围采信门槛 */
  minVibeSim?: number
  concepts: VocabConceptMeta[]
  vibes: VocabVibeMeta[]
}

export interface ScoredConcept {
  index: number
  name: string
  category: Category
  traits?: ThingTraits
  prob: number
  sim: number
}

export interface VisionClassifyOutput {
  kind: 'open-vocab' | 'legacy-imagenet'
  /** 概率最高的前 K 个中文概念（主线程无需二次拉取词表即可直接聚合与展示） */
  topConcepts: ScoredConcept[]
  /** 全量概念校准概率向量（兼容直接喂给 resolveThing） */
  probs: Float32Array
  /** 多视角融合后的主体 L2 归一化图像特征向量（供 memory.ts 编码存储与 k-NN 检索） */
  embed: Float32Array
  /** 顺带零成本识别出的视觉画面氛围 */
  vibe: VibeKey | null
  /** 各视觉氛围得分（供调试或细粒度使用） */
  vibeScores: Partial<Record<VibeKey, number>>
  /** 最高原始图文余弦相似度 */
  maxSim: number
}

export interface ParsedVocabBinary {
  dtype: 'int8' | 'float16' | 'float32'
  dim: number
  numConcepts: number
  numVibes: number
  conceptEmbeds: Float32Array
  vibeEmbeds: Float32Array
}

const MAGIC_PKVC = 0x43564b50 // 'PKVC' little-endian

/** 纯位运算 IEEE-754 binary16 → float32 解码（兼容所有浏览器与旧版 WebView） */
export function decodeFloat16(h: number): number {
  const s = (h & 0x8000) >> 15
  const e = (h & 0x7c00) >> 10
  const f = h & 0x03ff
  if (e === 0) {
    return (s ? -1 : 1) * 5.960464477539063e-8 * (f / 1024)
  }
  if (e === 0x1f) {
    return f ? NaN : s ? -Infinity : Infinity
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024)
}

/** 解析 PKVC 二进制预计算词表文件（支持 float16 / int8 / float32，加载时一次性展开为连续 Float32Array） */
export function parseVocabBinary(input: ArrayBuffer | Uint8Array): ParsedVocabBinary {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.byteLength < 16) throw new Error('zh-vocab.bin 文件头过短')

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const magic = view.getUint32(0, true)
  if (magic !== MAGIC_PKVC) throw new Error('zh-vocab.bin 魔数不匹配')

  const version = view.getUint16(4, true)
  if (version !== 1) throw new Error(`不支持的 zh-vocab.bin 版本: ${version}`)

  const dtypeCode = view.getUint16(6, true)
  const dim = view.getUint16(8, true)
  const numConcepts = view.getUint16(10, true)
  const numVibes = view.getUint16(12, true)

  const totalRows = numConcepts + numVibes
  const totalValues = totalRows * dim
  const bodyOffset = 16

  const dtype: 'int8' | 'float16' | 'float32' =
    dtypeCode === 1 ? 'int8' : dtypeCode === 2 ? 'float16' : dtypeCode === 4 ? 'float32' : (() => {
      throw new Error(`未知词表量化类型: ${dtypeCode}`)
    })()

  const expectedBytes = bodyOffset + totalValues * dtypeCode
  if (bytes.byteLength < expectedBytes) {
    throw new Error(`zh-vocab.bin 长度不足: 期望 ${expectedBytes}，实际 ${bytes.byteLength}`)
  }

  const all = new Float32Array(totalValues)
  if (dtype === 'int8') {
    for (let i = 0; i < totalValues; i++) {
      const s8 = view.getInt8(bodyOffset + i)
      all[i] = s8 / 127
    }
  } else if (dtype === 'float16') {
    for (let i = 0; i < totalValues; i++) {
      all[i] = decodeFloat16(view.getUint16(bodyOffset + i * 2, true))
    }
  } else {
    for (let i = 0; i < totalValues; i++) {
      all[i] = view.getFloat32(bodyOffset + i * 4, true)
    }
  }

  // 行级二次 L2 归一化，消除 Int8/FP16 截断误差，使内积严格等于余弦相似度
  for (let r = 0; r < totalRows; r++) {
    const start = r * dim
    let sumSq = 0
    for (let d = 0; d < dim; d++) {
      const v = all[start + d]
      sumSq += v * v
    }
    if (sumSq > 1e-12) {
      const inv = 1 / Math.sqrt(sumSq)
      for (let d = 0; d < dim; d++) all[start + d] *= inv
    }
  }

  const split = numConcepts * dim
  return {
    dtype,
    dim,
    numConcepts,
    numVibes,
    conceptEmbeds: all.subarray(0, split),
    vibeEmbeds: all.subarray(split, totalValues),
  }
}

interface LoadedVocab {
  meta: VocabMeta
  bin: ParsedVocabBinary
}

let baseUrl = ''
let primedModel: Uint8Array | string | null = null
let primedVocab: LoadedVocab | null = null

let visionSessionPromise: Promise<ort.InferenceSession> | null = null
let legacySessionPromise: Promise<ort.InferenceSession> | null = null
let vocabPromise: Promise<LoadedVocab> | null = null

/** 初始化模型资源基础路径（Worker 收到 init 消息时调用） */
export function initClsEngine(base: string): void {
  baseUrl = base.endsWith('/') ? base : base + '/'
  ort.env.wasm.numThreads = 1
}

/** 注入内存态模型与词表资产（便于 Node 端离线单测或自定义预加载，无需网络请求） */
export function primeVisionAssets(assets: {
  model?: Uint8Array | ArrayBuffer | string
  vocabBin?: Uint8Array | ArrayBuffer
  vocabMeta?: VocabMeta
}): void {
  ort.env.wasm.numThreads = 1
  if (assets.model !== undefined) {
    primedModel = assets.model instanceof ArrayBuffer ? new Uint8Array(assets.model) : assets.model
    visionSessionPromise = null
  }
  if (assets.vocabBin && assets.vocabMeta) {
    const bin = parseVocabBinary(assets.vocabBin)
    if (bin.numConcepts !== assets.vocabMeta.concepts.length) {
      throw new Error(
        `词表概念数不一致: bin=${bin.numConcepts}, json=${assets.vocabMeta.concepts.length}`,
      )
    }
    primedVocab = { meta: assets.vocabMeta, bin }
    vocabPromise = Promise.resolve(primedVocab)
  }
}

function getVisionSession(): Promise<ort.InferenceSession> {
  if (!visionSessionPromise) {
    const src = primedModel ?? `${baseUrl}models/vision-encoder.onnx`
    // TS 类型重载将 string | Uint8Array 分开声明，此处统一断言为 any 传入 create
    visionSessionPromise = ort.InferenceSession.create(src as any, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    })
    visionSessionPromise.catch(() => {
      visionSessionPromise = null
    })
  }
  return visionSessionPromise
}

function getLegacySession(): Promise<ort.InferenceSession> {
  if (!legacySessionPromise) {
    legacySessionPromise = ort.InferenceSession.create(`${baseUrl}models/mobilenetv2-12-int8.onnx`, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    })
    legacySessionPromise.catch(() => {
      legacySessionPromise = null
    })
  }
  return legacySessionPromise
}

function getVocab(): Promise<LoadedVocab> {
  if (primedVocab) return Promise.resolve(primedVocab)
  if (!vocabPromise) {
    vocabPromise = (async () => {
      const [metaRes, binRes] = await Promise.all([
        fetch(`${baseUrl}models/zh-vocab.json`),
        fetch(`${baseUrl}models/zh-vocab.bin`),
      ])
      if (!metaRes.ok) throw new Error(`加载 zh-vocab.json 失败: ${metaRes.status}`)
      if (!binRes.ok) throw new Error(`加载 zh-vocab.bin 失败: ${binRes.status}`)
      const [meta, binBuf] = await Promise.all([
        metaRes.json() as Promise<VocabMeta>,
        binRes.arrayBuffer(),
      ])
      const bin = parseVocabBinary(binBuf)
      if (bin.numConcepts !== meta.concepts.length) {
        throw new Error(`词表条数不匹配: bin=${bin.numConcepts}, json=${meta.concepts.length}`)
      }
      return { meta, bin }
    })()
    vocabPromise.catch(() => {
      vocabPromise = null
    })
  }
  return vocabPromise
}

/** 预热开放词表视觉编码器与中文词表（失败时静默降级预热旧模型） */
export async function warmupVision(): Promise<void> {
  try {
    await Promise.all([getVisionSession(), getVocab()])
  } catch {
    await getLegacySession().catch(() => undefined)
  }
}

function weightedCombine(views: Float32Array[], weights: readonly number[], dim: number): Float32Array {
  const acc = new Float32Array(dim)
  let wSum = 0
  for (let v = 0; v < views.length; v++) {
    const w = weights[v] ?? 1 / views.length
    wSum += w
    const vec = views[v]
    for (let d = 0; d < dim; d++) acc[d] += vec[d] * w
  }
  if (wSum > 0 && Math.abs(wSum - 1) > 1e-5) {
    for (let d = 0; d < dim; d++) acc[d] /= wSum
  }
  return l2Normalize(acc)
}

/** 纯向量匹配：给定主体特征与环境上下文特征，在预计算词表与氛围空间完成零样本打分 */
export function matchOpenVocab(
  subjectEmbed: Float32Array,
  contextEmbed: Float32Array,
  vocab: LoadedVocab,
  topK = 32,
): Omit<VisionClassifyOutput, 'embed'> {
  const { meta, bin } = vocab
  const { dim, numConcepts, numVibes, conceptEmbeds, vibeEmbeds } = bin

  const sims = new Float32Array(numConcepts)
  let maxSim = -Infinity
  for (let c = 0; c < numConcepts; c++) {
    const off = c * dim
    let dot = 0
    for (let d = 0; d < dim; d++) dot += subjectEmbed[d] * conceptEmbeds[off + d]
    sims[c] = dot
    if (dot > maxSim) maxSim = dot
  }

  const scale = 1 / Math.max(0.004, meta.temperature || 0.019)
  const probs = new Float32Array(numConcepts)
  let expSum = 0
  for (let c = 0; c < numConcepts; c++) {
    const e = Math.exp((sims[c] - maxSim) * scale)
    probs[c] = e
    expSum += e
  }

  // 开放集低相似度阻尼：若整张图与所有日常概念余弦相似度都很低（如纯白墙/严重模糊），平滑压低置信度防止胡乱指认
  const minSim = meta.minSim ?? 0.185
  const floorSim = minSim - 0.06
  const oodGate = maxSim >= minSim ? 1 : maxSim <= floorSim ? 0 : (maxSim - floorSim) / (minSim - floorSim)

  const invSum = expSum > 0 ? oodGate / expSum : 0
  for (let c = 0; c < numConcepts; c++) probs[c] *= invSum

  // 取前 topK 个高概率概念传回主线程
  const order = new Int32Array(numConcepts)
  for (let i = 0; i < numConcepts; i++) order[i] = i
  order.sort((a, b) => probs[b] - probs[a])

  const k = Math.min(topK, numConcepts)
  const topConcepts: ScoredConcept[] = new Array(k)
  for (let i = 0; i < k; i++) {
    const idx = order[i]
    const cm = meta.concepts[idx]
    topConcepts[i] = {
      index: idx,
      name: cm.name,
      category: cm.category,
      traits: cm.traits,
      prob: probs[idx],
      sim: sims[idx],
    }
  }

  // 零额外编码开销：复用同一个空间计算 10 种画面氛围
  const vibeScores: Partial<Record<VibeKey, number>> = {}
  let vibe: VibeKey | null = null
  if (numVibes > 0 && meta.vibes.length === numVibes) {
    const vSims = new Float32Array(numVibes)
    let vMax = -Infinity
    for (let i = 0; i < numVibes; i++) {
      const off = i * dim
      let dot = 0
      for (let d = 0; d < dim; d++) dot += contextEmbed[d] * vibeEmbeds[off + d]
      vSims[i] = dot
      if (dot > vMax) vMax = dot
    }
    let vSum = 0
    const vProbs = new Float32Array(numVibes)
    for (let i = 0; i < numVibes; i++) {
      const e = Math.exp((vSims[i] - vMax) * 40)
      vProbs[i] = e
      vSum += e
    }
    let bestIdx = 0
    for (let i = 0; i < numVibes; i++) {
      const p = vSum > 0 ? vProbs[i] / vSum : 0
      vibeScores[meta.vibes[i].key] = Number(p.toFixed(4))
      if (p > vProbs[bestIdx] / (vSum || 1)) bestIdx = i
    }
    const bestProb = vSum > 0 ? vProbs[bestIdx] / vSum : 0
    const minVibeSim = meta.minVibeSim ?? 0.2
    if (bestProb >= 0.17 && vSims[bestIdx] >= minVibeSim) {
      vibe = meta.vibes[bestIdx].key
    }
  }

  return {
    kind: 'open-vocab',
    topConcepts,
    probs,
    vibe,
    vibeScores,
    maxSim,
  }
}

/**
 * 对多视角 NCHW 张量执行视觉编码与开放词表匹配：
 * - 默认优先跑开放词表 CLIP 编码器；若模型文件缺失则优雅回退旧版 MobileNetV2
 */
export async function classifyViews(
  data: Float32Array,
  size: number,
  count: number,
  weights?: readonly number[],
): Promise<VisionClassifyOutput> {
  const safeCount = Math.max(1, count | 0)
  const perView = 3 * size * size
  const defaultWeights =
    weights && weights.length === safeCount
      ? weights
      : safeCount === 3
        ? [0.5, 0.25, 0.25]
        : Array(safeCount).fill(1 / safeCount)

  try {
    const [session, vocab] = await Promise.all([getVisionSession(), getVocab()])
    const inputName = session.inputNames[0]
    const outputName = session.outputNames[0]

    const viewEmbeds: Float32Array[] = []
    for (let v = 0; v < safeCount; v++) {
      const slice = data.subarray(v * perView, (v + 1) * perView)
      const tensor = new ort.Tensor('float32', slice, [1, 3, size, size])
      const out = await session.run({ [inputName]: tensor })
      const raw = out[outputName].data as Float32Array
      viewEmbeds.push(l2Normalize(raw))
    }

    const dim = vocab.bin.dim
    const subjectEmbed = weightedCombine(viewEmbeds, defaultWeights, dim)
    // 第 3 视角通常是 1.55x 未虚化环境框，计算氛围时提高环境框权重以捕捉桌面/户外/夜光/热气
    const contextWeights = safeCount >= 3 ? [0.35, 0.15, 0.5] : defaultWeights
    const contextEmbed = weightedCombine(viewEmbeds, contextWeights, dim)

    const matched = matchOpenVocab(subjectEmbed, contextEmbed, vocab)
    return {
      ...matched,
      embed: subjectEmbed,
    }
  } catch (err) {
    // 若开放词表模型加载异常且本地存在旧版 mobilenetv2，平滑降级以免阻塞做贴纸流程
    if (primedModel) throw err
    const legacy = await getLegacySession()
    const inputName = legacy.inputNames[0]
    const outputName = legacy.outputNames[0]
    let probs: Float32Array | null = null
    for (let v = 0; v < safeCount; v++) {
      const w = defaultWeights[v] ?? 1 / safeCount
      const slice = data.subarray(v * perView, (v + 1) * perView)
      const tensor = new ort.Tensor('float32', slice, [1, 3, size, size])
      const out = await legacy.run({ [inputName]: tensor })
      const logits = out[outputName].data as Float32Array
      if (!probs) probs = new Float32Array(logits.length)
      let mx = -Infinity
      for (let i = 0; i < logits.length; i++) if (logits[i] > mx) mx = logits[i]
      let sum = 0
      for (let i = 0; i < logits.length; i++) sum += Math.exp(logits[i] - mx)
      for (let i = 0; i < logits.length; i++) {
        probs[i] += (Math.exp(logits[i] - mx) / (sum || 1)) * w
      }
    }
    return {
      kind: 'legacy-imagenet',
      topConcepts: [],
      probs: probs ?? new Float32Array(0),
      embed: new Float32Array(0),
      vibe: null,
      vibeScores: {},
      maxSim: 0,
    }
  }
}
