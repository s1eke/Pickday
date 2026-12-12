// 时光合集：时间段贴纸自动收集、多维精选策展（MMR + 跨日去重 + 时间分层）与 4 种视觉排版引擎（纯函数、无 DOM 依赖）
import { cnDate, dateKey, pad2, parseKey, weekday } from './dates'
import { MOOD_KEYS, WEATHER_KEYS } from './types'
import type {
  CollectionAccent,
  CollectionLayout,
  CollectionLayoutSpec,
  CollectionPlacement,
  CollectionRangePreset,
  CollectionRecord,
  CollectionStickerSource,
  CollectionSummary,
  MoodKey,
  Page,
  PaperKind,
  StickerItem,
  StickerMeta,
  WeatherKey,
} from './types'
import { uid } from './types'

export const COLLECTION_CANVAS_W = 1080
export const MAX_CANDIDATE_POOL = 200

/** 每种版式的视觉最佳承载上限（兼顾满载感、呼吸感与移动端清晰度） */
export const COLLECTION_LAYOUT_LIMITS: Record<CollectionLayout, number> = {
  collage: 16,
  specimen: 12,
  poster: 11,
  ribbon: 10,
}

export function getLayoutStickerLimit(layout: CollectionLayout): number {
  return COLLECTION_LAYOUT_LIMITS[layout]
}

const PAD_X = 64
const SAFE_MIN_X = 48
const SAFE_MAX_X = COLLECTION_CANVAS_W - 48
const HEADER_Y = 66
const CONTENT_TOP = 296
const FOOTER_GAP = 28
const FOOTER_TAIL = 132

export const COLLECTION_LAYOUTS: { key: CollectionLayout; name: string; desc: string; tag: string }[] = [
  {
    key: 'collage',
    name: '贴纸拼贴',
    desc: '有机错落排布，像一整张满载回忆的贴纸画',
    tag: '拼贴画',
  },
  {
    key: 'specimen',
    name: '标本图鉴',
    desc: '博物志陈列格，编号与日期一目了然',
    tag: '图鉴墙',
  },
  {
    key: 'ribbon',
    name: '时光轨迹',
    desc: '沿虚线时间轴蜿蜒展开，附带片刻评语',
    tag: '时间卷',
  },
  {
    key: 'poster',
    name: '封面画报',
    desc: '精选主角贴纸置顶，杂志感视觉总结',
    tag: '画报风',
  },
]

export const COLLECTION_RANGE_PRESETS: { key: Exclude<CollectionRangePreset, 'custom'>; label: string }[] = [
  { key: 'recent7', label: '最近 7 天' },
  { key: 'thisMonth', label: '本月' },
  { key: 'recent30', label: '最近 30 天' },
  { key: 'thisQuarter', label: '本季' },
  { key: 'thisYear', label: '今年' },
]

const MOOD_ZH: Record<MoodKey, string> = {
  unknown: '',
  happy: '开心',
  loved: '喜欢',
  cool: '得意',
  yummy: '嘴馋',
  sleepy: '困困',
  yawn: '哈欠',
  sad: '难过',
  angry: '生气',
  sick: '生病',
  mindblown: '震撼',
}

const WEATHER_ZH: Record<WeatherKey, string> = {
  unknown: '',
  sunny: '晴天',
  'partly-cloudy': '多云',
  cloudy: '阴天',
  rainy: '小雨',
  stormy: '雷雨',
  snowy: '下雪',
  foggy: '起雾',
  rainbow: '彩虹',
}

const TAPE_PALETTE = [
  'rgba(246, 184, 174, 0.62)',
  'rgba(168, 220, 207, 0.62)',
  'rgba(248, 213, 126, 0.58)',
  'rgba(179, 207, 242, 0.56)',
  'rgba(211, 193, 238, 0.58)',
]

const DOT_PALETTE = [
  'rgba(229, 143, 107, 0.42)',
  'rgba(142, 207, 192, 0.46)',
  'rgba(245, 184, 85, 0.48)',
  'rgba(246, 184, 174, 0.52)',
  'rgba(195, 174, 232, 0.46)',
]

const SPARKLE_PALETTE = [
  'rgba(232, 168, 72, 0.72)',
  'rgba(229, 143, 107, 0.68)',
  'rgba(128, 194, 178, 0.68)',
]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round1 = (v: number) => Math.round(v * 10) / 10

function isBuiltinStickerId(imgId: string): boolean {
  return imgId.startsWith('builtin:')
}

function isDecoItem(item: StickerItem, meta?: StickerMeta): boolean {
  return Boolean(item.decorative || isBuiltinStickerId(item.imgId) || meta?.decorative || meta?.builtin)
}

function normalizeRange(startDate: string, endDate: string): { startDate: string; endDate: string } {
  const s = startDate.trim()
  const e = endDate.trim()
  if (!s && !e) return { startDate: '', endDate: '' }
  if (!s) return { startDate: e, endDate: e }
  if (!e) return { startDate: s, endDate: s }
  return s <= e ? { startDate: s, endDate: e } : { startDate: e, endDate: s }
}

function shiftDateKey(key: string, deltaDays: number): string {
  const d = parseKey(key)
  d.setDate(d.getDate() + deltaDays)
  return dateKey(d)
}

function monthRangeOf(year: number, month1To12: number): { startDate: string; endDate: string } {
  const safeMonth = clamp(Math.floor(month1To12), 1, 12)
  const lastDay = new Date(year, safeMonth, 0).getDate()
  return {
    startDate: `${year}-${pad2(safeMonth)}-01`,
    endDate: `${year}-${pad2(safeMonth)}-${pad2(lastDay)}`,
  }
}

function shortDateTag(date: string): string {
  if (!date || date.length < 10) return date
  return `${date.slice(5, 7)}.${date.slice(8, 10)}`
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  const chars = Array.from(clean)
  if (chars.length <= maxChars) return clean
  return chars.slice(0, Math.max(1, maxChars - 1)).join('') + '…'
}

/** 格式化合集时间跨度：同日 / 同年 / 跨年 */
export function formatCollectionDateRange(startDate: string, endDate: string): string {
  const { startDate: s, endDate: e } = normalizeRange(startDate, endDate)
  if (!s) return ''
  const dot = (k: string) => k.replace(/-/g, '.')
  if (s === e) return dot(s)
  if (s.slice(0, 4) === e.slice(0, 4)) {
    return `${dot(s)} – ${e.slice(5, 7)}.${e.slice(8, 10)}`
  }
  return `${dot(s)} – ${dot(e)}`
}

/** 根据时间预设与现有手账解析起止日期（refMonth 为 1..12） */
export function resolveTimeRangePreset(
  preset: Exclude<CollectionRangePreset, 'custom'>,
  pages: Page[],
  opts?: { refYear?: number; refMonth?: number; today?: string },
): { startDate: string; endDate: string } {
  const todayStr = opts?.today ?? dateKey()
  const todayDate = parseKey(todayStr)
  const todayYear = todayDate.getFullYear()
  const todayMonth = todayDate.getMonth() + 1

  if (preset === 'recent7') {
    return { startDate: shiftDateKey(todayStr, -6), endDate: todayStr }
  }
  if (preset === 'recent30') {
    return { startDate: shiftDateKey(todayStr, -29), endDate: todayStr }
  }

  if (preset === 'thisMonth') {
    if (opts?.refYear != null && opts?.refMonth != null) {
      return monthRangeOf(opts.refYear, opts.refMonth)
    }
    if (pages.length > 0) {
      const todayPrefix = `${todayYear}-${pad2(todayMonth)}-`
      if (pages.some((p) => p.date.startsWith(todayPrefix))) {
        return monthRangeOf(todayYear, todayMonth)
      }
      let latest = pages[0].date
      for (const p of pages) {
        if (p.date > latest) latest = p.date
      }
      const d = parseKey(latest)
      if (!Number.isNaN(d.getTime())) {
        return monthRangeOf(d.getFullYear(), d.getMonth() + 1)
      }
    }
    return monthRangeOf(todayYear, todayMonth)
  }

  if (preset === 'thisQuarter') {
    const year = opts?.refYear ?? todayYear
    const month = opts?.refMonth != null ? clamp(Math.floor(opts.refMonth), 1, 12) : todayMonth
    const q = Math.floor((month - 1) / 3)
    const startMonth = q * 3 + 1
    const endMonth = startMonth + 2
    const endDay = new Date(year, endMonth, 0).getDate()
    return {
      startDate: `${year}-${pad2(startMonth)}-01`,
      endDate: `${year}-${pad2(endMonth)}-${pad2(endDay)}`,
    }
  }

  // thisYear
  const year = opts?.refYear ?? todayYear
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  }
}

