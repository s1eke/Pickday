// 把一页手账画到 canvas 上（导出分享图、生成缩略图）
import { moodSvgDataUrl, weatherSvgDataUrl } from '../ui/icons'
import { cnDate, weekday } from './dates'
import { waitForCachedFont } from './font-cache'
import { imageElement } from './images'
import { PAPERS, getJournalFont, tipSpec } from './tipstyle'
import { PAGE_H, PAGE_W } from './types'
import type { Page, StrokeItem, TipItem } from './types'

const svgImgCache = new Map<string, Promise<HTMLImageElement | null>>()

function loadSvgImage(dataUrl: string): Promise<HTMLImageElement | null> {
  let p = svgImgCache.get(dataUrl)
  if (!p) {
    p = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => {
        svgImgCache.delete(dataUrl)
        resolve(null)
      }
      img.src = dataUrl
    })
    svgImgCache.set(dataUrl, p)
  }
  return p
}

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

function drawPaper(ctx: CanvasRenderingContext2D, page: Page) {
  const p = PAPERS[page.paper] ?? PAPERS.grid
  ctx.fillStyle = p.bg
  ctx.fillRect(0, 0, PAGE_W, PAGE_H)
  ctx.fillStyle = p.line
  const s = p.step
  if (p.pattern === 'grid') {
    for (let x = 0; x < PAGE_W; x += s) ctx.fillRect(x, 0, 1, PAGE_H)
    for (let y = 0; y < PAGE_H; y += s) ctx.fillRect(0, y, PAGE_W, 1)
  } else if (p.pattern === 'dot') {
    for (let y = s / 2; y < PAGE_H; y += s)
      for (let x = s / 2; x < PAGE_W; x += s) {
        ctx.beginPath()
        ctx.arc(x, y, 1.3, 0, Math.PI * 2)
        ctx.fill()
      }
  } else if (p.pattern === 'line') {
    for (let y = s - 1; y < PAGE_H; y += s) ctx.fillRect(0, y, PAGE_W, 1)
  }
}

async function drawHeader(ctx: CanvasRenderingContext2D, page: Page) {
  const font = getJournalFont()
  const ink = (PAPERS[page.paper] ?? PAPERS.grid).ink
  ctx.textBaseline = 'middle'
  ctx.fillStyle = ink
  ctx.textAlign = 'left'
  ctx.font = `700 22px ${font}`
  const d = cnDate(page.date)
  ctx.fillText(d, 20, 34)
  const dw = ctx.measureText(d).width
  ctx.font = `600 13px ${font}`
  ctx.globalAlpha = 0.7
  ctx.fillText(weekday(page.date), 20 + dw + 8, 37)
  ctx.globalAlpha = 1

  const [weatherImg, moodImg] = await Promise.all([
    page.weather === 'unknown' ? null : loadSvgImage(weatherSvgDataUrl(page.weather)),
    page.mood === 'unknown' ? null : loadSvgImage(moodSvgDataUrl(page.mood)),
  ])
  const iconSize = 20
  const iconGap = 5
  const moodX = PAGE_W - 18 - iconSize
  const weatherX = moodX - iconGap - iconSize
  const iconY = 25
  if (weatherImg) ctx.drawImage(weatherImg, weatherX, iconY, iconSize, iconSize)
  if (moodImg) ctx.drawImage(moodImg, moodX, iconY, iconSize, iconSize)

  ctx.save()
  ctx.strokeStyle = ink
  ctx.globalAlpha = 0.28
  ctx.lineWidth = 1.2
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(18, 56.5)
  ctx.lineTo(PAGE_W - 18, 56.5)
  ctx.stroke()
  ctx.restore()
}

