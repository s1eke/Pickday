// 主体聚焦多视角取景 + 柔和背景虚化降噪 + 零样本中文词表与个人贴纸视觉记忆融合
import { classify } from './client'
import type { VisionClassifyOutput } from './cls-engine'
import { resolveThing } from './comment'
import type { Recognition, VibeKey } from './comment'
import { encodeEmbedding, matchMemory } from './memory'
import type { MemoryEntry } from './memory'
import { hasPhotoDetail } from './photo-quality'
import { inferTraits } from './taxonomy'
import type { Category, Thing } from './taxonomy'
import { resolveCategoryForLabel } from './zh-dict'

export const VISION_INPUT_SIZE = 224
export const CLIP_MEAN: readonly [number, number, number] = [0.48145466, 0.4578275, 0.40821073]
export const CLIP_STD: readonly [number, number, number] = [0.26862954, 0.26130258, 0.27577711]

export interface CropBox {
  x: number
  y: number
  w: number
  h: number
}

export interface SubjectFocusInput {
  box: CropBox
  /** 是否成功分割出明确前景主体 */
  ok: boolean
  coverage?: number
  /** 原始前景置信度蒙版（0..1 或 0..255），用于在主体框外施加柔和镜头散景虚化 */
  rawMask?: Float32Array | Uint8Array | null
  maskW?: number
  maskH?: number
  /** 若未直接传 rawMask，也可从透明底抠图画布 cut 的 alpha 通道提取主体轮廓 */
  cut?: HTMLCanvasElement | null
}

export interface PreparedViews {
  /** 连续拼接的 [count, 3, size, size] NCHW 张量 */
  data: Float32Array
  size: number
  count: number
  /** 各视角融合权重（之和为 1） */
  weights: number[]
  /** 实际取景框列表（便于可视化调试与单测断言） */
  boxes: CropBox[]
}

export interface RecognizeSubjectResult extends Recognition {
  /** L2 归一化图像向量的紧凑 Int8 Base64 编码（< 750B，可直接存入 StickerMeta.embed） */
  embed?: string
  /** 原始归一化浮点特征（512 维） */
  embedVec?: Float32Array
  /** 视觉氛围得分明细 */
  vibeScores?: Partial<Record<VibeKey, number>>
}

function makeOffscreenCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/**
 * 以主体中心构造等比例正方形取景框（允许边长超出原图短边而绝不压扁变形；尽量平移留在画面内）
 */
export function computeAspectSquareCrop(imgW: number, imgH: number, box: CropBox, scale: number): CropBox {
  const maxAllowed = Math.max(imgW, imgH)
  const rawSide = Math.max(16, Math.max(box.w, box.h) * scale)
  const side = Math.min(rawSide, maxAllowed)

  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2

  let x = cx - side / 2
  let y = cy - side / 2

  // 若画面在该方向够放，尽量把框挪进画面内；若画面比 side 窄，则居中留对称柔和补边
  if (side <= imgW) x = Math.min(Math.max(0, x), imgW - side)
  else x = (imgW - side) / 2

  if (side <= imgH) y = Math.min(Math.max(0, y), imgH - side)
  else y = (imgH - side) / 2

  return { x, y, w: side, h: side }
}

/**
 * 纯类型数组双通道可分离滑动盒式模糊（不依赖浏览器 ctx.filter，在旧版 iOS Safari / Android WebView 与 Node 单测中 100% 一致）
 */
