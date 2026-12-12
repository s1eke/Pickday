// 3:4「拾光单卡」高清 PNG 卡片绘制（1080×1440），视觉与 Viewer 便签主题保持一致
import { moodSvgDataUrl, weatherSvgDataUrl } from '../ui/icons'
import { cnDate, pad2, weekday } from './dates'
import { waitForCachedFont } from './font-cache'
import { imageElement } from './images'
import { getJournalFont } from './tipstyle'
import type { MoodKey, WeatherKey } from './types'

export type ViewerPaper = 'grid' | 'line' | 'pink' | 'kraft' | 'mint'

export interface StickerCardOptions {
  imgId: string
  itemName: string
  comment: string
  paper: ViewerPaper
  pageDate?: string
  weather?: WeatherKey
  mood?: MoodKey
  capturedAt?: Date | null
}

const CARD_W = 1080
const CARD_H = 1440

interface PaperTheme {
  bg: string
  back: string
  border: string
  ink: string
  sub: string
  accent: string
  accentSoft: string
  stamp: string
  rule: string
  washiBg: string
  washiPattern: 'stripe-neg' | 'dots' | 'gingham' | 'stripe-kraft' | 'stripe-pos'
  bodyPattern: 'grid' | 'line' | 'pink-grid' | 'kraft-dot' | 'mint-dot-line'
}

const PAPER_THEMES: Record<ViewerPaper, PaperTheme> = {
  grid: {
    bg: '#fffaf2',
    back: '#f5e9d7',
    border: '#e5d5be',
    ink: '#4a382c',
    sub: '#947e6b',
    accent: '#d97b54',
    accentSoft: 'rgba(217, 123, 84, 0.13)',
    stamp: '#c96a44',
    rule: 'rgba(214, 194, 168, 0.46)',
    washiBg: 'rgba(235, 155, 120, 0.80)',
    washiPattern: 'stripe-neg',
    bodyPattern: 'grid',
  },
  line: {
    bg: '#fffdf8',
    back: '#f6ede0',
    border: '#e4d6c0',
    ink: '#463528',
    sub: '#917c68',
    accent: '#c98635',
    accentSoft: 'rgba(201, 134, 53, 0.14)',
    stamp: '#b87324',
    rule: 'rgba(212, 193, 166, 0.56)',
    washiBg: 'rgba(242, 193, 108, 0.82)',
    washiPattern: 'dots',
    bodyPattern: 'line',
  },
  pink: {
    bg: '#fef4f5',
    back: '#f7e3e6',
    border: '#edd0d5',
    ink: '#55353b',
    sub: '#9c757d',
    accent: '#d26f80',
    accentSoft: 'rgba(210, 111, 128, 0.14)',
    stamp: '#c15c6e',
    rule: 'rgba(233, 190, 198, 0.50)',
    washiBg: 'rgba(241, 165, 178, 0.82)',
    washiPattern: 'gingham',
    bodyPattern: 'pink-grid',
  },
  kraft: {
    bg: '#f0dfc6',
    back: '#e2cba8',
    border: '#d4ba93',
    ink: '#3e2b1c',
    sub: '#7b6047',
    accent: '#b5603c',
    accentSoft: 'rgba(181, 96, 60, 0.15)',
    stamp: '#a54e2c',
    rule: 'rgba(175, 143, 104, 0.42)',
    washiBg: 'rgba(139, 178, 154, 0.84)',
    washiPattern: 'stripe-kraft',
    bodyPattern: 'kraft-dot',
  },
  mint: {
    bg: '#f3faf7',
    back: '#dfefe9',
    border: '#cae2da',
    ink: '#2f453e',
    sub: '#6b8a80',
    accent: '#479483',
    accentSoft: 'rgba(71, 148, 131, 0.14)',
    stamp: '#3a8272',
    rule: 'rgba(169, 209, 197, 0.50)',
    washiBg: 'rgba(128, 198, 182, 0.82)',
    washiPattern: 'stripe-pos',
    bodyPattern: 'mint-dot-line',
  },
}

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
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

