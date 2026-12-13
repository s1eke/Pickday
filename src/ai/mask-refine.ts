// 抠图前后处理、全自动 2nd-Pass 精细化与局部交互 ROI 精修算法（纯 TypedArray 实现，零 DOM 强依赖，Worker/主线程/单测通用）：
// 1. 保持长宽比的 Letterbox 边缘延拓填充与还原 + 支持任意 mean/std 的 NCHW 张量构建
// 2. 双峰置信度分离度 & 画面边框截断检测
// 3. 双阈值滞后连通域提取（seed >= 0.48, grow >= 0.18）、微噪点剔除（<0.1%）与内部微孔填充（<0.08%）
// 4. O(N) 可分离 Felzenszwalb-Huttenlocher 2D 欧氏距离变换（EDT + 最近种子索引）
// 5. 全自动 6 阶段 2nd-Pass 抠图精细化（refineCutoutGlobal）：
//    - 拓扑清理 → 自适应三值图 (Auto-Trimap) → 2-Pass Trimap 约束彩色引导滤波（修复 sub=2 2×2 盒均值下采样）
//    - 最近前景/背景色线 Matting + 自适应边缘紧致化 → 残留浮尘与轮廓抗锯齿
//    - 5 层多尺度金字塔前景颜色估计 / 去杂色（Germer / Forte-Pitié 2020，覆盖 0.02 < α < 0.98，α=0 清零 RGB）
// 6. 精确 2D EDT SDF 光滑白边贴纸描边（renderEdtStickerBorder，彻底替代 28 次盖印）
// 7. 局部 ROI 交互式精修引擎（refineMaskLocalROI）：支持 edge-refine / smart-erase / smart-restore / lasso-auto / lasso-keep / lasso-erase

import { refineStraightEdges } from './straight-edges.ts'

export interface RefineBox {
  x: number
  y: number
  w: number
  h: number
}

export interface CandidateBlob {
  id: number
  box: RefineBox // in maskW x maskH coords
  area: number // 0..1
  score: number // area * gaussianCenterWeight * meanConfidence * borderPenalty
  selected: boolean
  pixels: Uint8Array // length = maskW * maskH, 1 if in blob
}

export interface LetterboxSpec {
  size: number
  srcW: number
  srcH: number
  scale: number
  innerW: number
  innerH: number
  padX: number
  padY: number
}

export interface EdtResult {
  /** 每个像素到最近种子像素的欧氏距离平方（无种子时为 Infinity） */
  distSq: Float32Array
  /** 最近种子像素在一维数组中的索引 y * w + x（无种子时为 -1） */
  nearestIdx: Int32Array
}

export interface GlobalRefineOptions {
  /** 是否执行形态学微尘清理与内部微孔填充（默认 true） */
  cleanTopology?: boolean
  /** 是否执行色彩引导滤波 + 色线 Matting 边缘吸附（默认 true；false 时仅做多尺度前景去杂色） */
  snapEdges?: boolean
  /** 是否同时写入去杂色后的 RGBA 输出（默认 true） */
  decontaminate?: boolean
  /** 跳过小岛清理（如局部 ROI 模式外部处理） */
  skipPostDust?: boolean
}

export interface GlobalRefineResult {
  alpha: Float32Array
  /** 若 decontaminate !== false，返回长度 w*h*4 的去杂色后 RGBA（含最终 alpha 通道） */
  rgba?: Uint8ClampedArray
}

export type LocalRefineMode =
  | 'edge-refine'   // strokeMask = unknown trimap band -> Shared-Sampling Matting + Guided Filter + decontam
  | 'smart-erase'   // strokeMask = BG seed -> Local ROI CIE-Lab GMM + BK GraphCut + Guided Filter + decontam
  | 'smart-restore' // strokeMask = FG seed -> Local ROI CIE-Lab GMM + BK GraphCut + Guided Filter + decontam
  | 'lasso-auto'    // straddling boundary -> auto trimap matting; else clean/keep
  | 'lasso-keep'    // outer ring BG, inner unknown -> Box/Lasso GrabCut
  | 'lasso-erase'   // inside loop BG seed -> edge-respecting GrabCut erase

export interface LocalRefineRequest {
  roiRgba: Uint8ClampedArray | Uint8Array
  roiAlpha: Float32Array
  roiW: number
  roiH: number
  mode: LocalRefineMode
  /** 0 = untouched, non-zero (e.g. 255) = painted/selected */
  strokeMask: Uint8Array
  decontaminate?: boolean
}

export interface LocalRefineResult {
  roiAlpha: Float32Array
  roiRgba?: Uint8ClampedArray
  /** ROI 局部坐标系 [0..roiW, 0..roiH] 内发生变化的紧凑包围盒 */
  dirtyRect: RefineBox
}

const DEFAULT_MEAN: readonly [number, number, number] = [0.485, 0.456, 0.406]
const DEFAULT_STD: readonly [number, number, number] = [0.229, 0.224, 0.225]

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v)
const clamp255 = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v))

// 预计算 sRGB [0..255] -> 线性光查找表（CIE Lab 转换用）
const SRGB_TO_LIN = new Float32Array(256)
for (let i = 0; i < 256; i++) {
  const s = i / 255
  SRGB_TO_LIN[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

function rgb255ToLabNorm(r8: number, g8: number, b8: number, out: Float32Array, offset: number): void {
  const r = SRGB_TO_LIN[r8]
  const g = SRGB_TO_LIN[g8]
  const b = SRGB_TO_LIN[b8]

  // sRGB -> D65 XYZ (归一化到白点 Xn=0.95047, Yn=1.0, Zn=1.08883)
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) * (1 / 0.95047)
  const y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b
  const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) * (1 / 1.08883)

  const fx = x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116
  const fy = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116
  const fz = z > 0.008856 ? Math.cbrt(z) : 7.787 * z + 16 / 116

  // 归一化到 ~[0, 1] 量级：L/100, a/128, b/128
  out[offset] = (1.16 * fy - 0.16)
  out[offset + 1] = (5.0 * (fx - fy)) * (100 / 128)
  out[offset + 2] = (2.0 * (fy - fz)) * (100 / 128)
}

/** 计算保持长宽比缩放至原图软蒙版目标尺寸 (长边默认 768) */
export function computeMaskDims(srcW: number, srcH: number, maxSide = 768): { maskW: number; maskH: number } {
  const w = Math.max(1, Math.round(srcW))
  const h = Math.max(1, Math.round(srcH))
  const k = Math.min(1, maxSide / Math.max(w, h))
  return {
    maskW: Math.max(1, Math.round(w * k)),
    maskH: Math.max(1, Math.round(h * k)),
  }
}

/** 计算保持长宽比居中放入 size x size 正方形的几何参数 */
export function computeLetterbox(srcW: number, srcH: number, size: number): LetterboxSpec {
  const w = Math.max(1, srcW)
  const h = Math.max(1, srcH)
  const scale = size / Math.max(w, h)
  const innerW = Math.min(size, Math.max(1, Math.round(w * scale)))
  const innerH = Math.min(size, Math.max(1, Math.round(h * scale)))
  const padX = Math.floor((size - innerW) / 2)
  const padY = Math.floor((size - innerH) / 2)
  return { size, srcW: w, srcH: h, scale, innerW, innerH, padX, padY }
}

/**
 * 对已经绘制好居中内图 [padX..padX+innerW, padY..padY+innerH] 的 RGBA 像素缓冲区，
 * 用外圈边缘像素向四周延拓填充 Letterbox 留白（避免纯黑/纯灰补边制造人工显著性对比边界）。
 */
export function fillLetterboxPaddingRgba(rgba: Uint8ClampedArray | Uint8Array, spec: LetterboxSpec): void {
  const { size, innerW, innerH, padX, padY } = spec
  const x0 = padX
  const y0 = padY
  const x1 = padX + innerW - 1
  const y1 = padY + innerH - 1

  if (x0 > 0 || x1 < size - 1) {
    for (let y = y0; y <= y1; y++) {
      const row = y * size * 4
      const lOff = row + x0 * 4
      const lr = rgba[lOff]
      const lg = rgba[lOff + 1]
      const lb = rgba[lOff + 2]
      for (let x = 0; x < x0; x++) {
        const p = row + x * 4
        rgba[p] = lr
        rgba[p + 1] = lg
        rgba[p + 2] = lb
        rgba[p + 3] = 255
      }
      const rOff = row + x1 * 4
      const rr = rgba[rOff]
      const rg = rgba[rOff + 1]
      const rb = rgba[rOff + 2]
      for (let x = x1 + 1; x < size; x++) {
        const p = row + x * 4
        rgba[p] = rr
        rgba[p + 1] = rg
        rgba[p + 2] = rb
        rgba[p + 3] = 255
      }
    }
  }

  const rowBytes = size * 4
  if (y0 > 0) {
    const topRow = rgba.subarray(y0 * rowBytes, (y0 + 1) * rowBytes)
    for (let y = 0; y < y0; y++) rgba.set(topRow, y * rowBytes)
  }
  if (y1 < size - 1) {
    const botRow = rgba.subarray(y1 * rowBytes, (y1 + 1) * rowBytes)
    for (let y = y1 + 1; y < size; y++) rgba.set(botRow, y * rowBytes)
  }
}

/**
 * 纯数组双线性重采样 RGBA 局部窗口并边缘延拓生成 size x size RGBA（便于在无 Canvas 环境测试或直接使用）
 */
