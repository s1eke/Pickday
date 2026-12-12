import { describe, expect, it } from 'vitest'
import { PAGE_H, PAGE_W } from '../src/lib/types'
import type { Item, StickerItem, StrokeItem, TipItem } from '../src/lib/types'
import { LAYOUT_PRESETS, applyAutoLayout, arrangeNewStickers } from '../src/ui/editor/auto-layout'
import type { LayoutPreset } from '../src/ui/editor/auto-layout'

function makeSticker(id: string, overrides: Partial<StickerItem> = {}): StickerItem {
  return {
    id,
    kind: 'sticker',
    imgId: `img-${id}`,
    w: 140,
    h: 140,
    x: 180,
    y: 300,
    rot: 0,
    scale: 1,
    ...overrides,
  }
}

function makeTip(id: string, overrides: Partial<TipItem> = {}): TipItem {
  return {
    id,
    kind: 'tip',
    text: '今日份小确幸',
    style: 'bubble',
    color: '#fff6e8',
    x: 180,
    y: 420,
    rot: 0,
    scale: 1,
    ...overrides,
  }
}

function makeStroke(id: string, overrides: Partial<StrokeItem> = {}): StrokeItem {
  return {
    id,
    kind: 'stroke',
    points: [
      [40, 120],
      [120, 180],
      [200, 150],
    ],
    color: '#e58f6b',
    width: 6,
    pen: 'pen',
    x: 0,
    y: 0,
    rot: 0,
    scale: 1,
    ...overrides,
  }
}

describe('applyAutoLayout', () => {
  it('returns empty array for empty input', () => {
    for (const preset of LAYOUT_PRESETS.map((p) => p.key)) {
      expect(applyAutoLayout([], preset)).toEqual([])
    }
  })

  it('places 1..6 stickers inside 360x600 bounds (y >= 72) for all 4 presets', () => {
    const presets: LayoutPreset[] = ['scatter', 'magazine', 'timeline', 'grid']
    for (const preset of presets) {
      for (const count of [1, 2, 3, 4, 6]) {
        const items: Item[] = Array.from({ length: count }, (_, i) =>
          makeSticker(`s${i}`, { w: 120 + (i % 3) * 30, h: 110 + ((i + 1) % 3) * 25 }),
        )
        const out = applyAutoLayout(items, preset)
        expect(out).toHaveLength(count)

        const stickers = out.filter((it): it is StickerItem => it.kind === 'sticker')
        for (const st of stickers) {
          expect(st.x).toBeGreaterThanOrEqual(12)
          expect(st.x).toBeLessThanOrEqual(PAGE_W - 12)
          expect(st.y).toBeGreaterThanOrEqual(72)
          expect(st.y).toBeLessThanOrEqual(PAGE_H - 12)
          expect(st.scale).toBeGreaterThanOrEqual(0.38)
          expect(st.scale).toBeLessThanOrEqual(1.65)
        }

        // Grid preset aligns straight (rot = 0)
        if (preset === 'grid') {
          for (const st of stickers) expect(st.rot).toBe(0)
        }

        // Timeline preset alternates left/right columns for >= 2 stickers
        if (preset === 'timeline' && count >= 2) {
          expect(stickers[0].x).toBeLessThan(PAGE_W / 2)
          expect(stickers[1].x).toBeGreaterThan(PAGE_W / 2)
          for (let i = 1; i < stickers.length; i++) {
            expect(stickers[i].y).toBeGreaterThan(stickers[i - 1].y)
          }
        }
      }
    }
  })

  it('preserves locked stickers, locked tips, and all freehand strokes untouched', () => {
    const lockedSticker = makeSticker('locked-st', { x: 88, y: 155, rot: 13, scale: 0.9, locked: true })
    const freeSticker1 = makeSticker('free-1', { x: 180, y: 300 })
    const freeSticker2 = makeSticker('free-2', { x: 180, y: 300 })
    const lockedTip = makeTip('locked-tip', { x: 95, y: 240, rot: -4, anchor: 'free-1', locked: true })
    const backStroke = makeStroke('stroke-back', { layer: 'back' })
    const frontStroke = makeStroke('stroke-front', { layer: 'front', pen: 'highlighter' })

    const items: Item[] = [backStroke, lockedSticker, freeSticker1, freeSticker2, lockedTip, frontStroke]

    for (const preset of ['scatter', 'magazine', 'timeline', 'grid'] as LayoutPreset[]) {
      const out = applyAutoLayout(items, preset)
      expect(out.find((it) => it.id === 'locked-st')).toEqual(lockedSticker)
      expect(out.find((it) => it.id === 'locked-tip')).toEqual(lockedTip)
      expect(out.find((it) => it.id === 'stroke-back')).toEqual(backStroke)
      expect(out.find((it) => it.id === 'stroke-front')).toEqual(frontStroke)
    }
  })

  it('moves anchored tips with their host sticker and clamps within 360x600 (y >= 72)', () => {
    const hostTop = makeSticker('host-top', { x: 180, y: 300, w: 160, h: 160 })
    const hostBot = makeSticker('host-bot', { x: 180, y: 300, w: 160, h: 160 })
    // Tip placed far above hostTop to stress-test top header clamp (y >= 72)
    const tipAbove = makeTip('tip-above', {
      anchor: 'host-top',
      x: 5,
      y: 120,
      text: '这是一条比较长的手账便签文字测试边界保护',
    })
    // Tip placed below hostBot to stress-test bottom edge clamp
    const tipBelow = makeTip('tip-below', {
      anchor: 'host-bot',
      x: 355,
      y: 460,
      text: '第二条便签跟着底部贴纸移动',
    })
    // Unanchored tip stays where the user put it
    const freeTip = makeTip('tip-free', { x: 175, y: 92, rot: 2 })

    const out = applyAutoLayout([hostTop, hostBot, tipAbove, tipBelow, freeTip], 'timeline')
    const movedTop = out.find((it) => it.id === 'host-top') as StickerItem
    const movedBot = out.find((it) => it.id === 'host-bot') as StickerItem
    const movedTipAbove = out.find((it) => it.id === 'tip-above') as TipItem
    const movedTipBelow = out.find((it) => it.id === 'tip-below') as TipItem
    const keptFreeTip = out.find((it) => it.id === 'tip-free') as TipItem

    expect(keptFreeTip).toEqual(freeTip)

    for (const tip of [movedTipAbove, movedTipBelow]) {
      expect(tip.x).toBeGreaterThanOrEqual(10)
      expect(tip.x).toBeLessThanOrEqual(PAGE_W - 10)
      expect(tip.y).toBeGreaterThanOrEqual(72)
      expect(tip.y).toBeLessThanOrEqual(PAGE_H - 12)
      expect(Math.abs(tip.rot)).toBeLessThanOrEqual(5)
    }

    // Anchored tips track their respective host horizontally
    expect(Math.abs(movedTipAbove.x - movedTop.x)).toBeLessThanOrEqual(120)
    expect(Math.abs(movedTipBelow.x - movedBot.x)).toBeLessThanOrEqual(120)
  })

  it('moves an anchored caption above the host when a locked note fills the space below', () => {
    const host = makeSticker('host')
    const tip = makeTip('caption', { anchor: host.id })
    const locked = makeTip('note', { locked: true, y: 450, text: '下方的文字不能挪动' })
    const [placed, caption, fixed] = applyAutoLayout([host, tip, locked], 'scatter')
    expect(fixed).toEqual(locked)
    expect(caption.y).toBeLessThan(placed.y)
    expect(caption.x).toEqual(placed.x)
  })

  it('places decorative stickers in accent corners alongside main stickers, or in preset slots when alone', () => {
    const main = makeSticker('main-1')
    const userDeco = makeSticker('deco-user', { decorative: true, w: 90, h: 90, scale: 1.5 })
    const builtinDeco = makeSticker('deco-builtin', { imgId: 'builtin:polka-tape', w: 100, h: 60 })

    const mixed = applyAutoLayout([main, userDeco, builtinDeco], 'grid')
    const outUserDeco = mixed.find((it) => it.id === 'deco-user') as StickerItem
    const outBuiltinDeco = mixed.find((it) => it.id === 'deco-builtin') as StickerItem
    // Accent scale is clamped to [0.72, 1.05]
    expect(outUserDeco.scale).toBeLessThanOrEqual(1.05)
    expect(outBuiltinDeco.y).toBeGreaterThanOrEqual(72)

    // When only decorative stickers exist, they use the chosen layout preset directly
    const decoOnly = applyAutoLayout([userDeco, builtinDeco], 'grid')
    for (const st of decoOnly as StickerItem[]) {
      expect(st.rot).toBe(0)
      expect(st.y).toBeGreaterThanOrEqual(72)
    }
  })
})

