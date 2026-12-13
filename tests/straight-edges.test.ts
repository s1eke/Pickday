import { describe, expect, it } from 'vitest'
import { refineStraightEdges } from '../src/ai/straight-edges'

const w = 544, h = 340
function scene(pixel: (x: number, y: number) => [number, number, number]) {
  const alpha = new Float32Array(w * h)
  const prior = new Float32Array(w * h)
  const rgba = new Uint8Array(w * h * 4)
  for (let i = 0; i < alpha.length; i++) {
    const [coarse, refined, color] = pixel(i % w, Math.floor(i / w))
    prior[i] = coarse
    alpha[i] = refined
    rgba.set([color, color, color, 255], i * 4)
  }
  const before = alpha.slice()
  refineStraightEdges(alpha, prior, w, h, rgba)
  return { before, alpha }
}

describe('straight edges on solid objects', () => {
  it('removes broad contact shadows on a tilted rim and recovers shallow dips supported by the mask', () => {
    const bottom = (x: number) => 300 - Math.floor(x / 5)
    const { alpha } = scene((x, y) => {
      const d = y - bottom(x)
      if (x < 40 || x > 500 || d < -154) return [0, 0, 55]
      const shadow = x >= 200 && x < 270 && d > 0 && d <= 12 + Math.sin(x) * 3
      const dip = x >= 300 && x < 328 && d <= 0 && d > -7
      if (shadow) return [0.7, 0.9, 17]
      if (dip) return [0.35, 0, 22]
      return d <= 0 ? [1, 1, d > -8 ? 18 : 120] : [0, 0, 36]
    })
    for (let x = 200; x < 328; x++) {
      const i = bottom(x) * w + x
      expect(alpha[i + 3 * w]).toBe(0)
      expect(alpha[i - 2 * w], String(x)).toBeGreaterThan(0.95)
    }
  })

  it('preserves raised controls, notches, holes and a separate selected part', () => {
    const { before, alpha } = scene((x, y) => {
      const body = x >= 40 && x < 500 && y >= 92 && y < 300
      const extra = x >= 82 && x < 172 && y >= 72 && y < 86
      const button = x >= 210 && x < 251 && y >= 82 && y < 92
      const notch = x >= 340 && x < 355 && y < 97
      const hole = x >= 405 && x < 438 && y >= 98 && y <= 110
      const fg = Number((body && !notch && !hole) || extra || button)
      return [fg, fg, extra ? 212 : fg ? 25 : 220]
    })
    expect(alpha.every((a, i) => (a >= 0.5) === (before[i] >= 0.5))).toBe(true)
  })

  it('leaves curved silhouettes and their translucent edges untouched', () => {
    const { before, alpha } = scene((x, y) => {
      const a = Math.min(1, Math.max(0, (1 - Math.hypot((x - 272) / 205, (y - 170) / 110)) * 30))
      return [a, a, 200 * a]
    })
    expect(alpha.every((a, i) => a === before[i])).toBe(true)
  })
})
