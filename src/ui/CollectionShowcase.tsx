// 独立合集展示页（CollectionShowcase）：全屏实时呈现贴纸自动排版展板，支持换一种排法、纯净展示、轻点贴纸查看来源与高清图导出
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBack } from '../lib/backstack'
import {
  COLLECTION_LAYOUT_LIMITS,
  COLLECTION_LAYOUTS,
  collectStickersInRange,
  computeSpecForRecord,
} from '../lib/collection-layout'
import { renderCollectionCanvas } from '../lib/collection-render'
import { cnDate, weekday } from '../lib/dates'
import { hapticLight, hapticMedium } from '../lib/haptics'
import { shareFile } from '../lib/platform'
import { canvasToBlob } from '../lib/render'
import { PAPERS, TIP_FONT, paperCss } from '../lib/tipstyle'
import type {
  CollectionAccent,
  CollectionLayout,
  CollectionPlacement,
  CollectionRecord,
  Page,
  PaperKind,
  StickerMeta,
} from '../lib/types'
import { Sheet, StickerImg, toast } from './common'
import { flash, spin, useClosing } from './fx'
import './collection-showcase.css'
import { Icon, MoodIcon, WeatherIcon } from './icons'

export interface CollectionShowcaseProps {
  collection: CollectionRecord
  pages: Page[]
  library: StickerMeta[]
  onUpdate: (next: CollectionRecord) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onOpenPage: (date: string) => void
  onClose: () => void
}

const LAYOUT_SHORT: Record<CollectionLayout, string> = {
  collage: '拼贴',
  specimen: '图鉴',
  ribbon: '轨迹',
  poster: '画报',
}

const PAPER_SWATCHES: PaperKind[] = ['grid', 'dot', 'plain', 'pink', 'kraft']

function pct(val: number, total: number): string {
  return `${((val / total) * 100).toFixed(4)}%`
}

