// 时光合集高分辨率 Canvas 渲染器与缩略图生成器（与 CollectionLayoutSpec 共享坐标系统）
import { moodSvgDataUrl, weatherSvgDataUrl } from '../ui/icons'
import { waitForCachedFont } from './font-cache'
import { imageElement } from './images'
import { canvasToBlob } from './render'
import { PAPERS, getJournalFont } from './tipstyle'
import type {
  CollectionAccent,
  CollectionLayoutSpec,
  CollectionPlacement,
  PaperKind,
} from './types'

const svgCache = new Map<string, Promise<HTMLImageElement | null>>()

function loadSvgImg(dataUrl: string): Promise<HTMLImageElement | null> {
  let cached = svgCache.get(dataUrl)
  if (!cached) {
    cached = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => {
        svgCache.delete(dataUrl)
        resolve(null)
      }
      img.src = dataUrl
    })
    svgCache.set(dataUrl, cached)
  }
  return cached
}

interface PaperPalette {
  bg: string
  line: string
  pattern: 'grid' | 'dot' | 'line' | 'none'
  step: number
  ink: string
  subInk: string
  accent: string
  pillBg: string
  pillBorder: string
  cardBg: string
  cardBorder: string
  outerBorder: string
  glowTop: string
  ruleColor: string
}

function getPaperPalette(paper: PaperKind): PaperPalette {
  const base = PAPERS[paper] ?? PAPERS.grid
  if (paper === 'kraft') {
    return {
      ...base,
      subInk: '#6f553c',
      accent: '#b55c38',
      pillBg: 'rgba(255, 246, 232, 0.56)',
      pillBorder: 'rgba(138, 98, 62, 0.34)',
      cardBg: 'rgba(252, 243, 229, 0.88)',
      cardBorder: 'rgba(154, 118, 82, 0.36)',
      outerBorder: 'rgba(138, 102, 68, 0.42)',
      glowTop: 'rgba(255, 242, 218, 0.35)',
      ruleColor: 'rgba(108, 76, 48, 0.32)',
    }
  }
  if (paper === 'pink') {
    return {
      ...base,
      subInk: '#8d656d',
      accent: '#cb6879',
      pillBg: 'rgba(218, 118, 136, 0.14)',
      pillBorder: 'rgba(218, 118, 136, 0.34)',
      cardBg: 'rgba(255, 252, 253, 0.92)',
      cardBorder: 'rgba(228, 184, 193, 0.65)',
      outerBorder: 'rgba(224, 178, 188, 0.72)',
      glowTop: 'rgba(255, 224, 232, 0.5)',
      ruleColor: 'rgba(150, 96, 108, 0.28)',
    }
  }
  return {
    ...base,
    subInk: '#8a725f',
    accent: '#cc6c46',
    pillBg: 'rgba(229, 143, 107, 0.14)',
    pillBorder: 'rgba(229, 143, 107, 0.36)',
    cardBg: 'rgba(255, 253, 248, 0.92)',
    cardBorder: 'rgba(220, 202, 180, 0.72)',
    outerBorder: 'rgba(216, 196, 172, 0.74)',
    glowTop: 'rgba(255, 232, 208, 0.42)',
    ruleColor: 'rgba(138, 108, 86, 0.28)',
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return ''
  if (ctx.measureText(text).width <= maxWidth) return text
  const chars = Array.from(text)
  while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > maxWidth) {
    chars.pop()
  }
  return chars.join('') + '…'
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const chars = Array.from(text.trim())
  if (chars.length === 0) return []
  const lines: string[] = []
  let cur = ''

  for (let i = 0; i < chars.length; i++) {
    const next = cur + chars[i]
    if (ctx.measureText(next).width <= maxWidth || cur.length === 0) {
      cur = next
    } else {
      lines.push(cur)
      if (lines.length >= maxLines) {
        const lastIdx = lines.length - 1
        lines[lastIdx] = fitText(ctx, lines[lastIdx] + chars.slice(i).join(''), maxWidth)
        return lines
      }
      cur = chars[i]
    }
  }
  if (cur) lines.push(cur)
  if (lines.length > maxLines) {
    const trimmed = lines.slice(0, maxLines)
    trimmed[maxLines - 1] = fitText(ctx, trimmed[maxLines - 1], maxWidth)
    return trimmed
  }
  return lines
}