describe('contour-aware placement', () => {
  function overlap(a: StickerItem, b: StickerItem) {
    const dx = (a.w * a.scale + b.w * b.scale) / 2 - Math.abs(a.x - b.x)
    const dy = (a.h * a.scale + b.h * b.scale) / 2 - Math.abs(a.y - b.y)
    return Math.max(0, dx) * Math.max(0, dy)
  }

  it('reserves the locked center on the grid instead of stacking two identical stickers', () => {
    const locked = makeSticker('lock', { x: 180, y: 328, scale: 1.5, locked: true })
    const out = applyAutoLayout([locked, makeSticker('free')], 'grid') as StickerItem[]
    expect(out[0]).toBe(locked)
    expect(overlap(out[0], out[1])).toBe(0)
  })

  it('fits mirrored, complementary alpha masks into the same bounds and avoids opaque halves', () => {
    const left = Uint8Array.from({ length: 24 * 24 }, (_, i) => i % 24 < 10 ? 255 : 0)
    const locked = makeSticker('lock', { x: 180, y: 328, scale: 1.5, locked: true })
    const free = makeSticker('new', { flipX: true })
    const shapes = new Map([[locked.imgId, left], [free.imgId, left]])
    const out = applyAutoLayout([locked, free], 'grid', shapes) as StickerItem[]
    expect(out[1]).toMatchObject({ x: 180, y: 328, scale: 1.5 })
    const other = applyAutoLayout([locked, { ...free, flipX: false }], 'grid', shapes) as StickerItem[]
    expect(other[1]).not.toMatchObject({ x: 180, y: 328, scale: 1.5 })
  })

  it('keeps all six subjects visible on a new page and never moves preexisting content on insert', () => {
    const batch = Array.from({ length: 6 }, (_, i) => makeSticker('new-' + i))
    const draft = arrangeNewStickers([], batch)
    expect(draft).toHaveLength(6)
    for (let i = 0; i < draft.length; i++) {
      for (let j = 0; j < i; j++) expect(overlap(draft[i], draft[j])).toBeLessThan(800)
    }
    const existing = [makeSticker('a', { x: 180, y: 292, scale: 1.5 }), makeTip('b', { x: 180, y: 500 })]
    const before = structuredClone(existing)
    const [next] = arrangeNewStickers(existing, [batch[0]])
    expect(existing).toEqual(before)
    expect(next.id).toBe(batch[0].id)
    expect(overlap(next, existing[0] as StickerItem)).toBe(0)
    expect(arrangeNewStickers(existing, [])).toEqual([])
  })
})
