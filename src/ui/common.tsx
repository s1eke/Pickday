import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useBack } from '../lib/backstack'
import { useImageUrl } from '../lib/images'
import { TIP_FONT, tipSpec } from '../lib/tipstyle'
import type { ImageSize } from '../lib/sticker-thumbnail'
import type { TipStyle } from '../lib/types'
import { useClosing } from './fx'

// ---------- tips 标签 ----------

export function TipView({ text, style, color }: { text: string; style: TipStyle; color: string }) {
  const s = tipSpec(style, color)
  const halo = '#fffdf8'
  return (
    <div
      className="tip"
      style={{
        font: `${s.fontWeight} ${s.fontSize}px/${s.lineHeight} ${TIP_FONT}`,
        padding: `${s.padY}px ${s.padX}px`,
        borderRadius: s.radius,
        background: s.bg ?? 'transparent',
        border: s.border ? `${s.borderWidth}px solid ${s.border}` : 'none',
        color: s.color,
        boxShadow: s.shadow ? '0 1px 3px rgba(80,50,20,.22)' : 'none',
        opacity: style === 'stamp' ? 0.88 : 1,
        textShadow: s.halo
          ? `1.5px 0 0 ${halo},-1.5px 0 0 ${halo},0 1.5px 0 ${halo},0 -1.5px 0 ${halo},1px 1px 0 ${halo},-1px 1px 0 ${halo},1px -1px 0 ${halo},-1px -1px 0 ${halo}`
          : 'none',
      }}
    >
      {text || ' '}
    </div>
  )
}

// ---------- 贴纸图片 ----------

interface StickerImgProps {
  imgId: string
  w?: number
  h?: number
  className?: string
  /** 仅列表传入原图尺寸，详情和画布保持全分辨率。 */
  thumbnail?: ImageSize
}

export function StickerImg({ imgId, w, h, className, thumbnail }: StickerImgProps) {
  const url = useImageUrl(imgId, thumbnail)
  if (!url) return <div className={'sticker-ph ' + (className ?? '')} style={{ width: w, height: h }} />
  return <img className={className} src={url} alt="" draggable={false} style={{ width: w, height: h }} />
}

// ---------- 底部弹层 ----------

export function Sheet({ title, onClose, children }: { title?: string; onClose: () => void; children: ReactNode }) {
  // 自己关（点遮罩 / 返回键）时先播退场动画；父级直接卸载就立刻消失
  const [closing, close] = useClosing(onClose)
  useBack(close)
  return (
    <div className={'sheet-mask' + (closing ? ' closing' : '')} onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="sheet-grip" />
        {title && <div className="sheet-title">{title}</div>}
        {children}
      </div>
    </div>
  )
}

// ---------- 轻提示 ----------

let pushToast: (msg: string) => void = () => {}

export function toast(msg: string) {
  pushToast(msg)
}

export function ToastHost() {
  const [msg, setMsg] = useState<{ text: string; key: number } | null>(null)
  useEffect(() => {
    pushToast = (text) => setMsg({ text, key: Date.now() })
    return () => {
      pushToast = () => {}
    }
  }, [])
  useEffect(() => {
    if (!msg) return
    const t = setTimeout(() => setMsg(null), 2200)
    return () => clearTimeout(t)
  }, [msg])
  return msg ? (
    <div className="toast" key={msg.key}>
      {msg.text}
    </div>
  ) : null
}
