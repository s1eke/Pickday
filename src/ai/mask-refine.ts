// 抠图前后处理与精细化算法（纯 TypedArray 实现，零 DOM 强依赖，主线程与单测通用）：
// 1. 保持长宽比的 Letterbox 边缘延拓填充与还原（拒绝 9:16 照片被压扁，消除暗部除最大值噪点放大）
// 2. 双峰置信度分离度 & 画面边框截断检测（拦截桌面/白墙整块背景误当贴纸）
// 3. 中心先验 + 边缘惩罚 + 伴随物合并的多连通域提取（CandidateBlob[]，供 MaskEditor 一键点选）
// 4. 小主体两阶段 Coarse-to-Fine 局部高清重分割融合（平滑余弦羽化拼回原图蒙版）
// 5. O(N) 盒式积分图 3x3 协方差彩色引导滤波（RGB Guided Filter，将低清软蒙版吸附到真实色彩边缘）
// 6. 半透明边缘前景去杂色（Foreground Color Decontamination，彻底消除白边贴纸内圈黑灰脏边）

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

export type NormMode = 'imagenet' | 'u2net'

const MEAN = [0.485, 0.456, 0.406] as const
const STD = [0.229, 0.224, 0.225] as const

/** 计算保持长宽比缩放至原图软蒙版目标尺寸 (长边默认 448) */
export function computeMaskDims(srcW: number, srcH: number, maxSide = 448): { maskW: number; maskH: number } {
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

  // 先填中间行的左右补边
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

  // 再把顶部行向上复制、底部行向下复制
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
 * 将 size x size RGBA 转为 [1, 3, size, size] NCHW Float32Array。
 * - 'imagenet'：标准 /255 + ImageNet mean/std（适用于 TRACER / IS-Net 等现代模型）
 * - 'u2net'：div = Math.max(mx, 160)，修复夜景/暗调照片因 mx 过小导致的背景噪点暴增问题
 */
export function rgbaToNchwTensor(
  rgba: Uint8ClampedArray | Uint8Array,
  size: number,
  mode: NormMode = 'imagenet',
): Float32Array {
  const n = size * size
  let div = 255
  if (mode === 'u2net') {
    let mx = 160
    for (let i = 0; i < n * 4; i += 4) {
      if (rgba[i] > mx) mx = rgba[i]
      if (rgba[i + 1] > mx) mx = rgba[i + 1]
      if (rgba[i + 2] > mx) mx = rgba[i + 2]
    }
    div = mx
  }
  const invDiv = 1 / div
  const invStd0 = 1 / STD[0]
  const invStd1 = 1 / STD[1]
  const invStd2 = 1 / STD[2]
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const p = i * 4
    out[i] = (rgba[p] * invDiv - MEAN[0]) * invStd0
    out[n + i] = (rgba[p + 1] * invDiv - MEAN[1]) * invStd1
    out[2 * n + i] = (rgba[p + 2] * invDiv - MEAN[2]) * invStd2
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
 * 双峰置信度评估 & 画面外框截断检测：
 * 取代旧版无条件 min-max 拉伸 + `peak > 0.5` 判据。
 * - 检查前景高分分位数 (fgTopDecile)、前景-背景分离度 (separation = fgTopDecile - bgMean)
 * - 检查有效面积占比 coverage in [0.008, 0.92]
 * - 检查四周边框占满比例：若 > 74% 的画面周长都是实心前景，说明切到的是整张桌面/白墙而非独立贴纸主体 -> ok: false
 */
export function evaluateMaskQuality(mask: Float32Array, maskW: number, maskH: number): MaskQualityMetrics {
  const n = maskW * maskH
  if (n === 0) {
    return { ok: false, coverage: 0, fgTopDecile: 0, bgMean: 0, separation: 0, perimeterSolidRatio: 0, reason: 'empty' }
  }

  // 用 100 桶直方图 O(N) 精确统计前 10% 前景均值与背景均值，无需拷贝排序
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

  // 取前景候选的前 10%（最少取画面 0.25% 的像素防止极噪点单像素虚高）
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

  // 统计画面外圈周长上实心像素比例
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

/**
 * 提取 8-连通候选区块（CandidateBlob[]），结合高斯中心先验 + 平均置信度 + 贴边杂物惩罚打分，
 * 自动勾选主主体与合理的近邻伴随物（如杯子旁的勺子、钢笔旁的笔帽），剔除画面边缘半截键盘/盘子等杂物。
 */
export function extractCandidateBlobs(
  rawMask: Float32Array,
  maskW: number,
  maskH: number,
  threshold = 0.16,
): { blobs: CandidateBlob[]; filteredMask: Float32Array } {
  const n = maskW * maskH
  const visited = new Uint8Array(n)
  const stack = new Int32Array(n)
  const minPix = Math.max(12, Math.round(n * 0.0005))
  const edgeBand = Math.max(2, Math.round(Math.min(maskW, maskH) * 0.012))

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

  for (let s = 0; s < n; s++) {
    if (visited[s] || rawMask[s] < threshold) continue
    let sp = 0
    visited[s] = 1
    stack[sp++] = s

    const memberList: number[] = []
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

    while (sp > 0) {
      const idx = stack[--sp]
      memberList.push(idx)
      const v = rawMask[idx]
      const x = idx % maskW
      const y = (idx / maskW) | 0
      confSum += v
      if (v >= 0.35) {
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

      // 8-连通邻域，保证细斜向杯柄、花茎、吸管不断裂
      const yMin = y > 0 ? y - 1 : y
      const yMax = y < maskH - 1 ? y + 1 : y
      const xMin = x > 0 ? x - 1 : x
      const xMax = x < maskW - 1 ? x + 1 : x
      for (let ny = yMin; ny <= yMax; ny++) {
        const row = ny * maskW
        for (let nx = xMin; nx <= xMax; nx++) {
          const ni = row + nx
          if (!visited[ni] && rawMask[ni] >= threshold) {
            visited[ni] = 1
            stack[sp++] = ni
          }
        }
      }
    }

    if (memberList.length < minPix) continue
    // 至少要有一定核心置信度，过滤纯低置信雾团
    const meanConf = coreCount >= 6 ? coreConfSum / coreCount : confSum / memberList.length
    if (meanConf < 0.26) continue

    const area = confSum / n
    const cx = confSum > 0 ? wxSum / confSum : (x0 + x1) * 0.5
    const cy = confSum > 0 ? wySum / confSum : (y0 + y1) * 0.5
    const dx = (cx / maskW - 0.5) * 2
    const dy = (cy / maskH - 0.5) * 2
    // 高斯中心权重（sigma = 0.72，保留 0.16 保底以免偏构图唯一主体被完全抹掉）
    const centerWeight = Math.max(0.16, Math.exp(-(dx * dx + dy * dy) / (2 * 0.72 * 0.72)))

    // 贴边杂物惩罚：计算区块外围及自身有多少比例紧贴画幅边缘
    const approxPerim = Math.max(16, 2 * (x1 - x0 + 1 + (y1 - y0 + 1)))
    const perimTouch = borderTouch / Math.max(1, edgeBand * approxPerim * 0.5)
    const borderTouchFrac = borderTouch / memberList.length
    let borderPenalty = 1.0
    if (borderTouch > 0) {
      // 若区块重心偏边缘且大量像素紧贴画框（如桌角半截键盘/盘子），施加强惩罚；若重心居中仅底部触边（如半身猫/高杯），轻度扣分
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
      indices: Int32Array.from(memberList),
    })
  }

  comps.sort((a, b) => b.score - a.score)
  const kept = comps.slice(0, 8) // 最多保留前 8 个候选区块，避免极端碎块污染 UI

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
      // 近邻伴随物（如杯子旁的勺子/曲奇、笔旁的笔盖）
      const isCompanion =
        isCleanEdge &&
        c.meanConf >= 0.44 &&
        c.area >= 0.0015 &&
        gap <= Math.min(frameMax * 0.16, primDiag * 0.42) &&
        c.score >= prim.score * 0.035
      // 并列双主体（如并排两杯奶茶、一对玩偶）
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
 * 根据 CandidateBlob[].selected 合成软蒙版（对选中区块做 2px 外扩软包络以保留区块边缘原有的平滑羽化过渡）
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

  // 向外膨胀 2px 以容纳阈值 (< 0.16) 外侧的自然抗锯齿软边，同时不吞入未选中的其他区块像素
  const blocked = new Uint8Array(n)
  for (const b of blobs) {
    if (b.selected) continue
    const px = b.pixels
    for (let i = 0; i < n; i++) if (px[i]) blocked[i] = 1
  }

  const dilated = new Uint8Array(keep)
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? keep : new Uint8Array(dilated)
    for (let y = 0; y < maskH; y++) {
      const row = y * maskW
      for (let x = 0; x < maskW; x++) {
        const i = row + x
        if (!src[i]) continue
        if (x > 0 && !blocked[i - 1]) dilated[i - 1] = 1
        if (x < maskW - 1 && !blocked[i + 1]) dilated[i + 1] = 1
        if (y > 0 && !blocked[i - maskW]) dilated[i - maskW] = 1
        if (y < maskH - 1 && !blocked[i + maskW]) dilated[i + maskW] = 1
      }
    }
  }

  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (dilated[i]) out[i] = rawMask[i]
  }
  return out
}

/**
 * 判断是否需要触发第二遍局部高清重分割，并计算外扩 ~22% 的原图裁剪框
 */
export function planSecondPassCrop(
  photoW: number,
  photoH: number,
  subjectBox: RefineBox,
  coverage: number,
  expandRatio = 0.22,
): RefineBox | null {
  if (coverage >= 0.4) return null
  if (Math.max(subjectBox.w, subjectBox.h) >= 0.8 * Math.max(photoW, photoH)) return null
  if (subjectBox.w < 8 || subjectBox.h < 8) return null

  const pad = Math.round(Math.max(subjectBox.w, subjectBox.h) * expandRatio)
  const x0 = Math.max(0, Math.floor(subjectBox.x - pad))
  const y0 = Math.max(0, Math.floor(subjectBox.y - pad))
  const x1 = Math.min(photoW, Math.ceil(subjectBox.x + subjectBox.w + pad))
  const y1 = Math.min(photoH, Math.ceil(subjectBox.y + subjectBox.h + pad))
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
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
  // 先将 cropSquareMask 还原为裁剪窗口在 maskW x maskH 尺度下的子图尺寸
  const subX0 = Math.max(0, Math.floor((cropBox.x / photoW) * maskW))
  const subY0 = Math.max(0, Math.floor((cropBox.y / photoH) * maskH))
  const subX1 = Math.min(maskW, Math.ceil(((cropBox.x + cropBox.w) / photoW) * maskW))
  const subY1 = Math.min(maskH, Math.ceil(((cropBox.y + cropBox.h) / photoH) * maskH))
  const subW = Math.max(1, subX1 - subX0)
  const subH = Math.max(1, subY1 - subY0)

  const cropUnpadded = unpadLetterboxMask(cropSquareMask, cropSpec, subW, subH)
  const out = new Float32Array(pass1Mask)

  // 仅对落入原图内部的裁剪边界做 8% 宽度的平滑余弦羽化（紧贴原图外框的边无需羽化）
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

// ==================== O(N) 彩色引导滤波 (RGB Guided Filter) ====================

/** O(N) 可分离滑动窗口均值滤波（边缘采用 clamp 镜像延拓，无黑边伪影） */
export function boxFilter2D(src: Float32Array, w: number, h: number, r: number, tmp?: Float32Array): Float32Array {
  if (r <= 0 || w <= 1 || h <= 1) return new Float32Array(src)
  const n = w * h
  const horiz = tmp && tmp.length >= n ? tmp : new Float32Array(n)
  const out = new Float32Array(n)
  const invD = 1 / (2 * r + 1)

  // 水平方向滑动累加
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

  // 垂直方向滑动累加
  for (let x = 0; x < w; x++) {
    let sum = horiz[x] * (r + 1)
    for (let y = 1; y <= r; y++) sum += horiz[(y < h ? y : h - 1) * w + x]
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum * invD
      const addY = y + r + 1
      const subY = y - r
      sum += horiz[(addY < h ? addY : h - 1) * w + x] - horiz[(subY >= 0 ? subY : 0) * w + x]
    }
  }
  return out
}

/**
 * O(N) 3x3 协方差全彩引导滤波（He et al., TPAMI 2013 Color Guided Filter + Fast Subsampling）：
 * 利用高分辨率原图 RGB 色彩边界引导粗糙软蒙版边缘向真实物体边缘贴合（即便前景背景亮度相近、仅色相不同也能精准切开！）。
 */
export function guidedFilterRgb(
  guideRgba: Uint8ClampedArray | Uint8Array,
  alpha: Float32Array,
  w: number,
  h: number,
  radius = 6,
  eps = 1e-3,
): Float32Array {
  const n = w * h
  if (n === 0 || radius <= 0) return new Float32Array(alpha)

  // 大尺寸主体启用 Fast Guided Filter (s = 2) 求线性系数再以全分辨率 RGB 引导合成，兼顾亚像素边缘锐度与极速响应
  const sub = n > 560_000 ? 2 : 1
  const sw = sub === 1 ? w : Math.max(2, Math.round(w / sub))
  const sh = sub === 1 ? h : Math.max(2, Math.round(h / sub))
  const sn = sw * sh
  const sr = Math.max(2, Math.round(radius / sub))

  const Ir = new Float32Array(sn)
  const Ig = new Float32Array(sn)
  const Ib = new Float32Array(sn)
  const P = sub === 1 ? alpha : resizeFloatMask(alpha, w, h, sw, sh)
  const inv255 = 1 / 255

  if (sub === 1) {
    for (let i = 0; i < n; i++) {
      const p = i * 4
      Ir[i] = guideRgba[p] * inv255
      Ig[i] = guideRgba[p + 1] * inv255
      Ib[i] = guideRgba[p + 2] * inv255
    }
  } else {
    for (let y = 0; y < sh; y++) {
      const sy = Math.min(h - 1, Math.floor(((y + 0.5) * h) / sh))
      const dstRow = y * sw
      for (let x = 0; x < sw; x++) {
        const sx = Math.min(w - 1, Math.floor(((x + 0.5) * w) / sw))
        const p = (sy * w + sx) * 4
        const i = dstRow + x
        Ir[i] = guideRgba[p] * inv255
        Ig[i] = guideRgba[p + 1] * inv255
        Ib[i] = guideRgba[p + 2] * inv255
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

  // 对每个像素求解 3x3 对称正定线性方程组 (Sigma + eps * I) * a = cov(I, p)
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

    // 余子式与行列式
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

  let meanAr = boxFilter2D(ar, sw, sh, sr, scratch)
  let meanAg = boxFilter2D(ag, sw, sh, sr, scratch)
  let meanAb = boxFilter2D(ab, sw, sh, sr, scratch)
  let meanB = boxFilter2D(b0, sw, sh, sr, scratch)

  if (sub !== 1) {
    meanAr = resizeFloatMaskSimple(meanAr, sw, sh, w, h)
    meanAg = resizeFloatMaskSimple(meanAg, sw, sh, w, h)
    meanAb = resizeFloatMaskSimple(meanAb, sw, sh, w, h)
    meanB = resizeFloatMaskSimple(meanB, sw, sh, w, h)
  }

  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const p = i * 4
    const r = guideRgba[p] * inv255
    const g = guideRgba[p + 1] * inv255
    const b = guideRgba[p + 2] * inv255
    let q = meanAr[i] * r + meanAg[i] * g + meanAb[i] * b + meanB[i]
    // 消除平坦背景/实心主体处极微弱的线性残差（< 0.025 归 0，> 0.975 归 1）
    q = (q - 0.025) / 0.95
    out[i] = q <= 0 ? 0 : q >= 1 ? 1 : q
  }
  return out
}

/** 不带 [0, 1] 截断的双线性插值，用于上采样引导滤波线性系数 a_r, a_g, a_b, b */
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

// ==================== 前景边缘去杂色 (Foreground Color Decontamination) ====================

/**
 * 消除半透明边缘像素 (0.04 < alpha < 0.96) 混入的背景底色：
 * 利用归一化盒式掩码平滑估计局部背景色 B 与局部内部前景色 F_in，
 * 从观测色 C = alpha * F + (1 - alpha) * B 反推纯净前景色 F，
 * 杜绝白边贴纸 ('outline') 在主体和白边之间夹一圈黑/灰脏环！
 */
export function decontaminateForegroundRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  alpha: Float32Array,
  w: number,
  h: number,
  bandRadius = 9,
): void {
  const n = w * h
  if (n === 0) return

  const wBg = new Float32Array(n)
  const bgR = new Float32Array(n)
  const bgG = new Float32Array(n)
  const bgB = new Float32Array(n)

  const wFg = new Float32Array(n)
  const fgR = new Float32Array(n)
  const fgG = new Float32Array(n)
  const fgB = new Float32Array(n)

  let hasBg = false
  let hasFg = false
  for (let i = 0; i < n; i++) {
    const a = alpha[i]
    const p = i * 4
    if (a < 0.16) {
      const t = 1 - a / 0.16
      const wb = t * t * t
      wBg[i] = wb
      bgR[i] = rgba[p] * wb
      bgG[i] = rgba[p + 1] * wb
      bgB[i] = rgba[p + 2] * wb
      hasBg = true
    } else if (a > 0.84) {
      const t = (a - 0.84) / 0.16
      const wf = t * t * t
      wFg[i] = wf
      fgR[i] = rgba[p] * wf
      fgG[i] = rgba[p + 1] * wf
      fgB[i] = rgba[p + 2] * wf
      hasFg = true
    }
  }

  if (hasBg) {
    const scratch = new Float32Array(n)
    const r = Math.max(3, Math.min(bandRadius, Math.floor(Math.min(w, h) / 2) - 1))
    if (r >= 2) {
      const denBg = boxFilter2D(wBg, w, h, r, scratch)
      const numBgR = boxFilter2D(bgR, w, h, r, scratch)
      const numBgG = boxFilter2D(bgG, w, h, r, scratch)
      const numBgB = boxFilter2D(bgB, w, h, r, scratch)

      const denFg = hasFg ? boxFilter2D(wFg, w, h, r, scratch) : null
      const numFgR = hasFg ? boxFilter2D(fgR, w, h, r, scratch) : null
      const numFgG = hasFg ? boxFilter2D(fgG, w, h, r, scratch) : null
      const numFgB = hasFg ? boxFilter2D(fgB, w, h, r, scratch) : null

      for (let i = 0; i < n; i++) {
        const a = alpha[i]
        const p = i * 4
        if (a > 0.04 && a < 0.96 && denBg[i] > 1e-4) {
          const invBg = 1 / denBg[i]
          const br = numBgR[i] * invBg
          const bg = numBgG[i] * invBg
          const bb = numBgB[i] * invBg

          const cr = rgba[p]
          const cg = rgba[p + 1]
          const cb = rgba[p + 2]

          // 反混合：F_est = (C - (1 - a) * B) / max(a, 0.22)
          const denom = Math.max(a, 0.22)
          let er = (cr - (1 - a) * br) / denom
          let eg = (cg - (1 - a) * bg) / denom
          let eb = (cb - (1 - a) * bb) / denom

          // 若邻域存在可靠实心前景，则在极低 alpha 处向邻域内部前景色平滑锚定，防止除小 alpha 产生过冲彩噪
          if (denFg && numFgR && numFgG && numFgB && denFg[i] > 1e-4) {
            const invFg = 1 / denFg[i]
            const ir = numFgR[i] * invFg
            const ig = numFgG[i] * invFg
            const ib = numFgB[i] * invFg
            const anchor = a < 0.45 ? (0.45 - a) / 0.45 : 0
            er = er * (1 - anchor * 0.65) + ir * (anchor * 0.65)
            eg = eg * (1 - anchor * 0.65) + ig * (anchor * 0.65)
            eb = eb * (1 - anchor * 0.65) + ib * (anchor * 0.65)

            const loR = Math.min(cr, ir) - 16
            const hiR = Math.max(cr, ir) + 16
            const loG = Math.min(cg, ig) - 16
            const hiG = Math.max(cg, ig) + 16
            const loB = Math.min(cb, ib) - 16
            const hiB = Math.max(cb, ib) + 16
            er = Math.min(hiR, Math.max(loR, er))
            eg = Math.min(hiG, Math.max(loG, eg))
            eb = Math.min(hiB, Math.max(loB, eb))
          }

          rgba[p] = er <= 0 ? 0 : er >= 255 ? 255 : Math.round(er)
          rgba[p + 1] = eg <= 0 ? 0 : eg >= 255 ? 255 : Math.round(eg)
          rgba[p + 2] = eb <= 0 ? 0 : eb >= 255 ? 255 : Math.round(eb)
        }
        rgba[p + 3] = a <= 0.01 ? 0 : a >= 0.995 ? 255 : Math.round(a * 255)
      }
      return
    }
  }

  for (let i = 0; i < n; i++) {
    const a = alpha[i]
    rgba[i * 4 + 3] = a <= 0.01 ? 0 : a >= 0.995 ? 255 : Math.round(a * 255)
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
