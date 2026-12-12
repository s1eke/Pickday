// 只读翻页手账本模式（FlipbookReader）：实体纸质本感浏览、横滑/键盘翻页、点贴纸查看便签评语
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBack } from '../lib/backstack'
import { isBuiltinId } from '../lib/builtins'
import { cnDate, weekday } from '../lib/dates'
import { hapticLight } from '../lib/haptics'
import { strokePathD } from '../lib/render'
import { PAPERS, TIP_FONT, paperCss } from '../lib/tipstyle'
import { PAGE_H, PAGE_W } from '../lib/types'
import type { Page, StickerItem, StickerMeta, StrokeItem } from '../lib/types'
import { Viewer } from './Viewer'
import { StickerImg, TipView, toast } from './common'
import { useClosing } from './fx'
import './flipbook.css'
import { Icon, MoodIcon, WeatherIcon } from './icons'

export interface FlipbookReaderProps {
  pages: Page[]
  library: StickerMeta[]
  initialDate?: string
  onEditPage: (date: string) => void
  onUpdateComment?: (date: string, itemId: string, comment: string, source?: 'user' | 'auto') => Promise<void>
  onClose: () => void
}

function isBackStroke(it: Page['items'][number]): boolean {
  return it.kind === 'stroke' && (it as { layer?: string }).layer === 'back'
}

function renderStrokeSvg(it: StrokeItem) {
  const hasTransform = it.x !== 0 || it.y !== 0 || it.rot !== 0 || it.scale !== 1
  return (
    <svg
      key={it.id}
      className="fb-stroke"
      viewBox={`0 0 ${PAGE_W} ${PAGE_H}`}
      width={PAGE_W}
      height={PAGE_H}
      aria-hidden="true"
    >
      <g transform={hasTransform ? `translate(${it.x} ${it.y}) rotate(${it.rot}) scale(${it.scale})` : undefined}>
        <path
          d={strokePathD(it.points)}
          fill="none"
          stroke={it.color}
          strokeWidth={it.width}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={it.pen === 'highlighter' ? 0.36 : 0.92}
        />
      </g>
    </svg>
  )
}

function shortDate(date: string): string {
  const [, m, d] = date.split('-')
  return `${Number(m)}/${Number(d)}`
}

