// 点开一张贴纸：贴纸大图与手账便签 tips 近似 50/50 均分展示，支持切换信纸与行内编辑
import { useCallback, useEffect, useRef, useState } from 'react'
import { inferThingFromCustomName, rerollComment } from '../ai/comment'
import type { Category } from '../ai/taxonomy'
import { useBack } from '../lib/backstack'
import { renderStickerCard } from '../lib/card-export'
import type { ViewerPaper } from '../lib/card-export'
import { cnDate, pad2, weekday } from '../lib/dates'
import { useImageUrl } from '../lib/images'
import { shareFile } from '../lib/platform'
import { canvasToBlob } from '../lib/render'
import { TIP_FONT } from '../lib/tipstyle'
import type { StickerItem, StickerMeta } from '../lib/types'
import { toast } from './common'
import { TypeText, cssVars, flash, spin, useClosing, useTilt } from './fx'
import { Icon, MoodIcon, ThingIcon, WeatherIcon } from './icons'
import './viewer.css'

interface Props {
  item: StickerItem
  /** 这张贴纸在贴纸库里的记录（认出来是什么、什么时候拍的）；已从库里删掉就没有 */
  meta?: StickerMeta
  library: StickerMeta[]
  pageDate?: string
  weather?: string
  mood?: string
  recentComments?: string[]
  onChange: (comment: string) => void
  onPinComment?: (comment: string) => void
  onClose: () => void
}

const PAPER_STORAGE_KEY = 'pickday:viewer-paper'

function hapticTap(ms = 10) {
  try {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    navigator.vibrate?.(ms)
  } catch {
    // 忽略不支持触觉反馈的环境
  }
}

function PinSvg() {
  return (
    <svg width={15} height={15} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M14.8 4.2L19.8 9.2L17.4 11.6L16.3 15.8L8.2 7.7L12.4 6.6L14.8 4.2Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M12.2 11.8L4.8 19.2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  )
}

const VIEWER_PAPERS: { key: ViewerPaper; name: string }[] = [
  { key: 'grid', name: '方格暖白' },
  { key: 'line', name: '横线信笺' },
  { key: 'pink', name: '樱花粉笺' },
  { key: 'kraft', name: '牛皮纸签' },
  { key: 'mint', name: '薄荷微风' },
]

function loadSavedPaper(): ViewerPaper {
  try {
    const raw = localStorage.getItem(PAPER_STORAGE_KEY)
    if (raw && VIEWER_PAPERS.some((p) => p.key === raw)) return raw as ViewerPaper
  } catch {
    // 隐私模式或受限容器忽略存储错误
  }
  return 'grid'
}

function quoteFontSize(text: string): string {
  const len = Array.from(text).length
  if (len > 48) return '17px'
  if (len > 24) return '18.5px'
  return '20.5px'
}