export function blurRgbaBuffer(src: Uint8ClampedArray, w: number, h: number, radius: number, passes = 2): Uint8ClampedArray {
  if (radius < 1 || w < 2 || h < 2) return new Uint8ClampedArray(src)
  let cur = new Uint8ClampedArray(src)
  const tmp = new Uint8ClampedArray(src.length)
  const r = Math.min(radius, Math.max(1, Math.min(w, h) - 1))
  const diam = r * 2 + 1

  for (let p = 0; p < passes; p++) {
    // 水平方向
    for (let y = 0; y < h; y++) {
      const row = y * w
      let sr = 0
      let sg = 0
      let sb = 0
      for (let k = -r; k <= r; k++) {
        const x = k < 0 ? 0 : k >= w ? w - 1 : k
        const idx = (row + x) * 4
        sr += cur[idx]
        sg += cur[idx + 1]
        sb += cur[idx + 2]
      }
      for (let x = 0; x < w; x++) {
        const outIdx = (row + x) * 4
        tmp[outIdx] = (sr / diam + 0.5) | 0
        tmp[outIdx + 1] = (sg / diam + 0.5) | 0
        tmp[outIdx + 2] = (sb / diam + 0.5) | 0
        tmp[outIdx + 3] = 255

        const leftX = x - r <= 0 ? 0 : x - r
        const rightX = x + r + 1 >= w ? w - 1 : x + r + 1
        const lIdx = (row + leftX) * 4
        const rIdx = (row + rightX) * 4
        sr += cur[rIdx] - cur[lIdx]
        sg += cur[rIdx + 1] - cur[lIdx + 1]
        sb += cur[rIdx + 2] - cur[lIdx + 2]
      }
    }

    // 垂直方向
    for (let x = 0; x < w; x++) {
      let sr = 0
      let sg = 0
      let sb = 0
      for (let k = -r; k <= r; k++) {
        const y = k < 0 ? 0 : k >= h ? h - 1 : k
        const idx = (y * w + x) * 4
        sr += tmp[idx]
        sg += tmp[idx + 1]
        sb += tmp[idx + 2]
      }
      for (let y = 0; y < h; y++) {
        const outIdx = (y * w + x) * 4
        cur[outIdx] = (sr / diam + 0.5) | 0
        cur[outIdx + 1] = (sg / diam + 0.5) | 0
        cur[outIdx + 2] = (sb / diam + 0.5) | 0
        cur[outIdx + 3] = 255

        const topY = y - r <= 0 ? 0 : y - r
        const botY = y + r + 1 >= h ? h - 1 : y + r + 1
        const tIdx = (topY * w + x) * 4
        const bIdx = (botY * w + x) * 4
        sr += tmp[bIdx] - tmp[tIdx]
        sg += tmp[bIdx + 1] - tmp[tIdx + 1]
        sb += tmp[bIdx + 2] - tmp[tIdx + 2]
      }
    }
  }
  return cur
}

/** 对单通道前景权重图做轻微外扩与羽化，避免主体边缘出现硬切晕圈 */
export function featherAlphaMask(alpha: Float32Array, size: number, radius = 3): Float32Array {
  if (radius < 1) return alpha
  const tmp = new Float32Array(alpha.length)
  const out = new Float32Array(alpha.length)
  const r = Math.min(radius, size - 1)
  const diam = r * 2 + 1

  for (let y = 0; y < size; y++) {
    const row = y * size
    let sum = 0
    for (let k = -r; k <= r; k++) sum += alpha[row + (k < 0 ? 0 : k >= size ? size - 1 : k)]
    for (let x = 0; x < size; x++) {
      // 取原值与局部均值的较大值，实现柔性的边缘保护外扩
      tmp[row + x] = Math.max(alpha[row + x], sum / diam)
      const lx = x - r <= 0 ? 0 : x - r
      const rx = x + r + 1 >= size ? size - 1 : x + r + 1
      sum += alpha[row + rx] - alpha[row + lx]
    }
  }

  for (let x = 0; x < size; x++) {
    let sum = 0
    for (let k = -r; k <= r; k++) sum += tmp[(k < 0 ? 0 : k >= size ? size - 1 : k) * size + x]
    for (let y = 0; y < size; y++) {
      out[y * size + x] = Math.max(alpha[y * size + x] * 0.85, sum / diam)
      const ty = y - r <= 0 ? 0 : y - r
      const by = y + r + 1 >= size ? size - 1 : y + r + 1
      sum += tmp[by * size + x] - tmp[ty * size + x]
    }
  }
  return out
}

/**
 * 在 RGBA 像素缓冲上对蒙版外部施加自然镜头虚化 + 轻度去饱和 + 柔光压暗：
 * 既能彻底压制背景里的键盘、显示器、杂乱桌面抢戏，又不会产生纯黑白硬抠图的失真边缘伪影！
 */
