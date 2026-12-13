import { useRef, useState } from 'react'
import tape from '../assets/stickers/polka-tape.webp'
import daisy from '../assets/stickers/pressed-daisy.webp'
import ticket from '../assets/stickers/retro-ticket.webp'
import { requestWidgetPin, type WidgetKind, type WidgetPinStatus } from '../lib/native-extras'
import { Icon, MoodIcon, WeatherIcon } from './icons'
import './widget-panel.css'

const WIDGETS = [
  { kind: 'desk', title: '今日手账', size: '4×2', description: '看贴纸和近七天的记录，点相机随手拍。' },
  { kind: 'frame', title: '拾光相片', size: '2×2', description: '把一张贴纸和那天的日期摆在桌面。' },
] as const

const MANUAL = '长按桌面空白处，在「小组件」中找到「拾光」。'
const PIN_HINTS = {
  sending: '正在请求系统确认…',
  requested: '已向系统发出请求。若没看到弹窗，可' + MANUAL,
  manual: '当前桌面需要手动添加。' + MANUAL,
  privacyPending: '暂时无法确认隐私锁已同步，请稍后重试。',
}

function SealedEnvelope() {
  return (
    <svg width="100%" height="95" viewBox="0 0 140 96" fill="none" stroke="#d8a66f" strokeLinejoin="round">
      <g transform="rotate(-6 70 48)">
        <rect x="16" y="19" width="108" height="66" rx="6" fill="#52341830" stroke="none" />
        <rect x="16" y="14" width="108" height="66" rx="6" fill="#efcb99" />
        <path d="M18 78 70 38 122 78 Q120 80 117 80 H22 Q19 80 18 78" fill="#f6d9af" />
        <path d="M17 18 Q18 14 23 14 H118 Q122 14 123 18 L70 55Z" fill="#ffebcc" />
        <circle cx="70" cy="46" r="15" fill="#bc5230" stroke="none" />
        <path d="M64 45 H76 V53 H64Z M66 45 V41 A4 4 0 0 1 74 41 V45" stroke="#fff9ea" strokeWidth="2" />
      </g>
      <path d="M4 11Q12 10 13 0Q14 10 22 11Q14 12 13 22Q12 12 4 11Z M118 82Q126 81 127 71Q128 81 136 82Q128 83 127 93Q126 83 118 82Z" fill="#e8a048" stroke="none" />
    </svg>
  )
}

// 预览只使用随应用打包的素材，不从手账或贴纸库取图。
function WidgetPreview({ kind, privacyLocked }: { kind: WidgetKind; privacyLocked: boolean }) {
  const desk = kind === 'desk'
  return (
    <div className="widget-preview" aria-hidden="true">
      <div className={desk ? 'widget-sample widget-desk' : 'widget-sample widget-frame'}>
        {desk && (
          <div className="widget-calendar">
            <b>12</b>
            <span>12月 · 周六</span>
            {!privacyLocked && (
              <>
                <div className="widget-dots">
                  {[true, true, false, true, false, true, true].map((filled, i) => (
                    <i key={i} className={filled ? 'filled' : ''} />
                  ))}
                </div>
                <small>连续 2 天</small>
              </>
            )}
          </div>
        )}
        <div className="widget-photo">
          {privacyLocked ? <SealedEnvelope /> : desk ? (
            <>
              <img src={ticket} alt="" />
              <img src={daisy} alt="" />
              <img src={tape} alt="" />
            </>
          ) : <img src={daisy} alt="" />}
        </div>
        <div className="widget-caption">
          {privacyLocked ? '手账已锁定' : desk ? '带一朵花回家' : '小雏菊'}
          <small>{privacyLocked ? '轻点解锁' : desk ? '今日手账' : '12.12'}</small>
        </div>
        {!privacyLocked && (
          <div className="widget-controls">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor">
              <circle cx="14" cy="14" r="13.5" stroke="#efe4d5" fill="#fffaf3" />
              <path d="M20 14a6 6 0 1 1-2-4.5H15M18 9.5V7" strokeLinecap="round" strokeWidth="1.7" />
            </svg>
            {desk && <div><WeatherIcon value="sunny" size={16} /><MoodIcon value="happy" size={16} /></div>}
            <span className="widget-shutter"><Icon name="camera" size={21} /></span>
          </div>
        )}
      </div>
    </div>
  )
}

export function WidgetPanel({ privacyLocked }: { privacyLocked: boolean }) {
  const [selected, setSelected] = useState<(typeof WIDGETS)[number]>(WIDGETS[0])
  const [status, setStatus] = useState<WidgetPinStatus | 'sending' | null>(null)
  const pending = useRef(false)

  async function addWidget() {
    if (pending.current) return
    pending.current = true
    setStatus('sending')
    const result = await requestWidgetPin(selected.kind)
    // 部分启动器在确认框显示前就返回。过滤连点，取消后仍可重试。
    if (result === 'requested') await new Promise((resolve) => setTimeout(resolve, 750))
    pending.current = false
    setStatus(result)
  }

  return (
    <div className="widget-panel">
      <div className="widget-choices" role="group" aria-label="选择组件">
        {WIDGETS.map((widget) => (
          <button
            key={widget.kind}
            type="button"
            aria-pressed={selected.kind === widget.kind}
            disabled={status === 'sending'}
            onClick={() => {
              setSelected(widget)
              setStatus(null)
            }}
          >
            {widget.title} <small>{widget.size}</small>
          </button>
        ))}
      </div>
      <WidgetPreview kind={selected.kind} privacyLocked={privacyLocked} />
      <div className="widget-summary">
        {privacyLocked ? <><Icon name="shield" size={16} />隐私锁已开启，桌面上会隐藏手账内容。</> : selected.description}
      </div>
      <button type="button" className="btn widget-add" onClick={addWidget} disabled={status === 'sending'}>
        <Icon name="pin" size={18} />
        添加到桌面
      </button>
      <div className="widget-hint" role="status">
        {status ? PIN_HINTS[status] : '上图为示例，添加时需在系统弹窗中确认。'}
      </div>
    </div>
  )
}
