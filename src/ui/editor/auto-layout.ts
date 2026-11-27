// 一键自动排版：4 种手账拼贴预设（纯函数，保留锁定项与手绘涂鸦，锚定气泡随宿主贴纸联动）
import { PAGE_H, PAGE_W } from '../../lib/types'
import type { Item, StickerItem, TipItem } from '../../lib/types'

export type LayoutPreset = 'scatter' | 'magazine' | 'timeline' | 'grid'

export interface LayoutPresetMeta {
  key: LayoutPreset
  name: string
  desc: string
}

export const LAYOUT_PRESETS: LayoutPresetMeta[] = [
  { key: 'scatter', name: '拍立得散落', desc: '自然错落微倾' },
  { key: 'magazine', name: '杂志拼贴', desc: '主图突出平衡' },
  { key: 'timeline', name: '时间轴', desc: '左右交错叙事' },
  { key: 'grid', name: '对称网格', desc: '整齐双列排布' },
]

const HEADER_SAFE_Y = 72
const PAD_X = 20
const PAD_BOTTOM = 18

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round1 = (v: number) => Math.round(v * 10) / 10

function isDecoSticker(it: StickerItem): boolean {
  return Boolean(it.decorative || it.imgId.startsWith('builtin:'))
}

function fitScale(w: number, h: number, maxW: number, maxH: number): number {
  const safeW = Math.max(1, w)
  const safeH = Math.max(1, h)
  return clamp(Math.min(maxW / safeW, maxH / safeH), 0.38, 1.65)
}

function clampStickerInBounds(
  st: StickerItem,
  x: number,
  y: number,
  scale: number,
  rot: number,
): StickerItem {
  const rad = (Math.abs(rot) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const effW = (st.w * cos + st.h * sin) * scale
  const effH = (st.w * sin + st.h * cos) * scale
  const halfW = Math.min(effW / 2, PAGE_W / 2 - 12)
  const halfH = Math.min(effH / 2, (PAGE_H - HEADER_SAFE_Y) / 2 - 10)
  const minX = Math.max(12, halfW + 8)
  const maxX = Math.min(PAGE_W - 12, PAGE_W - halfW - 8)
  const minY = Math.max(HEADER_SAFE_Y, HEADER_SAFE_Y + halfH * 0.65)
  const maxY = Math.min(PAGE_H - 12, PAGE_H - halfH - 8)
  return {
    ...st,
    x: round1(minX <= maxX ? clamp(x, minX, maxX) : PAGE_W / 2),
    y: round1(minY <= maxY ? clamp(y, minY, maxY) : (HEADER_SAFE_Y + PAGE_H) / 2),
    scale: Math.round(scale * 100) / 100,
    rot: round1(rot),
  }
}

interface SlotSpec {
  x: number
  y: number
  maxW: number
  maxH: number
  rot: number
}

const SCATTER_ANGLES = [-7, 6, -5, 8, -6, 5, -8, 4]

function scatterSlots(n: number): SlotSpec[] {
  if (n <= 0) return []
  if (n === 1) {
    return [{ x: 180, y: 292, maxW: 224, maxH: 236, rot: -5 }]
  }
  if (n === 2) {
    return [
      { x: 132, y: 218, maxW: 182, maxH: 188, rot: -7 },
      { x: 228, y: 422, maxW: 182, maxH: 188, rot: 6 },
    ]
  }
  if (n === 3) {
    return [
      { x: 122, y: 192, maxW: 162, maxH: 168, rot: -6 },
      { x: 244, y: 312, maxW: 158, maxH: 164, rot: 7 },
      { x: 134, y: 462, maxW: 162, maxH: 166, rot: -5 },
    ]
  }
  if (n === 4) {
    return [
      { x: 112, y: 182, maxW: 148, maxH: 156, rot: -7 },
      { x: 252, y: 212, maxW: 146, maxH: 154, rot: 6 },
      { x: 116, y: 408, maxW: 148, maxH: 154, rot: 5 },
      { x: 248, y: 446, maxW: 146, maxH: 154, rot: -8 },
    ]
  }

  const cols = 2
  const rows = Math.ceil(n / cols)
  const top = 112
  const bottom = 532
  const rowSpan = (bottom - top) / Math.max(1, rows)
  const box = clamp(Math.min(144, rowSpan * 1.15), 86, 144)

  const slots: SlotSpec[] = []
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols)
    const c = i % cols
    const isOddLast = n % 2 === 1 && i === n - 1
    const baseX = isOddLast ? PAGE_W / 2 : c === 0 ? 112 : 248
    const jitterX = isOddLast ? 0 : r % 2 === 0 ? (c === 0 ? -6 : 6) : c === 0 ? 8 : -8
    const jitterY = isOddLast ? 0 : c === 0 ? -8 : 10
    const y = top + (r + 0.5) * rowSpan + jitterY
    slots.push({
      x: baseX + jitterX,
      y,
      maxW: box,
      maxH: box,
      rot: SCATTER_ANGLES[i % SCATTER_ANGLES.length],
    })
  }
  return slots
}