export function letterboxCropRgba(
  srcRgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  crop: RefineBox,
  size: number,
): { rgba: Uint8Array; spec: LetterboxSpec } {
  const spec = computeLetterbox(crop.w, crop.h, size)
  const out = new Uint8Array(size * size * 4)
  const { innerW, innerH, padX, padY } = spec
  for (let dy = 0; dy < innerH; dy++) {
    const sy = Math.min(srcH - 1, Math.max(0, crop.y + ((dy + 0.5) / innerH) * crop.h - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(srcH - 1, y0 + 1)
    const wy = sy - y0
    for (let dx = 0; dx < innerW; dx++) {
      const sx = Math.min(srcW - 1, Math.max(0, crop.x + ((dx + 0.5) / innerW) * crop.w - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(srcW - 1, x0 + 1)
      const wx = sx - x0

      const p00 = (y0 * srcW + x0) * 4
      const p01 = (y0 * srcW + x1) * 4
      const p10 = (y1 * srcW + x0) * 4
      const p11 = (y1 * srcW + x1) * 4
      const w00 = (1 - wx) * (1 - wy)
      const w01 = wx * (1 - wy)
      const w10 = (1 - wx) * wy
      const w11 = wx * wy

      const dst = ((padY + dy) * size + (padX + dx)) * 4
      out[dst] = Math.round(srcRgba[p00] * w00 + srcRgba[p01] * w01 + srcRgba[p10] * w10 + srcRgba[p11] * w11)
      out[dst + 1] = Math.round(
        srcRgba[p00 + 1] * w00 + srcRgba[p01 + 1] * w01 + srcRgba[p10 + 1] * w10 + srcRgba[p11 + 1] * w11,
      )
      out[dst + 2] = Math.round(
        srcRgba[p00 + 2] * w00 + srcRgba[p01 + 2] * w01 + srcRgba[p10 + 2] * w10 + srcRgba[p11 + 2] * w11,
      )
      out[dst + 3] = 255
    }
  }
  fillLetterboxPaddingRgba(out, spec)
  return { rgba: out, spec }
}

/**
 * 将 width x height RGBA 转为 [1, 3, height, width] NCHW Float32Array。
 */
export function rgbaToNchwTensor(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  mean: readonly [number, number, number] = DEFAULT_MEAN,
  std: readonly [number, number, number] = DEFAULT_STD,
): Float32Array {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const n = w * h
  const inv255 = 1 / 255
  const invStd0 = Math.abs(std[0]) > 1e-8 ? 1 / std[0] : 1
  const invStd1 = Math.abs(std[1]) > 1e-8 ? 1 / std[1] : 1
  const invStd2 = Math.abs(std[2]) > 1e-8 ? 1 / std[2] : 1
  const m0 = mean[0]
  const m1 = mean[1]
  const m2 = mean[2]

  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const p = i * 4
    out[i] = (rgba[p] * inv255 - m0) * invStd0
    out[n + i] = (rgba[p + 1] * inv255 - m1) * invStd1
    out[2 * n + i] = (rgba[p + 2] * inv255 - m2) * invStd2
  }
  return out
}

/**
 * 将模型输出的 size x size 正方形蒙版去白边还原并双线性重采样到原图精确比例 maskW x maskH
 */
export function unpadLetterboxMask(
  squareMask: Float32Array,
  spec: LetterboxSpec,
  maskW: number,
  maskH: number,
): Float32Array {
  const { size, innerW, innerH, padX, padY } = spec
  const out = new Float32Array(maskW * maskH)
  const xMin = padX
  const xMax = padX + innerW - 1
  const yMin = padY
  const yMax = padY + innerH - 1

  for (let y = 0; y < maskH; y++) {
    const sy = Math.min(yMax, Math.max(yMin, padY + ((y + 0.5) / maskH) * innerH - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(yMax, y0 + 1)
    const wy = sy - y0
    const row0 = y0 * size
    const row1 = y1 * size
    const dstRow = y * maskW
    for (let x = 0; x < maskW; x++) {
      const sx = Math.min(xMax, Math.max(xMin, padX + ((x + 0.5) / maskW) * innerW - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(xMax, x0 + 1)
      const wx = sx - x0
      const v0 = squareMask[row0 + x0] * (1 - wx) + squareMask[row0 + x1] * wx
      const v1 = squareMask[row1 + x0] * (1 - wx) + squareMask[row1 + x1] * wx
      const v = v0 * (1 - wy) + v1 * wy
      out[dstRow + x] = v <= 0 ? 0 : v >= 1 ? 1 : v
    }
  }
  return out
}

/** 任意单通道浮点蒙版双线性缩放 (srcW x srcH -> dstW x dstH) */
export function resizeFloatMask(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  subBox?: RefineBox,
): Float32Array {
  const bx = subBox ? subBox.x : 0
  const by = subBox ? subBox.y : 0
  const bw = subBox ? subBox.w : srcW
  const bh = subBox ? subBox.h : srcH
  const out = new Float32Array(dstW * dstH)

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.max(0, by + ((y + 0.5) / dstH) * bh - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(srcH - 1, y0 + 1)
    const wy = sy - y0
    const r0 = y0 * srcW
    const r1 = y1 * srcW
    const dr = y * dstW
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.max(0, bx + ((x + 0.5) / dstW) * bw - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(srcW - 1, x0 + 1)
      const wx = sx - x0
      const v =
        (src[r0 + x0] * (1 - wx) + src[r0 + x1] * wx) * (1 - wy) +
        (src[r1 + x0] * (1 - wx) + src[r1 + x1] * wx) * wy
      out[dr + x] = v <= 0 ? 0 : v >= 1 ? 1 : v
    }
  }
  return out
}

export interface MaskQualityMetrics {
  ok: boolean
  coverage: number
  fgTopDecile: number
  bgMean: number
  separation: number
  perimeterSolidRatio: number
  reason?: string
}

/**
 * 双峰置信度评估 & 画面外框截断检测
 */
export function evaluateMaskQuality(mask: Float32Array, maskW: number, maskH: number): MaskQualityMetrics {
  const n = maskW * maskH
  if (n === 0) {
    return { ok: false, coverage: 0, fgTopDecile: 0, bgMean: 0, separation: 0, perimeterSolidRatio: 0, reason: 'empty' }
  }

  const bins = new Uint32Array(101)
  let solid = 0
  let fgCandCount = 0
  let bgSum = 0
  let bgCount = 0

  for (let i = 0; i < n; i++) {
    const v = mask[i]
    if (v > 0.45) solid++
    if (v >= 0.2) {
      fgCandCount++
      const b = Math.min(100, Math.max(0, Math.round(v * 100)))
      bins[b]++
    } else {
      bgSum += v
      bgCount++
    }
  }

  const coverage = solid / n
  const bgMean = bgCount > 0 ? bgSum / bgCount : 0.5

  const needTop = Math.max(Math.ceil(n * 0.0025), Math.ceil(fgCandCount * 0.1))
  let rem = needTop
  let topSum = 0
  let topTaken = 0
  for (let b = 100; b >= 0 && rem > 0; b--) {
    const c = bins[b]
    if (!c) continue
    const take = Math.min(rem, c)
    topSum += take * (b / 100)
    topTaken += take
    rem -= take
  }
  const fgTopDecile = topTaken > 0 ? topSum / topTaken : 0
  const separation = fgTopDecile - bgMean

  let perimTotal = 0
  let perimSolid = 0
  for (let x = 0; x < maskW; x++) {
    perimTotal += 2
    if (mask[x] > 0.45) perimSolid++
    if (mask[(maskH - 1) * maskW + x] > 0.45) perimSolid++
  }
  for (let y = 1; y < maskH - 1; y++) {
    perimTotal += 2
    if (mask[y * maskW] > 0.45) perimSolid++
    if (mask[y * maskW + maskW - 1] > 0.45) perimSolid++
  }
  const perimeterSolidRatio = perimTotal > 0 ? perimSolid / perimTotal : 0

  if (coverage < 0.008) {
    return { ok: false, coverage, fgTopDecile, bgMean, separation, perimeterSolidRatio, reason: 'too_small' }
  }
  if (coverage > 0.92) {
    return { ok: false, coverage, fgTopDecile, bgMean, separation, perimeterSolidRatio, reason: 'too_large' }
  }
  if (perimeterSolidRatio > 0.74) {
    return { ok: false, coverage, fgTopDecile, bgMean, separation, perimeterSolidRatio, reason: 'border_wall' }
  }
  if (fgTopDecile < 0.5 || separation < 0.32) {
    return { ok: false, coverage, fgTopDecile, bgMean, separation, perimeterSolidRatio, reason: 'low_confidence' }
  }

  return { ok: true, coverage, fgTopDecile, bgMean, separation, perimeterSolidRatio }
}

function boxEdgeGap(a: RefineBox, b: RefineBox): number {
  const dx = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w))
  const dy = Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h))
  return Math.hypot(dx, dy)
}

// ==================== Stage 1: 双阈值滞后连通域、微孔填充与微尘清理 ====================

/**
 * 填充前景内部的微小封闭针孔（面积 < maxHoleRatio * fgArea），同时完整保留杯柄、指环等真实大镂空。
 */
export function fillMaskPinholes(
  mask: Float32Array,
  w: number,
  h: number,
  solidThreshold = 0.48,
  maxHoleRatio = 0.0008,
): void {
  const n = w * h
  if (n < 9) return

  let fgCount = 0
  const isBg = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (mask[i] < solidThreshold) isBg[i] = 1
    else fgCount++
  }
  if (fgCount === 0) return

  const maxHolePix = Math.max(12, Math.round(fgCount * maxHoleRatio))
  const visited = new Uint8Array(n)
  const queue = new Int32Array(n)
  let qHead = 0
  let qTail = 0

  // 1. 从四条画幅外框出发标记外部背景
  const enqueueBorder = (idx: number) => {
    if (isBg[idx] && !visited[idx]) {
      visited[idx] = 1
      queue[qTail++] = idx
    }
  }
  for (let x = 0; x < w; x++) {
    enqueueBorder(x)
    enqueueBorder((h - 1) * w + x)
  }
  for (let y = 1; y < h - 1; y++) {
    enqueueBorder(y * w)
    enqueueBorder(y * w + w - 1)
  }

  while (qHead < qTail) {
    const idx = queue[qHead++]
    const x = idx % w
    const y = (idx / w) | 0
    if (x > 0 && isBg[idx - 1] && !visited[idx - 1]) {
      visited[idx - 1] = 1
      queue[qTail++] = idx - 1
    }
    if (x < w - 1 && isBg[idx + 1] && !visited[idx + 1]) {
      visited[idx + 1] = 1
      queue[qTail++] = idx + 1
    }
    if (y > 0 && isBg[idx - w] && !visited[idx - w]) {
      visited[idx - w] = 1
      queue[qTail++] = idx - w
    }
    if (y < h - 1 && isBg[idx + w] && !visited[idx + w]) {
      visited[idx + w] = 1
      queue[qTail++] = idx + w
    }
  }

  // 2. 遍历所有未访问到的内部封闭空洞，仅填充微小针孔
  const holeList = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    if (!isBg[i] || visited[i]) continue
    let hHead = 0
    let hTail = 0
    visited[i] = 1
    holeList[hTail++] = i
    while (hHead < hTail) {
      const idx = holeList[hHead++]
      const x = idx % w
      const y = (idx / w) | 0
      if (x > 0 && isBg[idx - 1] && !visited[idx - 1]) {
        visited[idx - 1] = 1
        holeList[hTail++] = idx - 1
      }
      if (x < w - 1 && isBg[idx + 1] && !visited[idx + 1]) {
        visited[idx + 1] = 1
        holeList[hTail++] = idx + 1
      }
      if (y > 0 && isBg[idx - w] && !visited[idx - w]) {
        visited[idx - w] = 1
        holeList[hTail++] = idx - w
      }
      if (y < h - 1 && isBg[idx + w] && !visited[idx + w]) {
        visited[idx + w] = 1
        holeList[hTail++] = idx + w
      }
    }
    if (hTail <= maxHolePix) {
      for (let k = 0; k < hTail; k++) mask[holeList[k]] = 1
    }
  }
}

/**
 * 剔除离散微小浮尘（面积 < max(minAbsPx, fgArea * minAreaRatio)）
 */
export function removeMicroSpecks(
  mask: Float32Array,
  w: number,
  h: number,
  activeThreshold = 0.05,
  minAreaRatio = 0.001,
  minAbsPx = 14,
): void {
  const n = w * h
  if (n < 9) return

  let totalActive = 0
  for (let i = 0; i < n; i++) {
    if (mask[i] > activeThreshold) totalActive++
  }
  if (totalActive === 0) return

  const minKeep = Math.max(minAbsPx, Math.round(totalActive * minAreaRatio))
  const visited = new Uint8Array(n)
  const stack = new Int32Array(n)
  const members = new Int32Array(n)

  for (let s = 0; s < n; s++) {
    if (visited[s] || mask[s] <= activeThreshold) continue
    let sp = 0
    let mCount = 0
    visited[s] = 1
    stack[sp++] = s
    while (sp > 0) {
      const idx = stack[--sp]
      members[mCount++] = idx
      const x = idx % w
      const y = (idx / w) | 0
      const yMin = y > 0 ? y - 1 : y
      const yMax = y < h - 1 ? y + 1 : y
      const xMin = x > 0 ? x - 1 : x
      const xMax = x < w - 1 ? x + 1 : x
      for (let ny = yMin; ny <= yMax; ny++) {
        const row = ny * w
        for (let nx = xMin; nx <= xMax; nx++) {
          const ni = row + nx
          if (!visited[ni] && mask[ni] > activeThreshold) {
            visited[ni] = 1
            stack[sp++] = ni
          }
        }
      }
    }
    if (mCount < minKeep && mCount < totalActive) {
      for (let k = 0; k < mCount; k++) mask[members[k]] = 0
    }
  }
}

/**
 * 双阈值滞后 8-连通候选区块提取（CandidateBlob[]）：
 * - 先以高置信度核心 seed >= 0.48 建立独立内核，再向外受限生长至 grow >= 0.18，
 *   防止 0.16..0.30 的微弱雾团/投影把远处杂物粘连到主主体上；
 * - 剔除 < 0.1% 画幅面积的碎尘并填充内部 < 0.08% 针孔。
 */
export function extractCandidateBlobs(
  rawMask: Float32Array,
  maskW: number,
  maskH: number,
  threshold = 0.18,
  seedThreshold = 0.48,
): { blobs: CandidateBlob[]; filteredMask: Float32Array } {
  const n = maskW * maskH
  if (n === 0) return { blobs: [], filteredMask: new Float32Array(0) }

  // 若整图最高置信度偏低（如暗光或温和模型输出），自动微调 seed 阈值避免空结果
  let peak = 0
  for (let i = 0; i < n; i++) if (rawMask[i] > peak) peak = rawMask[i]
  const effSeed = peak >= seedThreshold ? seedThreshold : Math.max(threshold + 0.06, peak * 0.72)

  // Step 1: 在高置信核心 (rawMask >= effSeed) 上标定 8-连通内核 ID (1..numCores)
  const label = new Int32Array(n)
  const queue = new Int32Array(n)
  let numCores = 0
  let qTail = 0

  for (let s = 0; s < n; s++) {
    if (label[s] !== 0 || rawMask[s] < effSeed) continue
    numCores++
    let sp = 0
    const stack = queue // 复用缓冲暂存栈（随后重建 BFS 队列）
    label[s] = numCores
    stack[sp++] = s
    while (sp > 0) {
      const idx = stack[--sp]
      const x = idx % maskW
      const y = (idx / maskW) | 0
      const yMin = y > 0 ? y - 1 : y
      const yMax = y < maskH - 1 ? y + 1 : y
      const xMin = x > 0 ? x - 1 : x
      const xMax = x < maskW - 1 ? x + 1 : x
      for (let ny = yMin; ny <= yMax; ny++) {
        const row = ny * maskW
        for (let nx = xMin; nx <= xMax; nx++) {
          const ni = row + nx
          if (label[ni] === 0 && rawMask[ni] >= effSeed) {
            label[ni] = numCores
            stack[sp++] = ni
          }
        }
      }
    }
  }

  // Step 2: 从所有内核边界做多源受限滞后生长（进入 rawMask >= threshold，最大外扩步数限制避免跨雾桥粘连）
  const maxGrowSteps = Math.max(4, Math.min(14, Math.round(Math.max(maskW, maskH) * 0.015)))
  const dist = new Uint8Array(n)
  let qHead = 0
  qTail = 0
  for (let i = 0; i < n; i++) {
    if (label[i] > 0) {
      queue[qTail++] = i
    }
  }
  while (qHead < qTail) {
    const idx = queue[qHead++]
    const d = dist[idx]
    if (d >= maxGrowSteps) continue
    const lab = label[idx]
    const x = idx % maskW
    const y = (idx / maskW) | 0
    const yMin = y > 0 ? y - 1 : y
    const yMax = y < maskH - 1 ? y + 1 : y
    const xMin = x > 0 ? x - 1 : x
    const xMax = x < maskW - 1 ? x + 1 : x
    for (let ny = yMin; ny <= yMax; ny++) {
      const row = ny * maskW
      for (let nx = xMin; nx <= xMax; nx++) {
        const ni = row + nx
        if (label[ni] === 0 && rawMask[ni] >= threshold) {
          label[ni] = lab
          dist[ni] = d + 1
          queue[qTail++] = ni
        }
      }
    }
  }

  // Step 3: 统计每个候选块的几何、置信度、中心先验与贴边惩罚
  const minPix = Math.max(14, Math.round(n * 0.001)) // < 0.1% 面积微尘剔除
  const edgeBand = Math.max(2, Math.round(Math.min(maskW, maskH) * 0.012))

  const memberLists: number[][] = Array.from({ length: numCores + 1 }, () => [])
  for (let i = 0; i < n; i++) {
    const lab = label[i]
    if (lab > 0) memberLists[lab].push(i)
  }

  interface RawComp {
    box: RefineBox
    area: number
    meanConf: number
    centerWeight: number
    borderPenalty: number
    borderTouchFrac: number
    score: number
    indices: Int32Array
  }

  const comps: RawComp[] = []
  for (let lab = 1; lab <= numCores; lab++) {
    const members = memberLists[lab]
    if (members.length < minPix) continue

    let x0 = maskW
    let y0 = maskH
    let x1 = -1
    let y1 = -1
    let confSum = 0
    let coreConfSum = 0
    let coreCount = 0
    let wxSum = 0
    let wySum = 0
    let borderTouch = 0

    for (let k = 0; k < members.length; k++) {
      const idx = members[k]
      const v = rawMask[idx]
      const x = idx % maskW
      const y = (idx / maskW) | 0
      confSum += v
      if (v >= 0.4) {
        coreConfSum += v
        coreCount++
      }
      wxSum += x * v
      wySum += y * v
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      if (x < edgeBand || x >= maskW - edgeBand || y < edgeBand || y >= maskH - edgeBand) {
        borderTouch++
      }
    }

    const meanConf = coreCount >= 6 ? coreConfSum / coreCount : confSum / members.length
    if (meanConf < 0.28) continue

    const area = confSum / n
    const cx = confSum > 0 ? wxSum / confSum : (x0 + x1) * 0.5
    const cy = confSum > 0 ? wySum / confSum : (y0 + y1) * 0.5
    const dx = (cx / maskW - 0.5) * 2
    const dy = (cy / maskH - 0.5) * 2
    const centerWeight = Math.max(0.16, Math.exp(-(dx * dx + dy * dy) / (2 * 0.72 * 0.72)))

    const approxPerim = Math.max(16, 2 * (x1 - x0 + 1 + (y1 - y0 + 1)))
    const perimTouch = borderTouch / Math.max(1, edgeBand * approxPerim * 0.5)
    const borderTouchFrac = borderTouch / members.length
    let borderPenalty = 1.0
    if (borderTouch > 0) {
      const offCenter = Math.min(1, Math.hypot(dx, dy) / 1.1)
      const rawPen = Math.min(0.88, perimTouch * (0.45 + 0.55 * offCenter) + borderTouchFrac * 1.4)
      borderPenalty = Math.max(0.12, 1 - rawPen)
    }

    const score = area * centerWeight * meanConf * borderPenalty
    comps.push({
      box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 },
      area,
      meanConf,
      centerWeight,
      borderPenalty,
      borderTouchFrac,
      score,
      indices: Int32Array.from(members),
    })
  }

  comps.sort((a, b) => b.score - a.score)
  const kept = comps.slice(0, 8)

  const blobs: CandidateBlob[] = kept.map((c, idx) => {
    const pixels = new Uint8Array(n)
    for (let i = 0; i < c.indices.length; i++) pixels[c.indices[i]] = 1
    let selected = false
    if (idx === 0) {
      selected = true
    } else {
      const prim = kept[0]
      const gap = boxEdgeGap(prim.box, c.box)
      const primDiag = Math.hypot(prim.box.w, prim.box.h)
      const frameMax = Math.max(maskW, maskH)
      const isCleanEdge = c.borderPenalty >= 0.55 && c.borderTouchFrac < 0.18
      const isCompanion =
        isCleanEdge &&
        c.meanConf >= 0.44 &&
        c.area >= 0.0015 &&
        gap <= Math.min(frameMax * 0.16, primDiag * 0.42) &&
        c.score >= prim.score * 0.035
      const isCoSubject =
        c.borderPenalty >= 0.65 &&
        c.centerWeight >= 0.42 &&
        c.meanConf >= 0.52 &&
        c.score >= prim.score * 0.3
      selected = isCompanion || isCoSubject
    }
    return {
      id: idx,
      box: c.box,
      area: c.area,
      score: c.score,
      selected,
      pixels,
    }
  })

  const filteredMask = composeMaskFromBlobs(rawMask, maskW, maskH, blobs)
  return { blobs, filteredMask }
}

