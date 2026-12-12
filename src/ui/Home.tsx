// 首页：今天 + 月历（含月报入口）+ 随手翻一页/那年今日 + 检索筛选与分页的历史手账
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cnDate, dateKey, friendlyDate, parseKey, weekday } from '../lib/dates'
import { isIOS, isNative, isStandalone } from '../lib/platform'
import { ensurePageThumb, type PageSummary } from '../lib/store'
import type { CollectionRecord, Page, StickerMeta } from '../lib/types'
import { HomeCalendar } from './HomeCalendar'
import { TodayPage } from './TodayPage'
import { toast } from './common'
import { cssVars, flash, spin } from './fx'
import './home-extra.css'
import {
  Icon,
  MOOD_KEYS,
  MOOD_LABELS,
  MoodIcon,
  WEATHER_KEYS,
  WEATHER_LABELS,
  WeatherIcon,
} from './icons'
import type { MoodKey, WeatherKey } from './icons'

const CollectionsSheet = lazy(() => import('./CollectionsSheet').then((m) => ({ default: m.CollectionsSheet })))
const MonthlyPosterSheet = lazy(() => import('./MonthlyPosterSheet').then((m) => ({ default: m.MonthlyPosterSheet })))
const FlipbookReader = lazy(() => import('./FlipbookReader').then((m) => ({ default: m.FlipbookReader })))

const PAGE_CHUNK = 24

function useThumb(page?: PageSummary): string | null {
  const [image, setImage] = useState<{ key: string; url: string } | null>(null)
  const date = page?.date
  const updatedAt = page?.updatedAt
  const key = date + '@' + updatedAt
  useEffect(() => {
    if (!date || updatedAt === undefined) {
      setImage(null)
      return
    }
    let alive = true
    let url: string | undefined
    void ensurePageThumb(date, updatedAt).then((blob) => {
      if (!alive || !blob) return
      url = URL.createObjectURL(blob)
      setImage({ key, url })
    })
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [date, updatedAt, key])
  return image?.key === key && page ? image.url : null
}

function Thumb({ page, index, onClick }: { page: PageSummary; index: number; onClick: () => void }) {
  const card = useRef<HTMLButtonElement>(null)
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (!card.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '240px' })
    observer.observe(card.current)
    return () => observer.disconnect()
  }, [])
  const url = useThumb(visible ? page : undefined)
  return (
    <button ref={card} className="thumb-card" style={cssVars({ '--i': Math.min(index, 8) })} onClick={onClick}>
      <div className="thumb-img">
        {url ? (
          <img src={url} alt="" decoding="async" />
        ) : (
          <span>
            {page.mood === 'unknown' ? <Icon name="journal" size={28} /> : <MoodIcon value={page.mood} size={36} />}
          </span>
        )}
      </div>
      <div className="thumb-meta">
        <b>{friendlyDate(page.date)}</b>
        <span>
          {weekday(page.date)}
          {page.weather !== 'unknown' && <WeatherIcon value={page.weather} size={15} />}
          {page.mood !== 'unknown' && <MoodIcon value={page.mood} size={15} />}
        </span>
      </div>
    </button>
  )
}

/** 连续记录了多少天（今天还没记的话从昨天算起） */
function streakOf(dates: Set<string>, today: string): number {
  const d = parseKey(today)
  if (!dates.has(dateKey(d))) d.setDate(d.getDate() - 1)
  let n = 0
  while (dates.has(dateKey(d))) {
    n++
    d.setDate(d.getDate() - 1)
  }
  return n
}

