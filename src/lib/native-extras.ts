// Android 原生扩展桥接：每日本地提醒（PickdayReminder）与桌面小组件（PickdayWidget）
// Web 端自动降级为 localStorage 持久化与温和的浏览器通知权限检查，不抛出异常。
import { Capacitor, registerPlugin } from '@capacitor/core'
import { isLockEnabled } from './privacy-lock'

export interface ReminderConfig {
  enabled: boolean
  hour: number
  minute: number
}

export type WidgetPaperKind = 'grid' | 'dot' | 'line' | 'plain' | 'kraft' | 'pink'
export type WidgetCardSource = 'today' | 'memory' | 'library'

export interface WidgetMemoryCard {
  /** YYYY-MM-DD；仅 source === 'library' 且未贴在任何手账页时允许为空字符串 "" */
  date: string
  /** 单行规范化摘录（去除换行/多空格，最长 72 字符） */
  snippet: string
  /** 主角贴纸名称（如 "拿铁咖啡"，可选，最长 16 字符） */
  stickerLabel?: string
  /** 该页纸张类型 */
  paper: WidgetPaperKind
  /** WeatherKey（如 "sunny"） */
  weather: string
  /** MoodKey（如 "happy"） */
  mood: string
  /** 该页贴纸数量 */
  stickerCount: number
  /** 是否属于「那年今日」 */
  isAnniversary?: boolean
  /** 几年前（仅 isAnniversary 为 true 时 > 0） */
  yearsAgo?: number
  /**
   * 磁盘缓存图片键（仅允许 [a-zA-Z0-9._-]，最长 64 字符）。
   * 优先非装饰主角贴纸，次选已有页面缩略图，均无则省略。
   */
  visualKey?: string
  /** 'sticker' = 透明模切贴纸；'page' = 3:5 手账页面缩略图 */
  visualKind?: 'sticker' | 'page'
  /** 卡片来源：today（今日页）/ memory（往日页）/ library（个人贴纸库好物） */
  source?: WidgetCardSource
  /** true 表示 visualKey 为真实用户实拍抠图贴纸（非内置装饰、非整页缩略图） */
  hasUserSticker?: boolean
  /**
   * 4×2 多贴纸拼贴视觉键列表（1..3 项，均须通过 SAFE_ASSET_KEY_RE 校验）：
   * - collageKeys[0] 必须等于 visualKey（最前景主角贴纸）
   * - collageKeys[1..2] 为同页或贴纸库其他真实用户贴纸
   * - 仅当 visualKind === 'sticker' 时填写
   */
  collageKeys?: string[]
}

export interface WidgetDayDot {
  /** YYYY-MM-DD，按时间升序共 7 项，最后一项为 syncedDate */
  date: string
  recorded: boolean
  /** privacyLocked=true 时必须省略 */
  mood?: string
}

export interface WidgetAssetUpload {
  /** 与 visualKey / collageKeys 完全一致的安全文件名键 */
  key: string
  /** 图片编码格式 */
  format: 'webp' | 'png' | 'jpeg'
  /** 纯 Base64 内容（不含 data: 前缀），解码后 ≤ 64 KB */
  base64: string
}

export interface WidgetSyncState {
  /** 固定为 2 */
  schemaVersion: 2
  /** 同步时本地日期 YYYY-MM-DD */
  syncedDate: string
  /**
   * 是否开启了隐私锁（必须绑定持久化配置 isLockEnabled()，绝非瞬时 locked 状态！）。
   * 为 true 时：todaySnippet=""、todayCard=null、memories=[]、deck=[]、assets=[]、keepAssetKeys=[]、recent7Days=[]。
   */
  privacyLocked: boolean
  /** 截至 syncedDate 的连续记录天数 */
  streak: number
  /** 非空手账总页数 */
  totalPages: number
  /** syncedDate 当天是否已有非空记录 */
  todayRecorded: boolean
  /** 向后兼容的今日短摘录（隐私锁开启或未记录时为空字符串） */
  todaySnippet: string
  /** 今日丰富卡片（!privacyLocked && todayRecorded 时提供，否则 null） */
  todayCard: WidgetMemoryCard | null
  /** 往日拾光记忆池（最多 8 条非空历史/贴纸库卡片；privacyLocked=true 时必须为 []） */
  memories: WidgetMemoryCard[]
  /** 近 7 日足迹（长度 7，升序到 syncedDate；privacyLocked=true 时为 []） */
  recent7Days: WidgetDayDot[]
  /** 增量图片上传列表（仅发送原生尚未缓存的 key） */
  assets?: WidgetAssetUpload[]
  /** 当前仍需保留的全部 visualKey / collageKey 列表（上限 14），原生据此清理过期磁盘文件 */
  keepAssetKeys: string[]
  /**
   * V2 统一贴纸优先轮播队列（最多 8 张卡片，privacyLocked=true 时必须为 []）：
   * - 卡片顺序即桌面初始展示（index 0）及每次点击 ↻ 的翻页顺序。
   */
  deck?: WidgetMemoryCard[]
  /** 非内置、非装饰的用户实拍贴纸总数（用于判断空态边界） */
  userStickerCount?: number
}