/**
 * 根据 CandidateBlob[].selected 合成软蒙版（保留 1px 抗锯齿外扩并自动填补内部微小针孔）
 */
export function composeMaskFromBlobs(
  rawMask: Float32Array,
  maskW: number,
  maskH: number,
  blobs: CandidateBlob[],
): Float32Array {
  const n = maskW * maskH
  if (blobs.length === 0) return new Float32Array(n)

  const keep = new Uint8Array(n)
  for (const b of blobs) {
    if (!b.selected) continue
    const px = b.pixels
    for (let i = 0; i < n; i++) if (px[i]) keep[i] = 1
  }

  const blocked = new Uint8Array(n)
  for (const b of blobs) {
    if (b.selected) continue
    const px = b.pixels
    for (let i = 0; i < n; i++) if (px[i]) blocked[i] = 1
  }

  // 仅外扩 1px 保留紧邻边缘的软过渡，避免将大片背景雾气带入
  const dilated = new Uint8Array(keep)
  for (let y = 0; y < maskH; y++) {
    const row = y * maskW
    for (let x = 0; x < maskW; x++) {
      const i = row + x
      if (!keep[i]) continue
      if (x > 0 && !blocked[i - 1]) dilated[i - 1] = 1
      if (x < maskW - 1 && !blocked[i + 1]) dilated[i + 1] = 1
      if (y > 0 && !blocked[i - maskW]) dilated[i - maskW] = 1
      if (y < maskH - 1 && !blocked[i + maskW]) dilated[i + maskW] = 1
    }
  }

  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (dilated[i]) out[i] = rawMask[i]
  }
  fillMaskPinholes(out, maskW, maskH, 0.48, 0.0008)
  return out
}

/**
 * 判断是否需要触发第二遍局部高清重分割，并计算外扩 ~22% 的原图裁剪框
 * （放宽触发条件：coverage < 0.65 且主体长边 < 0.85 * 原图长边，让中小型主体都能享受双遍高清预测）
 */
export function planSecondPassCrop(
  photoW: number,
  photoH: number,
  subjectBox: RefineBox,
  coverage: number,
  expandRatio = 0.22,
): RefineBox | null {
  if (coverage >= 0.65) return null
  if (Math.max(subjectBox.w, subjectBox.h) >= 0.85 * Math.max(photoW, photoH)) return null
  if (subjectBox.w < 8 || subjectBox.h < 8) return null

  const pad = Math.round(Math.max(subjectBox.w, subjectBox.h) * expandRatio)
  const x0 = Math.max(0, Math.floor(subjectBox.x - pad))
  const y0 = Math.max(0, Math.floor(subjectBox.y - pad))
  const x1 = Math.min(photoW, Math.ceil(subjectBox.x + subjectBox.w + pad))
  const y1 = Math.min(photoH, Math.ceil(subjectBox.y + subjectBox.h + pad))
  // Letterbox 按长边缩放。加上下文后若长边几乎没缩短，第二遍只会重复全图推理。
  const w = x1 - x0
  const h = y1 - y0
  if (w <= 0 || h <= 0 || Math.max(w, h) * 1.12 >= Math.max(photoW, photoH)) return null
  return { x: x0, y: y0, w, h }
}

/**
 * 将第二遍局部裁剪预测出的精细蒙版按余弦边界羽化融合回全图 maskW x maskH 蒙版
 */
export function blendCropMaskIntoFull(
  pass1Mask: Float32Array,
  maskW: number,
  maskH: number,
  photoW: number,
  photoH: number,
  cropBox: RefineBox,
  cropSquareMask: Float32Array,
  cropSpec: LetterboxSpec,
): Float32Array {
  const subX0 = Math.max(0, Math.floor((cropBox.x / photoW) * maskW))
  const subY0 = Math.max(0, Math.floor((cropBox.y / photoH) * maskH))
  const subX1 = Math.min(maskW, Math.ceil(((cropBox.x + cropBox.w) / photoW) * maskW))
  const subY1 = Math.min(maskH, Math.ceil(((cropBox.y + cropBox.h) / photoH) * maskH))
  const subW = Math.max(1, subX1 - subX0)
  const subH = Math.max(1, subY1 - subY0)

  const cropUnpadded = unpadLetterboxMask(cropSquareMask, cropSpec, subW, subH)
  const out = new Float32Array(pass1Mask)

  const featherX = Math.max(3, Math.round(subW * 0.08))
  const featherY = Math.max(3, Math.round(subH * 0.08))
  const fadeLeft = cropBox.x > 1
  const fadeRight = cropBox.x + cropBox.w < photoW - 1
  const fadeTop = cropBox.y > 1
  const fadeBot = cropBox.y + cropBox.h < photoH - 1

  for (let sy = 0; sy < subH; sy++) {
    let wy = 1
    if (fadeTop && sy < featherY) wy = Math.min(wy, (sy + 0.5) / featherY)
    if (fadeBot && subH - 1 - sy < featherY) wy = Math.min(wy, (subH - 0.5 - sy) / featherY)
    wy = wy * wy * (3 - 2 * wy)

    const dstRow = (subY0 + sy) * maskW
    const srcRow = sy * subW
    for (let sx = 0; sx < subW; sx++) {
      let wx = 1
      if (fadeLeft && sx < featherX) wx = Math.min(wx, (sx + 0.5) / featherX)
      if (fadeRight && subW - 1 - sx < featherX) wx = Math.min(wx, (subW - 0.5 - sx) / featherX)
      wx = wx * wx * (3 - 2 * wx)

      const w = wx * wy
      const dstIdx = dstRow + subX0 + sx
      out[dstIdx] = pass1Mask[dstIdx] * (1 - w) + cropUnpadded[srcRow + sx] * w
    }
  }
  return out
}

// ==================== O(N) 精确 2D 欧氏距离变换 (Felzenszwalb-Huttenlocher EDT) ====================

const EDT_INF = 1e15

/**
 * 精确 O(N) 可分离 2D 欧氏距离变换（Felzenszwalb & Huttenlocher, 2012），
 * 同时返回每个像素到最近非零种子像素的距离平方 distSq 及最近种子的一维索引 nearestIdx。
 */
export function distanceTransform2D(seeds: Uint8Array, w: number, h: number): EdtResult {
  const n = w * h
  const distSq = new Float32Array(n)
  const nearestIdx = new Int32Array(n)
  if (n === 0) return { distSq, nearestIdx }

  // 垂直方向 1D 距离变换（0/INF 种子可直接正反两遍 O(N) 精确求解）
  const colDistSq = new Float32Array(n)
  const colNearY = new Int32Array(n)
  let anySeed = false

  // 每列各保留一个最近的种子坐标，按行连续读取，避免在大图上反复跨行跳转。
  const nearestRow = new Int32Array(w).fill(-1)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x
      const lastY = nearestRow[x]
      if (seeds[idx]) {
        nearestRow[x] = y
        anySeed = true
        colDistSq[idx] = 0
        colNearY[idx] = y
      } else if (lastY >= 0) {
        const d = y - lastY
        colDistSq[idx] = d * d
        colNearY[idx] = lastY
      } else {
        colDistSq[idx] = EDT_INF
        colNearY[idx] = -1
      }
    }
  }
  nearestRow.fill(-1)
  for (let y = h - 1; y >= 0; y--) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x
      const nextY = nearestRow[x]
      if (seeds[idx]) {
        nearestRow[x] = y
      } else if (nextY >= 0) {
        const d = nextY - y
        const d2 = d * d
        if (d2 < colDistSq[idx]) {
          colDistSq[idx] = d2
          colNearY[idx] = nextY
        }
      }
    }
  }

  if (!anySeed) {
    distSq.fill(Infinity)
    nearestIdx.fill(-1)
    return { distSq, nearestIdx }
  }

  // 水平方向 1D 抛物线下包络（Felzenszwalb-Huttenlocher）
  const v = new Int32Array(w)
  const z = new Float32Array(w + 1)

  for (let y = 0; y < h; y++) {
    const row = y * w
    let k = -1
    for (let q = 0; q < w; q++) {
      const fq = colDistSq[row + q]
      if (fq >= EDT_INF * 0.5) continue
      if (k < 0) {
        k = 0
        v[0] = q
        z[0] = -Infinity
        z[1] = Infinity
        continue
      }
      let s = 0
      while (k >= 0) {
        const vk = v[k]
        const fvk = colDistSq[row + vk]
        s = ((fq + q * q) - (fvk + vk * vk)) / (2 * (q - vk))
        if (s <= z[k]) {
          k--
        } else {
          break
        }
      }
      k++
      v[k] = q
      z[k] = k === 0 ? -Infinity : s
      z[k + 1] = Infinity
    }

    if (k < 0) {
      for (let x = 0; x < w; x++) {
        distSq[row + x] = Infinity
        nearestIdx[row + x] = -1
      }
      continue
    }

    let j = 0
    for (let x = 0; x < w; x++) {
      while (z[j + 1] < x) j++
      const vx = v[j]
      const dx = x - vx
      distSq[row + x] = dx * dx + colDistSq[row + vx]
      const ny = colNearY[row + vx]
      nearestIdx[row + x] = ny >= 0 ? ny * w + vx : -1
    }
  }

  return { distSq, nearestIdx }
}

// ==================== Stage 2: 自适应三值图 (Auto-Trimap) ====================

/**
 * 在软蒙版边界附近生成自适应三值图：
 * - 255 = Definite FG（向内腐蚀 rIn，但自动保护极细结构避免整根消失）
 * -   0 = Definite BG（向外膨胀 rOut，略宽于内腐蚀以覆盖 384px 粗糙过分割毛边）
 * - 128 = Unknown Band U（仅占画幅 ~5%..15%，供后续边缘吸附 Matting 精准求解）
 */
export function buildAutoTrimap(
  alpha: Float32Array,
  w: number,
  h: number,
  rInOverride?: number,
  rOutOverride?: number,
): Uint8Array {
  const n = w * h
  const trimap = new Uint8Array(n)
  if (n === 0) return trimap

  const maxDim = Math.max(w, h)
  const rIn = rInOverride ?? Math.max(3, Math.min(10, Math.round(maxDim * 0.008)))
  const rOut = rOutOverride ?? Math.max(4, Math.min(14, Math.round(maxDim * 0.011)))

  const notFg = new Uint8Array(n)
  const notBg = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const a = alpha[i]
    if (a < 0.88) notFg[i] = 1
    if (a > 0.10) notBg[i] = 1
  }

  const edtNotFg = distanceTransform2D(notFg, w, h)
  const edtNotBg = distanceTransform2D(notBg, w, h)

  const rInSq = rIn * rIn
  const rOutSq = rOut * rOut
  let fgCount = 0
  let bgCount = 0

  for (let i = 0; i < n; i++) {
    if (edtNotFg.distSq[i] >= rInSq) {
      trimap[i] = 255
      fgCount++
    } else if (edtNotBg.distSq[i] >= rOutSq) {
      trimap[i] = 0
      bgCount++
    } else {
      trimap[i] = 128
    }
  }

  // 细长主体兜底：若向内腐蚀后确定前景过少，放宽内腐蚀半径以保留骨架核心
  if (fgCount < 16) {
    const relaxSq = Math.max(1, Math.floor(rInSq * 0.25))
    for (let i = 0; i < n; i++) {
      if (trimap[i] === 128 && alpha[i] >= 0.90 && edtNotFg.distSq[i] >= relaxSq) {
        trimap[i] = 255
        fgCount++
      }
    }
    if (fgCount < 8) {
      for (let i = 0; i < n; i++) {
        if (alpha[i] >= 0.92) {
          trimap[i] = 255
          fgCount++
        }
      }
    }
  }
  if (bgCount < 16) {
    for (let i = 0; i < n; i++) {
      if (alpha[i] <= 0.05) {
        trimap[i] = 0
        bgCount++
      }
    }
  }

  return trimap
}

// ==================== Stage 3: O(N) 彩色引导滤波 (修复 2×2 盒均值下采样 + Trimap 约束) ====================

/** O(N) 可分离滑动窗口均值滤波（边缘采用 clamp 延拓，无黑边伪影） */
export function boxFilter2D(src: Float32Array, w: number, h: number, r: number, tmp?: Float32Array): Float32Array {
  if (r <= 0 || w <= 1 || h <= 1) return new Float32Array(src)
  const n = w * h
  const horiz = tmp && tmp.length >= n ? tmp : new Float32Array(n)
  const out = new Float32Array(n)
  const invD = 1 / (2 * r + 1)

  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = src[row] * (r + 1)
    for (let x = 1; x <= r; x++) sum += src[row + (x < w ? x : w - 1)]
    for (let x = 0; x < w; x++) {
      horiz[row + x] = sum * invD
      const addIdx = x + r + 1
      const subIdx = x - r
      sum += src[row + (addIdx < w ? addIdx : w - 1)] - src[row + (subIdx >= 0 ? subIdx : 0)]
    }
  }

  const columnSums = new Float64Array(w)
  for (let x = 0; x < w; x++) {
    let sum = horiz[x] * (r + 1)
    for (let y = 1; y <= r; y++) sum += horiz[(y < h ? y : h - 1) * w + x]
    columnSums[x] = sum
  }
  for (let y = 0; y < h; y++) {
    const row = y * w
    const add = Math.min(h - 1, y + r + 1) * w
    const sub = Math.max(0, y - r) * w
    for (let x = 0; x < w; x++) {
      out[row + x] = columnSums[x] * invD
      columnSums[x] += horiz[add + x] - horiz[sub + x]
    }
  }
  return out
}

