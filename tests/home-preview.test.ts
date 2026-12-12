import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HomeCalendar, weekDates } from '../src/ui/HomeCalendar'
import { TodayPage } from '../src/ui/TodayPage'
import type { PageSummary } from '../src/lib/store'

const page: PageSummary = {
  date: '2026-01-01', updatedAt: 1, mood: 'unknown', weather: 'unknown', paper: 'grid',
  itemCount: 3, stickerCount: 2, commentCount: 1, snippet: '窗边的花',
}

describe('home previews', () => {
  it('uses actual dates across leap days, month and year boundaries', () => {
    expect(weekDates('2026-01-01')).toEqual([
      '2025-12-28', '2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02', '2026-01-03',
    ])
    expect(weekDates('2024-03-01')).toContain('2024-02-29')
    expect(weekDates('2026-01-04')[0]).toBe('2026-01-04')
  })

  it('marks the current day and keeps future dates disabled', () => {
    const markup = renderToStaticMarkup(createElement(HomeCalendar, {
      today: page.date, byDate: new Map([[page.date, page]]), streak: 1,
      onOpen: () => {}, onMonth: () => {},
    }))
    expect(markup).toContain('aria-current="date"')
    expect(markup).toContain('已记录')
    expect(markup.match(/disabled=""/g)).toHaveLength(2)
  })

  it('clearly marks the example and replaces it with the current page and its real counts', () => {
    const props = { today: page.date, thumbnail: null, onCapture: () => {}, onOpen: () => {} }
    const sample = renderToStaticMarkup(createElement(TodayPage, props))
    expect(sample).toContain('示例')
    expect(sample).toContain('打开空白页')
    expect(sample).toContain('从相册选')
    const actual = renderToStaticMarkup(createElement(TodayPage, { ...props, page, thumbnail: 'blob:today' }))
    expect(actual).not.toContain('示例')
    expect(actual).toContain('src="blob:today"')
    expect(actual).toContain('2 张贴纸')
    expect(actual).toContain('1 句评语')
    expect(actual).not.toContain('未记录')
  })
})