export function applySoftBokehFocus(
  rgba: Uint8ClampedArray,
  size: number,
  cropAlpha: Float32Array,
): Uint8ClampedArray {
  const blurred = blurRgbaBuffer(rgba, size, size, 8, 2)
  const softAlpha = featherAlphaMask(cropAlpha, size, 3)
  const out = new Uint8ClampedArray(rgba.length)
  const n = size * size

  for (let i = 0; i < n; i++) {
    const fg = Math.min(1, Math.max(0, softAlpha[i]))
    const p = i * 4
    if (fg >= 0.995) {
      out[p] = rgba[p]
      out[p + 1] = rgba[p + 1]
      out[p + 2] = rgba[p + 2]
      out[p + 3] = 255
      continue
    }
    const br = blurred[p]
    const bg = blurred[p + 1]
    const bb = blurred[p + 2]
    const luma = 0.299 * br + 0.587 * bg + 0.114 * bb

    // 轻度去饱和（向亮度靠拢 32%）+ 轻微压暗并垫一点暖中性底，模拟大光圈虚化背景
    const mutedR = (br * 0.68 + luma * 0.32) * 0.82 + 22
    const mutedG = (bg * 0.68 + luma * 0.32) * 0.82 + 21
    const mutedB = (bb * 0.68 + luma * 0.32) * 0.82 + 20

    const inv = 1 - fg
    out[p] = Math.round(rgba[p] * fg + mutedR * inv)
    out[p + 1] = Math.round(rgba[p + 1] * fg + mutedG * inv)
    out[p + 2] = Math.round(rgba[p + 2] * fg + mutedB * inv)
    out[p + 3] = 255
  }
  return out
}

/** RGBA 像素缓冲 → CLIP 标准化 NCHW Float32Array */
export function rgbaToClipTensor(
  rgba: Uint8ClampedArray,
  size: number,
  mean: readonly [number, number, number] = CLIP_MEAN,
  std: readonly [number, number, number] = CLIP_STD,
): Float32Array {
  const n = size * size
  const out = new Float32Array(n * 3)
  const inv255 = 1 / 255
  for (let i = 0; i < n; i++) {
    const p = i * 4
    out[i] = (rgba[p] * inv255 - mean[0]) / std[0]
    out[n + i] = (rgba[p + 1] * inv255 - mean[1]) / std[1]
    out[2 * n + i] = (rgba[p + 2] * inv255 - mean[2]) / std[2]
  }
  return out
}

/** 对 NCHW 张量直接做水平镜像翻转（零额外 Canvas 绘制开销） */
export function flipTensorHorizontal(tensor: Float32Array, size: number): Float32Array {
  const n = size * size
  const out = new Float32Array(tensor.length)
  for (let c = 0; c < 3; c++) {
    const chOff = c * n
    for (let y = 0; y < size; y++) {
      const rowOff = chOff + y * size
      for (let x = 0; x < size; x++) {
        out[rowOff + x] = tensor[rowOff + (size - 1 - x)]
      }
    }
  }
  return out
}

/** 将原图中的正方形框（支持框略微超出短边时的柔和边缘延展填充）采样到 size x size RGBA 缓冲 */
function rasterizeSquareCrop(photo: HTMLCanvasElement, sq: CropBox, size: number): Uint8ClampedArray {
  const c = makeOffscreenCanvas(size, size)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'

  // 取景框完整落在原图内时不会露出背景，省去整张图的模糊和回读。
  if (sq.x < 0 || sq.y < 0 || sq.x + sq.w > photo.width || sq.y + sq.h > photo.height) {
    ctx.fillStyle = '#e9e2d8'
    ctx.fillRect(0, 0, size, size)
    ctx.drawImage(photo, 0, 0, photo.width, photo.height, 0, 0, size, size)
    const padBg = blurRgbaBuffer(ctx.getImageData(0, 0, size, size).data, size, size, 12, 2)
    ctx.putImageData(new ImageData(new Uint8ClampedArray(padBg), size, size), 0, 0)
  }

  const sx0 = Math.max(0, sq.x)
  const sy0 = Math.max(0, sq.y)
  const sx1 = Math.min(photo.width, sq.x + sq.w)
  const sy1 = Math.min(photo.height, sq.y + sq.h)
  const sw = sx1 - sx0
  const sh = sy1 - sy0

  if (sw > 0 && sh > 0) {
    const scale = size / sq.w
    const dx = (sx0 - sq.x) * scale
    const dy = (sy0 - sq.y) * scale
    const dw = sw * scale
    const dh = sh * scale
    ctx.drawImage(photo, sx0, sy0, sw, sh, dx, dy, dw, dh)
  }

  return ctx.getImageData(0, 0, size, size).data
}