/** 内部原始 RGB 引导滤波（不附带固定拉伸，支持 2×2 盒均值抗混叠下采样与可选 trimap 钳位） */
function guidedFilterRgbCore(
  guideRgba: Uint8ClampedArray | Uint8Array,
  alpha: Float32Array,
  w: number,
  h: number,
  radius: number,
  eps: number,
  trimap?: Uint8Array,
): Float32Array {
  const n = w * h
  if (n === 0 || radius <= 0) return new Float32Array(alpha)

  const sub = n > 200_000 && radius >= 3 && w >= 4 && h >= 4 ? 2 : 1
  const sw = sub === 1 ? w : Math.max(2, Math.floor((w + 1) / 2))
  const sh = sub === 1 ? h : Math.max(2, Math.floor((h + 1) / 2))
  const sn = sw * sh
  const sr = Math.max(2, Math.round(radius / sub))

  const Ir = new Float32Array(sn)
  const Ig = new Float32Array(sn)
  const Ib = new Float32Array(sn)
  const P = new Float32Array(sn)
  const inv255 = 1 / 255

  if (sub === 1) {
    for (let i = 0; i < n; i++) {
      const p = i * 4
      Ir[i] = guideRgba[p] * inv255
      Ig[i] = guideRgba[p + 1] * inv255
      Ib[i] = guideRgba[p + 2] * inv255
      P[i] = alpha[i]
    }
  } else {
    // 2×2 盒式均值下采样（彻底消除旧版最近邻点采样的协方差混叠噪点）
    for (let y = 0; y < sh; y++) {
      const y0 = y * 2
      const y1 = y0 + 1 < h ? y0 + 1 : y0
      const dstRow = y * sw
      const r0 = y0 * w
      const r1 = y1 * w
      for (let x = 0; x < sw; x++) {
        const x0 = x * 2
        const x1 = x0 + 1 < w ? x0 + 1 : x0
        const i00 = r0 + x0
        const i01 = r0 + x1
        const i10 = r1 + x0
        const i11 = r1 + x1
        const p00 = i00 * 4
        const p01 = i01 * 4
        const p10 = i10 * 4
        const p11 = i11 * 4
        const di = dstRow + x
        Ir[di] = (guideRgba[p00] + guideRgba[p01] + guideRgba[p10] + guideRgba[p11]) * (0.25 * inv255)
        Ig[di] = (guideRgba[p00 + 1] + guideRgba[p01 + 1] + guideRgba[p10 + 1] + guideRgba[p11 + 1]) * (0.25 * inv255)
        Ib[di] = (guideRgba[p00 + 2] + guideRgba[p01 + 2] + guideRgba[p10 + 2] + guideRgba[p11 + 2]) * (0.25 * inv255)
        P[di] = (alpha[i00] + alpha[i01] + alpha[i10] + alpha[i11]) * 0.25
      }
    }
  }

  const scratch = new Float32Array(sn)
  const tmpProd = new Float32Array(sn)
  const mulBox = (a: Float32Array, b: Float32Array) => {
    for (let i = 0; i < sn; i++) tmpProd[i] = a[i] * b[i]
    return boxFilter2D(tmpProd, sw, sh, sr, scratch)
  }

  const meanIr = boxFilter2D(Ir, sw, sh, sr, scratch)
  const meanIg = boxFilter2D(Ig, sw, sh, sr, scratch)
  const meanIb = boxFilter2D(Ib, sw, sh, sr, scratch)
  const meanP = boxFilter2D(P, sw, sh, sr, scratch)

  const meanIrr = mulBox(Ir, Ir)
  const meanIrg = mulBox(Ir, Ig)
  const meanIrb = mulBox(Ir, Ib)
  const meanIgg = mulBox(Ig, Ig)
  const meanIgb = mulBox(Ig, Ib)
  const meanIbb = mulBox(Ib, Ib)

  const meanIpR = mulBox(Ir, P)
  const meanIpG = mulBox(Ig, P)
  const meanIpB = mulBox(Ib, P)

  const ar = new Float32Array(sn)
  const ag = new Float32Array(sn)
  const ab = new Float32Array(sn)
  const b0 = new Float32Array(sn)

  for (let i = 0; i < sn; i++) {
    const mr = meanIr[i]
    const mg = meanIg[i]
    const mb = meanIb[i]
    const mp = meanP[i]

    const srr = meanIrr[i] - mr * mr + eps
    const srg = meanIrg[i] - mr * mg
    const srb = meanIrb[i] - mr * mb
    const sgg = meanIgg[i] - mg * mg + eps
    const sgb = meanIgb[i] - mg * mb
    const sbb = meanIbb[i] - mb * mb + eps

    const cr = meanIpR[i] - mr * mp
    const cg = meanIpG[i] - mg * mp
    const cb = meanIpB[i] - mb * mp

    const c00 = sgg * sbb - sgb * sgb
    const c01 = srb * sgb - srg * sbb
    const c02 = srg * sgb - srb * sgg
    const c11 = srr * sbb - srb * srb
    const c12 = srb * srg - srr * sgb
    const c22 = srr * sgg - srg * srg

    const det = srr * c00 + srg * c01 + srb * c02
    const invDet = Math.abs(det) > 1e-12 ? 1 / det : 0

    const aR = (c00 * cr + c01 * cg + c02 * cb) * invDet
    const aG = (c01 * cr + c11 * cg + c12 * cb) * invDet
    const aB = (c02 * cr + c12 * cg + c22 * cb) * invDet

    ar[i] = aR
    ag[i] = aG
    ab[i] = aB
    b0[i] = mp - aR * mr - aG * mg - aB * mb
  }

  const meanAr = boxFilter2D(ar, sw, sh, sr, scratch)
  const meanAg = boxFilter2D(ag, sw, sh, sr, scratch)
  const meanAb = boxFilter2D(ab, sw, sh, sr, scratch)
  const meanB = boxFilter2D(b0, sw, sh, sr, scratch)

  // 只给未知边界采样引导系数，避免每轮分配和填充 4 张全尺寸浮点图。
  function sample(src: Float32Array, i: number) {
    if (sub === 1) return src[i]
    const sx = Math.min(sw - 1, Math.max(0, (((i % w) + 0.5) / w) * sw - 0.5))
    const sy = Math.min(sh - 1, Math.max(0, ((Math.floor(i / w) + 0.5) / h) * sh - 0.5))
    const x0 = Math.floor(sx)
    const y0 = Math.floor(sy)
    const x1 = Math.min(x0 + 1, sw - 1)
    const row0 = y0 * sw
    const row1 = Math.min(y0 + 1, sh - 1) * sw
    const wx = sx - x0
    const wy = sy - y0
    return Math.fround(
      (src[row0 + x0] * (1 - wx) + src[row0 + x1] * wx) * (1 - wy) +
      (src[row1 + x0] * (1 - wx) + src[row1 + x1] * wx) * wy,
    )
  }

  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (trimap) {
      const t = trimap[i]
      if (t === 255) {
        out[i] = 1
        continue
      }
      if (t === 0) {
        out[i] = 0
        continue
      }
    }
    const p = i * 4
    const r = guideRgba[p] * inv255
    const g = guideRgba[p + 1] * inv255
    const b = guideRgba[p + 2] * inv255
    const q = sample(meanAr, i) * r + sample(meanAg, i) * g + sample(meanAb, i) * b + sample(meanB, i)
    out[i] = q <= 0 ? 0 : q >= 1 ? 1 : q
  }
  return out
}

function resizeFloatMaskSimple(src: Float32Array, srcW: number, srcH: number, dstW: number, dstH: number): Float32Array {
  const out = new Float32Array(dstW * dstH)
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.max(0, ((y + 0.5) / dstH) * srcH - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(srcH - 1, y0 + 1)
    const wy = sy - y0
    const r0 = y0 * srcW
    const r1 = y1 * srcW
    const dr = y * dstW
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.max(0, ((x + 0.5) / dstW) * srcW - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(srcW - 1, x0 + 1)
      const wx = sx - x0
      out[dr + x] =
        (src[r0 + x0] * (1 - wx) + src[r0 + x1] * wx) * (1 - wy) +
        (src[r1 + x0] * (1 - wx) + src[r1 + x1] * wx) * wy
    }
  }
  return out
}

// ==================== Stage 3b + 3c: 最近前景/背景色线 Matting & 自适应紧致化 ====================

/** 对种子位置周围 3x3 同类像素求均值，消除单像素相机传感噪点 */
function sampleLocalSeedColor(
  rgba: Uint8ClampedArray | Uint8Array,
  trimap: Uint8Array,
  targetLabel: number,
  seedIdx: number,
  w: number,
  h: number,
  outRgb: Float32Array,
  outOff: number,
): void {
  const sx = seedIdx % w
  const sy = (seedIdx / w) | 0
  let sr = 0
  let sg = 0
  let sb = 0
  let cnt = 0
  const y0 = sy > 0 ? sy - 1 : sy
  const y1 = sy < h - 1 ? sy + 1 : sy
  const x0 = sx > 0 ? sx - 1 : sx
  const x1 = sx < w - 1 ? sx + 1 : sx
  for (let y = y0; y <= y1; y++) {
    const row = y * w
    for (let x = x0; x <= x1; x++) {
      const i = row + x
      if (trimap[i] === targetLabel) {
        const p = i * 4
        sr += rgba[p]
        sg += rgba[p + 1]
        sb += rgba[p + 2]
        cnt++
      }
    }
  }
  if (cnt === 0) {
    const p = seedIdx * 4
    outRgb[outOff] = rgba[p] * (1 / 255)
    outRgb[outOff + 1] = rgba[p + 1] * (1 / 255)
    outRgb[outOff + 2] = rgba[p + 2] * (1 / 255)
  } else {
    const inv = 1 / (cnt * 255)
    outRgb[outOff] = sr * inv
    outRgb[outOff + 1] = sg * inv
    outRgb[outOff + 2] = sb * inv
  }
}

/**
 * 仅在 Unknown Band (trimap === 128) 上执行 2-Pass Trimap 约束彩色引导滤波 +
 * 最近前景/背景色线 Alpha Matting 融合 + 局部对比度门控的自适应边缘紧致化。
 */
function refineUnknownBandHybrid(
  rgba: Uint8ClampedArray | Uint8Array,
  coarseAlpha: Float32Array,
  trimap: Uint8Array,
  w: number,
  h: number,
  coarseRadius = 10,
  fineRadius = 4,
): Float32Array {
  const n = w * h
  // Pass A: 较大窗口吸附跨越 8-12px 的粗糙分割误差
  const q1 = guidedFilterRgbCore(rgba, coarseAlpha, w, h, coarseRadius, 1e-4, trimap)
  // Pass B: 小窗口精修尖角、发丝与细结构边缘
  const q2 = guidedFilterRgbCore(rgba, q1, w, h, fineRadius, 2e-5, trimap)

  // 计算到确定前景 (255) 与确定背景 (0) 的最近种子索引
  const fgSeeds = new Uint8Array(n)
  const bgSeeds = new Uint8Array(n)
  let fgSeedCnt = 0
  let bgSeedCnt = 0
  for (let i = 0; i < n; i++) {
    if (trimap[i] === 255) {
      fgSeeds[i] = 1
      fgSeedCnt++
    } else if (trimap[i] === 0) {
      bgSeeds[i] = 1
      bgSeedCnt++
    }
  }

  const out = new Float32Array(q2)
  if (fgSeedCnt === 0 || bgSeedCnt === 0) {
    return out
  }

  const edtFg = distanceTransform2D(fgSeeds, w, h)
  const edtBg = distanceTransform2D(bgSeeds, w, h)
  const inv255 = 1 / 255
  const tmpColor = new Float32Array(6) // [fR, fG, fB, bR, bG, bB]

  for (let i = 0; i < n; i++) {
    if (trimap[i] !== 128) continue
    const fi = edtFg.nearestIdx[i]
    const bi = edtBg.nearestIdx[i]
    if (fi < 0 || bi < 0) continue

    sampleLocalSeedColor(rgba, trimap, 255, fi, w, h, tmpColor, 0)
    sampleLocalSeedColor(rgba, trimap, 0, bi, w, h, tmpColor, 3)

    const fR = tmpColor[0]
    const fG = tmpColor[1]
    const fB = tmpColor[2]
    const bR = tmpColor[3]
    const bG = tmpColor[4]
    const bB = tmpColor[5]

    const p = i * 4
    const cR = rgba[p] * inv255
    const cG = rgba[p + 1] * inv255
    const cB = rgba[p + 2] * inv255

    const dR = fR - bR
    const dG = fG - bG
    const dB = fB - bB
    const diffSq = dR * dR + dG * dG + dB * dB

    const proj = (cR - bR) * dR + (cG - bG) * dG + (cB - bB) * dB
    const alphaColor = clamp01(proj / (diffSq + 1e-4))

    const resR = cR - (alphaColor * fR + (1 - alphaColor) * bR)
    const resG = cG - (alphaColor * fG + (1 - alphaColor) * bG)
    const resB = cB - (alphaColor * fB + (1 - alphaColor) * bB)
    const resSq = resR * resR + resG * resG + resB * resB

    // 色差越大且色彩重建残差越小，色线 Alpha 置信度越高；低对比度区域平滑回退到引导滤波结果
    const sepConf = diffSq / (diffSq + 0.012)
    const fitConf = Math.exp(-resSq / 0.016)
    const wColor = 0.62 * sepConf * fitConf

    let a = q2[i] * (1 - wColor) + alphaColor * wColor

    // 自适应边缘紧致化：消除 <0.04 残雾、锁定 >0.96 实心，并对高对比硬边收缩宽模糊带
    if (a <= 0.04) {
      a = 0
    } else if (a >= 0.96) {
      a = 1
    } else {
      const t = (a - 0.04) / 0.92
      const steep = t * t * (3 - 2 * t)
      const k = 0.36 * sepConf
      a = t * (1 - k) + steep * k
    }
    out[i] = a
  }

  return out
}

/**
 * 色线吸附可能把与前景同色的背景细纹连到主体上，连通域清理无法剔除它。
 * 在未知带做灰度开运算，再用原蒙版保护细线。结果只作为透明度上限，
 * 避免扩张轮廓或把柔和的边缘二值化。
 */
function suppressEdgeSpurs(
  alpha: Float32Array,
  prior: Float32Array,
  trimap: Uint8Array,
  w: number,
  h: number,
): void {
  const r = Math.max(2, Math.min(5, Math.round(Math.max(w, h) * 0.004)))
  // 圆盘在斜边处比方窗留下的凸起更小。贴近画框时缺少一侧的证据，保留原边缘。
  const margin = r + 1
  if (Math.min(w, h) <= 2 * margin) return
  const disk: number[] = []
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= (r + 0.25) ** 2) disk.push(dy * w + dx)
    }
  }

  const core = new Float32Array(alpha)
  for (let y = margin; y < h - margin; y++) {
    for (let i = y * w + margin; i < (y + 1) * w - margin; i++) {
      if (trimap[i] !== 128 || !alpha[i]) continue
      let low = alpha[i]
      for (let k = 0; k < disk.length && low > 0; k++) low = Math.min(low, alpha[i + disk[k]])

      // 原蒙版在某个方向比两侧都亮时，优先保留这条细线。尝试不同间距，
      // 以免对向采样恰好落在相邻的平行线上。膨胀前恢复，保护与主体的连接处。
      if (prior[i] >= 0.1 && low < alpha[i]) {
        let ridge = 0
        for (let d = 1; d <= margin && ridge < 0.2; d++) {
          const side = Math.min(
            Math.max(prior[i - d], prior[i + d]),
            Math.max(prior[i - w * d], prior[i + w * d]),
            Math.max(prior[i - (w + 1) * d], prior[i + (w + 1) * d]),
            Math.max(prior[i - (w - 1) * d], prior[i + (w - 1) * d]),
          )
          ridge = Math.max(ridge, prior[i] - side)
        }
        // 弱波动按噪声处理，随峰值相对两侧的高度逐渐恢复。
        low = Math.max(low, Math.min(alpha[i], (ridge - 0.05) / 0.15))
      }
      core[i] = low
    }
  }

  for (let i = 0; i < alpha.length; i++) {
    if (core[i] >= alpha[i]) continue
    let limit = core[i]
    for (let k = 0; k < disk.length && limit < alpha[i]; k++) limit = Math.max(limit, core[i + disk[k]])
    if (alpha[i] > limit) alpha[i] = limit
  }
}

