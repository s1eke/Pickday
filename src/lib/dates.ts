const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export const pad2 = (n: number) => String(n).padStart(2, '0')

export function dateKey(d = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function weekday(key: string): string {
  return WEEK[parseKey(key).getDay()]
}

/** 11月26日 */
export function cnDate(key: string): string {
  const d = parseKey(key)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

export function friendlyDate(key: string): string {
  const today = dateKey()
  if (key === today) return '今天'
  const y = new Date()
  y.setDate(y.getDate() - 1)
  if (key === dateKey(y)) return '昨天'
  return cnDate(key)
}

/** 某月的日历格子（含前置空位） */
export function monthCells(year: number, month: number): (string | null)[] {
  const first = new Date(year, month, 1)
  const days = new Date(year, month + 1, 0).getDate()
  const cells: (string | null)[] = Array(first.getDay()).fill(null)
  for (let d = 1; d <= days; d++) cells.push(`${year}-${pad2(month + 1)}-${pad2(d)}`)
  return cells
}