/** 为合集生成温暖自然的中文默认标题 */
export function defaultCollectionTitle(
  preset: CollectionRangePreset,
  startDate: string,
  endDate: string,
): string {
  const { startDate: s, endDate: e } = normalizeRange(startDate, endDate)
  const d = s ? parseKey(s) : new Date()
  const year = Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear()
  const month = Number.isNaN(d.getTime()) ? new Date().getMonth() + 1 : d.getMonth() + 1

  switch (preset) {
    case 'recent7':
      return '近七日 · 拾光贴纸集'
    case 'recent30':
      return '近三十日 · 日常贴纸集'
    case 'thisMonth':
      return `${year}年${month}月 · 拾光贴纸集`
    case 'thisQuarter': {
      const q = Math.floor((month - 1) / 3)
      const seasons = ['春初', '春夏', '夏秋', '秋冬']
      return `${year}年${seasons[q] ?? '季度'} · 贴纸集`
    }
    case 'thisYear':
      return `${year}年 · 年度贴纸集`
    case 'custom': {
      if (!s) return '拾光贴纸合集'
      if (s === e) return `${cnDate(s)} · 拾光贴纸集`
      if (s.slice(0, 7) === e.slice(0, 7)) return `${year}年${month}月 · 拾光贴纸集`
      return `${cnDate(s)}–${cnDate(e)} · 贴纸集`
    }
  }
}

function buildSummaryLine(params: {
  recordedDays: number
  stickerCount: number
  totalStickerCount?: number
  commentCount: number
  dominantMood?: MoodKey
  dominantWeather?: WeatherKey
  topLabels: string[]
}): string {
  const { recordedDays, stickerCount, totalStickerCount, commentCount, dominantMood, dominantWeather, topLabels } =
    params
  const totalCount = Math.max(stickerCount, totalStickerCount ?? stickerCount)

  if (stickerCount === 0) {
    return '这段时间暂时留白，去拍几张生活贴纸吧'
  }

  // 精选模式：保持紧凑单行（<= 28 字），与副标题互补且在 360px 移动端绝不截断
  if (totalCount > stickerCount) {
    const base =
      recordedDays > 0
        ? `跨越 ${recordedDays} 天收集 ${totalCount} 枚 · 精选 ${stickerCount} 枚`
        : `共收集 ${totalCount} 枚 · 精选 ${stickerCount} 枚呈现`
    if (dominantMood && MOOD_ZH[dominantMood]) {
      const withMood = `${base} · 多是${MOOD_ZH[dominantMood]}`
      if (Array.from(withMood).length <= 29) return withMood
    }
    return base
  }

  // 完整呈现模式：控制总字数，避免在 1080px 画布或 360px 移动端截断半个词
  const head = recordedDays > 0 ? `跨越 ${recordedDays} 天拾起 ${stickerCount} 枚` : `拾起 ${stickerCount} 枚日常贴纸`
  const parts: string[] = [head]
  if (topLabels.length >= 1) {
    const first = truncateText(topLabels[0], 5)
    if (dominantMood && MOOD_ZH[dominantMood]) {
      parts.push(`常伴「${first}」`)
      parts.push(`多是${MOOD_ZH[dominantMood]}`)
    } else if (topLabels.length >= 2) {
      parts.push(`常伴「${truncateText(topLabels[0], 4)}」「${truncateText(topLabels[1], 4)}」`)
    } else {
      parts.push(`偏爱「${first}」`)
    }
  } else if (dominantMood && MOOD_ZH[dominantMood]) {
    parts.push(`多是${MOOD_ZH[dominantMood]}的日子`)
  } else if (commentCount > 0) {
    parts.push(`留下 ${commentCount} 句感想`)
  } else if (dominantWeather && WEATHER_ZH[dominantWeather]) {
    parts.push(`常见${WEATHER_ZH[dominantWeather]}相伴`)
  }
  return parts.join(' · ')
}

// ---------- 确定性 PRNG 与多维智能精选（MMR + 跨日去重 + 日历分层） ----------

