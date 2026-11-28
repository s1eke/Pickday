import { describe, expect, it } from 'vitest'
import {
  COLLECTION_CANVAS_W,
  COLLECTION_LAYOUTS,
  COLLECTION_LAYOUT_LIMITS,
  COLLECTION_RANGE_PRESETS,
  buildCollectionRecord,
  collectStickersInRange,
  computeCollectionLayout,
  computeSpecForRecord,
  curateStickersForLayout,
  defaultCollectionTitle,
  formatCollectionDateRange,
  getLayoutStickerLimit,
  resolveTimeRangePreset,
} from '../src/lib/collection-layout'
import type {
  CollectionLayout,
  CollectionRecord,
  CollectionStickerSource,
  CollectionSummary,
  MoodKey,
  Page,
  StickerItem,
  StickerMeta,
  WeatherKey,
} from '../src/lib/types'

function makeStickerItem(
  id: string,
  imgId: string,
  overrides: Partial<StickerItem> = {},
): StickerItem {
  return {
    id,
    kind: 'sticker',
    imgId,
    w: 160,
    h: 120,
    x: 180,
    y: 260,
    rot: 0,
    scale: 1,
    ...overrides,
  }
}

function makePage(
  date: string,
  items: StickerItem[],
  opts: { mood?: MoodKey; weather?: WeatherKey; updatedAt?: number } = {},
): Page {
  return {
    date,
    paper: 'grid',
    weather: opts.weather ?? 'sunny',
    mood: opts.mood ?? 'happy',
    items,
    updatedAt: opts.updatedAt ?? 1000,
  }
}

function makeSources(count: number): CollectionStickerSource[] {
  const aspects = [
    [180, 120],
    [120, 180],
    [150, 150],
    [220, 110],
    [130, 170],
  ]
  const categories = ['coffee', 'food', 'cat', 'plant', 'book', 'scenery']
  return Array.from({ length: count }, (_, i) => {
    const [w, h] = aspects[i % aspects.length]
    const day = String((i % 28) + 1).padStart(2, '0')
    return {
      id: `src-${i + 1}`,
      imgId: `img-${i + 1}`,
      date: `2026-11-${day}`,
      w,
      h,
      flipX: i % 4 === 1 ? true : undefined,
      label: i % 2 === 0 ? `小物${i + 1}` : undefined,
      category: categories[i % categories.length],
      comment: i % 3 === 0 ? `今天第 ${i + 1} 次遇见的好心情，值得贴进合集里慢慢回味` : undefined,
      mood: 'happy',
      weather: 'sunny',
    }
  })
}

function makeSummary(count: number): CollectionSummary {
  return {
    startDate: '2026-11-01',
    endDate: '2026-11-28',
    dateRangeLabel: '2026.11.01 – 11.28',
    recordedDays: Math.min(28, Math.max(0, count)),
    stickerCount: count,
    totalStickerCount: count,
    commentCount: Math.ceil(count / 3),
    dominantMood: count > 0 ? 'happy' : undefined,
    dominantWeather: count > 0 ? 'sunny' : undefined,
    topLabels: count > 0 ? ['拿铁', '小猫'] : [],
    summaryLine: count > 0 ? `跨越 ${count} 天拾起 ${count} 枚贴纸` : '这段时间暂时留白',
  }
}

