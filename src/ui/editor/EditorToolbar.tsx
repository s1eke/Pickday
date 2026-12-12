// 编辑页顶栏、底部主/选中工具栏与一键排版弹窗
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { cnDate, dateKey, parseKey, weekday } from '../../lib/dates'
import type { Item, StickerItem } from '../../lib/types'
import { useBack } from '../../lib/backstack'
import { Sheet } from '../common'
import { Icon } from '../icons'
import { LAYOUT_PRESETS } from './auto-layout'
import type { LayoutPreset } from './auto-layout'

function shiftDate(key: string, deltaDays: number): string {
  const d = parseKey(key)
  d.setDate(d.getDate() + deltaDays)
  return dateKey(d)
}

export function LockIcon({ locked, size = 20 }: { locked: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="5"
        y="10.5"
        width="14"
        height="10"
        rx="2.8"
        fill="currentColor"
        fillOpacity={locked ? 0.24 : 0.12}
        stroke="currentColor"
        strokeWidth={1.85}
        strokeLinejoin="round"
      />
      {locked ? (
        <path
          d="M8.5 10.5V7.5C8.5 5.57 10.07 4 12 4C13.93 4 15.5 5.57 15.5 7.5V10.5"
          stroke="currentColor"
          strokeWidth={1.85}
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M8.5 10.5V7.5C8.5 5.57 10.07 4 12 4C13.45 4 14.7 4.88 15.22 6.14"
          stroke="currentColor"
          strokeWidth={1.85}
          strokeLinecap="round"
        />
      )}
      <circle cx="12" cy="15.3" r="1.4" fill="currentColor" />
    </svg>
  )
}

function LayoutIcon({ size = 21 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="3.8"
        y="4.2"
        width="7.4"
        height="9.4"
        rx="2"
        fill="currentColor"
        fillOpacity={0.18}
        stroke="currentColor"
        strokeWidth={1.8}
      />
      <rect
        x="13.2"
        y="4.2"
        width="7"
        height="5.2"
        rx="1.8"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="currentColor"
        strokeWidth={1.8}
      />
      <rect
        x="13.2"
        y="11.6"
        width="7"
        height="8.2"
        rx="1.8"
        fill="currentColor"
        fillOpacity={0.18}
        stroke="currentColor"
        strokeWidth={1.8}
      />
      <rect
        x="3.8"
        y="15.8"
        width="7.4"
        height="4"
        rx="1.6"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="currentColor"
        strokeWidth={1.8}
      />
    </svg>
  )
}

function ReaderBookIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3.5 6.2C3.5 5.2 4.3 4.5 5.3 4.5H9.2C10.7 4.5 12 5.6 12 7.1V19.2C12 18.2 11 17.5 9.8 17.5H5.2C4.2 17.5 3.5 16.8 3.5 15.8V6.2Z"
        fill="currentColor"
        fillOpacity={0.14}
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <path
        d="M20.5 6.2C20.5 5.2 19.7 4.5 18.7 4.5H14.8C13.3 4.5 12 5.6 12 7.1V19.2C12 18.2 13 17.5 14.2 17.5H18.8C19.8 17.5 20.5 16.8 20.5 15.8V6.2Z"
        fill="currentColor"
        fillOpacity={0.22}
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
    </svg>
  )
}

function DateCaretIcon({ size = 11 }: { size?: number }) {
  return (
    <svg className="tb-date-caret" width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M2.75 4.5L6 7.75L9.25 4.5" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function MoreIcon({ size = 21 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="5.5" cy="12" r="1.85" fill="currentColor" />
      <circle cx="12" cy="12" r="1.85" fill="currentColor" />
      <circle cx="18.5" cy="12" r="1.85" fill="currentColor" />
    </svg>
  )
}

export function Tool({
  icon,
  label,
  onClick,
  primary,
  active,
  danger,
  disabled,
  ariaLabel,
  ariaExpanded,
}: {
  icon: ReactNode
  label: string
  onClick: () => void
  primary?: boolean
  active?: boolean
  danger?: boolean
  disabled?: boolean
  ariaLabel?: string
  ariaExpanded?: boolean
}) {
  return (
    <button
      type="button"
      className={
        'tool' +
        (primary ? ' primary' : '') +
        (active ? ' active' : '') +
        (danger ? ' danger' : '')
      }
      disabled={disabled}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      onClick={onClick}
    >
      <span>{icon}</span>
      {label}
    </button>
  )
}

export interface EditorTopbarProps {
  date: string
  canUndo: boolean
  canRedo: boolean
  canExport: boolean
  exporting: boolean
  onBack: () => void
  onSwitchDate?: (date: string) => void
  onOpenDatePicker?: () => void
  onOpenReader?: (date: string) => void
  onUndo: () => void
  onRedo: () => void
  onExport: () => void
}