/** Stage 4: 边缘像素轻量级色彩引导抗锯齿（仅作用于 0.02 < α < 0.98 轮廓，消除 1px 阶梯锯齿） */
function smoothContourAntiAlias(
  rgba: Uint8ClampedArray | Uint8Array,
  alpha: Float32Array,
  w: number,
  h: number,
): void {
  if (w < 3 || h < 3) return
  const src = new Float32Array(alpha)
  const inv255 = 1 / 255
  const invTwoSigmaSq = 1 / (2 * 0.08 * 0.08)

  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      const i = row + x
      const a0 = src[i]
      if (a0 <= 0.02 || a0 >= 0.98) continue

      const p0 = i * 4
      const r0 = rgba[p0] * inv255
      const g0 = rgba[p0 + 1] * inv255
      const b0 = rgba[p0 + 2] * inv255

      let wSum = 1.0
      let aSum = a0
      // 4 邻域双边加权平滑（零数组分配展开）
      let ni = i - 1
      let np = ni * 4
      let dr = rgba[np] * inv255 - r0
      let dg = rgba[np + 1] * inv255 - g0
      let db = rgba[np + 2] * inv255 - b0
      let wt = Math.exp(-(dr * dr + dg * dg + db * db) * invTwoSigmaSq)
      wSum += wt
      aSum += src[ni] * wt

      ni = i + 1
      np = ni * 4
      dr = rgba[np] * inv255 - r0
      dg = rgba[np + 1] * inv255 - g0
      db = rgba[np + 2] * inv255 - b0
      wt = Math.exp(-(dr * dr + dg * dg + db * db) * invTwoSigmaSq)
      wSum += wt
      aSum += src[ni] * wt

      ni = i - w
      np = ni * 4
      dr = rgba[np] * inv255 - r0
      dg = rgba[np + 1] * inv255 - g0
      db = rgba[np + 2] * inv255 - b0
      wt = Math.exp(-(dr * dr + dg * dg + db * db) * invTwoSigmaSq)
      wSum += wt
      aSum += src[ni] * wt

      ni = i + w
      np = ni * 4
      dr = rgba[np] * inv255 - r0
      dg = rgba[np + 1] * inv255 - g0
      db = rgba[np + 2] * inv255 - b0
      wt = Math.exp(-(dr * dr + dg * dg + db * db) * invTwoSigmaSq)
      wSum += wt
      aSum += src[ni] * wt

      alpha[i] = a0 * 0.72 + (aSum / wSum) * 0.28
    }
  }
}

// ==================== Stage 5: 5 层多尺度金字塔前景估计 / 去杂色 (Germer / Forte-Pitié 2020) ====================

function downsampleHalf3AndAlpha(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  a: Float32Array,
  w: number,
  h: number,
): { r: Float32Array; g: Float32Array; b: Float32Array; a: Float32Array; w: number; h: number } {
  const dw = Math.max(1, Math.floor((w + 1) / 2))
  const dh = Math.max(1, Math.floor((h + 1) / 2))
  const dn = dw * dh
  const or = new Float32Array(dn)
  const og = new Float32Array(dn)
  const ob = new Float32Array(dn)
  const oa = new Float32Array(dn)

  for (let y = 0; y < dh; y++) {
    const y0 = y * 2
    const y1 = y0 + 1 < h ? y0 + 1 : y0
    const row0 = y0 * w
    const row1 = y1 * w
    const dRow = y * dw
    for (let x = 0; x < dw; x++) {
      const x0 = x * 2
      const x1 = x0 + 1 < w ? x0 + 1 : x0
      const i00 = row0 + x0
      const i01 = row0 + x1
      const i10 = row1 + x0
      const i11 = row1 + x1
      const di = dRow + x
      or[di] = (r[i00] + r[i01] + r[i10] + r[i11]) * 0.25
      og[di] = (g[i00] + g[i01] + g[i10] + g[i11]) * 0.25
      ob[di] = (b[i00] + b[i01] + b[i10] + b[i11]) * 0.25
      oa[di] = (a[i00] + a[i01] + a[i10] + a[i11]) * 0.25
    }
  }
  return { r: or, g: og, b: ob, a: oa, w: dw, h: dh }
}

/**
 * 5 层多尺度金字塔前景/背景联合颜色估计（Fast Multi-Level Foreground Estimation）：
 * - 在每一层对线性正则化能量 ||I - (αF + (1-α)B)||² + λ_f||F - F_bar||² + λ_b||B - B_bar||²
 *   进行无条件稳定的 2×2 闭式求解（行列式恒 > λ_f·λ_b > 0，绝不除小 alpha 爆炸）
 * - 纯前景颜色从向内腐蚀 1px 的 α >= 0.96 核心锚定，杜绝边缘杂色反向污染 F_bar
 * - 完整覆盖 0.02 < α < 0.98 半透明边缘；α <= 0.02 时 RGB 与 Alpha 均清零
 */
export function decontaminateForegroundRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  alpha: Float32Array,
  w: number,
  h: number,
  _bandRadius = 9,
): void {
  const n = w * h
  if (n === 0) return

  const inv255 = 1 / 255
  const I0r = new Float32Array(n)
  const I0g = new Float32Array(n)
  const I0b = new Float32Array(n)
  const A0 = new Float32Array(n)

  let hasFg = false
  let hasBg = false
  let hasSemi = false
  for (let i = 0; i < n; i++) {
    const p = i * 4
    I0r[i] = rgba[p] * inv255
    I0g[i] = rgba[p + 1] * inv255
    I0b[i] = rgba[p + 2] * inv255
    const a = clamp01(alpha[i])
    A0[i] = a
    if (a >= 0.96) hasFg = true
    else if (a <= 0.04) hasBg = true
    if (a > 0.02 && a < 0.98) hasSemi = true
  }

  // 若无半透明过渡像素，或缺乏参照前景/背景，直接规范写回 alpha 并清零全透明 RGB
  if (!hasSemi || !hasFg || !hasBg) {
    for (let i = 0; i < n; i++) {
      const a = A0[i]
      const p = i * 4
      if (a <= 0.02) {
        rgba[p] = 0
        rgba[p + 1] = 0
        rgba[p + 2] = 0
        rgba[p + 3] = 0
      } else if (a >= 0.98) {
        rgba[p + 3] = 255
      } else {
        rgba[p + 3] = Math.round(a * 255)
      }
    }
    return
  }

  // 构建最多 5 层高斯/盒式金字塔（覆盖至多 ~64px 宽杂色晕边）
  interface PyrLevel {
    r: Float32Array
    g: Float32Array
    b: Float32Array
    a: Float32Array
    w: number
    h: number
  }
  const levels: PyrLevel[] = [{ r: I0r, g: I0g, b: I0b, a: A0, w, h }]
  while (levels.length < 5) {
    const prev = levels[levels.length - 1]
    if (Math.min(prev.w, prev.h) < 12) break
    levels.push(downsampleHalf3AndAlpha(prev.r, prev.g, prev.b, prev.a, prev.w, prev.h))
  }

  // 从最粗层初始化 F / B
  const top = levels[levels.length - 1]
  const topN = top.w * top.h
  let Fr: Float32Array = new Float32Array(topN)
  let Fg: Float32Array = new Float32Array(topN)
  let Fb: Float32Array = new Float32Array(topN)
  let Br: Float32Array = new Float32Array(topN)
  let Bg: Float32Array = new Float32Array(topN)
  let Bb: Float32Array = new Float32Array(topN)

  // 用最粗层加权均值初始化缺失区域，保证最粗层即有全局纯净色基准
  let sumFr = 0, sumFg = 0, sumFb = 0, wF = 0
  let sumBr = 0, sumBg = 0, sumBb = 0, wB = 0
  for (let i = 0; i < topN; i++) {
    const a = top.a[i]
    const af = a * a
    const ab = (1 - a) * (1 - a)
    sumFr += top.r[i] * af
    sumFg += top.g[i] * af
    sumFb += top.b[i] * af
    wF += af
    sumBr += top.r[i] * ab
    sumBg += top.g[i] * ab
    sumBb += top.b[i] * ab
    wB += ab
  }
  const meanFr = wF > 1e-6 ? sumFr / wF : 0.5
  const meanFg = wF > 1e-6 ? sumFg / wF : 0.5
  const meanFb = wF > 1e-6 ? sumFb / wF : 0.5
  const meanBr = wB > 1e-6 ? sumBr / wB : 0.5
  const meanBg = wB > 1e-6 ? sumBg / wB : 0.5
  const meanBb = wB > 1e-6 ? sumBb / wB : 0.5

  for (let i = 0; i < topN; i++) {
    const a = top.a[i]
    Fr[i] = a > 0.5 ? top.r[i] : meanFr
    Fg[i] = a > 0.5 ? top.g[i] : meanFg
    Fb[i] = a > 0.5 ? top.b[i] : meanFb
    Br[i] = a < 0.5 ? top.r[i] : meanBr
    Bg[i] = a < 0.5 ? top.g[i] : meanBg
    Bb[i] = a < 0.5 ? top.b[i] : meanBb
  }

  const lambda = 0.055

  // 逐层从粗到精迭代求解 (F, B)
  for (let lv = levels.length - 1; lv >= 0; lv--) {
    const cur = levels[lv]
    const cw = cur.w
    const ch = cur.h
    const cn = cw * ch

    if (lv < levels.length - 1) {
      const prev = levels[lv + 1]
      Fr = resizeFloatMaskSimple(Fr, prev.w, prev.h, cw, ch)
      Fg = resizeFloatMaskSimple(Fg, prev.w, prev.h, cw, ch)
      Fb = resizeFloatMaskSimple(Fb, prev.w, prev.h, cw, ch)
      Br = resizeFloatMaskSimple(Br, prev.w, prev.h, cw, ch)
      Bg = resizeFloatMaskSimple(Bg, prev.w, prev.h, cw, ch)
      Bb = resizeFloatMaskSimple(Bb, prev.w, prev.h, cw, ch)
    }

    // 在最细层计算向内腐蚀 1px 的纯净前景锚点，防止外沿背景混色渗入 F
    let pureFgPin: Uint8Array | null = null
    if (lv === 0 && cw >= 3 && ch >= 3) {
      pureFgPin = new Uint8Array(cn)
      const ca = cur.a
      for (let y = 1; y < ch - 1; y++) {
        const row = y * cw
        for (let x = 1; x < cw - 1; x++) {
          const i = row + x
          if (
            ca[i] >= 0.96 &&
            ca[i - 1] >= 0.94 &&
            ca[i + 1] >= 0.94 &&
            ca[i - cw] >= 0.94 &&
            ca[i + cw] >= 0.94
          ) {
            pureFgPin[i] = 1
          }
        }
      }
    }

    const scratch = new Float32Array(cn)
    const iters = lv === levels.length - 1 ? 4 : lv === 0 ? 1 : 3
    const boxR = lv === 0 ? 2 : 1

    for (let it = 0; it < iters; it++) {
      const mFr = boxFilter2D(Fr, cw, ch, boxR, scratch)
      const mFg = boxFilter2D(Fg, cw, ch, boxR, scratch)
      const mFb = boxFilter2D(Fb, cw, ch, boxR, scratch)
      const mBr = boxFilter2D(Br, cw, ch, boxR, scratch)
      const mBg = boxFilter2D(Bg, cw, ch, boxR, scratch)
      const mBb = boxFilter2D(Bb, cw, ch, boxR, scratch)

      const cr = cur.r
      const cg = cur.g
      const cb = cur.b
      const ca = cur.a

      for (let i = 0; i < cn; i++) {
        const a = ca[i]
        if (pureFgPin && pureFgPin[i]) {
          Fr[i] = cr[i]
          Fg[i] = cg[i]
          Fb[i] = cb[i]
          Br[i] = mBr[i]
          Bg[i] = mBg[i]
          Bb[i] = mBb[i]
          continue
        }
        if (a <= 0.02) {
          Fr[i] = mFr[i]
          Fg[i] = mFg[i]
          Fb[i] = mFb[i]
          Br[i] = cr[i]
          Bg[i] = cg[i]
          Bb[i] = cb[i]
          continue
        }
        const b = 1 - a
        const a00 = a * a + lambda
        const a01 = a * b
        const a11 = b * b + lambda
        const invDet = 1 / (a00 * a11 - a01 * a01)

        const r0R = a * cr[i] + lambda * mFr[i]
        const r1R = b * cr[i] + lambda * mBr[i]
        Fr[i] = clamp01((a11 * r0R - a01 * r1R) * invDet)
        Br[i] = clamp01((a00 * r1R - a01 * r0R) * invDet)

        const r0G = a * cg[i] + lambda * mFg[i]
        const r1G = b * cg[i] + lambda * mBg[i]
        Fg[i] = clamp01((a11 * r0G - a01 * r1G) * invDet)
        Bg[i] = clamp01((a00 * r1G - a01 * r0G) * invDet)

        const r0B = a * cb[i] + lambda * mFb[i]
        const r1B = b * cb[i] + lambda * mBb[i]
        Fb[i] = clamp01((a11 * r0B - a01 * r1B) * invDet)
        Bb[i] = clamp01((a00 * r1B - a01 * r0B) * invDet)
      }
    }
  }

  // 写回最终去杂色 RGBA（0.02 < α < 0.98 替换为纯净前景色；α <= 0.02 彻底清零 RGB 与 A）
  for (let i = 0; i < n; i++) {
    const a = A0[i]
    const p = i * 4
    if (a <= 0.02) {
      rgba[p] = 0
      rgba[p + 1] = 0
      rgba[p + 2] = 0
      rgba[p + 3] = 0
    } else if (a >= 0.98) {
      rgba[p + 3] = 255
    } else {
      rgba[p] = clamp255(Fr[i] * 255)
      rgba[p + 1] = clamp255(Fg[i] * 255)
      rgba[p + 2] = clamp255(Fb[i] * 255)
      rgba[p + 3] = Math.round(a * 255)
    }
  }
}

// ==================== 全自动 2nd-Pass 总入口 (refineCutoutGlobal) ====================

/**
 * 全自动 2nd-Pass 精细化流水线（Stages 1-5）：
 * 1. 内部针孔填充 + 微尘剔除
 * 2. 自适应 Auto-Trimap 生成（锁定确定前景/背景，仅在边界未知带求解）
 * 3. 2-Pass Trimap 约束彩色引导滤波 + 最近前景/背景色线 Matting + 自适应边缘紧致化
 * 4. 抑制细刺 + 后置浮尘清理 + 边缘色彩双边抗锯齿 + 硬物直边校正
 * 5. 5 层多尺度金字塔前景去杂色（0.02 < α < 0.98；α <= 0.02 清零 RGB）
 */
export function refineCutoutGlobal(
  photoRgba: Uint8ClampedArray | Uint8Array,
  coarseAlpha: Float32Array,
  w: number,
  h: number,
  options: GlobalRefineOptions = {},
): GlobalRefineResult {
  const n = w * h
  const cleanTopology = options.cleanTopology ?? true
  const snapEdges = options.snapEdges ?? true
  const decontaminate = options.decontaminate ?? true

  if (n === 0) {
    return {
      alpha: new Float32Array(0),
      rgba: decontaminate ? new Uint8ClampedArray(0) : undefined,
    }
  }

  let alpha: Float32Array = new Float32Array(n)
  const len = Math.min(n, coarseAlpha.length)
  for (let i = 0; i < len; i++) {
    const v = coarseAlpha[i]
    alpha[i] = Number.isFinite(v) ? clamp01(v) : 0
  }

  if (snapEdges) {
    if (cleanTopology) {
      fillMaskPinholes(alpha, w, h, 0.48, 0.0008)
    }
    const maxDim = Math.max(w, h)
    const coarseR = Math.max(6, Math.min(14, Math.round(maxDim * 0.013)))
    const fineR = Math.max(3, Math.min(5, Math.round(coarseR * 0.35)))
    const trimap = buildAutoTrimap(alpha, w, h)
    const prior = alpha
    alpha = refineUnknownBandHybrid(photoRgba, prior, trimap, w, h, coarseR, fineR)

    if (cleanTopology) {
      suppressEdgeSpurs(alpha, prior, trimap, w, h)
      fillMaskPinholes(alpha, w, h, 0.48, 0.0008)
    }
    if (!options.skipPostDust) {
      removeMicroSpecks(alpha, w, h, 0.05, 0.0008, 16)
    }
    smoothContourAntiAlias(photoRgba, alpha, w, h)
    if (cleanTopology) refineStraightEdges(alpha, prior, w, h, photoRgba)
  }

  let outRgba: Uint8ClampedArray | undefined
  if (decontaminate) {
    outRgba = new Uint8ClampedArray(n * 4)
    outRgba.set(photoRgba.subarray(0, n * 4))
    decontaminateForegroundRgba(outRgba, alpha, w, h)
  }

  return { alpha, rgba: outRgba }
}