function magazineSlots(n: number): SlotSpec[] {
  if (n <= 0) return []
  if (n === 1) {
    return [{ x: 180, y: 282, maxW: 246, maxH: 264, rot: -2 }]
  }
  if (n === 2) {
    return [
      { x: 148, y: 216, maxW: 214, maxH: 222, rot: -2.5 },
      { x: 236, y: 444, maxW: 156, maxH: 162, rot: 3 },
    ]
  }
  if (n === 3) {
    return [
      { x: 134, y: 212, maxW: 196, maxH: 214, rot: -2 },
      { x: 274, y: 232, maxW: 118, maxH: 146, rot: 2.5 },
      { x: 196, y: 454, maxW: 168, maxH: 158, rot: -1.5 },
    ]
  }
  if (n === 4) {
    return [
      { x: 132, y: 204, maxW: 190, maxH: 206, rot: -2 },
      { x: 274, y: 174, maxW: 114, maxH: 120, rot: 2.5 },
      { x: 274, y: 326, maxW: 114, maxH: 120, rot: -2 },
      { x: 140, y: 456, maxW: 158, maxH: 152, rot: 1.5 },
    ]
  }

  // 5+ 张：左上角大片 hero + 右侧竖排 2 张 + 下方平衡陈列区
  const slots: SlotSpec[] = [
    { x: 130, y: 196, maxW: 184, maxH: 196, rot: -2 },
    { x: 274, y: 164, maxW: 110, maxH: 112, rot: 2.5 },
    { x: 274, y: 292, maxW: 110, maxH: 112, rot: -2 },
  ]
  const rest = n - 3
  const cols = Math.min(3, Math.max(2, rest <= 3 ? rest : Math.ceil(rest / 2)))
  const rows = Math.ceil(rest / cols)
  const topY = 368
  const botY = 556
  const cellW = (PAGE_W - PAD_X * 2 - (cols - 1) * 10) / cols
  const cellH = (botY - topY - (rows - 1) * 10) / rows
  const box = clamp(Math.min(cellW * 0.94, cellH * 0.94), 74, 128)

  for (let i = 0; i < rest; i++) {
    const r = Math.floor(i / cols)
    const c = i % cols
    const itemsInRow = r === rows - 1 ? rest - r * cols : cols
    const rowW = itemsInRow * cellW + (itemsInRow - 1) * 10
    const startX = (PAGE_W - rowW) / 2
    const x = startX + c * (cellW + 10) + cellW / 2
    const y = topY + r * (cellH + 10) + cellH / 2
    slots.push({
      x,
      y,
      maxW: box,
      maxH: box,
      rot: i % 2 === 0 ? -2 : 2,
    })
  }
  return slots
}

function timelineSlots(n: number): SlotSpec[] {
  if (n <= 0) return []
  if (n === 1) {
    return [{ x: 180, y: 290, maxW: 208, maxH: 216, rot: -3 }]
  }
  const topY = 88
  const botY = 558
  const stepY = (botY - topY) / n
  const box = clamp(stepY * 0.96, 82, 162)
  const slots: SlotSpec[] = []
  for (let i = 0; i < n; i++) {
    const isLeft = i % 2 === 0
    slots.push({
      x: isLeft ? 114 : 246,
      y: topY + (i + 0.5) * stepY,
      maxW: box,
      maxH: box,
      rot: isLeft ? -4 : 4,
    })
  }
  return slots
}

function gridSlots(n: number): SlotSpec[] {
  if (n <= 0) return []
  const cols = n === 1 ? 1 : 2
  const rows = Math.ceil(n / cols)
  const topY = 84
  const botY = PAGE_H - PAD_BOTTOM - 10
  const gapX = 14
  const gapY = 14
  const cellW = (PAGE_W - PAD_X * 2 - gapX * (cols - 1)) / cols
  const cellH = (botY - topY - gapY * (rows - 1)) / rows
  const boxW = clamp(cellW * 0.92, 76, 210)
  const boxH = clamp(cellH * 0.92, 76, 210)

  const slots: SlotSpec[] = []
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols)
    const c = i % cols
    const isOddLast = cols === 2 && n % 2 === 1 && i === n - 1
    const x = isOddLast ? PAGE_W / 2 : PAD_X + c * (cellW + gapX) + cellW / 2
    const y = topY + r * (cellH + gapY) + cellH / 2
    slots.push({ x, y, maxW: boxW, maxH: boxH, rot: 0 })
  }
  return slots
}

const DECO_ACCENT_SPOTS: { x: number; y: number; rot: number }[] = [
  { x: 304, y: 112, rot: 8 },
  { x: 56, y: 530, rot: -7 },
  { x: 306, y: 528, rot: -6 },
  { x: 56, y: 116, rot: 6 },
  { x: 312, y: 316, rot: 10 },
  { x: 48, y: 320, rot: -9 },
]

