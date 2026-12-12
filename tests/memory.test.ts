import { describe, expect, it } from 'vitest'
import {
  MEMORY_CANDIDATE_THRESHOLD,
  MEMORY_DIRECT_THRESHOLD,
  cosineSimilarity,
  decodeEmbedding,
  encodeEmbedding,
  l2Normalize,
  matchMemory,
} from '../src/ai/memory'
import type { MemoryEntry } from '../src/ai/memory'

/** Deterministic pseudo-random 512-dim vector generator (LCG) */
function makeVec(seed: number, dim = 512): Float32Array {
  const v = new Float32Array(dim)
  let s = seed >>> 0
  for (let i = 0; i < dim; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    v[i] = (s / 0xffffffff) * 2 - 1
  }
  return v
}

/** Construct a unit vector whose exact cosine similarity with unit vector `base` is `targetCos` */
function makeAtCosine(base: Float32Array, orthSeed: number, targetCos: number): Float32Array {
  const u = l2Normalize(base)
  const raw = makeVec(orthSeed, u.length)
  // Gram-Schmidt orthogonalize `raw` against `u`
  let dot = 0
  for (let i = 0; i < u.length; i++) dot += raw[i] * u[i]
  const orth = new Float32Array(u.length)
  for (let i = 0; i < u.length; i++) orth[i] = raw[i] - dot * u[i]
  const w = l2Normalize(orth)

  const sinPart = Math.sqrt(Math.max(0, 1 - targetCos * targetCos))
  const out = new Float32Array(u.length)
  for (let i = 0; i < u.length; i++) {
    out[i] = targetCos * u[i] + sinPart * w[i]
  }
  return out
}

describe('512-dim Int8 Base64 embedding codec & cosine similarity', () => {
  it('normalizes vectors to unit L2 norm and safely handles zero / non-finite values', () => {
    const v = l2Normalize([3, 4])
    expect(v[0]).toBeCloseTo(0.6, 5)
    expect(v[1]).toBeCloseTo(0.8, 5)

    const zero = l2Normalize([0, 0, 0])
    expect([...zero]).toEqual([0, 0, 0])

    const withNaN = l2Normalize([NaN, 3, Infinity, 4])
    expect(withNaN[0]).toBe(0)
    expect(withNaN[1]).toBeCloseTo(0.6, 5)
    expect(withNaN[2]).toBe(0)
    expect(withNaN[3]).toBeCloseTo(0.8, 5)
  })

  it('round-trips 512-dim embeddings with > 0.999 cosine fidelity and compact 684B Base64 size', () => {
    for (const seed of [1, 42, 2026, 99991]) {
      const orig = makeVec(seed, 512)
      const b64 = encodeEmbedding(orig)
      // 512 Int8 bytes -> ceil(512/3)*4 = 684 Base64 characters
      expect(b64.length).toBe(684)

      const decoded = decodeEmbedding(b64)
      expect(decoded).not.toBeNull()
      expect(decoded!.length).toBe(512)

      // Decoded vector is L2-normalized
      let normSq = 0
      for (let i = 0; i < decoded!.length; i++) normSq += decoded![i] * decoded![i]
      expect(Math.sqrt(normSq)).toBeCloseTo(1, 5)

      // High-fidelity direction preservation
      expect(cosineSimilarity(orig, decoded!)).toBeGreaterThan(0.9995)
    }

    // Also test sparse / peaky 512-dim vector
    const peaky = new Float32Array(512)
    peaky[7] = 10
    peaky[123] = -4
    peaky[500] = 2.5
    const peakyDec = decodeEmbedding(encodeEmbedding(peaky))!
    expect(cosineSimilarity(peaky, peakyDec)).toBeGreaterThan(0.999)
  })

  it('returns null/empty cleanly for invalid or degenerate embeddings', () => {
    expect(encodeEmbedding([])).toBe('')
    expect(decodeEmbedding(null)).toBeNull()
    expect(decodeEmbedding(undefined)).toBeNull()
    expect(decodeEmbedding('')).toBeNull()
    expect(decodeEmbedding('not-valid-len')).toBeNull()
    expect(decodeEmbedding('AAAA')).toBeNull() // too short (< 16 bytes)
    expect(decodeEmbedding(encodeEmbedding(new Float32Array(512)))).toBeNull() // all-zero vector
  })

  it('computes accurate cosine similarity across identical, opposite, orthogonal, and edge cases', () => {
    const a = makeVec(7, 512)
    const scaled = a.map((x) => x * 13.7)
    const negated = a.map((x) => -x)

    expect(cosineSimilarity(a, a)).toBeCloseTo(1, 6)
    expect(cosineSimilarity(a, scaled)).toBeCloseTo(1, 6)
    expect(cosineSimilarity(a, negated)).toBeCloseTo(-1, 6)
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 6)
    expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0)
    expect(cosineSimilarity([0, 0], [1, 2])).toBe(0)
  })
})