// ==================== Stage 6: 精确 2D EDT SDF 光滑白边贴纸描边 ====================

/**
 * 基于精确 O(N) 2D 欧氏距离变换生成手账白边贴纸底板（RGBA，#ffffff + 光滑 1.5px 抗锯齿边缘）：
 * - 忽略孤立噪点，对实心轮廓 (alpha >= 0.45) 执行轻度形态学闭运算，平滑微小凹口
 * - 使用 smoothstep(r + 0.75, r - 0.75, dist) 输出抗锯齿白边
 */
export function renderEdtStickerBorder(
  alpha: Float32Array | Uint8Array,
  w: number,
  h: number,
  radiusPx: number,
  alphaIsU8?: boolean,
): Uint8ClampedArray {
  return renderStickerBorderLayers(alpha, w, h, [radiusPx], alphaIsU8)[0]
}

/** 奶油边的两层通常共用同一闭运算半径，只做一次距离变换。 */
export function renderStickerBorderLayers(
  alpha: Float32Array | Uint8Array,
  w: number,
  h: number,
  radii: readonly number[],
  alphaIsU8 = alpha instanceof Uint8Array,
): Uint8ClampedArray[] {
  const n = w * h
  const thresh = alphaIsU8 ? 115 : 0.45 // 0.45 * 255 = 114.75
  const solid = new Uint8Array(n)
  let anySolid = false
  // 单点会被距离变换放大成整圆。允许斜向相连，保留一像素宽的线条。
  function hasNeighbor(i: number): boolean {
    const x = i % w
    if (x > 0 && alpha[i - 1] >= thresh) return true
    if (x < w - 1 && alpha[i + 1] >= thresh) return true
    for (let j = x > 0 ? i - 1 : i; j <= (x < w - 1 ? i + 1 : i); j++) {
      if (j >= w && alpha[j - w] >= thresh) return true
      if (j + w < n && alpha[j + w] >= thresh) return true
    }
    return false
  }
  for (let i = 0; i < n; i++) {
    if (alpha[i] >= thresh && hasNeighbor(i)) {
      solid[i] = 1
      anySolid = true
    }
  }
  if (!anySolid) return radii.map(() => new Uint8ClampedArray(n * 4))
  let prevRadius = -1
  let distSq: Float32Array
  return radii.map((radius) => {
    const r = Math.max(0.5, radius)
    const closeR = Math.max(1, Math.min(3, Math.round(r * 0.16)))
    if (closeR !== prevRadius) {
      distSq = closedBorderDistances(solid, w, h, closeR)
      prevRadius = closeR
    }
    return rasterizeBorder(distSq, r)
  })
}

function closedBorderDistances(solid: Uint8Array, w: number, h: number, closeR: number): Float32Array {
  const n = w * h
  // 轻度形态学闭运算（先外扩 closeR 再内缩 closeR），抚平 1-3px 微小锯齿凹坑
  let closed = solid
  if (closeR >= 1 && Math.min(w, h) > closeR * 2 + 2) {
    const edt1 = distanceTransform2D(solid, w, h)
    const closeSq = closeR * closeR
    const notDilated = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      if (edt1.distSq[i] > closeSq) notDilated[i] = 1
    }
    const edt2 = distanceTransform2D(notDilated, w, h)
    closed = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      // 距离恰好为 closeR 时圆盘已经碰到背景，用 >= 会使直边多膨胀 1px。
      if (solid[i] || edt2.distSq[i] > closeSq) closed[i] = 1
    }
  }

  return distanceTransform2D(closed, w, h).distSq
}

function rasterizeBorder(distSq: Float32Array, r: number): Uint8ClampedArray {
  const n = distSq.length
  const out = new Uint8ClampedArray(n * 4)
  const rHi = r + 0.75
  const rLo = Math.max(0, r - 0.75)
  const invSpan = 1 / Math.max(0.5, rHi - rLo)

  for (let i = 0; i < n; i++) {
    const d2 = distSq[i]
    if (d2 >= rHi * rHi) continue
    const dist = Math.sqrt(d2)
    let aa: number
    if (dist <= rLo) {
      aa = 1
    } else {
      const t = clamp01((rHi - dist) * invSpan)
      aa = t * t * (3 - 2 * t)
    }
    const a8 = Math.round(aa * 255)
    if (a8 > 0) {
      const p = i * 4
      out[p] = 255
      out[p + 1] = 255
      out[p + 2] = 255
      out[p + 3] = a8
    }
  }

  return out
}

// ==================== Stage 7: 局部 ROI 交互精修引擎 (Shared-Sampling + CIE-Lab GMM + BK GraphCut) ====================

interface DiagGmm {
  k: number
  weights: Float32Array
  means: Float32Array   // length k * 3
  invVars: Float32Array // length k * 3
  logNorms: Float32Array // log(weight) - 0.5 * sum(log(2*pi*var))
}

const LOG_2PI = Math.log(2 * Math.PI)

/** 在 CIE Lab (归一化) 样本集上用 k-means++ 初始化 + 3 轮 Lloyd 拟合 K=4 对角协方差 GMM（零 NaN 保护） */
function fitDiagGmmLab(
  lab: Float32Array,
  sampleIndices: Int32Array,
  sampleCount: number,
  maxK = 4,
): DiagGmm {
  if (sampleCount <= 0) {
    return {
      k: 1,
      weights: new Float32Array([1]),
      means: new Float32Array([0.5, 0, 0]),
      invVars: new Float32Array([4, 4, 4]),
      logNorms: new Float32Array([-0.5 * 3 * (LOG_2PI - Math.log(4))]),
    }
  }

  // 均匀子采样最多 1200 个点保证 < 1.5ms
  const stride = sampleCount > 1200 ? Math.floor(sampleCount / 1200) : 1
  const pts: number[] = []
  for (let i = 0; i < sampleCount; i += stride) pts.push(sampleIndices[i])
  const m = pts.length
  const k = Math.min(maxK, Math.max(1, Math.floor(m / 4)))

  const centers = new Float32Array(k * 3)
  // 确定性 k-means++（固定首个中心为中位点，后续选最大最小距离点，保证交互结果完全可复现）
  const firstIdx = pts[m >> 1] * 3
  centers[0] = lab[firstIdx]
  centers[1] = lab[firstIdx + 1]
  centers[2] = lab[firstIdx + 2]

  const minDist = new Float32Array(m)
  minDist.fill(Infinity)

  for (let c = 1; c < k; c++) {
    const prevOff = (c - 1) * 3
    const p0 = centers[prevOff]
    const p1 = centers[prevOff + 1]
    const p2 = centers[prevOff + 2]
    let bestPt = 0
    let bestD = -1
    for (let i = 0; i < m; i++) {
      const o = pts[i] * 3
      const d0 = lab[o] - p0
      const d1 = lab[o + 1] - p1
      const d2 = lab[o + 2] - p2
      const d = d0 * d0 + d1 * d1 + d2 * d2
      if (d < minDist[i]) minDist[i] = d
      if (minDist[i] > bestD) {
        bestD = minDist[i]
        bestPt = i
      }
    }
    const bo = pts[bestPt] * 3
    centers[c * 3] = lab[bo]
    centers[c * 3 + 1] = lab[bo + 1]
    centers[c * 3 + 2] = lab[bo + 2]
  }

  const assign = new Uint8Array(m)
  const sumC = new Float32Array(k * 3)
  const cntC = new Int32Array(k)

  // 3 轮 Lloyd 聚类
  for (let iter = 0; iter < 3; iter++) {
    sumC.fill(0)
    cntC.fill(0)
    for (let i = 0; i < m; i++) {
      const o = pts[i] * 3
      const x0 = lab[o]
      const x1 = lab[o + 1]
      const x2 = lab[o + 2]
      let bestK = 0
      let bestD = Infinity
      for (let c = 0; c < k; c++) {
        const co = c * 3
        const d0 = x0 - centers[co]
        const d1 = x1 - centers[co + 1]
        const d2 = x2 - centers[co + 2]
        const d = d0 * d0 + d1 * d1 + d2 * d2
        if (d < bestD) {
          bestD = d
          bestK = c
        }
      }
      assign[i] = bestK
      cntC[bestK]++
      const bo = bestK * 3
      sumC[bo] += x0
      sumC[bo + 1] += x1
      sumC[bo + 2] += x2
    }
    for (let c = 0; c < k; c++) {
      const cnt = cntC[c]
      if (cnt > 0) {
        const co = c * 3
        const inv = 1 / cnt
        centers[co] = sumC[co] * inv
        centers[co + 1] = sumC[co + 1] * inv
        centers[co + 2] = sumC[co + 2] * inv
      }
    }
  }

  // 计算对角方差与对数归一化常数
  const vars = new Float32Array(k * 3)
  for (let i = 0; i < m; i++) {
    const c = assign[i]
    const co = c * 3
    const o = pts[i] * 3
    const d0 = lab[o] - centers[co]
    const d1 = lab[o + 1] - centers[co + 1]
    const d2 = lab[o + 2] - centers[co + 2]
    vars[co] += d0 * d0
    vars[co + 1] += d1 * d1
    vars[co + 2] += d2 * d2
  }

  const weights = new Float32Array(k)
  const invVars = new Float32Array(k * 3)
  const logNorms = new Float32Array(k)
  const minVar = 0.0025

  for (let c = 0; c < k; c++) {
    const cnt = cntC[c]
    const w = Math.max(1e-3, cnt / m)
    weights[c] = w
    const co = c * 3
    const invCnt = cnt > 1 ? 1 / cnt : 1
    const v0 = Math.max(minVar, vars[co] * invCnt)
    const v1 = Math.max(minVar, vars[co + 1] * invCnt)
    const v2 = Math.max(minVar, vars[co + 2] * invCnt)
    invVars[co] = 1 / v0
    invVars[co + 1] = 1 / v1
    invVars[co + 2] = 1 / v2
    logNorms[c] = Math.log(w) - 0.5 * (3 * LOG_2PI + Math.log(v0 * v1 * v2))
  }

  return { k, weights, means: centers, invVars, logNorms }
}

/** 计算像素 Lab 特征在 GMM 下的负对数似然 (-log P(x)) */
function evalGmmNll(gmm: DiagGmm, x0: number, x1: number, x2: number): number {
  let maxLog = -Infinity
  const k = gmm.k
  const means = gmm.means
  const invVars = gmm.invVars
  const logNorms = gmm.logNorms

  // 展开计算 log-sum-exp（k <= 4，零分配）
  let l0 = -Infinity, l1 = -Infinity, l2 = -Infinity, l3 = -Infinity
  for (let c = 0; c < k; c++) {
    const co = c * 3
    const d0 = x0 - means[co]
    const d1 = x1 - means[co + 1]
    const d2 = x2 - means[co + 2]
    const lp = logNorms[c] - 0.5 * (d0 * d0 * invVars[co] + d1 * d1 * invVars[co + 1] + d2 * d2 * invVars[co + 2])
    if (lp > maxLog) maxLog = lp
    if (c === 0) l0 = lp
    else if (c === 1) l1 = lp
    else if (c === 2) l2 = lp
    else l3 = lp
  }
  let sumExp = 0
  if (k > 0) sumExp += Math.exp(l0 - maxLog)
  if (k > 1) sumExp += Math.exp(l1 - maxLog)
  if (k > 2) sumExp += Math.exp(l2 - maxLog)
  if (k > 3) sumExp += Math.exp(l3 - maxLog)
  const nll = -(maxLog + Math.log(Math.max(1e-30, sumExp)))
  return Number.isFinite(nll) ? Math.min(35, Math.max(-10, nll)) : 18
}

/**
 * 零 GC 扁平 TypedArray 实现的 Boykov-Kolmogorov 最小割 / 最大流求解器（8-连通网格图）。
 * 返回每个节点归属：1 = Source (FG)，0 = Sink (BG)。
 */
