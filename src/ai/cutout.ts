// 抠图管线：照片 → 原生 ML Kit（保留高清 ≤1024px）或双阶段 Letterbox 分割（TRACER-TE3）
// → 双阈值滞后多区块筛选 → Worker 离线程 6 阶段 2nd-Pass 精细化（Auto-Trimap + 2-Pass 引导滤波 + 色线 Matting + 5 层金字塔去杂色）
// → 精确 2D EDT SDF 模切白边贴纸
import { nativeSubjectMask } from '../lib/native-cutout'
import { isNative } from '../lib/platform'
import { segment } from './client'
import {
  type CandidateBlob,
  type LetterboxSpec,
  type RefineBox,
  blendCropMaskIntoFull,
  computeLetterbox,
  computeMaskDims,
  evaluateMaskQuality,
  extractCandidateBlobs,
  fillLetterboxPaddingRgba,
  measureMaskBounds,
  planSecondPassCrop,
  refineCutoutGlobal,
  renderStickerBorderLayers,
  resizeFloatMask,
  rgbaToNchwTensor,
  scaleBoxToPhoto,
  unpadLetterboxMask,
} from './mask-refine'
import { refineGlobalOffThread, renderBordersOffThread } from './mask-worker-client'
import { hasPhotoDetail } from './photo-quality'
import { SEG_INPUT_SIZE } from './seg-engine'

export type { CandidateBlob }

/** 原图长宽比下的工作软蒙版长边尺寸（提升至 768，完整保留 Pass-2 高清细节与 WYSIWYG 边缘） */
const MASK_MAX_SIDE = 768

export type StickerStyle = 'outline' | 'cream' | 'stamp' | 'clean' | 'polaroid'

export interface MakeStickerOptions {
  maxSide?: number
  polaroidDate?: string
  polaroidCaption?: string
}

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
  /** 供 MaskEditor WYSIWYG 修补与 recognize 前景聚焦使用的精修后软蒙版 (0..1, length = maskW * maskH) */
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
 * 保持长宽比将原图指定区域绘制到 SEG_INPUT_SIZE 正方形，边缘延拓补齐后按 ImageNet mean/std 转为 NCHW 张量
 */
function toLetterboxSegTensor(
  src: HTMLCanvasElement,
  crop: Box,
): { tensor: Float32Array; spec: LetterboxSpec } {
  const size = SEG_INPUT_SIZE
  const spec = computeLetterbox(crop.w, crop.h, size)
  const c = makeCanvas(size, size)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, spec.padX, spec.padY, spec.innerW, spec.innerH)
  const imgData = ctx.getImageData(0, 0, size, size)
  fillLetterboxPaddingRgba(imgData.data, spec)
  return {
    tensor: rgbaToNchwTensor(imgData.data, size, size),
    spec,
  }
}

