// 抠图：照片 → 主体蒙版 → 带白边的贴纸
import { classify, segment } from './client'

const SEG = 320
const CLS = 224
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]

export type StickerStyle = 'outline' | 'clean' | 'polaroid'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface CutoutResult {
  /** 抠好的主体（透明底，已裁到主体范围） */
  cut: HTMLCanvasElement
  /** 主体在原图里的位置 */
  box: Box
  /** 主体占画面的比例 0..1 */
  coverage: number
  /** 是否找到了像样的主体 */
  ok: boolean
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/** 解码照片（按 EXIF 摆正）并缩到合适大小 */
export async function decodePhoto(blob: Blob, maxSide = 1280): Promise<HTMLCanvasElement> {
  let src: ImageBitmap | HTMLImageElement
  try {
    src = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  } catch {
    src = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      const url = URL.createObjectURL(blob)
      img.onload = () => {
        URL.revokeObjectURL(url)
        resolve(img)
      }
      img.onerror = () => {
        URL.revokeObjectURL(url)
        reject(new Error('这张图片打不开'))
      }
      img.src = url
    })
  }
  const k = Math.min(1, maxSide / Math.max(src.width, src.height))
  const c = makeCanvas(src.width * k, src.height * k)
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, c.width, c.height)
  if ('close' in src) src.close()
  return c
}

/** 把画面的一块区域缩放成 NCHW float32 张量 */
function toTensor(src: HTMLCanvasElement, box: Box, size: number, divideByMax: boolean, flip = false): Float32Array {
  const c = makeCanvas(size, size)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  if (flip) {
    ctx.translate(size, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, size, size)
  const px = ctx.getImageData(0, 0, size, size).data
  const n = size * size
  let div = 255
  if (divideByMax) {
    // u2net 的预处理是除以整张图的最大值
    let mx = 1
    for (let i = 0; i < px.length; i += 4) mx = Math.max(mx, px[i], px[i + 1], px[i + 2])
    div = mx
  }
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    out[i] = (px[i * 4] / div - MEAN[0]) / STD[0]
    out[n + i] = (px[i * 4 + 1] / div - MEAN[1]) / STD[1]
    out[2 * n + i] = (px[i * 4 + 2] / div - MEAN[2]) / STD[2]
  }
  return out
}

/** 去掉零碎的小块，只留主要的主体（按连通域面积筛） */
function keepMainBlobs(mask: Float32Array, size: number) {
  const n = size * size
  const label = new Int32Array(n)
  const areas: number[] = [0]
  const stack: number[] = []
  let cur = 0
  for (let s = 0; s < n; s++) {
    if (label[s] || mask[s] < 0.08) continue
    cur++
    let area = 0
    label[s] = cur
    stack.push(s)
    while (stack.length) {
      const i = stack.pop()!
      area += mask[i]
      const x = i % size
      if (x > 0 && !label[i - 1] && mask[i - 1] >= 0.08) (label[i - 1] = cur), stack.push(i - 1)
      if (x < size - 1 && !label[i + 1] && mask[i + 1] >= 0.08) (label[i + 1] = cur), stack.push(i + 1)
      if (i >= size && !label[i - size] && mask[i - size] >= 0.08) (label[i - size] = cur), stack.push(i - size)
      if (i < n - size && !label[i + size] && mask[i + size] >= 0.08) (label[i + size] = cur), stack.push(i + size)
    }
    areas.push(area)
  }
  const biggest = Math.max(...areas)
  for (let i = 0; i < n; i++) if (label[i] && areas[label[i]] < biggest * 0.06) mask[i] = 0
}

export async function cutout(photo: HTMLCanvasElement): Promise<CutoutResult> {
  const full: Box = { x: 0, y: 0, w: photo.width, h: photo.height }
  const { mask, peak } = await segment(toTensor(photo, full, SEG, true), SEG)

  // 提高一点对比度，让边缘干净但保留一点羽化
  for (let i = 0; i < mask.length; i++) {
    const v = (mask[i] - 0.18) / 0.6
    mask[i] = v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v)
  }
  keepMainBlobs(mask, SEG)

  // 主体范围 & 占比
  let x0 = SEG
  let y0 = SEG
  let x1 = -1
  let y1 = -1
  let solid = 0
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] > 0.5) solid++
    if (mask[i] > 0.1) {
      const x = i % SEG
      const y = (i / SEG) | 0
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  const coverage = solid / mask.length
  // 没有明显主体（整张都是 / 几乎没有 / 模型自己也没把握）
  const ok = x1 >= 0 && peak > 0.5 && coverage > 0.012 && coverage < 0.93

  if (!ok) return { cut: photo, box: full, coverage, ok: false }

  // 蒙版放大到原图尺寸后当 alpha 用
  const m = makeCanvas(SEG, SEG)
  const mctx = m.getContext('2d')!
  const md = mctx.createImageData(SEG, SEG)
  for (let i = 0; i < mask.length; i++) {
    md.data[i * 4] = md.data[i * 4 + 1] = md.data[i * 4 + 2] = 255
    md.data[i * 4 + 3] = Math.round(mask[i] * 255)
  }
  mctx.putImageData(md, 0, 0)

  const sx = photo.width / SEG
  const sy = photo.height / SEG
  const box: Box = {
    x: Math.max(0, Math.floor((x0 - 1) * sx)),
    y: Math.max(0, Math.floor((y0 - 1) * sy)),
    w: 0,
    h: 0,
  }
  box.w = Math.min(photo.width, Math.ceil((x1 + 2) * sx)) - box.x
  box.h = Math.min(photo.height, Math.ceil((y1 + 2) * sy)) - box.y

  const cut = makeCanvas(box.w, box.h)
  const ctx = cut.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(photo, -box.x, -box.y)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(m, -box.x, -box.y, photo.width, photo.height)
  return { cut, box, coverage, ok: true }
}

