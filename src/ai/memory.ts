// 个人贴纸库视觉记忆：紧凑 Int8 归一化向量编解码 + 余弦相似度 k-NN 检索
import { CATEGORY_NAME } from './taxonomy'
import type { Category } from './taxonomy'

/** 与 StickerMeta 结构兼容（不直接耦合 types.ts，方便独立测试与演进） */
export interface MemoryEntry {
  imgId?: string
  label?: string
  /** 老备份无来源标记，只可供用户选择。自动猜测不作为命名样本。 */
  labelSource?: 'auto' | 'confirmed'
  category?: string
  /** L2 归一化后按 Int8 量化并编码的 Base64 字符串（512 维仅 684 字节） */
  embed?: string
  createdAt?: number
}

export interface MemoryHit {
  name: string
  category: Category
  /** 与历史同标签贴纸的最大余弦相似度（-1..1） */
  similarity: number
  /** 综合多张同标签样本的一致性排序分 */
  score: number
  /** 命中的历史样本数量 */
  count: number
  fromMemory: true
}

export interface MemoryMatchOptions {
  /** 直接采信为首选识别结果的余弦相似度阈值（默认 0.87） */
  directThreshold?: number
  /** 注入候选芯片列表前排供一键点选的阈值（默认 0.79） */
  candidateThreshold?: number
  /** 最多返回的记忆候选数量（默认 3） */
  maxCandidates?: number
  /** 自定义标签分类推断器（当历史贴纸分类缺失或为 generic 时补全具体分类） */
  resolveCategory?: (label: string, rawCategory?: string) => Category
}

export interface MemoryMatchResult {
  /** 用户确认过、相似度达标且明显领先其他已确认名称的记忆 */
  direct: MemoryHit | null
  /** 中高把握的个人记忆候选（0.79 <= sim < 0.87，或次优高分项） */
  candidates: MemoryHit[]
  /** 全部达到 candidateThreshold 的个人记忆命中（按把握从高到低） */
  all: MemoryHit[]
}

export const MEMORY_DIRECT_THRESHOLD = 0.87
export const MEMORY_CANDIDATE_THRESHOLD = 0.79
const MIN_NAME_GAP = 0.025

const VALID_CATEGORIES = new Set<string>(Object.keys(CATEGORY_NAME))

/** 笼统分类占位词不作为个人专属名字记忆，避免把「日常 / 美食」当成专属昵称覆写具体识别 */
const VAGUE_LABELS = new Set<string>([
  '美食',
  '蔬果',
  '饮品',
  '阅读',
  '数码',
  '穿搭',
  '美妆',
  '家居',
  '厨房',
  '运动',
  '音乐',
  '出行',
  '风景',
  '逛逛',
  '健康',
  '日常',
  '一盘好吃的',
  '一碗好吃的',
])

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_LOOKUP = new Int16Array(128).fill(-1)
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
  }
  let out = ''
  const len = bytes.length
  let i = 0
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    out +=
      BASE64_CHARS[(n >>> 18) & 63] +
      BASE64_CHARS[(n >>> 12) & 63] +
      BASE64_CHARS[(n >>> 6) & 63] +
      BASE64_CHARS[n & 63]
  }
  if (i < len) {
    const b0 = bytes[i]
    const b1 = i + 1 < len ? bytes[i + 1] : 0
    const n = (b0 << 16) | (b1 << 8)
    out += BASE64_CHARS[(n >>> 18) & 63] + BASE64_CHARS[(n >>> 12) & 63]
    out += i + 1 < len ? BASE64_CHARS[(n >>> 6) & 63] + '=' : '=='
  }
  return out
}

function base64ToBytes(b64: string): Uint8Array | null {
  const clean = b64.trim()
  if (!clean || clean.length % 4 !== 0) return null
  if (typeof Buffer !== 'undefined') {
    try {
      const buf = Buffer.from(clean, 'base64')
      if (buf.length === 0) return null
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    } catch {
      return null
    }
  }
  let pad = 0
  if (clean.endsWith('==')) pad = 2
  else if (clean.endsWith('=')) pad = 1
  const outLen = (clean.length * 3) / 4 - pad
  if (outLen <= 0) return null
  const out = new Uint8Array(outLen)
  let p = 0
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i)
    const c1 = clean.charCodeAt(i + 1)
    const c2 = clean.charCodeAt(i + 2)
    const c3 = clean.charCodeAt(i + 3)
    const v0 = c0 < 128 ? BASE64_LOOKUP[c0] : -1
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1] : -1
    const v2 = c2 === 61 ? 0 : c2 < 128 ? BASE64_LOOKUP[c2] : -1
    const v3 = c3 === 61 ? 0 : c3 < 128 ? BASE64_LOOKUP[c3] : -1
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3
    if (p < outLen) out[p++] = (n >>> 16) & 0xff
    if (p < outLen) out[p++] = (n >>> 8) & 0xff
    if (p < outLen) out[p++] = n & 0xff
  }
  return out
}

