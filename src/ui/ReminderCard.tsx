// 每日拾光提醒 & Android 桌面小组件提示卡（风格与 Me.tsx 对齐）
import { useEffect, useState } from 'react'
import { getReminderConfig, setReminderConfig, type ReminderConfig } from '../lib/native-extras'
import { isNative } from '../lib/platform'
import { toast } from './common'
import './me-extra.css'

const TIME_PRESETS: ReadonlyArray<{ label: string; hour: number; minute: number }> = [
  { label: '20:30', hour: 20, minute: 30 },
  { label: '21:30', hour: 21, minute: 30 },
  { label: '22:00', hour: 22, minute: 0 },
]

function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function BellIcon() {
  return (
    <svg
      width={16}
      height={16}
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

export function ReminderCard() {
  const [cfg, setCfg] = useState<ReminderConfig>({ enabled: false, hour: 21, minute: 0 })
  const [saving, setSaving] = useState(false)
  const [permDenied, setPermDenied] = useState(false)

  useEffect(() => {
    let alive = true
    void getReminderConfig().then((loaded) => {
      if (alive) setCfg(loaded)
    })
    if (!isNative && typeof Notification !== 'undefined') {
      setPermDenied(Notification.permission === 'denied')
    }
    return () => {
      alive = false
    }
  }, [])

  const applyConfig = async (next: ReminderConfig, feedback: string) => {
    if (saving) return
    setSaving(true)
    try {
      const saved = await setReminderConfig(next)
      setCfg(saved)
      if (isNative) {
        const denied = next.enabled && !saved.enabled
        setPermDenied(denied)
        toast(denied ? '未获得通知权限，请在系统设置中开启拾光通知' : feedback)
      } else {
        const denied = typeof Notification !== 'undefined' && Notification.permission === 'denied'
        setPermDenied(denied)
        toast(next.enabled && denied ? '浏览器已拦截通知权限，请在站点设置中允许' : feedback)
      }
    } finally {
      setSaving(false)
    }
  }

  const onToggle = () => {
    const nextEnabled = !cfg.enabled
    const timeText = formatTime(cfg.hour, cfg.minute)
    void applyConfig(
      { ...cfg, enabled: nextEnabled },
      nextEnabled ? `已开启每日 ${timeText} 提醒` : '已关闭每日提醒',
    )
  }

  const onTimeChange = (raw: string) => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
    if (!match) return
    const hour = Math.max(0, Math.min(23, Number(match[1])))
    const minute = Math.max(0, Math.min(59, Number(match[2])))
    const next = { ...cfg, hour, minute }
    const timeText = formatTime(hour, minute)
    void applyConfig(
      next,
      next.enabled ? `提醒时间已更新为 ${timeText}` : `时间已设为 ${timeText}，开启开关后生效`,
    )
  }

  const timeValue = formatTime(cfg.hour, cfg.minute)

  return (
    <section className="card">
      <div className="me-card-head">
        <h3>
          <BellIcon />
          每日提醒
        </h3>
        <span className="ver-pill">{cfg.enabled ? `已开启 · ${timeValue}` : '未开启'}</span>
      </div>

      <p className="p">
        每天在固定时间轻声提醒一次，趁记忆还热乎，把今天的小确幸拍成贴纸收进手账。
      </p>

      <div className={`me-font-switch-row${cfg.enabled ? ' active' : ''}`}>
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

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          padding: '10px 12px',
          borderRadius: 12,
          background: '#fbf3e8',
          border: '1px solid var(--line)',
          marginBottom: isNative || permDenied ? 10 : 0,
        }}
      >
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            fontWeight: 600,
            color: 'var(--ink)',
          }}
        >
          <span>提醒时间</span>
          <input
            type="time"
            aria-label="选择每日提醒时间"
            value={timeValue}
            disabled={saving}
            onChange={(e) => onTimeChange(e.target.value)}
            style={{
              padding: '5px 9px',
              borderRadius: 10,
              border: '1.5px solid var(--line)',
              background: '#fff',
              color: 'var(--ink)',
              fontSize: 13.5,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
            }}
          />
        </label>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {TIME_PRESETS.map((p) => {
            const active = cfg.hour === p.hour && cfg.minute === p.minute
            return (
              <button
                key={p.label}
                type="button"
                disabled={saving}
                onClick={() => onTimeChange(p.label)}
                style={{
                  padding: '4px 10px',
                  borderRadius: 999,
                  border: active ? '1.5px solid var(--accent)' : '1px solid var(--line)',
                  background: active ? 'rgba(229, 143, 107, 0.14)' : '#fff',
                  color: active ? '#b86441' : 'var(--sub)',
                  fontSize: 12,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  cursor: 'pointer',
                }}
              >
                {p.label}
              </button>
            )
          })}
        </div>
      </div>

      {permDenied && (
        <p className="hint" style={{ marginTop: 0, marginBottom: isNative ? 10 : 0, color: '#b86441' }}>
          {isNative
            ? '未获得系统通知权限，请前往「系统设置 → 应用 → 拾光 → 通知」开启后再试。'
            : '浏览器已拦截通知权限，可在地址栏站点设置中重新允许；安装 Android App 可获得更稳定的离线提醒。'}
        </p>
      )}

      {isNative && (
        <div
          style={{
            padding: '9px 12px',
            borderRadius: 12,
            background: '#fffdf8',
            border: '1px dashed #e1cfb8',
            fontSize: 12.5,
            lineHeight: 1.55,
            color: 'var(--sub)',
          }}
        >
          <strong style={{ color: 'var(--ink)' }}>桌面小组件：</strong>
          长按手机桌面空白处 → 添加小组件 → 选择「拾光」，即可在桌面查看今日记录与连续天数，点「拍一张」直达相机抠图。
        </div>
      )}
    </section>
  )
}
