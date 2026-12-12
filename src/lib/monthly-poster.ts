// 月度拾光统计与 1080×1680 暖色手账月报海报 Canvas 渲染
import {
  MOOD_KEYS,
  MOOD_LABELS,
  WEATHER_KEYS,
  WEATHER_LABELS,
  moodSvgDataUrl,
  weatherSvgDataUrl,
} from '../ui/icons'
import type { MoodKey, WeatherKey } from '../ui/icons'
import { isBuiltinId } from './builtins'
import { pad2 } from './dates'
import { waitForCachedFont } from './font-cache'
import { imageElement } from './images'
import { INK, PAPERS, getJournalFont } from './tipstyle'
import type { Page, StickerItem, StickerMeta } from './types'

export interface MoodStat {
  key: MoodKey
  label: string
  count: number
  ratio: number
}

export interface WeatherStat {
  key: WeatherKey
  label: string
  count: number
  ratio: number
}

export interface TopItemStat {
  label: string
  count: number
  imgId?: string
}

export interface MonthlyStats {
  year: number
  /** 1-12 */
  month: number
  daysInMonth: number
  recordedDays: number
  stickerCount: number
  commentCount: number
  moods: MoodStat[]
  weathers: WeatherStat[]
  topItems: TopItemStat[]
  featuredImgIds: string[]
}

const POSTER_W = 1080
const POSTER_H = 1680

const MOOD_BAR_COLORS: Record<MoodKey, string> = {
  unknown: '#bba999',
  happy: '#f2a85b',
  loved: '#e58f6b',
  cool: '#e8b94f',
  yummy: '#ed9d6d',
  sleepy: '#b59ee0',
  yawn: '#d9a97c',
  sad: '#8fbce6',
  angry: '#df7b6c',
  sick: '#8ecfc0',
  mindblown: '#e5947a',
}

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

function isDecorativeSticker(item: StickerItem, meta?: StickerMeta): boolean {
  return Boolean(item.decorative || isBuiltinId(item.imgId) || meta?.decorative || meta?.builtin)
}