/** 将全图 rawMask 或局部 cut alpha 重采样到取景框 sq 对应的 size x size 前景权重图 */
function sampleCropAlpha(
  photoW: number,
  photoH: number,
  sq: CropBox,
  size: number,
  subject: SubjectFocusInput,
): Float32Array | null {
  if (subject.rawMask && subject.rawMask.length > 0) {
    const mw = subject.maskW ?? Math.round(Math.sqrt(subject.rawMask.length))
    const mh = subject.maskH ?? Math.round(subject.rawMask.length / Math.max(1, mw))
    if (mw > 0 && mh > 0 && mw * mh <= subject.rawMask.length) {
      const isByte = subject.rawMask instanceof Uint8Array
      const out = new Float32Array(size * size)
      for (let y = 0; y < size; y++) {
        const py = sq.y + ((y + 0.5) / size) * sq.h
        if (py < 0 || py >= photoH) continue
        const my = Math.min(mh - 1, Math.max(0, Math.floor((py / photoH) * mh)))
        for (let x = 0; x < size; x++) {
          const px = sq.x + ((x + 0.5) / size) * sq.w
          if (px < 0 || px >= photoW) continue
          const mx = Math.min(mw - 1, Math.max(0, Math.floor((px / photoW) * mw)))
          const v = subject.rawMask[my * mw + mx]
          out[y * size + x] = isByte ? v / 255 : v
        }
      }
      return out
    }
  }

  if (subject.cut && subject.cut.width > 0 && subject.cut.height > 0) {
    const c = makeOffscreenCanvas(size, size)
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    const scale = size / sq.w
    const dx = (subject.box.x - sq.x) * scale
    const dy = (subject.box.y - sq.y) * scale
    const dw = subject.box.w * scale
    const dh = subject.box.h * scale
    ctx.drawImage(subject.cut, 0, 0, subject.cut.width, subject.cut.height, dx, dy, dw, dh)
    const px = ctx.getImageData(0, 0, size, size).data
    const out = new Float32Array(size * size)
    for (let i = 0; i < out.length; i++) out[i] = px[i * 4 + 3] / 255
    return out
  }

  return null
}

/**
 * 构建多视角输入张量：
 * - 当抠图找到明确主体 (ok === true)：
 *   - View 1 (0.50)：1.12x 等比例主体特写 + 蒙版外柔和镜头虚化与轻度降饱和（杜绝背景显示器/键盘喧宾夺主）
 *   - View 2 (0.25)：View 1 的水平翻转视角
 *   - View 3 (0.25)：1.55x 宽幅上下文自然框（不虚化，保留餐桌/房间/阳光等场景氛围信息）
 * - 当未找到独立前景 (ok === false)：
 *   - 采用居中大正方形 + 0.68x 黄金比例细节框 + 长轴互补框（绝不压扁变形，也无重复视角）
 */
