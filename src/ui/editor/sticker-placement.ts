import { PAGE_H, PAGE_W } from '../../lib/types'
import type { StickerItem, StrokeItem } from '../../lib/types'

// 贴纸自身用 24×24 的透明度缩略图。放到纸上时应用实际长宽比、旋转和翻转。
export type StickerShape = Uint8Array
export type StickerShapes = ReadonlyMap<string, StickerShape>
const SIDE = 24

export function sampleStickerShape(source: CanvasImageSource): StickerShape {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIDE
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, SIDE, SIDE)
  const rgba = ctx.getImageData(0, 0, SIDE, SIDE).data
  const alpha = new Uint8Array(SIDE * SIDE)
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]
  return alpha
}

export async function readStickerShape(blob: Blob): Promise<StickerShape | undefined> {
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(blob, { resizeWidth: SIDE, resizeHeight: SIDE, resizeQuality: 'high' })
    return sampleStickerShape(bitmap)
  } catch {
    // 不支持 ImageBitmap 或无法解码时，用矩形占位，仍能打开手账。
    return undefined
  } finally {
    bitmap?.close()
  }
}

const HEADER_SAFE_Y = 72
const CELL = 4
const COLS = Math.ceil(PAGE_W / CELL)
const ROWS = Math.ceil(PAGE_H / CELL)
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

interface Rect {
  w: number
  h: number
  rot: number
  scale: number
  flipX?: boolean
}