/** L2 归一化向量（返回新 Float32Array；零向量原样返回全零） */
export function l2Normalize(vec: ArrayLike<number>): Float32Array {
  const n = vec.length
  const out = new Float32Array(n)
  let sumSq = 0
  for (let i = 0; i < n; i++) {
    const v = vec[i]
    if (Number.isFinite(v)) sumSq += v * v
  }
  if (sumSq <= 1e-12) return out
  const inv = 1 / Math.sqrt(sumSq)
  for (let i = 0; i < n; i++) {
    const v = vec[i]
    out[i] = Number.isFinite(v) ? v * inv : 0
  }
  return out
}

/**
 * 将图像特征向量 L2 归一化并按无穷范数满幅映射到 [-127, 127] Int8Array（由于解码端会做 L2 归一化，
 * 正比例缩放严格保持方向不变且将 512 维向量的有效动态范围提升约 5 倍，余弦往返保真度 > 0.9999），
 * 再编码为紧凑 Base64 字符串（512 维仅 684 字节，< 750B）
 */
export function encodeEmbedding(vec: ArrayLike<number>): string {
  if (!vec || vec.length === 0) return ''
  const norm = l2Normalize(vec)
  let maxAbs = 0
  for (let i = 0; i < norm.length; i++) {
    const a = Math.abs(norm[i])
    if (a > maxAbs) maxAbs = a
  }
  const gain = maxAbs > 1e-8 ? 127 / maxAbs : 127
  const q = new Int8Array(norm.length)
  for (let i = 0; i < norm.length; i++) {
    const scaled = Math.round(norm[i] * gain)
    q[i] = scaled < -127 ? -127 : scaled > 127 ? 127 : scaled
  }
  return bytesToBase64(new Uint8Array(q.buffer, q.byteOffset, q.byteLength))
}

const DECODE_CACHE = new Map<string, Float32Array>()
const MAX_CACHE_SIZE = 1024

/** 将紧凑 Base64 字符串还原为 L2 归一化的 Float32Array（损坏或空串返回 null） */
export function decodeEmbedding(embed: string | undefined | null): Float32Array | null {
  if (!embed || typeof embed !== 'string') return null
  const cached = DECODE_CACHE.get(embed)
  if (cached) return cached

  const raw = base64ToBytes(embed)
  if (!raw || raw.length < 16) return null
  const int8 = new Int8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  const vec = new Float32Array(int8.length)
  let sumSq = 0
  for (let i = 0; i < int8.length; i++) {
    const v = int8[i] / 127
    vec[i] = v
    sumSq += v * v
  }
  if (sumSq <= 1e-12) return null
  const inv = 1 / Math.sqrt(sumSq)
  for (let i = 0; i < vec.length; i++) vec[i] *= inv

  if (DECODE_CACHE.size >= MAX_CACHE_SIZE) {
    const oldest = DECODE_CACHE.keys().next().value
    if (oldest !== undefined) DECODE_CACHE.delete(oldest)
  }
  DECODE_CACHE.set(embed, vec)
  return vec
}

/** 计算两个向量的余弦相似度（内部自动处理归一化，维度不同或零向量返回 0） */
export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const va = a[i]
    const vb = b[i]
    dot += va * vb
    na += va * va
    nb += vb * vb
  }
  if (na <= 1e-12 || nb <= 1e-12) return 0
  const sim = dot / Math.sqrt(na * nb)
  return sim < -1 ? -1 : sim > 1 ? 1 : sim
}

function defaultResolveCategory(_label: string, rawCategory?: string): Category {
  if (rawCategory && VALID_CATEGORIES.has(rawCategory)) {
    return rawCategory as Category
  }
  return 'generic'
}