function planRecognitionViews(
  photo: HTMLCanvasElement,
  subject: SubjectFocusInput,
  size: number,
) {
  const W = photo.width
  const H = photo.height

  if (subject.ok && subject.box.w > 2 && subject.box.h > 2) {
    const tightBox = computeAspectSquareCrop(W, H, subject.box, 1.12)
    const wideBox = computeAspectSquareCrop(W, H, subject.box, 1.55)

    let tightRgba = rasterizeSquareCrop(photo, tightBox, size)
    const alpha = sampleCropAlpha(W, H, tightBox, size, subject)
    if (alpha) {
      tightRgba = applySoftBokehFocus(tightRgba, size, alpha)
    }

    const v1 = rgbaToClipTensor(tightRgba, size)
    return {
      first: v1,
      extra: () => [
        flipTensorHorizontal(v1, size),
        rgbaToClipTensor(rasterizeSquareCrop(photo, wideBox, size), size),
      ],
      weights: [0.5, 0.25, 0.25],
      boxes: [tightBox, tightBox, wideBox],
    }
  }

  // ok === false：无显著独立前景时，做等比例多尺度无重复取景
  const short = Math.min(W, H)
  const centerBox: CropBox = { x: (W - short) / 2, y: (H - short) / 2, w: short, h: short }
  const goldenSide = Math.max(16, short * 0.68)
  const goldenBox: CropBox = { x: (W - goldenSide) / 2, y: (H - goldenSide) / 2, w: goldenSide, h: goldenSide }

  const v1 = rgbaToClipTensor(rasterizeSquareCrop(photo, centerBox, size), size)
  let thirdBox: CropBox
  if (Math.abs(W - H) > short * 0.1) {
    // 长方形画面：取偏上/偏左的黄金分割位正方形，兼顾构图重心而不与正中框重复
    thirdBox =
      H > W
        ? { x: 0, y: Math.max(0, (H - short) * 0.2), w: short, h: short }
        : { x: Math.max(0, (W - short) * 0.2), y: 0, w: short, h: short }
  } else {
    thirdBox = centerBox
  }
  return {
    first: v1,
    extra: () => [
      rgbaToClipTensor(rasterizeSquareCrop(photo, goldenBox, size), size),
      thirdBox === centerBox
        ? flipTensorHorizontal(v1, size)
        : rgbaToClipTensor(rasterizeSquareCrop(photo, thirdBox, size), size),
    ],
    weights: [0.45, 0.3, 0.25],
    boxes: [centerBox, goldenBox, thirdBox],
  }
}

function packViews(views: Float32Array[]): Float32Array {
  const data = new Float32Array(views.length * views[0].length)
  views.forEach((view, i) => data.set(view, i * view.length))
  return data
}

export function prepareRecognitionViews(
  photo: HTMLCanvasElement,
  subject: SubjectFocusInput,
  size = VISION_INPUT_SIZE,
): PreparedViews {
  const { first, extra, weights, boxes } = planRecognitionViews(photo, subject, size)
  return { data: packViews([first, ...extra()]), size, count: 3, weights, boxes }
}

function resolveZeroShotFromOutput(
  output: VisionClassifyOutput | null,
): Recognition & { embedVec?: Float32Array; vibeScores?: Partial<Record<VibeKey, number>> } {
  if (!output) return { thing: null, candidates: [] }

  const agg = resolveThing(output.topConcepts)
  return {
    ...agg,
    vibe: output.vibe,
    embedVec: output.embed.length > 0 ? output.embed : undefined,
    vibeScores: output.vibeScores,
  }
}

/**
 * 将零样本开放词表识别结果与用户个人贴纸库视觉记忆 k-NN 融合：
 * 确认过的名字达到阈值且明显领先才作为首选，其他命中仅作为候选。
 */
export function fuseRecognition(
  rawOutput: VisionClassifyOutput | null,
  options: {
    library?: readonly MemoryEntry[]
  } = {},
): RecognizeSubjectResult {
  const zeroShot = resolveZeroShotFromOutput(rawOutput)
  const embedVec = zeroShot.embedVec
  const embed = embedVec && embedVec.length > 0 ? encodeEmbedding(embedVec) : undefined

  if (!embedVec || embedVec.length === 0 || !options.library || options.library.length === 0) {
    return { ...zeroShot, embed }
  }

  const mem = matchMemory(embedVec, options.library, {
    resolveCategory: resolveCategoryForLabel,
  })

  if (!mem.direct && mem.candidates.length === 0) {
    return { ...zeroShot, embed }
  }

  const toMemoryThing = (name: string, memCat: Category): Thing => {
    // 若历史自定义贴纸当时存成了 generic（如猫名「煤球」），而当前视觉模型明确认出它是 cat，自动继承具体分类以生成贴切评语！
    const finalCat =
      memCat === 'generic' && zeroShot.thing && zeroShot.thing.category !== 'generic'
        ? zeroShot.thing.category
        : memCat
    return {
      name,
      category: finalCat,
      traits: inferTraits(name, finalCat, { fromMemory: true }),
    }
  }

  const pushUnique = (list: Thing[], item: Thing, limit = 5) => {
    if (list.length >= limit) return
    if (!list.some((x) => x.name === item.name)) list.push(item)
  }

  if (mem.direct) {
    const directThing = toMemoryThing(mem.direct.name, mem.direct.category)
    const merged: Thing[] = [directThing]
    for (const mc of mem.candidates) pushUnique(merged, toMemoryThing(mc.name, mc.category))
    if (zeroShot.thing) pushUnique(merged, zeroShot.thing)
    for (const zc of zeroShot.candidates) pushUnique(merged, zc)

    return {
      thing: directThing,
      candidates: merged,
      vibe: zeroShot.vibe ?? null,
      vibeScores: zeroShot.vibeScores,
      confidence: mem.direct.similarity,
      fromMemory: true,
      embed,
      embedVec,
    }
  }

  // 0.79 <= sim < 0.87：把个人记忆候选插在候选栏最前面，方便用户一下点中
  const merged: Thing[] = []
  for (const mc of mem.candidates) pushUnique(merged, toMemoryThing(mc.name, mc.category))
  if (zeroShot.thing) pushUnique(merged, zeroShot.thing)
  for (const zc of zeroShot.candidates) pushUnique(merged, zc)

  return {
    thing: zeroShot.thing,
    candidates: merged,
    vibe: zeroShot.vibe ?? null,
    vibeScores: zeroShot.vibeScores,
    confidence: zeroShot.confidence,
    fromMemory: false,
    embed,
    embedVec,
  }
}