function geometry(rect: Rect) {
  const angle = (rect.rot * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const w = Math.max(1, rect.w * rect.scale)
  const h = Math.max(1, rect.h * rect.scale)
  const halfW = (w * Math.abs(cos) + h * Math.abs(sin)) / 2
  const halfH = (w * Math.abs(sin) + h * Math.abs(cos)) / 2
  return { cos, sin, w, h, halfW, halfH }
}

/** 每种缩放只栅格化一次。候选位置使用相对偏移，评分循环里无需旋转或读图。 */
function raster(rect: Rect, shape?: StickerShape, mark?: (x: number, y: number) => void) {
  const { cos, sin, w, h, halfW, halfH } = geometry(rect)
  const rx = Math.min(COLS, Math.floor(halfW / CELL))
  const ry = Math.min(ROWS, Math.floor(halfH / CELL))
  const useAlpha = shape?.length === SIDE * SIDE && shape.some((v) => v >= 32)
  const offsets: number[] = []
  let empty = true
  for (let y = -ry; y <= ry; y++) {
    for (let x = -rx; x <= rx; x++) {
      const u = ((x * cos + y * sin) * CELL / w) * (rect.flipX ? -1 : 1) + 0.5
      const v = ((y * cos - x * sin) * CELL / h) + 0.5
      if (u < 0 || v < 0 || u > 1 || v > 1) continue
      if (useAlpha) {
        const sx = Math.min(SIDE - 1, Math.floor(u * SIDE))
        const sy = Math.min(SIDE - 1, Math.floor(v * SIDE))
        if (shape[sy * SIDE + sx] < 32) continue
      }
      empty = false
      if (mark) mark(x, y)
      else offsets.push(y * COLS + x)
    }
  }
  if (empty) {
    if (mark) mark(0, 0)
    else offsets.push(0)
  }
  return { offsets, halfW, halfH }
}

/** 每页只建一张占用图。固定内容优先保留，已摆好的同批贴纸其次。 */
export class StickerPlacement {
  private readonly field = new Uint8Array(COLS * ROWS)
  private readonly shapes?: StickerShapes
  constructor(shapes?: StickerShapes) {
    this.shapes = shapes
  }

  private mark(x: number, y: number, weight: number) {
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return
    const i = y * COLS + x
    this.field[i] = Math.max(weight, this.field[i])
  }

  reserve(rect: Rect & { x: number; y: number; imgId?: string }, weight = 4) {
    const alpha = rect.imgId ? this.shapes?.get(rect.imgId) : undefined
    const cx = Math.round(rect.x / CELL)
    const cy = Math.round(rect.y / CELL)
    raster(rect, alpha, (dx, dy) => {
      const y = cy + dy
      const x = cx + dx
      this.mark(x, y, weight)
      this.mark(x + 1, y, weight)
      this.mark(x - 1, y, weight)
      this.mark(x, y + 1, weight)
      this.mark(x, y - 1, weight)
    })
  }

  reserveStroke(stroke: StrokeItem) {
    const rad = stroke.rot * Math.PI / 180
    const cos = Math.cos(rad) * stroke.scale
    const sin = Math.sin(rad) * stroke.scale
    const r = Math.min(COLS, Math.ceil(stroke.width * stroke.scale / (2 * CELL)))
    let prevX = 0
    let prevY = 0
    for (let i = 0; i < stroke.points.length; i++) {
      const [px, py] = stroke.points[i]
      const x = (stroke.x + px * cos - py * sin) / CELL
      const y = (stroke.y + px * sin + py * cos) / CELL
      const steps = i === 0 ? 1 : clamp(Math.ceil(Math.hypot(x - prevX, y - prevY)), 1, ROWS * 2)
      for (let k = 1; k <= steps; k++) {
        const cx = Math.round(prevX + (x - prevX) * k / steps)
        const cy = Math.round(prevY + (y - prevY) * k / steps)
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) this.mark(cx + dx, cy + dy, stroke.layer === 'back' ? 1 : 4)
        }
      }
      prevX = x
      prevY = y
    }
  }

  private overlapCost(x: number, y: number, offsets: number[], limit: number) {
    const center = Math.round(y / CELL) * COLS + Math.round(x / CELL)
    const penalty = 90 / offsets.length
    let cost = 0
    for (let i = 0; i < offsets.length; i++) {
      const hit = this.field[center + offsets[i]]
      if (hit) {
        cost += hit * penalty
        if (cost >= limit) break
      }
    }
    return cost
  }

  /** 锚定文字随宿主移动。原来一侧被锁定项占满时，尝试另一侧或轻微平移。 */
  placeTip(host: StickerItem, rect: Rect, dx: number, above: boolean) {
    const { offsets, halfW, halfH } = raster(rect)
    const minX = Math.min(PAGE_W / 2, Math.ceil(halfW) + 10)
    const marginY = Math.min(Math.ceil(halfH), (PAGE_H - HEADER_SAFE_Y - 12) / 2)
    const minY = HEADER_SAFE_Y + marginY
    const maxY = PAGE_H - marginY - 12
    const gap = Math.ceil(geometry(host).halfH + halfH) + 8
    let bestCost = Infinity
    let best = { x: host.x, y: host.y }
    for (const flip of [false, true]) {
      const side = above !== flip ? -1 : 1
      for (const extra of [0, 16, 32]) {
        const y = clamp(Math.round(host.y + side * (gap + extra)), minY, maxY)
        for (const shift of [0, -24, 24, -48, 48]) {
          const x = clamp(Math.round(host.x + dx + shift), minX, PAGE_W - minX)
          let cost = (flip ? 1 : 0) + (extra / 32) ** 2 + (shift / 48) ** 2
          if (cost >= bestCost) continue
          cost += this.overlapCost(x, y, offsets, bestCost - cost)
          if (cost < bestCost) {
            best = { x, y }
            bestCost = cost
          }
        }
      }
    }
    this.reserve({ ...rect, ...best }, 2)
    return best
  }

  place(preferred: StickerItem): StickerItem {
    const { halfW, halfH } = geometry(preferred)
    const maxScale = preferred.scale * Math.min(1, (PAGE_W - 16) / (2 * halfW), (PAGE_H - HEADER_SAFE_Y - 12) / (2 * halfH))
    let bestCost = Infinity
    let best = preferred
    let previousScale = 0
    for (const factor of [1, 0.9, 0.8, 0.68, 0.56, 0.44, 0.32, 0.22]) {
      const scale = Math.floor(Math.min(maxScale, Math.max(0.38, maxScale * factor)) * 100 + 1e-8) / 100
      if (scale <= 0 || scale === previousScale) break
      previousScale = scale
      const sizeCost = 6 * (1 - scale / maxScale) ** 2
      if (sizeCost >= bestCost) break
      const candidate = { ...preferred, scale }
      const footprint = raster(candidate, this.shapes?.get(preferred.imgId))
      const minX = Math.max(12, Math.ceil(footprint.halfW + 8))
      const maxX = PAGE_W - minX
      const minY = HEADER_SAFE_Y + Math.ceil(footprint.halfH)
      const maxY = PAGE_H - Math.ceil(footprint.halfH) - 10
      const offsets = footprint.offsets
      const test = (x: number, y: number) => {
        // 预设位置是软约束。比较位移、缩放损失和真实可见区域的遮挡比例。
        let cost = sizeCost + ((x - preferred.x) ** 2 + (y - preferred.y) ** 2) / 180 ** 2
        if (cost >= bestCost) return
        cost += this.overlapCost(x, y, offsets, bestCost - cost)
        if (cost >= bestCost) return
        bestCost = cost
        best = { ...candidate, x, y }
      }
      const originX = clamp(preferred.x, minX, maxX)
      const originY = clamp(preferred.y, minY, maxY)
      test(originX, originY)
      if (bestCost === 0) break
      // 行列采样同时加入原始轴线，优先保留模板里的对齐关系。
      for (let y = minY; y < maxY + 12; y += 12) {
        test(originX, Math.min(y, maxY))
        for (let x = minX; x < maxX + 12; x += 12) {
          test(Math.min(x, maxX), Math.min(y, maxY))
        }
      }
      for (let x = minX; x < maxX + 12; x += 12) test(Math.min(x, maxX), originY)
    }
    this.reserve(best, 2)
    return best
  }
}