function estimateTipHalfSize(tip: TipItem): { halfW: number; halfH: number } {
  const lines = tip.text.split('\n')
  let maxUnits = 1
  for (const line of lines) {
    let u = 0
    for (const ch of Array.from(line)) u += /[\u0020-\u007e]/.test(ch) ? 0.55 : 1
    if (u > maxUnits) maxUnits = u
  }
  const fontSize = tip.style === 'hand' ? 17 : tip.style === 'stamp' ? 13 : 15
  const halfW = Math.min(148, ((maxUnits * fontSize) / 2 + 16) * tip.scale)
  const halfH = ((lines.length * fontSize * 1.35) / 2 + 10) * tip.scale
  return { halfW, halfH }
}

/**
 * 纯函数：按预设一键排版画布元素。
 * - 保留所有 `locked` 元素原位不动
 * - 保留所有 `stroke` 涂鸦原位不动
 * - 装饰贴纸若未锁定，则轻柔点缀到边角（若页面仅有装饰贴纸则按预设排布）
 * - 绑定到宿主贴纸的 `TipItem`（`anchor === sticker.id`）随宿主贴纸联动并约束在画布边界内（y >= 72）
 */
export function applyAutoLayout(items: Item[], preset: LayoutPreset): Item[] {
  if (items.length === 0) return []

  const oldById = new Map<string, Item>()
  for (const it of items) oldById.set(it.id, it)

  const unlockedMain = items.filter(
    (it): it is StickerItem => it.kind === 'sticker' && !it.locked && !isDecoSticker(it),
  )
  const unlockedDeco = items.filter(
    (it): it is StickerItem => it.kind === 'sticker' && !it.locked && isDecoSticker(it),
  )

  const targets = unlockedMain.length > 0 ? unlockedMain : unlockedDeco
  const accentDecos = unlockedMain.length > 0 ? unlockedDeco : []

  const slots =
    preset === 'scatter'
      ? scatterSlots(targets.length)
      : preset === 'magazine'
        ? magazineSlots(targets.length)
        : preset === 'timeline'
          ? timelineSlots(targets.length)
          : gridSlots(targets.length)

  const movedStickers = new Map<string, StickerItem>()

  targets.forEach((st, i) => {
    const slot = slots[i]
    if (!slot) return
    const nextScale = fitScale(st.w, st.h, slot.maxW, slot.maxH)
    movedStickers.set(st.id, clampStickerInBounds(st, slot.x, slot.y, nextScale, slot.rot))
  })

  // 未锁定的装饰贴纸轻柔落到画面留白边角，不遮挡主贴纸中心
  accentDecos.forEach((deco, i) => {
    const spot = DECO_ACCENT_SPOTS[i % DECO_ACCENT_SPOTS.length]
    const nextScale = clamp(deco.scale, 0.72, 1.05)
    movedStickers.set(deco.id, clampStickerInBounds(deco, spot.x, spot.y, nextScale, spot.rot))
  })

  return items.map((it) => {
    // 涂鸦与锁定项原样保留
    if (it.kind === 'stroke' || it.locked) return it

    if (it.kind === 'sticker') {
      return movedStickers.get(it.id) ?? it
    }

    // TipItem：若有锚定宿主且宿主移动了，则跟随宿主贴纸并保证在安全边界内
    if (it.anchor) {
      const oldHost = oldById.get(it.anchor)
      const newHost = movedStickers.get(it.anchor)
      if (oldHost && oldHost.kind === 'sticker' && newHost) {
        const { halfW, halfH } = estimateTipHalfSize(it)
        const hostHalfH = (newHost.h * newHost.scale) / 2
        const oldDy = it.y - oldHost.y
        const oldDx = it.x - oldHost.x
        const scaleRatio = newHost.scale / Math.max(0.1, oldHost.scale)

        const preferAbove = oldDy < 0
        const gap = 8
        const belowY = newHost.y + hostHalfH + halfH + gap
        const aboveY = newHost.y - hostHalfH - halfH - gap
        const minY = Math.max(HEADER_SAFE_Y, HEADER_SAFE_Y + halfH)
        const maxY = PAGE_H - 12 - halfH

        let tipY: number
        if (preferAbove) {
          tipY = aboveY >= minY ? aboveY : clamp(belowY, minY, maxY)
        } else {
          tipY = belowY <= maxY ? belowY : clamp(aboveY, minY, maxY)
        }

        const rawX = newHost.x + clamp(oldDx * scaleRatio, -46, 46)
        const minX = Math.min(PAGE_W / 2, halfW + 10)
        const maxX = Math.max(PAGE_W / 2, PAGE_W - halfW - 10)
        const tipX = clamp(rawX, minX, maxX)

        return {
          ...it,
          x: round1(tipX),
          y: round1(clamp(tipY, HEADER_SAFE_Y, PAGE_H - 12)),
          rot: round1(clamp(newHost.rot * 0.35, -5, 5)),
        }
      }
    }

    return it
  })
}
