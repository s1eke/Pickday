// Android 原生扩展桥接：每日本地提醒（PickdayReminder）与桌面小组件（PickdayWidget）
// Web 端自动降级为 localStorage 持久化与温和的浏览器通知权限检查，不抛出异常。
import { Capacitor, registerPlugin } from '@capacitor/core'

export interface ReminderConfig {
  enabled: boolean
  hour: number
  minute: number
}

export interface WidgetSyncState {
  streak: number
  todayRecorded: boolean
  todaySnippet: string
  totalPages: number
}

export type WidgetAction = 'capture' | 'today'

interface PickdayReminderPlugin {
  getConfig(): Promise<ReminderConfig>
  setConfig(cfg: ReminderConfig): Promise<ReminderConfig & { permissionGranted?: boolean }>
}

interface PickdayWidgetPlugin {
  syncState(state: WidgetSyncState): Promise<{ ok?: boolean }>
}

interface WidgetActionWindow extends Window {
  __PICKDAY_WIDGET_ACTION__?: string
}

const PickdayReminder = registerPlugin<PickdayReminderPlugin>('PickdayReminder')
const PickdayWidget = registerPlugin<PickdayWidgetPlugin>('PickdayWidget')

const REMINDER_STORAGE_KEY = 'pickday:reminder:v1'
const DEFAULT_REMINDER: ReminderConfig = { enabled: false, hour: 21, minute: 0 }

const isAndroidNative = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'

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

/** 将手账概览同步给 Android 桌面小组件；Web 端为空操作 */
export async function syncWidgetState(state: WidgetSyncState): Promise<void> {
  if (!isAndroidNative()) return
  try {
    await PickdayWidget.syncState({
      streak: Math.max(0, Math.floor(state.streak || 0)),
      todayRecorded: Boolean(state.todayRecorded),
      todaySnippet: (state.todaySnippet ?? '').trim().slice(0, 120),
      totalPages: Math.max(0, Math.floor(state.totalPages || 0)),
    })
  } catch {
    // 插件不可用或无小组件实例时静默忽略
  }
}

function parseWidgetAction(raw: unknown): WidgetAction | null {
  return raw === 'capture' || raw === 'today' ? raw : null
}

/** 监听 Android 小组件或提醒点击传入的直达动作（先消费冷启动缓冲，再监听热启动事件） */
export function listenWidgetAction(cb: (action: WidgetAction) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const w = window as WidgetActionWindow

  const dispatchIfValid = (raw: unknown) => {
    const action = parseWidgetAction(raw)
    if (!action) return
    if (w.__PICKDAY_WIDGET_ACTION__ === action) {
      w.__PICKDAY_WIDGET_ACTION__ = undefined
    }
    cb(action)
  }

  const onAction = (ev: Event) => {
    const detail = (ev as CustomEvent<unknown>).detail
    dispatchIfValid(detail)
  }

  window.addEventListener('pickday:widget-action', onAction)

  if (w.__PICKDAY_WIDGET_ACTION__) {
    const queued = w.__PICKDAY_WIDGET_ACTION__
    w.__PICKDAY_WIDGET_ACTION__ = undefined
    dispatchIfValid(queued)
  }

  return () => {
    window.removeEventListener('pickday:widget-action', onAction)
  }
}
