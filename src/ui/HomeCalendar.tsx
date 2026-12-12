import { useMemo, useState } from 'react'
import { cnDate, dateKey, monthCells, pad2, parseKey, weekday } from '../lib/dates'
import type { PageSummary } from '../lib/store'
import { AppLogo } from './Logo'
import { Icon } from './icons'

interface Props {
  today: string
  byDate: Map<string, PageSummary>
  streak: number
  onOpen: (date: string) => void
  onMonth: (year: number, month: number) => void
}

/** 周日到周六的本周七天。跨月时沿用真实日期，避免用空白占位。 */
export function weekDates(today: string): string[] {
  const date = parseKey(today)
  date.setDate(date.getDate() - date.getDay())
  return Array.from({ length: 7 }, () => {
    const day = dateKey(date)
    date.setDate(date.getDate() + 1)
    return day
  })
}

export function HomeCalendar({ today, byDate, streak, onOpen, onMonth }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [offset, setOffset] = useState(0)
  const date = parseKey(today)
  const month = new Date(date.getFullYear(), date.getMonth() + offset, 1)
  const y = month.getFullYear()
  const m = month.getMonth()
  const cells = useMemo(() => expanded ? monthCells(y, m) : weekDates(today), [expanded, y, m, today])
  const hasPages = cells.some((d) => d && byDate.has(d))
  const monthName = `${y} 年 ${m + 1} 月`

  return (
    <section aria-label="手账日历" className="journal-dates">
      <header className="home-head journal-masthead">
        <div className="home-brand">
          <AppLogo size={34} variant="mark" className="home-logo" />
          <h1>拾光</h1>
          {streak > 1 && (
            <span className="journal-streak" aria-label={`已连续记录 ${streak} 天`}>
              <Icon name="flame" size={14} />{streak} 天
            </span>
          )}
        </div>
        <button
          type="button"
          className="journal-month-switch"
          aria-expanded={expanded}
          aria-controls="journal-calendar"
          aria-label={`${expanded ? '收起月历' : '展开月历'}，${monthName}`}
          onClick={() => {
            setExpanded(!expanded)
            setOffset(0)
          }}
        >
          {monthName}
          <Icon name="chevron-right" size={16} />
        </button>
      </header>
      <div id="journal-calendar" className={expanded ? 'journal-calendar expanded' : 'journal-calendar'}>
        {expanded && (
          <div className="journal-month-nav">
            <button onClick={() => setOffset(offset - 1)} aria-label="上个月">
              <Icon name="chevron-left" size={18} />
            </button>
            <button disabled={!offset} onClick={() => setOffset(0)}>{offset ? '回到本月' : '本月'}</button>
            <button onClick={() => setOffset(offset + 1)} disabled={!offset} aria-label="下个月">
              <Icon name="chevron-right" size={18} />
            </button>
            {hasPages && (
              <button
                type="button"
                className="journal-month-poster"
                onClick={() => onMonth(y, m + 1)}
                aria-label={`查看 ${monthName}总结海报`}
              >
                <Icon name="journal" size={14} />{offset ? `${m + 1} 月总结` : '本月总结'}
              </button>
            )}
          </div>
        )}
        <div className="journal-days">
          {['日', '一', '二', '三', '四', '五', '六'].map((w) => <span className="journal-weekday" key={w}>{w}</span>)}
          {cells.map((key, index) => {
            if (!key) return <span key={index} />
            const recorded = byDate.has(key)
            const current = key === today
            const adjacent = !expanded && !key.startsWith(`${y}-${pad2(m + 1)}-`)
            return (
              <button
                key={key}
                type="button"
                className={'journal-day' + (recorded ? ' written' : '') + (adjacent ? ' adjacent' : '')}
                aria-label={`${cnDate(key)} ${weekday(key)}${recorded ? ' 已记录' : ''}`}
                aria-current={current ? 'date' : undefined}
                disabled={key > today}
                onClick={() => onOpen(key)}
              >
                <span>{Number(key.slice(-2))}</span>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
