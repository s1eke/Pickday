// 多页手账合集导出：九宫格/智能网格拼图海报（1080px 宽 PNG）与 A5 打印手账本（PDF）
import { cnDate, weekday } from './dates'
import { buildJpegPdf } from './pdf-writer'
import type { PdfJpegPage } from './pdf-writer'
import { canvasToBlob, renderPage } from './render'
import { INK, TIP_FONT } from './tipstyle'
import { PAGE_H, PAGE_W } from './types'
import type { Page } from './types'

export interface CollageOptions {
  /** 合集主标题（默认按日期范围生成） */
  title?: string
  /** 副标题（默认显示日期范围与页数） */
  subtitle?: string
}

const POSTER_W = 1080
const MAX_COLLAGE_PAGES = 9

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text
  const chars = Array.from(text)
  while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > maxW) {
    chars.pop()
  }
  return chars.join('') + '…'
}

function drawCreamPaperBg(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.fillStyle = '#fbf3e8'
  ctx.fillRect(0, 0, width, height)

  // 柔和暖光晕
  const glow = ctx.createRadialGradient(width * 0.5, 160, 40, width * 0.5, height * 0.45, Math.max(width, height) * 0.72)
  glow.addColorStop(0, 'rgba(255, 252, 245, 0.72)')
  glow.addColorStop(1, 'rgba(241, 224, 200, 0.24)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  // 细暖色方格纹
  const step = 36
  ctx.fillStyle = 'rgba(220, 202, 178, 0.34)'
  for (let x = 0; x < width; x += step) ctx.fillRect(x, 0, 1.5, height)
  for (let y = 0; y < height; y += step) ctx.fillRect(0, y, width, 1.5)

  // 外纸框细描边
  ctx.save()
  roundRect(ctx, 26, 26, width - 52, height - 52, 34)
  ctx.strokeStyle = 'rgba(222, 204, 182, 0.88)'
  ctx.lineWidth = 2.5
  ctx.stroke()
  ctx.restore()

  // 顶部左右和纸胶带点缀
  ctx.save()
  ctx.translate(152, 42)
  ctx.rotate((-9 * Math.PI) / 180)
  ctx.fillStyle = 'rgba(246, 184, 174, 0.56)'
  roundRect(ctx, -62, -14, 124, 28, 5)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.translate(width - 152, 42)
  ctx.rotate((10 * Math.PI) / 180)
  ctx.fillStyle = 'rgba(168, 220, 207, 0.58)'
  roundRect(ctx, -62, -14, 124, 28, 5)
  ctx.fill()
  ctx.restore()
}

function drawDashedRule(ctx: CanvasRenderingContext2D, x1: number, x2: number, y: number) {
  ctx.save()
  ctx.strokeStyle = 'rgba(138, 108, 86, 0.28)'
  ctx.lineWidth = 2.2
  ctx.setLineDash([9, 9])
  ctx.beginPath()
  ctx.moveTo(x1, y)
  ctx.lineTo(x2, y)
  ctx.stroke()
  ctx.restore()
}

/** 计算一组手账页的自然日期跨度描述 */
export function formatDateRange(pages: Page[]): string {
  if (pages.length === 0) return ''
  const sorted = [...pages].sort((a, b) => a.date.localeCompare(b.date))
  const first = sorted[0].date
  const last = sorted[sorted.length - 1].date
  if (first === last) {
    return `${first.slice(0, 4)}年${cnDate(first)}`
  }
  const y1 = first.slice(0, 4)
  const y2 = last.slice(0, 4)
  if (y1 === y2) {
    return `${y1}年${cnDate(first)} — ${cnDate(last)}`
  }
  return `${y1}年${cnDate(first)} — ${y2}年${cnDate(last)}`
}

/**
 * 将 2–9 页手账排版渲染为 1080px 宽暖色手账合集海报（PNG）。
 * 智能列数：2/4 页采用 2 列，3/5–9 页采用 3 列；末行不满时自动居中对齐。
 */
export async function renderCollageGrid(pages: Page[], opts?: CollageOptions): Promise<HTMLCanvasElement> {
  if (pages.length === 0) {
    throw new Error('请至少选择手账页后再生成拼图')
  }

  const picked = pages.slice(0, MAX_COLLAGE_PAGES)
  const count = picked.length
  const cols = count === 1 ? 1 : count === 2 || count === 4 ? 2 : 3
  const rows = Math.ceil(count / cols)

  const padX = 64
  const contentW = POSTER_W - padX * 2
  const colGap = cols === 2 ? 36 : 26
  const rowGap = 34
  const labelH = 44

  const cardW = cols === 1 ? Math.round(contentW * 0.62) : (contentW - colGap * (cols - 1)) / cols
  const cardH = Math.round((cardW * PAGE_H) / PAGE_W)

  const headerH = 264
  const gridTop = headerH + 20
  const gridH = rows * (cardH + labelH) + Math.max(0, rows - 1) * rowGap
  const footerH = 156
  const posterH = Math.round(gridTop + gridH + footerH)

  // 逐页离屏渲染，避免同时分配过多高分 Canvas
  const renderScale = cols <= 2 ? 2 : 1.5
  const pageCanvases: HTMLCanvasElement[] = []
  for (const page of picked) {
    pageCanvases.push(await renderPage(page, renderScale))
  }

  const canvas = document.createElement('canvas')
  canvas.width = POSTER_W
  canvas.height = posterH
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  drawCreamPaperBg(ctx, POSTER_W, posterH)

  // ---------- 1. 顶部品牌抬头 ----------
  const badgeText = '拾光合集 · PICKDAY'
  ctx.font = `700 20px ${TIP_FONT}`
  const badgeW = Math.max(220, ctx.measureText(badgeText).width + 44)
  const badgeX = (POSTER_W - badgeW) / 2
  const badgeY = 66
  roundRect(ctx, badgeX, badgeY, badgeW, 38, 19)
  ctx.fillStyle = 'rgba(229, 143, 107, 0.16)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(229, 143, 107, 0.4)'
  ctx.lineWidth = 1.6
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#c4633d'
  ctx.fillText(badgeText, POSTER_W / 2, badgeY + 19.5)

  // 主标题
  const titleText = opts?.title?.trim() || '拾光手账合集'
  ctx.fillStyle = INK
  ctx.font = `700 48px ${TIP_FONT}`
  ctx.fillText(fitText(ctx, titleText, contentW - 24), POSTER_W / 2, 154)

  // 副标题（日期范围 + 页数）
  const rangeStr = formatDateRange(picked)
  const subText = opts?.subtitle?.trim() || (rangeStr ? `${rangeStr} · 共 ${count} 页` : `共 ${count} 页手账`)
  ctx.fillStyle = '#8b7360'
  ctx.font = `600 23px ${TIP_FONT}`
  ctx.fillText(fitText(ctx, subText, contentW - 24), POSTER_W / 2, 208)

  drawDashedRule(ctx, padX, POSTER_W - padX, 246)

  // 判断是否跨年（跨年时日期标签附带年份，单年保持清爽的「11月27日 周五」）
  const years = new Set(picked.map((p) => p.date.slice(0, 4)))
  const multiYear = years.size > 1

  // ---------- 2. 智能网格手账纸页 ----------
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols)
    const col = i % cols
    const itemsInRow = row === rows - 1 ? count - row * cols : cols
    const rowWidth = itemsInRow * cardW + Math.max(0, itemsInRow - 1) * colGap
    const rowStartX = (POSTER_W - rowWidth) / 2

    const x = rowStartX + col * (cardW + colGap)
    const y = gridTop + row * (cardH + labelH + rowGap)
    const radius = cols <= 2 ? 14 : 11

    // 纸页投影底座
    ctx.save()
    ctx.shadowColor = 'rgba(84, 54, 28, 0.18)'
    ctx.shadowBlur = 22
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 9
    roundRect(ctx, x, y, cardW, cardH, radius)
    ctx.fillStyle = '#fffaf2'
    ctx.fill()
    ctx.restore()

    // 圆角裁切绘制手账页
    ctx.save()
    roundRect(ctx, x, y, cardW, cardH, radius)
    ctx.clip()
    ctx.drawImage(pageCanvases[i], x, y, cardW, cardH)
    ctx.restore()

    // 柔和纸边轮廓
    ctx.save()
    roundRect(ctx, x, y, cardW, cardH, radius)
    ctx.strokeStyle = 'rgba(182, 155, 128, 0.45)'
    ctx.lineWidth = 1.6
    ctx.stroke()
    ctx.restore()

    // 底部日期标签
    const p = picked[i]
    const dateLabel = multiYear
      ? `${p.date.slice(0, 4)}.${p.date.slice(5, 7)}.${p.date.slice(8, 10)}`
      : `${cnDate(p.date)} ${weekday(p.date)}`

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#745d4c'
    ctx.font = `600 ${cols <= 2 ? 23 : 19}px ${TIP_FONT}`
    ctx.fillText(dateLabel, x + cardW / 2, y + cardH + labelH / 2 + 4)

    // 及时释放离屏子页内存
    pageCanvases[i].width = 0
    pageCanvases[i].height = 0
  }

  // ---------- 3. 底部品牌落款印章 ----------
  const footerLineY = posterH - footerH + 26
  drawDashedRule(ctx, padX, POSTER_W - padX, footerLineY)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK
  ctx.font = `700 28px ${TIP_FONT}`
  ctx.fillText('拾光 · Pickday', POSTER_W / 2, footerLineY + 52)

  ctx.fillStyle = '#9a8674'
  ctx.font = `500 18px ${TIP_FONT}`
  ctx.fillText('把今天遇到的小东西，贴进日常', POSTER_W / 2, footerLineY + 86)

  // 右下角装饰小圆印章
  ctx.save()
  ctx.translate(POSTER_W - padX - 42, footerLineY + 68)
  ctx.rotate((-8 * Math.PI) / 180)
  ctx.beginPath()
  ctx.arc(0, 0, 28, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(229, 143, 107, 0.55)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 22, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(229, 143, 107, 0.32)'
  ctx.lineWidth = 1.2
  ctx.stroke()
  ctx.fillStyle = '#c86841'
  ctx.font = `700 15px ${TIP_FONT}`
  ctx.fillText('拾光', 0, 1)
  ctx.restore()

  return canvas
}

/**
 * 将所选多页手账逐页高清渲染（2.5x，900×1500px JPEG 0.9）并封装为标准 A5 竖版可打印 PDF。
 */
export async function exportPagesPdf(
  pages: Page[],
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  if (pages.length === 0) {
    throw new Error('请至少选择 1 页手账')
  }

  const total = pages.length
  const jpegPages: PdfJpegPage[] = []

  onProgress?.(0, total)
  for (let i = 0; i < total; i++) {
    const canvas = await renderPage(pages[i], 2.5)
    const width = canvas.width
    const height = canvas.height
    const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', 0.9)
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer())

    // 及时释放画布缓冲，避免多页导出时移动端 WebView 内存飙升
    canvas.width = 0
    canvas.height = 0

    jpegPages.push({ jpegBytes, width, height })
    onProgress?.(i + 1, total)

    // 让出主线程一帧，保证进度条丝滑更新
    await new Promise((r) => setTimeout(r, 0))
  }

  return buildJpegPdf(jpegPages)
}