/** 将原图高清主体窗口精修后的 alpha 映射回 maskW x maskH 软蒙版（实现与 MaskEditor 100% WYSIWYG 对齐） */
function projectRefinedWindowToMask(
  baseMask: Float32Array,
  maskW: number,
  maskH: number,
  photoW: number,
  photoH: number,
  winX0: number,
  winY0: number,
  winW: number,
  winH: number,
  refinedWinAlpha: Float32Array,
): Float32Array {
  const out = new Float32Array(baseMask)
  const mx0 = Math.max(0, Math.floor((winX0 / photoW) * maskW))
  const my0 = Math.max(0, Math.floor((winY0 / photoH) * maskH))
  const mx1 = Math.min(maskW, Math.ceil(((winX0 + winW) / photoW) * maskW))
  const my1 = Math.min(maskH, Math.ceil(((winY0 + winH) / photoH) * maskH))

  for (let my = my0; my < my1; my++) {
    const py = ((my + 0.5) / maskH) * photoH - winY0
    if (py < 0 || py >= winH) continue
    const sy = Math.min(winH - 1, Math.max(0, py - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(winH - 1, y0 + 1)
    const wy = sy - y0
    const r0 = y0 * winW
    const r1 = y1 * winW
    const dstRow = my * maskW
    for (let mx = mx0; mx < mx1; mx++) {
      const px = ((mx + 0.5) / maskW) * photoW - winX0
      if (px < 0 || px >= winW) continue
      const sx = Math.min(winW - 1, Math.max(0, px - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(winW - 1, x0 + 1)
      const wx = sx - x0
      const v =
        (refinedWinAlpha[r0 + x0] * (1 - wx) + refinedWinAlpha[r0 + x1] * wx) * (1 - wy) +
        (refinedWinAlpha[r1 + x0] * (1 - wx) + refinedWinAlpha[r1 + x1] * wx) * wy
      out[dstRow + mx] = v <= 0 ? 0 : v >= 1 ? 1 : v
    }
  }
  return out
}

interface PreparedCutoutWindow {
  cleanMask: Float32Array
  box: Box
  coverage: number
  winX0: number
  winY0: number
  winW: number
  winH: number
  winCanvas: HTMLCanvasElement
  winCtx: CanvasRenderingContext2D
  winImg: ImageData
  upsampledAlpha: Float32Array
}

function prepareCutoutWindow(
  photo: HTMLCanvasElement,
  editedMask: Float32Array,
  maskW: number,
  maskH: number,
): PreparedCutoutWindow | { fallback: DetailedCutoutResult } {
  const n = maskW * maskH
  const cleanMask = new Float32Array(n)
  const len = Math.min(n, editedMask.length)
  for (let i = 0; i < len; i++) {
    const v = editedMask[i]
    cleanMask[i] = Number.isFinite(v) ? (v <= 0 ? 0 : v >= 1 ? 1 : v) : 0
  }

  const bounds = measureMaskBounds(cleanMask, maskW, maskH, 0.05)
  const ok = bounds.hasForeground && bounds.coverage > 0.0025
  if (!ok) {
    return { fallback: createFallbackCutoutResult(photo, cleanMask, maskW, maskH, [], bounds.coverage) }
  }

  const box = scaleBoxToPhoto(bounds.box, maskW, maskH, photo.width, photo.height)
  const ctxPad = Math.max(24, Math.min(48, Math.round(Math.max(box.w, box.h) * 0.032)))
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

  const maskSubBox = {
    x: (winX0 / photo.width) * maskW,
    y: (winY0 / photo.height) * maskH,
    w: (winW / photo.width) * maskW,
    h: (winH / photo.height) * maskH,
  }
  const upsampledAlpha = resizeFloatMask(cleanMask, maskW, maskH, winW, winH, maskSubBox)

  return {
    cleanMask,
    box,
    coverage: bounds.coverage,
    winX0,
    winY0,
    winW,
    winH,
    winCanvas,
    winCtx,
    winImg,
    upsampledAlpha,
  }
}

function finalizeCutoutWindow(
  photo: HTMLCanvasElement,
  prep: PreparedCutoutWindow,
  refinedAlpha: Float32Array,
  refinedRgba: Uint8ClampedArray | undefined,
  maskW: number,
  maskH: number,
  blobs: CandidateBlob[] | undefined,
  snapEdges: boolean,
): DetailedCutoutResult {
  const { cleanMask, winX0, winY0, winW, winH, winCanvas, winCtx, winImg } = prep
  if (refinedRgba && refinedRgba.length === winImg.data.length) {
    winImg.data.set(refinedRgba)
  }
  winCtx.putImageData(winImg, 0, 0)

  // 按精修后的真实非透明区域微调裁剪框
  const winBounds = measureMaskBounds(refinedAlpha, winW, winH, 0.04)
  if (!winBounds.hasForeground) {
    return createFallbackCutoutResult(photo, cleanMask, maskW, maskH, blobs ?? [], 0)
  }

  const padPx = 2
  const cx0 = Math.max(0, winBounds.box.x - padPx)
  const cy0 = Math.max(0, winBounds.box.y - padPx)
  const cx1 = Math.min(winW, winBounds.box.x + winBounds.box.w + padPx)
  const cy1 = Math.min(winH, winBounds.box.y + winBounds.box.h + padPx)
  const finalBox: Box = {
    x: winX0 + cx0,
    y: winY0 + cy0,
    w: Math.max(1, cx1 - cx0),
    h: Math.max(1, cy1 - cy0),
  }

  const cut = makeCanvas(finalBox.w, finalBox.h)
  const cutCtx = cut.getContext('2d')!
  cutCtx.drawImage(winCanvas, cx0, cy0, finalBox.w, finalBox.h, 0, 0, finalBox.w, finalBox.h)

  // 若运行了自动 2nd-Pass 边缘吸附，将精修后的高清 alpha 写回 rawMask，保证 MaskEditor 打开即见 WYSIWYG 效果
  const finalMask = snapEdges
    ? projectRefinedWindowToMask(cleanMask, maskW, maskH, photo.width, photo.height, winX0, winY0, winW, winH, refinedAlpha)
    : cleanMask

  let solid = 0
  for (let i = 0; i < finalMask.length; i++) if (finalMask[i] > 0.45) solid++
  const coverage = finalMask.length > 0 ? solid / finalMask.length : prep.coverage

  return {
    cut,
    box: finalBox,
    coverage,
    ok: coverage > 0.002,
    rawMask: finalMask,
    maskW,
    maskH,
    blobs: blobs ?? [],
  }
}

/**
 * 同步快速重生成抠图（供 MaskEditor 完成应用或同步场景调用）：
 * - 当 snapEdges === false（MaskEditor 确认应用）：跳过全局引导滤波，仅运行 5 层金字塔去杂色 + 精确裁切，100% 保留用户精修边缘！
 * - 当 snapEdges === true：运行完整 2nd-Pass 精修并将精修结果回写至 rawMask。
 */
export function rebuildCutoutFromMask(
  photo: HTMLCanvasElement,
  editedMask: Float32Array,
  maskW: number,
  maskH: number,
  blobs?: CandidateBlob[],
  snapEdges = true,
): DetailedCutoutResult {
  const prep = prepareCutoutWindow(photo, editedMask, maskW, maskH)
  if ('fallback' in prep) {
    return { ...prep.fallback, blobs: blobs ?? [] }
  }
  const refined = refineCutoutGlobal(prep.winImg.data, prep.upsampledAlpha, prep.winW, prep.winH, {
    cleanTopology: snapEdges,
    snapEdges,
    decontaminate: true,
  })
  return finalizeCutoutWindow(photo, prep, refined.alpha, refined.rgba, maskW, maskH, blobs, snapEdges)
}

/** 异步离线程版 2nd-Pass 重建（供 cutout() 自动管线使用，不阻塞 UI 动画） */
export async function rebuildCutoutFromMaskAsync(
  photo: HTMLCanvasElement,
  editedMask: Float32Array,
  maskW: number,
  maskH: number,
  blobs?: CandidateBlob[],
  snapEdges = true,
): Promise<DetailedCutoutResult> {
  const prep = prepareCutoutWindow(photo, editedMask, maskW, maskH)
  if ('fallback' in prep) {
    return { ...prep.fallback, blobs: blobs ?? [] }
  }
  const refined = await refineGlobalOffThread(prep.winImg.data, prep.upsampledAlpha, prep.winW, prep.winH, {
    cleanTopology: snapEdges,
    snapEdges,
    decontaminate: true,
  })
  return finalizeCutoutWindow(photo, prep, refined.alpha, refined.rgba, maskW, maskH, blobs, snapEdges)
}

export async function cutout(
  photo: HTMLCanvasElement,
  { signal }: { signal?: AbortSignal } = {},
): Promise<DetailedCutoutResult> {
  signal?.throwIfAborted()
  if (!hasPhotoDetail(photo)) return createFallbackCutoutResult(photo)
  const { maskW, maskH } = computeMaskDims(photo.width, photo.height, MASK_MAX_SIDE)

  // 1. Android 原生壳内优先尝试 Google ML Kit Subject Segmentation（保留原生 ≤1024px 高清蒙版，绝不降采样回 448px）
  if (isNative) {
    const nativeRes = await nativeSubjectMask(photo)
    signal?.throwIfAborted()
    if (nativeRes) {
      let nMask = nativeRes.mask
      let nW = nativeRes.width
      let nH = nativeRes.height
      if (Math.max(nW, nH) > 1024) {
        const capped = computeMaskDims(nW, nH, 1024)
        nMask = resizeFloatMask(nMask, nW, nH, capped.maskW, capped.maskH)
        nW = capped.maskW
        nH = capped.maskH
      }
      const quality = evaluateMaskQuality(nMask, nW, nH)
      const { blobs, filteredMask } = extractCandidateBlobs(nMask, nW, nH)
      if (quality.ok && blobs.length > 0) {
        const built = await rebuildCutoutFromMaskAsync(photo, filteredMask, nW, nH, blobs, true)
        signal?.throwIfAborted()
        if (built.ok) return built
      }
      // 若原生模型未检出有效主体，继续尝试端侧 ONNX 兜底以防极小静物漏检
    }
  }

  // 2. Web Worker ONNX 分割（内置 TRACER-TE3 384x384）
  const fullBox: Box = { x: 0, y: 0, w: photo.width, h: photo.height }
  const pass1 = toLetterboxSegTensor(photo, fullBox)
  const seg1 = await segment(pass1.tensor, SEG_INPUT_SIZE)
  signal?.throwIfAborted()
  let rawMask = unpadLetterboxMask(seg1.mask, pass1.spec, maskW, maskH)

  const quality1 = evaluateMaskQuality(rawMask, maskW, maskH)
  if (quality1.reason === 'border_wall' || quality1.reason === 'too_large') {
    const { blobs } = extractCandidateBlobs(rawMask, maskW, maskH)
    return createFallbackCutoutResult(photo, rawMask, maskW, maskH, blobs, quality1.coverage)
  }

  let extracted = extractCandidateBlobs(rawMask, maskW, maskH)
  let finalQuality = quality1
  const bounds1 = measureMaskBounds(extracted.filteredMask, maskW, maskH)

  // 3. 第二遍 Coarse-to-Fine 局部高清重分割：放宽触发条件（coverage < 0.65 且主体长边 < 85%），并直接融合进 768px 高清工作蒙版
  if (bounds1.hasForeground && quality1.fgTopDecile >= 0.36) {
    const photoBox1 = scaleBoxToPhoto(bounds1.box, maskW, maskH, photo.width, photo.height)
    const cropBox = planSecondPassCrop(photo.width, photo.height, photoBox1, bounds1.coverage, 0.22)
    if (cropBox) {
      try {
        const pass2 = toLetterboxSegTensor(photo, cropBox)
        const seg2 = await segment(pass2.tensor, SEG_INPUT_SIZE)
        signal?.throwIfAborted()
        const blended = blendCropMaskIntoFull(
          rawMask,
          maskW,
          maskH,
          photo.width,
          photo.height,
          cropBox,
          seg2.mask,
          pass2.spec,
        )
        // 第二遍有时会漏掉第一遍已识别的主体。只接受质量达标的局部结果。
        const quality2 = evaluateMaskQuality(blended, maskW, maskH)
        if (quality2.ok) {
          const next = extractCandidateBlobs(blended, maskW, maskH)
          if (next.blobs.length > 0) {
            rawMask = blended
            finalQuality = quality2
            extracted = next
          }
        }
      } catch {
        signal?.throwIfAborted()
        // 第二遍局部精修若异常，平稳保留第一遍结果
      }
    }
  }

  // 4. 最终置信度与滞后多连通域检验 + Worker 离线程 6 阶段 2nd-Pass 精细化
  const { blobs, filteredMask } = extracted
  if (!finalQuality.ok || blobs.length === 0) {
    return createFallbackCutoutResult(photo, rawMask, maskW, maskH, blobs, finalQuality.coverage)
  }

  const result = await rebuildCutoutFromMaskAsync(photo, filteredMask, maskW, maskH, blobs, true)
  signal?.throwIfAborted()
  if (!result.ok) {
    return createFallbackCutoutResult(photo, rawMask, maskW, maskH, blobs, finalQuality.coverage)
  }
  return result
}

/**
 * 局部框选/圈选 AI 重抠（供 MaskEditor 的「AI重抠」按钮调用）：
 * - 在用户框选区域外扩 25% 背景上下文后运行当前 ONNX 模型推理
 * - 严格在局部窗口运行 2nd-Pass 精细化（Auto-Trimap + Guided Filter + Color-Line Matting）
 * - 将结果按平滑羽化无缝融回 currentMask 内的 roiBox 区域，返回更新后的全图 maskW * maskH 软蒙版
 */
export async function runBoxRecut(
  photo: HTMLCanvasElement,
  currentMask: Float32Array,
  maskW: number,
  maskH: number,
  roiBox: RefineBox,
): Promise<Float32Array> {
  const n = maskW * maskH
  const out = new Float32Array(n)
  out.set(currentMask.subarray(0, Math.min(n, currentMask.length)))

  const rx0 = Math.max(0, Math.floor(roiBox.x))
  const ry0 = Math.max(0, Math.floor(roiBox.y))
  const rx1 = Math.min(maskW, Math.ceil(roiBox.x + roiBox.w))
  const ry1 = Math.min(maskH, Math.ceil(roiBox.y + roiBox.h))
  const rw = rx1 - rx0
  const rh = ry1 - ry0
  if (rw < 4 || rh < 4) return out

  // 映射到原图坐标并外扩 ~25% 上下文（最少 36px），让分割模型能看清周边背景
  const sx = photo.width / maskW
  const sy = photo.height / maskH
  const pRoiX0 = rx0 * sx
  const pRoiY0 = ry0 * sy
  const pRoiW = rw * sx
  const pRoiH = rh * sy
  const pad = Math.max(36, Math.round(Math.max(pRoiW, pRoiH) * 0.25))

  const cropX0 = Math.max(0, Math.floor(pRoiX0 - pad))
  const cropY0 = Math.max(0, Math.floor(pRoiY0 - pad))
  const cropX1 = Math.min(photo.width, Math.ceil(pRoiX0 + pRoiW + pad))
  const cropY1 = Math.min(photo.height, Math.ceil(pRoiY0 + pRoiH + pad))
  const cropBox: Box = {
    x: cropX0,
    y: cropY0,
    w: Math.max(16, cropX1 - cropX0),
    h: Math.max(16, cropY1 - cropY0),
  }

  const cropTensor = toLetterboxSegTensor(photo, cropBox)
  const seg = await segment(cropTensor.tensor, SEG_INPUT_SIZE)

  // 在局部原图分辨率（长边上限 640px 兼顾锐度与速度）运行 2nd-Pass 精细化
  const refDims = computeMaskDims(cropBox.w, cropBox.h, 640)
  const cropCoarse = unpadLetterboxMask(seg.mask, cropTensor.spec, refDims.maskW, refDims.maskH)

  const cropCanvas = makeCanvas(refDims.maskW, refDims.maskH)
  const cctx = cropCanvas.getContext('2d', { willReadFrequently: true })!
  cctx.imageSmoothingQuality = 'high'
  cctx.drawImage(photo, cropBox.x, cropBox.y, cropBox.w, cropBox.h, 0, 0, refDims.maskW, refDims.maskH)
  const cropImg = cctx.getImageData(0, 0, refDims.maskW, refDims.maskH)

  const refined = await refineGlobalOffThread(cropImg.data, cropCoarse, refDims.maskW, refDims.maskH, {
    cleanTopology: true,
    snapEdges: true,
    decontaminate: false,
  })

  // 将精修后的局部蒙版精确重采样回 roiBox，并在非画幅边缘的 roiBox 内缘做平滑羽化融合
  const subBox: RefineBox = {
    x: ((pRoiX0 - cropBox.x) / cropBox.w) * refDims.maskW,
    y: ((pRoiY0 - cropBox.y) / cropBox.h) * refDims.maskH,
    w: (pRoiW / cropBox.w) * refDims.maskW,
    h: (pRoiH / cropBox.h) * refDims.maskH,
  }
  const roiRefined = resizeFloatMask(refined.alpha, refDims.maskW, refDims.maskH, rw, rh, subBox)

  const featherX = Math.max(2, Math.min(8, Math.round(rw * 0.08)))
  const featherY = Math.max(2, Math.min(8, Math.round(rh * 0.08)))
  const fadeL = rx0 > 1
  const fadeR = rx1 < maskW - 1
  const fadeT = ry0 > 1
  const fadeB = ry1 < maskH - 1

  for (let ly = 0; ly < rh; ly++) {
    let wy = 1
    if (fadeT && ly < featherY) wy = Math.min(wy, (ly + 0.5) / featherY)
    if (fadeB && rh - 1 - ly < featherY) wy = Math.min(wy, (rh - 0.5 - ly) / featherY)
    wy = wy * wy * (3 - 2 * wy)

    const dstRow = (ry0 + ly) * maskW
    const srcRow = ly * rw
    for (let lx = 0; lx < rw; lx++) {
      let wx = 1
      if (fadeL && lx < featherX) wx = Math.min(wx, (lx + 0.5) / featherX)
      if (fadeR && rw - 1 - lx < featherX) wx = Math.min(wx, (rw - 0.5 - lx) / featherX)
      wx = wx * wx * (3 - 2 * wx)

      const w = wx * wy
      const idx = dstRow + rx0 + lx
      out[idx] = out[idx] * (1 - w) + roiRefined[srcRow + lx] * w
    }
  }

  return out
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

const POLAROID_FONT =
  '"LXGW WenKai Screen","LXGW WenKai","Kaiti SC","STKaiti","KaiTi","Yuanti SC","PingFang SC","Noto Sans SC",system-ui,sans-serif'

function tintBorderRgba(rgba: Uint8ClampedArray, r: number, g: number, b: number): Uint8ClampedArray {
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] > 0) {
      rgba[i] = r
      rgba[i + 1] = g
      rgba[i + 2] = b
    }
  }
  return rgba
}

function rgbaToCanvas(rgba: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const c = makeCanvas(w, h)
  const ctx = c.getContext('2d')!
  const imgData = ctx.createImageData(w, h)
  imgData.data.set(rgba)
  ctx.putImageData(imgData, 0, 0)
  return c
}

/**
 * 生成贴纸图：
 * - outline: 精确 2D EDT SDF 手账风光滑白边
 * - cream: 复古奶油黄底边 (#fff3d6) + 细暖棕外描边 (#d8c09c)
 * - stamp: 邮票齿孔边 + 暖白相纸底 + 精致双层内框
 * - clean: 无边抠图
 * - polaroid: 拍立得相框（支持底部手写体日期与短标题水印）
 */
export function makeSticker(
  photo: HTMLCanvasElement,
  res: CutoutResult,
  style: StickerStyle,
  opts?: MakeStickerOptions,
): HTMLCanvasElement {
  const frame = prepareSticker(photo, res, style, opts)
  if (frame.canvas) return frame.canvas
  return compositeSticker(frame, renderStickerBorderLayers(frame.alpha, frame.w, frame.h, frame.radii))
}

/** 与同步预览共用尺寸和合成逻辑。批量导入时将距离变换交给 mask worker。 */
export async function makeStickerAsync(
  photo: HTMLCanvasElement,
  res: CutoutResult,
  style: StickerStyle,
  opts?: MakeStickerOptions,
): Promise<HTMLCanvasElement> {
  const frame = prepareSticker(photo, res, style, opts)
  if (frame.canvas) return frame.canvas
  const layers = await renderBordersOffThread(frame.alpha, frame.w, frame.h, frame.radii)
  return compositeSticker(frame, layers)
}

interface BorderFrame {
  canvas?: never
  w: number
  h: number
  pad: number
  cut: HTMLCanvasElement
  alpha: Uint8Array
  radii: number[]
}

function prepareSticker(
  photo: HTMLCanvasElement,
  res: CutoutResult,
  style: StickerStyle,
  opts?: MakeStickerOptions,
): BorderFrame | { canvas: HTMLCanvasElement } {
  const resolvedOpts: MakeStickerOptions = opts ?? {}
  const maxSide = resolvedOpts.maxSide ?? 800

  if (style === 'polaroid' || (!res.ok && style !== 'stamp')) {
    return { canvas: makePolaroid(photo, res, maxSide, resolvedOpts) }
  }
  if (style === 'stamp') {
    return { canvas: makeStamp(photo, res, maxSide) }
  }

  const cut = fit(res.cut, maxSide)
  if (style === 'clean') return { canvas: cut }

  const r = Math.max(5, Math.round(Math.max(cut.width, cut.height) * 0.024))
  const isCream = style === 'cream'
  const hairline = isCream ? Math.max(1.5, Math.min(2.6, r * 0.18)) : 0
  const pad = r + Math.ceil(hairline) + 3
  const w = cut.width + pad * 2
  const h = cut.height + pad * 2

  // 提取 cut 的 Alpha 通道放入带外扩画布，用精确 O(N) 2D EDT SDF 渲染完美光滑模切边
  const cctx = cut.getContext('2d', { willReadFrequently: true })!
  const cutData = cctx.getImageData(0, 0, cut.width, cut.height).data
  const paddedAlpha = new Uint8Array(w * h)
  for (let y = 0; y < cut.height; y++) {
    const srcRow = y * cut.width * 4
    const dstRow = (y + pad) * w + pad
    for (let x = 0; x < cut.width; x++) {
      paddedAlpha[dstRow + x] = cutData[srcRow + x * 4 + 3]
    }
  }

  return { w, h, pad, cut, alpha: paddedAlpha, radii: isCream ? [r + hairline, r] : [r] }
}

function compositeSticker({ w, h, pad, cut }: BorderFrame, [outer, inner]: Uint8ClampedArray[]) {
  if (inner) {
    // 复古奶油贴纸：外圈细暖棕描边 (#d8c09c) + 内层奶油黄模切边 (#fff3d6)
    tintBorderRgba(outer, 216, 192, 156)
    tintBorderRgba(inner, 255, 243, 214)
  }
  const out = rgbaToCanvas(outer, w, h)
  const ctx = out.getContext('2d')!
  if (inner) ctx.drawImage(rgbaToCanvas(inner, w, h), 0, 0)
  ctx.drawImage(cut, pad, pad)
  return out
}

/** 邮票贴纸：暖白纸底 + 四边均匀半圆形齿孔 + 精致内框线 + 主体装裱 */
function makeStamp(photo: HTMLCanvasElement, res: CutoutResult, maxSide: number): HTMLCanvasElement {
  const srcW = res.ok ? res.cut.width : res.box.w
  const srcH = res.ok ? res.cut.height : res.box.h
  const aspect = Math.max(0.76, Math.min(1.3, srcW / Math.max(1, srcH)))

  const targetLong = Math.round(Math.min(maxSide * 0.88, Math.max(320, Math.max(srcW, srcH) * 1.18)))
  const outW = aspect >= 1 ? targetLong : Math.round(targetLong * aspect)
  const outH = aspect >= 1 ? Math.round(targetLong / aspect) : targetLong

  const minSide = Math.min(outW, outH)
  const pr = Math.max(5, Math.round(minSide * 0.025)) // 齿孔半径
  const margin = Math.round(pr * 2.35) // 纸边留白（避开齿孔并留出邮票白框）
  const innerX = margin
  const innerY = margin
  const innerW = Math.max(24, outW - margin * 2)
  const innerH = Math.max(24, outH - margin * 2)

  const out = makeCanvas(outW, outH)
  const ctx = out.getContext('2d')!

  // 1. 暖白纸底
  ctx.fillStyle = '#fffcf5'
  ctx.fillRect(0, 0, outW, outH)

  // 2. 柔和内底衬纸（让浅色主体在邮票框里也有层次）
  ctx.fillStyle = '#f6ecdc'
  ctx.fillRect(innerX, innerY, innerW, innerH)

  // 3. 主体绘制到内框中
  ctx.save()
  ctx.beginPath()
  ctx.rect(innerX, innerY, innerW, innerH)
  ctx.clip()
  ctx.imageSmoothingQuality = 'high'

  if (res.ok) {
    const cut = fit(res.cut, maxSide)
    const padIn = Math.round(Math.min(innerW, innerH) * 0.075)
    const availW = Math.max(8, innerW - padIn * 2)
    const availH = Math.max(8, innerH - padIn * 2)
    const scale = Math.min(availW / cut.width, availH / cut.height)
    const dw = Math.max(1, cut.width * scale)
    const dh = Math.max(1, cut.height * scale)
    const dx = innerX + (innerW - dw) / 2
    const dy = innerY + (innerH - dh) / 2

    ctx.shadowColor = 'rgba(74, 56, 44, 0.14)'
    ctx.shadowBlur = Math.max(4, minSide * 0.015)
    ctx.shadowOffsetY = Math.max(1, minSide * 0.005)
    ctx.drawImage(cut, dx, dy, dw, dh)
    ctx.shadowColor = 'transparent'
  } else {
    const side = Math.min(photo.width, photo.height)
    const cx = res.box.x + res.box.w / 2
    const cy = res.box.y + res.box.h / 2
    const cropRatio = innerW / innerH
    let sw = side
    let sh = side
    if (cropRatio > 1) sh = Math.min(photo.height, sw / cropRatio)
    else sw = Math.min(photo.width, sh * cropRatio)
    const sx = Math.min(Math.max(cx - sw / 2, 0), photo.width - sw)
    const sy = Math.min(Math.max(cy - sh / 2, 0), photo.height - sh)
    ctx.drawImage(photo, sx, sy, sw, sh, innerX, innerY, innerW, innerH)
  }
  ctx.restore()

  // 4. 精致双层邮票内框线
  const outerLine = Math.max(1.1, minSide * 0.003)
  ctx.strokeStyle = 'rgba(148, 118, 88, 0.52)'
  ctx.lineWidth = outerLine
  ctx.strokeRect(innerX + 0.5, innerY + 0.5, innerW - 1, innerH - 1)

  const inset2 = Math.max(3, Math.round(minSide * 0.009))
  ctx.strokeStyle = 'rgba(148, 118, 88, 0.24)'
  ctx.lineWidth = 1
  ctx.strokeRect(innerX + inset2 + 0.5, innerY + inset2 + 0.5, innerW - inset2 * 2 - 1, innerH - inset2 * 2 - 1)

  // 5. 四边均匀半圆形邮票齿孔（对称排布，角点干净）
  const cornerClear = pr * 1.45
  const calcCenters = (len: number): number[] => {
    const span = Math.max(0, len - cornerClear * 2)
    const stepTarget = pr * 3.1
    const count = Math.max(3, Math.round(span / stepTarget) + 1)
    if (count <= 1) return [len / 2]
    const step = span / (count - 1)
    const pts: number[] = []
    for (let i = 0; i < count; i++) pts.push(cornerClear + i * step)
    return pts
  }

  const xs = calcCenters(outW)
  const ys = calcCenters(outH)

  // 齿孔边缘极淡暖棕阴影线，浅底纸张上也清晰可见
  ctx.save()
  ctx.strokeStyle = 'rgba(128, 96, 66, 0.24)'
  ctx.lineWidth = Math.max(1.2, minSide * 0.003)
  ctx.strokeRect(0.6, 0.6, outW - 1.2, outH - 1.2)
  for (const x of xs) {
    ctx.beginPath()
    ctx.arc(x, 0, pr + 0.6, 0, Math.PI)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, outH, pr + 0.6, Math.PI, Math.PI * 2)
    ctx.stroke()
  }
  for (const y of ys) {
    ctx.beginPath()
    ctx.arc(0, y, pr + 0.6, -Math.PI / 2, Math.PI / 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(outW, y, pr + 0.6, Math.PI / 2, Math.PI * 1.5)
    ctx.stroke()
  }
  ctx.restore()

  // 打孔挖空
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = '#000'
  for (const x of xs) {
    ctx.beginPath()
    ctx.arc(x, 0, pr, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(x, outH, pr, 0, Math.PI * 2)
    ctx.fill()
  }
  for (const y of ys) {
    ctx.beginPath()
    ctx.arc(0, y, pr, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(outW, y, pr, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  return out
}

function fitTextEllipsis(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let out = text
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1)
  }
  return out + '…'
}

function makePolaroid(
  photo: HTMLCanvasElement,
  res: CutoutResult,
  maxSide: number,
  opts?: MakeStickerOptions,
): HTMLCanvasElement {
  const side = Math.min(photo.width, photo.height, res.ok ? Math.max(res.box.w, res.box.h) * 1.25 : Infinity)
  const cx = res.box.x + res.box.w / 2
  const cy = res.box.y + res.box.h / 2
  const sx = Math.min(Math.max(cx - side / 2, 0), photo.width - side)
  const sy = Math.min(Math.max(cy - side / 2, 0), photo.height - side)

  const inner = Math.round(Math.min(side, maxSide * 0.8))
  const m = Math.round(inner * 0.06)
  const bottom = Math.round(inner * 0.22)
  const out = makeCanvas(inner + m * 2, inner + m + bottom)
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#fffefb'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(photo, sx, sy, side, side, m, m, inner, inner)

  // 相片内沿细暖框
  ctx.strokeStyle = 'rgba(90, 60, 30, 0.09)'
  ctx.lineWidth = 1
  ctx.strokeRect(m + 0.5, m + 0.5, inner - 1, inner - 1)

  // 底部手写风日期与短标题水印
  const dateText = opts?.polaroidDate?.trim() ?? ''
  const captionText = opts?.polaroidCaption?.trim() ?? ''
  if (dateText || captionText) {
    const bandCenterY = m + inner + bottom * 0.52
    const padX = Math.round(inner * 0.015)
    ctx.save()
    ctx.textBaseline = 'middle'

    if (captionText && dateText) {
      const dateSize = Math.max(11, Math.round(inner * 0.044))
      ctx.font = `500 ${dateSize}px ${POLAROID_FONT}`
      const dateW = ctx.measureText(dateText).width

      const capSize = Math.max(12, Math.round(inner * 0.052))
      ctx.font = `600 ${capSize}px ${POLAROID_FONT}`
      const maxCapW = Math.max(40, inner - dateW - padX * 2 - Math.round(inner * 0.06))
      const fittedCap = fitTextEllipsis(ctx, captionText, maxCapW)

      ctx.fillStyle = '#6b5748'
      ctx.textAlign = 'left'
      ctx.fillText(fittedCap, m + padX, bandCenterY)

      ctx.font = `500 ${dateSize}px ${POLAROID_FONT}`
      ctx.fillStyle = 'rgba(107, 87, 72, 0.78)'
      ctx.textAlign = 'right'
      ctx.fillText(dateText, m + inner - padX, bandCenterY + 0.5)
    } else if (dateText) {
      const dateSize = Math.max(12, Math.round(inner * 0.048))
      ctx.font = `500 ${dateSize}px ${POLAROID_FONT}`
      ctx.fillStyle = 'rgba(107, 87, 72, 0.84)'
      ctx.textAlign = 'right'
      ctx.fillText(dateText, m + inner - padX, bandCenterY)
    } else if (captionText) {
      const capSize = Math.max(12, Math.round(inner * 0.054))
      ctx.font = `600 ${capSize}px ${POLAROID_FONT}`
      ctx.fillStyle = '#6b5748'
      ctx.textAlign = 'center'
      ctx.fillText(fitTextEllipsis(ctx, captionText, inner - padX * 2), out.width / 2, bandCenterY)
    }
    ctx.restore()
  }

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
  const c = makeCanvas(src.width, src.height)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(src, 0, 0)
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('原图保存失败'))), 'image/jpeg', 0.85),
  )
}