/** 计算某年某月（month 为 1-12）的手账统计数据 */
export function computeMonthlyStats(
  year: number,
  month: number,
  pages: Page[],
  library: StickerMeta[] = [],
): MonthlyStats {
  const prefix = `${year}-${pad2(month)}-`
  const monthPages = pages
    .filter((p) => p.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

  const libById = new Map<string, StickerMeta>()
  for (const m of library) {
    if (m && m.imgId) libById.set(m.imgId, m)
  }

  const moodCounts = new Map<MoodKey, number>()
  const weatherCounts = new Map<WeatherKey, number>()
  const itemCounts = new Map<string, { count: number; imgId?: string }>()
  const featuredCandidates: { imgId: string; score: number }[] = []
  const seenFeatured = new Set<string>()

  let stickerCount = 0
  let commentCount = 0

  for (const page of monthPages) {
    const mk = page.mood
    if (mk !== 'unknown' && MOOD_LABELS[mk]) moodCounts.set(mk, (moodCounts.get(mk) ?? 0) + 1)

    const wk = page.weather
    if (wk !== 'unknown' && WEATHER_LABELS[wk]) weatherCounts.set(wk, (weatherCounts.get(wk) ?? 0) + 1)

    for (const it of page.items) {
      if (it.kind !== 'sticker') continue
      stickerCount++
      const hasComment = Boolean(it.comment && it.comment.trim().length > 0)
      if (hasComment) commentCount++

      const meta = libById.get(it.imgId)
      if (isDecorativeSticker(it, meta)) continue

      const label = meta?.label?.trim()
      if (label) {
        const cur = itemCounts.get(label)
        if (cur) {
          cur.count++
          if (!cur.imgId) cur.imgId = it.imgId
        } else {
          itemCounts.set(label, { count: 1, imgId: it.imgId })
        }
      }

      if (!seenFeatured.has(it.imgId)) {
        seenFeatured.add(it.imgId)
        // 有评语且尺寸较大的贴纸优先出现在月报拼贴展示区
        const areaBonus = Math.min(1, (it.w * it.h) / 30000)
        featuredCandidates.push({
          imgId: it.imgId,
          score: (hasComment ? 2 : 1) + areaBonus,
        })
      }
    }
  }

  const totalDays = monthPages.length
  const moodOrder = new Map<MoodKey, number>(MOOD_KEYS.map((k, i) => [k, i]))
  const moods: MoodStat[] = [...moodCounts.entries()]
    .map(([key, count]) => ({
      key,
      label: MOOD_LABELS[key],
      count,
      ratio: totalDays > 0 ? count / totalDays : 0,
    }))
    .sort((a, b) => b.count - a.count || (moodOrder.get(a.key) ?? 0) - (moodOrder.get(b.key) ?? 0))

  const weatherOrder = new Map<WeatherKey, number>(WEATHER_KEYS.map((k, i) => [k, i]))
  const weathers: WeatherStat[] = [...weatherCounts.entries()]
    .map(([key, count]) => ({
      key,
      label: WEATHER_LABELS[key],
      count,
      ratio: totalDays > 0 ? count / totalDays : 0,
    }))
    .sort((a, b) => b.count - a.count || (weatherOrder.get(a.key) ?? 0) - (weatherOrder.get(b.key) ?? 0))

  const topItems: TopItemStat[] = [...itemCounts.entries()]
    .map(([label, v]) => ({ label, count: v.count, imgId: v.imgId }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
    .slice(0, 3)

  // 均匀抽样或按优先级选取最多 6 张非装饰贴纸
  const featuredImgIds = featuredCandidates
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((c) => c.imgId)

  const daysInMonth = new Date(year, month, 0).getDate()

  return {
    year,
    month,
    daysInMonth,
    recordedDays: totalDays,
    stickerCount,
    commentCount,
    moods,
    weathers,
    topItems,
    featuredImgIds,
  }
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

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  const chars = Array.from(text)
  while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > maxWidth) {
    chars.pop()
  }
  return chars.join('') + '…'
}

function drawGridBackground(ctx: CanvasRenderingContext2D) {
  const paper = PAPERS.grid
  ctx.fillStyle = paper.bg
  ctx.fillRect(0, 0, POSTER_W, POSTER_H)

  // 顶部柔和暖光渐变
  const glow = ctx.createLinearGradient(0, 0, 0, 340)
  glow.addColorStop(0, 'rgba(255, 229, 206, 0.45)')
  glow.addColorStop(1, 'rgba(255, 250, 242, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, POSTER_W, 340)

  // 方格纸纹理
  const step = 36
  ctx.fillStyle = paper.line
  for (let x = 0; x < POSTER_W; x += step) ctx.fillRect(x, 0, 1.5, POSTER_H)
  for (let y = 0; y < POSTER_H; y += step) ctx.fillRect(0, y, POSTER_W, 1.5)

  // 柔和外框
  ctx.save()
  ctx.strokeStyle = 'rgba(218, 198, 174, 0.72)'
  ctx.lineWidth = 2.5
  roundRect(ctx, 32, 32, POSTER_W - 64, POSTER_H - 64, 34)
  ctx.stroke()
  ctx.restore()

  // 顶部两侧装饰和纸胶带条
  ctx.save()
  ctx.translate(150, 42)
  ctx.rotate((-10 * Math.PI) / 180)
  ctx.fillStyle = 'rgba(246, 184, 174, 0.55)'
  roundRect(ctx, -64, -15, 128, 30, 5)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.translate(POSTER_W - 150, 42)
  ctx.rotate((11 * Math.PI) / 180)
  ctx.fillStyle = 'rgba(168, 220, 207, 0.58)'
  roundRect(ctx, -64, -15, 128, 30, 5)
  ctx.fill()
  ctx.restore()
}

function drawDashedLine(ctx: CanvasRenderingContext2D, x1: number, x2: number, y: number) {
  ctx.save()
  ctx.strokeStyle = 'rgba(138, 108, 86, 0.28)'
  ctx.lineWidth = 2.5
  ctx.setLineDash([10, 10])
  ctx.beginPath()
  ctx.moveTo(x1, y)
  ctx.lineTo(x2, y)
  ctx.stroke()
  ctx.restore()
}

interface CollageSlot {
  x: number
  y: number
  boxW: number
  boxH: number
  rot: number
}

function collageSlots(count: number, areaX: number, areaY: number, areaW: number, areaH: number): CollageSlot[] {
  const cx = areaX + areaW / 2
  const cy = areaY + areaH / 2
  if (count <= 1) {
    return [{ x: cx, y: cy, boxW: 320, boxH: 300, rot: -4 }]
  }
  if (count === 2) {
    return [
      { x: areaX + areaW * 0.3, y: cy - 6, boxW: 270, boxH: 260, rot: -7 },
      { x: areaX + areaW * 0.7, y: cy + 8, boxW: 270, boxH: 260, rot: 6 },
    ]
  }
  if (count === 3) {
    return [
      { x: areaX + areaW * 0.2, y: cy + 6, boxW: 235, boxH: 235, rot: -8 },
      { x: cx, y: cy - 12, boxW: 255, boxH: 255, rot: 3 },
      { x: areaX + areaW * 0.8, y: cy + 10, boxW: 235, boxH: 235, rot: 7 },
    ]
  }
  if (count === 4) {
    const col1 = areaX + areaW * 0.28
    const col2 = areaX + areaW * 0.72
    const row1 = areaY + areaH * 0.28
    const row2 = areaY + areaH * 0.74
    return [
      { x: col1, y: row1, boxW: 220, boxH: 175, rot: -6 },
      { x: col2, y: row1 + 6, boxW: 220, boxH: 175, rot: 5 },
      { x: col1 + 10, y: row2, boxW: 220, boxH: 175, rot: 4 },
      { x: col2 - 8, y: row2 - 4, boxW: 220, boxH: 175, rot: -7 },
    ]
  }
  const cols = [areaX + areaW * 0.19, cx, areaX + areaW * 0.81]
  const row1 = areaY + areaH * 0.28
  const row2 = areaY + areaH * 0.75
  if (count === 5) {
    return [
      { x: cols[0], y: row1 + 4, boxW: 200, boxH: 168, rot: -7 },
      { x: cols[1], y: row1 - 8, boxW: 208, boxH: 172, rot: 3 },
      { x: cols[2], y: row1 + 6, boxW: 200, boxH: 168, rot: 6 },
      { x: areaX + areaW * 0.34, y: row2, boxW: 208, boxH: 172, rot: 5 },
      { x: areaX + areaW * 0.66, y: row2 - 4, boxW: 208, boxH: 172, rot: -6 },
    ]
  }
  return [
    { x: cols[0], y: row1 + 4, boxW: 196, boxH: 168, rot: -8 },
    { x: cols[1], y: row1 - 8, boxW: 204, boxH: 172, rot: 3 },
    { x: cols[2], y: row1 + 6, boxW: 196, boxH: 168, rot: 7 },
    { x: cols[0] + 6, y: row2 - 4, boxW: 196, boxH: 168, rot: 5 },
    { x: cols[1], y: row2 + 6, boxW: 204, boxH: 172, rot: -4 },
    { x: cols[2] - 6, y: row2 - 6, boxW: 196, boxH: 168, rot: 6 },
  ]
}

/** 渲染 1080×1680 暖色手账风格「月度拾光海报」 */
export async function renderMonthlyPoster(stats: MonthlyStats): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  canvas.width = POSTER_W
  canvas.height = POSTER_H
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  drawGridBackground(ctx)

  // 并行预加载所有 SVG 图标与贴纸位图
  const shownMoods = stats.moods.slice(0, 5)
  const shownWeathers = stats.weathers.slice(0, 3)

  const [moodImgs, weatherImgs, topItemImgs, collageImgs] = await Promise.all([
    Promise.all(shownMoods.map((m) => loadSvgImg(moodSvgDataUrl(m.key)))),
    Promise.all(shownWeathers.map((w) => loadSvgImg(weatherSvgDataUrl(w.key)))),
    Promise.all(stats.topItems.map((t) => (t.imgId ? imageElement(t.imgId) : Promise.resolve(null)))),
    Promise.all(stats.featuredImgIds.map((id) => imageElement(id))),
    waitForCachedFont(800),
  ])

  const posterFont = getJournalFont()

  const padX = 72
  const contentW = POSTER_W - padX * 2

  // ---------- 1. 顶部标题区 ----------
  // 眉标胶囊
  ctx.save()
  const pillW = 280
  const pillH = 42
  const pillX = (POSTER_W - pillW) / 2
  const pillY = 82
  roundRect(ctx, pillX, pillY, pillW, pillH, 21)
  ctx.fillStyle = 'rgba(229, 143, 107, 0.14)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(229, 143, 107, 0.35)'
  ctx.lineWidth = 2
  ctx.stroke()

  ctx.fillStyle = '#c46c47'
  ctx.font = `700 20px ${posterFont}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('MONTHLY JOURNAL', POSTER_W / 2, pillY + pillH / 2 + 1)
  ctx.restore()

  // 主标题
  ctx.fillStyle = INK
  ctx.font = `700 54px ${posterFont}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(`${stats.year} 年 ${stats.month} 月 · 拾光月报`, POSTER_W / 2, 174)

  // 副标题
  ctx.fillStyle = '#8d7562'
  ctx.font = `600 24px ${posterFont}`
  const pct = stats.daysInMonth > 0 ? Math.round((stats.recordedDays / stats.daysInMonth) * 100) : 0
  ctx.fillText(`这一月留下了 ${stats.recordedDays} 页日常（覆盖 ${pct}% 的日子）`, POSTER_W / 2, 228)

  drawDashedLine(ctx, padX, POSTER_W - padX, 266)

  // ---------- 2. 核心数据卡片（记录天数 / 贴纸数 / 评语数） ----------
  const statY = 294
  const statH = 148
  const statGap = 24
  const statW = (contentW - statGap * 2) / 3
  const statCards = [
    { label: '记录天数', value: String(stats.recordedDays), unit: '天', tint: '#fff2e4', accent: '#e58f6b' },
    { label: '贴纸数', value: String(stats.stickerCount), unit: '张', tint: '#eef8f4', accent: '#5aa696' },
    { label: '评语数', value: String(stats.commentCount), unit: '句', tint: '#fdf4df', accent: '#d89635' },
  ]

  statCards.forEach((sc, i) => {
    const x = padX + i * (statW + statGap)
    ctx.save()
    ctx.shadowColor = 'rgba(92, 62, 36, 0.08)'
    ctx.shadowBlur = 18
    ctx.shadowOffsetY = 6
    roundRect(ctx, x, statY, statW, statH, 24)
    ctx.fillStyle = sc.tint
    ctx.fill()
    ctx.restore()

    ctx.save()
    roundRect(ctx, x, statY, statW, statH, 24)
    ctx.strokeStyle = 'rgba(214, 192, 168, 0.6)'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = sc.accent
    ctx.font = `700 54px ${posterFont}`
    const numW = ctx.measureText(sc.value).width
    ctx.font = `600 22px ${posterFont}`
    const unitW = ctx.measureText(sc.unit).width
    const totalW = numW + unitW + 6
    const startX = x + statW / 2 - totalW / 2

    ctx.textAlign = 'left'
    ctx.font = `700 54px ${posterFont}`
    ctx.fillStyle = sc.accent
    ctx.fillText(sc.value, startX, statY + 60)

    ctx.font = `600 22px ${posterFont}`
    ctx.fillStyle = '#8d7562'
    ctx.fillText(sc.unit, startX + numW + 6, statY + 72)

    ctx.textAlign = 'center'
    ctx.font = `600 23px ${posterFont}`
    ctx.fillStyle = '#6e5848'
    ctx.fillText(sc.label, x + statW / 2, statY + 116)
  })

  // ---------- 3. 心情分布柱状图 + 天气胶囊 ----------
  const moodBoxY = 468
  const moodBoxH = 382
  ctx.save()
  ctx.shadowColor = 'rgba(92, 62, 36, 0.07)'
  ctx.shadowBlur = 20
  ctx.shadowOffsetY = 6
  roundRect(ctx, padX, moodBoxY, contentW, moodBoxH, 26)
  ctx.fillStyle = 'rgba(255, 253, 248, 0.94)'
  ctx.fill()
  ctx.restore()

  ctx.save()
  roundRect(ctx, padX, moodBoxY, contentW, moodBoxH, 26)
  ctx.strokeStyle = 'rgba(222, 205, 184, 0.75)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()

  // 区块标题
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK
  ctx.font = `700 30px ${posterFont}`
  ctx.fillText('本月心情', padX + 32, moodBoxY + 42)

  // 右上角显示天气概况胶囊（最多 3 个）
  if (shownWeathers.length > 0) {
    let rx = padX + contentW - 32
    for (let i = shownWeathers.length - 1; i >= 0; i--) {
      const w = shownWeathers[i]
      const wImg = weatherImgs[i]
      const label = `${w.label} ${w.count}`
      ctx.font = `600 20px ${posterFont}`
      const tw = ctx.measureText(label).width
      const chipW = tw + 52
      const chipH = 36
      const chipX = rx - chipW
      const chipY = moodBoxY + 24

      roundRect(ctx, chipX, chipY, chipW, chipH, 18)
      ctx.fillStyle = '#f8efe2'
      ctx.fill()

      if (wImg) ctx.drawImage(wImg, chipX + 10, chipY + 5, 26, 26)
      ctx.fillStyle = '#755f4e'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, chipX + 40, chipY + chipH / 2 + 1)
      rx = chipX - 10
    }
  }

  // 心情条形图（最多 5 项）
  if (shownMoods.length > 0) {
    const maxCount = Math.max(1, shownMoods[0].count)
    const rowStartY = moodBoxY + 86
    const rowStep = shownMoods.length <= 4 ? 66 : 56
    const iconSize = 42
    const labelX = padX + 86
    const barX = padX + 178
    const barW = contentW - 178 - 178
    const barH = 22

    shownMoods.forEach((m, i) => {
      const cy = rowStartY + i * rowStep + 22
      const img = moodImgs[i]
      if (img) ctx.drawImage(img, padX + 32, cy - iconSize / 2, iconSize, iconSize)

      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = INK
      ctx.font = `600 24px ${posterFont}`
      ctx.fillText(m.label, labelX, cy)

      // 轨道
      roundRect(ctx, barX, cy - barH / 2, barW, barH, barH / 2)
      ctx.fillStyle = '#f3e9db'
      ctx.fill()

      // 进度条
      const fillW = Math.max(barH, Math.round((m.count / maxCount) * barW))
      roundRect(ctx, barX, cy - barH / 2, fillW, barH, barH / 2)
      ctx.fillStyle = MOOD_BAR_COLORS[m.key] ?? '#e58f6b'
      ctx.fill()

      // 数值
      ctx.textAlign = 'right'
      ctx.fillStyle = '#7a6452'
      ctx.font = `600 22px ${posterFont}`
      ctx.fillText(`${m.count}天 · ${Math.round(m.ratio * 100)}%`, padX + contentW - 32, cy)
    })
  } else {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#9a8674'
    ctx.font = `600 24px ${posterFont}`
    ctx.fillText('本月还没有心情记录', POSTER_W / 2, moodBoxY + moodBoxH / 2 + 12)
  }

  // ---------- 4. 本月常客 Top 3 ----------
  const topBoxY = 876
  const topBoxH = 204
  ctx.save()
  ctx.shadowColor = 'rgba(92, 62, 36, 0.07)'
  ctx.shadowBlur = 20
  ctx.shadowOffsetY = 6
  roundRect(ctx, padX, topBoxY, contentW, topBoxH, 26)
  ctx.fillStyle = 'rgba(255, 253, 248, 0.94)'
  ctx.fill()
  ctx.restore()

  ctx.save()
  roundRect(ctx, padX, topBoxY, contentW, topBoxH, 26)
  ctx.strokeStyle = 'rgba(222, 205, 184, 0.75)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()

  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK
  ctx.font = `700 30px ${posterFont}`
  ctx.fillText('本月常客 Top 3', padX + 32, topBoxY + 42)

  if (stats.topItems.length > 0) {
    const innerPad = 32
    const gap = 18
    const count = stats.topItems.length
    const cardW = (contentW - innerPad * 2 - gap * (count - 1)) / count
    const cardY = topBoxY + 76
    const cardH = 104
    const rankColors = ['#e58f6b', '#e8b34f', '#8ecfc0']

    stats.topItems.forEach((item, i) => {
      const x = padX + innerPad + i * (cardW + gap)
      roundRect(ctx, x, cardY, cardW, cardH, 20)
      ctx.fillStyle = '#fbf3e7'
      ctx.fill()
      ctx.strokeStyle = 'rgba(226, 209, 188, 0.8)'
      ctx.lineWidth = 1.5
      ctx.stroke()

      // 序号圆徽章
      const badgeX = x + 28
      const badgeY = cardY + 32
      ctx.beginPath()
      ctx.arc(badgeX, badgeY, 16, 0, Math.PI * 2)
      ctx.fillStyle = rankColors[i] ?? '#e58f6b'
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.font = `700 18px ${posterFont}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(i + 1), badgeX, badgeY + 1)

      // 缩略贴纸（如果加载到了）
      const thumbImg = topItemImgs[i]
      let textLeft = x + 54
      if (thumbImg && thumbImg.naturalWidth > 0) {
        const maxS = 64
        const scale = Math.min(maxS / thumbImg.naturalWidth, maxS / thumbImg.naturalHeight)
        const dw = thumbImg.naturalWidth * scale
        const dh = thumbImg.naturalHeight * scale
        const ix = x + cardW - 44
        const iy = cardY + cardH / 2
        ctx.save()
        ctx.shadowColor = 'rgba(80, 50, 20, 0.2)'
        ctx.shadowBlur = 8
        ctx.shadowOffsetY = 3
        ctx.drawImage(thumbImg, ix - dw / 2, iy - dh / 2, dw, dh)
        ctx.restore()
      }

      const maxLabelW = thumbImg ? cardW - 140 : cardW - 72
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = INK
      ctx.font = `700 25px ${posterFont}`
      ctx.fillText(fitText(ctx, item.label, Math.max(80, maxLabelW)), textLeft, cardY + 36)

      ctx.fillStyle = '#8d7562'
      ctx.font = `600 20px ${posterFont}`
      ctx.fillText(`出现 ${item.count} 次`, textLeft, cardY + 72)
    })
  } else {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#9a8674'
    ctx.font = `600 23px ${posterFont}`
    ctx.fillText('拍下更多生活小物，解锁你的月度常客榜单', POSTER_W / 2, topBoxY + 132)
  }

  // ---------- 5. 本月拾光碎片（倾斜贴纸拼贴展示区） ----------
  const colBoxY = 1104
  const colBoxH = 426
  ctx.save()
  ctx.shadowColor = 'rgba(92, 62, 36, 0.07)'
  ctx.shadowBlur = 20
  ctx.shadowOffsetY = 6
  roundRect(ctx, padX, colBoxY, contentW, colBoxH, 26)
  ctx.fillStyle = 'rgba(255, 249, 239, 0.94)'
  ctx.fill()
  ctx.restore()

  ctx.save()
  roundRect(ctx, padX, colBoxY, contentW, colBoxH, 26)
  ctx.strokeStyle = 'rgba(222, 205, 184, 0.75)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()

  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK
  ctx.font = `700 30px ${posterFont}`
  ctx.fillText('本月拾光碎片', padX + 32, colBoxY + 42)

  const validStickers = collageImgs.filter((img): img is HTMLImageElement => Boolean(img && img.naturalWidth > 0))
  if (validStickers.length > 0) {
    const areaX = padX + 28
    const areaY = colBoxY + 70
    const areaW = contentW - 56
    const areaH = colBoxH - 90
    const slots = collageSlots(validStickers.length, areaX, areaY, areaW, areaH)

    validStickers.forEach((img, idx) => {
      const slot = slots[idx]
      if (!slot) return
      const scale = Math.min(slot.boxW / img.naturalWidth, slot.boxH / img.naturalHeight)
      const dw = img.naturalWidth * scale
      const dh = img.naturalHeight * scale

      ctx.save()
      ctx.translate(slot.x, slot.y)
      ctx.rotate((slot.rot * Math.PI) / 180)
      ctx.shadowColor = 'rgba(80, 50, 20, 0.24)'
      ctx.shadowBlur = 18
      ctx.shadowOffsetY = 8
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh)
      ctx.restore()
    })
  } else {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#9a8674'
    ctx.font = `600 24px ${posterFont}`
    ctx.fillText('这个月留白温柔，等下一次快门填满', POSTER_W / 2, colBoxY + colBoxH / 2 + 14)
  }

  // ---------- 6. 页脚 ----------
  drawDashedLine(ctx, padX, POSTER_W - padX, 1556)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK
  ctx.font = `700 28px ${posterFont}`
  ctx.fillText('拾光 · Pickday', POSTER_W / 2, 1592)

  ctx.fillStyle = '#9a8674'
  ctx.font = `500 18px ${posterFont}`
  ctx.fillText('把今天遇到的小东西，贴进日常', POSTER_W / 2, 1622)

  return canvas
}