export interface WidgetSyncResult {
  ok: boolean
  /** 同步完成后原生磁盘 widget_cache/ 中实际存在的全部有效 key */
  cachedAssetKeys?: string[]
}

export type WidgetAction = 'capture' | 'today' | 'openDate' | 'stickers'
export type WidgetKind = 'desk' | 'frame'
export type WidgetPinStatus = 'requested' | 'manual' | 'privacyPending'

export interface WidgetDeepLink {
  action: WidgetAction
  /** 仅 action === 'openDate' 时存在，已通过严格 YYYY-MM-DD 校验 */
  date?: string
}

interface PickdayReminderPlugin {
  getConfig(): Promise<ReminderConfig>
  setConfig(cfg: ReminderConfig): Promise<ReminderConfig & { permissionGranted?: boolean }>
}

interface PickdayWidgetPlugin {
  getCachedAssetKeys(): Promise<{ keys?: string[] }>
  syncState(state: WidgetSyncState): Promise<WidgetSyncResult>
  requestPin(options: { kind: WidgetKind; privacyLocked: boolean }): Promise<{ status: WidgetPinStatus }>
}

interface WidgetActionWindow extends Window {
  __PICKDAY_WIDGET_ACTION__?: unknown
}

const PickdayReminder = registerPlugin<PickdayReminderPlugin>('PickdayReminder')
const PickdayWidget = registerPlugin<PickdayWidgetPlugin>('PickdayWidget')

const REMINDER_STORAGE_KEY = 'pickday:reminder:v1'
const DEFAULT_REMINDER: ReminderConfig = { enabled: false, hour: 21, minute: 0 }

const VALID_PAPERS = new Set<WidgetPaperKind>(['grid', 'dot', 'line', 'plain', 'kraft', 'pink'])
const VALID_SOURCES = new Set<WidgetCardSource>(['today', 'memory', 'library'])
const SAFE_ASSET_KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const VALID_FORMATS = new Set<WidgetAssetUpload['format']>(['webp', 'png', 'jpeg'])

export const isAndroidNative = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'

/** requested 仅代表桌面收到了请求，用户仍可取消系统确认框。 */
export async function requestWidgetPin(kind: WidgetKind): Promise<WidgetPinStatus> {
  if (!isAndroidNative()) return 'manual'
  const privacyLocked = isLockEnabled()
  try {
    const { status } = await PickdayWidget.requestPin({ kind, privacyLocked })
    if (status === 'requested' || status === 'manual' || status === 'privacyPending') return status
  } catch {
    // 原生桥不可用时，无法确定桌面缓存是否已经清空。
  }
  return privacyLocked ? 'privacyPending' : 'manual'
}

/** 校验 YYYY-MM-DD 且为合法公历日期 */
export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const m = DATE_KEY_RE.exec(value)
  if (!m) return false
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const d = new Date(year, month - 1, day)
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? Math.floor(value) : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function normalizeConfig(raw: Partial<ReminderConfig> | null | undefined): ReminderConfig {
  return {
    enabled: Boolean(raw?.enabled),
    hour: clampInt(raw?.hour, 0, 23, DEFAULT_REMINDER.hour),
    minute: clampInt(raw?.minute, 0, 59, DEFAULT_REMINDER.minute),
  }
}

function readLocalReminder(): ReminderConfig {
  try {
    const raw = window.localStorage.getItem(REMINDER_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_REMINDER }
    return normalizeConfig(JSON.parse(raw) as Partial<ReminderConfig>)
  } catch {
    return { ...DEFAULT_REMINDER }
  }
}

function writeLocalReminder(cfg: ReminderConfig): void {
  try {
    window.localStorage.setItem(REMINDER_STORAGE_KEY, JSON.stringify(cfg))
  } catch {
    // 忽略隐私模式或配额异常
  }
}

/** 读取每日提醒配置（Android 原生读取 SharedPreferences，Web 读取 localStorage） */
export async function getReminderConfig(): Promise<ReminderConfig> {
  if (isAndroidNative()) {
    try {
      const nativeCfg = await PickdayReminder.getConfig()
      const normalized = normalizeConfig(nativeCfg)
      writeLocalReminder(normalized)
      return normalized
    } catch {
      return readLocalReminder()
    }
  }
  return readLocalReminder()
}

