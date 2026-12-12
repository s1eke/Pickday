// 每天选一张，先保留本人写过评语的贴纸，再挑各日不同的主角。
import { cosineSimilarity, decodeEmbedding } from '../ai/memory'
import { buildCollectionRecord, resolveTimeRangePreset } from './collection-layout'
import { confirmedSubject } from './sticker-subject'
import type { CollectionRecord, Page, StickerItem, StickerMeta } from './types'

interface Moment {
  item: StickerItem
  meta?: StickerMeta
}

export interface StoryDay extends Omit<Page, 'items'> {
  moment?: Moment
  note?: string
}

export interface Story {
  startDate: string
  endDate: string
  days: StoryDay[]
  regular?: { label: string; days: number }
  quote?: { date: string; text: string }
}

const NEAR_DUPLICATE = 0.94

export function recentStoryDays<T extends { date: string }>(records: T[], today: string): T[] {
  const { startDate } = resolveTimeRangePreset('recent7', [], { today })
  return records.filter((r) => r.date >= startDate && r.date <= today).sort((a, b) => a.date.localeCompare(b.date))
}

function written(item: StickerItem): string | undefined {
  return item.commentSource === 'user' ? item.comment?.trim() || undefined : undefined
}

function confirmed(meta?: StickerMeta) {
  return meta ? confirmedSubject(meta) : null
}

function duplicate(a: Moment, b: Moment): boolean {
  if (a.item.imgId === b.item.imgId) return true
  const nameA = confirmed(a.meta)
  const nameB = confirmed(b.meta)
  if (nameA && nameB && nameA !== nameB) return false
  const va = decodeEmbedding(a.meta?.embed)
  const vb = decodeEmbedding(b.meta?.embed)
  return Boolean(va && vb && cosineSimilarity(va, vb) >= NEAR_DUPLICATE)
}

export function chooseWeeklyStory(pages: Page[], library: StickerMeta[], today: string): Story | null {
  const recent = recentStoryDays(pages, today).filter((page) => page.items.length)
  const byDate = new Map(recent.map((page) => [page.date, page]))
  if (byDate.size < 2) return null
  const byId = new Map(library.map((meta) => [meta.imgId, meta]))
  const names = new Map<string, { label: string; dates: Set<string> }>()
  const candidates: (Moment & { day: StoryDay })[] = []
  const days: StoryDay[] = []
  for (const { items, ...info } of byDate.values()) {
    const day: StoryDay = info
    days.push(day)
    for (const item of items) {
      if (item.kind === 'tip') day.note ||= item.text.trim()
      if (item.kind !== 'sticker' || item.decorative || item.imgId.startsWith('builtin:')) continue
      const meta = byId.get(item.imgId)
      if (meta?.decorative || meta?.builtin) continue
      candidates.push({ item, meta, day })
      const key = confirmed(meta)
      if (key) {
        const name = names.get(key) ?? { label: meta!.label!.trim(), dates: new Set<string>() }
        name.dates.add(day.date)
        names.set(key, name)
      }
    }
  }

  candidates.sort((a, b) =>
    Number(Boolean(written(b.item))) - Number(Boolean(written(a.item))) ||
    Number(Boolean(confirmed(b.meta))) - Number(Boolean(confirmed(a.meta))) ||
    b.day.date.localeCompare(a.day.date),
  )
  const story: Story = { ...resolveTimeRangePreset('recent7', [], { today }), days }
  // 最多与 7 个已选样本比较，避免重复拍摄很多张时两两比较整库。
  const chosen: Moment[] = []
  for (const candidate of candidates) {
    const { day, item, meta } = candidate
    if (day.moment || chosen.some((prior) => duplicate(prior, candidate))) continue
    day.moment = { item, meta }
    chosen.push(day.moment)
    const text = written(item)
    if (text && !story.quote) story.quote = { date: day.date, text }
  }
  const regular = [...names.values()].sort((a, b) => b.dates.size - a.dates.size)[0]
  if (regular?.dates.size >= 2) story.regular = { label: regular.label, days: regular.dates.size }
  return story
}

/** 使用已预览的选择生成合集，不把被去重的照片或自动猜测的常客重新带回来。 */
export function weeklyCollection(story: Story): CollectionRecord {
  const pages: Page[] = []
  const library: StickerMeta[] = []
  for (const { date, paper, weather, mood, updatedAt, moment } of story.days) {
    pages.push({ date, paper, weather, mood, updatedAt, items: moment ? [moment.item] : [] })
    if (moment?.meta && confirmed(moment.meta)) library.push(moment.meta)
  }
  return buildCollectionRecord({
    pages, library, startDate: story.startDate, endDate: story.endDate,
    rangePreset: 'recent7', layout: 'ribbon', paper: 'grid', title: '一周回忆',
  })
}