export function FlipbookReader({
  pages,
  library,
  initialDate,
  onEditPage,
  onUpdateComment,
  onClose,
}: FlipbookReaderProps) {
  const [closing, triggerClose] = useClosing(onClose, 180)
  useBack(triggerClose)

  // 按日期从旧到新排成实体手账本顺序；默认翻到指定日期或最新一页
  const sortedPages = useMemo(
    () => [...pages].sort((a, b) => a.date.localeCompare(b.date)),
    [pages],
  )

  const [index, setIndex] = useState<number>(() => {
    if (sortedPages.length === 0) return 0
    if (initialDate) {
      const found = sortedPages.findIndex((p) => p.date === initialDate)
      if (found >= 0) return found
    }
    return sortedPages.length - 1
  })

  // 当页面列表长度变化时保持索引合法
  useEffect(() => {
    if (sortedPages.length === 0) return
    setIndex((cur) => Math.max(0, Math.min(cur, sortedPages.length - 1)))
  }, [sortedPages.length])

  // 翻页动画方向与递增 key
  const [flipAnim, setFlipAnim] = useState<{ dir: '' | 'next' | 'prev'; seq: number }>({ dir: '', seq: 0 })
  // 贴纸评语乐观更新表（在 Viewer 里改评语或换一句时立即反映；外部 pages 刷新后自动对齐持久态）
  const [commentOverrides, setCommentOverrides] = useState<Record<string, string>>({})
  const [viewingId, setViewingId] = useState<string | null>(null)

  useEffect(() => {
    setCommentOverrides({})
  }, [pages])

  const currentPage = sortedPages[index] ?? null
  const total = sortedPages.length

  const libById = useMemo(() => {
    const map = new Map<string, StickerMeta>()
    for (const m of library) {
      if (m?.imgId) map.set(m.imgId, m)
    }
    return map
  }, [library])

  const isDecoItem = useCallback(
    (item: StickerItem) => {
      if (item.decorative || isBuiltinId(item.imgId)) return true
      const meta = libById.get(item.imgId)
      return Boolean(meta?.decorative || meta?.builtin)
    },
    [libById],
  )

  const goTo = useCallback(
    (nextIndex: number, dir?: 'next' | 'prev') => {
      if (total === 0) return
      const clamped = Math.max(0, Math.min(nextIndex, total - 1))
      if (clamped === index) return
      const resolvedDir = dir ?? (clamped > index ? 'next' : 'prev')
      setViewingId(null)
      setIndex(clamped)
      setFlipAnim((prev) => ({ dir: resolvedDir, seq: prev.seq + 1 }))
      hapticLight()
    },
    [index, total],
  )

  // 键盘左右方向键翻页（Viewer 打开或输入框聚焦时禁用）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewingId) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goTo(index - 1, 'prev')
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        goTo(index + 1, 'next')
      } else if (e.key === 'Escape') {
        e.preventDefault()
        triggerClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goTo, index, viewingId, triggerClose])

  // 舞台自适应缩放
  const viewportRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.85)
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const measure = () => {
      const rect = el.getBoundingClientRect()
      const availW = Math.max(120, rect.width - 36)
      const availH = Math.max(180, rect.height - 20)
      const next = Math.min(availW / PAGE_W, availH / PAGE_H, 1.25)
      setScale(Math.max(0.4, next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 横向滑动翻页 + 轻点非装饰贴纸打开 Viewer
  const [dragX, setDragX] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const swipeRef = useRef<{
    id: number
    startX: number
    startY: number
    startT: number
    mode: 'pending' | 'swipe' | 'scroll'
    stickerId: string | null
  } | null>(null)

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || total === 0) return
    const stickerEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-sticker-id]')
    swipeRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startT: performance.now(),
      mode: 'pending',
      stickerId: stickerEl?.dataset.stickerId ?? null,
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = swipeRef.current
    if (!s || s.id !== e.pointerId) return
    const dx = e.clientX - s.startX
    const dy = e.clientY - s.startY

    if (s.mode === 'pending') {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        s.mode = 'swipe'
        setIsDragging(true)
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // 忽略部分环境下的 capture 异常
        }
      } else if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        s.mode = 'scroll'
        return
      } else {
        return
      }
    }

    if (s.mode === 'swipe') {
      const atLeftEdge = index === 0 && dx > 0
      const atRightEdge = index === total - 1 && dx < 0
      const damped = atLeftEdge || atRightEdge ? dx * 0.26 : dx * 0.82
      setDragX(Math.max(-140, Math.min(140, damped)))
    }
  }

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const s = swipeRef.current
    if (!s || s.id !== e.pointerId) return
    swipeRef.current = null

    const dx = e.clientX - s.startX
    const dy = e.clientY - s.startY
    const dt = Math.max(1, performance.now() - s.startT)
    const vx = dx / dt

    if (s.mode === 'swipe') {
      setIsDragging(false)
      setDragX(0)
      if (!cancelled) {
        if ((dx > 46 || (dx > 22 && vx > 0.35)) && index > 0) {
          goTo(index - 1, 'prev')
        } else if ((dx < -46 || (dx < -22 && vx < -0.35)) && index < total - 1) {
          goTo(index + 1, 'next')
        }
      }
      return
    }

    if (!cancelled && s.mode === 'pending' && s.stickerId && Math.hypot(dx, dy) < 10) {
      setViewingId(s.stickerId)
    }
  }

  // 当前查看的贴纸及其上下文评语
  const viewedSticker = useMemo<StickerItem | null>(() => {
    if (!viewingId || !currentPage) return null
    const found = currentPage.items.find((it) => it.id === viewingId)
    if (!found || found.kind !== 'sticker' || isDecoItem(found)) return null
    const overrideKey = `${currentPage.date}:${found.id}`
    if (overrideKey in commentOverrides) {
      return { ...found, comment: commentOverrides[overrideKey] }
    }
    return found
  }, [viewingId, currentPage, isDecoItem, commentOverrides])

  const recentComments = useMemo(() => {
    const out: string[] = []
    const push = (c?: string) => {
      const t = c?.trim()
      if (t && !out.includes(t)) out.push(t)
    }
    if (currentPage) {
      for (let i = currentPage.items.length - 1; i >= 0; i--) {
        const it = currentPage.items[i]
        if (it.kind === 'sticker') push(it.comment)
      }
    }
    for (let i = sortedPages.length - 1; i >= 0; i--) {
      const p = sortedPages[i]
      if (p.date === currentPage?.date) continue
      for (let j = p.items.length - 1; j >= 0; j--) {
        const it = p.items[j]
        if (it.kind === 'sticker') push(it.comment)
        if (out.length >= 16) return out
      }
    }
    return out.slice(0, 16)
  }, [currentPage, sortedPages])

  const handleViewerCommentChange = useCallback(
    (comment: string, source?: 'user' | 'auto') => {
      if (!onUpdateComment || !currentPage || !viewedSticker) return
      const key = `${currentPage.date}:${viewedSticker.id}`
      setCommentOverrides((prev) => ({ ...prev, [key]: comment }))
      void onUpdateComment(currentPage.date, viewedSticker.id, comment, source).catch(() => {
        setCommentOverrides((prev) => {
          if (prev[key] !== comment) return prev
          const next = { ...prev }
          delete next[key]
          return next
        })
        toast('未能保存评语，请重试')
      })
    },
    [onUpdateComment, currentPage, viewedSticker],
  )

  const currentYear = String(new Date().getFullYear())
  const titleDate = currentPage
    ? currentPage.date.startsWith(currentYear)
      ? cnDate(currentPage.date)
      : `${currentPage.date.slice(0, 4)}年${cnDate(currentPage.date)}`
    : '手账本'

  const ink = (PAPERS[currentPage?.paper ?? 'grid'] ?? PAPERS.grid).ink
  const backStrokes = currentPage
    ? currentPage.items.filter((it): it is StrokeItem => it.kind === 'stroke' && isBackStroke(it))
    : []
  const mainItems = currentPage ? currentPage.items.filter((it) => !isBackStroke(it)) : []
  const hasTappableSticker = currentPage
    ? currentPage.items.some((it) => it.kind === 'sticker' && !isDecoItem(it))
    : false

  return (
    <div className={'flipbook' + (closing ? ' closing' : '')} role="dialog" aria-label="翻阅手账本">
      <header className="fb-topbar">
        <button type="button" className="fb-back" onClick={triggerClose} aria-label="关闭翻阅模式">
          <Icon name="chevron-left" size={19} />
          返回
        </button>

        <div className="fb-title">
          <span className="fb-title-main">
            {titleDate}
            {currentPage && <small>{weekday(currentPage.date)}</small>}
          </span>
        </div>

        {currentPage ? (
          <button
            type="button"
            className="fb-edit-btn"
            onClick={() => onEditPage(currentPage.date)}
          >
            <Icon name="edit" size={14} />
            编辑这页
          </button>
        ) : (
          <span style={{ width: 64 }} />
        )}
      </header>

      {!currentPage ? (
        <div className="fb-empty-state">
          <Icon name="journal" size={42} />
          <p>还没有记录下来的手账页</p>
          <button type="button" className="btn primary" onClick={triggerClose}>
            回到首页
          </button>
        </div>
      ) : (
        <>
          <div
            ref={viewportRef}
            className="fb-viewport"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => finishPointer(e, false)}
            onPointerCancel={(e) => finishPointer(e, true)}
          >
            <div
              key={`${currentPage.date}-${flipAnim.seq}`}
              className={
                'fb-book-shell' +
                (isDragging ? ' dragging' : '') +
                (!isDragging && flipAnim.dir ? ` flip-${flipAnim.dir}` : '')
              }
              style={
                dragX !== 0
                  ? { transform: `translateX(${dragX}px) rotate(${(dragX * 0.025).toFixed(2)}deg)` }
                  : undefined
              }
            >
              <div className="fb-paper-stack">
                <div
                  className="fb-stage-box"
                  style={{ width: Math.round(PAGE_W * scale), height: Math.round(PAGE_H * scale) }}
                >
                  <div className="fb-spine" aria-hidden="true" />
                  <div
                    className="fb-stage"
                    style={{
                      width: PAGE_W,
                      height: PAGE_H,
                      transform: `scale(${scale})`,
                      ...paperCss(currentPage.paper),
                    }}
                  >
                    <div className="page-head fb-page-head" style={{ color: ink, fontFamily: TIP_FONT }}>
                      <div className="ph-left">
                        <span className="ph-date">{cnDate(currentPage.date)}</span>
                        <span className="ph-week">{weekday(currentPage.date)}</span>
                      </div>
                      {(currentPage.weather !== 'unknown' || currentPage.mood !== 'unknown') && (
                        <div className="ph-mood" aria-label="天气与心情">
                          {currentPage.weather !== 'unknown' && <WeatherIcon value={currentPage.weather} size={20} />}
                          {currentPage.mood !== 'unknown' && <MoodIcon value={currentPage.mood} size={20} />}
                        </div>
                      )}
                      <i style={{ borderColor: ink }} />
                    </div>

                    {currentPage.items.length === 0 && (
                      <div className="fb-stage-empty" style={{ color: ink }}>
                        <Icon name="journal" size={38} />
                        <span>这一页暂时留白</span>
                      </div>
                    )}

                    {/* 置底笔触层（兼容 v0.2 layer: 'back'） */}
                    {backStrokes.map(renderStrokeSvg)}

                    {/* 贴纸、文字便签与前景笔触按原层级渲染 */}
                    {mainItems.map((it) => {
                      if (it.kind === 'stroke') {
                        return renderStrokeSvg(it)
                      }
                      const tappable = it.kind === 'sticker' && !isDecoItem(it)
                      return (
                        <div
                          key={it.id}
                          data-sticker-id={tappable ? it.id : undefined}
                          className={'fb-item ' + it.kind + (tappable ? ' tappable' : '')}
                          style={{
                            left: it.x,
                            top: it.y,
                            transform: `translate(-50%,-50%) rotate(${it.rot}deg) scale(${it.scale})`,
                          }}
                        >
                          <div className="fb-item-inner">
                            {it.kind === 'sticker' ? (
                              <StickerImg
                                imgId={it.imgId}
                                w={it.w}
                                h={it.h}
                                className={'sticker-img' + (it.flipX ? ' flipped' : '')}
                              />
                            ) : (
                              <TipView text={it.text} style={it.style} color={it.color} />
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <footer className="fb-dock">
            <div className="fb-nav-row">
              <button
                type="button"
                className="fb-arrow"
                disabled={index <= 0}
                onClick={() => goTo(index - 1, 'prev')}
                aria-label="上一页"
              >
                <Icon name="chevron-left" size={20} />
              </button>

              <div className="fb-pill-wrap">
                <div className="fb-date-pill">
                  <span>{currentPage.date.slice(0, 4)}年{cnDate(currentPage.date)}</span>
                  <span className="fb-counter">
                    {index + 1} / {total}
                  </span>
                </div>
                <span className="fb-hint">
                  {hasTappableSticker ? '轻点贴纸看评语 · 左右滑动翻页' : '只读翻阅 · 左右滑动切换手账页'}
                </span>
              </div>

              <button
                type="button"
                className="fb-arrow"
                disabled={index >= total - 1}
                onClick={() => goTo(index + 1, 'next')}
                aria-label="下一页"
              >
                <Icon name="chevron-right" size={20} />
              </button>
            </div>

            {total > 1 && (
              <div className="fb-scrubber-row">
                <span className="fb-edge-date">{shortDate(sortedPages[0].date)}</span>
                <input
                  type="range"
                  className="fb-scrubber"
                  min={0}
                  max={total - 1}
                  step={1}
                  value={index}
                  aria-label="快速翻页进度条"
                  onChange={(e) => {
                    const next = Number(e.target.value)
                    goTo(next)
                  }}
                />
                <span className="fb-edge-date">{shortDate(sortedPages[total - 1].date)}</span>
              </div>
            )}
          </footer>
        </>
      )}

      {viewedSticker && currentPage && (
        <Viewer
          item={viewedSticker}
          meta={libById.get(viewedSticker.imgId)}
          library={library}
          pageDate={currentPage.date}
          weather={currentPage.weather}
          mood={currentPage.mood}
          recentComments={recentComments}
          onChange={handleViewerCommentChange}
          onClose={() => setViewingId(null)}
        />
      )}
    </div>
  )
}
