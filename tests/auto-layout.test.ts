import { describe, expect, it } from 'vitest'
import { PAGE_H, PAGE_W } from '../src/lib/types'
import type { Item, StickerItem, StrokeItem, TipItem } from '../src/lib/types'
import { LAYOUT_PRESETS, applyAutoLayout } from '../src/ui/editor/auto-layout'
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