function solveBKGraphCut(
  nNodes: number,
  capS: Float32Array,
  capT: Float32Array,
  edgeU: Int32Array,
  edgeV: Int32Array,
  edgeW: Float32Array,
  edgeCount: number,
): Uint8Array {
  const numDirEdges = edgeCount * 2
  const firstEdge = new Int32Array(nNodes)
  firstEdge.fill(-1)
  const head = new Int32Array(numDirEdges)
  const next = new Int32Array(numDirEdges)
  const cap = new Float32Array(numDirEdges)

  for (let e = 0; e < edgeCount; e++) {
    const u = edgeU[e]
    const v = edgeV[e]
    const w = edgeW[e]
    const e0 = e * 2
    const e1 = e0 + 1
    head[e0] = v
    cap[e0] = w
    next[e0] = firstEdge[u]
    firstEdge[u] = e0

    head[e1] = u
    cap[e1] = w
    next[e1] = firstEdge[v]
    firstEdge[v] = e1
  }

  // excess[u] > 0 表示 u 连向 Source 的残量，< 0 表示连向 Sink 的残量
  const excess = new Float32Array(nNodes)
  const tree = new Int8Array(nNodes) // 0=FREE, 1=S, -1=T
  const parentEdge = new Int32Array(nNodes) // -1=TERMINAL, -2=ORPHAN, >=0 指向父节点的边（从 u 出发，head[e]=parent）
  const ts = new Int32Array(nNodes)
  const dist = new Int32Array(nNodes)
  const inActive = new Uint8Array(nNodes)
  const activeQ = new Int32Array(nNodes + 4)
  let qHead = 0
  let qTail = 0
  const qCap = nNodes + 4

  const pushActive = (u: number) => {
    if (inActive[u]) return
    inActive[u] = 1
    activeQ[qTail] = u
    if (++qTail === qCap) qTail = 0
  }
  const popActive = (): number => {
    while (qHead !== qTail) {
      const u = activeQ[qHead]
      if (++qHead === qCap) qHead = 0
      inActive[u] = 0
      if (tree[u] !== 0) return u
    }
    return -1
  }

  for (let u = 0; u < nNodes; u++) {
    const ex = capS[u] - capT[u]
    excess[u] = ex
    if (ex > 1e-6) {
      tree[u] = 1
      parentEdge[u] = -1
      pushActive(u)
    } else if (ex < -1e-6) {
      tree[u] = -1
      parentEdge[u] = -1
      pushActive(u)
    } else {
      tree[u] = 0
      parentEdge[u] = -2
    }
  }

  const orphans = new Int32Array(nNodes * 2)
  let orphanTop = 0
  let curTime = 0
  const maxAugments = Math.max(2000, nNodes * 3)
  let augments = 0

  // 辅助：检查节点 u 能否追溯到所属树根（带时间戳缓存）
  const isOriginTerminal = (uStart: number, treeSign: number): number => {
    let u = uStart
    let d = 0
    while (true) {
      if (ts[u] === curTime) {
        d += dist[u]
        break
      }
      const pe = parentEdge[u]
      if (pe === -1) {
        if ((treeSign === 1 && excess[u] > 1e-6) || (treeSign === -1 && excess[u] < -1e-6)) {
          ts[u] = curTime
          dist[u] = 0
          break
        }
        return -1
      }
      if (pe < 0) return -1
      u = head[pe]
      d++
      if (d > nNodes) return -1
    }
    // 回写路径上的距离缓存
    let v = uStart
    let dd = d
    while (v !== u) {
      ts[v] = curTime
      dist[v] = dd--
      v = head[parentEdge[v]]
    }
    return d
  }

  // 主循环：Growth -> Augmentation -> Adoption
  while (augments < maxAugments) {
    let meetEdge = -1
    let u = -1

    // 1. Growth
    growthLoop: while ((u = popActive()) !== -1) {
      const tu = tree[u]
      for (let e = firstEdge[u]; e !== -1; e = next[e]) {
        // 若 u 在 S 树，考察正向残量 cap[e]；若 u 在 T 树，考察反向残量 cap[e^1]
        const resCap = tu === 1 ? cap[e] : cap[e ^ 1]
        if (resCap <= 1e-6) continue
        const v = head[e]
        const tv = tree[v]
        if (tv === 0) {
          tree[v] = tu
          parentEdge[v] = e ^ 1 // head[e^1] === u
          ts[v] = ts[u]
          dist[v] = dist[u] + 1
          pushActive(v)
        } else if (tv !== tu) {
          // 找到从 S 到 T 的增广路径，保留 u 仍在 active 队列
          pushActive(u)
          meetEdge = tu === 1 ? e : (e ^ 1) // 保证 meetEdge 方向为 S -> T
          break growthLoop
        }
      }
    }

    if (meetEdge === -1) break
    augments++
    curTime++

    // 2. Augmentation: 沿 S 树回溯至源、沿 T 树回溯至汇，找瓶颈流量
    const sNode = head[meetEdge ^ 1]
    const tNode = head[meetEdge]
    let bottleneck = cap[meetEdge]

    let p = sNode
    let guard = 0
    while (parentEdge[p] >= 0 && ++guard <= nNodes) {
      const pe = parentEdge[p] // p -> parent(p)，流方向 parent(p) -> p 即 pe^1
      const c = cap[pe ^ 1]
      if (c < bottleneck) bottleneck = c
      p = head[pe]
    }
    if (excess[p] < bottleneck) bottleneck = excess[p]

    let q = tNode
    guard = 0
    while (parentEdge[q] >= 0 && ++guard <= nNodes) {
      const pe = parentEdge[q] // q -> parent(q)，流方向 q -> parent(q) 即 pe
      const c = cap[pe]
      if (c < bottleneck) bottleneck = c
      q = head[pe]
    }
    if (-excess[q] < bottleneck) bottleneck = -excess[q]

    if (bottleneck <= 1e-7) continue

    // 推流并收集孤儿节点
    cap[meetEdge] -= bottleneck
    cap[meetEdge ^ 1] += bottleneck

    p = sNode
    guard = 0
    while (parentEdge[p] >= 0 && ++guard <= nNodes) {
      const pe = parentEdge[p]
      cap[pe ^ 1] -= bottleneck
      cap[pe] += bottleneck
      if (cap[pe ^ 1] <= 1e-6) {
        parentEdge[p] = -2
        orphans[orphanTop++] = p
      }
      p = head[pe]
    }
    excess[p] -= bottleneck
    if (excess[p] <= 1e-6) {
      excess[p] = 0
      parentEdge[p] = -2
      orphans[orphanTop++] = p
    }

    q = tNode
    guard = 0
    while (parentEdge[q] >= 0 && ++guard <= nNodes) {
      const pe = parentEdge[q]
      cap[pe] -= bottleneck
      cap[pe ^ 1] += bottleneck
      if (cap[pe] <= 1e-6) {
        parentEdge[q] = -2
        orphans[orphanTop++] = q
      }
      q = head[pe]
    }
    excess[q] += bottleneck
    if (excess[q] >= -1e-6) {
      excess[q] = 0
      parentEdge[q] = -2
      orphans[orphanTop++] = q
    }

    // 3. Adoption: 为孤儿节点重新寻找合法父节点，否则释放为 FREE
    while (orphanTop > 0) {
      const o = orphans[--orphanTop]
      const to = tree[o]
      if (to === 0) continue

      let bestEdge = -1
      let bestDist = Infinity
      for (let e = firstEdge[o]; e !== -1; e = next[e]) {
        const nb = head[e]
        if (tree[nb] !== to) continue
        // 流向：S 树要求 nb -> o 有残量 (cap[e^1])；T 树要求 o -> nb 有残量 (cap[e])
        const c = to === 1 ? cap[e ^ 1] : cap[e]
        if (c <= 1e-6) continue
        const d = isOriginTerminal(nb, to)
        if (d >= 0 && d + 1 < bestDist) {
          bestDist = d + 1
          bestEdge = e
        }
      }

      if (bestEdge !== -1) {
        parentEdge[o] = bestEdge
        ts[o] = curTime
        dist[o] = bestDist
      } else {
        // 找不到合法父节点：将邻居重新激活，并将以 o 为父的子节点加入孤儿栈
        for (let e = firstEdge[o]; e !== -1; e = next[e]) {
          const nb = head[e]
          if (tree[nb] !== to) continue
          const c = to === 1 ? cap[e ^ 1] : cap[e]
          if (c > 1e-6) pushActive(nb)
          if (parentEdge[nb] === (e ^ 1)) {
            parentEdge[nb] = -2
            orphans[orphanTop++] = nb
          }
        }
        tree[o] = 0
        parentEdge[o] = -2
      }
    }
  }

  const out = new Uint8Array(nNodes)
  for (let i = 0; i < nNodes; i++) {
    out[i] = tree[i] === 1 ? 1 : 0
  }
  return out
}

/**
 * 局部 ROI Shared-Sampling Alpha Matting + 彩色引导滤波（供 'edge-refine' 与 'lasso-auto' 跨边模式复用）
 */
function runLocalSharedSamplingEdgeRefine(
  roiRgba: Uint8ClampedArray | Uint8Array,
  roiAlpha: Float32Array,
  strokeMask: Uint8Array,
  w: number,
  h: number,
): Float32Array {
  const n = w * h
  const trimap = new Uint8Array(n)
  const fgSeeds = new Uint8Array(n)
  const bgSeeds = new Uint8Array(n)
  const fgSampleList = new Int32Array(n)
  const bgSampleList = new Int32Array(n)
  let fgCnt = 0
  let bgCnt = 0

  for (let i = 0; i < n; i++) {
    if (strokeMask[i]) {
      trimap[i] = 128
    } else {
      const a = roiAlpha[i]
      if (a >= 0.85) {
        trimap[i] = 255
        fgSeeds[i] = 1
        fgSampleList[fgCnt++] = i
      } else if (a <= 0.15) {
        trimap[i] = 0
        bgSeeds[i] = 1
        bgSampleList[bgCnt++] = i
      } else {
        trimap[i] = 128
      }
    }
  }

  // 若用户把整个 ROI 都涂满了，尝试用 ROI 最外圈 2px 从原 alpha 兜底采样
  if (fgCnt < 4 || bgCnt < 4) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x > 1 && x < w - 2 && y > 1 && y < h - 2) continue
        const i = y * w + x
        if (roiAlpha[i] >= 0.6 && !fgSeeds[i]) {
          trimap[i] = 255
          fgSeeds[i] = 1
          fgSampleList[fgCnt++] = i
        } else if (roiAlpha[i] <= 0.4 && !bgSeeds[i]) {
          trimap[i] = 0
          bgSeeds[i] = 1
          bgSampleList[bgCnt++] = i
        }
      }
    }
  }

  if (fgCnt === 0 || bgCnt === 0) {
    // 缺乏任意一侧参照，降级为纯彩色引导滤波边缘贴合
    return guidedFilterRgbCore(roiRgba, roiAlpha, w, h, Math.min(8, Math.max(3, Math.round(Math.max(w, h) * 0.04))), 8e-5)
  }

  // 2-Pass Trimap 约束彩色引导滤波作为空间平滑先验
  const coarseR = Math.max(5, Math.min(12, Math.round(Math.max(w, h) * 0.05)))
  const q1 = guidedFilterRgbCore(roiRgba, roiAlpha, w, h, coarseR, 1e-4, trimap)
  const q2 = guidedFilterRgbCore(roiRgba, q1, w, h, 3, 2e-5, trimap)

  // 提取 K=4 前景/背景代表色（k-means++），结合 2D EDT 最近空间种子构成 Shared-Sampling 候选对
  const inv255 = 1 / 255
  const extractReps = (indices: Int32Array, count: number, maxK = 4): Float32Array => {
    const k = Math.min(maxK, count)
    const reps = new Float32Array(k * 3)
    const stride = count > 400 ? Math.floor(count / 400) : 1
    const sub: number[] = []
    for (let i = 0; i < count; i += stride) sub.push(indices[i])
    const m = sub.length
    const p0 = sub[m >> 1] * 4
    reps[0] = roiRgba[p0] * inv255
    reps[1] = roiRgba[p0 + 1] * inv255
    reps[2] = roiRgba[p0 + 2] * inv255
    const minD = new Float32Array(m)
    minD.fill(Infinity)
    for (let c = 1; c < k; c++) {
      const pr = reps[(c - 1) * 3]
      const pg = reps[(c - 1) * 3 + 1]
      const pb = reps[(c - 1) * 3 + 2]
      let best = 0
      let bestD = -1
      for (let i = 0; i < m; i++) {
        const pp = sub[i] * 4
        const dr = roiRgba[pp] * inv255 - pr
        const dg = roiRgba[pp + 1] * inv255 - pg
        const db = roiRgba[pp + 2] * inv255 - pb
        const d = dr * dr + dg * dg + db * db
        if (d < minD[i]) minD[i] = d
        if (minD[i] > bestD) {
          bestD = minD[i]
          best = i
        }
      }
      const bp = sub[best] * 4
      reps[c * 3] = roiRgba[bp] * inv255
      reps[c * 3 + 1] = roiRgba[bp + 1] * inv255
      reps[c * 3 + 2] = roiRgba[bp + 2] * inv255
    }
    return reps
  }

  const fgReps = extractReps(fgSampleList, fgCnt, 4)
  const bgReps = extractReps(bgSampleList, bgCnt, 4)
  const nFgReps = fgReps.length / 3
  const nBgReps = bgReps.length / 3

  const edtFg = distanceTransform2D(fgSeeds, w, h)
  const edtBg = distanceTransform2D(bgSeeds, w, h)

  // 每个未知像素考察 (最近空间 FG + 4 聚类 FG) × (最近空间 BG + 4 聚类 BG) 中色彩重建最优对
  const out = new Float32Array(roiAlpha)
  const localColor = new Float32Array(6)
  const candFg = new Float32Array((1 + nFgReps) * 3)
  const candBg = new Float32Array((1 + nBgReps) * 3)
  candFg.set(fgReps, 3)
  candBg.set(bgReps, 3)

  for (let i = 0; i < n; i++) {
    if (!strokeMask[i]) continue
    const fi = edtFg.nearestIdx[i]
    const bi = edtBg.nearestIdx[i]
    if (fi < 0 || bi < 0) {
      out[i] = q2[i]
      continue
    }

    sampleLocalSeedColor(roiRgba, trimap, 255, fi, w, h, localColor, 0)
    sampleLocalSeedColor(roiRgba, trimap, 0, bi, w, h, localColor, 3)
    candFg[0] = localColor[0]
    candFg[1] = localColor[1]
    candFg[2] = localColor[2]
    candBg[0] = localColor[3]
    candBg[1] = localColor[4]
    candBg[2] = localColor[5]

    const p = i * 4
    const cR = roiRgba[p] * inv255
    const cG = roiRgba[p + 1] * inv255
    const cB = roiRgba[p + 2] * inv255

    let bestObj = Infinity
    let bestAlpha = q2[i]
    let bestSep = 0
    let bestRes = 1

    const fCount = 1 + nFgReps
    const bCount = 1 + nBgReps
    for (let fj = 0; fj < fCount; fj++) {
      const fR = candFg[fj * 3]
      const fG = candFg[fj * 3 + 1]
      const fB = candFg[fj * 3 + 2]
      const fPen = fj === 0 ? 0 : 0.008 // 优先最近空间前景，防止远处同色干扰
      for (let bj = 0; bj < bCount; bj++) {
        const bR = candBg[bj * 3]
        const bG = candBg[bj * 3 + 1]
        const bB = candBg[bj * 3 + 2]
        const bPen = bj === 0 ? 0 : 0.008

        const dR = fR - bR
        const dG = fG - bG
        const dB = fB - bB
        const diffSq = dR * dR + dG * dG + dB * dB
        if (diffSq < 1e-4) continue

        const proj = (cR - bR) * dR + (cG - bG) * dG + (cB - bB) * dB
        const a = clamp01(proj / diffSq)
        const eR = cR - (a * fR + (1 - a) * bR)
        const eG = cG - (a * fG + (1 - a) * bG)
        const eB = cB - (a * fB + (1 - a) * bB)
        const resSq = eR * eR + eG * eG + eB * eB

        // 综合色彩重建误差 + 与空间先验 q2 的轻微一致性惩罚
        const priorDiff = a - q2[i]
        const obj = resSq + fPen + bPen + 0.012 * priorDiff * priorDiff
        if (obj < bestObj) {
          bestObj = obj
          bestAlpha = a
          bestSep = diffSq
          bestRes = resSq
        }
      }
    }

    const sepConf = bestSep / (bestSep + 0.01)
    const fitConf = Math.exp(-bestRes / 0.018)
    const wSample = 0.72 * sepConf * fitConf
    let aFinal = q2[i] * (1 - wSample) + bestAlpha * wSample

    if (aFinal <= 0.04) aFinal = 0
    else if (aFinal >= 0.96) aFinal = 1
    else {
      const t = (aFinal - 0.04) / 0.92
      const steep = t * t * (3 - 2 * t)
      aFinal = t * (1 - 0.35 * sepConf) + steep * (0.35 * sepConf)
    }
    out[i] = aFinal
  }

  // 再做一遍极小半径 (r=2) 引导滤波消除采样离散点块，并严格锁定 stroke 外部不变
  const smooth = guidedFilterRgbCore(roiRgba, out, w, h, 2, 3e-5)
  for (let i = 0; i < n; i++) {
    if (strokeMask[i]) out[i] = smooth[i]
    else out[i] = roiAlpha[i]
  }
  return out
}

/**
 * 局部 ROI CIE-Lab GMM + Boykov-Kolmogorov GraphCut 求解器
 * 统一支持 'smart-erase' | 'smart-restore' | 'lasso-keep' | 'lasso-erase'
 */
