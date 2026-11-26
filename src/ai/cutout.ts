// 抠图管线：照片 → 原生 ML Kit 或双阶段 Letterbox 分割 → 中心先验多区块筛选 → O(N) 彩色引导滤波 & 前景去杂色 → 贴纸
import { nativeSubjectMask } from '../lib/native-cutout'
import { isNative } from '../lib/platform'
import { classify, segment } from './client'
import {
  type CandidateBlob,
  type LetterboxSpec,
  type NormMode,
  blendCropMaskIntoFull,
  computeLetterbox,
  computeMaskDims,
  decontaminateForegroundRgba,
  evaluateMaskQuality,
  extractCandidateBlobs,
  fillLetterboxPaddingRgba,
  guidedFilterRgb,
  measureMaskBounds,
  planSecondPassCrop,
  resizeFloatMask,
  rgbaToNchwTensor,
  scaleBoxToPhoto,
  unpadLetterboxMask,
} from './mask-refine'
import { SEG_INPUT_SIZE, SEG_NORM_MODE } from './seg-engine'

export type { CandidateBlob }

const CLS = 224
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
/** 原图长宽比下的工作软蒙版长边尺寸（与 MaskEditor 交互编辑分辨率对齐） */
const MASK_MAX_SIDE = 448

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
  /** 供 MaskEditor 手动修补与 recognize 前景聚焦使用的原图比例软蒙版 (0..1, length = maskW * maskH) */
  rawMask?: Float32Array
  maskW?: number
  maskH?: number
  /** 检测到的连通候选区块（按中心先验综合得分降序） */
  blobs?: CandidateBlob[]
}

export interface DetailedCutoutResult extends CutoutResult {
  rawMask: Float32Array
  maskW: number
  maskH: number
  blobs: CandidateBlob[]
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/** 构造拍立得兜底结果（同时保留全画幅尺寸的空白/初始蒙版，允许用户在 MaskEditor 里全清手涂恢复主体） */
export function createFallbackCutoutResult(
  photo: HTMLCanvasElement,
  rawMask?: Float32Array,
  maskW?: number,
  maskH?: number,
  blobs: CandidateBlob[] = [],
  coverage = 1,
): DetailedCutoutResult {
  const dims = maskW && maskH ? { maskW, maskH } : computeMaskDims(photo.width, photo.height, MASK_MAX_SIDE)
  const mask = rawMask && rawMask.length === dims.maskW * dims.maskH ? rawMask : new Float32Array(dims.maskW * dims.maskH)
  return {
    cut: photo,
    box: { x: 0, y: 0, w: photo.width, h: photo.height },
    coverage,
    ok: false,
    rawMask: mask,
    maskW: dims.maskW,
    maskH: dims.maskH,
    blobs,
  }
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

/**
 * 保持长宽比将原图指定区域绘制到 size x size 正方形，四周做边缘像素延拓补齐后转为 NCHW 张量
 */
function toLetterboxSegTensor(
  src: HTMLCanvasElement,
  crop: Box,
  size: number,
  mode: NormMode,
): { tensor: Float32Array; spec: LetterboxSpec } {
  const spec = computeLetterbox(crop.w, crop.h, size)
  const c = makeCanvas(size, size)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, spec.padX, spec.padY, spec.innerW, spec.innerH)
  const imgData = ctx.getImageData(0, 0, size, size)
  fillLetterboxPaddingRgba(imgData.data, spec)
  return {
    tensor: rgbaToNchwTensor(imgData.data, size, mode),
    spec,
  }
}

/** 供旧版 recognize 过渡保留的分类裁剪张量转换（待 @integrator 切换至 src/ai/recognize.ts） */
function toClsTensor(src: HTMLCanvasElement, box: Box, size: number, flip = false): Float32Array {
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
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    out[i] = (px[i * 4] / 255 - MEAN[0]) / STD[0]
    out[n + i] = (px[i * 4 + 1] / 255 - MEAN[1]) / STD[1]
    out[2 * n + i] = (px[i * 4 + 2] / 255 - MEAN[2]) / STD[2]
  }
  return out
}

/**
 * 交互式快速重生成抠图（供 MaskEditor 涂抹修补或点选区块后毫秒级重建贴纸）：
 * - 上采样软蒙版至原图主体窗口
 * - 当 snapEdges !== false 时执行 O(N) 3x3 协方差 RGB 彩色引导滤波，使蒙版边缘吸附真实色彩边界
 * - 对半透明边缘像素执行前景颜色去杂色（消除白边贴纸内部的暗色/杂色光晕环）
 */
