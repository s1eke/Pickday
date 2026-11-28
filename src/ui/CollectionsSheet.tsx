// 时光合集中心与生成器底部弹层：查看已生成的独立合集，或按时间范围收集贴纸自动排版生成新合集
import { useEffect, useMemo, useState } from 'react'
import {
  COLLECTION_LAYOUT_LIMITS,
  COLLECTION_LAYOUTS,
  COLLECTION_RANGE_PRESETS,
  buildCollectionRecord,
  collectStickersInRange,
  defaultCollectionTitle,
  resolveTimeRangePreset,
} from '../lib/collection-layout'
import { dateKey } from '../lib/dates'
import { hapticLight, hapticMedium } from '../lib/haptics'
import { getCollectionThumb } from '../lib/store'
import { PAPERS, paperCss } from '../lib/tipstyle'
import type {
  CollectionLayout,
  CollectionRangePreset,
  CollectionRecord,
  Page,
  PaperKind,
  StickerMeta,
} from '../lib/types'
import { DatePickerSheet } from './DatePickerSheet'
import { Sheet, StickerImg, toast } from './common'
import './collection-showcase.css'
import { Icon } from './icons'

export interface CollectionsSheetProps {
  pages: Page[]
  library: StickerMeta[]
  collections: CollectionRecord[]
  defaultYear?: number
  /** 1-12 */
  defaultMonth?: number
  onOpenShowcase: (col: CollectionRecord) => void
  onCreateCollection: (col: CollectionRecord) => Promise<void>
  onDeleteCollection: (id: string) => Promise<void>
  onClose: () => void
}

const PAPER_CHOICES: PaperKind[] = ['grid', 'dot', 'plain', 'pink', 'kraft']

function shortMD(date: string): string {
  const [, m, d] = date.split('-')
  return `${Number(m)}/${Number(d)}`
}

function layoutTagOf(layout: CollectionLayout): string {
  return COLLECTION_LAYOUTS.find((l) => l.key === layout)?.tag ?? '合集'
}

