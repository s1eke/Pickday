export function gridWindow(count: number, columns: number, step: number, offset: number, height: number) {
  // 前后多挂载几行，确保一行横跨上下边界、滚动和焦点跳转时不会露白。
  const rows = Math.ceil(count / columns)
  const visibleRows = Math.ceil(height / step) + 3
  const firstRow = Math.max(0, Math.min(rows - visibleRows, Math.floor(offset / step) - 1))
  return {
    first: firstRow * columns,
    end: Math.min(count, (firstRow + visibleRows) * columns),
  }
}

export function nextGridIndex(key: string, index: number, count: number, columns: number): number | null {
  switch (key) {
    case 'ArrowLeft': return Math.max(0, index - 1)
    case 'ArrowRight': return Math.min(count - 1, index + 1)
    case 'ArrowUp': return Math.max(0, index - columns)
    case 'ArrowDown': return Math.min(count - 1, index + columns)
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}
