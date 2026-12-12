// Android 桌面小组件 V2 贴纸主角化状态构建、多贴纸拼贴、个人贴纸库兜底与增量同步调度器
// - 纯函数部分可在 Node/Vitest 环境零 DOM 依赖单测
// - Web / PWA 环境零编码、零定时器、零异常静默跳过
import { isBuiltinId } from './builtins'
import { dateKey, parseKey } from './dates'
import {
  getCachedWidgetAssetKeys,
  isAndroidNative,
  isValidDateKey,
  syncWidgetState,
  type WidgetAssetUpload,
  type WidgetCardSource,
  type WidgetDayDot,
  type WidgetMemoryCard,
  type WidgetPaperKind,
  type WidgetSyncResult,
  type WidgetSyncState,
} from './native-extras'
import { getImage, getThumb } from './store'
import type { Page, StickerItem, StickerMeta } from './types'

export const MAX_WIDGET_MEMORIES = 8
export const MAX_WIDGET_DECK = 8
export const MAX_COLLAGE_STICKERS = 3
export const MAX_UNIQUE_ASSETS = 14
export const MAX_SNIPPET_CHARS = 72
export const MAX_STICKER_LABEL_CHARS = 16
export const MAX_STICKER_ASSET_SIDE = 256
export const MAX_STICKER_ASSET_BYTES = 64 * 1024
export const MAX_PAGE_ASSET_W = 216
export const MAX_PAGE_ASSET_H = 360
export const MAX_PAGE_ASSET_BYTES = 48 * 1024
export const WIDGET_SYNC_DEBOUNCE_MS = 300

const VALID_PAPERS = new Set<WidgetPaperKind>(['grid', 'dot', 'line', 'plain', 'kraft', 'pink'])
const SAFE_KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/
const LIBRARY_ENRICH_THRESHOLD = 3

export interface WidgetSyncInput {
  pages: Page[]
  library: StickerMeta[]
  /** 必须绑定持久化隐私锁配置 isLockEnabled()，而非瞬时锁屏状态 */
  privacyLocked: boolean
  /** 默认取当天本地日期 YYYY-MM-DD */
  today?: string
}

export type WidgetVisualCandidate =
  | {
      priority: 1 | 3
      visualKind: 'sticker'
      visualKey: string
      imgId: string
      stickerLabel?: string
    }
  | {
      priority: 2
      visualKind: 'page'
      visualKey: string
      date: string
      updatedAt: number
    }

export interface PlannedDeckSlot {
  card: WidgetMemoryCard
  page: Page | null
  /** 期望作为主角（collageKeys[0]）的实拍贴纸 imgId 列表（首项为本卡主角，其余为同卡备选） */
  preferredStickerImgIds: string[]
  /** 期望拼贴的伴随实拍贴纸 imgId 列表（不含主角，最多 2 张） */
  companionStickerImgIds: string[]
  /** 若实拍贴纸不可用，是否允许回退到页面缩略图 / 装饰贴纸 / 纯文字 */
  allowFallbackVisuals: boolean
  /** true 表示若连任何实拍贴纸都无法加载，应丢弃该纯贴纸库卡片 */
  dropIfNoVisual?: boolean
}

export interface WidgetEncodedAsset {
  format: WidgetAssetUpload['format']
  base64: string
}

export interface WidgetSyncDeps {
  isAndroidNative: () => boolean
  getImage: (id: string) => Promise<Blob | null>
  getThumb: (date: string) => Promise<Blob | null>
  encodeAsset: (blob: Blob, kind: 'sticker' | 'page') => Promise<WidgetEncodedAsset | null>
  getCachedAssetKeys: () => Promise<string[] | null>
  syncState: (state: WidgetSyncState) => Promise<WidgetSyncResult | null>
  debounceMs?: number
  scheduleIdle?: (fn: () => void) => () => void
}