export function rebuildCutoutFromMask(
  photo: HTMLCanvasElement,
  editedMask: Float32Array,
  maskW: number,
  maskH: number,
  blobs?: CandidateBlob[],
  snapEdges = true,
): DetailedCutoutResult {
  const n = maskW * maskH
  const cleanMask = new Float32Array(n)
  const len = Math.min(n, editedMask.length)
  for (let i = 0; i < len; i++) {
    const v = editedMask[i]
    cleanMask[i] = v <= 0 ? 0 : v >= 1 ? 1 : v
  }

  const bounds = measureMaskBounds(cleanMask, maskW, maskH, 0.06)
  const ok = bounds.hasForeground && bounds.coverage > 0.003
  if (!ok) {
    return createFallbackCutoutResult(photo, cleanMask, maskW, maskH, blobs ?? [], bounds.coverage)
  }

  const box = scaleBoxToPhoto(bounds.box, maskW, maskH, photo.width, photo.height)
  const guideRadius = Math.max(4, Math.min(8, Math.round(Math.max(box.w, box.h) * 0.008)))
  // 向四周多取一圈上下文像素，确保引导滤波与局部背景色估计都能采样到主体紧邻的真实背景
  const ctxPad = guideRadius * 2 + 10
  const winX0 = Math.max(0, box.x - ctxPad)
  const winY0 = Math.max(0, box.y - ctxPad)
  const winX1 = Math.min(photo.width, box.x + box.w + ctxPad)
  const winY1 = Math.min(photo.height, box.y + box.h + ctxPad)
  const winW = Math.max(1, winX1 - winX0)
  const winH = Math.max(1, winY1 - winY0)

  const winCanvas = makeCanvas(winW, winH)
  const winCtx = winCanvas.getContext('2d', { willReadFrequently: true })!
  winCtx.imageSmoothingQuality = 'high'
  winCtx.drawImage(photo, winX0, winY0, winW, winH, 0, 0, winW, winH)
  const winImg = winCtx.getImageData(0, 0, winW, winH)

  // 将 maskW x maskH 软蒙版对应的子窗口双线性上采样到高清局部窗口 winW x winH
  const maskSubBox = {
    x: (winX0 / photo.width) * maskW,
    y: (winY0 / photo.height) * maskH,
    w: (winW / photo.width) * maskW,
    h: (winH / photo.height) * maskH,
  }
  const upsampledAlpha = resizeFloatMask(cleanMask, maskW, maskH, winW, winH, maskSubBox)

  const refinedAlpha = snapEdges
    ? guidedFilterRgb(winImg.data, upsampledAlpha, winW, winH, guideRadius, 1e-3)
    : upsampledAlpha

  decontaminateForegroundRgba(winImg.data, refinedAlpha, winW, winH, guideRadius + 4)
  winCtx.putImageData(winImg, 0, 0)

  // 按精细化后的真实非透明边界微调裁剪框到 box
  const cut = makeCanvas(box.w, box.h)
  const cutCtx = cut.getContext('2d')!
  cutCtx.drawImage(winCanvas, box.x - winX0, box.y - winY0, box.w, box.h, 0, 0, box.w, box.h)

  return {
    cut,
    box,
    coverage: bounds.coverage,
    ok: true,
    rawMask: cleanMask,
    maskW,
    maskH,
    blobs: blobs ?? [],
  }
}