/** FNV-1a 哈希：让“随手翻一页”每天有稳定默认记忆 */
function daySeedHash(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function pageSnippet(page: PageSummary): string {
  if (page.snippet) return page.snippet
  return page.stickerCount > 0 ? `${page.stickerCount} 张贴纸 · 点开重温这一天` : '点开重温这一天的纸页'
}

function MemoryCard({
  page,
  isAnniversary,
  yearsAgo,
  canShuffle,
  onOpen,
  onShuffle,
}: {
  page: PageSummary
  isAnniversary: boolean
  yearsAgo: number
  canShuffle: boolean
  onOpen: () => void
  onShuffle: () => void
}) {
  const thumbUrl = useThumb(page)
  const cardRef = useRef<HTMLElement>(null)
  const diceRef = useRef<HTMLSpanElement>(null)
  const year = page.date.slice(0, 4)

  return (
    <article ref={cardRef} className={'memory-card' + (isAnniversary ? ' anniversary' : '')}>
      <button className="memory-main" onClick={onOpen}>
        <div className="memory-thumb">
          {thumbUrl ? <img src={thumbUrl} alt="" /> : <Icon name="journal" size={24} />}
        </div>
        <div className="memory-body">
          <div className="memory-top">
            <span className="memory-badge">{isAnniversary ? '那年今日' : '随手翻一页'}</span>
            {isAnniversary && yearsAgo > 0 && <span className="memory-ago">{yearsAgo} 年前</span>}
          </div>
          <div className="memory-date">
            <span>
              {year}年{cnDate(page.date)}
            </span>
            {page.weather !== 'unknown' && <WeatherIcon value={page.weather} size={15} />}
            {page.mood !== 'unknown' && <MoodIcon value={page.mood} size={15} />}
          </div>
          <p className="memory-snippet">{pageSnippet(page)}</p>
        </div>
      </button>
      {canShuffle && (
        <button
          className="memory-shuffle"
          type="button"
          aria-label="换一页记忆"
          onClick={() => {
            spin(diceRef.current)
            flash(cardRef.current)
            onShuffle()
          }}
        >
          <span ref={diceRef} className="dice">
            <Icon name="dice" size={16} />
          </span>
          换一页
        </button>
      )}
    </article>
  )
}

interface Props {
  summaries: PageSummary[]
  draftIds: string[]
  onResumeDraft: (id: string) => void
  onRequireData: () => Promise<void>
  weekly?: ReactNode
  pages: Page[]
  library: StickerMeta[]
  collections: CollectionRecord[]
  onOpen: (date: string) => void
  onCapture: (source?: 'camera' | 'album') => void
  onOpenReader?: (date?: string) => void
  onOpenCollection: (col: CollectionRecord) => void
  onCreateCollection: (col: CollectionRecord) => Promise<void>
  onDeleteCollection: (id: string) => Promise<void>
}

export function Home({
  summaries,
  draftIds,
  onResumeDraft,
  onRequireData,
  weekly,
  pages,
  library,
  collections,
  onOpen,
  onCapture,
  onOpenReader,
  onOpenCollection,
  onCreateCollection,
  onDeleteCollection,
}: Props) {
  const [today, setToday] = useState(() => dateKey())
  useEffect(() => {
    const checkDay = () => setToday(dateKey())
    const midnight = new Date()
    midnight.setHours(24, 0, 0, 0)
    const timer = setTimeout(checkDay, Math.max(1000, midnight.getTime() - Date.now()))
    document.addEventListener('visibilitychange', checkDay)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', checkDay)
    }
  }, [today])
  const byDate = useMemo(() => new Map(summaries.map((p) => [p.date, p])), [summaries])
  const todayPage = byDate.get(today)
  const todayThumb = useThumb(todayPage)
  const streak = useMemo(() => streakOf(new Set(byDate.keys()), today), [byDate, today])
  const [iosHint, setIosHint] = useState(
    () => isIOS && !isNative && !isStandalone() && !localStorage.getItem('ios-hint-closed'),
  )

  const [poster, setPoster] = useState<{ year: number; month: number } | null>(null)
  const [collectionsOpen, setCollectionsOpen] = useState(false)
  const [localReaderDate, setLocalReaderDate] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const withData = async (open: () => void) => {
    if (loading) return
    setLoading(true)
    try {
      await onRequireData()
      open()
    } catch {
      toast('手账读取失败，请重试')
    } finally {
      setLoading(false)
    }
  }
  const readPage = (date?: string) => {
    if (onOpenReader) onOpenReader(date)
    else void withData(() => setLocalReaderDate(date ?? summaries[0]?.date ?? today))
  }
  const openDay = (date: string) => {
    if (date < today && byDate.has(date)) readPage(date)
    else onOpen(date)
  }

  // 记忆卡只用摘要即可选出对应日期。
  const [shuffleStep, setShuffleStep] = useState(0)
  const memoryState = useMemo(() => {
    if (summaries.length < 3) return null
    const past = summaries.filter((p) => p.date < today)
    if (past.length === 0) return null

    const todayMD = today.slice(5)
    const todayYear = Number(today.slice(0, 4))
    const anniversaries = past.filter((p) => p.date.slice(5) === todayMD && Number(p.date.slice(0, 4)) < todayYear)
    const annSet = new Set(anniversaries.map((p) => p.date))
    const others = past.filter((p) => !annSet.has(p.date))

    // 按当天日期确定性旋转历史页，保证同一天打开看到稳定的一页，同时“换一页”能顺次翻遍全部过去手账
    const startIdx = others.length > 0 ? daySeedHash(today) % others.length : 0
    const rotatedOthers = [...others.slice(startIdx), ...others.slice(0, startIdx)]
    const pool = [...anniversaries, ...rotatedOthers]
    const current = pool[shuffleStep % pool.length]
    const isAnn = annSet.has(current.date)
    const yearsAgo = isAnn ? Math.max(1, todayYear - Number(current.date.slice(0, 4))) : 0

    return {
      page: current,
      isAnniversary: isAnn,
      yearsAgo,
      canShuffle: pool.length > 1,
    }
  }, [summaries, today, shuffleStep])

  // 搜索、心情/天气筛选与分页
  const [query, setQuery] = useState('')
  const [moodFilter, setMoodFilter] = useState<MoodKey | null>(null)
  const [weatherFilter, setWeatherFilter] = useState<WeatherKey | null>(null)
  const [showWeatherRow, setShowWeatherRow] = useState(false)
  const [visibleCount, setVisibleCount] = useState(PAGE_CHUNK)

  useEffect(() => {
    setVisibleCount(PAGE_CHUNK)
  }, [query, moodFilter, weatherFilter])

  const normalizedQuery = query.trim().toLowerCase()
  const isFiltering = normalizedQuery.length > 0 || moodFilter !== null || weatherFilter !== null

  const [searching, setSearching] = useState(false)
  const hasQuery = normalizedQuery.length > 0
  useEffect(() => {
    if (!hasQuery) {
      setSearching(false)
      return
    }
    let alive = true
    setSearching(true)
    void onRequireData()
      .catch(() => { if (alive) toast('正文读取失败，暂时仅搜索摘要') })
      .finally(() => { if (alive) setSearching(false) })
    return () => { alive = false }
  }, [hasQuery, onRequireData])

  // 只有全文检索才需要手账正文和贴纸名，切换天气 / 心情始终使用目录。
  const searchIndex = useMemo(() => {
    if (!hasQuery) return null
    const labels = new Map(library.map((s) => [s.imgId, s.label]))
    return new Map(pages.map((page) => {
      const words: string[] = []
      for (const it of page.items) {
        if (it.kind === 'tip') words.push(it.text)
        if (it.kind === 'sticker') words.push(it.comment ?? '', labels.get(it.imgId) ?? '')
      }
      return [page.date, words.join('\n').toLowerCase()]
    }))
  }, [pages, library, hasQuery])

  const filteredPages = useMemo(() => {
    if (!isFiltering) return summaries
    return summaries.filter((p) => {
      if (moodFilter && p.mood !== moodFilter) return false
      if (weatherFilter && p.weather !== weatherFilter) return false
      if (!normalizedQuery) return true
      return p.date.includes(normalizedQuery) || cnDate(p.date).includes(normalizedQuery)
        || MOOD_LABELS[p.mood]?.includes(normalizedQuery) || WEATHER_LABELS[p.weather]?.includes(normalizedQuery)
        || p.snippet.toLowerCase().includes(normalizedQuery) || searchIndex?.get(p.date)?.includes(normalizedQuery)
    })
  }, [summaries, isFiltering, moodFilter, weatherFilter, normalizedQuery, searchIndex])

  const shownPages = useMemo(() => filteredPages.slice(0, visibleCount), [filteredPages, visibleCount])
  const remainingCount = Math.max(0, filteredPages.length - shownPages.length)

  const clearFilters = () => {
    setQuery('')
    setMoodFilter(null)
    setWeatherFilter(null)
  }

  return (
    <div className="home journal-home">
      <HomeCalendar
        today={today}
        byDate={byDate}
        streak={streak}
        onOpen={openDay}
        onMonth={(year, month) => void withData(() => setPoster({ year, month }))}
      />

      {draftIds.length > 0 && (
        <div className="journal-drafts" role="group" aria-label="未完成草稿">
          {draftIds.map((id, i) => (
            <button key={id} onClick={() => onResumeDraft(id)}>
              <Icon name="journal" size={18} />
              <span>继续{cnDate(id.slice(0, 10))}的草稿{draftIds.length > 1 ? ` · ${i + 1}/${draftIds.length}` : ''}</span>
              <Icon name="chevron-right" size={16} />
            </button>
          ))}
        </div>
      )}

      <TodayPage
        today={today}
        page={todayPage}
        thumbnail={todayThumb}
        onOpen={() => onOpen(today)}
        onCapture={onCapture}
      />
      <Fragment key={today}>{weekly}</Fragment>

      {iosHint && (
        <div className="banner">
          <span>
            点 Safari 底部的 <b>分享</b> 按钮 → <b>添加到主屏幕</b>，就能像 App 一样使用
          </span>
          <button
            aria-label="关闭"
            onClick={() => {
              localStorage.setItem('ios-hint-closed', '1')
              setIosHint(false)
            }}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <div className={'home-quick-bar' + (summaries.length === 0 ? ' single' : '')}>
        {summaries.length > 0 && (
          <button type="button" className="home-quick-btn" onClick={() => readPage()}>
            <span className="home-quick-icon"><Icon name="journal" size={18} /></span>
            <span className="home-quick-text">
              <b>翻阅手账本</b>
              <span>共 {summaries.length} 页</span>
            </span>
          </button>
        )}
        <button
          type="button"
          className="home-quick-btn alt"
          disabled={loading}
          onClick={() => void withData(() => setCollectionsOpen(true))}
        >
          <span className="home-quick-icon"><Icon name="sparkles" size={18} /></span>
          <span className="home-quick-text">
            <b>时光合集</b>
            <span>{collections.length ? `已生成 ${collections.length} 份` : '把喜欢的贴纸拼成一张海报'}</span>
          </span>
          {summaries.length === 0 && <Icon name="chevron-right" size={16} />}
        </button>
      </div>

      {memoryState && (
        <MemoryCard
          page={memoryState.page}
          isAnniversary={memoryState.isAnniversary}
          yearsAgo={memoryState.yearsAgo}
          canShuffle={memoryState.canShuffle}
          onOpen={() => readPage(memoryState.page.date)}
          onShuffle={() => setShuffleStep((s) => s + 1)}
        />
      )}

      {summaries.length > 0 && (
        <section>
          <div className="sec-head">
            <h2 className="sec-h">最近的手账</h2>
            <div className="sec-count">
              {isFiltering ? (
                <>
                  <span>
                    匹配 {filteredPages.length} / {summaries.length} 页
                  </span>
                  <button className="sec-clear" type="button" onClick={clearFilters}>
                    重置
                  </button>
                </>
              ) : (
                <span>共 {summaries.length} 页</span>
              )}
            </div>
          </div>

          <div className="home-filter-bar">
            <label className="home-search" aria-label="搜索手账">
              <Icon name="search" size={16} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜评语、贴纸名、文字或日期…"
                enterKeyHint="search"
              />
              {query && (
                <button
                  type="button"
                  className="home-search-clear"
                  aria-label="清空搜索"
                  onClick={() => setQuery('')}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </label>
            <button
              type="button"
              className={'home-weather-toggle' + (showWeatherRow || weatherFilter ? ' on' : '')}
              aria-expanded={showWeatherRow}
              onClick={() => setShowWeatherRow((v) => !v)}
            >
              <WeatherIcon value={weatherFilter ?? 'sunny'} size={16} />
              <span>{weatherFilter ? WEATHER_LABELS[weatherFilter] : '天气'}</span>
            </button>
          </div>

          <div className="home-mood-chips" role="group" aria-label="按心情筛选">
            {MOOD_KEYS.map((mk) => {
              const active = moodFilter === mk
              return (
                <button
                  key={mk}
                  type="button"
                  className={'home-chip' + (active ? ' on' : '')}
                  aria-pressed={active}
                  onClick={() => setMoodFilter(active ? null : mk)}
                >
                  <MoodIcon value={mk} size={16} />
                  <span>{MOOD_LABELS[mk]}</span>
                </button>
              )
            })}
          </div>

          {(showWeatherRow || weatherFilter) && (
            <div className="home-mood-chips" role="group" aria-label="按天气筛选">
              {WEATHER_KEYS.map((wk) => {
                const active = weatherFilter === wk
                return (
                  <button
                    key={wk}
                    type="button"
                    className={'home-chip' + (active ? ' on' : '')}
                    aria-pressed={active}
                    onClick={() => setWeatherFilter(active ? null : wk)}
                  >
                    <WeatherIcon value={wk} size={16} />
                    <span>{WEATHER_LABELS[wk]}</span>
                  </button>
                )
              })}
            </div>
          )}

          {searching ? (
            <div className="home-empty-filter" role="status">正在搜索手账…</div>
          ) : filteredPages.length === 0 ? (
            <div className="home-empty-filter">
              <Icon name="search" size={28} />
              <p>没有找到符合条件的手账</p>
              <button type="button" className="btn small" onClick={clearFilters}>
                清除筛选条件
              </button>
            </div>
          ) : (
            <>
              <div className="thumb-grid">
                {shownPages.map((p, i) => (
                  <Thumb key={p.date} page={p} index={i} onClick={() => openDay(p.date)} />
                ))}
              </div>
              {remainingCount > 0 && (
                <div className="home-load-more">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setVisibleCount((c) => c + PAGE_CHUNK)}
                  >
                    加载更多（还剩 {remainingCount} 页）
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <Suspense fallback={<div role="status" className="toast">正在打开…</div>}>
        {poster && (
          <MonthlyPosterSheet
            year={poster.year}
            month={poster.month}
            pages={pages}
            library={library}
            onClose={() => setPoster(null)}
          />
        )}

        {collectionsOpen && (
          <CollectionsSheet
            pages={pages}
            library={library}
            collections={collections}
            defaultYear={Number(today.slice(0, 4))}
            defaultMonth={Number(today.slice(5, 7))}
            onOpenShowcase={onOpenCollection}
            onCreateCollection={onCreateCollection}
            onDeleteCollection={onDeleteCollection}
            onClose={() => setCollectionsOpen(false)}
          />
        )}

        {localReaderDate && !onOpenReader && (
          <FlipbookReader
            initialDate={localReaderDate}
            pages={pages}
            library={library}
            onEditPage={(date) => {
              setLocalReaderDate(null)
              onOpen(date)
            }}
            onClose={() => setLocalReaderDate(null)}
          />
        )}
      </Suspense>
    </div>
  )
}