/** 32-bit FNV-1a 哈希（与 Home.tsx 记忆卡池完全同源） */
export function daySeedHash(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 双 32-bit FNV-1a 拼接为 16 位小写十六进制稳定短哈希，仅含 [0-9a-f] */
function stableHash16(input: string): string {
  const h1 = daySeedHash(input)
  const h2 = daySeedHash(`pickday:v2:${input}`)
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

export function safeStickerVisualKey(imgId: string): string {
  return `stk_${stableHash16(imgId)}`
}

export function safePageVisualKey(date: string, updatedAt: number): string {
  const cleanDate = date.replace(/[^0-9-]/g, '').slice(0, 10)
  const ts = Math.max(0, Math.floor(Number.isFinite(updatedAt) ? updatedAt : 0))
  const key = `pg_${cleanDate}_${ts}`
  return SAFE_KEY_RE.test(key) ? key : `pg_${stableHash16(`${date}:${ts}`)}`
}

/** 单行清洗（折叠换行与多空白并 trim），按 Unicode 字符数截断并追加省略号 */
export function normalizeSingleLine(raw: string | undefined, maxChars: number): string {
  if (!raw) return ''
  const collapsed = raw.replace(/[\r\n\s]+/g, ' ').trim()
  if (!collapsed) return ''
  const chars = Array.from(collapsed)
  if (chars.length <= maxChars) return collapsed
  return chars.slice(0, Math.max(1, maxChars - 1)).join('').trimEnd() + '…'
}

export function normalizeSnippet(raw: string | undefined): string {
  return normalizeSingleLine(raw, MAX_SNIPPET_CHARS)
}

export function normalizeStickerLabel(raw: string | undefined): string | undefined {
  const clean = normalizeSingleLine(raw, MAX_STICKER_LABEL_CHARS)
  return clean || undefined
}

function buildLibraryMap(library: StickerMeta[]): Map<string, StickerMeta> {
  const map = new Map<string, StickerMeta>()
  for (const meta of library) {
    if (meta && typeof meta.imgId === 'string' && meta.imgId) {
      map.set(meta.imgId, meta)
    }
  }
  return map
}

export function isUserLibraryMeta(meta: StickerMeta | undefined): meta is StickerMeta {
  return Boolean(meta && meta.imgId && !meta.builtin && !meta.decorative && !isBuiltinId(meta.imgId))
}

export function isDecorativeSticker(item: StickerItem, libMap: Map<string, StickerMeta>): boolean {
  if (item.decorative || isBuiltinId(item.imgId)) return true
  const meta = libMap.get(item.imgId)
  return Boolean(meta?.decorative || meta?.builtin)
}

function stickerRenderArea(item: StickerItem): number {
  const w = Math.max(1, Number.isFinite(item.w) ? item.w : 1)
  const h = Math.max(1, Number.isFinite(item.h) ? item.h : 1)
  const s = Math.max(0.1, Number.isFinite(item.scale) ? item.scale : 1)
  return w * h * s * s
}

/**
 * 提取单页所有非内置、非装饰的用户实拍贴纸，按「有评语优先 → 渲染面积降序」排序并按 imgId 去重。
 */
export function getPageUserStickers(page: Page, libMap: Map<string, StickerMeta>): StickerItem[] {
  const raw: StickerItem[] = []
  for (const it of page.items) {
    if (it.kind === 'sticker' && it.imgId && !isDecorativeSticker(it, libMap)) {
      raw.push(it)
    }
  }
  raw.sort((a, b) => {
    const aHas = normalizeSnippet(a.comment).length > 0 ? 1 : 0
    const bHas = normalizeSnippet(b.comment).length > 0 ? 1 : 0
    if (aHas !== bHas) return bHas - aHas
    return stickerRenderArea(b) - stickerRenderArea(a)
  })
  const deduped: StickerItem[] = []
  const seen = new Set<string>()
  for (const st of raw) {
    if (seen.has(st.imgId)) continue
    seen.add(st.imgId)
    deduped.push(st)
  }
  return deduped
}

/**
 * 提取一页手账的单行摘录：
 * 优先非装饰贴纸评语 → 任意贴纸评语 → 文字便签 tip.text；均无返回空字符串（由原生按语境渲染兜底文案）。
 */
export function extractPageSnippet(page: Page, libMap?: Map<string, StickerMeta>): string {
  const map = libMap ?? new Map<string, StickerMeta>()
  let fallbackStickerComment = ''
  for (const it of page.items) {
    if (it.kind !== 'sticker') continue
    const clean = normalizeSnippet(it.comment)
    if (!clean) continue
    if (!isDecorativeSticker(it, map)) return clean
    if (!fallbackStickerComment) fallbackStickerComment = clean
  }
  if (fallbackStickerComment) return fallbackStickerComment

  for (const it of page.items) {
    if (it.kind === 'tip') {
      const clean = normalizeSnippet(it.text)
      if (clean) return clean
    }
  }
  return ''
}

/**
 * 按冻结契约生成单页视觉候选链（按优先级降序）：
 * P1: 非装饰用户实拍贴纸（有评语优先，再按渲染面积降序）
 * P2: IndexedDB 中已缓存的页面缩略图（绝不触发耗时 renderPage）
 * P3: 装饰/内置贴纸（按渲染面积降序）
 */
export function getPageVisualCandidates(page: Page, libMap: Map<string, StickerMeta>): WidgetVisualCandidate[] {
  const mainStickers = getPageUserStickers(page, libMap)
  const decoStickers: StickerItem[] = []

  for (const it of page.items) {
    if (it.kind === 'sticker' && it.imgId && isDecorativeSticker(it, libMap)) {
      decoStickers.push(it)
    }
  }
  decoStickers.sort((a, b) => stickerRenderArea(b) - stickerRenderArea(a))

  const candidates: WidgetVisualCandidate[] = []
  const seenStickerIds = new Set<string>()

  for (const st of mainStickers) {
    seenStickerIds.add(st.imgId)
    candidates.push({
      priority: 1,
      visualKind: 'sticker',
      visualKey: safeStickerVisualKey(st.imgId),
      imgId: st.imgId,
      stickerLabel: normalizeStickerLabel(libMap.get(st.imgId)?.label),
    })
  }

  candidates.push({
    priority: 2,
    visualKind: 'page',
    visualKey: safePageVisualKey(page.date, page.updatedAt),
    date: page.date,
    updatedAt: page.updatedAt,
  })

  for (const st of decoStickers) {
    if (seenStickerIds.has(st.imgId)) continue
    seenStickerIds.add(st.imgId)
    candidates.push({
      priority: 3,
      visualKind: 'sticker',
      visualKey: safeStickerVisualKey(st.imgId),
      imgId: st.imgId,
      stickerLabel: normalizeStickerLabel(libMap.get(st.imgId)?.label),
    })
  }

  return candidates
}

/** 统计全部非内置、非装饰的用户实拍贴纸唯一数量（pages ∪ library） */
export function countUserStickers(nonEmptyPages: Page[], library: StickerMeta[], libMap: Map<string, StickerMeta>): number {
  const ids = new Set<string>()
  for (const meta of library) {
    if (isUserLibraryMeta(meta)) ids.add(meta.imgId)
  }
  for (const p of nonEmptyPages) {
    for (const it of p.items) {
      if (it.kind === 'sticker' && it.imgId && !isDecorativeSticker(it, libMap)) {
        ids.add(it.imgId)
      }
    }
  }
  return ids.size
}

/** 截至 today 的连续记录天数（今天未记时从昨天起算，仅统计非空手账页） */
export function computeWidgetStreak(nonEmptyPages: Page[], today: string): number {
  const dateSet = new Set(nonEmptyPages.map((p) => p.date))
  const cursor = parseKey(today)
  if (!dateSet.has(dateKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1)
  }
  let streak = 0
  while (dateSet.has(dateKey(cursor))) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  return streak
}

/** 生成按时间升序的近 7 日足迹（最后一项必为 today） */
export function buildRecent7Days(byDate: Map<string, Page>, today: string): WidgetDayDot[] {
  const dots: WidgetDayDot[] = []
  const base = parseKey(today)
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - offset)
    const key = dateKey(d)
    const page = byDate.get(key)
    if (page && page.items.length > 0) {
      dots.push({
        date: key,
        recorded: true,
        ...(page.mood && page.mood !== 'unknown' ? { mood: page.mood } : {}),
      })
    } else {
      dots.push({
        date: key,
        recorded: false,
      })
    }
  }
  return dots
}