function drawDashedRule(ctx: CanvasRenderingContext2D, x1: number, x2: number, y: number, color: string) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 2.2
  ctx.setLineDash([9, 9])
  ctx.beginPath()
  ctx.moveTo(x1, y)
  ctx.lineTo(x2, y)
  ctx.stroke()
  ctx.restore()
}

function drawPaperBackdrop(ctx: CanvasRenderingContext2D, pal: PaperPalette, width: number, height: number) {
  ctx.fillStyle = pal.bg
  ctx.fillRect(0, 0, width, height)

  const glow = ctx.createLinearGradient(0, 0, 0, 340)
  glow.addColorStop(0, pal.glowTop)
  glow.addColorStop(1, 'rgba(255, 250, 242, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, 340)

  const step = Math.round(pal.step * 1.8)
  ctx.fillStyle = pal.line
  if (pal.pattern === 'grid') {
    for (let x = 0; x < width; x += step) ctx.fillRect(x, 0, 1.5, height)
    for (let y = 0; y < height; y += step) ctx.fillRect(0, y, width, 1.5)
  } else if (pal.pattern === 'dot') {
    for (let y = step / 2; y < height; y += step) {
      for (let x = step / 2; x < width; x += step) {
        ctx.beginPath()
        ctx.arc(x, y, 2.2, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  } else if (pal.pattern === 'line') {
    for (let y = step; y < height; y += step) ctx.fillRect(0, y, width, 1.6)
  }

  // 柔和纸页外边框
  ctx.save()
  roundRect(ctx, 28, 28, width - 56, height - 56, 32)
  ctx.strokeStyle = pal.outerBorder
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.restore()
}

function drawAccent(ctx: CanvasRenderingContext2D, accent: CollectionAccent) {
  ctx.save()
  ctx.translate(accent.x, accent.y)
  ctx.rotate((accent.rot * Math.PI) / 180)
  ctx.fillStyle = accent.color

  if (accent.kind === 'tape') {
    roundRect(ctx, -accent.w / 2, -accent.h / 2, accent.w, accent.h, 4)
    ctx.fill()
    // 细微和纸半透明高光纹理线
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)'
    ctx.lineWidth = 1.2
    ctx.setLineDash([5, 5])
    ctx.beginPath()
    ctx.moveTo(-accent.w / 2 + 6, 0)
    ctx.lineTo(accent.w / 2 - 6, 0)
    ctx.stroke()
  } else if (accent.kind === 'dot') {
    ctx.beginPath()
    ctx.arc(0, 0, Math.min(accent.w, accent.h) / 2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    // 四角星芒
    const rx = accent.w / 2
    const ry = accent.h / 2
    const ir = 0.26
    ctx.beginPath()
    ctx.moveTo(0, -ry)
    ctx.quadraticCurveTo(rx * ir, -ry * ir, rx, 0)
    ctx.quadraticCurveTo(rx * ir, ry * ir, 0, ry)
    ctx.quadraticCurveTo(-rx * ir, ry * ir, -rx, 0)
    ctx.quadraticCurveTo(-rx * ir, -ry * ir, 0, -ry)
    ctx.closePath()
    ctx.fill()
  }

  ctx.restore()
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  spec: CollectionLayoutSpec,
  pal: PaperPalette,
  font: string,
  moodImg: HTMLImageElement | null,
  weatherImg: HTMLImageElement | null,
) {
  const cx = spec.width / 2

  // 1. 眉标胶囊
  ctx.save()
  ctx.font = `700 18px ${font}`
  const badgeW = Math.min(spec.width - 160, Math.max(240, ctx.measureText(spec.badge).width + 48))
  const badgeH = 38
  const badgeX = cx - badgeW / 2
  const badgeY = spec.headerY - 10
  roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 19)
  ctx.fillStyle = pal.pillBg
  ctx.fill()
  ctx.strokeStyle = pal.pillBorder
  ctx.lineWidth = 1.8
  ctx.stroke()

  ctx.fillStyle = pal.accent
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(spec.badge, cx, badgeY + badgeH / 2 + 1)
  ctx.restore()

  // 2. 主标题
  ctx.save()
  ctx.fillStyle = pal.ink
  ctx.font = `700 46px ${font}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(fitText(ctx, spec.title, spec.width - 150), cx, spec.headerY + 74)

  // 3. 副标题（日期跨度 + 统计）
  ctx.fillStyle = pal.subInk
  ctx.font = `600 22px ${font}`
  ctx.fillText(fitText(ctx, spec.subtitle, spec.width - 160), cx, spec.headerY + 122)

  // 4. 摘要条 + 主心情/天气小图标
  const summaryText = fitText(ctx, spec.summary.summaryLine, spec.width - 236)
  ctx.font = `500 19px ${font}`
  const textW = ctx.measureText(summaryText).width
  const iconSize = 24
  const iconGap = 8
  const icons: HTMLImageElement[] = []
  if (weatherImg) icons.push(weatherImg)
  if (moodImg) icons.push(moodImg)
  const iconsW = icons.length > 0 ? icons.length * iconSize + icons.length * iconGap : 0
  const pillW = Math.min(spec.width - 128, textW + iconsW + 38)
  const pillH = 38
  const pillX = cx - pillW / 2
  const pillY = spec.headerY + 150

  roundRect(ctx, pillX, pillY, pillW, pillH, 19)
  ctx.fillStyle = pal.cardBg
  ctx.fill()
  ctx.strokeStyle = pal.cardBorder
  ctx.lineWidth = 1.4
  ctx.stroke()

  let cursorX = pillX + (pillW - (iconsW + textW)) / 2
  const midY = pillY + pillH / 2
  for (const ic of icons) {
    ctx.drawImage(ic, cursorX, midY - iconSize / 2, iconSize, iconSize)
    cursorX += iconSize + iconGap
  }
  ctx.fillStyle = pal.subInk
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(summaryText, cursorX, midY + 1)
  ctx.restore()

  drawDashedRule(ctx, 64, spec.width - 64, spec.contentTop - 24, pal.ruleColor)
}

function drawRibbonBackdrop(
  ctx: CanvasRenderingContext2D,
  spec: CollectionLayoutSpec,
  pal: PaperPalette,
  font: string,
) {
  const pts = spec.ribbonPath
  if (pts && pts.length >= 2) {
    ctx.save()
    ctx.strokeStyle = 'rgba(205, 134, 98, 0.48)'
    ctx.lineWidth = 4
    ctx.lineCap = 'round'
    ctx.setLineDash([12, 12])
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    if (pts.length === 2) {
      ctx.lineTo(pts[1].x, pts[1].y)
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2
        const my = (pts[i].y + pts[i + 1].y) / 2
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my)
      }
      const last = pts[pts.length - 1]
      ctx.lineTo(last.x, last.y)
    }
    ctx.stroke()
    ctx.restore()

    // 轨迹节点圆点（跳过首尾延长点）
    for (let i = 1; i < pts.length - 1; i++) {
      const pt = pts[i]
      ctx.save()
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2)
      ctx.fillStyle = pal.cardBg
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = pal.accent
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2)
      ctx.fillStyle = pal.accent
      ctx.fill()
      ctx.restore()
    }
  }

  // 每个节点另一侧的温暖叙事便签卡
  for (const p of spec.placements) {
    const f = p.frame
    if (!f) continue

    ctx.save()
    ctx.shadowColor = 'rgba(84, 54, 28, 0.08)'
    ctx.shadowBlur = 18
    ctx.shadowOffsetY = 6
    roundRect(ctx, f.x, f.y, f.w, f.h, f.r)
    ctx.fillStyle = pal.cardBg
    ctx.fill()
    ctx.restore()

    ctx.save()
    roundRect(ctx, f.x, f.y, f.w, f.h, f.r)
    ctx.strokeStyle = pal.cardBorder
    ctx.lineWidth = 1.8
    ctx.stroke()

    const padX = 24
    const innerW = f.w - padX * 2
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'

    const hasQuote = Boolean(p.quote)
    const tagY = hasQuote ? f.y + 30 : p.caption ? f.y + Math.round(f.h * 0.345) : f.y + f.h / 2
    const captionY = hasQuote ? f.y + 66 : p.tag ? f.y + Math.round(f.h * 0.655) : f.y + f.h / 2

    if (p.tag) {
      ctx.fillStyle = pal.accent
      ctx.font = `700 18px ${font}`
      ctx.fillText(fitText(ctx, p.tag, innerW), f.x + padX, tagY)
    }
    if (p.caption) {
      ctx.fillStyle = pal.ink
      ctx.font = `700 24px ${font}`
      ctx.fillText(fitText(ctx, p.caption, innerW), f.x + padX, captionY)
    }
    if (p.quote) {
      ctx.fillStyle = pal.subInk
      ctx.font = `500 19px ${font}`
      const lines = wrapLines(ctx, `“${p.quote}”`, innerW, 2)
      lines.forEach((line, idx) => {
        ctx.fillText(line, f.x + padX, f.y + 106 + idx * 28)
      })
    }
    ctx.restore()
  }
}

function drawSpecimenFrames(
  ctx: CanvasRenderingContext2D,
  spec: CollectionLayoutSpec,
  pal: PaperPalette,
  font: string,
) {
  for (const p of spec.placements) {
    const f = p.frame
    if (!f) continue
    const compact = f.w < 340

    ctx.save()
    ctx.shadowColor = 'rgba(84, 54, 28, 0.09)'
    ctx.shadowBlur = 18
    ctx.shadowOffsetY = 6
    roundRect(ctx, f.x, f.y, f.w, f.h, f.r)
    ctx.fillStyle = pal.cardBg
    ctx.fill()
    ctx.restore()

    ctx.save()
    roundRect(ctx, f.x, f.y, f.w, f.h, f.r)
    ctx.strokeStyle = pal.cardBorder
    ctx.lineWidth = 1.8
    ctx.stroke()

    // 顶部编号 + 短日期
    const padX = compact ? 16 : 22
    const topY = f.y + (compact ? 24 : 28)
    ctx.textBaseline = 'middle'
    if (p.tag) {
      ctx.fillStyle = pal.accent
      ctx.font = `700 ${compact ? 15 : 17}px ${font}`
      ctx.textAlign = 'left'
      ctx.fillText(p.tag, f.x + padX, topY)
    }
    const shortDate = `${p.date.slice(5, 7)}.${p.date.slice(8, 10)}`
    ctx.fillStyle = pal.subInk
    ctx.font = `600 ${compact ? 15 : 17}px ${font}`
    ctx.textAlign = 'right'
    ctx.fillText(shortDate, f.x + f.w - padX, topY)

    // 底部标本名牌分隔线与铭文
    const footerStrip = compact ? 84 : 98
    const dividerY = f.y + f.h - footerStrip
    drawDashedRule(ctx, f.x + padX, f.x + f.w - padX, dividerY, pal.ruleColor)

    const labelY = p.quote ? dividerY + (compact ? 28 : 32) : dividerY + footerStrip * 0.5
    ctx.textAlign = 'center'
    ctx.fillStyle = pal.ink
    ctx.font = `700 ${compact ? 21 : 24}px ${font}`
    ctx.fillText(fitText(ctx, p.caption || shortDate, f.w - padX * 2), f.x + f.w / 2, labelY)

    if (p.quote) {
      ctx.fillStyle = pal.subInk
      ctx.font = `500 ${compact ? 15 : 17}px ${font}`
      ctx.fillText(fitText(ctx, p.quote, f.w - padX * 2), f.x + f.w / 2, dividerY + (compact ? 58 : 66))
    }
    ctx.restore()
  }
}

function drawPosterStage(
  ctx: CanvasRenderingContext2D,
  spec: CollectionLayoutSpec,
  pal: PaperPalette,
  font: string,
) {
  const heroWithFrame = spec.placements.find((p) => p.featured && p.frame)
  const f = heroWithFrame?.frame
  if (!f || !heroWithFrame) return

  ctx.save()
  ctx.shadowColor = 'rgba(84, 54, 28, 0.1)'
  ctx.shadowBlur = 24
  ctx.shadowOffsetY = 8
  roundRect(ctx, f.x, f.y, f.w, f.h, f.r)
  ctx.fillStyle = pal.cardBg
  ctx.fill()
  ctx.restore()

  ctx.save()
  roundRect(ctx, f.x, f.y, f.w, f.h, f.r)
  ctx.strokeStyle = pal.cardBorder
  ctx.lineWidth = 2.2
  ctx.stroke()

  // 内框细边装饰
  roundRect(ctx, f.x + 12, f.y + 12, f.w - 24, f.h - 24, Math.max(8, f.r - 10))
  ctx.strokeStyle = pal.pillBorder
  ctx.lineWidth = 1.2
  ctx.stroke()

  // 舞台底部杂志说明栏
  const barY = f.y + f.h - 74
  drawDashedRule(ctx, f.x + 32, f.x + f.w - 32, barY, pal.ruleColor)

  ctx.textBaseline = 'middle'
  const textY = f.y + f.h - 37
  if (heroWithFrame.tag) {
    ctx.fillStyle = pal.accent
    ctx.font = `700 18px ${font}`
    ctx.textAlign = 'left'
    ctx.fillText(heroWithFrame.tag, f.x + 36, textY)
  }

  const centerText = heroWithFrame.quote
    ? `${heroWithFrame.caption ? heroWithFrame.caption + ' · ' : ''}“${heroWithFrame.quote}”`
    : heroWithFrame.caption || ''
  if (centerText) {
    ctx.fillStyle = pal.ink
    ctx.font = `600 20px ${font}`
    ctx.textAlign = 'right'
    ctx.fillText(fitText(ctx, centerText, f.w - 270), f.x + f.w - 36, textY)
  }
  ctx.restore()
}

function drawStickerTagPill(
  ctx: CanvasRenderingContext2D,
  p: CollectionPlacement,
  pal: PaperPalette,
  font: string,
) {
  if (!p.tag) return
  const rad = (Math.abs(p.rot) * Math.PI) / 180
  const rotHalfH = (p.w * Math.sin(rad) + p.h * Math.cos(rad)) / 2
  const pillY = p.y + rotHalfH + 14

  ctx.save()
  ctx.font = `600 16px ${font}`
  const textW = ctx.measureText(p.tag).width
  const pw = textW + 22
  const ph = 26
  const px = p.x - pw / 2
  const py = pillY - ph / 2

  ctx.shadowColor = 'rgba(84, 54, 28, 0.12)'
  ctx.shadowBlur = 8
  ctx.shadowOffsetY = 2
  roundRect(ctx, px, py, pw, ph, 13)
  ctx.fillStyle = pal.cardBg
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = pal.cardBorder
  ctx.lineWidth = 1.2
  ctx.stroke()

  ctx.fillStyle = pal.subInk
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(p.tag, p.x, pillY + 0.5)
  ctx.restore()
}

function drawPlacementSticker(
  ctx: CanvasRenderingContext2D,
  p: CollectionPlacement,
  img: HTMLImageElement | null,
  pal: PaperPalette,
) {
  ctx.save()
  ctx.translate(p.x, p.y)
  ctx.rotate((p.rot * Math.PI) / 180)
  if (p.flipX) ctx.scale(-1, 1)

  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    ctx.shadowColor = 'rgba(78, 50, 26, 0.25)'
    ctx.shadowBlur = p.featured ? 22 : 14
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = p.featured ? 9 : 6
    ctx.drawImage(img, -p.w / 2, -p.h / 2, p.w, p.h)
  } else {
    roundRect(ctx, -p.w / 2, -p.h / 2, p.w, p.h, 16)
    ctx.fillStyle = pal.pillBg
    ctx.fill()
    ctx.strokeStyle = pal.pillBorder
    ctx.lineWidth = 2
    ctx.setLineDash([6, 6])
    ctx.stroke()
  }

  ctx.restore()
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  spec: CollectionLayoutSpec,
  pal: PaperPalette,
  font: string,
) {
  drawDashedRule(ctx, 64, spec.width - 64, spec.footerY, pal.ruleColor)

  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = pal.ink
  ctx.font = `700 28px ${font}`
  ctx.fillText('拾光 · Pickday', spec.width / 2, spec.footerY + 48)

  ctx.fillStyle = pal.subInk
  ctx.font = `500 18px ${font}`
  ctx.fillText('把这段日子里的小东西，收进一张图', spec.width / 2, spec.footerY + 84)

  // 右下角暖色小圆印章
  ctx.translate(spec.width - 104, spec.footerY + 64)
  ctx.rotate((-8 * Math.PI) / 180)
  ctx.beginPath()
  ctx.arc(0, 0, 28, 0, Math.PI * 2)
  ctx.strokeStyle = pal.pillBorder
  ctx.lineWidth = 2.2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 21, 0, Math.PI * 2)
  ctx.strokeStyle = pal.pillBorder
  ctx.lineWidth = 1.2
  ctx.stroke()
  ctx.fillStyle = pal.accent
  ctx.font = `700 15px ${font}`
  ctx.fillText('拾光', 0, 1)
  ctx.restore()
}

/** 将 CollectionLayoutSpec 渲染为高清 HTMLCanvasElement（默认 1080px 宽） */
export async function renderCollectionCanvas(
  spec: CollectionLayoutSpec,
  paper: PaperKind,
  opts?: { scale?: number },
): Promise<HTMLCanvasElement> {
  const scale = Math.max(0.2, Math.min(2, opts?.scale ?? 1))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(spec.width * scale))
  canvas.height = Math.max(1, Math.round(spec.height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  const pal = getPaperPalette(paper)
  drawPaperBackdrop(ctx, pal, spec.width, spec.height)

  // 并行加载字体、主心情/天气图标与全部贴纸位图
  const uniqueImgIds = Array.from(new Set(spec.placements.map((p) => p.imgId)))
  const [loadedImgs, moodImg, weatherImg] = await Promise.all([
    Promise.all(uniqueImgIds.map((id) => imageElement(id))),
    spec.summary.dominantMood ? loadSvgImg(moodSvgDataUrl(spec.summary.dominantMood)) : Promise.resolve(null),
    spec.summary.dominantWeather
      ? loadSvgImg(weatherSvgDataUrl(spec.summary.dominantWeather))
      : Promise.resolve(null),
    waitForCachedFont(800),
  ])

  const imgById = new Map<string, HTMLImageElement | null>()
  uniqueImgIds.forEach((id, idx) => imgById.set(id, loadedImgs[idx] ?? null))

  const font = getJournalFont()

  // 1. 顶部抬头区
  drawHeader(ctx, spec, pal, font, moodImg, weatherImg)

  // 2. 纸面底层装饰元素（非胶带卡片贴点或全部底饰）
  for (const accent of spec.accents) {
    if (spec.layout === 'specimen' && accent.kind === 'tape' && accent.y > spec.contentTop - 10) {
      continue // 标本卡片顶部的胶带留到卡片绘制后再叠放
    }
    drawAccent(ctx, accent)
  }

  // 3. 排版专属背景结构（轨迹虚线与便签 / 标本展卡 / 画报主角舞台）
  if (spec.layout === 'ribbon') {
    drawRibbonBackdrop(ctx, spec, pal, font)
  } else if (spec.layout === 'specimen') {
    drawSpecimenFrames(ctx, spec, pal, font)
  } else if (spec.layout === 'poster') {
    drawPosterStage(ctx, spec, pal, font)
  }

  // 4. 按 zIndex 升序绘制所有贴纸
  if (spec.placements.length === 0) {
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = pal.subInk
    ctx.font = `600 26px ${font}`
    ctx.fillText('这一段时光暂时留白，等下一次快门填满', spec.width / 2, (spec.contentTop + spec.contentBottom) / 2)
    ctx.restore()
  } else {
    const sorted = [...spec.placements].sort((a, b) => a.zIndex - b.zIndex)
    for (const p of sorted) {
      drawPlacementSticker(ctx, p, imgById.get(p.imgId) ?? null, pal)
    }

    // 贴纸拼贴与画报下方陈列贴纸附带迷你日期徽章
    if (spec.layout === 'collage') {
      for (const p of sorted) {
        drawStickerTagPill(ctx, p, pal, font)
      }
    } else if (spec.layout === 'poster') {
      for (const p of sorted) {
        if (!p.featured) drawStickerTagPill(ctx, p, pal, font)
      }
    }
  }

  // 标本图鉴卡片顶部的和纸胶带叠在卡片上沿
  if (spec.layout === 'specimen') {
    for (const accent of spec.accents) {
      if (accent.kind === 'tape' && accent.y > spec.contentTop - 10) {
        drawAccent(ctx, accent)
      }
    }
  }

  // 5. 页脚落款
  drawFooter(ctx, spec, pal, font)

  return canvas
}

/** 生成用于「我的合集」展架卡片的轻量预览缩略图（scale 0.35, JPEG 0.84）并释放离屏画布 */
export async function renderCollectionThumb(
  spec: CollectionLayoutSpec,
  paper: PaperKind,
): Promise<Blob> {
  const canvas = await renderCollectionCanvas(spec, paper, { scale: 0.35 })
  try {
    return await canvasToBlob(canvas, 'image/jpeg', 0.84)
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