function runLocalGrabCut(
  roiRgba: Uint8ClampedArray | Uint8Array,
  roiAlpha: Float32Array,
  strokeMask: Uint8Array,
  w: number,
  h: number,
  mode: 'smart-erase' | 'smart-restore' | 'lasso-keep' | 'lasso-erase',
): Float32Array {
  const n = w * h
  // 1. 下采样至 <= 180px 求解网格以保证移动端 < 25ms
  const maxGrid = 180
  const scale = Math.min(1, maxGrid / Math.max(w, h))
  const gw = Math.max(4, Math.round(w * scale))
  const gh = Math.max(4, Math.round(h * scale))
  const gn = gw * gh

  const gLab = new Float32Array(gn * 3)
  const gAlpha = new Float32Array(gn)
  const gStroke = new Uint8Array(gn)

  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(h - 1, Math.floor(((gy + 0.5) / gh) * h))
    const dRow = gy * gw
    const sRow = sy * w
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(w - 1, Math.floor(((gx + 0.5) / gw) * w))
      const si = sRow + sx
      const gi = dRow + gx
      const sp = si * 4
      rgb255ToLabNorm(roiRgba[sp], roiRgba[sp + 1], roiRgba[sp + 2], gLab, gi * 3)
      gAlpha[gi] = roiAlpha[si]
      gStroke[gi] = strokeMask[si] ? 1 : 0
    }
  }

  // 2. 预计算 8-连通像素对边权 (Pairwise Smoothness in CIE Lab)
  const maxEdges = gn * 4
  const edgeU = new Int32Array(maxEdges)
  const edgeV = new Int32Array(maxEdges)
  const edgeD2 = new Float32Array(maxEdges)
  const edgeInvLen = new Float32Array(maxEdges)
  let edgeCount = 0
  let sumD2 = 0

  const addPair = (u: number, v: number, invLen: number) => {
    const uo = u * 3
    const vo = v * 3
    const d0 = gLab[uo] - gLab[vo]
    const d1 = gLab[uo + 1] - gLab[vo + 1]
    const d2 = gLab[uo + 2] - gLab[vo + 2]
    const dSq = d0 * d0 + d1 * d1 + d2 * d2
    edgeU[edgeCount] = u
    edgeV[edgeCount] = v
    edgeD2[edgeCount] = dSq
    edgeInvLen[edgeCount] = invLen
    sumD2 += dSq
    edgeCount++
  }

  const invSqrt2 = Math.SQRT1_2
  for (let y = 0; y < gh; y++) {
    const row = y * gw
    for (let x = 0; x < gw; x++) {
      const u = row + x
      if (x + 1 < gw) addPair(u, u + 1, 1)
      if (y + 1 < gh) addPair(u, u + gw, 1)
      if (x + 1 < gw && y + 1 < gh) addPair(u, u + gw + 1, invSqrt2)
      if (x > 0 && y + 1 < gh) addPair(u, u + gw - 1, invSqrt2)
    }
  }

  const meanD2 = edgeCount > 0 ? sumD2 / edgeCount : 0.02
  const beta = 1 / Math.max(1e-4, 2 * meanD2)
  const gamma = 18.0
  const edgeW = new Float32Array(edgeCount)
  for (let e = 0; e < edgeCount; e++) {
    edgeW[e] = gamma * edgeInvLen[e] * Math.exp(-beta * edgeD2[e]) + 0.12
  }

  // 3. 初始化节点角色 (0=Unknown, 1=HardFG, -1=HardBG, 2=SoftFGSeed, -2=SoftBGSeed) 与初始标签 curLabel
  const role = new Int8Array(gn)
  const curLabel = new Uint8Array(gn)

  for (let y = 0; y < gh; y++) {
    const isBorder = y <= 1 || y >= gh - 2
    const row = y * gw
    for (let x = 0; x < gw; x++) {
      const i = row + x
      const onFrame = isBorder || x <= 1 || x >= gw - 2
      const a = gAlpha[i]
      const inStroke = gStroke[i] !== 0

      if (mode === 'smart-erase') {
        if (inStroke) {
          // 软强 BG 偏置：涂到背景漏出物上直接沿真实色彩边干净抠除；误蹭到高对比主体边缘时能被边界与 FG GMM 挡住！
          role[i] = -2
          curLabel[i] = 0
        } else if (onFrame) {
          role[i] = a >= 0.75 ? 1 : a <= 0.25 ? -1 : 0
          curLabel[i] = a >= 0.5 ? 1 : 0
        } else {
          role[i] = 0
          curLabel[i] = a >= 0.5 ? 1 : 0
        }
      } else if (mode === 'smart-restore') {
        if (inStroke) {
          role[i] = 2
          curLabel[i] = 1
        } else if (onFrame) {
          role[i] = a >= 0.75 ? 1 : a <= 0.25 ? -1 : 0
          curLabel[i] = a >= 0.5 ? 1 : 0
        } else {
          role[i] = 0
          curLabel[i] = a >= 0.5 ? 1 : 0
        }
      } else if (mode === 'lasso-keep') {
        // 圈选保留：圈外原有背景作强 BG 锚点，圈外原有实心前景保持不动，圈内由 GrabCut 分离出主体
        if (!inStroke) {
          if (a >= 0.8) {
            role[i] = 1
            curLabel[i] = 1
          } else {
            role[i] = -1
            curLabel[i] = 0
          }
        } else {
          role[i] = 0
          curLabel[i] = 1
        }
      } else {
        // lasso-erase: 圈外实心前景锁死保护，圈内作强 BG 偏置沿真实边抠除
        if (!inStroke) {
          if (a >= 0.75) {
            role[i] = 1
            curLabel[i] = 1
          } else if (a <= 0.25) {
            role[i] = -1
            curLabel[i] = 0
          } else {
            role[i] = 0
            curLabel[i] = a >= 0.5 ? 1 : 0
          }
        } else {
          role[i] = -2
          curLabel[i] = 0
        }
      }
    }
  }

  // 4. 2 轮 GrabCut EM 迭代（CIE-Lab K=4 对角 GMM + BK Min-Cut）
  const fgIdxBuf = new Int32Array(gn)
  const bgIdxBuf = new Int32Array(gn)
  const capS = new Float32Array(gn)
  const capT = new Float32Array(gn)
  const HARD_CAP = 1e5
  const STROKE_BIAS = 4.6

  let segGrid: Uint8Array = new Uint8Array(curLabel)

  for (let em = 0; em < 2; em++) {
    let fgCount = 0
    let bgCount = 0
    for (let i = 0; i < gn; i++) {
      if (segGrid[i]) fgIdxBuf[fgCount++] = i
      else bgIdxBuf[bgCount++] = i
    }

    // 极端保护：若某一类样本完全为空（如整块全白画布上猛涂抠除），直接使用笔刷种子结果
    if (fgCount < 4 || bgCount < 4) {
      for (let i = 0; i < gn; i++) {
        if (role[i] === -2 || role[i] === -1) segGrid[i] = 0
        else if (role[i] === 2 || role[i] === 1) segGrid[i] = 1
      }
      break
    }

    const fgGmm = fitDiagGmmLab(gLab, fgIdxBuf, fgCount, 4)
    const bgGmm = fitDiagGmmLab(gLab, bgIdxBuf, bgCount, 4)

    for (let i = 0; i < gn; i++) {
      const r = role[i]
      if (r === 1) {
        capS[i] = HARD_CAP
        capT[i] = 0
        continue
      }
      if (r === -1) {
        capS[i] = 0
        capT[i] = HARD_CAP
        continue
      }

      const o = i * 3
      const dFg = evalGmmNll(fgGmm, gLab[o], gLab[o + 1], gLab[o + 2])
      const dBg = evalGmmNll(bgGmm, gLab[o], gLab[o + 1], gLab[o + 2])

      // 转换到非负终端容量：capS = 割断 S(FG) 的代价 = BG 似然代价；capT = 割断 T(BG) 的代价 = FG 似然代价
      let sCap = Math.max(0.01, dBg + 6.0)
      let tCap = Math.max(0.01, dFg + 6.0)

      // 轻微原蒙版先验（仅对未涂抹区域施加，避免远处背景突然翻转为前景）
      if (r === 0 && mode !== 'lasso-keep') {
        const a = gAlpha[i]
        if (a >= 0.85) sCap += 1.4
        else if (a <= 0.15) tCap += 1.4
      } else if (r === -2) {
        tCap += STROKE_BIAS
      } else if (r === 2) {
        sCap += STROKE_BIAS
      }

      capS[i] = sCap
      capT[i] = tCap
    }

    segGrid = solveBKGraphCut(gn, capS, capT, edgeU, edgeV, edgeW, edgeCount)
  }

  // 5. 将求解结果上采样回 roiW × roiH，在新的边界带执行小半径 RGB 引导滤波恢复亚像素软边
  const gridFloat = new Float32Array(gn)
  for (let i = 0; i < gn; i++) gridFloat[i] = segGrid[i]
  const upsampled = gw === w && gh === h ? gridFloat : resizeFloatMask(gridFloat, gw, gh, w, h)

  // 仅在距离原边界或新切割边界较近的区域做平滑过渡，保护 ROI 外沿无接缝
  const edgeRadius = Math.max(3, Math.min(6, Math.round(Math.max(w, h) * 0.025)))
  const refined = guidedFilterRgbCore(roiRgba, upsampled, w, h, edgeRadius, 4e-5)

  // 对紧贴 ROI 外框的 3px 未涂抹带做平滑羽化回原 roiAlpha，保证与外部画布严丝合缝
  const out = new Float32Array(n)
  const padFeather = Math.min(4, Math.floor(Math.min(w, h) / 6))
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      const i = row + x
      let v = refined[i]
      // 轻度边缘紧致化
      if (v <= 0.04) v = 0
      else if (v >= 0.96) v = 1
      else v = (v - 0.04) / 0.92

      if (!strokeMask[i] && padFeather > 0) {
        const dEdge = Math.min(x, y, w - 1 - x, h - 1 - y)
        if (dEdge < padFeather) {
          const fw = dEdge / padFeather
          v = roiAlpha[i] * (1 - fw) + v * fw
        }
      }
      out[i] = v
    }
  }

  // 清理局部切割留下的极微小浮尘
  removeMicroSpecks(out, w, h, 0.05, 0.0005, 8)
  return out
}

/**
 * 局部 ROI 交互式精修统一入口（供 MaskEditor 的智能抠除 / 智能补回 / 涂抹修边 / 圈选模式直接复用）
 */
export function refineMaskLocalROI(req: LocalRefineRequest): LocalRefineResult {
  const { roiRgba, roiAlpha, roiW, roiH, mode, strokeMask, decontaminate = true } = req
  const n = roiW * roiH
  if (roiW <= 0 || roiH <= 0 || n === 0 || roiAlpha.length < n || roiRgba.length < n * 4) {
    return {
      roiAlpha: new Float32Array(Math.max(0, n)),
      roiRgba: decontaminate ? new Uint8ClampedArray(Math.max(0, n) * 4) : undefined,
      dirtyRect: { x: 0, y: 0, w: 0, h: 0 },
    }
  }

  // 清洗输入 alpha 防止 NaN 传播
  const cleanIn = new Float32Array(n)
  let strokePixels = 0
  for (let i = 0; i < n; i++) {
    const v = roiAlpha[i]
    cleanIn[i] = Number.isFinite(v) ? clamp01(v) : 0
    if (strokeMask[i]) strokePixels++
  }

  if (strokePixels === 0) {
    const outRgba = decontaminate ? new Uint8ClampedArray(roiRgba.subarray(0, n * 4)) : undefined
    if (outRgba) decontaminateForegroundRgba(outRgba, cleanIn, roiW, roiH)
    return {
      roiAlpha: cleanIn,
      roiRgba: outRgba,
      dirtyRect: { x: 0, y: 0, w: 0, h: 0 },
    }
  }

  let effectiveMode: Exclude<LocalRefineMode, 'lasso-auto'>
  if (mode === 'lasso-auto') {
    // 自动判断圈选区域意图：跨边界 → 自动修边；纯背景区域 → 圈选保留；纯前景内部 → 圈选抠除
    let fgIn = 0
    let bgIn = 0
    let midIn = 0
    for (let i = 0; i < n; i++) {
      if (!strokeMask[i]) continue
      const a = cleanIn[i]
      if (a >= 0.75) fgIn++
      else if (a <= 0.25) bgIn++
      else midIn++
    }
    const fgFrac = fgIn / strokePixels
    const bgFrac = bgIn / strokePixels
    const midFrac = midIn / strokePixels
    if ((fgFrac > 0.08 && bgFrac > 0.08) || midFrac > 0.12) {
      effectiveMode = 'edge-refine'
    } else if (bgFrac >= 0.85) {
      effectiveMode = 'lasso-keep'
    } else {
      effectiveMode = 'lasso-erase'
    }
  } else {
    effectiveMode = mode
  }

  const outAlpha =
    effectiveMode === 'edge-refine'
      ? runLocalSharedSamplingEdgeRefine(roiRgba, cleanIn, strokeMask, roiW, roiH)
      : runLocalGrabCut(roiRgba, cleanIn, strokeMask, roiW, roiH, effectiveMode)

  // 清洗输出确保零 NaN
  let x0 = roiW
  let y0 = roiH
  let x1 = -1
  let y1 = -1
  for (let i = 0; i < n; i++) {
    const v = Number.isFinite(outAlpha[i]) ? clamp01(outAlpha[i]) : cleanIn[i]
    outAlpha[i] = v
    if (Math.abs(v - cleanIn[i]) > 1e-3 || strokeMask[i]) {
      const x = i % roiW
      const y = (i / roiW) | 0
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }

  let dirtyRect: RefineBox
  if (x1 < x0 || y1 < y0) {
    dirtyRect = { x: 0, y: 0, w: 0, h: 0 }
  } else {
    const pad = 2
    const dx0 = Math.max(0, x0 - pad)
    const dy0 = Math.max(0, y0 - pad)
    const dx1 = Math.min(roiW - 1, x1 + pad)
    const dy1 = Math.min(roiH - 1, y1 + pad)
    dirtyRect = { x: dx0, y: dy0, w: dx1 - dx0 + 1, h: dy1 - dy0 + 1 }
  }

  let outRgba: Uint8ClampedArray | undefined
  if (decontaminate) {
    outRgba = new Uint8ClampedArray(n * 4)
    outRgba.set(roiRgba.subarray(0, n * 4))
    decontaminateForegroundRgba(outRgba, outAlpha, roiW, roiH)
  }

  return {
    roiAlpha: outAlpha,
    roiRgba: outRgba,
    dirtyRect,
  }
}

/** 计算软蒙版的有效包围盒（maskW x maskH 坐标系）及面积占比 */
export function measureMaskBounds(
  mask: Float32Array,
  maskW: number,
  maskH: number,
  activeThreshold = 0.08,
): { box: RefineBox; coverage: number; hasForeground: boolean } {
  const n = maskW * maskH
  let x0 = maskW
  let y0 = maskH
  let x1 = -1
  let y1 = -1
  let solid = 0

  for (let i = 0; i < n; i++) {
    const v = mask[i]
    if (v > 0.45) solid++
    if (v > activeThreshold) {
      const x = i % maskW
      const y = (i / maskW) | 0
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  const coverage = n > 0 ? solid / n : 0
  if (x1 < x0 || y1 < y0) {
    return { box: { x: 0, y: 0, w: maskW, h: maskH }, coverage, hasForeground: false }
  }
  return {
    box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 },
    coverage,
    hasForeground: true,
  }
}

/** 将 maskW x maskH 坐标系下的包围盒映射到原图尺寸（带 1.5px 抗锯齿余量） */
export function scaleBoxToPhoto(box: RefineBox, maskW: number, maskH: number, photoW: number, photoH: number): RefineBox {
  const sx = photoW / maskW
  const sy = photoH / maskH
  const x0 = Math.max(0, Math.floor((box.x - 1) * sx))
  const y0 = Math.max(0, Math.floor((box.y - 1) * sy))
  const x1 = Math.min(photoW, Math.ceil((box.x + box.w + 1) * sx))
  const y1 = Math.min(photoH, Math.ceil((box.y + box.h + 1) * sy))
  return {
    x: x0,
    y: y0,
    w: Math.max(1, x1 - x0),
    h: Math.max(1, y1 - y0),
  }
}