export interface RecognizeOptions {
  library?: readonly MemoryEntry[]
  mode?: 'adaptive' | 'single' | 'full'
  signal?: AbortSignal
  /** 补算时 count 为新增视角数，weights 也包含已完成的首视角。 */
  classifyRunner?: (
    data: Float32Array,
    size: number,
    count: number,
    weights: number[],
    firstEmbed?: Float32Array,
  ) => Promise<VisionClassifyOutput>
}

function isSubjectFocusInput(v: SubjectFocusInput | CropBox): v is SubjectFocusInput {
  return 'box' in v && 'ok' in v
}

/**
 * 端到端主体识别入口：前景聚焦多视角预处理 → Worker 视觉推理 → 开放词表与个人贴纸记忆融合
 */
export async function recognizeSubject(
  photo: HTMLCanvasElement,
  subjectOrBox: SubjectFocusInput | CropBox,
  options: RecognizeOptions = {},
): Promise<RecognizeSubjectResult> {
  const subject: SubjectFocusInput = isSubjectFocusInput(subjectOrBox)
    ? subjectOrBox
    : {
        box: subjectOrBox,
        ok: !(subjectOrBox.x === 0 && subjectOrBox.y === 0 && subjectOrBox.w === photo.width && subjectOrBox.h === photo.height),
      }

  const { mode = 'adaptive', signal, library, classifyRunner: runner = classify } = options
  signal?.throwIfAborted()
  const detailed = hasPhotoDetail(photo)
  // 低信息画面不向开放词表强行索取物品名称。曾明确命名的同类照片仍可找回。
  const samples = detailed ? library : library?.filter((s) => s.labelSource === 'confirmed' && s.embed)
  if (!detailed && !samples?.length) return { thing: null, candidates: [], vibe: null }

  const size = VISION_INPUT_SIZE
  if (detailed && mode === 'full') {
    const views = prepareRecognitionViews(photo, subject, size)
    const output = await runner(views.data, size, views.count, views.weights)
    signal?.throwIfAborted()
    return fuseRecognition(output, { library })
  }

  const plan = planRecognitionViews(photo, subject, size)
  // Worker 会转移输入缓冲的所有权。只在可能需要镜像时保留原始张量。
  const input = mode === 'adaptive' && detailed ? plan.first.slice() : plan.first
  const primary = await runner(input, size, 1, [1])
  signal?.throwIfAborted()
  if (!detailed) {
    return fuseRecognition({ ...primary, topConcepts: [], vibe: null, vibeScores: {} }, { library: samples })
  }
  const first = fuseRecognition(primary, { library })
  const [best, second] = primary.topConcepts
  const confident = first.thing && best?.prob >= 0.22 && (second?.prob ?? 0) < best.prob * 0.7
  if (mode === 'single' || first.fromMemory || confident) return first

  // 低置信或近似并列才额外编码两张。复用首张向量，无需第 4 次推理。
  const extra = plan.extra()
  const output = await runner(packViews(extra), size, extra.length, plan.weights, primary.embed)
  signal?.throwIfAborted()
  return fuseRecognition(output, { library })
}