export async function cutout(photo: HTMLCanvasElement): Promise<DetailedCutoutResult> {
  const { maskW, maskH } = computeMaskDims(photo.width, photo.height, MASK_MAX_SIDE)

  // 1. Android 原生壳内优先尝试 Google ML Kit Subject Segmentation（走硬件 NPU/GPU，失败无缝回退）
  if (isNative) {
    const nativeRes = await nativeSubjectMask(photo)
    if (nativeRes) {
      const rawMask = resizeFloatMask(nativeRes.mask, nativeRes.width, nativeRes.height, maskW, maskH)
      const quality = evaluateMaskQuality(rawMask, maskW, maskH)
      const { blobs, filteredMask } = extractCandidateBlobs(rawMask, maskW, maskH)
      if (quality.ok && blobs.length > 0) {
        const built = rebuildCutoutFromMask(photo, filteredMask, maskW, maskH, blobs, true)
        if (built.ok) return built
      }
      // 若原生模型未检出有效主体，继续尝试端侧 ONNX 兜底以防极小静物漏检
    }
  }

  // 2. Web Worker ONNX 分割：第一遍全图保持长宽比 Letterbox 推理
  const fullBox: Box = { x: 0, y: 0, w: photo.width, h: photo.height }
  const pass1 = toLetterboxSegTensor(photo, fullBox, SEG_INPUT_SIZE, SEG_NORM_MODE)
  const seg1 = await segment(pass1.tensor, SEG_INPUT_SIZE)
  let rawMask = unpadLetterboxMask(seg1.mask, pass1.spec, maskW, maskH)

  const quality1 = evaluateMaskQuality(rawMask, maskW, maskH)
  // 若四周边框占满（桌面/白墙背景）或全图大面积涂满，直接走拍立得兜底
  if (quality1.reason === 'border_wall' || quality1.reason === 'too_large') {
    const { blobs } = extractCandidateBlobs(rawMask, maskW, maskH)
    return createFallbackCutoutResult(photo, rawMask, maskW, maskH, blobs, quality1.coverage)
  }

  const pass1Extracted = extractCandidateBlobs(rawMask, maskW, maskH)
  const bounds1 = measureMaskBounds(pass1Extracted.filteredMask, maskW, maskH)

  // 3. 第二遍 Coarse-to-Fine 局部高清重分割：针对占比 < 40% 且未撑满画幅的中小主体，在 1280px 原图上外扩 22% 局部精修
  if (bounds1.hasForeground && quality1.fgTopDecile >= 0.36) {
    const photoBox1 = scaleBoxToPhoto(bounds1.box, maskW, maskH, photo.width, photo.height)
    const cropBox = planSecondPassCrop(photo.width, photo.height, photoBox1, bounds1.coverage, 0.22)
    if (cropBox) {
      try {
        const pass2 = toLetterboxSegTensor(photo, cropBox, SEG_INPUT_SIZE, SEG_NORM_MODE)
        const seg2 = await segment(pass2.tensor, SEG_INPUT_SIZE)
        rawMask = blendCropMaskIntoFull(
          rawMask,
          maskW,
          maskH,
          photo.width,
          photo.height,
          cropBox,
          seg2.mask,
          pass2.spec,
        )
      } catch {
        // 第二遍局部精修若异常，平稳保留第一遍结果
      }
    }
  }

  // 4. 最终置信度与多连通域检验 + 彩色引导滤波与前景去杂色
  const finalQuality = evaluateMaskQuality(rawMask, maskW, maskH)
  const { blobs, filteredMask } = extractCandidateBlobs(rawMask, maskW, maskH)
  if (!finalQuality.ok || blobs.length === 0) {
    return createFallbackCutoutResult(photo, rawMask, maskW, maskH, blobs, finalQuality.coverage)
  }

  const result = rebuildCutoutFromMask(photo, filteredMask, maskW, maskH, blobs, true)
  if (!result.ok) {
    return createFallbackCutoutResult(photo, rawMask, maskW, maskH, blobs, finalQuality.coverage)
  }
  return result
}

/**
 * 识别主体是什么（过渡保留，保证当前 CaptureSheet 独立 tsc 通过；@integrator 将切换至 src/ai/recognize.ts）
 */
export async function recognize(photo: HTMLCanvasElement, box: Box): Promise<Float32Array> {
  const W = photo.width
  const H = photo.height
  const side = Math.min(Math.max(box.w, box.h) * 1.12, Math.max(W, H))
  const sq: Box = { x: box.x + box.w / 2 - side / 2, y: box.y + box.h / 2 - side / 2, w: side, h: side }
  sq.x = Math.min(Math.max(sq.x, 0), Math.max(0, W - side))
  sq.y = Math.min(Math.max(sq.y, 0), Math.max(0, H - side))
  sq.w = Math.min(side, W)
  sq.h = Math.min(side, H)
  const short = Math.min(W, H)
  const views = [
    toClsTensor(photo, sq, CLS, false),
    toClsTensor(photo, sq, CLS, true),
    toClsTensor(photo, { x: 0, y: 0, w: W, h: H }, CLS, false),
    toClsTensor(photo, { x: (W - short) / 2, y: (H - short) / 2, w: short, h: short }, CLS, false),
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
  maxSide = 800,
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

/** 原图存一份缩小过的 JPEG（长边 1080，保留备用） */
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
