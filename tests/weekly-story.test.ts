import { describe, expect, it } from 'vitest'
import { encodeEmbedding } from '../src/ai/memory'
import { computeSpecForRecord } from '../src/lib/collection-layout'
import type { Item, Page, StickerItem, StickerMeta } from '../src/lib/types'
import { chooseWeeklyStory, recentStoryDays, weeklyCollection } from '../src/lib/weekly-story'

const today = '2027-01-03'
const start = '2026-12-28'
const mid = '2026-12-30'
const embedding = (angle: number) => encodeEmbedding([Math.cos(angle), Math.sin(angle), ...Array(510).fill(0)])

function sticker(imgId: string, patch: Partial<StickerItem> = {}): StickerItem {
  return {
    id: imgId, kind: 'sticker', imgId, w: 100, h: 100, x: 160, y: 200, scale: 1, rot: 0,
    commentSource: 'auto', comment: '默认评语', ...patch,
  }
}

function page(date: string, ...items: Item[]): Page {
  return { date, mood: 'unknown', weather: 'unknown', updatedAt: 1, paper: 'grid', items }
}

function meta(imgId: string, patch: Partial<StickerMeta> = {}): StickerMeta {
  return { imgId, w: 512, h: 512, createdAt: 300, ...patch }
}

describe('一周回忆', () => {
  it('跨年只取含今天的 7 个日历日，至少需要两天的非空页', () => {
    const pages = [page(today, sticker('a')), page('2026-12-27', sticker('b')), page('2027-01-04', sticker('c')), page(start)]
    expect(recentStoryDays(pages, today).map((p) => p.date)).toEqual([start, today])
    expect(chooseWeeklyStory(pages, [], today)).toBeNull()
    expect(chooseWeeklyStory([pages[0], pages[0]], [], today)).toBeNull()
    expect(chooseWeeklyStory([pages[0], page(start, sticker('d'))], [], today)?.days).toHaveLength(2)
  })

  it('优先手写评语，每日最多选一个主角，相似向量和重复素材让位给其他照片', () => {
    const pages = [
      page(today, sticker('similar'), sticker('other')),
      page(start, sticker('common'), sticker('mine', { commentSource: 'user', comment: '第一次见到你' })),
      page(mid, sticker('other'), sticker('builtin:clip'), sticker('tape', { decorative: true })),
    ]
    const metas = [meta('mine', { embed: embedding(0) }), meta('similar', { embed: embedding(0.1) })]
    const result = chooseWeeklyStory(pages, metas, today)!
    expect(result.days.map((day) => day.moment?.item.imgId)).toEqual(['mine', undefined, 'other'])
    expect(result.quote).toEqual({ date: start, text: '第一次见到你' })
    expect(result.regular).toBeUndefined()
    expect(pages[0].items).toHaveLength(2)
    const col = weeklyCollection(result)
    expect(col.stickers.map((s) => s.imgId)).toEqual(['mine', 'other'])
    expect(col.summary.recordedDays).toBe(3)
    expect(computeSpecForRecord(col).placements).toHaveLength(2)
  })

  it('常客仅统计明确命名的不同日期，同日重复不计，确认过的不同名字不会因相似而被合并', () => {
    const pages = [
      page(start, sticker('a'), sticker('b')),
      page(mid, sticker('c')),
      page(today, sticker('d')),
    ]
    const automatic = ['a', 'b', 'c', 'd'].map((id) => meta(id, { label: '小猫', labelSource: 'auto' }))
    const story = chooseWeeklyStory(pages, automatic, today)!
    expect(story.regular).toBeUndefined()
    expect(story.quote).toBeUndefined()
    expect(weeklyCollection(story).summary.topLabels).toEqual([])
    const confirmed = automatic.map((m) => ({
      ...m, embed: embedding(0), label: m.imgId === 'd' ? '拿铁' : '奶盖', labelSource: 'confirmed' as const,
    }))
    expect(chooseWeeklyStory(pages, confirmed.slice(0, 2), today)?.regular).toBeUndefined()
    const result = chooseWeeklyStory(pages, confirmed, today)!
    expect(result.regular).toEqual({ label: '奶盖', days: 2 })
    expect(result.days.filter((d) => d.moment)).toHaveLength(2)
  })

  it('纯文字和装饰页仍能回看，不生成无关主角', () => {
    const pages = [
      page(start, { kind: 'tip', text: '一封信', id: 's', x: 5, y: 10, scale: 1, rot: 0, style: 'hand', color: '#888' }),
      page(today, sticker('pin')),
    ]
    const story = chooseWeeklyStory(pages, [meta('pin', { decorative: true })], today)!
    expect(story.days[0].note).toBe('一封信')
    expect(story.days.every((day) => !day.moment)).toBe(true)
  })
})