function rotateDeterministic<T>(items: T[], seed: string): T[] {
  if (items.length <= 1) return [...items]
  const start = daySeedHash(seed) % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}

/**
 * V2 实拍贴纸优先历史页挑选（最多 maxCount=8 页）：
 * 1. 「那年今日」（含实拍贴纸优先于无实拍贴纸）
 * 2. 其余历史页严格分层：含实拍贴纸+评语 > 含实拍贴纸 > 纯文字/装饰页；层内按当天日期稳定轮转
 */
export function selectMemoryPages(
  nonEmptyPages: Page[],
  library: StickerMeta[],
  today: string,
  maxCount = MAX_WIDGET_MEMORIES,
): { page: Page; isAnniversary: boolean; yearsAgo: number; hasUserSticker: boolean }[] {
  const libMap = buildLibraryMap(library)
  const past = nonEmptyPages
    .filter((p) => p.date !== today && p.date < today)
    .sort((a, b) => (a.date < b.date ? 1 : -1))

  if (past.length === 0) return []

  const todayMD = today.slice(5)
  const todayYear = Number(today.slice(0, 4))

  const annivWithSticker: { page: Page; isAnniversary: boolean; yearsAgo: number; hasUserSticker: boolean }[] = []
  const annivNoSticker: { page: Page; isAnniversary: boolean; yearsAgo: number; hasUserSticker: boolean }[] = []
  const tierStickerRich: Page[] = []
  const tierStickerOnly: Page[] = []
  const tierTextOnly: Page[] = []

  for (const p of past) {
    const pYear = Number(p.date.slice(0, 4))
    const hasUserSticker = getPageUserStickers(p, libMap).length > 0
    if (p.date.slice(5) === todayMD && pYear < todayYear) {
      const entry = {
        page: p,
        isAnniversary: true,
        yearsAgo: Math.max(1, todayYear - pYear),
        hasUserSticker,
      }
      if (hasUserSticker) annivWithSticker.push(entry)
      else annivNoSticker.push(entry)
      continue
    }

    const hasSnippet = extractPageSnippet(p, libMap).length > 0
    if (hasUserSticker && hasSnippet) {
      tierStickerRich.push(p)
    } else if (hasUserSticker) {
      tierStickerOnly.push(p)
    } else {
      tierTextOnly.push(p)
    }
  }

  const orderedStickers = [
    ...annivWithSticker,
    ...rotateDeterministic(tierStickerRich, `${today}:stk-rich`).map((page) => ({
      page,
      isAnniversary: false,
      yearsAgo: 0,
      hasUserSticker: true,
    })),
    ...rotateDeterministic(tierStickerOnly, `${today}:stk-only`).map((page) => ({
      page,
      isAnniversary: false,
      yearsAgo: 0,
      hasUserSticker: true,
    })),
  ]

  const orderedNonStickers = [
    ...annivNoSticker,
    ...rotateDeterministic(tierTextOnly, `${today}:text`).map((page) => ({
      page,
      isAnniversary: false,
      yearsAgo: 0,
      hasUserSticker: false,
    })),
  ]

  return [...orderedStickers, ...orderedNonStickers].slice(0, maxCount)
}

function buildPageSlot(
  page: Page,
  libMap: Map<string, StickerMeta>,
  source: Exclude<WidgetCardSource, 'library'>,
  opts?: {
    heroSticker?: StickerItem
    collageStickers?: StickerItem[]
    isAnniversary?: boolean
    yearsAgo?: number
  },
): PlannedDeckSlot {
  const stickerCount = page.items.filter((it) => it.kind === 'sticker').length
  const pageUserStickers = opts?.collageStickers ?? getPageUserStickers(page, libMap)
  const hero = opts?.heroSticker ?? pageUserStickers[0]
  const hasUserSticker = Boolean(hero)

  const heroComment = hero ? normalizeSnippet(hero.comment) : ''
  const snippet = heroComment || extractPageSnippet(page, libMap)
  const label = hero ? normalizeStickerLabel(libMap.get(hero.imgId)?.label) : undefined

  const card: WidgetMemoryCard = {
    date: page.date,
    snippet,
    paper: VALID_PAPERS.has(page.paper) ? page.paper : 'grid',
    weather: page.weather || 'unknown',
    mood: page.mood || 'unknown',
    stickerCount,
    source,
    hasUserSticker,
  }
  if (label) card.stickerLabel = label
  if (opts?.isAnniversary && (opts.yearsAgo ?? 0) > 0) {
    card.isAnniversary = true
    card.yearsAgo = opts.yearsAgo
  }

  const orderedIds: string[] = []
  if (hero) orderedIds.push(hero.imgId)
  for (const st of pageUserStickers) {
    if (!orderedIds.includes(st.imgId)) orderedIds.push(st.imgId)
  }

  return {
    card,
    page,
    preferredStickerImgIds: orderedIds,
    companionStickerImgIds: orderedIds.slice(1, MAX_COLLAGE_STICKERS),
    allowFallbackVisuals: true,
  }
}

