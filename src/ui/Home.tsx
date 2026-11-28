// 首页：今天 + 月历（含月报入口）+ 随手翻一页/那年今日 + 检索筛选与分页的历史手账
import { useEffect, useMemo, useRef, useState } from 'react'
import { cnDate, dateKey, friendlyDate, monthCells, pad2, parseKey, weekday } from '../lib/dates'
import { isIOS, isNative, isStandalone } from '../lib/platform'
import { canvasToBlob, renderPage } from '../lib/render'
import { getThumb, saveThumb } from '../lib/store'
import type { CollectionRecord, Page, StickerMeta } from '../lib/types'
import { AppLogo } from './Logo'
import { CollectionsSheet } from './CollectionsSheet'
import { FlipbookReader } from './FlipbookReader'
import { MonthlyPosterSheet } from './MonthlyPosterSheet'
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

const PAGE_CHUNK = 24

// 串行（并发 = 1）缩略图补全队列 + 按 date+updatedAt 去重缓存，修复备份恢复后缩略图缺失
const thumbInflight = new Map<string, Promise<Blob | null>>()
let thumbQueue: Promise<unknown> = Promise.resolve()

function backfillThumb(page: Page): Promise<Blob | null> {
  const key = `${page.date}@${page.updatedAt}`
  const existing = thumbInflight.get(key)
  if (existing) return existing

  const job = new Promise<Blob | null>((resolve) => {
    thumbQueue = thumbQueue
      .then(async () => {
        try {
          const cached = await getThumb(page.date)
          if (cached) {
            resolve(cached)
            return
          }
          const canvas = await renderPage(page, 1)
          const blob = await canvasToBlob(canvas, 'image/jpeg', 0.82)
          await saveThumb(page.date, blob)
          resolve(blob)
        } catch (e) {
          console.warn('[home:thumb-backfill]', page.date, e)
          resolve(null)
        }
      })
      .catch(() => {
        resolve(null)
      })
  })

  thumbInflight.set(key, job)
  job.finally(() => {
    if (thumbInflight.get(key) === job) thumbInflight.delete(key)
  })
  return job
}

