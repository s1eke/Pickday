import { afterEach, describe, expect, it, vi } from 'vitest'
import { cnDate, dateKey, friendlyDate, monthCells, pad2, parseKey, weekday } from '../src/lib/dates'

describe('date utilities', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('pads numbers to 2 digits with leading zeros', () => {
    expect(pad2(0)).toBe('00')
    expect(pad2(1)).toBe('01')
    expect(pad2(9)).toBe('09')
    expect(pad2(10)).toBe('10')
    expect(pad2(31)).toBe('31')
  })

  it('round-trips dateKey and parseKey across year and leap-day boundaries', () => {
    const cases: [number, number, number, string][] = [
      [2024, 1, 29, '2024-02-29'],
      [2025, 0, 1, '2025-01-01'],
      [2025, 11, 31, '2025-12-31'],
      [2026, 8, 9, '2026-09-09'],
    ]

    for (const [y, m, d, expected] of cases) {
      const dt = new Date(y, m, d)
      expect(dateKey(dt)).toBe(expected)

      const parsed = parseKey(expected)
      expect(parsed.getFullYear()).toBe(y)
      expect(parsed.getMonth()).toBe(m)
      expect(parsed.getDate()).toBe(d)
    }
  })

  it('formats Chinese month-day labels without leading zeros', () => {
    expect(cnDate('2026-01-05')).toBe('1月5日')
    expect(cnDate('2026-11-26')).toBe('11月26日')
    expect(cnDate('2024-02-29')).toBe('2月29日')
  })

  it('computes Chinese weekday names accurately for all 7 days and leap day', () => {
    expect(weekday('2026-05-03')).toBe('周日')
    expect(weekday('2026-05-04')).toBe('周一')
    expect(weekday('2026-05-05')).toBe('周二')
    expect(weekday('2026-05-06')).toBe('周三')
    expect(weekday('2026-05-07')).toBe('周四')
    expect(weekday('2026-05-08')).toBe('周五')
    expect(weekday('2026-05-09')).toBe('周六')
    expect(weekday('2024-02-29')).toBe('周四')
  })

  it('returns friendly labels for today, yesterday (including leap-year March 1), and other dates', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2024, 2, 1, 9, 30, 0)) // 2024-03-01

    expect(friendlyDate('2024-03-01')).toBe('今天')
    expect(friendlyDate('2024-02-29')).toBe('昨天')
    expect(friendlyDate('2024-02-28')).toBe('2月28日')
    expect(friendlyDate('2024-03-02')).toBe('3月2日')

    // Non-leap year March 1 -> yesterday is Feb 28
    vi.setSystemTime(new Date(2026, 2, 1, 23, 59, 0))
    expect(friendlyDate('2026-03-01')).toBe('今天')
    expect(friendlyDate('2026-02-28')).toBe('昨天')
    expect(friendlyDate('2026-02-27')).toBe('2月27日')
  })

  it('builds monthCells with exact leading nulls and day counts including leap year Feb 29', () => {
    // Leap year February 2024: Feb 1 is Thursday (day 4), 29 days
    const feb2024 = monthCells(2024, 1)
    expect(feb2024.slice(0, 4)).toEqual([null, null, null, null])
    expect(feb2024[4]).toBe('2024-02-01')
    expect(feb2024[feb2024.length - 1]).toBe('2024-02-29')
    expect(feb2024.length).toBe(4 + 29)

    // Non-leap February 2025: Feb 1 is Saturday (day 6), 28 days
    const feb2025 = monthCells(2025, 1)
    expect(feb2025.slice(0, 6)).toEqual([null, null, null, null, null, null])
    expect(feb2025[6]).toBe('2025-02-01')
    expect(feb2025[feb2025.length - 1]).toBe('2025-02-28')
    expect(feb2025.length).toBe(6 + 28)

    // Century non-leap February 2100: 28 days
    const feb2100 = monthCells(2100, 1)
    expect(feb2100.filter((c) => c !== null).length).toBe(28)

    // 31-day month (Dec 2026) and 30-day month (Apr 2026)
    const apr2026 = monthCells(2026, 3)
    const aprDays = apr2026.filter((c): c is string => c !== null)
    expect(aprDays.length).toBe(30)
    expect(aprDays[0]).toBe('2026-04-01')
    expect(aprDays[aprDays.length - 1]).toBe('2026-04-30')

    const dec2026 = monthCells(2026, 11)
    const decDays = dec2026.filter((c): c is string => c !== null)
    expect(decDays.length).toBe(31)
    expect(decDays[0]).toBe('2026-12-01')
    expect(decDays[decDays.length - 1]).toBe('2026-12-31')
  })
})