/** 4 款自动排版的迷你结构示意图 */
function LayoutSchematic({ layout }: { layout: CollectionLayout }) {
  switch (layout) {
    case 'collage':
      return (
        <svg className="csheet-layout-svg" viewBox="0 0 36 44" fill="none" aria-hidden="true">
          <rect x="8" y="4" width="20" height="3" rx="1.5" fill="#d9c4ad" />
          <rect x="4.5" y="11" width="12" height="12" rx="3.5" transform="rotate(-8 10.5 17)" fill="#f3b699" />
          <rect x="18" y="12" width="13" height="10" rx="3.5" transform="rotate(7 24.5 17)" fill="#a8dccf" />
          <rect x="7" y="25" width="11" height="12" rx="3.5" transform="rotate(6 12.5 31)" fill="#f8d57e" />
          <rect x="20" y="24" width="11" height="12" rx="3.5" transform="rotate(-6 25.5 30)" fill="#d5c2ee" />
        </svg>
      )
    case 'specimen':
      return (
        <svg className="csheet-layout-svg" viewBox="0 0 36 44" fill="none" aria-hidden="true">
          <rect x="9" y="4" width="18" height="2.8" rx="1.4" fill="#d9c4ad" />
          <rect x="4" y="10" width="12.5" height="14" rx="2.5" fill="#fff4e6" stroke="#dfc9b2" strokeWidth="1" />
          <circle cx="10.25" cy="15.5" r="3.4" fill="#e58f6b" />
          <rect x="6.5" y="20.5" width="7.5" height="1.5" rx="0.75" fill="#d9c4ad" />
          <rect x="19.5" y="10" width="12.5" height="14" rx="2.5" fill="#fff4e6" stroke="#dfc9b2" strokeWidth="1" />
          <circle cx="25.75" cy="15.5" r="3.4" fill="#8ecfc0" />
          <rect x="22" y="20.5" width="7.5" height="1.5" rx="0.75" fill="#d9c4ad" />
          <rect x="4" y="26.5" width="12.5" height="14" rx="2.5" fill="#fff4e6" stroke="#dfc9b2" strokeWidth="1" />
          <circle cx="10.25" cy="32" r="3.4" fill="#f5b855" />
          <rect x="6.5" y="37" width="7.5" height="1.5" rx="0.75" fill="#d9c4ad" />
          <rect x="19.5" y="26.5" width="12.5" height="14" rx="2.5" fill="#fff4e6" stroke="#dfc9b2" strokeWidth="1" />
          <circle cx="25.75" cy="32" r="3.4" fill="#c3aee8" />
          <rect x="22" y="37" width="7.5" height="1.5" rx="0.75" fill="#d9c4ad" />
        </svg>
      )
    case 'ribbon':
      return (
        <svg className="csheet-layout-svg" viewBox="0 0 36 44" fill="none" aria-hidden="true">
          <path
            d="M11 8 C24 12, 24 20, 12 24 C22 28, 22 35, 13 39"
            stroke="#e58f6b"
            strokeWidth="1.6"
            strokeDasharray="2.2 2"
            strokeLinecap="round"
          />
          <circle cx="9.5" cy="11" r="4.2" fill="#f3b699" />
          <rect x="17" y="9" width="14" height="5" rx="2" fill="#f3e6d6" />
          <circle cx="26.5" cy="22" r="4.2" fill="#a8dccf" />
          <rect x="5" y="20" width="14" height="5" rx="2" fill="#f3e6d6" />
          <circle cx="10.5" cy="34" r="4.2" fill="#f8d57e" />
          <rect x="18" y="32" width="13" height="5" rx="2" fill="#f3e6d6" />
        </svg>
      )
    case 'poster':
      return (
        <svg className="csheet-layout-svg" viewBox="0 0 36 44" fill="none" aria-hidden="true">
          <rect x="8" y="4" width="20" height="3" rx="1.5" fill="#e58f6b" />
          <rect x="4.5" y="9.5" width="27" height="17" rx="3.5" fill="#fff3e4" stroke="#e5bfa4" strokeWidth="1" />
          <circle cx="18" cy="18" r="5.6" fill="#e58f6b" />
          <rect x="5" y="29.5" width="7.5" height="9.5" rx="2.5" fill="#a8dccf" />
          <rect x="14.25" y="29.5" width="7.5" height="9.5" rx="2.5" fill="#f8d57e" />
          <rect x="23.5" y="29.5" width="7.5" height="9.5" rx="2.5" fill="#d5c2ee" />
        </svg>
      )
  }
}

