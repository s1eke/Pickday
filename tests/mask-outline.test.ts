import { describe, expect, it } from 'vitest'
import { renderEdtStickerBorder } from '../src/ai/mask-refine'
import { prepareMaskOutline } from '../src/ui/mask-outline'

describe('白边贴纸预览', () => {
  it('按偏心主体的裁切尺寸描边，舞台和放大镜使用同一原图坐标', () => {
    const mask = new Float32Array(400 * 300)
    for (let y = 40; y < 240; y++) mask.fill(1, y * 400 + 100, y * 400 + 200)
    const { alpha, w, h, radius, frame } = prepareMaskOutline(mask, 400, 300, 800, 600)!
    // 原图主体 200 × 400，左右上下各有 2px 裁剪余量和 13px 描边画布余量。
    expect([w, h, radius]).toEqual([230, 430, 10])
    expect(frame.x * 800).toBeCloseTo(185)
    expect(frame.y * 600).toBeCloseTo(65)
    expect(frame.w * 800).toBeCloseTo(w)
    expect(frame.h * 600).toBeCloseTo(h)

    // 双线性插值保留软边，避免最近邻缩放的阶梯。白边的半透明边界位于 x=190。
    expect(Array.from(alpha.slice(80 * w + 13, 80 * w + 17))).toEqual([0, 64, 191, 255])
    const border = renderEdtStickerBorder(alpha, w, h, radius)
    expect(border[(80 * w + 5) * 4 + 3]).toBe(128)
    expect(border[(80 * w + 4) * 4 + 3]).toBe(0)
  })

  it('长边限制在成品的 800px，触及照片边界仍留出完整白边', () => {
    const mask = new Float32Array(768 * 1024).fill(1)
    const { alpha, w, h, radius, frame } = prepareMaskOutline(mask, 768, 1024, 960, 1280)!
    expect([w, h, radius]).toEqual([644, 844, 19])
    expect(frame.x).toBeCloseTo(-22 / 600)
    expect(frame.y).toBeCloseTo(-22 / 800)
    expect(frame.y + frame.h).toBeCloseTo(1 + 22 / 800)
    expect(alpha[22 * w + 22]).toBe(255)
    expect(alpha[22 * w + 21]).toBe(0)
  })

  it('小主体沿用最小半径，清空蒙版后没有旧轮廓', () => {
    const mask = new Float32Array(96 * 80)
    mask.fill(1, 0, 96 * 10)
    expect(prepareMaskOutline(mask, 96, 80, 96, 80)?.radius).toBe(5)
    mask.fill(0)
    expect(prepareMaskOutline(mask, 96, 80, 96, 80)).toBeNull()
  })
})
