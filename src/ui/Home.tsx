// 首页：今天 + 月历 + 最近的手账
import { useEffect, useMemo, useState } from 'react'
import { cnDate, dateKey, friendlyDate, monthCells, parseKey, weekday } from '../lib/dates'
import { isIOS, isNative, isStandalone } from '../lib/platform'
import { getThumb } from '../lib/store'
import type { Page } from '../lib/types'
import { AppLogo } from './Logo'
import { cssVars } from './fx'
import { Icon, MoodIcon, WeatherIcon } from './icons'

function useThumb(page: Page | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!page) return setUrl(null)
    let alive = true
    let made: string | null = null
    getThumb(page.date).then((b) => {
      if (!alive || !b) return
      made = URL.createObjectURL(b)
      setUrl(made)
    })
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [page?.date, page?.updatedAt])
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

interface Props {
  pages: Page[]
  onOpen: (date: string) => void
  onCapture: () => void
}

export function Home({ pages, onOpen, onCapture }: Props) {
  const today = dateKey()
  const byDate = useMemo(() => new Map(pages.map((p) => [p.date, p])), [pages])
  const todayPage = byDate.get(today)
  const todayThumb = useThumb(todayPage)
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
        <div className="cal-head">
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

      {pages.length > 0 && (
        <section>
          <h2 className="sec-h">最近的手账</h2>
          <div className="thumb-grid">
            {pages.slice(0, 30).map((p, i) => (
              <Thumb key={p.date} page={p} index={i} onClick={() => onOpen(p.date)} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