describe('personal memory k-NN lookup (matchMemory)', () => {
  it('promotes >= 0.87 similarity to direct hit and 0.79..0.87 to candidates', () => {
    const query = l2Normalize(makeVec(101, 512))
    const directVec = makeAtCosine(query, 202, MEMORY_DIRECT_THRESHOLD + 0.05) // ~0.92
    const candVec = makeAtCosine(query, 303, MEMORY_CANDIDATE_THRESHOLD + 0.04) // ~0.83
    const farVec = makeAtCosine(query, 404, 0.5)

    const library: MemoryEntry[] = [
      { imgId: '1', label: '煤球', labelSource: 'confirmed', category: 'cat', embed: encodeEmbedding(directVec), createdAt: 1000 },
      { imgId: '2', label: '霸王茶姬', category: 'drink', embed: encodeEmbedding(candVec), createdAt: 2000 },
      { imgId: '3', label: '远方路灯', category: 'scenery', embed: encodeEmbedding(farVec), createdAt: 3000 },
    ]

    const res = matchMemory(query, library)
    expect(res.direct).not.toBeNull()
    expect(res.direct!.name).toBe('煤球')
    expect(res.direct!.category).toBe('cat')
    expect(res.direct!.fromMemory).toBe(true)
    expect(res.direct!.similarity).toBeGreaterThan(0.91)

    expect(res.candidates.map((c) => c.name)).toEqual(['霸王茶姬'])
    expect(res.all.map((c) => c.name)).toEqual(['煤球', '霸王茶姬'])

    // Without the direct entry, candidate-band match appears in candidates with direct = null
    const candOnly = matchMemory(query, library.slice(1))
    expect(candOnly.direct).toBeNull()
    expect(candOnly.candidates.length).toBe(1)
    expect(candOnly.candidates[0].name).toBe('霸王茶姬')
  })

  it('keeps legacy names as suggestions, excludes unconfirmed guesses and abstains on close personal names', () => {
    const query = l2Normalize(makeVec(102))
    const embed = encodeEmbedding(query)
    const legacy: MemoryEntry = { label: '煤球', embed }
    const automatic: MemoryEntry = { label: '小猫', labelSource: 'auto', embed }
    const old = matchMemory(query, [legacy, automatic])
    expect(old.direct).toBeNull()
    expect(old.candidates.map((hit) => hit.name)).toEqual(['煤球'])
    const confirmed: MemoryEntry = { ...legacy, labelSource: 'confirmed' }
    const other: MemoryEntry = { ...confirmed, label: '大白', embed: encodeEmbedding(makeAtCosine(query, 104, 0.99)) }
    const tie = matchMemory(query, [confirmed, other, automatic])
    expect(tie.direct).toBeNull()
    expect(tie.candidates.map((hit) => hit.name)).toEqual(['煤球', '大白'])
    const weak: MemoryEntry = { ...confirmed, embed: encodeEmbedding(makeAtCosine(query, 105, 0.82)) }
    expect(matchMemory(query, [legacy, weak]).direct).toBeNull()
    expect(matchMemory(query, [weak, legacy]).direct).toBeNull()
  })

  it('ignores vague placeholder labels and aggregates multi-sample consistency & explicit category', () => {
    const query = l2Normalize(makeVec(505, 512))
    const exactSame = encodeEmbedding(query)
    const nearA = encodeEmbedding(makeAtCosine(query, 601, 0.9))
    const nearB = encodeEmbedding(makeAtCosine(query, 602, 0.9))
    const nearC = encodeEmbedding(makeAtCosine(query, 603, 0.898))

    const library: MemoryEntry[] = [
      // Vague label must be skipped even with similarity 1.0
      { label: '美食', category: 'food', embed: exactSame, createdAt: 5000 },
      { label: '日常', category: 'generic', embed: exactSame, createdAt: 5001 },
      // Single sample at 0.90
      { label: '单样本杯子', category: 'drink', embed: nearA, createdAt: 1000 },
      // Two consistent samples at 0.90 / 0.898 (older generic + newer explicit coffee)
      { label: '专属拿铁', labelSource: 'confirmed', category: 'generic', embed: nearB, createdAt: 1000 },
      { label: '专属拿铁', labelSource: 'confirmed', category: 'coffee', embed: nearC, createdAt: 2000 },
    ]

    const res = matchMemory(query, library)
    expect(res.direct?.name).toBe('专属拿铁')
    expect(res.direct?.category).toBe('coffee')
    expect(res.direct?.count).toBe(2)
    expect(res.all.every((h) => h.name !== '美食' && h.name !== '日常')).toBe(true)
  })

  it('respects resolveCategory, maxCandidates, and handles empty or mismatched inputs', () => {
    const query = l2Normalize(makeVec(707, 512))
    const library: MemoryEntry[] = [
      { label: 'A', embed: encodeEmbedding(makeAtCosine(query, 711, 0.85)) },
      { label: 'B', embed: encodeEmbedding(makeAtCosine(query, 712, 0.84)) },
      { label: 'C', embed: encodeEmbedding(makeAtCosine(query, 713, 0.83)) },
      { label: 'BadDim', embed: encodeEmbedding(makeVec(714, 128)) },
    ]

    const res = matchMemory(query, library, {
      maxCandidates: 2,
      resolveCategory: (label) => (label === 'A' ? 'toy' : 'generic'),
    })
    expect(res.direct).toBeNull()
    expect(res.candidates.length).toBe(2)
    expect(res.candidates[0].name).toBe('A')
    expect(res.candidates[0].category).toBe('toy')

    expect(matchMemory(null, library)).toEqual({ direct: null, candidates: [], all: [] })
    expect(matchMemory(new Float32Array(512), library)).toEqual({ direct: null, candidates: [], all: [] })
    expect(matchMemory(query, [])).toEqual({ direct: null, candidates: [], all: [] })
  })
})