function hashString(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(seed: number): () => number {
  let a = (Math.floor(seed) ^ 0x9e3779b9) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface ScoredCandidate {
  item: CollectionStickerSource
  origIdx: number
  ts: number
  tNorm: number
  stratum: number
  baseQuality: number
  normLabel: string
  normCategory: string
}

function computeIntrinsicQuality(s: CollectionStickerSource, jitter: number): number {
  const comment = s.comment?.trim() ?? ''
  const commentScore = comment.length > 0 ? 4.0 + Math.min(1.2, comment.length / 22) : 0
  const labelScore = s.label?.trim() ? 1.5 : 0
  const categoryScore = s.category?.trim() ? 0.5 : 0

  const safeW = Math.max(1, Number.isFinite(s.w) && s.w > 0 ? s.w : 120)
  const safeH = Math.max(1, Number.isFinite(s.h) && s.h > 0 ? s.h : 120)
  const areaScore = Math.min(1.0, (safeW * safeH) / 32000)
  const aspect = Math.max(safeW / safeH, safeH / safeW)
  const skinnyPenalty = aspect > 2.8 ? Math.min(0.45, (aspect - 2.8) * 0.12) : 0
  const tinyPenalty = Math.min(safeW, safeH) < 56 ? 0.35 : 0
  const sizeScore = Math.max(0, areaScore - skinnyPenalty - tinyPenalty)

  const moodBonus = s.mood ? 0.35 : 0
  return commentScore + labelScore + categoryScore + sizeScore + moodBonus + jitter
}

/**
 * 多维智能精选（MMR + 跨日 imgId 唯一性优先 + 真实日历时间分层）：
 * - 当 pool.length <= limit 时原样返回
 * - 优先确保同一张贴纸图片跨天只入选最具代表性的一枚（不足 limit 时再温和回退重复池）
 * - 均衡时间早/中/晚覆盖、抑制单日刷屏、提升标签与分类多样性，并保留优质评语贴纸
 * - curateSeed === 0 为确定性默认最佳精选；curateSeed > 0 引入受控扰动以支持「换一批精选」
 */
export function curateStickersForLayout(
  pool: CollectionStickerSource[],
  layout: CollectionLayout,
  opts?: { curateSeed?: number; limit?: number },
): CollectionStickerSource[] {
  const limit = Math.max(1, Math.floor(opts?.limit ?? COLLECTION_LAYOUT_LIMITS[layout]))
  if (pool.length <= limit) return pool.slice()

  const curateSeed =
    typeof opts?.curateSeed === 'number' && Number.isFinite(opts.curateSeed) ? Math.floor(opts.curateSeed) : 0
  const rng = curateSeed !== 0 ? mulberry32((Math.imul(curateSeed, 2654435761) ^ hashString(layout)) >>> 0) : null

  // 计算真实日历时间戳并映射到 tNorm ∈ [0, 1]
  const rawTimestamps = pool.map((s, idx) => {
    const parsed = s.date ? parseKey(s.date).getTime() : Number.NaN
    return Number.isFinite(parsed) ? parsed : idx * 86_400_000
  })
  let minTs = rawTimestamps[0]
  let maxTs = rawTimestamps[0]
  const uniqueDates = new Set<string>()
  for (let i = 0; i < pool.length; i++) {
    const ts = rawTimestamps[i]
    if (ts < minTs) minTs = ts
    if (ts > maxTs) maxTs = ts
    if (pool[i].date) uniqueDates.add(pool[i].date)
  }
  const tsSpan = maxTs - minTs
  const strata = Math.max(1, Math.min(limit, Math.max(1, uniqueDates.size), 6))

  const allScored: ScoredCandidate[] = pool.map((item, origIdx) => {
    const ts = rawTimestamps[origIdx]
    const tNorm = tsSpan > 0 ? (ts - minTs) / tsSpan : 0.5
    const stratum = Math.min(strata - 1, Math.floor(tNorm * strata))
    const jitter = rng ? rng() * 1.6 : 0
    return {
      item,
      origIdx,
      ts,
      tNorm,
      stratum,
      baseQuality: computeIntrinsicQuality(item, jitter),
      normLabel: item.label?.trim().toLowerCase() ?? '',
      normCategory: item.category?.trim().toLowerCase() ?? '',
    }
  })

  // 1. 跨日 imgId 唯一性分组：每个 imgId 先选质量最高的一枚进入主池，其余进入回退池
  const byImgGroup = new Map<string, ScoredCandidate[]>()
  for (const cand of allScored) {
    const list = byImgGroup.get(cand.item.imgId)
    if (list) list.push(cand)
    else byImgGroup.set(cand.item.imgId, [cand])
  }

  const primaryPool: ScoredCandidate[] = []
  const overflowPool: ScoredCandidate[] = []
  for (const group of byImgGroup.values()) {
    group.sort((a, b) => b.baseQuality - a.baseQuality || a.origIdx - b.origIdx)
    primaryPool.push(group[0])
    for (let i = 1; i < group.length; i++) overflowPool.push(group[i])
  }

  // 2. 日历分层 + MMR 贪心挑选
  const selected: ScoredCandidate[] = []
  const selectedTimes: number[] = []
  const byDate = new Map<string, number>()
  const byCategory = new Map<string, number>()
  const byLabel = new Map<string, number>()
  const byStratum = new Map<number, number>()
  const byImgId = new Map<string, number>()

  const pickFromPool = (candidates: ScoredCandidate[]) => {
    const remaining = [...candidates]
    while (selected.length < limit && remaining.length > 0) {
      // 计算当前仍有候选的活跃时间分层中的最小与平均计数
      const activeStrata = new Set<number>()
      for (const c of remaining) activeStrata.add(c.stratum)
      let minStratumCount = Infinity
      let totalInActive = 0
      for (const st of activeStrata) {
        const cnt = byStratum.get(st) ?? 0
        if (cnt < minStratumCount) minStratumCount = cnt
        totalInActive += cnt
      }
      const avgStratumCount = activeStrata.size > 0 ? totalInActive / activeStrata.size : 0

      let bestPos = 0
      let bestScore = -Infinity

      for (let i = 0; i < remaining.length; i++) {
        const c = remaining[i]
        const stCnt = byStratum.get(c.stratum) ?? 0
        const stratumBonus =
          activeStrata.size > 1 && (stCnt <= minStratumCount || stCnt < avgStratumCount) ? 2.4 : 0

        let minTimeGap = 1
        if (selectedTimes.length > 0) {
          minTimeGap = Infinity
          for (const t of selectedTimes) {
            const gap = Math.abs(c.tNorm - t)
            if (gap < minTimeGap) minTimeGap = gap
          }
        }

        const datePenalty = 3.2 * (byDate.get(c.item.date) ?? 0)
        const labelPenalty = c.normLabel ? 2.6 * (byLabel.get(c.normLabel) ?? 0) : 0
        const catPenalty = c.normCategory ? 1.2 * (byCategory.get(c.normCategory) ?? 0) : 0
        const imgPenalty = 6.0 * (byImgId.get(c.item.imgId) ?? 0)

        const score =
          c.baseQuality +
          stratumBonus +
          0.8 * minTimeGap -
          datePenalty -
          labelPenalty -
          catPenalty -
          imgPenalty

        if (score > bestScore || (score === bestScore && c.origIdx < remaining[bestPos].origIdx)) {
          bestScore = score
          bestPos = i
        }
      }

      const [chosen] = remaining.splice(bestPos, 1)
      selected.push(chosen)
      selectedTimes.push(chosen.tNorm)
      byDate.set(chosen.item.date, (byDate.get(chosen.item.date) ?? 0) + 1)
      byStratum.set(chosen.stratum, (byStratum.get(chosen.stratum) ?? 0) + 1)
      byImgId.set(chosen.item.imgId, (byImgId.get(chosen.item.imgId) ?? 0) + 1)
      if (chosen.normLabel) byLabel.set(chosen.normLabel, (byLabel.get(chosen.normLabel) ?? 0) + 1)
      if (chosen.normCategory) byCategory.set(chosen.normCategory, (byCategory.get(chosen.normCategory) ?? 0) + 1)
    }
  }

  pickFromPool(primaryPool)
  if (selected.length < limit && overflowPool.length > 0) {
    pickFromPool(overflowPool)
  }

  // 3. 恢复严格时间正序（同日保留原序）
  selected.sort((a, b) => a.item.date.localeCompare(b.item.date) || a.origIdx - b.origIdx)
  return selected.map((c) => c.item)
}

/** 收集时间段内手账页中的贴纸、生成候选池与按版式精选列表及摘要统计 */
export function collectStickersInRange(
  pages: Page[],
  library: StickerMeta[],
  startDate: string,
  endDate: string,
  opts?: {
    includeDeco?: boolean
    maxStickers?: number
    layout?: CollectionLayout
    curateSeed?: number
  },
): {
  stickers: CollectionStickerSource[]
  candidates: CollectionStickerSource[]
  summary: CollectionSummary
  totalAvailable: number
  decoCount: number
  limit: number
} {
  const { startDate: start, endDate: end } = normalizeRange(startDate, endDate)
  const includeDeco = Boolean(opts?.includeDeco)

  const libById = new Map<string, StickerMeta>()
  for (const m of library) {
    if (m?.imgId) libById.set(m.imgId, m)
  }

  // 按日期去重并按时间正序排列
  const pageByDate = new Map<string, Page>()
  for (const p of pages) {
    if (!p?.date) continue
    if (start && p.date < start) continue
    if (end && p.date > end) continue
    const prev = pageByDate.get(p.date)
    if (!prev || (p.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) {
      pageByDate.set(p.date, p)
    }
  }
  const matchedPages = Array.from(pageByDate.values()).sort((a, b) => a.date.localeCompare(b.date))

  const moodCounts = new Map<MoodKey, number>()
  const weatherCounts = new Map<WeatherKey, number>()
  const allDeduped: CollectionStickerSource[] = []

  for (const page of matchedPages) {
    if (page.mood && MOOD_ZH[page.mood]) {
      moodCounts.set(page.mood, (moodCounts.get(page.mood) ?? 0) + 1)
    }
    if (page.weather && WEATHER_ZH[page.weather]) {
      weatherCounts.set(page.weather, (weatherCounts.get(page.weather) ?? 0) + 1)
    }

    // 同一天相同 imgId 去重，保留评语更丰富或面积更大的那一枚
    const dayBestByImg = new Map<
      string,
      { source: CollectionStickerSource; richness: number; order: number }
    >()
    let order = 0

    for (const it of page.items) {
      if (it.kind !== 'sticker' || !it.imgId) continue
      const meta = libById.get(it.imgId)
      const decorative = isDecoItem(it, meta)
      const label = meta?.label?.trim() || undefined
      const category = meta?.category?.trim() || undefined
      const comment = it.comment?.trim() || undefined
      const safeW = Math.max(1, Number.isFinite(it.w) && it.w > 0 ? it.w : meta?.w || 120)
      const safeH = Math.max(1, Number.isFinite(it.h) && it.h > 0 ? it.h : meta?.h || 120)
      const dispArea = safeW * safeH * Math.max(0.1, it.scale || 1) ** 2
      const richness = (comment ? 1_000_000 + comment.length * 100 : 0) + (label ? 10_000 : 0) + dispArea

      const source: CollectionStickerSource = {
        id: `${page.date}:${it.id}`,
        imgId: it.imgId,
        date: page.date,
        w: safeW,
        h: safeH,
        ...(it.flipX ? { flipX: true } : {}),
        ...(label ? { label } : {}),
        ...(category ? { category } : {}),
        ...(comment ? { comment } : {}),
        ...(decorative ? { decorative: true } : {}),
        mood: page.mood !== 'unknown' ? page.mood : undefined,
        weather: page.weather !== 'unknown' ? page.weather : undefined,
      }

      const prev = dayBestByImg.get(it.imgId)
      if (!prev) {
        dayBestByImg.set(it.imgId, { source, richness, order: order++ })
      } else if (richness > prev.richness) {
        dayBestByImg.set(it.imgId, { source, richness, order: prev.order })
      }
    }

    const dayEntries = Array.from(dayBestByImg.values()).sort((a, b) => a.order - b.order)
    for (const e of dayEntries) {
      allDeduped.push(e.source)
    }
  }

  const subjectStickers = allDeduped.filter((s) => !s.decorative)
  const decoStickers = allDeduped.filter((s) => s.decorative)
  const decoCount = decoStickers.length

  let pool: CollectionStickerSource[]
  if (includeDeco) {
    pool = allDeduped
  } else if (subjectStickers.length > 0) {
    pool = subjectStickers
  } else if (decoStickers.length > 0) {
    // 区间内仅含装饰贴纸时温和回退，避免合集不必要地空白
    pool = decoStickers
  } else {
    pool = []
  }

  const candidates =
    pool.length <= MAX_CANDIDATE_POOL
      ? pool
      : curateStickersForLayout(pool, opts?.layout ?? 'collage', {
          curateSeed: 0,
          limit: MAX_CANDIDATE_POOL,
        })

  const totalAvailable = candidates.length
  const limit =
    opts?.maxStickers != null
      ? Math.max(1, Math.floor(opts.maxStickers))
      : opts?.layout
        ? COLLECTION_LAYOUT_LIMITS[opts.layout]
        : MAX_CANDIDATE_POOL

  const stickers =
    opts?.layout != null || opts?.maxStickers != null
      ? curateStickersForLayout(candidates, opts?.layout ?? 'collage', {
          curateSeed: opts?.curateSeed ?? 0,
          limit,
        })
      : candidates

  // 统计主心情 / 主天气
  const moodOrder = new Map<MoodKey, number>(MOOD_KEYS.map((k, i) => [k, i]))
  const dominantMood =
    [...moodCounts.entries()].sort(
      (a, b) => b[1] - a[1] || (moodOrder.get(a[0]) ?? 0) - (moodOrder.get(b[0]) ?? 0),
    )[0]?.[0]

  const weatherOrder = new Map<WeatherKey, number>(WEATHER_KEYS.map((k, i) => [k, i]))
  const dominantWeather =
    [...weatherCounts.entries()].sort(
      (a, b) => b[1] - a[1] || (weatherOrder.get(a[0]) ?? 0) - (weatherOrder.get(b[0]) ?? 0),
    )[0]?.[0]

  // 高频物品标签 Top 3（优先非装饰贴纸标签）
  const labelSource = subjectStickers.length > 0 ? subjectStickers : pool
  const labelCounts = new Map<string, number>()
  for (const s of labelSource) {
    if (s.label) {
      labelCounts.set(s.label, (labelCounts.get(s.label) ?? 0) + 1)
    }
  }
  const topLabels = [...labelCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .slice(0, 3)
    .map(([label]) => label)

  const commentCount = stickers.filter((s) => Boolean(s.comment && s.comment.trim())).length
  const recordedDays = matchedPages.length
  const dateRangeLabel = formatCollectionDateRange(start, end)
  const summaryLine = buildSummaryLine({
    recordedDays,
    stickerCount: stickers.length,
    totalStickerCount: totalAvailable,
    commentCount,
    dominantMood,
    dominantWeather,
    topLabels,
  })

  const summary: CollectionSummary = {
    startDate: start,
    endDate: end,
    dateRangeLabel,
    recordedDays,
    stickerCount: stickers.length,
    totalStickerCount: totalAvailable,
    commentCount,
    ...(dominantMood ? { dominantMood } : {}),
    ...(dominantWeather ? { dominantWeather } : {}),
    topLabels,
    summaryLine,
  }

  return { stickers, candidates, summary, totalAvailable, decoCount, limit }
}

// ---------- 几何与装饰工具 ----------

function shuffleWithRng<T>(arr: readonly T[], rng: () => number): T[] {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

function fitAspect(srcW: number, srcH: number, maxW: number, maxH: number): { w: number; h: number } {
  const safeW = Math.max(1, Number.isFinite(srcW) && srcW > 0 ? srcW : 120)
  const safeH = Math.max(1, Number.isFinite(srcH) && srcH > 0 ? srcH : 120)
  const scale = Math.min(Math.max(1, maxW) / safeW, Math.max(1, maxH) / safeH)
  return {
    w: round1(Math.max(1, safeW * scale)),
    h: round1(Math.max(1, safeH * scale)),
  }
}

function rotatedExtents(w: number, h: number, rotDeg: number): { halfW: number; halfH: number } {
  const rad = (Math.abs(rotDeg) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return {
    halfW: (w * cos + h * sin) / 2,
    halfH: (w * sin + h * cos) / 2,
  }
}

function clampPlacementToBox(
  p: CollectionPlacement,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  const { halfW, halfH } = rotatedExtents(p.w, p.h, p.rot)
  const loX = minX + halfW
  const hiX = maxX - halfW
  const loY = minY + halfH
  const hiY = maxY - halfH
  p.x = round1(loX <= hiX ? clamp(p.x, loX, hiX) : (minX + maxX) / 2)
  p.y = round1(loY <= hiY ? clamp(p.y, loY, hiY) : (minY + maxY) / 2)
}

function createHeaderAccents(rng: () => number): CollectionAccent[] {
  const c1 = TAPE_PALETTE[Math.floor(rng() * TAPE_PALETTE.length)]
  const c2 = TAPE_PALETTE[(Math.floor(rng() * (TAPE_PALETTE.length - 1)) + 1) % TAPE_PALETTE.length]
  return [
    {
      kind: 'tape',
      x: round1(142 + (rng() - 0.5) * 24),
      y: round1(44 + (rng() - 0.5) * 6),
      w: 132,
      h: 28,
      rot: round1(-10 + (rng() - 0.5) * 6),
      color: c1,
    },
    {
      kind: 'tape',
      x: round1(COLLECTION_CANVAS_W - 142 + (rng() - 0.5) * 24),
      y: round1(44 + (rng() - 0.5) * 6),
      w: 132,
      h: 28,
      rot: round1(10 + (rng() - 0.5) * 6),
      color: c2 === c1 ? TAPE_PALETTE[1] : c2,
    },
  ]
}

function makeSubtitle(summary: CollectionSummary, displayedCount: number, totalCount: number): string {
  const parts: string[] = []
  if (summary.dateRangeLabel) parts.push(summary.dateRangeLabel)
  if (summary.recordedDays > 0) parts.push(`${summary.recordedDays} 天`)
  if (totalCount > displayedCount) {
    parts.push(`精选 ${displayedCount} / ${totalCount} 枚贴纸`)
  } else {
    parts.push(`${displayedCount} 枚贴纸`)
  }
  return parts.join(' · ')
}

function stickerImportance(s: CollectionStickerSource): number {
  const commentBonus = s.comment ? 2.4 : 0
  const labelBonus = s.label ? 0.6 : 0
  const areaBonus = Math.min(1, (s.w * s.h) / 36000)
  return commentBonus + labelBonus + areaBonus
}

// ---------- 4 种视觉排版实现 ----------

function layoutCollage(
  stickers: CollectionStickerSource[],
  rng: () => number,
): { placements: CollectionPlacement[]; accents: CollectionAccent[]; contentBottom: number } {
  const n = stickers.length
  const accents: CollectionAccent[] = createHeaderAccents(rng)

  if (n === 0) {
    accents.push(
      { kind: 'sparkle', x: 180, y: 420, w: 28, h: 28, rot: 12, color: SPARKLE_PALETTE[0] },
      { kind: 'dot', x: 890, y: 690, w: 22, h: 22, rot: 0, color: DOT_PALETTE[1] },
    )
    return { placements: [], accents, contentBottom: 860 }
  }

  // 1. 按种子随机打乱，并挑选 1–3 枚主角贴纸做轻微尺寸强化
  const ordered = n > 1 ? shuffleWithRng(stickers, rng) : [...stickers]
  const heroCount = n === 1 ? 1 : n <= 4 ? 1 : n <= 11 ? 2 : 3
  const heroSet = new Set<string>()
  const scored = ordered
    .map((s) => ({ id: s.id, score: stickerImportance(s) + rng() * 2.4 }))
    .sort((a, b) => b.score - a.score)
  for (let i = 0; i < Math.min(heroCount, scored.length); i++) {
    heroSet.add(scored[i].id)
  }

  // 2. 根据数量计算错落蜂窝网格尺寸
  let cols: number
  let baseBox: number
  let rowGap: number
  if (n === 1) {
    cols = 1
    baseBox = 440
    rowGap = 44
  } else if (n === 2) {
    cols = 2
    baseBox = 360
    rowGap = 46
  } else if (n === 3) {
    cols = 2
    baseBox = 320
    rowGap = 44
  } else if (n === 4) {
    cols = 2
    baseBox = 310
    rowGap = 46
  } else if (n <= 6) {
    cols = 3
    baseBox = 258
    rowGap = 44
  } else if (n <= 12) {
    cols = 3
    baseBox = 236
    rowGap = 48
  } else if (n <= 20) {
    cols = 4
    baseBox = 186
    rowGap = 44
  } else {
    cols = 4
    baseBox = 172
    rowGap = 42
  }

  const rows = Math.ceil(n / cols)
  const contentW = COLLECTION_CANVAS_W - PAD_X * 2
  const cellW = contentW / cols
  const cellH = Math.round(baseBox * 1.18 + rowGap + 18)
  const topPad = 24
  const bottomTagPad = 42
  let contentBottom = CONTENT_TOP + topPad + rows * cellH + bottomTagPad

  if (n === 1) contentBottom = Math.max(contentBottom, CONTENT_TOP + 580)
  if (n === 2) contentBottom = Math.max(contentBottom, CONTENT_TOP + 540)

  const placements: CollectionPlacement[] = []
  for (let i = 0; i < n; i++) {
    const s = ordered[i]
    const featured = heroSet.has(s.id)
    const row = Math.floor(i / cols)
    const col = i % cols
    const itemsInRow = row === rows - 1 ? n - row * cols : cols
    const rowSpanW = itemsInRow * cellW
    const rowStartX = (COLLECTION_CANVAS_W - rowSpanW) / 2

    const honeycombShift =
      cols >= 3 && itemsInRow === cols ? (row % 2 === 0 ? -10 : 10) * (0.5 + rng() * 0.5) : 0
    const jitterX = (rng() - 0.5) * Math.min(28, cellW * 0.11)
    const jitterY =
      n === 2
        ? (i === 0 ? -36 : 36) + (rng() - 0.5) * 20
        : (rng() - 0.5) * Math.min(28, cellH * 0.11)

    const featBoost = cols >= 4 ? 1.07 : 1.12
    const boost = featured && n > 1 ? featBoost : 0.92 + rng() * 0.08
    const maxW = Math.min(baseBox * boost, cellW * (n <= 2 ? 0.86 : cols >= 4 ? 0.82 : 0.88))
    const maxH = baseBox * boost
    const { w, h } = fitAspect(s.w, s.h, maxW, maxH)

    const sign = (i % 2 === 0 ? -1 : 1) * (rng() < 0.25 ? -1 : 1)
    const mag = n === 1 ? 2 + rng() * 4 : 2.5 + rng() * (cols >= 4 ? 6.5 : 8)
    const rot = round1(sign * mag)

    const x =
      n === 1
        ? COLLECTION_CANVAS_W / 2 + (rng() - 0.5) * 32
        : rowStartX + (col + 0.5) * cellW + honeycombShift + jitterX
    const y =
      n === 1
        ? CONTENT_TOP + (contentBottom - CONTENT_TOP) * 0.48 + (rng() - 0.5) * 24
        : CONTENT_TOP + topPad + (row + 0.5) * cellH + jitterY

    placements.push({
      sourceId: s.id,
      imgId: s.imgId,
      date: s.date,
      ...(s.label ? { label: s.label } : {}),
      ...(s.comment ? { comment: s.comment } : {}),
      ...(s.flipX ? { flipX: true } : {}),
      ...(s.mood ? { mood: s.mood } : {}),
      x: round1(x),
      y: round1(y),
      w,
      h,
      rot,
      zIndex: featured ? 20 + i : 1 + i,
      ...(featured ? { featured: true } : {}),
      tag: shortDateTag(s.date),
      ...(s.label ? { caption: truncateText(s.label, 10) } : {}),
    })
  }

  // 3. 迭代排斥解算与安全边界约束，避免重叠拥挤或出界裁切
  const minX = SAFE_MIN_X + 8
  const maxX = SAFE_MAX_X - 8
  const minY = CONTENT_TOP + 18
  const maxY = contentBottom - bottomTagPad
  const padGap = n <= 8 ? 20 : 12

  for (let iter = 0; iter < 36; iter++) {
    for (let i = 0; i < placements.length; i++) {
      for (let j = i + 1; j < placements.length; j++) {
        const a = placements[i]
        const b = placements[j]
        const ea = rotatedExtents(a.w, a.h, a.rot)
        const eb = rotatedExtents(b.w, b.h, b.rot)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const reqX = ea.halfW + eb.halfW + padGap
        const reqY = ea.halfH + eb.halfH + padGap + 26
        const overlapX = reqX - Math.abs(dx)
        const overlapY = reqY - Math.abs(dy)

        if (overlapX > 0 && overlapY > 0) {
          if (overlapX < overlapY) {
            const push = overlapX * 0.48 * (dx >= 0 ? 1 : -1)
            a.x -= push
            b.x += push
          } else {
            const push = overlapY * 0.48 * (dy >= 0 ? 1 : -1)
            a.y -= push
            b.y += push
          }
        }
      }
    }

    for (const p of placements) {
      clampPlacementToBox(p, minX, maxX, minY, maxY)
    }
  }

  let maxBottomEdge = CONTENT_TOP + 420
  for (const p of placements) {
    const { halfH } = rotatedExtents(p.w, p.h, p.rot)
    maxBottomEdge = Math.max(maxBottomEdge, p.y + halfH + bottomTagPad)
  }
  contentBottom = round1(Math.max(maxBottomEdge + 12, CONTENT_TOP + (n <= 2 ? 520 : 460)))

  const accentCount = Math.min(8, Math.max(4, Math.ceil(n / 3) + 2))
  for (let k = 0; k < accentCount; k++) {
    const onLeft = k % 2 === 0
    const ax = onLeft ? 64 + rng() * 48 : COLLECTION_CANVAS_W - 64 - rng() * 48
    const t = (k + 0.5) / accentCount
    const ay = CONTENT_TOP + 34 + t * Math.max(120, contentBottom - CONTENT_TOP - 68)
    const isSparkle = k % 3 !== 1
    accents.push({
      kind: isSparkle ? 'sparkle' : 'dot',
      x: round1(ax),
      y: round1(ay),
      w: isSparkle ? round1(20 + rng() * 12) : round1(12 + rng() * 10),
      h: isSparkle ? round1(20 + rng() * 12) : round1(12 + rng() * 10),
      rot: round1((rng() - 0.5) * 30),
      color: isSparkle
        ? SPARKLE_PALETTE[Math.floor(rng() * SPARKLE_PALETTE.length)]
        : DOT_PALETTE[Math.floor(rng() * DOT_PALETTE.length)],
    })
  }

  return { placements, accents, contentBottom }
}

function layoutSpecimen(
  stickers: CollectionStickerSource[],
  rng: () => number,
): { placements: CollectionPlacement[]; accents: CollectionAccent[]; contentBottom: number } {
  const n = stickers.length
  const accents: CollectionAccent[] = createHeaderAccents(rng)

  if (n === 0) {
    return { placements: [], accents, contentBottom: 860 }
  }

  const ordered = n > 1 ? shuffleWithRng(stickers, rng) : [...stickers]

  const cols = n === 1 ? 1 : n === 2 || n === 4 ? 2 : 3
  const rows = Math.ceil(n / cols)
  const contentW = COLLECTION_CANVAS_W - PAD_X * 2
  const gapX = cols === 2 ? 32 : 24
  const gapY = cols === 2 ? 32 : 26

  const cardW = cols === 1 ? 560 : (contentW - gapX * (cols - 1)) / cols
  const cardH = cols === 1 ? 560 : cols === 2 ? 436 : 348
  const topPad = 16

  const placements: CollectionPlacement[] = []
  const tapeStride = Math.max(2, Math.floor(n / 4))

  for (let i = 0; i < n; i++) {
    const s = ordered[i]
    const row = Math.floor(i / cols)
    const col = i % cols
    const itemsInRow = row === rows - 1 ? n - row * cols : cols
    const rowW = itemsInRow * cardW + Math.max(0, itemsInRow - 1) * gapX
    const rowStartX = (COLLECTION_CANVAS_W - rowW) / 2

    const fx = round1(rowStartX + col * (cardW + gapX))
    const fy = round1(CONTENT_TOP + topPad + row * (cardH + gapY))
    const frame = { x: fx, y: fy, w: round1(cardW), h: round1(cardH), r: 22 }

    const headerStrip = cols === 3 ? 44 : 50
    const footerStrip = cols === 3 ? 88 : 102
    const bayTop = fy + headerStrip
    const bayH = cardH - headerStrip - footerStrip
    const maxStickerW = cardW - (cols === 3 ? 52 : 72)
    const maxStickerH = bayH - 28
    const { w, h } = fitAspect(s.w, s.h, maxStickerW, maxStickerH)

    const rot = round1((rng() - 0.5) * 6.5)
    const cx = round1(fx + cardW / 2)
    const cy = round1(bayTop + bayH / 2)

    const placement: CollectionPlacement = {
      sourceId: s.id,
      imgId: s.imgId,
      date: s.date,
      ...(s.label ? { label: s.label } : {}),
      ...(s.comment ? { comment: s.comment } : {}),
      ...(s.flipX ? { flipX: true } : {}),
      ...(s.mood ? { mood: s.mood } : {}),
      x: cx,
      y: cy,
      w,
      h,
      rot,
      zIndex: 10 + i,
      frame,
      tag: `No.${pad2(i + 1)}`,
      caption: truncateText(s.label || cnDate(s.date), cols === 3 ? 9 : 14),
      ...(s.comment ? { quote: truncateText(s.comment, cols === 3 ? 13 : 20) } : {}),
    }

    clampPlacementToBox(placement, fx + 14, fx + cardW - 14, bayTop + 4, fy + cardH - footerStrip - 4)
    placements.push(placement)

    if (i % tapeStride === Math.floor(rng() * tapeStride)) {
      accents.push({
        kind: 'tape',
        x: round1(fx + cardW / 2 + (rng() - 0.5) * 18),
        y: round1(fy + 2),
        w: cols === 3 ? 74 : 92,
        h: 20,
        rot: round1((rng() - 0.5) * 12),
        color: TAPE_PALETTE[Math.floor(rng() * TAPE_PALETTE.length)],
      })
    }
  }

  const contentBottom = round1(CONTENT_TOP + topPad + rows * cardH + Math.max(0, rows - 1) * gapY + 24)
  return { placements, accents, contentBottom }
}

function layoutRibbon(
  stickers: CollectionStickerSource[],
  rng: () => number,
): {
  placements: CollectionPlacement[]
  accents: CollectionAccent[]
  ribbonPath: { x: number; y: number }[]
  contentBottom: number
} {
  const n = stickers.length
  const accents: CollectionAccent[] = createHeaderAccents(rng)

  if (n === 0) {
    return { placements: [], accents, ribbonPath: [], contentBottom: 860 }
  }

  // 时光轨迹始终严格按时间正序展开（种子微调曲线摇曳方向、倾角与装饰点缀）
  const ordered = [...stickers].sort((a, b) => a.date.localeCompare(b.date))
  const centerX = COLLECTION_CANVAS_W / 2
  const phaseSign = rng() < 0.5 ? 1 : -1
  const swayAmp = 24 + rng() * 18

  const rowH = n === 1 ? 340 : n <= 6 ? 256 : n <= 12 ? 232 : n <= 20 ? 214 : 198
  const topPad = 36

  const ribbonPath: { x: number; y: number }[] = [{ x: centerX, y: round1(CONTENT_TOP + 12) }]
  const placements: CollectionPlacement[] = []

  for (let i = 0; i < n; i++) {
    const s = ordered[i]
    const cy = round1(CONTENT_TOP + topPad + (i + 0.5) * rowH)
    const stickerOnLeft = i % 2 === 0 ? phaseSign > 0 : phaseSign < 0
    const nodeX = round1(centerX + (stickerOnLeft ? -1 : 1) * swayAmp)

    ribbonPath.push({ x: nodeX, y: cy })

    const maxStickerW = 290
    const maxStickerH = Math.min(220, rowH - 28)
    const { w, h } = fitAspect(s.w, s.h, maxStickerW, maxStickerH)
    const rot = round1((stickerOnLeft ? -1 : 1) * (2.5 + rng() * 5.5))

    const stickerX = stickerOnLeft
      ? round1(258 + (rng() - 0.5) * 22)
      : round1(COLLECTION_CANVAS_W - 258 + (rng() - 0.5) * 22)

    const cardW = 392
    const cardH = s.comment ? Math.min(176, rowH - 30) : Math.min(122, rowH - 44)
    const cardX = stickerOnLeft ? round1(COLLECTION_CANVAS_W - PAD_X - cardW - 14) : round1(PAD_X + 14)
    const cardY = round1(cy - cardH / 2)

    const placement: CollectionPlacement = {
      sourceId: s.id,
      imgId: s.imgId,
      date: s.date,
      ...(s.label ? { label: s.label } : {}),
      ...(s.comment ? { comment: s.comment } : {}),
      ...(s.flipX ? { flipX: true } : {}),
      ...(s.mood ? { mood: s.mood } : {}),
      x: stickerX,
      y: cy,
      w,
      h,
      rot,
      zIndex: 10 + i,
      frame: { x: cardX, y: cardY, w: cardW, h: round1(cardH), r: 22 },
      tag: `${cnDate(s.date)} · ${weekday(s.date)}`,
      caption: truncateText(s.label || '日常拾光', 14),
      ...(s.comment ? { quote: truncateText(s.comment, 34) } : {}),
    }

    const laneMinX = stickerOnLeft ? SAFE_MIN_X + 12 : nodeX + 54
    const laneMaxX = stickerOnLeft ? nodeX - 54 : SAFE_MAX_X - 12
    clampPlacementToBox(
      placement,
      laneMinX,
      laneMaxX,
      CONTENT_TOP + 12,
      CONTENT_TOP + topPad + n * rowH + 24,
    )
    placements.push(placement)

    if (i % 2 === 0) {
      accents.push({
        kind: i % 4 === 0 ? 'sparkle' : 'dot',
        x: round1(centerX + (stickerOnLeft ? 34 : -34)),
        y: round1(cy - rowH * 0.32),
        w: i % 4 === 0 ? 22 : 13,
        h: i % 4 === 0 ? 22 : 13,
        rot: round1((rng() - 0.5) * 24),
        color:
          i % 4 === 0
            ? SPARKLE_PALETTE[Math.floor(rng() * SPARKLE_PALETTE.length)]
            : DOT_PALETTE[Math.floor(rng() * DOT_PALETTE.length)],
      })
    }
  }

  const contentBottom = round1(CONTENT_TOP + topPad + n * rowH + 34)
  ribbonPath.push({ x: centerX, y: round1(contentBottom - 14) })

  return { placements, accents, ribbonPath, contentBottom }
}

function layoutPoster(
  stickers: CollectionStickerSource[],
  rng: () => number,
): { placements: CollectionPlacement[]; accents: CollectionAccent[]; contentBottom: number } {
  const n = stickers.length
  const accents: CollectionAccent[] = createHeaderAccents(rng)

  if (n === 0) {
    return { placements: [], accents, contentBottom: 860 }
  }

  const ranked = stickers
    .map((s, idx) => ({ s, score: stickerImportance(s) + rng() * 2.8, idx }))
    .sort((a, b) => b.score - a.score)

  const heroCount = n === 1 ? 1 : n === 2 ? 2 : n <= 5 ? 1 : 3
  const heroes = ranked.slice(0, heroCount).map((r) => r.s)
  const rest = shuffleWithRng(
    ranked.slice(heroCount).map((r) => r.s),
    rng,
  )

  const contentW = COLLECTION_CANVAS_W - PAD_X * 2
  const stageX = PAD_X
  const stageY = CONTENT_TOP + 10
  const stageH = heroCount === 1 && n === 1 ? 540 : heroCount === 2 ? 496 : heroCount === 3 ? 504 : 472
  const stageFrame = { x: stageX, y: stageY, w: contentW, h: stageH, r: 30 }

  const placements: CollectionPlacement[] = []
  const mirror = rng() < 0.5

  if (heroCount === 1) {
    const h0 = heroes[0]
    const { w, h } = fitAspect(h0.w, h0.h, 460, stageH - 150)
    const rot = round1((rng() - 0.5) * 7)
    const p: CollectionPlacement = {
      sourceId: h0.id,
      imgId: h0.imgId,
      date: h0.date,
      ...(h0.label ? { label: h0.label } : {}),
      ...(h0.comment ? { comment: h0.comment } : {}),
      ...(h0.flipX ? { flipX: true } : {}),
      ...(h0.mood ? { mood: h0.mood } : {}),
      x: round1(COLLECTION_CANVAS_W / 2),
      y: round1(stageY + (stageH - 86) * 0.5),
      w,
      h,
      rot,
      zIndex: 30,
      featured: true,
      frame: stageFrame,
      tag: `COVER · ${shortDateTag(h0.date)}`,
      caption: truncateText(h0.label || cnDate(h0.date), 18),
      ...(h0.comment ? { quote: truncateText(h0.comment, 34) } : {}),
    }
    clampPlacementToBox(p, stageX + 28, stageX + contentW - 28, stageY + 24, stageY + stageH - 96)
    placements.push(p)
  } else if (heroCount === 2) {
    const [h0, h1] = heroes
    const duoCoords = [
      { cx: stageX + contentW * 0.3, cy: stageY + (stageH - 84) * 0.48, rot: round1(-5.5 + (rng() - 0.5) * 4) },
      { cx: stageX + contentW * 0.7, cy: stageY + (stageH - 84) * 0.52, rot: round1(5.5 + (rng() - 0.5) * 4) },
    ]
    ;[h0, h1].forEach((hs, idx) => {
      const slot = duoCoords[idx]
      const { w, h } = fitAspect(hs.w, hs.h, 350, stageH - 160)
      const p: CollectionPlacement = {
        sourceId: hs.id,
        imgId: hs.imgId,
        date: hs.date,
        ...(hs.label ? { label: hs.label } : {}),
        ...(hs.comment ? { comment: hs.comment } : {}),
        ...(hs.flipX ? { flipX: true } : {}),
        ...(hs.mood ? { mood: hs.mood } : {}),
        x: round1(slot.cx),
        y: round1(slot.cy),
        w,
        h,
        rot: slot.rot,
        zIndex: 30 - idx,
        featured: true,
        ...(idx === 0
          ? {
              frame: stageFrame,
              tag: `COVER · ${shortDateTag(hs.date)}`,
              caption: truncateText(hs.label || cnDate(hs.date), 18),
              ...(hs.comment ? { quote: truncateText(hs.comment, 34) } : {}),
            }
          : {
              tag: shortDateTag(hs.date),
            }),
      }
      const loX = idx === 0 ? stageX + 24 : COLLECTION_CANVAS_W / 2 + 12
      const hiX = idx === 0 ? COLLECTION_CANVAS_W / 2 - 12 : stageX + contentW - 24
      clampPlacementToBox(p, loX, hiX, stageY + 24, stageY + stageH - 96)
      placements.push(p)
    })
  } else {
    const [mainHero, sub1, sub2] = heroes
    const stageInnerH = stageH - 86
    const mainX = mirror ? stageX + contentW * 0.67 : stageX + contentW * 0.33
    const subX = mirror ? stageX + contentW * 0.23 : stageX + contentW * 0.77

    const mSize = fitAspect(mainHero.w, mainHero.h, 420, stageInnerH - 54)
    const pMain: CollectionPlacement = {
      sourceId: mainHero.id,
      imgId: mainHero.imgId,
      date: mainHero.date,
      ...(mainHero.label ? { label: mainHero.label } : {}),
      ...(mainHero.comment ? { comment: mainHero.comment } : {}),
      ...(mainHero.flipX ? { flipX: true } : {}),
      ...(mainHero.mood ? { mood: mainHero.mood } : {}),
      x: round1(mainX),
      y: round1(stageY + stageInnerH * 0.5),
      w: mSize.w,
      h: mSize.h,
      rot: round1((mirror ? 1 : -1) * (2 + rng() * 3.5)),
      zIndex: 32,
      featured: true,
      frame: stageFrame,
      tag: `COVER · ${shortDateTag(mainHero.date)}`,
      caption: truncateText(mainHero.label || cnDate(mainHero.date), 18),
      ...(mainHero.comment ? { quote: truncateText(mainHero.comment, 34) } : {}),
    }
    clampPlacementToBox(
      pMain,
      mirror ? stageX + contentW * 0.44 : stageX + 26,
      mirror ? stageX + contentW - 26 : stageX + contentW * 0.56,
      stageY + 22,
      stageY + stageInnerH - 12,
    )
    placements.push(pMain)

    const subs = [
      { hs: sub1, cy: stageY + stageInnerH * 0.28, rot: round1((mirror ? -1 : 1) * (4 + rng() * 4)) },
      { hs: sub2, cy: stageY + stageInnerH * 0.75, rot: round1((mirror ? 1 : -1) * (4 + rng() * 4)) },
    ]
    subs.forEach(({ hs, cy, rot }, idx) => {
      const sz = fitAspect(hs.w, hs.h, 240, stageInnerH * 0.44)
      const pSub: CollectionPlacement = {
        sourceId: hs.id,
        imgId: hs.imgId,
        date: hs.date,
        ...(hs.label ? { label: hs.label } : {}),
        ...(hs.comment ? { comment: hs.comment } : {}),
        ...(hs.flipX ? { flipX: true } : {}),
        ...(hs.mood ? { mood: hs.mood } : {}),
        x: round1(subX + (idx === 1 ? (mirror ? 14 : -14) : 0)),
        y: round1(cy),
        w: sz.w,
        h: sz.h,
        rot,
        zIndex: 30 - idx,
        featured: true,
        tag: shortDateTag(hs.date),
      }
      const loX = mirror ? stageX + 24 : stageX + contentW * 0.59
      const hiX = mirror ? stageX + contentW * 0.41 : stageX + contentW - 24
      const loY = idx === 0 ? stageY + 18 : stageY + stageInnerH * 0.52
      const hiY = idx === 0 ? stageY + stageInnerH * 0.5 : stageY + stageInnerH - 10
      clampPlacementToBox(pSub, loX, hiX, loY, hiY)
      placements.push(pSub)
    })
  }

  accents.push(
    {
      kind: 'sparkle',
      x: round1(stageX + 36),
      y: round1(stageY + 34),
      w: 24,
      h: 24,
      rot: 10,
      color: SPARKLE_PALETTE[0],
    },
    {
      kind: 'sparkle',
      x: round1(stageX + contentW - 36),
      y: round1(stageY + 36),
      w: 20,
      h: 20,
      rot: -12,
      color: SPARKLE_PALETTE[1],
    },
  )

  let contentBottom = stageY + stageH + 28

  if (rest.length > 0) {
    const sepY = round1(stageY + stageH + 34)
    accents.push(
      { kind: 'dot', x: COLLECTION_CANVAS_W / 2 - 28, y: sepY, w: 10, h: 10, rot: 0, color: DOT_PALETTE[0] },
      { kind: 'sparkle', x: COLLECTION_CANVAS_W / 2, y: sepY, w: 20, h: 20, rot: 0, color: SPARKLE_PALETTE[0] },
      { kind: 'dot', x: COLLECTION_CANVAS_W / 2 + 28, y: sepY, w: 10, h: 10, rot: 0, color: DOT_PALETTE[1] },
    )

    const cols = rest.length <= 2 ? rest.length : rest.length === 4 ? 4 : rest.length <= 6 ? 3 : 4
    const rows = Math.ceil(rest.length / cols)
    const gapX = cols === 4 ? 22 : 28
    const gapY = 28
    const cellW = cols <= 2 ? Math.min(340, (contentW - gapX * (cols - 1)) / cols) : (contentW - gapX * (cols - 1)) / cols
    const cellH = cols <= 3 ? 236 : 210
    const gridTop = sepY + 34

    for (let i = 0; i < rest.length; i++) {
      const s = rest[i]
      const row = Math.floor(i / cols)
      const col = i % cols
      const itemsInRow = row === rows - 1 ? rest.length - row * cols : cols
      const rowW = itemsInRow * cellW + Math.max(0, itemsInRow - 1) * gapX
      const rowStartX = (COLLECTION_CANVAS_W - rowW) / 2

      const cx = round1(rowStartX + col * (cellW + gapX) + cellW / 2)
      const cy = round1(gridTop + row * (cellH + gapY) + (cellH - 34) / 2)
      const maxW = cellW - 26
      const maxH = cellH - 52
      const { w, h } = fitAspect(s.w, s.h, maxW, maxH)
      const rot = round1((rng() - 0.5) * 10)

      const p: CollectionPlacement = {
        sourceId: s.id,
        imgId: s.imgId,
        date: s.date,
        ...(s.label ? { label: s.label } : {}),
        ...(s.comment ? { comment: s.comment } : {}),
        ...(s.flipX ? { flipX: true } : {}),
        ...(s.mood ? { mood: s.mood } : {}),
        x: cx,
        y: cy,
        w,
        h,
        rot,
        zIndex: 5 + i,
        tag: shortDateTag(s.date),
        ...(s.label ? { caption: truncateText(s.label, 9) } : {}),
      }
      const cellLeft = rowStartX + col * (cellW + gapX)
      const cellTop = gridTop + row * (cellH + gapY)
      clampPlacementToBox(
        p,
        Math.max(SAFE_MIN_X, cellLeft + 4),
        Math.min(SAFE_MAX_X, cellLeft + cellW - 4),
        cellTop + 4,
        cellTop + cellH - 30,
      )
      placements.push(p)
    }

    contentBottom = round1(gridTop + rows * cellH + Math.max(0, rows - 1) * gapY + 20)
  }

  return { placements, accents, contentBottom }
}

const LAYOUT_BADGES: Record<CollectionLayout, string> = {
  collage: 'STICKER COLLAGE · 贴纸拼贴',
  specimen: 'SPECIMEN ARCHIVE · 标本图鉴',
  ribbon: 'MEMORY RIBBON · 时光轨迹',
  poster: 'EDITORIAL COVER · 封面画报',
}

/** 计算确定性合集视觉排版规格（自动按版式上限执行多维精选，DOM 与 Canvas 共用） */
export function computeCollectionLayout(input: {
  stickers: CollectionStickerSource[]
  summary: CollectionSummary
  layout: CollectionLayout
  title: string
  seed: number
  curateSeed?: number
}): CollectionLayoutSpec {
  const { stickers, summary, layout, title } = input
  const seed = Number.isFinite(input.seed) ? Math.floor(input.seed) : 1
  const curateSeed =
    typeof input.curateSeed === 'number' && Number.isFinite(input.curateSeed) ? Math.floor(input.curateSeed) : 0

  const limit = COLLECTION_LAYOUT_LIMITS[layout]
  const totalCandidateCount = Math.max(stickers.length, summary.totalStickerCount ?? stickers.length)
  const activeStickers = curateStickersForLayout(stickers, layout, { curateSeed, limit })

  const activeCommentCount = activeStickers.filter((s) => Boolean(s.comment && s.comment.trim())).length
  const effectiveSummary: CollectionSummary = {
    ...summary,
    stickerCount: activeStickers.length,
    totalStickerCount: totalCandidateCount,
    commentCount: activeCommentCount,
    summaryLine: buildSummaryLine({
      recordedDays: summary.recordedDays,
      stickerCount: activeStickers.length,
      totalStickerCount: totalCandidateCount,
      commentCount: activeCommentCount,
      dominantMood: summary.dominantMood,
      dominantWeather: summary.dominantWeather,
      topLabels: summary.topLabels,
    }),
  }

  const rng = mulberry32(seed ^ hashString(layout))

  let placements: CollectionPlacement[]
  let accents: CollectionAccent[]
  let contentBottom: number
  let ribbonPath: { x: number; y: number }[] | undefined

  switch (layout) {
    case 'collage': {
      const res = layoutCollage(activeStickers, rng)
      placements = res.placements
      accents = res.accents
      contentBottom = res.contentBottom
      break
    }
    case 'specimen': {
      const res = layoutSpecimen(activeStickers, rng)
      placements = res.placements
      accents = res.accents
      contentBottom = res.contentBottom
      break
    }
    case 'ribbon': {
      const res = layoutRibbon(activeStickers, rng)
      placements = res.placements
      accents = res.accents
      ribbonPath = res.ribbonPath
      contentBottom = res.contentBottom
      break
    }
    case 'poster': {
      const res = layoutPoster(activeStickers, rng)
      placements = res.placements
      accents = res.accents
      contentBottom = res.contentBottom
      break
    }
  }

  const footerY = round1(contentBottom + FOOTER_GAP)
  const height = round1(footerY + FOOTER_TAIL)

  return {
    layout,
    seed,
    width: COLLECTION_CANVAS_W,
    height,
    headerY: HEADER_Y,
    contentTop: CONTENT_TOP,
    contentBottom,
    footerY,
    title: title.trim() || '拾光贴纸合集',
    subtitle: makeSubtitle(effectiveSummary, activeStickers.length, totalCandidateCount),
    badge: LAYOUT_BADGES[layout],
    summary: effectiveSummary,
    totalCandidateCount,
    limit,
    placements,
    accents,
    ...(ribbonPath ? { ribbonPath } : {}),
  }
}

export interface BuildCollectionRecordInput {
  id?: string
  title?: string
  startDate: string
  endDate: string
  rangePreset: CollectionRangePreset
  layout: CollectionLayout
  paper: PaperKind
  seed?: number
  curateSeed?: number
  includeDeco?: boolean
  pages: Page[]
  library: StickerMeta[]
  createdAt?: number
  maxStickers?: number
}

/** 构造一条可本地持久化的独立时光合集记录（保存完整候选池，切换版式或换一批时无损重精选） */
export function buildCollectionRecord(input: BuildCollectionRecordInput): CollectionRecord {
  const includeDeco = Boolean(input.includeDeco)
  const curateSeed =
    typeof input.curateSeed === 'number' && Number.isFinite(input.curateSeed) ? Math.floor(input.curateSeed) : 0

  const { candidates, summary } = collectStickersInRange(
    input.pages,
    input.library,
    input.startDate,
    input.endDate,
    {
      includeDeco,
      layout: input.layout,
      curateSeed,
      maxStickers: input.maxStickers,
    },
  )

  const now = Date.now()
  const seed =
    typeof input.seed === 'number' && Number.isFinite(input.seed)
      ? Math.floor(input.seed)
      : Math.floor(Math.random() * 1_000_000) + 1
  const title =
    input.title?.trim() || defaultCollectionTitle(input.rangePreset, summary.startDate, summary.endDate)

  return {
    id: input.id?.trim() || uid(),
    title,
    startDate: summary.startDate,
    endDate: summary.endDate,
    rangePreset: input.rangePreset,
    layout: input.layout,
    paper: input.paper,
    seed,
    curateSeed,
    includeDeco,
    stickers: candidates,
    summary,
    createdAt: input.createdAt ?? now,
    updatedAt: now,
  }
}

/** 根据已保存的 CollectionRecord 直接还原视觉排版规格（兼容无 curateSeed 的旧记录） */
export function computeSpecForRecord(record: CollectionRecord): CollectionLayoutSpec {
  return computeCollectionLayout({
    stickers: record.stickers,
    summary: record.summary,
    layout: record.layout,
    title: record.title,
    seed: record.seed,
    curateSeed: record.curateSeed ?? 0,
  })
}