/** 更新每日提醒配置并调度/取消提醒；Web 端平滑检查浏览器通知权限且不抛错 */
export async function setReminderConfig(cfg: ReminderConfig): Promise<ReminderConfig> {
  const normalized = normalizeConfig(cfg)
  writeLocalReminder(normalized)

  if (isAndroidNative()) {
    try {
      const res = await PickdayReminder.setConfig(normalized)
      const synced = normalizeConfig(res)
      writeLocalReminder(synced)
      return synced
    } catch {
      return normalized
    }
  }

  if (normalized.enabled && typeof Notification !== 'undefined') {
    try {
      if (Notification.permission === 'default') {
        await Notification.requestPermission()
      }
    } catch {
      // 部分移动端浏览器不支持或拒绝 Promise 形式调用，静默忽略
    }
  }

  return normalized
}

function trimChars(raw: string, maxLen: number): string {
  const collapsed = raw.replace(/[\r\n\s]+/g, ' ').trim()
  const chars = Array.from(collapsed)
  if (chars.length <= maxLen) return collapsed
  return chars.slice(0, Math.max(1, maxLen - 1)).join('').trimEnd() + '…'
}

function sanitizeCard(card: WidgetMemoryCard): WidgetMemoryCard {
  const source = card.source && VALID_SOURCES.has(card.source) ? card.source : undefined
  const cleanDate = isValidDateKey(card.date) ? card.date : source === 'library' ? '' : card.date
  const out: WidgetMemoryCard = {
    date: cleanDate,
    snippet: trimChars(card.snippet ?? '', 72),
    paper: VALID_PAPERS.has(card.paper) ? card.paper : 'grid',
    weather: typeof card.weather === 'string' && card.weather ? card.weather : 'unknown',
    mood: typeof card.mood === 'string' && card.mood ? card.mood : 'unknown',
    stickerCount: Math.max(0, Math.floor(card.stickerCount || 0)),
  }
  const label = card.stickerLabel ? trimChars(card.stickerLabel, 16) : ''
  if (label) out.stickerLabel = label
  if (source) out.source = source
  if (typeof card.hasUserSticker === 'boolean') out.hasUserSticker = card.hasUserSticker
  if (card.isAnniversary) {
    const years = Math.max(0, Math.floor(card.yearsAgo || 0))
    if (years > 0) {
      out.isAnniversary = true
      out.yearsAgo = years
    }
  }
  if (
    card.visualKey &&
    SAFE_ASSET_KEY_RE.test(card.visualKey) &&
    (card.visualKind === 'sticker' || card.visualKind === 'page')
  ) {
    out.visualKey = card.visualKey
    out.visualKind = card.visualKind
    if (card.visualKind === 'sticker' && Array.isArray(card.collageKeys) && card.collageKeys.length > 0) {
      const collage: string[] = [card.visualKey]
      for (const k of card.collageKeys) {
        if (collage.length >= 3) break
        if (typeof k === 'string' && SAFE_ASSET_KEY_RE.test(k) && !collage.includes(k)) {
          collage.push(k)
        }
      }
      out.collageKeys = collage
    }
  }
  return out
}