function drawTip(ctx: CanvasRenderingContext2D, tip: TipItem, pxScale: number) {
  const spec = tipSpec(tip.style, tip.color)
  const lines = tip.text.split('\n')
  ctx.font = `${spec.fontWeight} ${spec.fontSize}px ${getJournalFont()}`
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width))
  const lh = spec.fontSize * spec.lineHeight
  const w = textW + (spec.padX + spec.borderWidth) * 2
  const h = lines.length * lh + (spec.padY + spec.borderWidth) * 2

  ctx.save()
  ctx.translate(tip.x, tip.y)
  ctx.rotate((tip.rot * Math.PI) / 180)
  ctx.scale(tip.scale, tip.scale)
  if (tip.style === 'stamp') ctx.globalAlpha = 0.88

  if (spec.bg) {
    ctx.save()
    if (spec.shadow) {
      ctx.shadowColor = 'rgba(80,50,20,.22)'
      ctx.shadowBlur = 3 * pxScale
      ctx.shadowOffsetY = 1 * pxScale
    }
    roundRect(ctx, -w / 2, -h / 2, w, h, spec.radius)
    ctx.fillStyle = spec.bg
    ctx.fill()
    ctx.restore()
  }
  if (spec.border) {
    const bw = spec.borderWidth
    roundRect(ctx, -w / 2 + bw / 2, -h / 2 + bw / 2, w - bw, h - bw, Math.max(0, spec.radius - bw / 2))
    ctx.strokeStyle = spec.border
    ctx.lineWidth = bw
    ctx.stroke()
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.forEach((line, i) => {
    const y = -h / 2 + spec.padY + spec.borderWidth + lh * (i + 0.5)
    if (spec.halo) {
      ctx.lineJoin = 'round'
      ctx.strokeStyle = '#fffdf8'
      ctx.lineWidth = 3.5
      ctx.strokeText(line, 0, y)
    }
    ctx.fillStyle = spec.color
    ctx.fillText(line, 0, y)
  })
  ctx.restore()
}

/** 将自由画笔点列转为平滑二次中点贝塞尔 SVG 路径（与 Canvas 导出同源） */
export function strokePathD(points: [number, number][]): string {
  const n = points.length
  if (n === 0) return ''
  const [x0, y0] = points[0]
  if (n === 1) return `M ${x0} ${y0} L ${x0 + 0.01} ${y0}`
  if (n === 2) return `M ${x0} ${y0} L ${points[1][0]} ${points[1][1]}`
  let d = `M ${x0} ${y0}`
  for (let i = 1; i < n - 1; i++) {
    const [cx, cy] = points[i]
    const [nx, ny] = points[i + 1]
    const mx = (cx + nx) / 2
    const my = (cy + ny) / 2
    d += ` Q ${cx} ${cy} ${mx} ${my}`
  }
  const [lx, ly] = points[n - 1]
  return `${d} L ${lx} ${ly}`
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: StrokeItem) {
  const pts = stroke.points
  if (!pts.length) return
  ctx.save()
  if (stroke.x || stroke.y) ctx.translate(stroke.x, stroke.y)
  if (stroke.rot) ctx.rotate((stroke.rot * Math.PI) / 180)
  if (stroke.scale !== 1) ctx.scale(stroke.scale, stroke.scale)

  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = stroke.width
  ctx.strokeStyle = stroke.color
  ctx.globalAlpha = stroke.pen === 'highlighter' ? 0.36 : 0.92

  ctx.beginPath()
  ctx.moveTo(pts[0][0], pts[0][1])
  if (pts.length === 1) {
    ctx.lineTo(pts[0][0] + 0.01, pts[0][1])
  } else if (pts.length === 2) {
    ctx.lineTo(pts[1][0], pts[1][1])
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2
      const my = (pts[i][1] + pts[i + 1][1]) / 2
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my)
    }
    const last = pts[pts.length - 1]
    ctx.lineTo(last[0], last[1])
  }
  ctx.stroke()
  ctx.restore()
}

export async function renderPage(page: Page, pxScale = 3): Promise<HTMLCanvasElement> {
  await waitForCachedFont(800)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(PAGE_W * pxScale)
  canvas.height = Math.round(PAGE_H * pxScale)
  const ctx = canvas.getContext('2d')!
  ctx.scale(pxScale, pxScale)
  ctx.imageSmoothingQuality = 'high'
  drawPaper(ctx, page)
  await drawHeader(ctx, page)

  // 先绘制置底涂鸦（layer === 'back'），再按原顺序绘制贴纸、文字和其余涂鸦
  for (const it of page.items) {
    if (it.kind === 'stroke' && it.layer === 'back') {
      drawStroke(ctx, it)
    }
  }

  for (const it of page.items) {
    if (it.kind === 'stroke') {
      if (it.layer === 'back') continue
      drawStroke(ctx, it)
      continue
    }
    if (it.kind === 'tip') {
      drawTip(ctx, it, pxScale)
      continue
    }
    const img = await imageElement(it.imgId)
    if (!img) continue
    ctx.save()
    ctx.translate(it.x, it.y)
    ctx.rotate((it.rot * Math.PI) / 180)
    ctx.scale(it.flipX ? -it.scale : it.scale, it.scale)
    ctx.shadowColor = 'rgba(80,50,20,.3)'
    ctx.shadowBlur = 3 * pxScale * it.scale
    ctx.shadowOffsetY = 1.5 * pxScale * it.scale
    ctx.drawImage(img, -it.w / 2, -it.h / 2, it.w, it.h)
    ctx.restore()
  }
  return canvas
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('图片导出失败'))), type, quality),
  )
}
