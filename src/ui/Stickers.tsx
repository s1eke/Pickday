// 贴纸库：实拍日常主角贴纸（配手账便签寄语） + 手账装饰贴纸（精简拼贴预览卡）
import { useEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import { inferThingFromCustomName, rerollComment } from '../ai/comment'
import { CATEGORY_NAME } from '../ai/taxonomy'
import type { Category, Thing } from '../ai/taxonomy'
import { useBack } from '../lib/backstack'
import { cnDate } from '../lib/dates'
import { shareFile } from '../lib/platform'
import { getImage, removeFromLibrary } from '../lib/store'
import { TIP_FONT } from '../lib/tipstyle'
import type { Page, StickerMeta } from '../lib/types'
import { StickerImg, toast } from './common'
import { TypeText, cssVars, flash, spin, useClosing, useTilt } from './fx'
import { Icon, ThingIcon } from './icons'
import './stickers.css'

export type DecoGroup = 'tape' | 'clip' | 'stamp' | 'accent'

export type DecoMeta = StickerMeta & {
  builtin?: boolean
  defaultComment?: string
  decorative?: boolean
  decoGroup?: DecoGroup
  decoHint?: string
  defaultSize?: number
}

export const isBuiltinMeta = (s: StickerMeta): boolean =>
  Boolean((s as DecoMeta).builtin || s.imgId.startsWith('builtin:'))

export const isDecoMeta = (s: StickerMeta): boolean =>
  Boolean((s as DecoMeta).decorative || isBuiltinMeta(s))

export const DECO_GROUP_ORDER: DecoGroup[] = ['tape', 'clip', 'stamp', 'accent']

export const DECO_GROUP_LABELS: Record<DecoGroup, string> = {
  tape: '胶带纸条',
  clip: '夹子票根',
  stamp: '印章火漆',
  accent: '压花星芒',
}

const ALL_CATEGORIES = Object.keys(CATEGORY_NAME) as Category[]

export type StickerMetaPatch = { label?: string; category?: string; decorative?: boolean }

interface Props {
  library: StickerMeta[]
  pages?: Page[]
  onChange: () => void
  onUse: (s: StickerMeta) => void
  onCapture: () => void
  onOpenPage?: (date: string) => void
  onUpdateSticker?: (imgId: string, patch: StickerMetaPatch) => Promise<void>
}

function BuiltinSpark({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 1.4L9.65 6.35L14.6 8L9.65 9.65L8 14.6L6.35 9.65L1.4 8L6.35 6.35L8 1.4Z"
        fill="#f5b855"
        stroke="#4a382c"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="1.1" fill="#fffaf2" />
    </svg>
  )
}

export function DecoGroupIcon({ group, size = 14 }: { group: DecoGroup; size?: number }): JSX.Element {
  const sw = 1.75
  switch (group) {
    case 'tape':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <g transform="rotate(-12 12 12)">
            <path
              d="M3.8 8.2L5 9.7L3.8 11.2L5 12.7L3.8 14.2L5 15.8H20.2L19 14.2L20.2 12.7L19 11.2L20.2 9.7L19 8.2H3.8Z"
              fill="#ffd88a"
              fillOpacity={0.68}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinejoin="round"
            />
            <path
              d="M9 8.5L7.3 15.5M13.6 8.5L11.9 15.5M17.8 8.5L16.1 15.5"
              stroke="currentColor"
              strokeWidth={1.35}
              strokeLinecap="round"
              strokeOpacity={0.75}
            />
          </g>
        </svg>
      )
    case 'clip':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <g transform="rotate(20 12 12)">
            <rect x="8.3" y="5.2" width="6.8" height="13.2" rx="3.4" fill="#ffd88a" fillOpacity={0.5} />
            <path
              d="M8.8 15.4V7.4C8.8 5.47 10.37 3.9 12.3 3.9C14.23 3.9 15.8 5.47 15.8 7.4V16.1C15.8 18.47 13.87 20.4 11.5 20.4C9.13 20.4 7.2 18.47 7.2 16.1V9.2C7.2 7.82 8.32 6.7 9.7 6.7C11.08 6.7 12.2 7.82 12.2 9.2V15.2"
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      )
    case 'stamp':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle
            cx="12"
            cy="12"
            r="8.3"
            fill="#f6b8ae"
            fillOpacity={0.7}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <circle
            cx="12"
            cy="12"
            r="5.3"
            stroke="currentColor"
            strokeWidth={1.25}
            strokeDasharray="2.1 1.8"
          />
          <path
            d="M12 14.5C12 14.5 9.3 12.7 9.3 10.9C9.3 9.95 10.05 9.3 10.9 9.3C11.45 9.3 11.85 9.6 12 10C12.15 9.6 12.55 9.3 13.1 9.3C13.95 9.3 14.7 9.95 14.7 10.9C14.7 12.7 12 14.5 12 14.5Z"
            fill="currentColor"
          />
        </svg>
      )
    case 'accent':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M11 3.6L12.95 9.05L18.4 11L12.95 12.95L11 18.4L9.05 12.95L3.6 11L9.05 9.05L11 3.6Z"
            fill="#ffd88a"
            fillOpacity={0.75}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M18.6 3.6V7.2M16.8 5.4H20.4"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
          />
          <circle cx="17.8" cy="17.8" r="1.25" fill="currentColor" />
        </svg>
      )
  }
}

type SourceFilter = 'all' | 'mine' | 'builtin' | 'memories'