/**
 * 识别主体是什么：同一张照片换几种取景各看一遍，再把概率平均（返回全部类别的概率）。
 * 取景是拿样例照片实测挑出来的：主体周围的正方形、它的左右翻转、整张、正中间的正方形。
 * 试过但更差、所以没用的：框外补灰边（不如直接压扁）、抠掉背景只留主体（模型没见过这种图）。
 */
export async function recognize(photo: HTMLCanvasElement, box: Box): Promise<Float32Array> {
  const W = photo.width
  const H = photo.height
  const side = Math.min(Math.max(box.w, box.h) * 1.12, Math.max(W, H))
  const sq: Box = { x: box.x + box.w / 2 - side / 2, y: box.y + box.h / 2 - side / 2, w: side, h: side }
  // 尽量挪回画面内
  sq.x = Math.min(Math.max(sq.x, 0), Math.max(0, W - side))
  sq.y = Math.min(Math.max(sq.y, 0), Math.max(0, H - side))
  sq.w = Math.min(side, W)
  sq.h = Math.min(side, H)
  const short = Math.min(W, H)
  const views = [
    toTensor(photo, sq, CLS, false),
    toTensor(photo, sq, CLS, false, true),
    toTensor(photo, { x: 0, y: 0, w: W, h: H }, CLS, false),
    toTensor(photo, { x: (W - short) / 2, y: (H - short) / 2, w: short, h: short }, CLS, false),
  ]
  const data = new Float32Array(views.length * views[0].length)
  views.forEach((v, i) => data.set(v, i * v.length))
  return classify(data, CLS, views.length)
}

function fit(src: HTMLCanvasElement, maxSide: number): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height))
  if (k === 1) return src
  const c = makeCanvas(src.width * k, src.height * k)
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, c.width, c.height)
  return c
}

/** 生成贴纸图：outline=手账风白边，clean=无边，polaroid=拍立得相框 */
export function makeSticker(
  photo: HTMLCanvasElement,
  res: CutoutResult,
  style: StickerStyle,
  maxSide = 640,
): HTMLCanvasElement {
  if (style === 'polaroid' || !res.ok) return makePolaroid(photo, res, maxSide)
  const cut = fit(res.cut, maxSide)
  if (style === 'clean') return cut

  const r = Math.max(5, Math.round(Math.max(cut.width, cut.height) * 0.024))
  const pad = r + 2
  const w = cut.width + pad * 2
  const h = cut.height + pad * 2

  // 把剪影绕一圈盖印，得到向外扩 r 的形状，再整体染白
  const edge = makeCanvas(w, h)
  const ectx = edge.getContext('2d')!
  const steps = 28
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    ectx.drawImage(cut, pad + Math.cos(a) * r, pad + Math.sin(a) * r)
  }
  for (let k = 0; k < 3; k++) ectx.drawImage(cut, pad, pad) // 把半透明的内部补实
  ectx.globalCompositeOperation = 'source-in'
  ectx.fillStyle = '#ffffff'
  ectx.fillRect(0, 0, w, h)

  const out = makeCanvas(w, h)
  const ctx = out.getContext('2d')!
  ctx.drawImage(edge, 0, 0)
  ctx.drawImage(edge, 0, 0) // 再叠一层让白边边缘更实
  ctx.drawImage(cut, pad, pad)
  return out
}

function makePolaroid(photo: HTMLCanvasElement, res: CutoutResult, maxSide: number): HTMLCanvasElement {
  // 以主体为中心截一个正方形
  const side = Math.min(photo.width, photo.height, res.ok ? Math.max(res.box.w, res.box.h) * 1.25 : Infinity)
  const cx = res.box.x + res.box.w / 2
  const cy = res.box.y + res.box.h / 2
  const sx = Math.min(Math.max(cx - side / 2, 0), photo.width - side)
  const sy = Math.min(Math.max(cy - side / 2, 0), photo.height - side)

  const inner = Math.round(Math.min(side, maxSide * 0.8))
  const m = Math.round(inner * 0.06)
  const bottom = Math.round(inner * 0.2)
  const out = makeCanvas(inner + m * 2, inner + m + bottom)
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#fffefb'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(photo, sx, sy, side, side, m, m, inner, inner)
  ctx.strokeStyle = 'rgba(90,60,30,.14)'
  ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, out.width - 1, out.height - 1)
  return out
}

/** 透明贴纸优先存 WebP（体积小很多），不支持编码 WebP 的浏览器会自动得到 PNG */
export function stickerBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('贴纸生成失败'))), 'image/webp', 0.92),
  )
}

/** 原图存一份缩小过的 JPEG（点开贴纸时看），长边 1080 足够手机全屏看 */
export function photoBlob(photo: HTMLCanvasElement): Promise<Blob> {
  const src = fit(photo, 1080)
  // 透明的 PNG 转 JPEG 会变黑底，先垫一层白
  const c = makeCanvas(src.width, src.height)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(src, 0, 0)
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('原图保存失败'))), 'image/jpeg', 0.85),
  )
}