export function EditorTopbar({
  date,
  canUndo,
  canRedo,
  canExport,
  exporting,
  onBack,
  onSwitchDate,
  onOpenDatePicker,
  onOpenReader,
  onUndo,
  onRedo,
  onExport,
}: EditorTopbarProps) {
  const today = dateKey()
  const isAtOrAfterToday = date >= today

  return (
    <header className="topbar">
      <button className="tb-btn tb-back" onClick={onBack} aria-label="返回">
        <Icon name="chevron-left" size={18} />
        <span className="tb-back-label">返回</span>
      </button>

      <div className="tb-date-nav">
        {onSwitchDate && (
          <button
            type="button"
            className="tb-day-step"
            onClick={() => onSwitchDate(shiftDate(date, -1))}
            aria-label="前一天"
            title="前一天"
          >
            <Icon name="chevron-left" size={15} />
          </button>
        )}

        {onSwitchDate && onOpenDatePicker ? (
          <button
            type="button"
            className="tb-title tb-date-jump"
            onClick={onOpenDatePicker}
            aria-label="选择手账日期"
            title="点击快速切换日期"
          >
            <span className="tb-date-text">
              {cnDate(date)} <small>{weekday(date)}</small>
            </span>
            <DateCaretIcon size={11} />
          </button>
        ) : (
          <div className="tb-title">
            {cnDate(date)} <small>{weekday(date)}</small>
          </div>
        )}

        {onSwitchDate && (
          <button
            type="button"
            className="tb-day-step"
            disabled={isAtOrAfterToday}
            onClick={() => {
              const next = shiftDate(date, 1)
              if (next <= today) onSwitchDate(next)
            }}
            aria-label="后一天"
            title={isAtOrAfterToday ? '已是今天' : '后一天'}
          >
            <Icon name="chevron-right" size={15} />
          </button>
        )}
      </div>

      <div className="tb-actions">
        <button className="tb-icon" disabled={!canUndo} onClick={onUndo} aria-label="撤销">
          <Icon name="undo" size={19} />
        </button>
        <button className="tb-icon" disabled={!canRedo} onClick={onRedo} aria-label="重做">
          <Icon name="redo" size={19} />
        </button>
        {onOpenReader && (
          <button
            className="tb-icon tb-reader-btn"
            onClick={() => onOpenReader(date)}
            aria-label="翻阅"
            title="翻阅手账"
          >
            <ReaderBookIcon size={18} />
          </button>
        )}
        <button className="tb-btn accent" disabled={!canExport || exporting} onClick={onExport}>
          {exporting ? (
            '…'
          ) : (
            <>
              <Icon name="share" size={14} />
              分享
            </>
          )}
        </button>
      </div>
    </header>
  )
}

export interface EditorSelectedBarProps {
  selected: Exclude<Item, { kind: 'stroke' }>
  isDeco: boolean
  canPinComment: boolean
  onEditTip: () => void
  onViewSticker: () => void
  onRemake?: () => void
  onPinComment: (st: StickerItem) => void
  onToggleLock: () => void
  onToggleFlipX: () => void
  onReorder: (dir: 1 | -1) => void
  onDuplicate: () => void
  onRemove: () => void
  onDone: () => void
}