function buildLibrarySlots(
  nonEmptyPages: Page[],
  library: StickerMeta[],
  usedHeroImgIds: Set<string>,
  maxSlots: number,
): PlannedDeckSlot[] {
  if (maxSlots <= 0) return []

  // 统计每张用户贴纸在手账页中的出现频次与最近一次出现位置（识别「常客好物」）
  const usageCount = new Map<string, number>()
  const latestPageByImgId = new Map<string, { page: Page; item: StickerItem }>()
  for (const page of nonEmptyPages) {
    const seenOnPage = new Set<string>()
    for (const it of page.items) {
      if (it.kind !== 'sticker' || !it.imgId || isBuiltinId(it.imgId) || it.decorative) continue
      if (!seenOnPage.has(it.imgId)) {
        seenOnPage.add(it.imgId)
        usageCount.set(it.imgId, (usageCount.get(it.imgId) ?? 0) + 1)
      }
      if (!latestPageByImgId.has(it.imgId)) {
        latestPageByImgId.set(it.imgId, { page, item: it })
      }
    }
  }

  // 收集并去重用户自制贴纸库（排除内置与装饰贴纸）
  const uniqueLib: StickerMeta[] = []
  const seenLib = new Set<string>()
  for (const meta of library) {
    if (!isUserLibraryMeta(meta) || seenLib.has(meta.imgId)) continue
    seenLib.add(meta.imgId)
    uniqueLib.push(meta)
  }

  // 排序：常客频次高优先，其次最近创建优先
  uniqueLib.sort((a, b) => {
    const aFreq = usageCount.get(a.imgId) ?? 0
    const bFreq = usageCount.get(b.imgId) ?? 0
    if (aFreq !== bFreq) return bFreq - aFreq
    return (b.createdAt || 0) - (a.createdAt || 0)
  })

  const eligible = uniqueLib.filter((m) => !usedHeroImgIds.has(m.imgId))
  if (eligible.length === 0) return []

  // 用于拼贴伴随图的候选池：优先其余未展示库贴纸，不足时借用全库其余贴纸
  const collagePoolIds = eligible.length >= 2 ? eligible.map((m) => m.imgId) : uniqueLib.map((m) => m.imgId)

  const slots: PlannedDeckSlot[] = []
  for (let i = 0; i < eligible.length && slots.length < maxSlots; i++) {
    const meta = eligible[i]
    const linked = latestPageByImgId.get(meta.imgId)
    const snippet = normalizeSnippet(linked?.item.comment) || normalizeSnippet(meta.defaultComment)
    const label = normalizeStickerLabel(meta.label)

    const companions: string[] = []
    if (collagePoolIds.length > 1) {
      const startIdx = Math.max(0, collagePoolIds.indexOf(meta.imgId))
      for (let step = 1; step < collagePoolIds.length && companions.length < MAX_COLLAGE_STICKERS - 1; step++) {
        const candId = collagePoolIds[(startIdx + step) % collagePoolIds.length]
        if (candId !== meta.imgId && !companions.includes(candId)) {
          companions.push(candId)
        }
      }
    }

    const card: WidgetMemoryCard = {
      date: linked?.page.date ?? '',
      snippet,
      paper: linked?.page.paper && VALID_PAPERS.has(linked.page.paper) ? linked.page.paper : 'grid',
      weather: linked?.page.weather || 'unknown',
      mood: linked?.page.mood || 'unknown',
      stickerCount: 1 + companions.length,
      source: 'library',
      hasUserSticker: true,
    }
    if (label) card.stickerLabel = label

    slots.push({
      card,
      page: linked?.page ?? null,
      preferredStickerImgIds: [meta.imgId],
      companionStickerImgIds: companions,
      allowFallbackVisuals: false,
      dropIfNoVisual: true,
    })
  }

  return slots
}

/**
 * 构建 V2 贴纸主角化同步计划（纯函数，无磁盘图片读写，便于单测与隐私态脱敏）。
 * 规则严格遵循 V2 冻结契约 §3.3：
 * - Case A（今日含 ≥1 张用户实拍贴纸）：今日前 1–3 张轮换主角 + 拼贴，余位由往日贴纸页与贴纸库补足至 8 张
 * - Case B（今日未记或 0 实拍贴纸）：严格优先含实拍贴纸的往日页，不足 3 张时用个人贴纸库好物兜底与丰富；
 *   仅全库 0 实拍贴纸时才回退至无贴纸页面或初次遇见空态。
 */
