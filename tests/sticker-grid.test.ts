import { describe, expect, it } from 'vitest'
import { confirmedSubject, stickerFootprints } from '../src/lib/sticker-subject'
import { loadThumbnail, thumbnailSize } from '../src/lib/sticker-thumbnail'
import type { Page, StickerMeta } from '../src/lib/types'
import { gridWindow, nextGridIndex } from '../src/ui/sticker-grid-layout'

describe('sticker gallery', () => {
  it('limits the rendered window to a few rows even at the end of large libraries', () => {
    expect(gridWindow(3000, 3, 123, -250, 780)).toEqual({ first: 0, end: 30 })
    expect(gridWindow(3000, 3, 123, 999999, 780)).toEqual({ first: 2970, end: 3000 })
    expect(gridWindow(5, 4, 90, 3000, 650)).toEqual({ first: 0, end: 5 })
    expect(gridWindow(0, 4, 90, 0, 650)).toEqual({ first: 0, end: 0 })
    for (const columns of [3, 4]) {
      for (const step of [80.5, 123, 170]) {
        for (let y = 0; y < 60000; y += 683) {
          const { first, end } = gridWindow(3001, columns, step, y, 745)
          expect(first).toBeLessThanOrEqual(Math.floor(y / step) * columns)
          expect(end).toBeGreaterThanOrEqual(Math.min(3001, Math.ceil((y + 745) / step) * columns))
        }
      }
    }
  })

  it('moves keyboard focus across virtual rows, including the last partial row', () => {
    expect(nextGridIndex('ArrowDown', 29, 3000, 3)).toBe(32)
    expect(nextGridIndex('ArrowDown', 29, 31, 4)).toBe(30)
    expect(nextGridIndex('ArrowUp', 0, 31, 4)).toBe(0)
    expect(nextGridIndex('End', 0, 3000, 3)).toBe(2999)
    expect(nextGridIndex('Home', 2999, 3000, 3)).toBe(0)
    expect(nextGridIndex('Enter', 0, 31, 3)).toBeNull()
  })

  it('bounds thumbnail size, avoids upscaling and skips obsolete reads', async () => {
    expect(thumbnailSize({ w: 1800, h: 900 })).toEqual({ w: 224, h: 112 })
    expect(thumbnailSize({ w: 1, h: 3200 })).toEqual({ w: 1, h: 224 })
    expect(thumbnailSize({ w: 90, h: 120 })).toBeNull()
    expect(thumbnailSize({ w: 0, h: 360 })).toBeNull()
    expect(await loadThumbnail(() => { throw new Error('no read expected') }, { w: 10, h: 10 }, () => false)).toBeNull()
  })

  it('merges only confirmed subject names and preserves the original footprints of old stickers', () => {
    const sticker: StickerMeta = { imgId: 'a', label: ' Bee ', labelSource: 'confirmed', createdAt: 0, w: 1, h: 1 }
    const lib: StickerMeta[] = [sticker, { ...sticker, imgId: 'b', label: 'bee' },
      { ...sticker, imgId: 'c', labelSource: 'auto' }, { ...sticker, imgId: 'd', labelSource: undefined },
      { ...sticker, imgId: 'e', decorative: true }]
    const pages = lib.map((s, i) => ({
      date: '2026-12-0' + (i + 1), items: [{ kind: 'sticker', imgId: s.imgId }],
    })) as Page[]
    expect(lib.map(confirmedSubject)).toEqual(['bee', 'bee', null, null, null])
    expect(stickerFootprints(lib[0], lib, pages)).toEqual(['2026-12-02', '2026-12-01'])
    expect(stickerFootprints(lib[2], lib, pages)).toEqual(['2026-12-03'])
    expect(stickerFootprints(lib[3], lib, pages)).toEqual(['2026-12-04'])
  })
})
