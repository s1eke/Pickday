// 暖色手账风格日期选择弹层（替代原生 <input type="date">）
import { useMemo, useState } from 'react'
import { dateKey, pad2, parseKey } from '../lib/dates'
import { hapticLight } from '../lib/haptics'
import { Sheet } from './common'
import { Icon } from './icons'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const

/** 生成周一为第一列的月历网格（含前置空位） */
function buildMondayCells(year: number, month: number): (string | null)[] {
  const first = new Date(year, month, 1)
  const lead = (first.getDay() + 6) % 7
  const days = new Date(year, month + 1, 0).getDate()
  const cells: (string | null)[] = Array(lead).fill(null)
  for (let d = 1; d <= days; d++) {
    cells.push(`${year}-${pad2(month + 1)}-${pad2(d)}`)
  }
  return cells
}

export interface DatePickerSheetProps {
  /** 当前选中的日期 YYYY-MM-DD */
  value: string
  /** 可选的最大日期（默认今天 YYYY-MM-DD） */
  maxDate?: string
  /** 已有手账记录的日期集合（在日期下方展示暖色圆点） */
  markedDates?: ReadonlySet<string>
  onSelect: (date: string) => void
  onClose: () => void
}

export function DatePickerSheet({ value, maxDate, markedDates, onSelect, onClose }: DatePickerSheetProps) {
  const today = dateKey()
  const max = maxDate ?? today
  const initialDate = parseKey(value)
  const [viewYear, setViewYear] = useState(initialDate.getFullYear())
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth())

  const maxParsed = useMemo(() => parseKey(max), [max])
  const todayParsed = useMemo(() => parseKey(today), [today])

  const canGoNextMonth =
    viewYear < maxParsed.getFullYear() ||
    (viewYear === maxParsed.getFullYear() && viewMonth < maxParsed.getMonth())

  const cells = useMemo(() => buildMondayCells(viewYear, viewMonth), [viewYear, viewMonth])

  const monthRecordedCount = useMemo(() => {
    if (!markedDates || markedDates.size === 0) return 0
    const prefix = `${viewYear}-${pad2(viewMonth + 1)}-`
    let count = 0
    markedDates.forEach((d) => {
      if (d.startsWith(prefix)) count++
    })
    return count
  }, [markedDates, viewYear, viewMonth])

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1)
    if (
      delta > 0 &&
      (next.getFullYear() > maxParsed.getFullYear() ||
        (next.getFullYear() === maxParsed.getFullYear() && next.getMonth() > maxParsed.getMonth()))
    ) {
      return
    }
    hapticLight()
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth())
  }

  const jumpToToday = () => {
    const target = today <= max ? today : max
    hapticLight()
    if (target !== value) {
      onSelect(target)
      onClose()
      return
    }
    setViewYear(todayParsed.getFullYear())
    setViewMonth(todayParsed.getMonth())
  }

  const isViewingTodayMonth =
    viewYear === todayParsed.getFullYear() && viewMonth === todayParsed.getMonth()
  const isAlreadyToday = value === today && isViewingTodayMonth

  return (
    <Sheet title="选择手账日期" onClose={onClose}>
      <div className="dp-sheet">
        <div className="dp-header">
          <div className="dp-month-nav">
            <button
              type="button"
              className="dp-nav-btn"
              onClick={() => shiftMonth(-1)}
              aria-label="上个月"
              title="上个月"
            >
              <Icon name="chevron-left" size={16} />
            </button>
            <div className="dp-month-label" aria-live="polite">
              {viewYear}年{viewMonth + 1}月
            </div>
            <button
              type="button"
              className="dp-nav-btn"
              disabled={!canGoNextMonth}
              onClick={() => shiftMonth(1)}
              aria-label="下个月"
              title={canGoNextMonth ? '下个月' : '已是最新月份'}
            >
              <Icon name="chevron-right" size={16} />
            </button>
          </div>

          <button
            type="button"
            className="dp-today-btn"
            disabled={isAlreadyToday}
            onClick={jumpToToday}
          >
            回到今天
          </button>
        </div>

        <div className="dp-weekdays" aria-hidden="true">
          {WEEKDAYS.map((w) => (
            <span key={w} className="dp-weekday">
              {w}
            </span>
          ))}
        </div>

        <div className="dp-grid" role="grid" aria-label={`${viewYear}年${viewMonth + 1}月`}>
          {cells.map((key, idx) => {
            if (!key) {
              return <div key={`empty-${idx}`} className="dp-cell dp-empty" aria-hidden="true" />
            }
            const dayNum = Number(key.slice(8, 10))
            const isSelected = key === value
            const isToday = key === today
            const isFuture = key > max
            const hasEntry = Boolean(markedDates?.has(key))

            return (
              <div key={key} className="dp-cell" role="gridcell">
                <button
                  type="button"
                  disabled={isFuture}
                  aria-pressed={isSelected}
                  aria-label={`${viewYear}年${viewMonth + 1}月${dayNum}日${isToday ? '，今天' : ''}${hasEntry ? '，已有手账' : ''}`}
                  className={
                    'dp-day' +
                    (isSelected ? ' is-selected' : '') +
                    (isToday ? ' is-today' : '') +
                    (hasEntry ? ' has-entry' : '')
                  }
                  onClick={() => {
                    hapticLight()
                    if (key !== value) onSelect(key)
                    onClose()
                  }}
                >
                  <span className="dp-day-num">{dayNum}</span>
                  {hasEntry && <i className="dp-dot" aria-hidden="true" />}
                </button>
              </div>
            )
          })}
        </div>

        <div className="dp-footer">
          <span className="dp-legend">
            <i className="dp-legend-dot" aria-hidden="true" />
            {monthRecordedCount > 0 ? `本月已记 ${monthRecordedCount} 天` : '圆点表示已有手账'}
          </span>
          <button type="button" className="dp-close-btn" onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </Sheet>
  )
}