export function buildWidgetSyncPlan(input: WidgetSyncInput): {
  state: WidgetSyncState
  deckSlots: PlannedDeckSlot[]
  todayFallbackSlot: PlannedDeckSlot | null
  libMap: Map<string, StickerMeta>
} {
  const today = input.today && isValidDateKey(input.today) ? input.today : dateKey()
  const libMap = buildLibraryMap(input.library)

  // 去重并过滤空页与非法日期
  const byDate = new Map<string, Page>()
  for (const p of input.pages) {
    if (!p || !isValidDateKey(p.date) || !Array.isArray(p.items) || p.items.length === 0) continue
    const prev = byDate.get(p.date)
    if (!prev || (p.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) {
      byDate.set(p.date, p)
    }
  }
  const nonEmptyPages = Array.from(byDate.values()).sort((a, b) => (a.date < b.date ? 1 : -1))
  const todayPage = byDate.get(today) ?? null
  const streak = computeWidgetStreak(nonEmptyPages, today)
  const totalPages = nonEmptyPages.length
  const userStickerCount = countUserStickers(nonEmptyPages, input.library, libMap)
  const todayRecorded = todayPage !== null

  if (input.privacyLocked) {
    return {
      state: {
        schemaVersion: 2,
        syncedDate: today,
        privacyLocked: true,
        streak,
        totalPages,
        todayRecorded,
        todaySnippet: '',
        todayCard: null,
        memories: [],
        deck: [],
        userStickerCount,
        recent7Days: [],
        assets: [],
        keepAssetKeys: [],
      },
      deckSlots: [],
      todayFallbackSlot: null,
      libMap,
    }
  }

  const recent7Days = buildRecent7Days(byDate, today)
  const todayUserStickers = todayPage ? getPageUserStickers(todayPage, libMap) : []
  const pastCandidates = selectMemoryPages(nonEmptyPages, input.library, today, Math.max(MAX_WIDGET_DECK, nonEmptyPages.length))
  const pastWithStickers = pastCandidates.filter((e) => e.hasUserSticker)
  const pastWithoutStickers = pastCandidates.filter((e) => !e.hasUserSticker)

  const deckSlots: PlannedDeckSlot[] = []
  const usedHeroImgIds = new Set<string>()
  let todayFallbackSlot: PlannedDeckSlot | null = null

  if (todayPage && todayUserStickers.length > 0) {
    // 情况 A：今日页有 ≥1 张用户实拍贴纸
    const todayTop = todayUserStickers.slice(0, MAX_COLLAGE_STICKERS)
    for (let i = 0; i < todayTop.length && deckSlots.length < MAX_WIDGET_DECK; i++) {
      const rotated = [...todayTop.slice(i), ...todayTop.slice(0, i)]
      const hero = rotated[0]
      usedHeroImgIds.add(hero.imgId)
      deckSlots.push(
        buildPageSlot(todayPage, libMap, 'today', {
          heroSticker: hero,
          collageStickers: rotated,
        }),
      )
    }

    // 余位先用往日实拍贴纸页补足
    for (const entry of pastWithStickers) {
      if (deckSlots.length >= MAX_WIDGET_DECK) break
      const slot = buildPageSlot(entry.page, libMap, 'memory', {
        isAnniversary: entry.isAnniversary,
        yearsAgo: entry.yearsAgo,
      })
      if (slot.preferredStickerImgIds[0]) usedHeroImgIds.add(slot.preferredStickerImgIds[0])
      deckSlots.push(slot)
    }

    // 再用个人贴纸库好物补足余位
    if (deckSlots.length < MAX_WIDGET_DECK) {
      const libSlots = buildLibrarySlots(nonEmptyPages, input.library, usedHeroImgIds, MAX_WIDGET_DECK - deckSlots.length)
      deckSlots.push(...libSlots)
    }
  } else {
    // 情况 B：今日未记录，或今日仅有文字/涂鸦/内置装饰（0 实拍贴纸）
    if (todayPage) {
      todayFallbackSlot = buildPageSlot(todayPage, libMap, 'today')
    }

    // 1. 优先含实拍贴纸的往日页
    for (const entry of pastWithStickers) {
      if (deckSlots.length >= MAX_WIDGET_DECK) break
      const slot = buildPageSlot(entry.page, libMap, 'memory', {
        isAnniversary: entry.isAnniversary,
        yearsAgo: entry.yearsAgo,
      })
      if (slot.preferredStickerImgIds[0]) usedHeroImgIds.add(slot.preferredStickerImgIds[0])
      deckSlots.push(slot)
    }

    // 2. 往日实拍贴纸页不足 3 张时，从个人贴纸库好物兜底与丰富
    if (pastWithStickers.length < LIBRARY_ENRICH_THRESHOLD && deckSlots.length < MAX_WIDGET_DECK) {
      const libSlots = buildLibrarySlots(nonEmptyPages, input.library, usedHeroImgIds, MAX_WIDGET_DECK - deckSlots.length)
      deckSlots.push(...libSlots)
    }

    // 3. 仅当全库确实 0 张用户实拍贴纸时，才回退至无贴纸页面（今日页 → 往日页）
    if (deckSlots.length === 0) {
      if (todayFallbackSlot) {
        deckSlots.push(todayFallbackSlot)
        todayFallbackSlot = null
      }
      for (const entry of pastWithoutStickers) {
        if (deckSlots.length >= MAX_WIDGET_DECK) break
        deckSlots.push(
          buildPageSlot(entry.page, libMap, 'memory', {
            isAnniversary: entry.isAnniversary,
            yearsAgo: entry.yearsAgo,
          }),
        )
      }
    }
  }

  const deck = deckSlots.map((s) => s.card)
  const todayCard =
    todayPage === null
      ? null
      : deck[0]?.source === 'today'
        ? deck[0]
        : todayFallbackSlot?.card ?? buildPageSlot(todayPage, libMap, 'today').card

  const todaySnippet = todayCard
    ? todayCard.snippet || (todayCard.stickerCount > 0 ? `今天贴了 ${todayCard.stickerCount} 张贴纸` : '')
    : ''
  const memories = deck.filter((c) => c.source !== 'today')

  return {
    state: {
      schemaVersion: 2,
      syncedDate: today,
      privacyLocked: false,
      streak,
      totalPages,
      todayRecorded,
      todaySnippet,
      todayCard,
      memories,
      deck,
      userStickerCount,
      recent7Days,
      assets: [],
      keepAssetKeys: [],
    },
    deckSlots,
    todayFallbackSlot,
    libMap,
  }
}

// ---------- 图片轻量转码（仅在 Android 原生需要增量上传时运行） ----------

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = ''
    const CHUNK = 0x8000
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length))
      binary += String.fromCharCode(...sub)
    }
    return btoa(binary)
  }
  const bufCtor = (globalThis as { Buffer?: { from(data: Uint8Array): { toString(enc: string): string } } }).Buffer
  if (bufCtor) {
    return bufCtor.from(bytes).toString('base64')
  }
  throw new Error('base64 encoding unavailable')
}

function formatFromMime(mime: string): WidgetAssetUpload['format'] | null {
  const norm = mime.split(';')[0].trim().toLowerCase()
  if (norm === 'image/webp') return 'webp'
  if (norm === 'image/png') return 'png'
  if (norm === 'image/jpeg' || norm === 'image/jpg') return 'jpeg'
  return null
}

function encodeCanvasBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), mime, quality)
    } catch {
      resolve(null)
    }
  })
}

async function decodeBlobDrawable(
  blob: Blob,
): Promise<{ source: CanvasImageSource; w: number; h: number; close?: () => void } | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob)
      if (bmp.width > 0 && bmp.height > 0) {
        return { source: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() }
      }
      bmp.close()
    } catch {
      // 回退到 HTMLImageElement
    }
  }
  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null
  }
  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image()
      el.decoding = 'async'
      el.onload = () => resolve(el)
      el.onerror = () => resolve(null)
      el.src = url
    })
    if (!img || !img.naturalWidth || !img.naturalHeight) return null
    return { source: img, w: img.naturalWidth, h: img.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * 将贴纸（透明 WebP/PNG，最长边 ≤ 256px，≤ 64 KB）或页面缩略图（JPEG，≤ 216×360px，≤ 48 KB）
 * 压缩为适合 Capacitor 跨桥传输的纯 Base64 载荷。
 */
export async function encodeWidgetAssetBlob(
  blob: Blob,
  kind: 'sticker' | 'page',
): Promise<WidgetEncodedAsset | null> {
  if (!blob || blob.size === 0) return null
  if (typeof document === 'undefined') return null

  const maxW = kind === 'sticker' ? MAX_STICKER_ASSET_SIDE : MAX_PAGE_ASSET_W
  const maxH = kind === 'sticker' ? MAX_STICKER_ASSET_SIDE : MAX_PAGE_ASSET_H
  const maxBytes = kind === 'sticker' ? MAX_STICKER_ASSET_BYTES : MAX_PAGE_ASSET_BYTES

  const decoded = await decodeBlobDrawable(blob)
  if (!decoded) return null

  try {
    // 若原始文件已足够小且像素尺寸不超限且格式合规，直接跳过重绘省 CPU
    const origFmt = formatFromMime(blob.type)
    const origFormatOk =
      kind === 'sticker' ? origFmt === 'webp' || origFmt === 'png' : origFmt === 'jpeg' || origFmt === 'webp'
    if (origFormatOk && decoded.w <= maxW && decoded.h <= maxH && blob.size <= maxBytes) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (bytes.byteLength > 0 && bytes.byteLength <= maxBytes) {
        return { format: origFmt!, base64: bytesToBase64(bytes) }
      }
    }

    const baseScale = Math.min(1, maxW / decoded.w, maxH / decoded.h)
    const attempts =
      kind === 'sticker'
        ? [
            { factor: 1, mime: 'image/webp', q: 0.85 },
            { factor: 1, mime: 'image/webp', q: 0.72 },
            { factor: 0.78, mime: 'image/webp', q: 0.64 },
            { factor: 0.6, mime: 'image/png', q: undefined },
          ]
        : [
            { factor: 1, mime: 'image/jpeg', q: 0.78 },
            { factor: 1, mime: 'image/jpeg', q: 0.64 },
            { factor: 0.78, mime: 'image/jpeg', q: 0.56 },
          ]

    for (const step of attempts) {
      const outW = Math.max(1, Math.round(decoded.w * baseScale * step.factor))
      const outH = Math.max(1, Math.round(decoded.h * baseScale * step.factor))
      const canvas = document.createElement('canvas')
      canvas.width = outW
      canvas.height = outH
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      if (kind === 'page') {
        ctx.fillStyle = '#fffbf4'
        ctx.fillRect(0, 0, outW, outH)
      } else {
        ctx.clearRect(0, 0, outW, outH)
      }
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(decoded.source, 0, 0, outW, outH)

      const encoded = await encodeCanvasBlob(canvas, step.mime, step.q)
      if (!encoded || encoded.size === 0 || encoded.size > maxBytes) continue

      const fmt = formatFromMime(encoded.type) ?? (kind === 'sticker' ? 'png' : 'jpeg')
      const bytes = new Uint8Array(await encoded.arrayBuffer())
      if (bytes.byteLength > 0 && bytes.byteLength <= maxBytes) {
        return { format: fmt, base64: bytesToBase64(bytes) }
      }
    }
    return null
  } finally {
    decoded.close?.()
  }
}

// ---------- 控制器：增量缓存、两阶段 14 资源上限分配、空闲调度、防抖与并发取消 ----------

function defaultScheduleIdle(fn: () => void): () => void {
  const g = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number
    cancelIdleCallback?: (id: number) => void
  }
  if (typeof g.requestIdleCallback === 'function') {
    const id = g.requestIdleCallback(fn, { timeout: 1000 })
    return () => {
      g.cancelIdleCallback?.(id)
    }
  }
  const t = setTimeout(fn, 0)
  return () => clearTimeout(t)
}

function buildStateFingerprint(state: WidgetSyncState): string {
  return JSON.stringify({
    v: state.schemaVersion,
    d: state.syncedDate,
    p: state.privacyLocked,
    s: state.streak,
    t: state.totalPages,
    u: state.userStickerCount ?? 0,
    r: state.todayRecorded,
    sn: state.todaySnippet,
    tc: state.todayCard,
    dk: state.deck ?? [],
    m: state.memories,
    w: state.recent7Days,
    k: state.keepAssetKeys,
  })
}

export interface WidgetSyncController {
  schedule: (input: WidgetSyncInput, opts?: { immediate?: boolean }) => void
  syncNow: (input: WidgetSyncInput) => Promise<boolean>
  cancel: () => void
  resetCache: () => void
}