function useThumb(page: Page | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const itemCount = page?.items.length ?? 0

  useEffect(() => {
    if (!page) {
      setUrl(null)
      return
    }
    let alive = true
    let made: string | null = null

    const showBlob = (b: Blob | null) => {
      if (!alive || !b) return
      if (made) URL.revokeObjectURL(made)
      made = URL.createObjectURL(b)
      setUrl(made)
    }

    getThumb(page.date).then((b) => {
      if (!alive) return
      if (b) {
        showBlob(b)
        return
      }
      setUrl(null)
      if (page.items.length > 0) {
        backfillThumb(page).then((rendered) => {
          if (alive && rendered) showBlob(rendered)
        })
      }
    })

    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [page?.date, page?.updatedAt, itemCount])

  return url
}

function Thumb({ page, index, onClick }: { page: Page; index: number; onClick: () => void }) {
  const url = useThumb(page)
  return (
    <button className="thumb-card" style={cssVars({ '--i': Math.min(index, 8) })} onClick={onClick}>
      <div className="thumb-img">
        {url ? (
          <img src={url} alt="" />
        ) : (
          <span>
            <MoodIcon value={page.mood} size={36} />
          </span>
        )}
      </div>
      <div className="thumb-meta">
        <b>{friendlyDate(page.date)}</b>
        <span>
          {weekday(page.date)}
          <WeatherIcon value={page.weather} size={15} />
          <MoodIcon value={page.mood} size={15} />
        </span>
      </div>
    </button>
  )
}

/** 连续记录了多少天（今天还没记的话从昨天算起） */
function streakOf(dates: Set<string>): number {
  const d = new Date()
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

function pageSnippet(page: Page): string {
  for (const it of page.items) {
    if (it.kind === 'sticker' && it.comment && it.comment.trim()) {
      return it.comment.trim()
    }
  }
  for (const it of page.items) {
    if (it.kind === 'tip' && it.text.trim()) {
      return it.text.trim()
    }
  }
  const stickers = page.items.filter((i) => i.kind === 'sticker').length
  return stickers > 0 ? `${stickers} 张贴纸 · 点开重温这一天` : '点开重温这一天的纸页'
}

function MemoryCard({
  page,
  isAnniversary,
  yearsAgo,
  canShuffle,
  onOpen,
  onShuffle,
}: {
  page: Page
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
          {thumbUrl ? <img src={thumbUrl} alt="" /> : <MoodIcon value={page.mood} size={26} />}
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
            <WeatherIcon value={page.weather} size={15} />
            <MoodIcon value={page.mood} size={15} />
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
  pages: Page[]
  library: StickerMeta[]
  collections: CollectionRecord[]
  onOpen: (date: string) => void
  onCapture: () => void
  onOpenReader?: (date?: string) => void
  onOpenCollection: (col: CollectionRecord) => void
  onCreateCollection: (col: CollectionRecord) => Promise<void>
  onDeleteCollection: (id: string) => Promise<void>
}

export function Home({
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
  const today = dateKey()
  const byDate = useMemo(() => new Map(pages.map((p) => [p.date, p])), [pages])
  const todayPage = byDate.get(today)
  const todayThumb = useThumb(todayPage)

  const labelByImgId = useMemo(() => {
    const map = new Map<string, string>()
    for (const meta of library) {
      if (meta?.imgId && meta.label?.trim()) {
        map.set(meta.imgId, meta.label.trim().toLowerCase())
      }
    }
    return map
  }, [library])

  const [ym, setYm] = useState(() => {
    const d = new Date()
    return { y: d.getFullYear(), m: d.getMonth() }
  })
  const cells = useMemo(() => monthCells(ym.y, ym.m), [ym])
  const streak = useMemo(() => streakOf(new Set(byDate.keys())), [byDate])
  const [iosHint, setIosHint] = useState(
    () => isIOS && !isNative && !isStandalone() && !localStorage.getItem('ios-hint-closed'),
  )

  /** 翻月历的方向，决定日历从哪边滑进来 */
  const [calDir, setCalDir] = useState<'' | 'prev' | 'next'>('')
  const shiftMonth = (d: number) => {
    const next = new Date(ym.y, ym.m + d, 1)
    setYm({ y: next.getFullYear(), m: next.getMonth() })
    setCalDir(d < 0 ? 'prev' : 'next')
  }
  const now = new Date()
  const isThisMonth = ym.y === now.getFullYear() && ym.m === now.getMonth()

  // 当前月历月份是否有记录（>=1 页显示「本月总结」入口）
  const monthPrefix = `${ym.y}-${pad2(ym.m + 1)}-`
  const hasMonthPages = useMemo(() => pages.some((p) => p.date.startsWith(monthPrefix)), [pages, monthPrefix])
  const [posterOpen, setPosterOpen] = useState(false)
  const [collectionsOpen, setCollectionsOpen] = useState(false)
  const [localReaderOpen, setLocalReaderOpen] = useState(false)

  const handleOpenReader = () => {
    if (onOpenReader) {
      onOpenReader()
    } else {
      setLocalReaderOpen(true)
    }
  }

  // 记忆卡池（pages.length >= 3 时显示；优先「那年今日」，否则按当天日期稳定抽取历史页）
  const [shuffleStep, setShuffleStep] = useState(0)
  const memoryState = useMemo(() => {
    if (pages.length < 3) return null
    const past = pages.filter((p) => p.date !== today)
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
  }, [pages, today, shuffleStep])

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

  const filteredPages = useMemo(() => {
    if (!isFiltering) return pages
    return pages.filter((p) => {
      const mk: MoodKey = MOOD_LABELS[p.mood] ? p.mood : 'happy'
      if (moodFilter && mk !== moodFilter) return false
      const wk: WeatherKey = WEATHER_LABELS[p.weather] ? p.weather : 'sunny'
      if (weatherFilter && wk !== weatherFilter) return false

      if (!normalizedQuery) return true
      if (p.date.toLowerCase().includes(normalizedQuery)) return true
      if (cnDate(p.date).includes(normalizedQuery)) return true
      if (MOOD_LABELS[mk].includes(normalizedQuery)) return true
      if (WEATHER_LABELS[wk].includes(normalizedQuery)) return true

      for (const it of p.items) {
        if (it.kind === 'tip' && it.text.toLowerCase().includes(normalizedQuery)) return true
        if (it.kind === 'sticker') {
          if (it.comment && it.comment.toLowerCase().includes(normalizedQuery)) return true
          const lbl = labelByImgId.get(it.imgId)
          if (lbl && lbl.includes(normalizedQuery)) return true
        }
      }
      return false
    })
  }, [pages, isFiltering, moodFilter, weatherFilter, normalizedQuery, labelByImgId])

  const shownPages = useMemo(() => filteredPages.slice(0, visibleCount), [filteredPages, visibleCount])
  const remainingCount = Math.max(0, filteredPages.length - shownPages.length)

  const clearFilters = () => {
    setQuery('')
    setMoodFilter(null)
    setWeatherFilter(null)
  }

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <div className="home-brand">
            <AppLogo size={36} variant="badge" className="home-logo" />
            <h1>拾光</h1>
          </div>
          <p>
            {cnDate(today)} {weekday(today)}
            {streak > 1 && (
              <em>
                {' '}
                · 已连续记录 {streak} 天{' '}
                <span className="flame">
                  <Icon name="flame" size={15} />
                </span>
              </em>
            )}
          </p>
        </div>
      </header>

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

      {todayPage ? (
        <button className="today-card has" onClick={() => onOpen(today)}>
          <div className="today-thumb">{todayThumb && <img src={todayThumb} alt="" />}</div>
          <div className="today-text">
            <b>今天的手账</b>
            <span>
              {todayPage.items.filter((i) => i.kind === 'sticker').length} 张贴纸 ·{' '}
              {todayPage.items.filter((i) => i.kind === 'sticker' && i.comment).length} 句评语
            </span>
            <i>
              继续写 <Icon name="chevron-right" size={15} />
            </i>
          </div>
        </button>
      ) : (
        <div className="today-card">
          <div className="today-emoji">
            <Icon name="camera-illust" size={40} />
          </div>
          <div className="today-text">
            <b>今天还没有记录</b>
            <span>拍一样今天遇到的小东西，自动抠成贴纸、配一句评语</span>
            <div className="today-actions">
              <button className="btn primary" onClick={onCapture}>
                拍一张
              </button>
              <button className="btn" onClick={() => onOpen(today)}>
                打开空白页
              </button>
            </div>
          </div>
        </div>
      )}

      <section className="card">
        <div className={'cal-head' + (hasMonthPages ? ' has-summary' : '')}>
          {hasMonthPages ? (
            <>
              <div className="cal-nav">
                <button onClick={() => shiftMonth(-1)} aria-label="上个月">
                  <Icon name="chevron-left" size={20} />
                </button>
                <b>
                  {ym.y} 年 {ym.m + 1} 月
                </b>
                <button onClick={() => shiftMonth(1)} disabled={isThisMonth} aria-label="下个月">
                  <Icon name="chevron-right" size={20} />
                </button>
              </div>
              <button
                className="cal-summary-btn"
                type="button"
                onClick={() => setPosterOpen(true)}
                aria-label={`查看 ${ym.y} 年 ${ym.m + 1} 月总结海报`}
              >
                <Icon name="journal" size={14} />
                本月总结
              </button>
            </>
          ) : (
            <>
              <button onClick={() => shiftMonth(-1)} aria-label="上个月">
                <Icon name="chevron-left" size={20} />
              </button>
              <b>
                {ym.y} 年 {ym.m + 1} 月
              </b>
              <button onClick={() => shiftMonth(1)} disabled={isThisMonth} aria-label="下个月">
                <Icon name="chevron-right" size={20} />
              </button>
            </>
          )}
        </div>
        <div className={'cal-grid ' + calDir} key={`${ym.y}-${ym.m}`}>
          {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
            <span className="cal-week" key={w}>
              {w}
            </span>
          ))}
          {cells.map((key, i) => {
            if (!key) return <span key={'e' + i} />
            const p = byDate.get(key)
            const future = key > today
            return (
              <button
                key={key}
                disabled={future}
                className={'cal-day' + (key === today ? ' today' : '') + (p ? ' has' : '')}
                onClick={() => onOpen(key)}
              >
                {p ? (
                  <span className="cal-mood">
                    <MoodIcon value={p.mood} size={22} />
                  </span>
                ) : (
                  parseKey(key).getDate()
                )}
              </button>
            )
          })}
        </div>
      </section>

      {(pages.length > 0 || collections.length > 0) && (
        <div className={'home-quick-bar' + (pages.length === 0 ? ' single' : '')}>
          {pages.length > 0 && (
            <button type="button" className="home-quick-btn" onClick={handleOpenReader}>
              <span className="home-quick-icon">
                <Icon name="journal" size={18} />
              </span>
              <span className="home-quick-text">
                <b>翻阅手账本</b>
                <span>共 {pages.length} 页 · 只读翻页</span>
              </span>
            </button>
          )}
          <button type="button" className="home-quick-btn alt" onClick={() => setCollectionsOpen(true)}>
            <span className="home-quick-icon">
              <Icon name="sparkles" size={18} />
            </span>
            <span className="home-quick-text">
              <b>时光合集</b>
              <span>
                {collections.length > 0
                  ? `已生成 ${collections.length} 份 · 贴纸总结`
                  : '贴纸自动排版 · 独立展示'}
              </span>
            </span>
          </button>
        </div>
      )}

      {memoryState && (
        <MemoryCard
          page={memoryState.page}
          isAnniversary={memoryState.isAnniversary}
          yearsAgo={memoryState.yearsAgo}
          canShuffle={memoryState.canShuffle}
          onOpen={() => onOpen(memoryState.page.date)}
          onShuffle={() => setShuffleStep((s) => s + 1)}
        />
      )}

      {pages.length > 0 && (
        <section>
          <div className="sec-head">
            <h2 className="sec-h">最近的手账</h2>
            <div className="sec-count">
              {isFiltering ? (
                <>
                  <span>
                    匹配 {filteredPages.length} / {pages.length} 页
                  </span>
                  <button className="sec-clear" type="button" onClick={clearFilters}>
                    重置
                  </button>
                </>
              ) : (
                <span>共 {pages.length} 页</span>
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

          {filteredPages.length === 0 ? (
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
                  <Thumb key={p.date} page={p} index={i} onClick={() => onOpen(p.date)} />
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

      {posterOpen && (
        <MonthlyPosterSheet
          year={ym.y}
          month={ym.m + 1}
          pages={pages}
          library={library}
          onClose={() => setPosterOpen(false)}
        />
      )}

      {collectionsOpen && (
        <CollectionsSheet
          pages={pages}
          library={library}
          collections={collections}
          defaultYear={ym.y}
          defaultMonth={ym.m + 1}
          onOpenShowcase={onOpenCollection}
          onCreateCollection={onCreateCollection}
          onDeleteCollection={onDeleteCollection}
          onClose={() => setCollectionsOpen(false)}
        />
      )}

      {localReaderOpen && !onOpenReader && (
        <FlipbookReader
          pages={pages}
          library={library}
          onEditPage={(date) => {
            setLocalReaderOpen(false)
            onOpen(date)
          }}
          onClose={() => setLocalReaderOpen(false)}
        />
      )}
    </div>
  )
}