function sanitizeWidgetState(state: WidgetSyncState): WidgetSyncState {
  const privacyLocked = Boolean(state.privacyLocked)
  const streak = Math.max(0, Math.floor(state.streak || 0))
  const totalPages = Math.max(0, Math.floor(state.totalPages || 0))
  const userStickerCount = Math.max(0, Math.floor(state.userStickerCount || 0))
  const todayRecorded = Boolean(state.todayRecorded)
  const syncedDate = isValidDateKey(state.syncedDate) ? state.syncedDate : ''

  // 隐私锁开启时在跨桥边界强制二次脱敏，杜绝任何用户图片/评语/心情外泄
  if (privacyLocked) {
    return {
      schemaVersion: 2,
      syncedDate,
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
    }
  }

  const todayCard = todayRecorded && state.todayCard ? sanitizeCard(state.todayCard) : null
  const memories = (Array.isArray(state.memories) ? state.memories : []).slice(0, 8).map(sanitizeCard)
  const deck = Array.isArray(state.deck) ? state.deck.slice(0, 8).map(sanitizeCard) : undefined
  const recent7Days: WidgetDayDot[] = (Array.isArray(state.recent7Days) ? state.recent7Days : [])
    .slice(0, 7)
    .map((dot) => {
      const clean: WidgetDayDot = {
        date: dot.date,
        recorded: Boolean(dot.recorded),
      }
      if (clean.recorded && typeof dot.mood === 'string' && dot.mood && dot.mood !== 'unknown') {
        clean.mood = dot.mood
      }
      return clean
    })

  const keepSet = new Set<string>()
  for (const key of Array.isArray(state.keepAssetKeys) ? state.keepAssetKeys : []) {
    if (typeof key === 'string' && SAFE_ASSET_KEY_RE.test(key)) {
      keepSet.add(key)
      if (keepSet.size >= 14) break
    }
  }

  const seenUpload = new Set<string>()
  const assets: WidgetAssetUpload[] = []
  for (const asset of Array.isArray(state.assets) ? state.assets : []) {
    if (
      asset &&
      typeof asset.key === 'string' &&
      SAFE_ASSET_KEY_RE.test(asset.key) &&
      !seenUpload.has(asset.key) &&
      VALID_FORMATS.has(asset.format) &&
      typeof asset.base64 === 'string' &&
      asset.base64.length > 0
    ) {
      seenUpload.add(asset.key)
      assets.push({
        key: asset.key,
        format: asset.format,
        base64: asset.base64,
      })
      if (assets.length >= 14) break
    }
  }

  return {
    schemaVersion: 2,
    syncedDate,
    privacyLocked: false,
    streak,
    totalPages,
    todayRecorded,
    todaySnippet: todayRecorded ? trimChars(state.todaySnippet ?? '', 72) : '',
    todayCard,
    memories,
    ...(deck !== undefined ? { deck } : {}),
    userStickerCount,
    recent7Days,
    assets,
    keepAssetKeys: Array.from(keepSet),
  }
}

/** 查询原生磁盘 widget_cache/ 中已存在的资源键，避免重复编码上传；Web 端返回 null */
export async function getCachedWidgetAssetKeys(): Promise<string[] | null> {
  if (!isAndroidNative()) return null
  try {
    const res = await PickdayWidget.getCachedAssetKeys()
    if (!Array.isArray(res?.keys)) return []
    return res.keys.filter((k): k is string => typeof k === 'string' && SAFE_ASSET_KEY_RE.test(k))
  } catch {
    return null
  }
}

/** 将手账概览与增量视觉资产同步给 Android 桌面小组件；Web 端为空操作 */
export async function syncWidgetState(state: WidgetSyncState): Promise<WidgetSyncResult | null> {
  if (!isAndroidNative()) return null
  try {
    const payload = sanitizeWidgetState(state)
    const res = await PickdayWidget.syncState(payload)
    const cachedAssetKeys = Array.isArray(res?.cachedAssetKeys)
      ? res.cachedAssetKeys.filter((k): k is string => typeof k === 'string' && SAFE_ASSET_KEY_RE.test(k))
      : undefined
    return {
      ok: Boolean(res?.ok),
      cachedAssetKeys,
    }
  } catch {
    // 插件不可用或无小组件实例时静默忽略
    return null
  }
}

/**
 * 解析 Android 注入的小组件深度链接，向后兼容旧版字符串（'capture' | 'today' | 'stickers'）
 * 以及新版结构化对象（{ action: 'capture' | 'today' | 'stickers' | 'openDate', date?: 'YYYY-MM-DD' }）。
 */
export function parseWidgetDeepLink(raw: unknown): WidgetDeepLink | null {
  if (raw === 'capture' || raw === 'today' || raw === 'stickers') {
    return { action: raw }
  }
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as { action?: unknown; date?: unknown }
  if (rec.action === 'capture' || rec.action === 'today' || rec.action === 'stickers') {
    return { action: rec.action }
  }
  if (rec.action === 'openDate') {
    if (!isValidDateKey(rec.date)) return null
    return { action: 'openDate', date: rec.date }
  }
  return null
}

/** 监听 Android 小组件或提醒点击传入的直达动作（先原子消费冷启动缓冲，再监听热启动事件） */
export function listenWidgetAction(cb: (link: WidgetDeepLink) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const w = window as WidgetActionWindow

  const onAction = (ev: Event) => {
    const detail = (ev as CustomEvent<unknown>).detail
    const link = parseWidgetDeepLink(detail)
    if (!link) return
    // 原子清空全局缓冲，防止 StrictMode 或组件重挂载重复触发热启动事件
    w.__PICKDAY_WIDGET_ACTION__ = undefined
    cb(link)
  }

  window.addEventListener('pickday:widget-action', onAction)

  if (w.__PICKDAY_WIDGET_ACTION__ !== undefined) {
    const queued = w.__PICKDAY_WIDGET_ACTION__
    w.__PICKDAY_WIDGET_ACTION__ = undefined
    const link = parseWidgetDeepLink(queued)
    if (link) cb(link)
  }

  return () => {
    window.removeEventListener('pickday:widget-action', onAction)
  }
}
