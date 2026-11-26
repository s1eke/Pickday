// 记录还没落盘的保存操作，首页刷新列表前先等它们完成
const inflight = new Set<Promise<unknown>>()

export function trackSave<T>(p: Promise<T>): Promise<T> {
  inflight.add(p)
  p.finally(() => inflight.delete(p)).catch(() => undefined)
  return p
}

export async function whenSaved(): Promise<void> {
  await Promise.allSettled([...inflight])
}