export function EditorSelectedBar({
  selected,
  isDeco,
  canPinComment,
  onEditTip,
  onViewSticker,
  onRemake,
  onPinComment,
  onToggleLock,
  onToggleFlipX,
  onReorder,
  onDuplicate,
  onRemove,
  onDone,
}: EditorSelectedBarProps) {
  const locked = Boolean(selected.locked)
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    setMoreOpen(false)
  }, [selected.id])

  useEffect(() => {
    if (!moreOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [moreOpen])

  const showPinPrimary = canPinComment && selected.kind === 'sticker'
  const showFlipInMore = selected.kind === 'sticker' && !isDeco

  const runPrimary = (fn: () => void) => () => {
    setMoreOpen(false)
    fn()
  }

  return (
    <div className="selected-bar-wrap" key="selected">
      {moreOpen && (
        <>
          <div
            className="selected-more-backdrop"
            aria-hidden="true"
            onClick={() => setMoreOpen(false)}
          />
          <div className="selected-more-pop" role="menu" aria-label="更多元素操作">
            {onRemake && (
              <button type="button" role="menuitem" className="selected-more-item" disabled={locked} onClick={runPrimary(onRemake)}>
                <span><Icon name="scissors" size={20} /></span>
                重新制作
              </button>
            )}
            {showFlipInMore && (
              <button
                type="button"
                role="menuitem"
                className={'selected-more-item' + (selected.flipX ? ' active' : '')}
                disabled={locked}
                onClick={onToggleFlipX}
              >
                <span>
                  <Icon name="flip-h" size={20} active={Boolean(selected.flipX)} />
                </span>
                翻转
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              className="selected-more-item"
              disabled={locked}
              onClick={() => onReorder(1)}
            >
              <span>
                <Icon name="layer-up" size={20} />
              </span>
              上移
            </button>

            <button
              type="button"
              role="menuitem"
              className="selected-more-item"
              disabled={locked}
              onClick={() => onReorder(-1)}
            >
              <span>
                <Icon name="layer-down" size={20} />
              </span>
              下移
            </button>

            {showPinPrimary && (
              <button
                type="button"
                role="menuitem"
                className="selected-more-item"
                onClick={() => {
                  setMoreOpen(false)
                  onDuplicate()
                }}
              >
                <span>
                  <Icon name="copy" size={20} />
                </span>
                复制
              </button>
            )}
          </div>
        </>
      )}

      <nav className="toolbar selected-bar" aria-label="选中元素操作栏">
        {selected.kind === 'tip' ? (
          <Tool
            icon={<Icon name="edit" size={20} />}
            label="编辑"
            disabled={locked}
            onClick={runPrimary(onEditTip)}
          />
        ) : !isDeco ? (
          <Tool icon={<Icon name="search" size={20} />} label="查看" onClick={runPrimary(onViewSticker)} />
        ) : (
          <Tool
            icon={<Icon name="flip-h" size={20} active={Boolean(selected.flipX)} />}
            label="翻转"
            active={Boolean(selected.flipX)}
            disabled={locked}
            onClick={runPrimary(onToggleFlipX)}
          />
        )}

        {showPinPrimary ? (
          <Tool
            icon={<Icon name="pin" size={20} />}
            label="贴评语"
            ariaLabel="评语贴页"
            onClick={runPrimary(() => onPinComment(selected))}
          />
        ) : (
          <Tool icon={<Icon name="copy" size={20} />} label="复制" onClick={runPrimary(onDuplicate)} />
        )}

        <Tool
          icon={<LockIcon locked={locked} size={19} />}
          label={locked ? '解锁' : '锁定'}
          active={locked}
          onClick={runPrimary(onToggleLock)}
        />

        <Tool
          icon={<MoreIcon size={20} />}
          label="更多"
          active={moreOpen}
          ariaExpanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
        />

        <Tool
          icon={<Icon name="trash" size={20} />}
          label="删除"
          danger
          disabled={locked}
          onClick={runPrimary(onRemove)}
        />

        <Tool icon={<Icon name="check" size={20} />} label="完成" onClick={runPrimary(onDone)} />
      </nav>
    </div>
  )
}

export interface EditorMainBarProps {
  onTakePhoto: (source: 'camera' | 'album') => void
  onOpenLibrary: () => void
  onAddText: () => void
  onEnterDraw: () => void
  onOpenLayout: () => void
  onOpenPaper: () => void
  onOpenMood: () => void
  onGenerateSummary: () => void
}

export function EditorMainBar({
  onTakePhoto,
  onOpenLibrary,
  onAddText,
  onEnterDraw,
  onOpenLayout,
  onOpenPaper,
  onOpenMood,
  onGenerateSummary,
}: EditorMainBarProps) {
  const [more, setMore] = useState(false)
  const choose = (fn: () => void) => () => {
    setMore(false)
    fn()
  }
  return (
    <>
      <nav className="toolbar main-bar" key="main">
        <Tool icon={<Icon name="camera" size={20} />} label="拍照" primary onClick={() => onTakePhoto('camera')} />
        <Tool icon={<Icon name="album" size={20} />} label="相册" onClick={() => onTakePhoto('album')} />
        <Tool icon={<Icon name="stickers" size={20} />} label="贴纸" onClick={onOpenLibrary} />
        <Tool icon={<Icon name="text" size={20} />} label="文字" onClick={onAddText} />
        <Tool icon={<LayoutIcon size={20} />} label="排版" onClick={onOpenLayout} />
        <Tool icon={<MoreIcon size={20} />} label="更多" onClick={() => setMore(true)} />
      </nav>
      {more && (
        <Sheet title="装点手账" onClose={() => setMore(false)}>
          <div className="page-tools">
            <Tool icon={<Icon name="pen" size={23} />} label="画笔" onClick={choose(onEnterDraw)} />
            <Tool icon={<Icon name="paper" size={23} />} label="纸张" onClick={choose(onOpenPaper)} />
            <Tool icon={<Icon name="mood" size={23} />} label="天气与心情" onClick={choose(onOpenMood)} />
            <Tool icon={<Icon name="sparkles" size={23} />} label="今日小结" onClick={choose(onGenerateSummary)} />
          </div>
        </Sheet>
      )}
    </>
  )
}

function LayoutPresetPreview({ preset }: { preset: LayoutPreset }) {
  switch (preset) {
    case 'scatter':
      return (
        <svg className="layout-thumb" viewBox="0 0 48 64" fill="none" aria-hidden="true">
          <rect x="6" y="10" width="18" height="20" rx="2.5" transform="rotate(-7 15 20)" fill="#f6c7b4" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="24" y="14" width="17" height="19" rx="2.5" transform="rotate(6 32.5 23.5)" fill="#fae0a0" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="9" y="36" width="17" height="19" rx="2.5" transform="rotate(5 17.5 45.5)" fill="#b9e2d8" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="25" y="38" width="16" height="18" rx="2.5" transform="rotate(-8 33 47)" fill="#c9dcf5" stroke="#7d6756" strokeWidth="1.2" />
        </svg>
      )
    case 'magazine':
      return (
        <svg className="layout-thumb" viewBox="0 0 48 64" fill="none" aria-hidden="true">
          <rect x="5" y="10" width="23" height="27" rx="2.5" transform="rotate(-2 16.5 23.5)" fill="#f6c7b4" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="31" y="10" width="12" height="13" rx="2" fill="#fae0a0" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="31" y="26" width="12" height="13" rx="2" fill="#b9e2d8" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="7" y="42" width="22" height="15" rx="2.2" fill="#c9dcf5" stroke="#7d6756" strokeWidth="1.2" />
          <path d="M32 46H42M32 51H40" stroke="#b0967f" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )
    case 'timeline':
      return (
        <svg className="layout-thumb" viewBox="0 0 48 64" fill="none" aria-hidden="true">
          <path d="M24 9V56" stroke="#d9c4ad" strokeWidth="1.3" strokeDasharray="2.5 2.5" strokeLinecap="round" />
          <rect x="6" y="10" width="16" height="13" rx="2.2" transform="rotate(-4 14 16.5)" fill="#f6c7b4" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="26" y="25" width="16" height="13" rx="2.2" transform="rotate(4 34 31.5)" fill="#fae0a0" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="6" y="41" width="16" height="13" rx="2.2" transform="rotate(-4 14 47.5)" fill="#b9e2d8" stroke="#7d6756" strokeWidth="1.2" />
        </svg>
      )
    case 'grid':
      return (
        <svg className="layout-thumb" viewBox="0 0 48 64" fill="none" aria-hidden="true">
          <rect x="6" y="11" width="16.5" height="20" rx="2.2" fill="#f6c7b4" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="25.5" y="11" width="16.5" height="20" rx="2.2" fill="#fae0a0" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="6" y="35" width="16.5" height="20" rx="2.2" fill="#b9e2d8" stroke="#7d6756" strokeWidth="1.2" />
          <rect x="25.5" y="35" width="16.5" height="20" rx="2.2" fill="#c9dcf5" stroke="#7d6756" strokeWidth="1.2" />
        </svg>
      )
  }
}

export interface LayoutSheetProps {
  hasLayoutTarget: boolean
  hasLockedItems: boolean
  lastPreset: LayoutPreset | null
  canUndo: boolean
  onApplyPreset: (preset: LayoutPreset) => void
  onConfirm: () => void
  onUndo: () => void
  onClose: () => void
}

export function LayoutSheet({
  hasLayoutTarget,
  hasLockedItems,
  lastPreset,
  canUndo,
  onApplyPreset,
  onConfirm,
  onUndo,
  onClose,
}: LayoutSheetProps) {
  useBack(onClose)
  return (
    <section className="layout-dock" aria-label="一键排版">
      <div className="layout-preset-grid">
        {LAYOUT_PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            className={'layout-preset-card' + (lastPreset === p.key ? ' on' : '')}
            disabled={!hasLayoutTarget}
            onClick={() => onApplyPreset(p.key)}
          >
            <LayoutPresetPreview preset={p.key} />
            <b>{p.name}</b>
            <span>{p.desc}</span>
          </button>
        ))}
      </div>

      {!hasLayoutTarget ? (
        <p className="layout-note">先往纸上贴几张贴纸，就能一键切换不同拼贴构图啦</p>
      ) : hasLockedItems ? (
        <p className="layout-note">已锁定的元素与手绘涂鸦会保持原位不动</p>
      ) : null}

      <div className="layout-sheet-foot">
        <button type="button" className="btn small" onClick={onClose}>取消</button>
        <button type="button" className="btn small ghost-outline" disabled={!canUndo} onClick={onUndo}>
          <Icon name="undo" size={14} />
          撤销排版
        </button>
        <button type="button" className="btn small primary-pill" onClick={onConfirm}>
          完成
        </button>
      </div>
    </section>
  )
}