export function Viewer({
  item,
  meta,
  library,
  pageDate,
  weather,
  mood,
  recentComments,
  onChange,
  onPinComment,
  onClose,
}: Props) {
  const [closing, triggerClose] = useClosing(onClose, 220)
  const [draft, setDraft] = useState<string | null>(null)
  const [paper, setPaper] = useState<ViewerPaper>(loadSavedPaper)
  const [bouncing, setBouncing] = useState(false)
  const [savingCard, setSavingCard] = useState(false)

  const openedAt = useRef(Date.now())
  const dice = useRef<HTMLSpanElement>(null)
  const specimenRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const bounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stickerUrl = useImageUrl(item.imgId)
  const comment = item.comment ?? ''
  const isBuiltin = item.imgId.startsWith('builtin:')

  const thing = meta?.label
    ? meta.category && meta.category !== 'generic'
      ? { name: meta.label, category: meta.category as Category }
      : inferThingFromCustomName(meta.label, library)
    : null
  const itemName = thing?.name ?? meta?.label ?? '日常小物'
  const at = !isBuiltin && meta?.createdAt ? new Date(meta.createdAt) : null

  useTilt(specimenRef, draft === null)

  useEffect(
    () => () => {
      if (bounceTimer.current) clearTimeout(bounceTimer.current)
    },
    [],
  )

  // 进入编辑态时自动聚焦并将光标落到句尾，切换信笺底色不会意外失焦退出
  const editing = draft !== null
  useEffect(() => {
    if (!editing) return
    const el = inputRef.current
    if (!el) return
    el.focus()
    const end = el.value.length
    el.setSelectionRange(end, end)
  }, [editing])

  const requestClose = useCallback(() => {
    if (draft !== null) {
      const trimmed = draft.trim()
      if (trimmed !== comment) onChange(trimmed)
      setDraft(null)
    }
    triggerClose()
  }, [draft, comment, onChange, triggerClose])

  useBack(requestClose)

  const selectPaper = (next: ViewerPaper) => {
    setPaper(next)
    try {
      localStorage.setItem(PAPER_STORAGE_KEY, next)
    } catch {
      // 忽略存储配额异常
    }
  }

  const startEdit = () => {
    setDraft(comment)
  }

  const cancelEdit = () => {
    setDraft(null)
  }

  const saveEdit = () => {
    if (draft === null) return
    const trimmed = draft.trim()
    if (trimmed !== comment) {
      onChange(trimmed)
      toast('已保存便签')
    }
    setDraft(null)
    flash(cardRef.current)
  }

  const reroll = () => {
    // 评语里的「第几次」「哪一餐」按拍的那一刻与手账页上下文算，排除自身与内置贴纸
    const others = library.filter((s) => s.imgId !== item.imgId && !s.imgId.startsWith('builtin:'))
    const baseText = draft !== null ? draft.trim() || comment : comment
    const next = rerollComment(baseText, {
      thing,
      now: at ?? undefined,
      pageDate,
      weather,
      mood,
      recentComments,
      library: others,
    })
    hapticTap(10)
    onChange(next)
    setDraft(null)
    spin(dice.current)
    flash(cardRef.current)
  }

  const copyTip = async () => {
    const text = comment.trim()
    if (!text) return
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      toast('已复制便签')
    } catch {
      toast('复制失败，请稍后再试')
    }
  }

  const saveCard = async () => {
    if (savingCard) return
    setSavingCard(true)
    try {
      const canvas = await renderStickerCard({
        imgId: item.imgId,
        itemName,
        comment: comment.trim(),
        paper,
        pageDate,
        weather,
        mood,
        capturedAt: at,
      })
      const blob = await canvasToBlob(canvas, 'image/png')
      const safeName = itemName.replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 16) || '贴纸'
      const filename = `拾光单卡-${pageDate ?? 'card'}-${safeName}.png`
      const result = await shareFile(blob, filename, `${itemName} · 拾光单卡`)
      if (result === 'saved') toast('已保存拾光单卡')
    } catch (e) {
      toast(e instanceof Error ? e.message : '单卡生成失败，请稍后再试')
    } finally {
      setSavingCard(false)
    }
  }

  const pinComment = () => {
    const text = comment.trim()
    if (!onPinComment || !text || closing) return
    hapticTap(10)
    onPinComment(text)
    triggerClose()
  }

  const tapSpecimen = (e: React.MouseEvent) => {
    e.stopPropagation()
    hapticTap(10)
    setBouncing(true)
    if (bounceTimer.current) clearTimeout(bounceTimer.current)
    bounceTimer.current = setTimeout(() => setBouncing(false), 280)
  }

  const activePaperName = VIEWER_PAPERS.find((p) => p.key === paper)?.name ?? '方格暖白'
  const dateLabel = pageDate ? cnDate(pageDate) : null
  const weekLabel = pageDate ? weekday(pageDate) : null

  return (
    <div
      className={'sview' + (closing ? ' closing' : '') + (editing ? ' is-editing' : '')}
      onClick={() => Date.now() - openedAt.current > 350 && requestClose()}
    >
      {/* 顶栏：拾光便签语境 + 圆形关闭键 */}
      <header className="sview-top">
        <div className="sview-brand">
          <span className="sview-brand-icon">
            <Icon name="journal" size={14} active />
          </span>
          <span className="sview-brand-title">拾光便签</span>
          {dateLabel && (
            <>
              <i className="sview-brand-sep" />
              <span className="sview-brand-date">
                {dateLabel} {weekLabel}
              </span>
            </>
          )}
        </div>
        <button
          type="button"
          className="sview-close"
          aria-label="关闭"
          onClick={(e) => {
            e.stopPropagation()
            requestClose()
          }}
        >
          <Icon name="close" size={18} />
        </button>
      </header>

      {/* 上半区：放大的贴纸标本展示区（与下方 tips 约 50/50 均分） */}
      <div className="sview-stage">
        <div
          ref={specimenRef}
          className={'sview-specimen' + (bouncing ? ' bouncing' : '')}
          onClick={tapSpecimen}
        >
          <div className="sview-pedestal">
            <i className="sview-pedestal-glint" />
            <i className="sview-pedestal-corner" />
            <div className="sview-float">
              {stickerUrl ? (
                <img
                  className="sview-sticker-img"
                  src={stickerUrl}
                  alt={itemName}
                  draggable={false}
                />
              ) : (
                <div className="sview-sticker-ph" />
              )}
            </div>
          </div>
        </div>

        <div className="sview-pills" onClick={(e) => e.stopPropagation()}>
          <span className="sview-pill sview-pill-name">
            <ThingIcon thing={thing} size={15} />
            {itemName}
          </span>
          {isBuiltin && (
            <span className="sview-pill sview-pill-builtin">
              <i className="sview-pill-dot" />
              内置贴纸
            </span>
          )}
          {at && (
            <span className="sview-pill sview-pill-sub">
              {at.getMonth() + 1}月{at.getDate()}日 {pad2(at.getHours())}:{pad2(at.getMinutes())}
            </span>
          )}
        </div>
      </div>

      {/* 下半区：紧凑精致的手账便签 tips 纸卡（与上方贴纸约 50/50 均分） */}
      <div className={'sview-stack sview-paper-' + paper} onClick={(e) => e.stopPropagation()}>
        <i className="sview-card-back" aria-hidden="true" />
        <span className="sview-washi-wrap" aria-hidden="true">
          <i className="sview-washi" />
        </span>

        <section ref={cardRef} className="sview-card" aria-label="贴纸便签评语">
          {/* 信笺抬头：左标题与纸张切换点，右邮戳日期/天气/心情印章 */}
          <div className="sview-card-head">
            <div className="sview-head-left">
              <div className="sview-kicker">
                <span className="sview-kicker-badge">TIPS</span>
                <span aria-hidden="true">·</span>
                <span>今日拾光注脚</span>
              </div>
              <div className="sview-swatches" role="radiogroup" aria-label="切换便签信纸">
                {VIEWER_PAPERS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    role="radio"
                    aria-checked={paper === p.key}
                    aria-label={p.name}
                    title={p.name}
                    className={'sview-swatch sview-swatch-' + p.key + (paper === p.key ? ' on' : '')}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => selectPaper(p.key)}
                  />
                ))}
                <span className="sview-paper-label">{activePaperName}</span>
              </div>
            </div>

            {(dateLabel || weather || mood) && (
              <div className="sview-stamp" aria-label="手账页印章">
                {dateLabel && (
                  <div className="sview-stamp-date">
                    <b>{dateLabel}</b>
                    {weekLabel && <small>{weekLabel}</small>}
                  </div>
                )}
                {(weather || mood) && (
                  <div className="sview-stamp-icons">
                    {weather && <WeatherIcon value={weather} size={18} />}
                    {mood && <MoodIcon value={mood} size={18} />}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 信笺正文区：超大引号手写体展示 / 无缝行内编辑 */}
          <div className="sview-body">
            {draft !== null ? (
              <div className="sview-edit-box">
                <textarea
                  ref={inputRef}
                  className="sview-textarea"
                  style={{ fontFamily: TIP_FONT }}
                  rows={4}
                  maxLength={100}
                  placeholder="记一句此刻的心情或小注脚…"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      cancelEdit()
                    } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault()
                      saveEdit()
                    }
                  }}
                />
                <div className="sview-edit-bar">
                  <span className={'sview-counter' + (draft.length >= 90 ? ' sview-counter-near' : '')}>
                    {draft.length}/100
                  </span>
                  <div className="sview-edit-btns">
                    <button
                      type="button"
                      className="sview-pill-btn"
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={reroll}
                      title="随机换一句"
                    >
                      <span className="sview-dice" ref={dice}>
                        <Icon name="dice" size={15} />
                      </span>
                      换一句
                    </button>
                    <button type="button" className="sview-pill-btn" onClick={cancelEdit}>
                      取消
                    </button>
                    <button type="button" className="sview-pill-btn sview-pill-btn-primary" onClick={saveEdit}>
                      <Icon name="check" size={15} />
                      保存
                    </button>
                  </div>
                </div>
              </div>
            ) : comment ? (
              <div
                className="sview-quote-frame"
                style={{ fontFamily: TIP_FONT, ...cssVars({ '--quote-size': quoteFontSize(comment) }) }}
                onClick={startEdit}
              >
                <span className="sview-qmark sview-qmark-open" aria-hidden="true">
                  “
                </span>
                <p className="sview-quote">
                  <TypeText text={comment} />
                </p>
                <span className="sview-qmark sview-qmark-close" aria-hidden="true">
                  ”
                </span>
                <div className="sview-ornament" aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M8 1.5L9.65 6.35L14.5 8L9.65 9.65L8 14.5L6.35 9.65L1.5 8L6.35 6.35L8 1.5Z"
                      fill="currentColor"
                      fillOpacity="0.45"
                      stroke="currentColor"
                      strokeWidth="1.1"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="sview-empty-prompt"
                style={{ fontFamily: TIP_FONT }}
                onClick={startEdit}
              >
                <span className="sview-empty-icon">
                  <Icon name="edit" size={18} />
                </span>
                <span className="sview-empty-text">还没有写下 tips，点这里记一句今日心情…</span>
              </button>
            )}
          </div>

          {/* 纸卡底部操作栏：换一句 / 改一改 / 复制 / 贴页内(可选) / 存单卡（浏览态显示） */}
          {!editing && (
            <div className="sview-toolbar">
              <button
                type="button"
                className="sview-action sview-action-accent"
                onPointerDown={(e) => e.preventDefault()}
                onClick={reroll}
              >
                <span className="sview-dice" ref={dice}>
                  <Icon name="dice" size={16} />
                </span>
                换一句
              </button>
              <button type="button" className="sview-action" onClick={startEdit}>
                <Icon name="edit" size={15} />
                改一改
              </button>
              <button
                type="button"
                className="sview-action"
                disabled={!comment.trim()}
                onClick={() => void copyTip()}
              >
                <Icon name="copy" size={15} />
                复制
              </button>
              {onPinComment && comment.trim() && (
                <button type="button" className="sview-action" onClick={pinComment}>
                  <PinSvg />
                  贴页内
                </button>
              )}
              <button
                type="button"
                className="sview-action sview-action-save"
                disabled={savingCard}
                aria-busy={savingCard}
                onClick={() => void saveCard()}
              >
                {savingCard ? <span className="sview-spinner" aria-hidden="true" /> : <Icon name="download" size={15} />}
                {savingCard ? '生成中' : '存单卡'}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