export function createWidgetSyncController(overrides?: Partial<WidgetSyncDeps>): WidgetSyncController {
  const deps: WidgetSyncDeps = {
    isAndroidNative,
    getImage,
    getThumb,
    encodeAsset: encodeWidgetAssetBlob,
    getCachedAssetKeys: getCachedWidgetAssetKeys,
    syncState: syncWidgetState,
    debounceMs: WIDGET_SYNC_DEBOUNCE_MS,
    scheduleIdle: defaultScheduleIdle,
    ...overrides,
  }

  let generation = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let cancelIdle: (() => void) | null = null
  let cachedKeysKnown = false
  let cachedKeys = new Set<string>()
  let lastFingerprint: string | null = null

  const clearTimers = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    if (cancelIdle) {
      cancelIdle()
      cancelIdle = null
    }
  }

  const runSync = async (gen: number, input: WidgetSyncInput): Promise<boolean> => {
    const isStale = () => gen !== generation
    if (!deps.isAndroidNative() || isStale()) return false

    const plan = buildWidgetSyncPlan(input)

    // 隐私锁开启：零磁盘图片读取，零编码，立即清空本地缓存键并推送脱敏态
    if (plan.state.privacyLocked) {
      const fp = buildStateFingerprint(plan.state)
      if (fp === lastFingerprint && cachedKeysKnown && cachedKeys.size === 0) {
        return false
      }
      const res = await deps.syncState(plan.state)
      if (isStale()) return false
      if (res?.ok) {
        cachedKeys = new Set(res.cachedAssetKeys ?? [])
        cachedKeysKnown = true
        lastFingerprint = fp
        return true
      }
      cachedKeys.clear()
      cachedKeysKnown = false
      return false
    }

    // 首次同步或缓存状态未知时，先询问原生已缓存的资源键，避免重复编码上传
    if (!cachedKeysKnown) {
      const nativeKeys = await deps.getCachedAssetKeys()
      if (isStale()) return false
      if (nativeKeys !== null) {
        cachedKeys = new Set(nativeKeys)
        cachedKeysKnown = true
      } else {
        cachedKeys = new Set()
      }
    }

    const uploadMap = new Map<string, WidgetAssetUpload>()
    const keepSet = new Set<string>()
    const failedImgIds = new Set<string>()
    const failedThumbDates = new Set<string>()

    const ensureStickerKey = async (imgId: string): Promise<string | null> => {
      if (failedImgIds.has(imgId)) return null
      const key = safeStickerVisualKey(imgId)
      if (keepSet.has(key)) return key
      if (keepSet.size >= MAX_UNIQUE_ASSETS) return null
      if (cachedKeys.has(key) || uploadMap.has(key)) {
        keepSet.add(key)
        return key
      }
      const blob = await deps.getImage(imgId).catch(() => null)
      if (isStale()) return null
      if (!blob) {
        failedImgIds.add(imgId)
        return null
      }
      const encoded = await deps.encodeAsset(blob, 'sticker').catch(() => null)
      if (isStale()) return null
      if (!encoded || !encoded.base64) {
        failedImgIds.add(imgId)
        return null
      }
      uploadMap.set(key, { key, format: encoded.format, base64: encoded.base64 })
      keepSet.add(key)
      return key
    }

    const ensurePageThumbKey = async (date: string, updatedAt: number): Promise<string | null> => {
      if (failedThumbDates.has(date)) return null
      const key = safePageVisualKey(date, updatedAt)
      if (keepSet.has(key)) return key
      if (keepSet.size >= MAX_UNIQUE_ASSETS) return null
      if (cachedKeys.has(key) || uploadMap.has(key)) {
        keepSet.add(key)
        return key
      }
      const thumbBlob = await deps.getThumb(date).catch(() => null)
      if (isStale()) return null
      if (!thumbBlob) {
        failedThumbDates.add(date)
        return null
      }
      const encoded = await deps.encodeAsset(thumbBlob, 'page').catch(() => null)
      if (isStale()) return null
      if (!encoded || !encoded.base64) {
        failedThumbDates.add(date)
        return null
      }
      uploadMap.set(key, { key, format: encoded.format, base64: encoded.base64 })
      keepSet.add(key)
      return key
    }

    const resolveFallbackForSlot = async (slot: PlannedDeckSlot): Promise<void> => {
      const page = slot.page
      if (!page || !slot.allowFallbackVisuals) return
      const candidates = getPageVisualCandidates(page, plan.libMap).filter((c) => c.priority >= 2)
      for (const cand of candidates) {
        if (isStale()) return
        if (cand.visualKind === 'page') {
          const key = await ensurePageThumbKey(cand.date, cand.updatedAt)
          if (isStale()) return
          if (key) {
            slot.card.visualKey = key
            slot.card.visualKind = 'page'
            slot.card.hasUserSticker = false
            delete slot.card.collageKeys
            return
          }
        } else {
          const key = await ensureStickerKey(cand.imgId)
          if (isStale()) return
          if (key) {
            slot.card.visualKey = key
            slot.card.visualKind = 'sticker'
            slot.card.hasUserSticker = false
            delete slot.card.collageKeys
            if (cand.stickerLabel) slot.card.stickerLabel = cand.stickerLabel
            else delete slot.card.stickerLabel
            return
          }
        }
      }
      slot.card.hasUserSticker = false
      delete slot.card.visualKey
      delete slot.card.visualKind
      delete slot.card.collageKeys
    }

    // Pass 1：优先为 deck 中每张卡片解析主键 visualKey（最多 8 张，必不超 14 资源上限）
    const activeSlots: PlannedDeckSlot[] = []
    const seenResolvedCardKey = new Set<string>()
    for (const slot of plan.deckSlots) {
      if (isStale()) return false
      let resolvedPrimaryId: string | null = null
      let resolvedPrimaryKey: string | null = null

      for (const imgId of slot.preferredStickerImgIds) {
        const key = await ensureStickerKey(imgId)
        if (isStale()) return false
        if (key) {
          resolvedPrimaryId = imgId
          resolvedPrimaryKey = key
          break
        }
      }

      if (resolvedPrimaryKey && resolvedPrimaryId) {
        const dedupeKey = `${slot.card.source ?? ''}:${slot.card.date}:${resolvedPrimaryKey}`
        if (seenResolvedCardKey.has(dedupeKey)) {
          // 某张贴纸坏图回退到同页另一张贴纸时去重，避免轮播队列出现完全重复的卡片
          continue
        }
        seenResolvedCardKey.add(dedupeKey)
        slot.card.visualKey = resolvedPrimaryKey
        slot.card.visualKind = 'sticker'
        slot.card.hasUserSticker = true
        slot.card.collageKeys = [resolvedPrimaryKey]
        const winLabel = normalizeStickerLabel(plan.libMap.get(resolvedPrimaryId)?.label)
        if (winLabel) slot.card.stickerLabel = winLabel
        else delete slot.card.stickerLabel
        activeSlots.push(slot)
        continue
      }

      if (slot.dropIfNoVisual) {
        // 贴纸库卡片图片缺失时直接跳过，避免在桌面显示无图空壳
        continue
      }

      await resolveFallbackForSlot(slot)
      if (isStale()) return false
      const fallbackDedupeKey = `${slot.card.source ?? ''}:${slot.card.date}:${slot.card.visualKey ?? 'none'}`
      if (seenResolvedCardKey.has(fallbackDedupeKey)) continue
      seenResolvedCardKey.add(fallbackDedupeKey)
      activeSlots.push(slot)
    }

    // Pass 2：在 14 唯一资源预算内，优先为 deck[0..3] 补齐 4×2 多贴纸拼贴配图，再补 deck[4..7]
    const collageOrder = [
      ...activeSlots.slice(0, 4),
      ...activeSlots.slice(4),
    ]
    for (const slot of collageOrder) {
      if (isStale()) return false
      if (slot.card.visualKind !== 'sticker' || !slot.card.visualKey || !slot.card.hasUserSticker) continue
      const collage = [slot.card.visualKey]
      for (const compImgId of slot.companionStickerImgIds) {
        if (collage.length >= MAX_COLLAGE_STICKERS) break
        const compCandidateKey = safeStickerVisualKey(compImgId)
        if (collage.includes(compCandidateKey)) continue
        const resolvedKey = await ensureStickerKey(compImgId)
        if (isStale()) return false
        if (resolvedKey && !collage.includes(resolvedKey)) {
          collage.push(resolvedKey)
        }
      }
      slot.card.collageKeys = collage
    }

    // 同步最终 deck / todayCard / memories
    const finalDeck = activeSlots.map((s) => s.card)
    plan.state.deck = finalDeck
    plan.state.memories = finalDeck.filter((c) => c.source !== 'today')
    if (finalDeck[0]?.source === 'today') {
      plan.state.todayCard = finalDeck[0]
    } else if (plan.todayFallbackSlot) {
      // 今日仅有文字/装饰且 deck 已由实拍贴纸领衔：仅在预算有余时补全 todayCard 兼容预览
      await resolveFallbackForSlot(plan.todayFallbackSlot)
      if (isStale()) return false
      plan.state.todayCard = plan.todayFallbackSlot.card
    }

    plan.state.keepAssetKeys = Array.from(keepSet)
    plan.state.assets = Array.from(uploadMap.values())

    const fp = buildStateFingerprint(plan.state)
    const allKeptCached = plan.state.keepAssetKeys.every((k) => cachedKeys.has(k))
    if (fp === lastFingerprint && plan.state.assets.length === 0 && allKeptCached && cachedKeysKnown) {
      return false
    }

    const res = await deps.syncState(plan.state)
    if (isStale()) return false
    if (res?.ok) {
      cachedKeys = new Set(res.cachedAssetKeys ?? plan.state.keepAssetKeys)
      cachedKeysKnown = true
      lastFingerprint = fp
      return true
    }

    // 失败时不更新指纹，下次变更或前景恢复会干净重试
    cachedKeysKnown = false
    return false
  }

  return {
    schedule(input: WidgetSyncInput, opts?: { immediate?: boolean }) {
      if (!deps.isAndroidNative()) return
      clearTimers()
      const gen = ++generation

      if (opts?.immediate) {
        // 隐私锁切换、退后台保存或跨日恢复：立刻同步不防抖；解锁回切时重查缓存键以重传已被清理的资源
        if (input.privacyLocked) {
          cachedKeys.clear()
        } else {
          cachedKeysKnown = false
        }
        void runSync(gen, input)
        return
      }

      const waitMs = deps.debounceMs ?? WIDGET_SYNC_DEBOUNCE_MS
      debounceTimer = setTimeout(() => {
        debounceTimer = null
        if (gen !== generation) return
        const scheduleIdleFn = deps.scheduleIdle ?? defaultScheduleIdle
        cancelIdle = scheduleIdleFn(() => {
          cancelIdle = null
          if (gen !== generation) return
          void runSync(gen, input)
        })
      }, waitMs)
    },

    syncNow(input: WidgetSyncInput) {
      if (!deps.isAndroidNative()) return Promise.resolve(false)
      clearTimers()
      const gen = ++generation
      return runSync(gen, input)
    },

    cancel() {
      generation++
      clearTimers()
    },

    resetCache() {
      cachedKeys.clear()
      cachedKeysKnown = false
      lastFingerprint = null
    },
  }
}

const defaultController = createWidgetSyncController()

/** 防抖/空闲调度同步桌面小组件状态（Web/PWA 静默空操作） */
export function scheduleWidgetSync(input: WidgetSyncInput, opts?: { immediate?: boolean }): void {
  defaultController.schedule(input, opts)
}

/** 取消尚未执行的桌面小组件同步任务 */
export function cancelScheduledWidgetSync(): void {
  defaultController.cancel()
}
