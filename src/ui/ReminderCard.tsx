// 每日拾光提醒设置面板（暖色手账自定义时间选择器，无系统原生 time 控件）
import { useEffect, useState } from 'react'
import { getReminderConfig, setReminderConfig, type ReminderConfig } from '../lib/native-extras'
import { isNative } from '../lib/platform'
import { toast } from './common'
import './me-extra.css'

const TIME_PRESETS: ReadonlyArray<{ label: string; hour: number; minute: number }> = [
  { label: '19:30', hour: 19, minute: 30 },
  { label: '20:30', hour: 20, minute: 30 },
  { label: '21:00', hour: 21, minute: 0 },
  { label: '21:30', hour: 21, minute: 30 },
  { label: '22:00', hour: 22, minute: 0 },
  { label: '22:30', hour: 22, minute: 30 },
]

export function formatReminderTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function periodLabel(hour: number): string {
  if (hour < 6) return '凌晨'
  if (hour < 12) return '上午'
  if (hour < 14) return '中午'
  if (hour < 18) return '下午'
  return '晚上'
}

export function BellIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  )
}

export function ReminderSettingsPanel({
  initialConfig,
  onConfigChange,
}: {
  initialConfig?: ReminderConfig
  onConfigChange?: (cfg: ReminderConfig) => void
}) {
  const [cfg, setCfg] = useState<ReminderConfig>(initialConfig ?? { enabled: false, hour: 21, minute: 0 })
  const [saving, setSaving] = useState(false)
  const [permDenied, setPermDenied] = useState(false)

  useEffect(() => {
    let alive = true
    void getReminderConfig().then((loaded) => {
      if (!alive) return
      setCfg(loaded)
      onConfigChange?.(loaded)
    })
    if (!isNative && typeof Notification !== 'undefined') {
      setPermDenied(Notification.permission === 'denied')
    }
    return () => {
      alive = false
    }
  }, [onConfigChange])

  const applyConfig = async (next: ReminderConfig, feedback?: string) => {
    if (saving) return
    setSaving(true)
    try {
      const saved = await setReminderConfig(next)
      setCfg(saved)
      onConfigChange?.(saved)
      if (isNative) {
        const denied = next.enabled && !saved.enabled
        setPermDenied(denied)
        if (denied) toast('未获得通知权限，请在系统设置中开启拾光通知')
        else if (feedback) toast(feedback)
      } else {
        const denied = typeof Notification !== 'undefined' && Notification.permission === 'denied'
        setPermDenied(denied)
        if (next.enabled && denied) toast('浏览器已拦截通知权限，请在站点设置中允许')
        else if (feedback) toast(feedback)
      }
    } finally {
      setSaving(false)
    }
  }

  const onToggle = () => {
    const nextEnabled = !cfg.enabled
    const timeText = formatReminderTime(cfg.hour, cfg.minute)
    void applyConfig(
      { ...cfg, enabled: nextEnabled },
      nextEnabled ? `已开启每日 ${timeText} 提醒` : '已关闭每日提醒',
    )
  }

  const stepHour = (delta: number) => {
    const hour = (cfg.hour + delta + 24) % 24
    void applyConfig({ ...cfg, hour })
  }

  const stepMinute = (delta: number) => {
    let minute: number
    if (delta > 0) {
      const rem = cfg.minute % 5
      minute = rem === 0 ? (cfg.minute + 5) % 60 : (cfg.minute + (5 - rem)) % 60
    } else {
      const rem = cfg.minute % 5
      minute = rem === 0 ? (cfg.minute - 5 + 60) % 60 : cfg.minute - rem
    }
    void applyConfig({ ...cfg, minute })
  }

  const selectPreset = (hour: number, minute: number) => {
    const timeText = formatReminderTime(hour, minute)
    void applyConfig(
      { ...cfg, hour, minute },
      cfg.enabled ? `提醒时间已更新为 ${timeText}` : `时间已设为 ${timeText}，开启开关后生效`,
    )
  }

  const timeValue = formatReminderTime(cfg.hour, cfg.minute)

  return (
    <div className="me-sheet-body">
      <p className="me-sheet-desc">
        每天在固定时间轻声提醒一次，趁记忆还热乎，把今天的小确幸拍成贴纸收进手账。
      </p>

      <div className={`me-font-switch-row${cfg.enabled ? ' active' : ''}`} style={{ marginBottom: 0 }}>
        <div className="me-font-switch-copy">
          <div className="me-font-switch-title">{cfg.enabled ? '每日拾光提醒已开启' : '开启每日拾光提醒'}</div>
          <div className="me-font-switch-sub">
            {cfg.enabled ? `每天 ${timeValue} 推送一条本机提醒` : '本地定时提醒，不依赖云端推送'}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={cfg.enabled}
          aria-label="切换每日拾光提醒"
          className="me-switch"
          disabled={saving}
          onClick={onToggle}
        />
      </div>

      <div className="me-time-card">
        <div className="me-time-head">
          <span className="me-time-label">提醒时间</span>
          <span className="me-time-period">
            {periodLabel(cfg.hour)} · {timeValue}
          </span>
        </div>

        <div className="me-time-stepper" role="group" aria-label="调整每日提醒时间">
          <div className="me-time-unit">
            <button
              type="button"
              className="me-time-step-btn"
              aria-label="减少小时"
              disabled={saving}
              onClick={() => stepHour(-1)}
            >
              −
            </button>
            <div className="me-time-readout" aria-live="polite">
              <strong>{String(cfg.hour).padStart(2, '0')}</strong>
              <span>时</span>
            </div>
            <button
              type="button"
              className="me-time-step-btn"
              aria-label="增加小时"
              disabled={saving}
              onClick={() => stepHour(1)}
            >
              +
            </button>
          </div>

          <span className="me-time-colon" aria-hidden="true">
            :
          </span>

          <div className="me-time-unit">
            <button
              type="button"
              className="me-time-step-btn"
              aria-label="减少5分钟"
              disabled={saving}
              onClick={() => stepMinute(-5)}
            >
              −
            </button>
            <div className="me-time-readout" aria-live="polite">
              <strong>{String(cfg.minute).padStart(2, '0')}</strong>
              <span>分</span>
            </div>
            <button
              type="button"
              className="me-time-step-btn"
              aria-label="增加5分钟"
              disabled={saving}
              onClick={() => stepMinute(5)}
            >
              +
            </button>
          </div>
        </div>

        <div className="me-time-presets" role="group" aria-label="常用提醒时间">
          {TIME_PRESETS.map((p) => {
            const active = cfg.hour === p.hour && cfg.minute === p.minute
            return (
              <button
                key={p.label}
                type="button"
                className={`me-time-chip${active ? ' on' : ''}`}
                disabled={saving}
                onClick={() => selectPreset(p.hour, p.minute)}
              >
                {p.label}
              </button>
            )
          })}
        </div>
      </div>

      {permDenied && (
        <p className="hint" style={{ marginTop: 0, color: '#b86441' }}>
          {isNative
            ? '未获得系统通知权限，请前往「系统设置 → 应用 → 拾光 → 通知」开启后再试。'
            : '浏览器已拦截通知权限，可在地址栏站点设置中重新允许；安装 Android App 可获得更稳定的离线提醒。'}
        </p>
      )}

      {isNative && (
        <div className="me-widget-tip">
          <strong>桌面小组件：</strong>
          长按手机桌面空白处 → 添加小组件 → 选择「拾光」，即可在桌面查看今日记录与连续天数，点「拍一张」直达相机抠图。
        </div>
      )}
    </div>
  )
}

export function ReminderCard() {
  const [cfg, setCfg] = useState<ReminderConfig>({ enabled: false, hour: 21, minute: 0 })
  const timeValue = formatReminderTime(cfg.hour, cfg.minute)
  return (
    <section className="card">
      <div className="me-card-head">
        <h3>
          <BellIcon />
          每日提醒
        </h3>
        <span className="ver-pill">{cfg.enabled ? `已开启 · ${timeValue}` : '未开启'}</span>
      </div>
      <ReminderSettingsPanel initialConfig={cfg} onConfigChange={setCfg} />
    </section>
  )
}