function CollectionGalleryCard({
  col,
  confirming,
  onOpen,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  col: CollectionRecord
  confirming: boolean
  onOpen: () => void
  onRequestDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    let made: string | null = null
    getCollectionThumb(col.id)
      .then((blob) => {
        if (!alive || !blob) return
        made = URL.createObjectURL(blob)
        setThumbUrl(made)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [col.id, col.updatedAt])

  const fallbackStickers = useMemo(() => col.stickers.slice(0, 4), [col.stickers])
  const displayedCount = Math.min(col.stickers.length, COLLECTION_LAYOUT_LIMITS[col.layout])
  const totalCount = Math.max(col.stickers.length, col.summary.totalStickerCount ?? col.stickers.length)
  const countLabel =
    totalCount > displayedCount ? `精选 ${displayedCount}/${totalCount} 枚` : `${displayedCount} 枚贴纸`

  return (
    <article className="csheet-col-card">
      <button type="button" className="csheet-col-open" onClick={onOpen}>
        <div className="csheet-col-cover">
          <span className="csheet-col-tag">{layoutTagOf(col.layout)}</span>
          {thumbUrl ? (
            <img src={thumbUrl} alt={col.title} />
          ) : (
            <div className="csheet-col-fallback" style={paperCss(col.paper)}>
              {fallbackStickers.map((s, idx) => (
                <div
                  key={s.id}
                  className="csheet-col-fallback-item"
                  style={{ transform: `rotate(${idx % 2 === 0 ? -5 : 5}deg)` }}
                >
                  <StickerImg imgId={s.imgId} />
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="csheet-col-meta">
          <span className="csheet-col-title">{col.title}</span>
          <div className="csheet-col-sub">
            <span className="csheet-col-range">{col.summary.dateRangeLabel}</span>
            <span className="csheet-col-count">{countLabel}</span>
          </div>
        </div>
      </button>

      {!confirming && (
        <button
          type="button"
          className="csheet-col-del"
          aria-label={`删除合集 ${col.title}`}
          onClick={(e) => {
            e.stopPropagation()
            onRequestDelete()
          }}
        >
          <Icon name="trash" size={13} />
        </button>
      )}

      {confirming && (
        <div className="csheet-col-confirm" role="alertdialog" aria-label="确认删除合集">
          <span>确定删除这份合集？</span>
          <div className="csheet-col-confirm-btns">
            <button type="button" onClick={onCancelDelete}>
              取消
            </button>
            <button type="button" className="danger" onClick={onConfirmDelete}>
              删除
            </button>
          </div>
        </div>
      )}
    </article>
  )
}

export function CollectionsSheet({
  pages,
  library,
  collections,
  defaultYear,
  defaultMonth,
  onOpenShowcase,
  onCreateCollection,
  onDeleteCollection,
  onClose,
}: CollectionsSheetProps) {
  const today = dateKey()
  const [tab, setTab] = useState<'gallery' | 'create'>(() =>
    collections.length > 0 ? 'gallery' : 'create',
  )
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  // 已有手账（含贴纸）日期集合，供 DatePickerSheet 展示圆点提示
  const markedDates = useMemo(() => {
    const set = new Set<string>()
    for (const p of pages) {
      if (p.items.some((it) => it.kind === 'sticker')) set.add(p.date)
    }
    return set
  }, [pages])

  // 智能初始化时间范围：优先本月，其次近30天/今年，避免用户一打开就是空范围
  const initialRange = useMemo<{
    preset: CollectionRangePreset
    startDate: string
    endDate: string
  }>(() => {
    const opts = { refYear: defaultYear, refMonth: defaultMonth, today }
    const tryOrder: Exclude<CollectionRangePreset, 'custom'>[] = [
      'thisMonth',
      'recent30',
      'thisQuarter',
      'thisYear',
    ]
    for (const p of tryOrder) {
      const r = resolveTimeRangePreset(p, pages, opts)
      const hit = collectStickersInRange(pages, library, r.startDate, r.endDate, {
        includeDeco: false,
      })
      if (hit.stickers.length > 0) {
        return { preset: p, startDate: r.startDate, endDate: r.endDate }
      }
    }
    if (markedDates.size > 0) {
      const sorted = Array.from(markedDates).sort()
      return { preset: 'custom', startDate: sorted[0], endDate: sorted[sorted.length - 1] }
    }
    const fallback = resolveTimeRangePreset('thisMonth', pages, opts)
    return { preset: 'thisMonth', startDate: fallback.startDate, endDate: fallback.endDate }
  }, [defaultYear, defaultMonth, today, pages, library, markedDates])

  const [preset, setPreset] = useState<CollectionRangePreset>(initialRange.preset)
  const [startDate, setStartDate] = useState<string>(initialRange.startDate)
  const [endDate, setEndDate] = useState<string>(initialRange.endDate)
  const [includeDeco, setIncludeDeco] = useState(false)
  const [layout, setLayout] = useState<CollectionLayout>('collage')
  const [curateSeed, setCurateSeed] = useState(0)
  const [paper, setPaper] = useState<PaperKind>('grid')
  const [title, setTitle] = useState<string>(() =>
    defaultCollectionTitle(initialRange.preset, initialRange.startDate, initialRange.endDate),
  )
  const [titleEdited, setTitleEdited] = useState(false)
  const [pickingDate, setPickingDate] = useState<'start' | 'end' | null>(null)
  const [creating, setCreating] = useState(false)

  // 删除最后一个合集时顺滑切到新建视图
  useEffect(() => {
    if (collections.length === 0 && tab === 'gallery') {
      setTab('create')
    }
  }, [collections.length, tab])

  // 实时收集并按所选版式智能精选贴纸
  const collected = useMemo(
    () =>
      collectStickersInRange(pages, library, startDate, endDate, {
        includeDeco,
        layout,
        curateSeed,
      }),
    [pages, library, startDate, endDate, includeDeco, layout, curateSeed],
  )
  const isCurated = collected.totalAvailable > collected.stickers.length

  const syncDefaultTitle = (nextPreset: CollectionRangePreset, nextStart: string, nextEnd: string) => {
    if (!titleEdited) {
      setTitle(defaultCollectionTitle(nextPreset, nextStart, nextEnd))
    }
  }

  const handleSelectPreset = (next: Exclude<CollectionRangePreset, 'custom'>) => {
    hapticLight()
    const resolved = resolveTimeRangePreset(next, pages, {
      refYear: defaultYear,
      refMonth: defaultMonth,
      today,
    })
    setPreset(next)
    setStartDate(resolved.startDate)
    setEndDate(resolved.endDate)
    setCurateSeed(0)
    syncDefaultTitle(next, resolved.startDate, resolved.endDate)
  }

  const handlePickDate = (picked: string) => {
    setPreset('custom')
    setCurateSeed(0)
    if (pickingDate === 'start') {
      const nextEnd = picked > endDate ? picked : endDate
      setStartDate(picked)
      setEndDate(nextEnd)
      syncDefaultTitle('custom', picked, nextEnd)
    } else if (pickingDate === 'end') {
      const nextStart = picked < startDate ? picked : startDate
      setStartDate(nextStart)
      setEndDate(picked)
      syncDefaultTitle('custom', nextStart, picked)
    }
  }

  const jumpToAllStickerDates = () => {
    if (markedDates.size === 0) return
    const sorted = Array.from(markedDates).sort()
    const s = sorted[0]
    const e = sorted[sorted.length - 1]
    hapticLight()
    setPreset('custom')
    setStartDate(s)
    setEndDate(e)
    setCurateSeed(0)
    syncDefaultTitle('custom', s, e)
  }

  const handleCreate = async () => {
    if (creating || collected.stickers.length === 0) return
    setCreating(true)
    hapticMedium()
    try {
      const seed = Math.floor(Math.random() * 900000) + 100000
      const finalTitle = title.trim() || defaultCollectionTitle(preset, startDate, endDate)
      const record = buildCollectionRecord({
        title: finalTitle,
        startDate,
        endDate,
        rangePreset: preset,
        layout,
        paper,
        seed,
        curateSeed,
        includeDeco,
        pages,
        library,
      })
      await onCreateCollection(record)
      onClose()
    } catch (e) {
      toast(e instanceof Error ? e.message : '合集生成失败，请稍后重试')
    } finally {
      setCreating(false)
    }
  }

  const handleConfirmDelete = async (id: string) => {
    setConfirmDeleteId(null)
    await onDeleteCollection(id)
  }

  const titlePlaceholder = defaultCollectionTitle(preset, startDate, endDate)

  return (
    <>
      <Sheet title="时光合集" onClose={onClose}>
        <div className="csheet">
          {collections.length > 0 ? (
            <div className="csheet-tabs" role="tablist" aria-label="合集视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'gallery'}
                className={'csheet-tab' + (tab === 'gallery' ? ' on' : '')}
                onClick={() => {
                  hapticLight()
                  setConfirmDeleteId(null)
                  setTab('gallery')
                }}
              >
                我的合集
                <span className="csheet-tab-count">{collections.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'create'}
                className={'csheet-tab' + (tab === 'create' ? ' on' : '')}
                onClick={() => {
                  hapticLight()
                  setConfirmDeleteId(null)
                  setTab('create')
                }}
              >
                <Icon name="sparkles" size={14} />
                新建合集
              </button>
            </div>
          ) : (
            <p className="csheet-intro">按时间收集你的贴纸，自动排版生成独立展示内容</p>
          )}

          {tab === 'gallery' && collections.length > 0 ? (
            <div className="csheet-gallery">
              <div className="csheet-gallery-grid">
                {collections.map((col) => (
                  <CollectionGalleryCard
                    key={col.id}
                    col={col}
                    confirming={confirmDeleteId === col.id}
                    onOpen={() => {
                      hapticLight()
                      onClose()
                      onOpenShowcase(col)
                    }}
                    onRequestDelete={() => setConfirmDeleteId(col.id)}
                    onCancelDelete={() => setConfirmDeleteId(null)}
                    onConfirmDelete={() => void handleConfirmDelete(col.id)}
                  />
                ))}
              </div>
              <div className="csheet-cta-wrap">
                <button
                  type="button"
                  className="btn primary big"
                  onClick={() => {
                    hapticLight()
                    setTab('create')
                  }}
                >
                  <Icon name="sparkles" size={17} />
                  新建一份时光合集
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* 1. 时间范围选择 */}
              <div className="csheet-section">
                <div className="csheet-label-row">
                  <span className="csheet-label">选择时间段</span>
                </div>
                <div className="csheet-presets" role="group" aria-label="快捷时间段">
                  {COLLECTION_RANGE_PRESETS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={'csheet-preset-pill' + (preset === item.key ? ' on' : '')}
                      aria-pressed={preset === item.key}
                      onClick={() => handleSelectPreset(item.key)}
                    >
                      {item.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={'csheet-preset-pill' + (preset === 'custom' ? ' on' : '')}
                    aria-pressed={preset === 'custom'}
                    onClick={() => {
                      hapticLight()
                      setPreset('custom')
                      setPickingDate('start')
                    }}
                  >
                    自定义
                  </button>
                </div>

                <div className="csheet-date-row">
                  <button
                    type="button"
                    className="csheet-date-chip"
                    onClick={() => {
                      hapticLight()
                      setPickingDate('start')
                    }}
                    aria-label={`起始日期 ${startDate}`}
                  >
                    <em>起</em>
                    <b>{startDate}</b>
                  </button>
                  <span className="csheet-date-sep" aria-hidden="true">
                    至
                  </span>
                  <button
                    type="button"
                    className="csheet-date-chip"
                    onClick={() => {
                      hapticLight()
                      setPickingDate('end')
                    }}
                    aria-label={`结束日期 ${endDate}`}
                  >
                    <em>止</em>
                    <b>{endDate}</b>
                  </button>
                </div>
              </div>

              {/* 2. 实时贴纸收集预览条 */}
              <div className="csheet-preview-card">
                <div className="csheet-preview-head">
                  <span className="csheet-found-pill">
                    <Icon name="stickers" size={14} />
                    <span>
                      {isCurated
                        ? `找到 ${collected.summary.recordedDays} 天 · 共 ${collected.totalAvailable} 枚，精选 ${collected.stickers.length} 枚展示`
                        : `找到 ${collected.summary.recordedDays} 天 · ${collected.stickers.length} 枚贴纸`}
                    </span>
                  </span>

                  {(isCurated || collected.decoCount > 0) && (
                    <div className="csheet-preview-tools">
                      {isCurated && (
                        <button
                          type="button"
                          className="csheet-recurate-btn"
                          onClick={() => {
                            hapticLight()
                            setCurateSeed((s) => s + 1)
                          }}
                        >
                          <Icon name="sparkles" size={12} />
                          换一批
                        </button>
                      )}
                      {collected.decoCount > 0 && (
                        <button
                          type="button"
                          className={'csheet-deco-toggle' + (includeDeco ? ' on' : '')}
                          aria-pressed={includeDeco}
                          onClick={() => {
                            hapticLight()
                            setIncludeDeco((v) => !v)
                            setCurateSeed(0)
                          }}
                        >
                          {includeDeco && <Icon name="check" size={12} />}
                          含装饰贴纸
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {collected.stickers.length > 0 ? (
                  <div className="csheet-sticker-strip" aria-label="将参与排版的贴纸预览">
                    {collected.stickers.map((s, idx) => (
                      <div key={s.id} className="csheet-sticker-chip">
                        <div
                          className="csheet-sticker-box"
                          style={{ transform: `rotate(${idx % 2 === 0 ? -2.5 : 2.5}deg)` }}
                        >
                          <StickerImg imgId={s.imgId} className={s.flipX ? 'flipped' : undefined} />
                        </div>
                        <span className="csheet-sticker-date">{shortMD(s.date)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="csheet-empty-strip">
                    <p>这段时间里还没有贴纸，试着换个时间段或先拍一张吧</p>
                    {markedDates.size > 0 && (
                      <button
                        type="button"
                        className="csheet-empty-action"
                        onClick={jumpToAllStickerDates}
                      >
                        切到有贴纸的日期范围
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* 3. 自动排版风格（2×2） */}
              <div className="csheet-section">
                <span className="csheet-label">自动排版风格</span>
                <div className="csheet-layout-grid" role="radiogroup" aria-label="选择排版风格">
                  {COLLECTION_LAYOUTS.map((item) => {
                    const active = layout === item.key
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={'csheet-layout-card' + (active ? ' on' : '')}
                        onClick={() => {
                          hapticLight()
                          setLayout(item.key)
                        }}
                      >
                        <LayoutSchematic layout={item.key} />
                        <div className="csheet-layout-body">
                          <div className="csheet-layout-top">
                            <b>{item.name}</b>
                            <span className="csheet-layout-cap">
                              最多 {COLLECTION_LAYOUT_LIMITS[item.key]} 枚
                            </span>
                          </div>
                          <span className="csheet-layout-desc">{item.desc}</span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* 4. 底纸与标题 */}
              <div className="csheet-section">
                <span className="csheet-label">底纸与标题</span>
                <div className="csheet-paper-row" role="radiogroup" aria-label="选择底纸">
                  {PAPER_CHOICES.map((k) => {
                    const active = paper === k
                    return (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={'csheet-paper-btn' + (active ? ' on' : '')}
                        onClick={() => {
                          hapticLight()
                          setPaper(k)
                        }}
                      >
                        <span className="csheet-paper-dot" style={paperCss(k)} aria-hidden="true" />
                        {PAPERS[k].name}
                      </button>
                    )
                  })}
                </div>

                <label className="csheet-title-field">
                  <span>标题</span>
                  <input
                    type="text"
                    maxLength={32}
                    value={title}
                    placeholder={titlePlaceholder}
                    onChange={(e) => {
                      const val = e.target.value
                      setTitle(val)
                      setTitleEdited(val.trim().length > 0)
                    }}
                  />
                </label>
              </div>

              {/* 5. 生成主按钮 */}
              <div className="csheet-cta-wrap">
                <button
                  type="button"
                  className="btn primary big"
                  disabled={collected.stickers.length === 0 || creating}
                  onClick={() => void handleCreate()}
                >
                  <Icon name="sparkles" size={18} />
                  {creating ? '正在生成合集…' : '生成独立合集'}
                </button>
              </div>
            </>
          )}
        </div>
      </Sheet>

      {pickingDate && (
        <DatePickerSheet
          value={pickingDate === 'start' ? startDate : endDate}
          maxDate={today}
          markedDates={markedDates}
          onSelect={handlePickDate}
          onClose={() => setPickingDate(null)}
        />
      )}
    </>
  )
}