/** 与 collection-render.ts 保持一致的二次贝塞尔平滑轨迹路径 */
function buildQuadraticRibbonD(pts: { x: number; y: number }[]): string {
  if (pts.length < 2) return ''
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  if (pts.length === 2) {
    return `${d} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2
    const my = (pts[i].y + pts[i + 1].y) / 2
    d += ` Q ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}, ${mx.toFixed(1)} ${my.toFixed(1)}`
  }
  const last = pts[pts.length - 1]
  return `${d} L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`
}

function rotatedHalfH(w: number, h: number, rotDeg: number): number {
  const rad = (Math.abs(rotDeg) * Math.PI) / 180
  return (w * Math.sin(rad) + h * Math.cos(rad)) / 2
}

function BackGuard({ onBack }: { onBack: () => void }) {
  useBack(onBack)
  return null
}

function shortDateFromIso(date: string): string {
  if (!date || date.length < 10) return date
  return `${date.slice(5, 7)}.${date.slice(8, 10)}`
}

function AccentNode({
  accent,
  specW,
  specH,
  zIndex,
}: {
  accent: CollectionAccent
  specW: number
  specH: number
  zIndex?: number
}) {
  return (
    <div
      className={`cs-accent ${accent.kind}`}
      style={{
        left: pct(accent.x, specW),
        top: pct(accent.y, specH),
        width: pct(accent.w, specW),
        height: pct(accent.h, specH),
        backgroundColor: accent.kind === 'sparkle' ? undefined : accent.color,
        transform: `translate(-50%, -50%) rotate(${accent.rot}deg)`,
        zIndex,
      }}
      aria-hidden="true"
    >
      {accent.kind === 'sparkle' && (
        <svg viewBox="0 0 24 24" fill="none">
          <path
            d="M12 1.5 Q15.1 8.9 22.5 12 Q15.1 15.1 12 22.5 Q8.9 15.1 1.5 12 Q8.9 8.9 12 1.5 Z"
            fill={accent.color}
          />
        </svg>
      )}
    </div>
  )
}

export function CollectionShowcase({
  collection,
  pages,
  library,
  onUpdate,
  onDelete,
  onOpenPage,
  onClose,
}: CollectionShowcaseProps) {
  const [closing, triggerClose] = useClosing(onClose, 180)
  const [draft, setDraft] = useState<CollectionRecord>(collection)
  const [pureMode, setPureMode] = useState(false)
  const [peekedId, setPeekedId] = useState<string | null>(null)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameText, setRenameText] = useState(collection.title)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [exporting, setExporting] = useState(false)

  const boardRef = useRef<HTMLDivElement>(null)
  const diceRef = useRef<HTMLSpanElement>(null)
  const recurateRef = useRef<HTMLSpanElement>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingSaveRef = useRef<CollectionRecord | null>(null)
  const onUpdateRef = useRef(onUpdate)
  onUpdateRef.current = onUpdate

  // 切换不同合集记录时重置本地草稿
  useEffect(() => {
    setDraft(collection)
    setRenameText(collection.title)
    setPeekedId(null)
    setPureMode(false)
  }, [collection.id])

  // 退出时如有尚未落盘的防抖改动，立即冲刷保存
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      if (pendingSaveRef.current) {
        const toSave = pendingSaveRef.current
        pendingSaveRef.current = null
        void onUpdateRef.current(toSave)
      }
    }
  }, [])

  const scheduleSave = useCallback((next: CollectionRecord, immediate = false) => {
    pendingSaveRef.current = next
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (immediate) {
      pendingSaveRef.current = null
      void onUpdateRef.current(next)
      return
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      const toSave = pendingSaveRef.current
      pendingSaveRef.current = null
      if (toSave) void onUpdateRef.current(toSave)
    }, 340)
  }, [])

  const mutateDraft = useCallback(
    (patch: Partial<CollectionRecord>, immediate = false) => {
      setDraft((prev) => {
        const next: CollectionRecord = {
          ...prev,
          ...patch,
          updatedAt: Date.now(),
        }
        scheduleSave(next, immediate)
        return next
      })
    },
    [scheduleSave],
  )

  // 独立展示页本身的返回键登记；纯净模式、贴纸浮卡、重命名/删除弹层分别作为子层入栈
  useBack(triggerClose)

  // ESC 键逐层退出
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (renameOpen || deleteOpen) return
      e.preventDefault()
      if (pureMode) setPureMode(false)
      else if (peekedId) setPeekedId(null)
      else triggerClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pureMode, peekedId, renameOpen, deleteOpen, triggerClose])

  const spec = useMemo(() => computeSpecForRecord(draft), [draft])
  const isCurated = spec.totalCandidateCount > spec.placements.length
  const canReCurate = draft.stickers.length > spec.placements.length
  const paperSpec = PAPERS[draft.paper] ?? PAPERS.grid
  const inkColor = paperSpec.ink

  const peeked = useMemo<CollectionPlacement | null>(() => {
    if (!peekedId) return null
    return spec.placements.find((p) => p.sourceId === peekedId) ?? null
  }, [peekedId, spec.placements])

  // 检测当前时间段手账候选贴纸池是否已有新增/变动，提供一键刷新
  const latestInRange = useMemo(
    () =>
      collectStickersInRange(pages, library, draft.startDate, draft.endDate, {
        includeDeco: draft.includeDeco,
      }),
    [pages, library, draft.startDate, draft.endDate, draft.includeDeco],
  )

  const hasRangeChanges = useMemo(() => {
    const nextPool = latestInRange.candidates
    if (nextPool.length === 0) return false
    if (nextPool.length !== draft.stickers.length) return true
    for (let i = 0; i < nextPool.length; i++) {
      const a = nextPool[i]
      const b = draft.stickers[i]
      if (
        !b ||
        a.id !== b.id ||
        a.imgId !== b.imgId ||
        a.comment !== b.comment ||
        a.label !== b.label ||
        a.category !== b.category
      ) {
        return true
      }
    }
    return false
  }, [latestInRange.candidates, draft.stickers])

  const handleReroll = () => {
    hapticLight()
    spin(diceRef.current)
    flash(boardRef.current)
    const nextSeed = (((draft.seed * 1664525 + 1013904223) >>> 0) % 900000) + 100000
    mutateDraft({ seed: nextSeed === draft.seed ? nextSeed + 1 : nextSeed })
  }

  const handleReCurate = () => {
    if (!canReCurate) return
    hapticLight()
    spin(recurateRef.current)
    flash(boardRef.current)
    setPeekedId(null)
    const nextCurateSeed = (draft.curateSeed ?? 0) + 1
    mutateDraft({ curateSeed: nextCurateSeed })
    toast(`已换一批精选（${spec.placements.length}/${spec.totalCandidateCount} 枚）`)
  }

  const handleSwitchLayout = (nextLayout: CollectionLayout) => {
    if (nextLayout === draft.layout) return
    hapticLight()
    setPeekedId(null)
    const total = Math.max(draft.stickers.length, draft.summary.totalStickerCount ?? draft.stickers.length)
    const shown = Math.min(draft.stickers.length, COLLECTION_LAYOUT_LIMITS[nextLayout])
    mutateDraft({
      layout: nextLayout,
      summary: {
        ...draft.summary,
        stickerCount: shown,
        totalStickerCount: total,
      },
    })
  }

  const handleSwitchPaper = (nextPaper: PaperKind) => {
    if (nextPaper === draft.paper) return
    hapticLight()
    mutateDraft({ paper: nextPaper })
  }

  const handleSyncStickers = () => {
    const nextPool = latestInRange.candidates
    if (nextPool.length === 0) return
    hapticMedium()
    flash(boardRef.current)
    setPeekedId(null)
    const shown = Math.min(nextPool.length, COLLECTION_LAYOUT_LIMITS[draft.layout])
    mutateDraft(
      {
        stickers: nextPool,
        curateSeed: 0,
        summary: {
          ...latestInRange.summary,
          stickerCount: shown,
          totalStickerCount: nextPool.length,
        },
      },
      true,
    )
    toast(
      nextPool.length > shown
        ? `已同步 ${nextPool.length} 枚贴纸，智能精选 ${shown} 枚呈现`
        : `已更新为 ${nextPool.length} 枚贴纸`,
    )
  }

  const handleRenameSubmit = () => {
    const trimmed = renameText.trim()
    if (!trimmed) {
      toast('标题不能为空')
      return
    }
    mutateDraft({ title: trimmed }, true)
    setRenameOpen(false)
    toast('已更新合集标题')
  }

  const handleExportPng = async () => {
    if (exporting) return
    setExporting(true)
    hapticMedium()
    try {
      const canvas = await renderCollectionCanvas(spec, draft.paper)
      const blob = await canvasToBlob(canvas, 'image/png')
      canvas.width = 0
      canvas.height = 0
      const slug = draft.title.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 24) || '时光合集'
      const res = await shareFile(blob, `${slug}.png`, draft.title)
      if (res === 'shared') toast('已打开分享')
      else if (res === 'saved') toast('已保存高清合集图')
    } catch {
      toast('导出高清图失败，请稍后重试')
    } finally {
      setExporting(false)
    }
  }

  const handleConfirmDelete = async () => {
    setDeleteOpen(false)
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    pendingSaveRef.current = null
    await onDelete(draft.id)
  }

  // 分离底层装饰与标本卡片上沿的胶带（与 collection-render.ts 绘制层级一致）
  const { bgAccents, topTapeAccents } = useMemo(() => {
    const bg: CollectionAccent[] = []
    const top: CollectionAccent[] = []
    for (const a of spec.accents) {
      if (spec.layout === 'specimen' && a.kind === 'tape' && a.y > spec.contentTop - 10) {
        top.push(a)
      } else {
        bg.push(a)
      }
    }
    return { bgAccents: bg, topTapeAccents: top }
  }, [spec.accents, spec.layout, spec.contentTop])

  const ribbonD = useMemo(
    () => (spec.layout === 'ribbon' && spec.ribbonPath ? buildQuadraticRibbonD(spec.ribbonPath) : ''),
    [spec.layout, spec.ribbonPath],
  )

  const ribbonNodes = useMemo(
    () =>
      spec.layout === 'ribbon' && spec.ribbonPath && spec.ribbonPath.length > 2
        ? spec.ribbonPath.slice(1, -1)
        : [],
    [spec.layout, spec.ribbonPath],
  )

  const posterHero = useMemo(
    () => (spec.layout === 'poster' ? spec.placements.find((p) => p.featured && p.frame) ?? null : null),
    [spec.layout, spec.placements],
  )

  const sortedPlacements = useMemo(
    () => [...spec.placements].sort((a, b) => a.zIndex - b.zIndex),
    [spec.placements],
  )

  const tagPillPlacements = useMemo(() => {
    if (spec.layout === 'collage') return sortedPlacements.filter((p) => Boolean(p.tag))
    if (spec.layout === 'poster') return sortedPlacements.filter((p) => !p.featured && Boolean(p.tag))
    return []
  }, [spec.layout, sortedPlacements])

  const layoutLabel = COLLECTION_LAYOUTS.find((l) => l.key === draft.layout)?.name ?? '时光合集'

  return (
    <div
      className={
        'collection-showcase' + (closing ? ' closing' : '') + (pureMode ? ' pure' : '')
      }
      role="dialog"
      aria-label={`独立合集展示：${draft.title}`}
    >
      {/* 顶栏 */}
      <header className="cs-topbar">
        <button type="button" className="cs-back" onClick={triggerClose} aria-label="返回">
          <Icon name="chevron-left" size={19} />
          返回
        </button>

        <div className="cs-top-center">
          <span className="cs-top-title">{draft.title}</span>
          <span className="cs-top-sub">独立合集展示 · {layoutLabel}</span>
        </div>

        <div className="cs-top-actions">
          <button
            type="button"
            className="cs-top-btn"
            onClick={() => {
              hapticLight()
              setPeekedId(null)
              setPureMode(true)
            }}
          >
            纯净展示
          </button>
          <button
            type="button"
            className="cs-top-btn accent"
            disabled={exporting}
            onClick={() => void handleExportPng()}
            aria-label="导出高清图"
          >
            <Icon name="share" size={13} />
            导出
          </button>
        </div>
      </header>

      {/* 展板舞台外层壳（让贴纸浮卡始终停在底部 Dock 之上，互不遮挡） */}
      <div className="cs-stage-shell">
      <div
        className="cs-viewport"
        onClick={() => {
          if (peekedId) {
            setPeekedId(null)
          } else if (pureMode) {
            setPureMode(false)
          }
        }}
      >
        <div
          ref={boardRef}
          className={`cs-board paper-${draft.paper}`}
          style={{
            aspectRatio: `${spec.width} / ${spec.height}`,
            color: inkColor,
            ...paperCss(draft.paper),
          }}
        >
          <div className="cs-board-glow" aria-hidden="true" />
          <div className="cs-board-inner-frame" aria-hidden="true" />

          {/* 底层装饰元素（胶带 / 彩点 / 星芒） */}
          <div className="cs-accents-layer" aria-hidden="true">
            {bgAccents.map((a, idx) => (
              <AccentNode key={idx} accent={a} specW={spec.width} specH={spec.height} />
            ))}
          </div>

          {/* 展板头部（精确落在 42..contentTop-24 区间，留足呼吸感永不越线） */}
          <div
            className="cs-board-header"
            style={{
              top: pct(42, spec.height),
              height: pct(Math.max(180, spec.contentTop - 24 - 42), spec.height),
            }}
          >
            <span className="cs-board-badge">{spec.badge}</span>
            <h2 className="cs-board-title" style={{ fontFamily: TIP_FONT }}>
              {spec.title}
            </h2>
            <div className="cs-board-meta">{spec.subtitle}</div>
            {(spec.summary.summaryLine || spec.summary.dominantMood || spec.summary.dominantWeather) && (
              <div className="cs-board-summary-pill">
                {spec.summary.dominantWeather && (
                  <WeatherIcon value={spec.summary.dominantWeather} size={13} />
                )}
                {spec.summary.dominantMood && (
                  <MoodIcon value={spec.summary.dominantMood} size={13} />
                )}
                <span>{spec.summary.summaryLine}</span>
              </div>
            )}
          </div>

          {/* 顶部虚线分隔线 */}
          <div
            className="cs-board-divider"
            style={{ top: pct(spec.contentTop - 24, spec.height) }}
            aria-hidden="true"
          />

          {/* 时光轨迹曲线 SVG 层 */}
          {spec.layout === 'ribbon' && ribbonD && (
            <svg
              className="cs-backdrop-svg"
              viewBox={`0 0 ${spec.width} ${spec.height}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path
                d={ribbonD}
                fill="none"
                stroke="#cd8662"
                strokeOpacity={0.5}
                strokeWidth={4}
                strokeDasharray="12 12"
                strokeLinecap="round"
              />
              {ribbonNodes.map((pt, idx) => (
                <g key={idx}>
                  <circle cx={pt.x} cy={pt.y} r={11} fill="#fffdf8" stroke="#cc6c46" strokeWidth={3.5} />
                  <circle cx={pt.x} cy={pt.y} r={4} fill="#cc6c46" />
                </g>
              ))}
            </svg>
          )}

          {/* 封面画报主角舞台背景框（复用 hero.frame，带底部杂志说明栏） */}
          {posterHero?.frame && (
            <div
              className="cs-frame-card poster"
              style={{
                left: pct(posterHero.frame.x, spec.width),
                top: pct(posterHero.frame.y, spec.height),
                width: pct(posterHero.frame.w, spec.width),
                height: pct(posterHero.frame.h, spec.height),
                borderRadius: `${Math.max(10, Math.round(posterHero.frame.r * 0.45))}px`,
              }}
              aria-hidden="true"
            >
              <div className="cs-poster-inner-line" />
              <div
                className="cs-poster-bar"
                style={{ height: pct(74, posterHero.frame.h) }}
              >
                <span className="cs-poster-tag">{posterHero.tag ?? ''}</span>
                <span className="cs-poster-caption">
                  {posterHero.quote
                    ? `${posterHero.caption ? posterHero.caption + ' · ' : ''}“${posterHero.quote}”`
                    : posterHero.caption || ''}
                </span>
              </div>
            </div>
          )}

          {/* 标本图鉴卡 / 时光轨迹叙事卡 */}
          {spec.layout !== 'poster' &&
            spec.placements.map((p) => {
              if (!p.frame) return null
              const frameStyle = {
                left: pct(p.frame.x, spec.width),
                top: pct(p.frame.y, spec.height),
                width: pct(p.frame.w, spec.width),
                height: pct(p.frame.h, spec.height),
                borderRadius: `${Math.max(8, Math.round(p.frame.r * 0.45))}px`,
              }

              if (spec.layout === 'ribbon') {
                return (
                  <button
                    key={`frame-${p.sourceId}`}
                    type="button"
                    className="cs-frame-card ribbon"
                    style={frameStyle}
                    onClick={(e) => {
                      e.stopPropagation()
                      hapticLight()
                      setPeekedId((cur) => (cur === p.sourceId ? null : p.sourceId))
                    }}
                  >
                    <span className="cs-ribbon-tag">
                      <span>{p.tag ?? shortDateFromIso(p.date)}</span>
                      {p.mood && <MoodIcon value={p.mood} size={12} />}
                    </span>
                    {p.caption && <span className="cs-ribbon-caption">{p.caption}</span>}
                    {p.quote && (
                      <span className="cs-ribbon-quote" style={{ fontFamily: TIP_FONT }}>
                        “{p.quote}”
                      </span>
                    )}
                  </button>
                )
              }

              const compact = p.frame.w < 340
              return (
                <div
                  key={`frame-${p.sourceId}`}
                  className={'cs-frame-card specimen' + (compact ? ' compact' : '')}
                  style={frameStyle}
                  aria-hidden="true"
                >
                  <div className="cs-specimen-top">
                    <span>{p.tag ?? ''}</span>
                    <span className="cs-specimen-date">{shortDateFromIso(p.date)}</span>
                  </div>
                  <div className="cs-specimen-foot">
                    <div className="cs-specimen-caption">{p.caption || shortDateFromIso(p.date)}</div>
                    {p.quote && <div className="cs-specimen-quote">{p.quote}</div>}
                  </div>
                </div>
              )
            })}

          {/* 空状态占位 */}
          {sortedPlacements.length === 0 && (
            <div
              className="cs-board-empty"
              style={{
                top: pct((spec.contentTop + spec.contentBottom) / 2, spec.height),
              }}
            >
              这一段时光暂时留白，等下一次快门填满
            </div>
          )}

          {/* 交互贴纸层 */}
          {sortedPlacements.map((p) => {
            const isSelected = peekedId === p.sourceId
            return (
              <button
                key={p.sourceId}
                type="button"
                className={'cs-sticker-btn' + (isSelected ? ' selected' : '')}
                aria-label={`${p.label || '贴纸'}，${cnDate(p.date)}`}
                style={{
                  left: pct(p.x, spec.width),
                  top: pct(p.y, spec.height),
                  width: pct(p.w, spec.width),
                  height: pct(p.h, spec.height),
                  zIndex: 10 + p.zIndex,
                  transform: `translate(-50%, -50%) rotate(${p.rot}deg)`,
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  hapticLight()
                  setPeekedId((cur) => (cur === p.sourceId ? null : p.sourceId))
                }}
              >
                <div className="cs-sticker-inner">
                  <StickerImg
                    imgId={p.imgId}
                    className={'cs-sticker-img' + (p.flipX ? ' flipped' : '')}
                  />
                </div>
              </button>
            )
          })}

          {/* 水平不旋转的迷你日期徽章（拼贴 & 画报陈列区，与 Canvas 渲染一致） */}
          {tagPillPlacements.map((p) => {
            const pillY = p.y + rotatedHalfH(p.w, p.h, p.rot) + 14
            return (
              <span
                key={`pill-${p.sourceId}`}
                className="cs-sticker-pill"
                style={{
                  left: pct(p.x, spec.width),
                  top: pct(pillY, spec.height),
                  zIndex: 80,
                }}
                aria-hidden="true"
              >
                {p.tag}
              </span>
            )
          })}

          {/* 标本卡片上沿的和纸胶带（叠在卡片上方） */}
          {topTapeAccents.length > 0 && (
            <div className="cs-accents-layer top" aria-hidden="true">
              {topTapeAccents.map((a, idx) => (
                <AccentNode key={idx} accent={a} specW={spec.width} specH={spec.height} zIndex={85} />
              ))}
            </div>
          )}

          {/* 底部虚线分隔线 */}
          <div
            className="cs-board-divider"
            style={{ top: pct(spec.footerY, spec.height) }}
            aria-hidden="true"
          />

          {/* 页脚拾光落款与暖色印章 */}
          <div
            className="cs-board-footer"
            style={{
              top: pct(spec.footerY + 6, spec.height),
              height: pct(Math.max(80, spec.height - spec.footerY - 12), spec.height),
            }}
          >
            <span className="cs-board-seal" style={{ fontFamily: TIP_FONT }}>
              拾光 · Pickday
            </span>
            <span className="cs-board-foot-sub">把这段日子里的小东西，收进一张图</span>
            <span className="cs-board-stamp" aria-hidden="true">
              拾光
            </span>
          </div>
        </div>

        {!pureMode && (
          <div className="cs-stage-hint">
            {isCurated
              ? `已从 ${spec.totalCandidateCount} 枚贴纸中智能精选 ${spec.placements.length} 枚呈现 · 轻点贴纸查看回忆`
              : '轻点任意贴纸查看回忆与当天手账 · 点「换一种排法」探索更多组合'}
          </div>
        )}
      </div>

      {/* 轻点贴纸浮层（Tap-to-Peek） */}
      {peeked && (
        <>
          <BackGuard onBack={() => setPeekedId(null)} />
          <div className="cs-peek-wrap">
            <div
              className="cs-peek-card"
              role="region"
              aria-label="贴纸回忆详情"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="cs-peek-thumb">
                <StickerImg imgId={peeked.imgId} className={peeked.flipX ? 'flipped' : undefined} />
              </div>
              <div className="cs-peek-body">
                <div className="cs-peek-top">
                  <span className="cs-peek-date">
                    {cnDate(peeked.date)} {weekday(peeked.date)}
                  </span>
                  {peeked.mood && <MoodIcon value={peeked.mood} size={14} />}
                  {peeked.label && <span className="cs-peek-label">{peeked.label}</span>}
                </div>
                <p className="cs-peek-comment">
                  {peeked.comment?.trim() || '这一刻被收进了你的时光合集，点右侧可以翻看当天手账'}
                </p>
              </div>
              <div className="cs-peek-actions">
                <button
                  type="button"
                  className="cs-peek-close"
                  aria-label="关闭贴纸详情"
                  onClick={() => setPeekedId(null)}
                >
                  <Icon name="close" size={12} />
                </button>
                <button
                  type="button"
                  className="cs-peek-jump"
                  onClick={() => {
                    hapticLight()
                    onOpenPage(peeked.date)
                  }}
                >
                  查看当天手账
                  <Icon name="chevron-right" size={13} />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
      </div>

      {/* 纯净模式恢复胶囊 */}
      {pureMode && (
        <>
          <BackGuard onBack={() => setPureMode(false)} />
          <button
            type="button"
            className="cs-pure-exit"
            onClick={() => {
              hapticLight()
              setPureMode(false)
            }}
          >
            <Icon name="close" size={14} />
            退出纯净展示
          </button>
        </>
      )}

      {/* 底部实时排版 Dock */}
      <footer className="cs-dock">
        <div className="cs-dock-row1">
          <div className="cs-layout-pills" role="radiogroup" aria-label="切换合集排版">
            {COLLECTION_LAYOUTS.map((item) => {
              const active = draft.layout === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={'cs-layout-pill' + (active ? ' on' : '')}
                  onClick={() => handleSwitchLayout(item.key)}
                >
                  {LAYOUT_SHORT[item.key]}
                </button>
              )
            })}
          </div>

          <button type="button" className="cs-reroll-btn" onClick={handleReroll}>
            <span ref={diceRef} className="dice">
              <Icon name="dice" size={15} />
            </span>
            换一种排法
          </button>
        </div>

        <div className="cs-dock-row2">
          <div className="cs-swatches" role="radiogroup" aria-label="切换底纸">
            {PAPER_SWATCHES.map((k) => {
              const active = draft.paper === k
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`${PAPERS[k].name}底纸`}
                  title={PAPERS[k].name}
                  className={'cs-swatch' + (active ? ' on' : '')}
                  style={paperCss(k)}
                  onClick={() => handleSwitchPaper(k)}
                />
              )
            })}
          </div>

          <div className="cs-dock-tools">
            {canReCurate && (
              <button
                type="button"
                className="cs-tool-chip recurate"
                onClick={handleReCurate}
              >
                <span ref={recurateRef} className="dice">
                  <Icon name="sparkles" size={12} />
                </span>
                换一批
              </button>
            )}
            <button
              type="button"
              className="cs-tool-chip"
              onClick={() => {
                setRenameText(draft.title)
                setRenameOpen(true)
              }}
            >
              <Icon name="edit" size={12} />
              改标题
            </button>
            {hasRangeChanges && (
              <button
                type="button"
                className="cs-tool-chip sync"
                onClick={handleSyncStickers}
              >
                <Icon name="sparkles" size={12} />
                更新贴纸
              </button>
            )}
          </div>
        </div>

        <div className="cs-dock-row3">
          <button
            type="button"
            className="cs-delete-btn"
            aria-label="删除合集"
            onClick={() => setDeleteOpen(true)}
          >
            <Icon name="trash" size={15} />
            删除
          </button>

          <button
            type="button"
            className="btn primary big"
            disabled={exporting}
            onClick={() => void handleExportPng()}
          >
            <Icon name="download" size={17} />
            {exporting ? '正在渲染高清图…' : '保存 / 分享高清图'}
          </button>
        </div>
      </footer>

      {/* 重命名弹窗 */}
      {renameOpen && (
        <Sheet title="修改合集标题" onClose={() => setRenameOpen(false)}>
          <div className="cs-modal-form">
            <input
              type="text"
              className="cs-modal-input"
              maxLength={32}
              autoFocus
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRenameSubmit()
              }}
              placeholder="输入合集标题"
            />
            <div className="cs-modal-actions">
              <button type="button" className="btn" onClick={() => setRenameOpen(false)}>
                取消
              </button>
              <button type="button" className="btn primary" onClick={handleRenameSubmit}>
                保存标题
              </button>
            </div>
          </div>
        </Sheet>
      )}

      {/* 删除确认弹窗 */}
      {deleteOpen && (
        <Sheet title="删除这份时光合集？" onClose={() => setDeleteOpen(false)}>
          <div className="cs-modal-form">
            <p className="p" style={{ textAlign: 'center' }}>
              删除后仅移除这份合集展示，原手账页与贴纸不会被删除。
            </p>
            <div className="cs-modal-actions">
              <button type="button" className="btn" onClick={() => setDeleteOpen(false)}>
                先留着
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => void handleConfirmDelete()}
              >
                确认删除
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  )
}