/**
 * 在用户历史贴纸库中按余弦相似度做 k-NN 检索：
 * - maxSim >= 0.87：确认过的命名明显领先时直接命中个人专属记忆
 * - 0.79 <= maxSim < 0.87：排在候选芯片最前面，方便一键点选确认
 */
export function matchMemory(
  queryEmbed: ArrayLike<number> | null | undefined,
  library: readonly MemoryEntry[] | null | undefined,
  options: MemoryMatchOptions = {},
): MemoryMatchResult {
  if (!queryEmbed || queryEmbed.length === 0 || !library || library.length === 0) {
    return { direct: null, candidates: [], all: [] }
  }

  const directThreshold = options.directThreshold ?? MEMORY_DIRECT_THRESHOLD
  const candidateThreshold = options.candidateThreshold ?? MEMORY_CANDIDATE_THRESHOLD
  const maxCandidates = options.maxCandidates ?? 3
  const resolveCat = options.resolveCategory ?? defaultResolveCategory

  const q = l2Normalize(queryEmbed)
  let qNorm = 0
  for (let i = 0; i < q.length; i++) qNorm += q[i] * q[i]
  if (qNorm <= 1e-8) return { direct: null, candidates: [], all: [] }

  interface GroupAcc {
    name: string
    confirmed: boolean
    category: Category
    hasExplicitCategory: boolean
    latestAt: number
    sims: number[]
  }

  const groups = new Map<string, GroupAcc>()

  for (const item of library) {
    const name = item?.label?.trim()
    if (!name || item.labelSource === 'auto' || VAGUE_LABELS.has(name) || !item.embed) continue
    const confirmed = item.labelSource === 'confirmed'
    const g = groups.get(name)
    if (g?.confirmed && !confirmed) continue
    const vec = decodeEmbedding(item.embed)
    if (!vec || vec.length !== q.length) continue

    let dot = 0
    for (let i = 0; i < q.length; i++) dot += q[i] * vec[i]
    const sim = dot < -1 ? -1 : dot > 1 ? 1 : dot
    if (sim < candidateThreshold) continue

    const cat = resolveCat(name, item.category)
    const explicit = !!item.category && item.category !== 'generic' && VALID_CATEGORIES.has(item.category)
    const createdAt = item.createdAt ?? 0

    // 旧版样本不能给同名已确认样本抬高得分。
    if (!g || (confirmed && !g.confirmed)) {
      groups.set(name, { name, confirmed, category: cat, hasExplicitCategory: explicit, latestAt: createdAt, sims: [sim] })
    } else {
      g.sims.push(sim)
      if ((explicit && !g.hasExplicitCategory) || (explicit === g.hasExplicitCategory && createdAt > g.latestAt)) {
        g.category = cat
        g.hasExplicitCategory = explicit
        g.latestAt = createdAt
      }
    }
  }

  if (groups.size === 0) return { direct: null, candidates: [], all: [] }

  const hits: MemoryHit[] = []
  for (const g of groups.values()) {
    g.sims.sort((a, b) => b - a)
    const maxSim = g.sims[0]
    const topK = g.sims.slice(0, 3)
    const meanTop = topK.reduce((s, x) => s + x, 0) / topK.length
    // 多张同标签样本一致高分时微幅加分用于平局择优，不虚增对外报告的 maxSim
    const consistencyBonus = topK.length > 1 ? Math.min(0.015, (topK.length - 1) * 0.005) : 0
    const score = maxSim * 0.85 + meanTop * 0.15 + consistencyBonus
    hits.push({
      name: g.name,
      category: g.category,
      similarity: maxSim,
      score,
      count: g.sims.length,
      fromMemory: true,
    })
  }

  hits.sort((a, b) => b.score - a.score || b.similarity - a.similarity)

  const trusted = hits.filter((hit) => groups.get(hit.name)?.confirmed)
  const top = trusted[0]
  const clearLead = trusted.every((hit) => hit === top || top.similarity - hit.similarity >= MIN_NAME_GAP)
  const direct = top && top.similarity >= directThreshold && clearLead ? top : null
  const candidates = hits.filter((hit) => hit !== direct).slice(0, maxCandidates)

  return {
    direct,
    candidates,
    all: direct ? [direct, ...candidates] : hits.slice(0, maxCandidates + 1),
  }
}