function drawSparkle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, alpha = 0.5) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1.2, r * 0.14)
  ctx.lineJoin = 'round'
  const inner = r * 0.28
  ctx.beginPath()
  ctx.moveTo(0, -r)
  ctx.lineTo(inner, -inner)
  ctx.lineTo(r, 0)
  ctx.lineTo(inner, inner)
  ctx.lineTo(0, r)
  ctx.lineTo(-inner, inner)
  ctx.lineTo(-r, 0)
  ctx.lineTo(-inner, -inner)
  ctx.closePath()
  ctx.globalAlpha = alpha * 0.72
  ctx.fill()
  ctx.globalAlpha = alpha
  ctx.stroke()
  ctx.restore()
}

function drawBackdrop(ctx: CanvasRenderingContext2D) {
  // 暖调渐变底色（#f6ece0 -> #efe1cf）
  const bg = ctx.createLinearGradient(0, 0, 0, CARD_H)
  bg.addColorStop(0, '#f6ece0')
  bg.addColorStop(1, '#efe1cf')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, CARD_W, CARD_H)

  // 柔和氛围光晕，呼应 Viewer 页面质感
  const topGlow = ctx.createRadialGradient(CARD_W * 0.5, CARD_H * 0.2, 40, CARD_W * 0.5, CARD_H * 0.2, 540)
  topGlow.addColorStop(0, 'rgba(255, 252, 245, 0.84)')
  topGlow.addColorStop(0.5, 'rgba(255, 248, 236, 0.28)')
  topGlow.addColorStop(1, 'rgba(246, 236, 224, 0)')
  ctx.fillStyle = topGlow
  ctx.fillRect(0, 0, CARD_W, CARD_H)

  const warmCorner = ctx.createRadialGradient(CARD_W * 0.14, CARD_H * 0.86, 20, CARD_W * 0.14, CARD_H * 0.86, 460)
  warmCorner.addColorStop(0, 'rgba(229, 143, 107, 0.14)')
  warmCorner.addColorStop(1, 'rgba(229, 143, 107, 0)')
  ctx.fillStyle = warmCorner
  ctx.fillRect(0, 0, CARD_W, CARD_H)

  const mintCorner = ctx.createRadialGradient(CARD_W * 0.88, CARD_H * 0.78, 20, CARD_W * 0.88, CARD_H * 0.78, 440)
  mintCorner.addColorStop(0, 'rgba(168, 220, 207, 0.16)')
  mintCorner.addColorStop(1, 'rgba(168, 220, 207, 0)')
  ctx.fillStyle = mintCorner
  ctx.fillRect(0, 0, CARD_W, CARD_H)

  // 细微手工纸底纹点阵
  ctx.fillStyle = 'rgba(138, 112, 88, 0.085)'
  const step = 42
  for (let y = step / 2; y < CARD_H; y += step) {
    for (let x = step / 2; x < CARD_W; x += step) {
      ctx.beginPath()
      ctx.arc(x, y, 1.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // 外圈雅致装饰细框与四角星芒
  ctx.save()
  roundRect(ctx, 28, 28, CARD_W - 56, CARD_H - 56, 40)
  ctx.strokeStyle = 'rgba(186, 158, 128, 0.30)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()

  drawSparkle(ctx, 64, 64, 12, '#d97b54', 0.48)
  drawSparkle(ctx, CARD_W - 64, 64, 12, '#d97b54', 0.48)
  drawSparkle(ctx, 64, CARD_H - 64, 10, '#c89b72', 0.42)
  drawSparkle(ctx, CARD_W - 64, CARD_H - 64, 10, '#c89b72', 0.42)
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  const chars = Array.from(text)
  while (chars.length > 1) {
    chars.pop()
    const next = chars.join('') + '…'
    if (ctx.measureText(next).width <= maxWidth) return next
  }
  return '…'
}

function drawUpperSpecimen(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  itemName: string,
  capturedAt?: Date | null,
) {
  // 上半区约占 52%：奶油色标本台 + 贴纸主体 + 底部物品/时间胶囊
  const pedW = 768
  const pedH = 528
  const pedX = (CARD_W - pedW) / 2
  const pedY = 66
  const pedR = 56

  // 标本台投影与渐变底色
  ctx.save()
  ctx.shadowColor = 'rgba(80, 50, 20, 0.13)'
  ctx.shadowBlur = 42
  ctx.shadowOffsetY = 18
  roundRect(ctx, pedX, pedY, pedW, pedH, pedR)
  const pedGrad = ctx.createLinearGradient(pedX, pedY, pedX + pedW * 0.45, pedY + pedH)
  pedGrad.addColorStop(0, '#fffdf8')
  pedGrad.addColorStop(1, '#f9efe0')
  ctx.fillStyle = pedGrad
  ctx.fill()
  ctx.restore()

  // 标本台外边框
  ctx.save()
  roundRect(ctx, pedX, pedY, pedW, pedH, pedR)
  ctx.strokeStyle = 'rgba(190, 162, 130, 0.50)'
  ctx.lineWidth = 3
  ctx.stroke()

  // 内圈高光与虚线压痕
  ctx.clip()
  const glint = ctx.createRadialGradient(
    pedX + pedW * 0.5,
    pedY + pedH * 0.36,
    20,
    pedX + pedW * 0.5,
    pedY + pedH * 0.36,
    pedW * 0.62,
  )
  glint.addColorStop(0, 'rgba(255, 255, 255, 0.68)')
  glint.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = glint
  ctx.fillRect(pedX, pedY, pedW, pedH)

  // 顶部细高光条
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.lineWidth = 3
  roundRect(ctx, pedX + 2, pedY + 2, pedW - 4, pedH - 4, pedR - 2)
  ctx.stroke()

  // 虚线压痕
  roundRect(ctx, pedX + 16, pedY + 16, pedW - 32, pedH - 32, pedR - 14)
  ctx.setLineDash([10, 9])
  ctx.strokeStyle = 'rgba(162, 136, 108, 0.42)'
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.setLineDash([])

  // 右上角暖色微星点
  ctx.fillStyle = 'rgba(229, 143, 107, 0.38)'
  ctx.beginPath()
  ctx.arc(pedX + pedW - 36, pedY + 36, 7.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // 贴纸图片等比居中绘制
  const padX = 56
  const padY = 48
  const boxW = pedW - padX * 2
  const boxH = pedH - padY * 2
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const scale = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight)
    const drawW = img.naturalWidth * scale
    const drawH = img.naturalHeight * scale
    const drawX = pedX + (pedW - drawW) / 2
    const drawY = pedY + (pedH - drawH) / 2

    ctx.save()
    ctx.shadowColor = 'rgba(74, 48, 24, 0.22)'
    ctx.shadowBlur = 32
    ctx.shadowOffsetY = 14
    ctx.drawImage(img, drawX, drawY, drawW, drawH)
    ctx.restore()
  } else {
    ctx.save()
    roundRect(ctx, pedX + pedW / 2 - 72, pedY + pedH / 2 - 72, 144, 144, 34)
    ctx.fillStyle = 'rgba(154, 134, 116, 0.14)'
    ctx.fill()
    ctx.restore()
  }

  // 物品名称 & 拍摄时间胶囊条
  const hasDate = capturedAt instanceof Date && !Number.isNaN(capturedAt.getTime())
  const timeText = hasDate
    ? `${capturedAt.getMonth() + 1}月${capturedAt.getDate()}日 ${pad2(capturedAt.getHours())}:${pad2(capturedAt.getMinutes())}`
    : ''

  const pillH = 54
  const pillY = pedY + pedH + 24
  const pillGap = 16
  const maxRowW = 900

  ctx.save()
  ctx.textBaseline = 'middle'

  ctx.font = `500 24px ${getJournalFont()}`
  const timePillW = timeText ? Math.ceil(ctx.measureText(timeText).width) + 46 : 0

  ctx.font = `700 27px ${getJournalFont()}`
  const maxNameTextW = maxRowW - (timePillW ? timePillW + pillGap : 0) - 72
  const safeName = truncateText(ctx, itemName.trim() || '日常小物', Math.max(120, maxNameTextW))
  const namePillW = Math.ceil(ctx.measureText(safeName).width) + 70

  const totalW = namePillW + (timePillW ? pillGap + timePillW : 0)
  let curX = (CARD_W - totalW) / 2

  // 物品名胶囊
  ctx.save()
  ctx.shadowColor = 'rgba(80, 50, 20, 0.06)'
  ctx.shadowBlur = 14
  ctx.shadowOffsetY = 5
  roundRect(ctx, curX, pillY, namePillW, pillH, pillH / 2)
  ctx.fillStyle = 'rgba(255, 251, 244, 0.92)'
  ctx.fill()
  ctx.restore()

  roundRect(ctx, curX, pillY, namePillW, pillH, pillH / 2)
  ctx.strokeStyle = 'rgba(190, 162, 130, 0.46)'
  ctx.lineWidth = 2
  ctx.stroke()

  drawSparkle(ctx, curX + 26, pillY + pillH / 2, 7.5, '#e58f6b', 0.85)
  ctx.font = `700 27px ${getJournalFont()}`
  ctx.fillStyle = '#4a382c'
  ctx.textAlign = 'left'
  ctx.fillText(safeName, curX + 44, pillY + pillH / 2 + 1)

  // 拍摄时间胶囊
  if (timeText && timePillW > 0) {
    curX += namePillW + pillGap
    ctx.save()
    ctx.shadowColor = 'rgba(80, 50, 20, 0.05)'
    ctx.shadowBlur = 12
    ctx.shadowOffsetY = 4
    roundRect(ctx, curX, pillY, timePillW, pillH, pillH / 2)
    ctx.fillStyle = 'rgba(255, 249, 240, 0.78)'
    ctx.fill()
    ctx.restore()

    roundRect(ctx, curX, pillY, timePillW, pillH, pillH / 2)
    ctx.strokeStyle = 'rgba(190, 162, 130, 0.38)'
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.font = `500 24px ${getJournalFont()}`
    ctx.fillStyle = '#7d6756'
    ctx.textAlign = 'center'
    ctx.fillText(timeText, curX + timePillW / 2, pillY + pillH / 2 + 1)
  }

  ctx.restore()
}

function drawPaperBodyPattern(
  ctx: CanvasRenderingContext2D,
  theme: PaperTheme,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  if (theme.bodyPattern === 'grid' || theme.bodyPattern === 'pink-grid') {
    const step = theme.bodyPattern === 'pink-grid' ? 44 : 48
    ctx.fillStyle = theme.rule
    for (let gx = x + step; gx < x + w; gx += step) ctx.fillRect(gx, y, 2, h)
    for (let gy = y + step; gy < y + h; gy += step) ctx.fillRect(x, gy, w, 2)
  } else if (theme.bodyPattern === 'line') {
    // 左侧珊瑚红装订线 + 横线信笺
    ctx.fillStyle = 'rgba(224, 148, 128, 0.30)'
    ctx.fillRect(x + 42, y, 2.5, h)
    ctx.fillStyle = theme.rule
    const step = 72
    for (let gy = y + step; gy < y + h; gy += step) ctx.fillRect(x, gy, w, 2)
  } else if (theme.bodyPattern === 'kraft-dot') {
    const step = 40
    ctx.fillStyle = theme.rule
    for (let gy = y + step / 2; gy < y + h; gy += step) {
      for (let gx = x + step / 2; gx < x + w; gx += step) {
        ctx.beginPath()
        ctx.arc(gx, gy, 2.5, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  } else if (theme.bodyPattern === 'mint-dot-line') {
    const step = 44
    ctx.fillStyle = theme.rule
    for (let gy = y + step * 2; gy < y + h; gy += step * 2) ctx.fillRect(x, gy, w, 1.5)
    for (let gy = y + step / 2; gy < y + h; gy += step) {
      for (let gx = x + step / 2; gx < x + w; gx += step) {
        ctx.beginPath()
        ctx.arc(gx, gy, 2.4, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  ctx.restore()
}

function drawWashiTape(ctx: CanvasRenderingContext2D, theme: PaperTheme, cx: number, cy: number) {
  const w = 224
  const h = 54

  const traceJaggedTape = () => {
    const notch = w * 0.028
    const pts: [number, number][] = [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2 - notch, -h / 2 + h * 0.17],
      [w / 2, -h / 2 + h * 0.34],
      [w / 2 - notch, -h / 2 + h * 0.5],
      [w / 2, -h / 2 + h * 0.67],
      [w / 2 - notch, -h / 2 + h * 0.84],
      [w / 2, h / 2],
      [-w / 2, h / 2],
      [-w / 2 + notch, -h / 2 + h * 0.84],
      [-w / 2, -h / 2 + h * 0.67],
      [-w / 2 + notch, -h / 2 + h * 0.5],
      [-w / 2, -h / 2 + h * 0.34],
      [-w / 2 + notch, -h / 2 + h * 0.17],
    ]
    ctx.beginPath()
    ctx.moveTo(pts[0][0], pts[0][1])
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
    ctx.closePath()
  }

  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-2.1 * Math.PI) / 180)

  // 胶带投影 + 底色
  ctx.save()
  ctx.shadowColor = 'rgba(74, 48, 24, 0.16)'
  ctx.shadowBlur = 10
  ctx.shadowOffsetY = 5
  traceJaggedTape()
  ctx.fillStyle = theme.washiBg
  ctx.fill()
  ctx.restore()

  // 裁剪绘制各主题胶带花纹
  traceJaggedTape()
  ctx.clip()

  if (theme.washiPattern === 'stripe-neg' || theme.washiPattern === 'stripe-kraft') {
    const stripeW = theme.washiPattern === 'stripe-kraft' ? 9 : 11
    const period = stripeW * 2
    ctx.fillStyle = theme.washiPattern === 'stripe-kraft' ? 'rgba(255, 250, 238, 0.38)' : 'rgba(255, 252, 245, 0.44)'
    ctx.save()
    ctx.rotate((-45 * Math.PI) / 180)
    for (let sx = -w; sx < w; sx += period) ctx.fillRect(sx, -w, stripeW, w * 2)
    ctx.restore()
  } else if (theme.washiPattern === 'stripe-pos') {
    ctx.fillStyle = 'rgba(255, 253, 245, 0.46)'
    ctx.save()
    ctx.rotate((45 * Math.PI) / 180)
    for (let sx = -w; sx < w; sx += 22) ctx.fillRect(sx, -w, 11, w * 2)
    ctx.restore()
  } else if (theme.washiPattern === 'dots') {
    const step = 34
    for (let dy = -h; dy < h; dy += step) {
      for (let dx = -w; dx < w; dx += step) {
        ctx.fillStyle = 'rgba(255, 253, 246, 0.65)'
        ctx.beginPath()
        ctx.arc(dx + 9, dy + 9, 3.6, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = 'rgba(255, 253, 246, 0.55)'
        ctx.beginPath()
        ctx.arc(dx + 26, dy + 26, 3.6, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  } else if (theme.washiPattern === 'gingham') {
    ctx.fillStyle = 'rgba(255, 250, 251, 0.42)'
    const step = 24
    for (let gx = -w / 2; gx < w / 2; gx += step) ctx.fillRect(gx, -h / 2, step / 2, h)
    for (let gy = -h / 2; gy < h / 2; gy += step) ctx.fillRect(-w / 2, gy, w, step / 2)
  }

  // 胶带顶部柔和反光边
  ctx.fillStyle = 'rgba(255, 255, 255, 0.52)'
  ctx.fillRect(-w / 2, -h / 2, w, 2.5)
  ctx.restore()
}

const CLOSING_PUNCT = /^[，。！？、；：）》」』”’.,!?;:\])]+$/
const LATIN_WORD = /^[A-Za-z0-9_@#%&+\-./']+$/

/** 将中英文混合文本切分为适合排版的最小换行词元 */
function tokenizeParagraph(paragraph: string): string[] {
  const chars = Array.from(paragraph)
  const tokens: string[] = []
  let i = 0
  while (i < chars.length) {
    const ch = chars[i]
    if (ch === ' ' || ch === '\t') {
      let s = ch
      i++
      while (i < chars.length && (chars[i] === ' ' || chars[i] === '\t')) {
        s += chars[i]
        i++
      }
      tokens.push(s)
      continue
    }
    if (LATIN_WORD.test(ch)) {
      let word = ch
      i++
      while (i < chars.length && LATIN_WORD.test(chars[i])) {
        word += chars[i]
        i++
      }
      tokens.push(word)
      continue
    }
    // CJK 或其他单字；若紧跟尾随标点且不超长则保持贴合避免孤立标点起行
    let unit = ch
    i++
    if (i < chars.length && CLOSING_PUNCT.test(chars[i])) {
      unit += chars[i]
      i++
    }
    tokens.push(unit)
  }
  return tokens
}

function wrapQuoteText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.replace(/\r\n?/g, '\n').split('\n')
  const lines: string[] = []

  for (const rawPara of paragraphs) {
    const para = rawPara.trimEnd()
    if (!para.trim()) {
      lines.push('')
      continue
    }
    const tokens = tokenizeParagraph(para)
    let line = ''

    for (const tok of tokens) {
      if (!line && /^\s+$/.test(tok)) continue
      const candidate = line + tok
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate
        continue
      }
      if (line) {
        lines.push(line.trimEnd())
        line = ''
      }
      if (/^\s+$/.test(tok)) continue
      // 单个词元仍超宽（长英文词/URL），降级按字符切分确保绝不溢出
      if (ctx.measureText(tok).width > maxWidth) {
        let part = ''
        for (const ch of Array.from(tok)) {
          if (part && ctx.measureText(part + ch).width > maxWidth) {
            lines.push(part)
            part = ch
          } else {
            part += ch
          }
        }
        line = part
      } else {
        line = tok
      }
    }
    if (line.trim()) lines.push(line.trimEnd())
  }

  return lines.length > 0 ? lines : ['']
}

function fitQuoteLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxHeight: number,
): { lines: string[]; fontSize: number; lineHeight: number } {
  const charCount = Array.from(text).length
  let startSize = 44
  if (charCount > 64) startSize = 32
  else if (charCount > 40) startSize = 36
  else if (charCount > 22) startSize = 40

  const font = getJournalFont()
  const minSize = 24
  for (let size = startSize; size >= minSize; size -= 2) {
    ctx.font = `600 ${size}px ${font}`
    const lineHeight = Math.round(size * 1.62)
    const lines = wrapQuoteText(ctx, text, maxWidth)
    if (lines.length * lineHeight <= maxHeight) {
      return { lines, fontSize: size, lineHeight }
    }
  }

  // 极端超长文本在最小字号下安全截断并补省略号
  ctx.font = `600 ${minSize}px ${font}`
  const lineHeight = Math.round(minSize * 1.58)
  const maxLines = Math.max(1, Math.floor(maxHeight / lineHeight))
  const allLines = wrapQuoteText(ctx, text, maxWidth)
  const trimmed = allLines.slice(0, maxLines)
  if (allLines.length > maxLines) {
    trimmed[maxLines - 1] = truncateText(ctx, trimmed[maxLines - 1] + '…', maxWidth)
  }
  return { lines: trimmed, fontSize: minSize, lineHeight }
}

function drawNoteCard(
  ctx: CanvasRenderingContext2D,
  theme: PaperTheme,
  opts: StickerCardOptions,
  weatherImg: HTMLImageElement | null,
  moodImg: HTMLImageElement | null,
) {
  // 下半区约 48%：叠纸衬页 + 轻微倾斜手账便签纸卡
  const cardW = 916
  const cardH = 602
  const cardCX = CARD_W / 2
  const cardCY = 1020
  const cardR = 44
  const headerH = 122

  // 底层叠纸衬页（+1.4deg）
  ctx.save()
  ctx.translate(cardCX + 5, cardCY + 8)
  ctx.rotate((1.4 * Math.PI) / 180)
  ctx.shadowColor = 'rgba(74, 48, 24, 0.09)'
  ctx.shadowBlur = 32
  ctx.shadowOffsetY = 14
  roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, cardR + 2)
  ctx.fillStyle = theme.back
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = theme.border
  ctx.lineWidth = 2.5
  ctx.stroke()
  ctx.restore()

  // 主便签纸卡（轻微倾角 -0.5deg，呼应手账斜贴感）
  ctx.save()
  ctx.translate(cardCX, cardCY)
  ctx.rotate((-0.5 * Math.PI) / 180)

  ctx.save()
  ctx.shadowColor = 'rgba(74, 48, 24, 0.14)'
  ctx.shadowBlur = 46
  ctx.shadowOffsetY = 18
  roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, cardR)
  ctx.fillStyle = theme.bg
  ctx.fill()
  ctx.restore()

  // 裁剪在纸卡内部绘制底纹、抬头、正文与装饰
  ctx.save()
  roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, cardR)
  ctx.clip()

  const left = -cardW / 2
  const top = -cardH / 2
  const bodyTop = top + headerH
  const bodyH = cardH - headerH

  // 信纸底纹
  drawPaperBodyPattern(ctx, theme, left, bodyTop, cardW, bodyH)

  // 抬头虚线分隔
  ctx.save()
  ctx.beginPath()
  ctx.setLineDash([8, 7])
  ctx.moveTo(left + 32, bodyTop)
  ctx.lineTo(left + cardW - 32, bodyTop)
  ctx.strokeStyle = theme.border
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.restore()

  // 左侧抬头：TIPS 徽章 · 今日拾光注脚
  const headMidY = top + headerH / 2 + 6
  const badgeX = left + 42
  const badgeH = 38
  const badgeW = 86
  ctx.save()
  roundRect(ctx, badgeX, headMidY - badgeH / 2, badgeW, badgeH, 10)
  ctx.fillStyle = theme.accentSoft
  ctx.fill()

  ctx.font = '800 22px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace'
  ctx.fillStyle = theme.accent
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('TIPS', badgeX + badgeW / 2, headMidY + 1)

  ctx.font = `700 25px ${getJournalFont()}`
  ctx.textAlign = 'left'
  ctx.fillText('·  今日拾光注脚', badgeX + badgeW + 14, headMidY + 1)
  ctx.restore()

  // 右侧邮戳印章（日期 + 星期 + 天气/心情 SVG）
  const dateText = opts.pageDate ? cnDate(opts.pageDate) : ''
  const weekText = opts.pageDate ? weekday(opts.pageDate) : ''
  const iconCount = (weatherImg ? 1 : 0) + (moodImg ? 1 : 0)

  if (dateText || iconCount > 0) {
    const font = getJournalFont()
    ctx.save()
    ctx.font = `700 24px ${font}`
    const dateW = dateText ? ctx.measureText(dateText).width : 0
    ctx.font = `600 18px ${font}`
    const weekW = weekText ? ctx.measureText(weekText).width : 0
    const textColW = Math.max(dateW, weekW)

    const iconSize = 36
    const iconGap = 8
    const iconsW = iconCount > 0 ? iconCount * iconSize + (iconCount - 1) * iconGap : 0
    const sepW = textColW > 0 && iconsW > 0 ? 22 : 0
    const padX = 20
    const stampW = padX * 2 + textColW + sepW + iconsW
    const stampH = 66
    const stampCX = left + cardW - 42 - stampW / 2
    const stampCY = headMidY

    ctx.translate(stampCX, stampCY)
    ctx.rotate((1.8 * Math.PI) / 180)

    roundRect(ctx, -stampW / 2, -stampH / 2, stampW, stampH, 18)
    ctx.fillStyle = theme.accentSoft
    ctx.fill()
    ctx.setLineDash([7, 5])
    ctx.strokeStyle = theme.stamp
    ctx.lineWidth = 2.6
    ctx.stroke()
    ctx.setLineDash([])

    let cursorX = -stampW / 2 + padX
    if (textColW > 0) {
      ctx.fillStyle = theme.stamp
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      ctx.font = `700 24px ${font}`
      ctx.fillText(dateText, cursorX + textColW, weekText ? -10 : 1)
      if (weekText) {
        ctx.globalAlpha = 0.82
        ctx.font = `600 18px ${font}`
        ctx.fillText(weekText, cursorX + textColW, 15)
        ctx.globalAlpha = 1
      }
      cursorX += textColW
    }

    if (sepW > 0) {
      ctx.beginPath()
      ctx.setLineDash([4, 4])
      ctx.moveTo(cursorX + sepW / 2, -stampH / 2 + 12)
      ctx.lineTo(cursorX + sepW / 2, stampH / 2 - 12)
      ctx.strokeStyle = theme.stamp
      ctx.globalAlpha = 0.4
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
      cursorX += sepW
    }

    if (weatherImg) {
      ctx.drawImage(weatherImg, cursorX, -iconSize / 2, iconSize, iconSize)
      cursorX += iconSize + iconGap
    }
    if (moodImg) {
      ctx.drawImage(moodImg, cursorX, -iconSize / 2, iconSize, iconSize)
    }
    ctx.restore()
  }

  // 正文区：装饰引号 + 自动折行手写体语录 + 底部星芒分割花饰
  const rawComment = opts.comment.trim()
  const displayComment = rawComment || '把此刻悄悄收进拾光里'
  const isPlaceholder = rawComment.length === 0

  const quoteMaxW = cardW - 156
  const quoteAreaTop = bodyTop + 62
  const quoteAreaBottom = top + cardH - 86
  const quoteAreaH = quoteAreaBottom - quoteAreaTop
  const { lines, fontSize, lineHeight } = fitQuoteLines(ctx, displayComment, quoteMaxW, quoteAreaH)

  // 开引号 “
  const quoteFont = getJournalFont()
  ctx.save()
  ctx.font = `700 92px ${quoteFont}`
  ctx.fillStyle = theme.accent
  ctx.globalAlpha = 0.28
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText('“', left + 46, bodyTop + 14)

  // 闭引号 ”
  ctx.textAlign = 'right'
  ctx.textBaseline = 'bottom'
  ctx.fillText('”', left + cardW - 46, top + cardH - 22)
  ctx.restore()

  // 居中渲染多行正文
  const blockH = lines.length * lineHeight
  const startY = quoteAreaTop + (quoteAreaH - blockH) / 2 + lineHeight / 2

  ctx.save()
  ctx.font = `600 ${fontSize}px ${quoteFont}`
  ctx.fillStyle = isPlaceholder ? theme.sub : theme.ink
  if (isPlaceholder) ctx.globalAlpha = 0.78
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.forEach((line, idx) => {
    ctx.fillText(line, 0, startY + idx * lineHeight)
  })
  ctx.restore()

  // 底部星芒分割花饰（呼应 .sview-ornament）
  const ornY = top + cardH - 42
  const lineSpan = 160
  ctx.save()
  ctx.globalAlpha = 0.55
  const leftLine = ctx.createLinearGradient(-lineSpan - 24, ornY, -24, ornY)
  leftLine.addColorStop(0, 'rgba(0,0,0,0)')
  leftLine.addColorStop(1, theme.accent)
  ctx.strokeStyle = leftLine
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(-lineSpan - 24, ornY)
  ctx.lineTo(-24, ornY)
  ctx.stroke()

  const rightLine = ctx.createLinearGradient(24, ornY, lineSpan + 24, ornY)
  rightLine.addColorStop(0, theme.accent)
  rightLine.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.strokeStyle = rightLine
  ctx.beginPath()
  ctx.moveTo(24, ornY)
  ctx.lineTo(lineSpan + 24, ornY)
  ctx.stroke()
  ctx.restore()

  drawSparkle(ctx, 0, ornY, 11, theme.accent, 0.65)
  ctx.restore() // 结束纸卡内部裁剪

  // 主纸卡外框与顶部内高光
  roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, cardR)
  ctx.strokeStyle = theme.border
  ctx.lineWidth = 3
  ctx.stroke()
  ctx.restore()

  // 顶部居中斜贴半透明和纸胶带
  drawWashiTape(ctx, theme, cardCX, cardCY - cardH / 2 + 2)
}

function drawFooter(ctx: CanvasRenderingContext2D) {
  const y = CARD_H - 64
  ctx.save()
  ctx.font = `600 22px ${getJournalFont()}`
  ctx.fillStyle = 'rgba(125, 103, 86, 0.72)'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('拾光 · Pickday', CARD_W / 2, y)

  // 左右轻点装饰
  ctx.fillStyle = 'rgba(217, 123, 84, 0.45)'
  ctx.beginPath()
  ctx.arc(CARD_W / 2 - 102, y, 3, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(CARD_W / 2 + 102, y, 3, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export async function renderStickerCard(opts: StickerCardOptions): Promise<HTMLCanvasElement> {
  const theme = PAPER_THEMES[opts.paper] ?? PAPER_THEMES.grid

  const [stickerImg, weatherImg, moodImg] = await Promise.all([
    imageElement(opts.imgId),
    opts.weather && opts.weather !== 'unknown' ? loadSvgImage(weatherSvgDataUrl(opts.weather)) : null,
    opts.mood && opts.mood !== 'unknown' ? loadSvgImage(moodSvgDataUrl(opts.mood)) : null,
    waitForCachedFont(800),
  ])

  const canvas = document.createElement('canvas')
  canvas.width = CARD_W
  canvas.height = CARD_H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法初始化画布')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  drawBackdrop(ctx)
  drawUpperSpecimen(ctx, stickerImg, opts.itemName, opts.capturedAt)
  drawNoteCard(ctx, theme, opts, weatherImg, moodImg)
  drawFooter(ctx)

  return canvas
}