interface MemorySubjectGroup {
  key: string
  label: string
  category: Category
  stickers: StickerMeta[]
  representative: StickerMeta
  dates: string[]
  months: string[]
  totalCount: number
  latestTs: number
}

function formatMonthChips(dates: string[], stickers: StickerMeta[]): string[] {
  const ymSet = new Set<string>()
  for (const d of dates) {
    const m = /^(\d{4})-(\d{2})/.exec(d)
    if (m) ymSet.add(`${m[1]}-${m[2]}`)
  }
  if (ymSet.size === 0) {
    for (const s of stickers) {
      const dt = new Date(s.createdAt)
      ymSet.add(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`)
    }
  }
  const sorted = [...ymSet].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
  const years = new Set(sorted.map((ym) => ym.slice(0, 4)))
  const multiYear = years.size > 1
  return sorted.map((ym) => {
    const [y, mo] = ym.split('-')
    return multiYear ? `${y.slice(2)}年${Number(mo)}月` : `${Number(mo)}月`
  })
}

function resolveStickerThing(s: StickerMeta, library: StickerMeta[]): Thing | null {
  if (s.label) {
    if (s.category && s.category !== 'generic') {
      return { name: s.label, category: s.category as Category }
    }
    return inferThingFromCustomName(s.label, library)
  }
  if (s.category && s.category !== 'generic') {
    const cat = s.category as Category
    return { name: CATEGORY_NAME[cat] ?? '', category: cat }
  }
  return null
}

function formatCaptureDate(ts: number): string {
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日 拾光`
}

export function Stickers({ library, pages, onChange, onUse, onCapture, onOpenPage, onUpdateSticker }: Props) {
  const [cur, setCur] = useState<StickerMeta | null>(null)
  const [source, setSource] = useState<SourceFilter>('all')
  const [filter, setFilter] = useState<string>('all')
  const [query, setQuery] = useState<string>('')

  const userCount = library.filter((s) => !isBuiltinMeta(s)).length
  const decoCount = library.filter(isDecoMeta).length

  const activeSource: SourceFilter =
    ((source === 'mine' || source === 'memories') && userCount === 0) ||
    (source === 'builtin' && decoCount === 0)
      ? 'all'
      : source

  const bySource =
    activeSource === 'mine'
      ? library.filter((s) => !isBuiltinMeta(s))
      : activeSource === 'builtin'
        ? library.filter(isDecoMeta)
        : library

  const userCats = [
    ...new Set(
      bySource
        .filter((s) => (activeSource === 'mine' ? !isBuiltinMeta(s) : !isDecoMeta(s)))
        .map((s) => s.category)
        .filter(Boolean),
    ),
  ] as Category[]

  const decoGroups = DECO_GROUP_ORDER.filter((g) =>
    bySource.some((s) => isBuiltinMeta(s) && (s as DecoMeta).decoGroup === g),
  )

  const hasCustomDeco = bySource.some((s) => !isBuiltinMeta(s) && isDecoMeta(s))

  const showFilterRow =
    activeSource !== 'memories' && (decoGroups.length > 0 || hasCustomDeco || userCats.length > 1)

  const activeFilter =
    filter === 'all' ||
    (filter === 'deco:custom' && hasCustomDeco) ||
    (filter.startsWith('deco:') && decoGroups.includes(filter.slice(5) as DecoGroup)) ||
    (filter.startsWith('cat:') && userCats.includes(filter.slice(4) as Category))
      ? filter
      : 'all'

  const byFilter =
    activeFilter === 'all'
      ? bySource
      : activeFilter === 'deco:custom'
        ? bySource.filter((s) => !isBuiltinMeta(s) && isDecoMeta(s))
        : activeFilter.startsWith('deco:')
          ? bySource.filter((s) => isBuiltinMeta(s) && (s as DecoMeta).decoGroup === activeFilter.slice(5))
          : bySource.filter(
              (s) =>
                (activeSource === 'mine' ? !isBuiltinMeta(s) : !isDecoMeta(s)) &&
                s.category === activeFilter.slice(4),
            )

  const normalizedQuery = query.trim().toLowerCase()
  const shown = normalizedQuery
    ? byFilter.filter((s) => {
        const meta = s as DecoMeta
        const label = (s.label ?? '').toLowerCase()
        const catName = s.category ? (CATEGORY_NAME[s.category as Category] ?? '').toLowerCase() : ''
        const decoGroupLabel = meta.decoGroup ? DECO_GROUP_LABELS[meta.decoGroup].toLowerCase() : ''
        const decoHint = (meta.decoHint ?? '').toLowerCase()
        const customDecoWord = !isBuiltinMeta(s) && isDecoMeta(s) ? '自制装饰 装饰贴纸' : ''
        return (
          label.includes(normalizedQuery) ||
          catName.includes(normalizedQuery) ||
          decoGroupLabel.includes(normalizedQuery) ||
          decoHint.includes(normalizedQuery) ||
          customDecoWord.includes(normalizedQuery)
        )
      })
    : byFilter

  // 常客图鉴聚合：按归一化主题名汇总自拍贴纸、出镜次数、活跃月份和可点击跳转日期
  const memoryGroups = useMemo<MemorySubjectGroup[]>(() => {
    const userStickers = library.filter((s) => !isBuiltinMeta(s))
    if (userStickers.length === 0) return []

    // 预建 imgId -> 出镜日期列表索引
    const datesByImg = new Map<string, Set<string>>()
    for (const p of pages ?? []) {
      if (!p?.date) continue
      for (const it of p.items) {
        if (it.kind !== 'sticker') continue
        let set = datesByImg.get(it.imgId)
        if (!set) {
          set = new Set<string>()
          datesByImg.set(it.imgId, set)
        }
        set.add(p.date)
      }
    }

    const byKey = new Map<string, StickerMeta[]>()
    for (const s of userStickers) {
      const cleanLabel = s.label?.trim()
      if (!cleanLabel) continue
      const key = cleanLabel.toLowerCase()
      const arr = byKey.get(key)
      if (arr) arr.push(s)
      else byKey.set(key, [s])
    }

    const groups: MemorySubjectGroup[] = []
    for (const [key, list] of byKey) {
      list.sort((a, b) => b.createdAt - a.createdAt)
      const rep = list[0]
      const dateSet = new Set<string>()
      const catScore = new Map<Category, number>()
      for (const s of list) {
        const ds = datesByImg.get(s.imgId)
        if (ds) for (const d of ds) dateSet.add(d)
        const c = (s.category && s.category in CATEGORY_NAME ? s.category : 'generic') as Category
        catScore.set(c, (catScore.get(c) ?? 0) + 1)
      }
      const dates = [...dateSet].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
      const topCat =
        [...catScore.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
        ((rep.category as Category | undefined) ?? 'generic')
      const totalCount = Math.max(list.length, dates.length)
      groups.push({
        key,
        label: rep.label!.trim(),
        category: topCat,
        stickers: list,
        representative: rep,
        dates,
        months: formatMonthChips(dates, list),
        totalCount,
        latestTs: rep.createdAt,
      })
    }

    groups.sort((a, b) => {
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount
      const aDate = a.dates[0] ?? ''
      const bDate = b.dates[0] ?? ''
      if (aDate !== bDate) return aDate < bDate ? 1 : -1
      return b.latestTs - a.latestTs
    })
    return groups
  }, [library, pages])

  const frequentCount = useMemo(() => memoryGroups.filter((g) => g.totalCount >= 2).length, [memoryGroups])

  const filteredMemoryGroups = useMemo(() => {
    if (!normalizedQuery) return memoryGroups
    return memoryGroups.filter((g) => {
      const catName = (CATEGORY_NAME[g.category] ?? '').toLowerCase()
      return (
        g.label.toLowerCase().includes(normalizedQuery) ||
        catName.includes(normalizedQuery) ||
        g.months.some((m) => m.toLowerCase().includes(normalizedQuery))
      )
    })
  }, [memoryGroups, normalizedQuery])

  const frequentMemoryList = useMemo(
    () => filteredMemoryGroups.filter((g) => g.totalCount >= 2),
    [filteredMemoryGroups],
  )
  const memoryDisplayList = frequentMemoryList.length > 0 ? frequentMemoryList : filteredMemoryGroups.slice(0, 8)
  const showingMemoryPreview = frequentMemoryList.length === 0 && memoryDisplayList.length > 0

  const pickSource = (next: SourceFilter) => {
    setSource(next)
    setFilter('all')
  }

  const save = async (s: StickerMeta) => {
    const blob = await getImage(s.imgId)
    if (!blob) return
    const ext = blob.type === 'image/webp' ? 'webp' : 'png'
    const r = await shareFile(blob, `贴纸-${s.label ?? s.imgId}.${ext}`, s.label ?? '贴纸')
    if (r === 'saved') toast('已保存图片')
    setCur(null)
  }

  const remove = async (s: StickerMeta) => {
    if (isBuiltinMeta(s)) return
    await removeFromLibrary(s.imgId)
    setCur(null)
    onChange()
    toast('已从贴纸库删除')
  }

  const subtitle =
    userCount > 0 && decoCount > 0
      ? `拍下 ${userCount} 张贴纸 · ${decoCount} 款手账装饰贴纸`
      : userCount > 0
        ? `拍下 ${userCount} 张日常主角，随时贴进今天`
        : decoCount > 0
          ? `内置 ${decoCount} 款手账装饰贴纸 · 拍下日常小物做主角`
          : '拍过的东西都收在这里，变成专属贴纸'

  return (
    <div className="home stk-page">
      <header className="home-head stk-head">
        <div className="stk-head-main">
          <h1>我的贴纸</h1>
          <p className="stk-head-sub">{subtitle}</p>
        </div>
        <button className="stk-capture-pill" onClick={onCapture}>
          <Icon name="camera" size={15} active />
          <span>+ 拍贴纸</span>
        </button>
      </header>

      {library.length === 0 ? (
        <div className="today-card">
          <div className="today-emoji">
            <Icon name="scissors-illust" size={40} />
          </div>
          <div className="today-text">
            <b>贴纸库还是空的</b>
            <span>拍照后会自动把主体抠出来，变成一张带白边的贴纸</span>
            <div className="today-actions">
              <button className="btn primary" onClick={onCapture}>
                拍一张试试
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {userCount === 0 && (
            <div className="stk-invite-banner">
              <div className="stk-invite-badge" aria-hidden="true">
                <Icon name="scissors-illust" size={28} />
              </div>
              <div className="stk-invite-body">
                <p>拍一张手边的日常小物做主角，再用胶带印章拼贴点缀</p>
              </div>
              <button className="stk-invite-btn" onClick={onCapture}>
                拍一张试试
              </button>
            </div>
          )}

          <div className="stk-search-wrap" role="search">
            <span className="stk-search-ic" aria-hidden="true">
              <Icon name="search" size={16} />
            </span>
            <input
              type="search"
              className="stk-search-input"
              placeholder="搜索贴纸名称、分类或拼贴用法…"
              aria-label="搜索贴纸"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="stk-search-clear"
                onClick={() => setQuery('')}
                aria-label="清空搜索"
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>

          <div className="stk-source-row" role="tablist" aria-label="贴纸来源">
            <button
              className={'stk-src-pill' + (activeSource === 'all' ? ' on' : '')}
              onClick={() => pickSource('all')}
            >
              全部 <i>{library.length}</i>
            </button>
            {userCount > 0 && (
              <button
                className={'stk-src-pill' + (activeSource === 'mine' ? ' on' : '')}
                onClick={() => pickSource('mine')}
              >
                我拍的 <i>{userCount}</i>
              </button>
            )}
            {decoCount > 0 && (
              <button
                className={'stk-src-pill' + (activeSource === 'builtin' ? ' on' : '')}
                onClick={() => pickSource('builtin')}
              >
                装饰贴纸 <i>{decoCount}</i>
              </button>
            )}
            {userCount > 0 && (
              <button
                className={'stk-src-pill mem' + (activeSource === 'memories' ? ' on' : '')}
                onClick={() => pickSource('memories')}
              >
                常客图鉴 <i>{frequentCount > 0 ? frequentCount : memoryGroups.length}</i>
              </button>
            )}
          </div>

          {showFilterRow && (
            <div className="chips stk-cat-chips">
              <button className={activeFilter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
                全部
              </button>
              {userCats.map((c) => (
                <button
                  key={'cat:' + c}
                  className={activeFilter === 'cat:' + c ? 'on' : ''}
                  onClick={() => setFilter('cat:' + c)}
                >
                  <ThingIcon thing={{ name: '', category: c }} size={14} />
                  {CATEGORY_NAME[c] ?? c}
                </button>
              ))}
              {userCats.length > 0 && (decoGroups.length > 0 || hasCustomDeco) && (
                <i className="stk-chip-sep" aria-hidden="true" />
              )}
              {hasCustomDeco && (
                <button
                  key="deco:custom"
                  className={activeFilter === 'deco:custom' ? 'on' : ''}
                  onClick={() => setFilter('deco:custom')}
                >
                  <BuiltinSpark size={12} />
                  自制装饰
                </button>
              )}
              {decoGroups.map((g) => (
                <button
                  key={'deco:' + g}
                  className={activeFilter === 'deco:' + g ? 'on' : ''}
                  onClick={() => setFilter('deco:' + g)}
                >
                  <DecoGroupIcon group={g} size={14} />
                  {DECO_GROUP_LABELS[g]}
                </button>
              ))}
            </div>
          )}

          {activeSource === 'memories' ? (
            memoryDisplayList.length === 0 ? (
              <div className="stk-empty-search" role="status">
                <div className="stk-empty-ic" aria-hidden="true">
                  <Icon name={normalizedQuery ? 'search' : 'sparkles'} size={26} />
                </div>
                <b>{normalizedQuery ? `图鉴里没找到「${query.trim()}」` : '常客图鉴还没点亮'}</b>
                <span>
                  {normalizedQuery
                    ? '换个关键词试试，或清空搜索看看全部主题'
                    : '给拍下的日常贴纸起个名字，同一样常客拍到 2 次就会自动归档到这里'}
                </span>
                {normalizedQuery && (
                  <div className="stk-empty-actions">
                    <button type="button" className="stk-empty-btn" onClick={() => setQuery('')}>
                      清空搜索
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="stk-mem-gallery">
                <div className={'stk-mem-banner' + (showingMemoryPreview ? ' hint' : '')}>
                  <span className="stk-mem-banner-ic" aria-hidden="true">
                    <Icon name="sparkles" size={16} />
                  </span>
                  <p>
                    {showingMemoryPreview
                      ? '同一主题拍到或贴满 2 次将解锁「常客」勋章，先看看你最近的日常主角'
                      : `已点亮 ${frequentMemoryList.length} 位日常常客，点日期可直达对应手账页`}
                  </p>
                </div>

                {memoryDisplayList.map((g, idx) => (
                  <article
                    key={g.key}
                    className="stk-mem-card"
                    style={cssVars({ '--i': Math.min(idx, 12) })}
                  >
                    <button
                      type="button"
                      className="stk-mem-thumb"
                      onClick={() => setCur(g.representative)}
                      title={`查看「${g.label}」贴纸详情`}
                      aria-label={`查看 ${g.label} 贴纸详情`}
                    >
                      <StickerImg imgId={g.representative.imgId} />
                    </button>
                    <div className="stk-mem-body">
                      <div className="stk-mem-head">
                        <span className="stk-mem-name">
                          <ThingIcon thing={{ name: g.label, category: g.category }} size={15} />
                          <b>{g.label}</b>
                        </span>
                        <span className={'stk-mem-count' + (g.totalCount >= 2 ? ' hot' : '')}>
                          出现 {g.totalCount} 次
                        </span>
                      </div>

                      <div className="stk-mem-months" aria-label="活跃月份">
                        <span className="stk-mem-cat">{CATEGORY_NAME[g.category] ?? '日常'}</span>
                        {g.months.slice(0, 4).map((mo) => (
                          <span key={mo} className="stk-mem-month-chip">
                            {mo}
                          </span>
                        ))}
                        {g.months.length > 4 && (
                          <span className="stk-mem-month-chip more">+{g.months.length - 4}</span>
                        )}
                      </div>

                      {g.dates.length > 0 ? (
                        <div className="stk-mem-dates">
                          {g.dates.slice(0, 5).map((date) => (
                            <button
                              key={date}
                              type="button"
                              className="stk-footprint-pill"
                              onClick={() => onOpenPage?.(date)}
                              title={`打开 ${cnDate(date)} 手账`}
                            >
                              <span>{cnDate(date)}</span>
                              <Icon name="chevron-right" size={11} />
                            </button>
                          ))}
                          {g.dates.length > 5 && (
                            <span className="stk-footprint-more">+{g.dates.length - 5}</span>
                          )}
                        </div>
                      ) : (
                        <div className="stk-mem-nodate">仅收在贴纸库，点左侧缩略图可贴进今天</div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )
          ) : shown.length === 0 ? (
            <div className="stk-empty-search" role="status">
              <div className="stk-empty-ic" aria-hidden="true">
                <Icon name="search" size={26} />
              </div>
              <b>{normalizedQuery ? `没有找到「${query.trim()}」` : '这个分类下还没有贴纸'}</b>
              <span>{normalizedQuery ? '换个关键词试试，或清空搜索看看全部贴纸' : '切换其他分类，或拍一张新贴纸吧'}</span>
              <div className="stk-empty-actions">
                {normalizedQuery && (
                  <button type="button" className="stk-empty-btn" onClick={() => setQuery('')}>
                    清空搜索
                  </button>
                )}
                {(activeSource !== 'all' || activeFilter !== 'all') && (
                  <button
                    type="button"
                    className="stk-empty-btn ghost"
                    onClick={() => {
                      setSource('all')
                      setFilter('all')
                      setQuery('')
                    }}
                  >
                    查看全部贴纸
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="lib-grid page stk-grid" key={activeSource + ':' + activeFilter}>
              {shown.map((s, i) => {
                const deco = isDecoMeta(s)
                return (
                  <button
                    key={s.imgId}
                    className={'lib-cell stk-cell' + (deco ? ' is-builtin' : ' is-user')}
                    style={cssVars({ '--i': Math.min(i, 15) })}
                    onClick={() => setCur(s)}
                  >
                    {deco && (
                      <span className="stk-cell-spark" title="装饰贴纸">
                        <BuiltinSpark />
                      </span>
                    )}
                    <div className="stk-cell-art">
                      <StickerImg imgId={s.imgId} />
                    </div>
                    {s.label && <em className="stk-cell-tag">{s.label}</em>}
                  </button>
                )
              })}
            </div>
          )}
        </>
      )}

      {cur && (
        <StickerPreviewModal
          key={cur.imgId}
          sticker={cur}
          library={library}
          pages={pages}
          onClose={() => setCur(null)}
          onUse={(chosen) => {
            setCur(null)
            onUse(chosen)
          }}
          onSave={save}
          onRemove={remove}
          onChange={onChange}
          onOpenPage={onOpenPage}
          onUpdateSticker={async (imgId, patch) => {
            await onUpdateSticker?.(imgId, patch)
            setCur((prev) => {
              if (!prev || prev.imgId !== imgId) return prev
              return {
                ...prev,
                ...('label' in patch ? { label: patch.label } : {}),
                ...('category' in patch ? { category: patch.category } : {}),
                ...('decorative' in patch ? { decorative: patch.decorative } : {}),
              }
            })
          }}
        />
      )}
    </div>
  )
}

interface ModalProps {
  sticker: StickerMeta
  library: StickerMeta[]
  pages?: Page[]
  onClose: () => void
  onUse: (s: StickerMeta) => void
  onSave: (s: StickerMeta) => void
  onRemove: (s: StickerMeta) => void
  onChange: () => void
  onOpenPage?: (date: string) => void
  onUpdateSticker?: (imgId: string, patch: StickerMetaPatch) => Promise<void>
}

function StickerPreviewModal(props: ModalProps) {
  if (isBuiltinMeta(props.sticker)) {
    return <DecoStickerPreviewModal {...props} />
  }
  return <UserStickerPreviewModal {...props} />
}

/** 精简装饰预览卡：手账拼贴底座 + 一句话拼贴小贴士 + 直接贴上今天 */
function DecoStickerPreviewModal({ sticker, onClose, onUse, onSave }: ModalProps) {
  const [closing, close] = useClosing(onClose, 200)
  useBack(close)

  const stageRef = useRef<HTMLDivElement>(null)
  useTilt(stageRef)

  const meta = sticker as DecoMeta
  const group: DecoGroup = meta.decoGroup ?? 'accent'
  const groupLabel = meta.decoGroup ? DECO_GROUP_LABELS[meta.decoGroup] : '拼贴点缀'
  const hint = meta.decoHint?.trim() || '贴在手账照片边角或空白处，自由旋转缩放做拼贴点缀'

  return (
    <div className={'sheet-mask stk-modal-mask' + (closing ? ' closing' : '')} onClick={close}>
      <div
        className="stk-modal stk-deco-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={sticker.label ?? '装饰贴纸预览'}
      >
        <div className="stk-modal-grip" />
        <button className="stk-modal-close" onClick={close} aria-label="关闭">
          <Icon name="close" size={17} />
        </button>

        {/* 1. 点阵/方格迷你手账拼贴展示台（~136px 高，支持触摸倾斜） */}
        <div className="stk-deco-showcase">
          <div className="stk-deco-stage" ref={stageRef}>
            <i className="stk-deco-mat" aria-hidden="true" />
            <StickerImg imgId={sticker.imgId} className="stk-deco-stage-img" />
          </div>
          <div className="stk-meta-row">
            <span className="stk-meta-pill name">
              <DecoGroupIcon group={group} size={15} />
              <span>{sticker.label ?? '手账装饰'}</span>
            </span>
            <span className="stk-meta-pill builtin">
              <BuiltinSpark size={12} />
              {groupLabel} · 手账装饰
            </span>
          </div>
        </div>

        {/* 2. 温暖精简的拼贴小贴士条（无评语编辑框、无换一句） */}
        <div className="stk-deco-tip">
          <div className="stk-deco-tip-head">
            <span className="stk-deco-tip-kicker">
              <i />
              拼贴小贴士
            </span>
            <span className="stk-deco-tip-badge">{groupLabel}</span>
          </div>
          <p className="stk-deco-tip-text">{hint}</p>
          <div className="stk-deco-tip-note">
            <Icon name="resize-handle" size={13} />
            <span>贴上画布后单击即可旋转、缩放或调整上下层级</span>
          </div>
        </div>

        {/* 3. 底部操作：贴到今天 + 保存 / 分享（无删除按钮） */}
        <div className="stk-actions">
          <button className="btn primary stk-btn-use" onClick={() => onUse(sticker)}>
            <Icon name="journal" size={18} active />
            贴到今天
          </button>
          <div className="stk-actions-sub">
            <button className="btn stk-btn-sub" onClick={() => onSave(sticker)}>
              <Icon name="share" size={15} />
              保存 / 分享
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 实拍主角贴纸详情卡：小巧标本展示台 + 放大的手账寄语便签卡 + 常客足迹 */
function UserStickerPreviewModal({
  sticker,
  library,
  pages,
  onClose,
  onUse,
  onSave,
  onRemove,
  onChange,
  onOpenPage,
  onUpdateSticker,
}: ModalProps) {
  const [closing, close] = useClosing(onClose, 200)
  useBack(close)

  const [curLabel, setCurLabel] = useState<string>(sticker.label ?? '')
  const [curCategory, setCurCategory] = useState<string | undefined>(sticker.category)
  const [curDecorative, setCurDecorative] = useState<boolean>(Boolean((sticker as DecoMeta).decorative))
  const [togglingDeco, setTogglingDeco] = useState(false)

  const effectiveSticker = useMemo<StickerMeta>(
    () => ({
      ...sticker,
      label: curLabel || undefined,
      category: curCategory,
      decorative: curDecorative,
    }),
    [sticker, curLabel, curCategory, curDecorative],
  )

  const thing = useMemo(() => resolveStickerThing(effectiveSticker, library), [effectiveSticker, library])
  const catKey = (thing?.category ?? (effectiveSticker.category as Category | undefined) ?? 'generic') as Category
  const catLabel = CATEGORY_NAME[catKey] ?? '日常'

  const [metaEditing, setMetaEditing] = useState(false)
  const [editLabel, setEditLabel] = useState('')
  const [editCat, setEditCat] = useState<Category>(catKey)
  const [catPicked, setCatPicked] = useState(false)
  const [savingMeta, setSavingMeta] = useState(false)
  const catPickerRef = useRef<HTMLDivElement>(null)

  const previewEditCat: Category = useMemo(() => {
    const trimmed = editLabel.trim()
    if (!catPicked && trimmed && trimmed !== curLabel.trim()) {
      const inferred = inferThingFromCustomName(trimmed, library)
      if (inferred) return inferred.category
    }
    return editCat
  }, [catPicked, editLabel, curLabel, library, editCat])

  useEffect(() => {
    if (!metaEditing) return
    const activeChip = catPickerRef.current?.querySelector<HTMLButtonElement>('button.on')
    activeChip?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }, [metaEditing, previewEditCat])

  const openMetaEditor = () => {
    setEditLabel(curLabel)
    setEditCat(catKey)
    setCatPicked(false)
    setMetaEditing(true)
  }

  const cancelMetaEditor = () => {
    setMetaEditing(false)
  }

  const saveMetaEditor = async () => {
    if (savingMeta) return
    const nextLabel = editLabel.trim().slice(0, 12)
    const labelChanged = nextLabel !== curLabel.trim()
    let nextCat: Category = editCat
    if (labelChanged && !catPicked && nextLabel) {
      const inferred = inferThingFromCustomName(nextLabel, library)
      if (inferred) nextCat = inferred.category
    }
    setSavingMeta(true)
    try {
      await onUpdateSticker?.(sticker.imgId, {
        label: nextLabel || undefined,
        category: nextCat,
      })
      setCurLabel(nextLabel)
      setCurCategory(nextCat)
      setMetaEditing(false)
      onChange()
      toast('已更新贴纸名称，下次拍照会自动记住')
    } finally {
      setSavingMeta(false)
    }
  }

  const footprintDates = useMemo(() => {
    if (!pages || pages.length === 0) return []
    const targetLabel = effectiveSticker.label?.trim()
    const matchedIds = new Set<string>([effectiveSticker.imgId])
    if (targetLabel) {
      for (const s of library) {
        if (s.label?.trim() === targetLabel) {
          matchedIds.add(s.imgId)
        }
      }
    }
    const seen = new Set<string>()
    for (const p of pages) {
      if (!p?.date || seen.has(p.date)) continue
      const hit = p.items.some((it) => it.kind === 'sticker' && matchedIds.has(it.imgId))
      if (hit) seen.add(p.date)
    }
    return [...seen].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
  }, [pages, library, effectiveSticker.imgId, effectiveSticker.label])

  const [previewTip, setPreviewTip] = useState<string>(() => {
    const preset = (sticker as DecoMeta).defaultComment?.trim()
    if (preset) return preset
    const others = library.filter((s) => s.imgId !== sticker.imgId && !isDecoMeta(s))
    return rerollComment('', {
      thing,
      now: new Date(sticker.createdAt),
      library: others,
    })
  })
  const [draft, setDraft] = useState<string | null>(null)

  const specimenRef = useRef<HTMLDivElement>(null)
  const noteCardRef = useRef<HTMLDivElement>(null)
  const diceRef = useRef<HTMLSpanElement>(null)
  useTilt(specimenRef)

  const commitDraft = () => {
    if (draft !== null) {
      const cleaned = draft.trim()
      if (cleaned) setPreviewTip(cleaned)
    }
    setDraft(null)
  }

  const reroll = () => {
    const current = (draft !== null ? draft : previewTip).trim() || previewTip
    const others = library.filter((s) => s.imgId !== sticker.imgId && !isDecoMeta(s))
    const next = rerollComment(current, {
      thing,
      now: new Date(sticker.createdAt),
      library: others,
    })
    setPreviewTip(next)
    setDraft(null)
    spin(diceRef.current)
    flash(noteCardRef.current)
  }

  const handleToggleDecorative = async () => {
    if (togglingDeco) return
    const next = !curDecorative
    setTogglingDeco(true)
    try {
      await onUpdateSticker?.(sticker.imgId, { decorative: next })
      setCurDecorative(next)
      setDraft(null)
      onChange()
      toast(next ? '已设为装饰贴纸，画布点击不弹评语' : '已恢复为日常主角贴纸')
    } finally {
      setTogglingDeco(false)
    }
  }

  const handleUse = () => {
    if (curDecorative) {
      onUse(effectiveSticker)
      return
    }
    const chosen = (draft !== null ? draft : previewTip).trim() || previewTip
    onUse({ ...effectiveSticker, defaultComment: chosen } as StickerMeta)
  }

  const displayName = curLabel || thing?.name || '日常贴纸'

  return (
    <div className={'sheet-mask stk-modal-mask' + (closing ? ' closing' : '')} onClick={close}>
      <div
        className="stk-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={displayName || '贴纸详情'}
      >
        <div className="stk-modal-grip" />
        <button className="stk-modal-close" onClick={close} aria-label="关闭">
          <Icon name="close" size={17} />
        </button>

        {/* 1. 顶部小巧贴纸标本展示区 */}
        <div className={'stk-showcase' + (draft !== null || metaEditing ? ' editing' : '')}>
          <div className="stk-specimen" ref={specimenRef}>
            <StickerImg imgId={sticker.imgId} className="stk-specimen-img" />
          </div>

          {metaEditing ? (
            <div className="stk-meta-editor" role="region" aria-label="编辑贴纸名称与分类">
              <div className="stk-meta-input-row">
                <input
                  autoFocus
                  type="text"
                  className="stk-meta-input"
                  maxLength={12}
                  placeholder="起个贴纸名字，如 生椰拿铁…"
                  aria-label="贴纸名称"
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      saveMetaEditor()
                    } else if (e.key === 'Escape') {
                      e.stopPropagation()
                      cancelMetaEditor()
                    }
                  }}
                />
                <span className="stk-meta-count">{editLabel.length}/12</span>
              </div>

              <div className="stk-meta-cats" ref={catPickerRef} role="radiogroup" aria-label="选择贴纸分类">
                {ALL_CATEGORIES.map((c) => {
                  const selected = previewEditCat === c
                  return (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={'stk-meta-cat' + (selected ? ' on' : '')}
                      onClick={() => {
                        setEditCat(c)
                        setCatPicked(true)
                      }}
                    >
                      <ThingIcon thing={{ name: '', category: c }} size={13} />
                      <span>{CATEGORY_NAME[c]}</span>
                    </button>
                  )
                })}
              </div>

              <div className="stk-meta-editor-foot">
                <span className="stk-meta-editor-hint">改名后下次拍照会自动记住</span>
                <div className="stk-meta-editor-btns">
                  <button
                    type="button"
                    className="stk-chip-btn ghost"
                    onClick={cancelMetaEditor}
                    disabled={savingMeta}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="stk-chip-btn accent"
                    onClick={saveMetaEditor}
                    disabled={savingMeta}
                  >
                    <Icon name="check" size={14} />
                    {savingMeta ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="stk-meta-row">
              <button
                type="button"
                className="stk-meta-pill name editable"
                onClick={openMetaEditor}
                title="点击修改名称和分类"
                aria-label={`编辑贴纸名称：${displayName}`}
              >
                <ThingIcon thing={thing ?? { name: '', category: 'generic' }} size={15} />
                <span>{displayName}</span>
                <Icon name="edit" size={12} className="stk-meta-edit-ic" />
              </button>
              <span className="stk-meta-pill date">{formatCaptureDate(sticker.createdAt)}</span>
              {curDecorative && (
                <span className="stk-meta-pill builtin">
                  <BuiltinSpark size={12} />
                  装饰贴纸
                </span>
              )}
            </div>
          )}
        </div>

        {/* 2. 中部手账寄语便签卡（设为装饰贴纸时精简为拼贴模式说明） */}
        {curDecorative ? (
          <div className="stk-deco-tip stk-custom-deco-tip">
            <div className="stk-deco-tip-head">
              <span className="stk-deco-tip-kicker">
                <i />
                自制装饰模式
              </span>
              <span className="stk-deco-tip-badge">拼贴专用</span>
            </div>
            <p className="stk-deco-tip-text">
              贴上手账画布后单击可直接移动、旋转与缩放，不会弹出评语卡片，随时可在下方切换回日常贴纸。
            </p>
          </div>
        ) : (
          <div className="stk-note-wrap">
            <div className="stk-washi-tape" aria-hidden="true" />
            <div className="stk-note-card" ref={noteCardRef}>
              <div className="stk-note-head">
                <span className="stk-note-kicker">
                  <i />
                  TIPS · 手账便签
                </span>
                <span className="stk-note-stamp">{catLabel} · 拾光</span>
              </div>

              <div className="stk-note-body">
                <span className="stk-quote-mark open" aria-hidden="true">
                  “
                </span>
                {draft !== null ? (
                  <textarea
                    autoFocus
                    className="stk-note-textarea"
                    style={{ fontFamily: TIP_FONT }}
                    rows={3}
                    maxLength={90}
                    placeholder="写一句贴进手账的话…"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                ) : (
                  <p
                    className={'stk-note-quote' + (previewTip.length > 46 ? ' long' : '')}
                    style={{ fontFamily: TIP_FONT }}
                    onClick={() => setDraft(previewTip)}
                    title="点一下修改寄语"
                  >
                    <TypeText text={previewTip} />
                  </p>
                )}
                <span className="stk-quote-mark close" aria-hidden="true">
                  ”
                </span>
              </div>

              <div className="stk-note-foot">
                <span className="stk-note-hint">
                  {draft !== null ? `${draft.length}/90 字` : '点文字可改写寄语'}
                </span>
                <div className="stk-note-tools">
                  {draft !== null ? (
                    <>
                      <button className="stk-chip-btn ghost" onClick={() => setDraft(null)}>
                        取消
                      </button>
                      <button className="stk-chip-btn accent" onClick={commitDraft}>
                        <Icon name="check" size={14} />
                        写好了
                      </button>
                    </>
                  ) : (
                    <button className="stk-chip-btn" onClick={() => setDraft(previewTip)}>
                      <Icon name="edit" size={14} />
                      改一改
                    </button>
                  )}
                  <button className="stk-chip-btn reroll" onPointerDown={(e) => e.preventDefault()} onClick={reroll}>
                    <span className="dice" ref={diceRef}>
                      <Icon name="dice" size={15} />
                    </span>
                    换一句
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2.2 设为装饰贴纸切换行 */}
        <button
          type="button"
          role="switch"
          aria-checked={curDecorative}
          disabled={togglingDeco}
          className={'stk-deco-toggle-row' + (curDecorative ? ' on' : '')}
          onClick={handleToggleDecorative}
        >
          <span className="stk-deco-toggle-text">
            <b>设为装饰贴纸</b>
            <span>点击画布不弹评语，专用于拼贴</span>
          </span>
          <span className={'stk-switch' + (curDecorative ? ' on' : '')} aria-hidden="true">
            <i />
          </span>
        </button>

        {/* 2.5 常客足迹：按日期列出出镜过的手账页 */}
        {footprintDates.length > 0 && (
          <div className="stk-footprint" aria-label={`常客足迹，共出镜 ${footprintDates.length} 天`}>
            <div className="stk-footprint-head">
              <span className="stk-footprint-title">
                <i aria-hidden="true" />
                常客足迹 · 出镜 {footprintDates.length} 天
              </span>
            </div>
            <div className="stk-footprint-list">
              {footprintDates.slice(0, 6).map((date) => (
                <button
                  key={date}
                  type="button"
                  className="stk-footprint-pill"
                  onClick={() => {
                    onClose()
                    onOpenPage?.(date)
                  }}
                  title={`打开 ${cnDate(date)} 手账`}
                >
                  <span>{cnDate(date)}</span>
                  <Icon name="chevron-right" size={11} />
                </button>
              ))}
              {footprintDates.length > 6 && (
                <span className="stk-footprint-more" aria-label={`还有 ${footprintDates.length - 6} 天`}>
                  +{footprintDates.length - 6}
                </span>
              )}
            </div>
          </div>
        )}

        {/* 3. 底部操作按钮 */}
        <div className="stk-actions">
          <button className="btn primary stk-btn-use" onClick={handleUse}>
            <Icon name="journal" size={18} active />
            贴到今天
          </button>
          <div className="stk-actions-sub">
            <button className="btn stk-btn-sub" onClick={() => onSave(effectiveSticker)}>
              <Icon name="share" size={15} />
              保存 / 分享
            </button>
            <button className="btn danger stk-btn-sub stk-btn-del" onClick={() => onRemove(effectiveSticker)}>
              <Icon name="trash" size={15} />
              删除
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