function rotatedExtents(w: number, h: number, rotDeg: number) {
  const rad = (Math.abs(rotDeg) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return {
    halfW: (w * cos + h * sin) / 2,
    halfH: (w * sin + h * cos) / 2,
  }
}

describe('collection-layout: presets, limits, titles, formatting, and sticker collection', () => {
  it('exposes the 4 layout definitions, optimal limits, and 5 quick range presets', () => {
    expect(COLLECTION_CANVAS_W).toBe(1080)
    expect(COLLECTION_LAYOUTS.map((l) => l.key)).toEqual(['collage', 'specimen', 'ribbon', 'poster'])
    expect(COLLECTION_LAYOUT_LIMITS).toEqual({
      collage: 16,
      specimen: 12,
      poster: 11,
      ribbon: 10,
    })
    expect(getLayoutStickerLimit('collage')).toBe(16)
    expect(getLayoutStickerLimit('specimen')).toBe(12)
    expect(getLayoutStickerLimit('poster')).toBe(11)
    expect(getLayoutStickerLimit('ribbon')).toBe(10)
    expect(COLLECTION_RANGE_PRESETS.map((p) => p.key)).toEqual([
      'recent7',
      'thisMonth',
      'recent30',
      'thisQuarter',
      'thisYear',
    ])
  })

  it('formats same-day, same-year, and cross-year date ranges cleanly', () => {
    expect(formatCollectionDateRange('2026-11-28', '2026-11-28')).toBe('2026.11.28')
    expect(formatCollectionDateRange('2026-11-01', '2026-11-28')).toBe('2026.11.01 – 11.28')
    expect(formatCollectionDateRange('2025-12-20', '2026-01-05')).toBe('2025.12.20 – 2026.01.05')
    expect(formatCollectionDateRange('2026-11-28', '2026-11-01')).toBe('2026.11.01 – 11.28')
  })

  it('resolves all calendar range presets accurately', () => {
    const pages: Page[] = [
      makePage('2026-10-12', [makeStickerItem('a', 'img-a')]),
      makePage('2026-10-25', [makeStickerItem('b', 'img-b')]),
    ]

    expect(resolveTimeRangePreset('recent7', pages, { today: '2026-11-28' })).toEqual({
      startDate: '2026-11-22',
      endDate: '2026-11-28',
    })
    expect(resolveTimeRangePreset('recent30', pages, { today: '2026-11-28' })).toEqual({
      startDate: '2026-10-30',
      endDate: '2026-11-28',
    })
    expect(resolveTimeRangePreset('thisMonth', pages, { refYear: 2026, refMonth: 2, today: '2026-11-28' })).toEqual({
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    })
    expect(resolveTimeRangePreset('thisMonth', pages, { today: '2026-11-28' })).toEqual({
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    })
    expect(resolveTimeRangePreset('thisQuarter', pages, { refYear: 2026, refMonth: 11 })).toEqual({
      startDate: '2026-10-01',
      endDate: '2026-12-31',
    })
    expect(resolveTimeRangePreset('thisYear', pages, { refYear: 2026 })).toEqual({
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    })

    expect(defaultCollectionTitle('thisMonth', '2026-11-01', '2026-11-30')).toContain('2026年11月')
    expect(defaultCollectionTitle('recent7', '2026-11-22', '2026-11-28')).toContain('七日')
    expect(defaultCollectionTitle('thisYear', '2026-01-01', '2026-12-31')).toContain('2026年')
  })

  it('filters decorative stickers, populates category, falls back when only decorative exist, and dedupes same-day imgId', () => {
    const library: StickerMeta[] = [
      { imgId: 'img-latte', w: 150, h: 180, label: '冰拿铁', category: 'coffee', createdAt: 1 },
      { imgId: 'img-cat', w: 180, h: 140, label: '橘猫', category: 'cat', createdAt: 2 },
      { imgId: 'img-user-deco', w: 100, h: 100, label: '小贴花', decorative: true, createdAt: 3 },
    ]

    const pages: Page[] = [
      makePage(
        '2026-11-01',
        [
          makeStickerItem('d1-a', 'img-latte', { w: 120, h: 140, scale: 1.4 }),
          makeStickerItem('d1-b', 'img-latte', { w: 150, h: 180, comment: '早起第一口冰美式换拿铁', flipX: true }),
          makeStickerItem('d1-deco1', 'builtin:polka-tape', { w: 120, h: 60 }),
          makeStickerItem('d1-deco2', 'img-user-deco', { w: 90, h: 90 }),
        ],
        { mood: 'loved', weather: 'sunny' },
      ),
      makePage(
        '2026-11-05',
        [
          makeStickerItem('d5-a', 'img-latte', { w: 150, h: 180 }),
          makeStickerItem('d5-b', 'img-cat', { w: 180, h: 140, comment: '楼下晒太阳' }),
        ],
        { mood: 'loved', weather: 'cloudy' },
      ),
      makePage('2026-10-31', [makeStickerItem('old', 'img-cat')]),
    ]

    const res = collectStickersInRange(pages, library, '2026-11-01', '2026-11-10', { includeDeco: false })
    expect(res.decoCount).toBe(2)
    expect(res.totalAvailable).toBe(3)
    expect(res.candidates).toHaveLength(3)
    expect(res.stickers).toHaveLength(3)
    expect(res.stickers.map((s) => `${s.date}:${s.imgId}`)).toEqual([
      '2026-11-01:img-latte',
      '2026-11-05:img-latte',
      '2026-11-05:img-cat',
    ])
    expect(res.stickers[0].comment).toBe('早起第一口冰美式换拿铁')
    expect(res.stickers[0].category).toBe('coffee')
    expect(res.stickers[2].category).toBe('cat')
    expect(res.stickers[0].flipX).toBe(true)
    expect(res.summary.recordedDays).toBe(2)
    expect(res.summary.stickerCount).toBe(3)
    expect(res.summary.totalStickerCount).toBe(3)
    expect(res.summary.commentCount).toBe(2)
    expect(res.summary.dominantMood).toBe('loved')
    expect(res.summary.topLabels[0]).toBe('冰拿铁')

    const withDeco = collectStickersInRange(pages, library, '2026-11-01', '2026-11-10', { includeDeco: true })
    expect(withDeco.stickers).toHaveLength(5)

    const decoOnlyPages: Page[] = [
      makePage('2026-11-12', [
        makeStickerItem('b1', 'builtin:wax-seal', { w: 100, h: 100 }),
        makeStickerItem('b2', 'img-user-deco', { w: 90, h: 90 }),
      ]),
    ]
    const fallbackRes = collectStickersInRange(decoOnlyPages, library, '2026-11-12', '2026-11-12', {
      includeDeco: false,
    })
    expect(fallbackRes.decoCount).toBe(2)
    expect(fallbackRes.stickers).toHaveLength(2)
  })
})

describe('collection-layout: smart diversity-aware curation (MMR + cross-day dedupe + temporal strata)', () => {
  it('enforces per-layout caps (16 / 12 / 11 / 10) on a 60-sticker dataset with truthful stats & concise summaryLine', () => {
    const categories = ['coffee', 'food', 'cat', 'plant', 'book', 'scenery']
    const library: StickerMeta[] = Array.from({ length: 60 }, (_, i) => ({
      imgId: `img-60-${i}`,
      w: 150 + (i % 4) * 20,
      h: 140 + ((i + 1) % 3) * 25,
      label: `物品${(i % 18) + 1}`,
      category: categories[i % categories.length],
      createdAt: 1000 + i,
    }))

    // 30 days, 2 stickers/day = 60 stickers across November
    const pages: Page[] = Array.from({ length: 30 }, (_, dayIdx) => {
      const date = `2026-11-${String(dayIdx + 1).padStart(2, '0')}`
      const a = dayIdx * 2
      const b = dayIdx * 2 + 1
      return makePage(
        date,
        [
          makeStickerItem(`s-${a}`, `img-60-${a}`, {
            comment: dayIdx % 3 === 0 ? `十一月第 ${dayIdx + 1} 天的珍藏瞬间` : undefined,
          }),
          makeStickerItem(`s-${b}`, `img-60-${b}`, {
            comment: dayIdx % 5 === 0 ? `路过街角的温柔` : undefined,
          }),
        ],
        { mood: 'happy', weather: 'sunny' },
      )
    })

    for (const layout of ['collage', 'specimen', 'poster', 'ribbon'] as CollectionLayout[]) {
      const expectedLimit = COLLECTION_LAYOUT_LIMITS[layout]
      const res = collectStickersInRange(pages, library, '2026-11-01', '2026-11-30', { layout })
      expect(res.candidates).toHaveLength(60)
      expect(res.totalAvailable).toBe(60)
      expect(res.limit).toBe(expectedLimit)
      expect(res.stickers).toHaveLength(expectedLimit)
      expect(res.summary.totalStickerCount).toBe(60)
      expect(res.summary.stickerCount).toBe(expectedLimit)
      expect(Array.from(res.summary.summaryLine).length).toBeLessThanOrEqual(34)

      // Chronologically ordered and covers early, middle, and late November
      for (let i = 1; i < res.stickers.length; i++) {
        expect(res.stickers[i].date >= res.stickers[i - 1].date).toBe(true)
      }
      expect(res.stickers[0].date <= '2026-11-05').toBe(true)
      expect(res.stickers.some((s) => s.date >= '2026-11-11' && s.date <= '2026-11-20')).toBe(true)
      expect(res.stickers[res.stickers.length - 1].date >= '2026-11-26').toBe(true)

      // Diversity: hits at least 4 distinct categories
      expect(new Set(res.stickers.map((s) => s.category)).size).toBeGreaterThanOrEqual(4)
    }
  })

  it('deduplicates repeated cross-day imgIds first and falls back cleanly when unique imgIds < limit', () => {
    // Same imgId repeated across 15 days + 12 unique imgIds -> specimen (12) should pick at most 1 copy of repeated imgId
    const repeated: CollectionStickerSource[] = Array.from({ length: 15 }, (_, i) => ({
      id: `rep-${i}`,
      imgId: 'img-same-latte',
      date: `2026-11-${String(i + 1).padStart(2, '0')}`,
      w: 160,
      h: 160,
      label: '拿铁',
      category: 'coffee',
      comment: `第 ${i + 1} 杯拿铁`,
    }))
    const uniques: CollectionStickerSource[] = Array.from({ length: 12 }, (_, i) => ({
      id: `uniq-${i}`,
      imgId: `img-uniq-${i}`,
      date: `2026-11-${String(i + 16).padStart(2, '0')}`,
      w: 160,
      h: 160,
      label: `新事物${i}`,
      category: ['cat', 'plant', 'book', 'scenery'][i % 4],
    }))

    const picked = curateStickersForLayout([...repeated, ...uniques], 'specimen')
    expect(picked).toHaveLength(12)
    const latteCopies = picked.filter((s) => s.imgId === 'img-same-latte')
    expect(latteCopies.length).toBeLessThanOrEqual(1)
    expect(new Set(picked.map((s) => s.imgId)).size).toBe(12)

    // Fallback: only 4 unique imgIds repeated across 16 days, limit = 10 -> uses all 4 unique imgIds first, then fills to 10
    const fewUnique: CollectionStickerSource[] = Array.from({ length: 16 }, (_, i) => ({
      id: `few-${i}`,
      imgId: `img-few-${i % 4}`,
      date: `2026-11-${String(i + 1).padStart(2, '0')}`,
      w: 150,
      h: 150,
      label: `小物${i % 4}`,
    }))
    const fallback = curateStickersForLayout(fewUnique, 'ribbon')
    expect(fallback).toHaveLength(10)
    expect(new Set(fallback.map((s) => s.imgId)).size).toBe(4)
  })

  it('prevents a single busy day from dominating the curated selection', () => {
    // Day 1 has 20 stickers (all with comments), Days 2..11 each have 1 sticker
    const busyDay: CollectionStickerSource[] = Array.from({ length: 20 }, (_, i) => ({
      id: `busy-${i}`,
      imgId: `img-busy-${i}`,
      date: '2026-11-01',
      w: 160,
      h: 160,
      label: `聚会小物${i}`,
      category: 'food',
      comment: `聚会第 ${i + 1} 张纪念`,
    }))
    const otherDays: CollectionStickerSource[] = Array.from({ length: 10 }, (_, i) => ({
      id: `day-${i + 2}`,
      imgId: `img-day-${i + 2}`,
      date: `2026-11-${String(i + 2).padStart(2, '0')}`,
      w: 160,
      h: 160,
      label: `日常${i + 2}`,
      category: ['cat', 'plant', 'book', 'scenery', 'coffee'][i % 5],
    }))

    const curated = curateStickersForLayout([...busyDay, ...otherDays], 'ribbon') // limit = 10
    expect(curated).toHaveLength(10)
    const fromBusyDay = curated.filter((s) => s.date === '2026-11-01').length
    expect(fromBusyDay).toBeLessThanOrEqual(2)
    expect(new Set(curated.map((s) => s.date)).size).toBeGreaterThanOrEqual(8)
  })

  it('keeps curateSeed deterministic and rotates strong candidates when curateSeed changes', () => {
    const pool = makeSources(40)
    const a1 = curateStickersForLayout(pool, 'specimen', { curateSeed: 0 })
    const a2 = curateStickersForLayout(pool, 'specimen', { curateSeed: 0 })
    const b1 = curateStickersForLayout(pool, 'specimen', { curateSeed: 1 })
    const b2 = curateStickersForLayout(pool, 'specimen', { curateSeed: 1 })
    const c1 = curateStickersForLayout(pool, 'specimen', { curateSeed: 2 })

    expect(a1).toEqual(a2)
    expect(b1).toEqual(b2)
    expect(b1).toHaveLength(12)
    expect(c1).toHaveLength(12)
    const sigA = a1.map((s) => s.id).join(',')
    const sigB = b1.map((s) => s.id).join(',')
    const sigC = c1.map((s) => s.id).join(',')
    expect(sigA === sigB && sigB === sigC).toBe(false)
  })

  it('stores full candidate pool in CollectionRecord so switching layouts adapts sticker count seamlessly (16 / 12 / 11 / 10)', () => {
    const library: StickerMeta[] = Array.from({ length: 30 }, (_, i) => ({
      imgId: `img-sw-${i}`,
      w: 160,
      h: 140,
      label: `小物${i}`,
      category: ['coffee', 'cat', 'book', 'plant'][i % 4],
      createdAt: i + 1,
    }))
    const pages: Page[] = Array.from({ length: 15 }, (_, i) =>
      makePage(`2026-11-${String(i + 1).padStart(2, '0')}`, [
        makeStickerItem(`a-${i}`, `img-sw-${i * 2}`),
        makeStickerItem(`b-${i}`, `img-sw-${i * 2 + 1}`),
      ]),
    )

    const record = buildCollectionRecord({
      id: 'col-switch-test',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      rangePreset: 'thisMonth',
      layout: 'ribbon',
      paper: 'grid',
      seed: 77,
      curateSeed: 0,
      includeDeco: false,
      pages,
      library,
    })

    // Full candidate pool of 30 is stored in record.stickers!
    expect(record.stickers).toHaveLength(30)
    expect(record.summary.totalStickerCount).toBe(30)
    expect(record.summary.stickerCount).toBe(10)

    const ribbonSpec = computeSpecForRecord(record)
    const posterSpec = computeSpecForRecord({ ...record, layout: 'poster' })
    const specimenSpec = computeSpecForRecord({ ...record, layout: 'specimen' })
    const collageSpec = computeSpecForRecord({ ...record, layout: 'collage' })

    expect(ribbonSpec.placements).toHaveLength(10)
    expect(posterSpec.placements).toHaveLength(11)
    expect(specimenSpec.placements).toHaveLength(12)
    expect(collageSpec.placements).toHaveLength(16)

    for (const sp of [ribbonSpec, posterSpec, specimenSpec, collageSpec]) {
      expect(sp.totalCandidateCount).toBe(30)
      expect(sp.limit).toBe(COLLECTION_LAYOUT_LIMITS[sp.layout])
      expect(sp.subtitle).toContain(`精选 ${sp.placements.length} / 30 枚贴纸`)
      expect(Array.from(sp.summary.summaryLine).length).toBeLessThanOrEqual(34)
    }

    // Legacy saved record without curateSeed / totalStickerCount / category still computes cleanly
    const legacyRecord: CollectionRecord = {
      id: 'legacy-1',
      title: '旧版合集',
      startDate: '2026-11-01',
      endDate: '2026-11-10',
      rangePreset: 'custom',
      layout: 'collage',
      paper: 'grid',
      seed: 5,
      includeDeco: false,
      stickers: makeSources(6).map(({ category: _c, ...rest }) => rest),
      summary: {
        startDate: '2026-11-01',
        endDate: '2026-11-10',
        dateRangeLabel: '2026.11.01 – 11.10',
        recordedDays: 6,
        stickerCount: 6,
        commentCount: 2,
        topLabels: ['拿铁'],
        summaryLine: '旧摘要',
      },
      createdAt: 100,
      updatedAt: 100,
    }
    const legacySpec = computeSpecForRecord(legacyRecord)
    expect(legacySpec.placements).toHaveLength(6)
    expect(legacySpec.totalCandidateCount).toBe(6)
    expect(legacySpec.limit).toBe(16)
    expect(legacySpec.subtitle).toContain('6 枚贴纸')
    expect(legacySpec.subtitle).not.toContain('精选')
  })
})

describe('collection-layout: computeCollectionLayout across all 4 layouts & counts', () => {
  const layouts: CollectionLayout[] = ['collage', 'specimen', 'ribbon', 'poster']
  const counts = [0, 1, 2, 3, 4, 5, 6, 8, 12, 18, 28]

  it('produces strictly bounded, non-overlapping, non-clipped, aspect-ratio-preserving layouts for counts 0..28', () => {
    for (const layout of layouts) {
      const limit = COLLECTION_LAYOUT_LIMITS[layout]
      for (const count of counts) {
        const stickers = makeSources(count)
        const spec = computeCollectionLayout({
          stickers,
          summary: makeSummary(count),
          layout,
          title: '2026年11月 · 拾光贴纸集',
          seed: 42,
        })

        const expectedDisplayed = Math.min(count, limit)
        expect(spec.width).toBe(COLLECTION_CANVAS_W)
        expect(spec.layout).toBe(layout)
        expect(spec.limit).toBe(limit)
        expect(spec.totalCandidateCount).toBe(count)
        expect(spec.placements).toHaveLength(expectedDisplayed)
        expect(spec.contentTop).toBeGreaterThan(spec.headerY)
        expect(spec.contentBottom).toBeGreaterThan(spec.contentTop)
        expect(spec.footerY).toBeGreaterThan(spec.contentBottom)
        expect(spec.height).toBeGreaterThan(spec.footerY)
        expect(Array.from(spec.summary.summaryLine).length).toBeLessThanOrEqual(34)

        if (layout === 'ribbon' && expectedDisplayed > 0) {
          expect(spec.ribbonPath).toBeDefined()
          expect(spec.ribbonPath!.length).toBe(expectedDisplayed + 2)
          for (let i = 1; i < spec.placements.length; i++) {
            expect(spec.placements[i].date >= spec.placements[i - 1].date).toBe(true)
            expect(spec.placements[i].y).toBeGreaterThan(spec.placements[i - 1].y)
          }
        }

        const srcById = new Map(stickers.map((s) => [s.id, s]))
        for (const p of spec.placements) {
          const src = srcById.get(p.sourceId)
          expect(src).toBeDefined()
          expect(p.w).toBeGreaterThan(0)
          expect(p.h).toBeGreaterThan(0)

          const expectedRatio = src!.w / src!.h
          const actualRatio = p.w / p.h
          expect(Math.abs(actualRatio - expectedRatio) / expectedRatio).toBeLessThan(0.03)

          const { halfW, halfH } = rotatedExtents(p.w, p.h, p.rot)
          expect(p.x - halfW).toBeGreaterThanOrEqual(44)
          expect(p.x + halfW).toBeLessThanOrEqual(1036)
          expect(p.y - halfH).toBeGreaterThanOrEqual(spec.contentTop)
          expect(p.y + halfH).toBeLessThanOrEqual(spec.contentBottom)

          if (p.frame) {
            expect(p.frame.x).toBeGreaterThanOrEqual(44)
            expect(p.frame.x + p.frame.w).toBeLessThanOrEqual(1036)
            expect(p.frame.y).toBeGreaterThanOrEqual(spec.contentTop)
            expect(p.frame.y + p.frame.h).toBeLessThanOrEqual(spec.contentBottom)
          }
        }

        for (let i = 0; i < spec.placements.length; i++) {
          for (let j = i + 1; j < spec.placements.length; j++) {
            const a = spec.placements[i]
            const b = spec.placements[j]
            const overlapX = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)
            const overlapY = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2)
            const overlapArea = overlapX > 0 && overlapY > 0 ? overlapX * overlapY : 0
            const minArea = Math.min(a.w * a.h, b.w * b.h)
            expect(overlapArea / minArea).toBeLessThan(0.05)
          }
        }
      }
    }
  })

  it('is strictly deterministic for identical seeds and visibly varies when seed changes', () => {
    const stickers = makeSources(8)
    const summary = makeSummary(8)

    for (const layout of layouts) {
      const a1 = computeCollectionLayout({ stickers, summary, layout, title: '测试合集', seed: 12345 })
      const a2 = computeCollectionLayout({ stickers, summary, layout, title: '测试合集', seed: 12345 })
      const b = computeCollectionLayout({ stickers, summary, layout, title: '测试合集', seed: 67890 })

      expect(a1).toEqual(a2)

      const sigA = a1.placements.map((p) => `${p.sourceId}@${p.x},${p.y},${p.rot}`).join('|')
      const sigB = b.placements.map((p) => `${p.sourceId}@${p.x},${p.y},${p.rot}`).join('|')
      expect(sigA).not.toBe(sigB)
    }
  })

  it('builds a persisted CollectionRecord and reconstructs its layout spec via computeSpecForRecord', () => {
    const pages = [
      makePage('2026-11-02', [makeStickerItem('s1', 'img-1', { comment: '暖阳咖啡' })]),
      makePage('2026-11-08', [makeStickerItem('s2', 'img-2', { flipX: true })]),
    ]
    const library: StickerMeta[] = [
      { imgId: 'img-1', w: 160, h: 120, label: '手冲咖啡', category: 'coffee', createdAt: 10 },
      { imgId: 'img-2', w: 140, h: 180, label: '旧书店', category: 'book', createdAt: 20 },
    ]

    const record = buildCollectionRecord({
      id: 'col-test-1',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      rangePreset: 'thisMonth',
      layout: 'poster',
      paper: 'grid',
      seed: 99,
      curateSeed: 3,
      includeDeco: false,
      pages,
      library,
    })

    expect(record.id).toBe('col-test-1')
    expect(record.title).toContain('2026年11月')
    expect(record.curateSeed).toBe(3)
    expect(record.stickers).toHaveLength(2)
    expect(record.stickers[0].category).toBe('coffee')
    expect(record.stickers[1].flipX).toBe(true)

    const spec = computeSpecForRecord(record)
    expect(spec.layout).toBe('poster')
    expect(spec.seed).toBe(99)
    expect(spec.placements).toHaveLength(2)
    expect(spec.totalCandidateCount).toBe(2)
    expect(spec.limit).toBe(11)
    expect(spec.placements.some((p) => p.featured)).toBe(true)
  })
})
