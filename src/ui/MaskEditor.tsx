// 智能交互式抠图修补器：猛涂智能抠除/补回/修边、圈选自动精修/AI重抠、边缘吸附精修画笔、3模式高对比预览与双指缩放
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { JSX, PointerEvent as RPointerEvent } from 'react'
import type { LocalRefineMode, RefineBox } from '../ai/mask-refine'
import { createMaskSession } from '../ai/mask-worker-client'
import type { MaskSession } from '../ai/mask-worker-client'
import { useBack } from '../lib/backstack'
import { cssVars, useClosing } from './fx'
import { Icon } from './icons'
import './mask-editor.css'

export interface MaskBox {
  x: number
  y: number
  w: number
  h: number
}

export interface MaskBlobItem {
  id: number
  box: MaskBox // in maskW x maskH coordinates
  area: number
  score: number
  selected: boolean
  pixels: Uint8Array // length = maskW * maskH, 1 where pixel belongs to this blob
}

export interface MaskEditorProps {
  /** Decoded source photo canvas */
  photo: HTMLCanvasElement
  /** Current soft alpha mask (0..1), length = maskW * maskH */
  initialMask: Float32Array
  maskW: number
  maskH: number
  /** Detected candidate connected components (optional; if >= 2 blobs exist, offer 1-tap toggle!) */
  blobs?: MaskBlobItem[]
  /** Optional local AI re-segmentation callback for Lasso "AI重抠" override */
  onBoxRecut?: (currentMask: Float32Array, roiBox: MaskBox) => Promise<Float32Array>
  /** Called with a new Float32Array (length = maskW * maskH) when user taps 完成 */
  onApply: (editedMask: Float32Array, updatedBlobs?: MaskBlobItem[]) => void
  onCancel: () => void
}

type PrimaryTool = 'erase' | 'restore' | 'edge-refine' | 'region'
type BrushStyle = 'smart' | 'fine'
type ViewMode = 'compare' | 'inspect' | 'outline'
type LassoAction = 'lasso-auto' | 'lasso-keep' | 'lasso-erase' | 'ai-recut'

interface Pt {
  x: number
  y: number
}

/** 紧凑 ROI 补丁历史项：只存脏矩形内像素变化，内存占用降 5-15 倍，支持 30 步秒级撤销/重做 */
interface HistoryPatch {
  box: MaskBox
  before: Uint8Array
  after: Uint8Array
  blobBefore: boolean[]
  blobAfter: boolean[]
  lassoTag?: number
}

interface BlobCentroid {
  cx: number
  cy: number
}

interface ActiveLasso {
  tag: number
  pts: Pt[]
  box: MaskBox
  strokeMask: Uint8Array
  preBoxU8: Uint8Array
  preBlobs: boolean[]
  activeAction: LassoAction
}

interface SolvingStrokeOverlay {
  startedAt: number
  ptsMask: Pt[]
  brushRMask: number
  isLasso: boolean
  strokeColor: string
  fillColor: string
}

interface SnapPulseOverlay {
  startedAt: number
  duration: number
  points: Float32Array // interleaved [x0, y0, x1, y1, ...] in mask coordinates
  color: string
}

const MAX_HISTORY = 30
const MIN_BRUSH_PX = 6
const MAX_BRUSH_PX = 52

const SMART_SIZE_PRESETS: { label: string; px: number; dot: number }[] = [
  { label: '中', px: 28, dot: 8 },
  { label: '粗', px: 44, dot: 12 },
]

const FINE_SIZE_PRESETS: { label: string; px: number; dot: number }[] = [
  { label: '细', px: 10, dot: 5 },
  { label: '中', px: 20, dot: 8 },
  { label: '粗', px: 34, dot: 11 },
]

const REFINE_SIZE_PRESETS: { label: string; px: number; dot: number }[] = [
  { label: '细', px: 18, dot: 6 },
  { label: '中', px: 30, dot: 9 },
  { label: '粗', px: 46, dot: 12 },
]

const LOUPE_SIZE = 116
const LOUPE_MAG = 2.5

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function makeOffscreen(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

function quantizeAlpha(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0
}

function extractRoiAlphaF32(mask: Float32Array, maskW: number, box: MaskBox): Float32Array {
  const out = new Float32Array(box.w * box.h)
  for (let y = 0; y < box.h; y++) {
    const srcOff = (box.y + y) * maskW + box.x
    out.set(mask.subarray(srcOff, srcOff + box.w), y * box.w)
  }
  return out
}

function extractRoiMaskU8(mask: Float32Array, maskW: number, box: MaskBox): Uint8Array {
  const out = new Uint8Array(box.w * box.h)
  for (let y = 0; y < box.h; y++) {
    const srcRow = (box.y + y) * maskW + box.x
    const dstRow = y * box.w
    for (let x = 0; x < box.w; x++) {
      out[dstRow + x] = quantizeAlpha(mask[srcRow + x])
    }
  }
  return out
}

function applyRoiAlphaF32(dstMask: Float32Array, maskW: number, box: MaskBox, roiAlpha: Float32Array): void {
  for (let y = 0; y < box.h; y++) {
    const dstRow = (box.y + y) * maskW + box.x
    const srcRow = y * box.w
    for (let x = 0; x < box.w; x++) {
      const v = roiAlpha[srcRow + x]
      dstMask[dstRow + x] = v <= 0 ? 0 : v >= 1 ? 1 : v
    }
  }
}

function applyRoiMaskU8(dstMask: Float32Array, maskW: number, box: MaskBox, roiU8: Uint8Array): void {
  for (let y = 0; y < box.h; y++) {
    const dstRow = (box.y + y) * maskW + box.x
    const srcRow = y * box.w
    for (let x = 0; x < box.w; x++) {
      dstMask[dstRow + x] = roiU8[srcRow + x] / 255
    }
  }
}

function padBox(box: MaskBox, pad: number, maxW: number, maxH: number): MaskBox {
  const x0 = clamp(Math.floor(box.x - pad), 0, maxW - 1)
  const y0 = clamp(Math.floor(box.y - pad), 0, maxH - 1)
  const x1 = clamp(Math.ceil(box.x + box.w + pad), x0 + 1, maxW)
  const y1 = clamp(Math.ceil(box.y + box.h + pad), y0 + 1, maxH)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** 计算笔触或圈选外接框并按约定外扩 pad = max(32, round(0.35 * max(strokeW, strokeH))) */
function computePaddedRoiFromPts(pts: Pt[], brushR: number, maskW: number, maskH: number): MaskBox {
  let minX = maskW - 1
  let minY = maskH - 1
  let maxX = 0
  let maxY = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  const rx0 = Math.floor(minX - brushR)
  const ry0 = Math.floor(minY - brushR)
  const rx1 = Math.ceil(maxX + brushR)
  const ry1 = Math.ceil(maxY + brushR)
  const strokeW = Math.max(1, rx1 - rx0 + 1)
  const strokeH = Math.max(1, ry1 - ry0 + 1)
  const pad = Math.max(32, Math.round(0.35 * Math.max(strokeW, strokeH)))

  const x0 = clamp(rx0 - pad, 0, maskW - 1)
  const y0 = clamp(ry0 - pad, 0, maskH - 1)
  const x1 = clamp(rx1 + pad + 1, x0 + 1, maskW)
  const y1 = clamp(ry1 + pad + 1, y0 + 1, maskH)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** 将折线笔触光栅化为 ROI 局部 strokeMask (0 / 255) */
function rasterizePolylineToRoi(pts: Pt[], rx: number, ry: number, box: MaskBox): Uint8Array {
  const out = new Uint8Array(box.w * box.h)
  if (pts.length === 0) return out
  const safeRx = Math.max(1.2, rx)
  const safeRy = Math.max(1.2, ry)
  const invRx2 = 1 / (safeRx * safeRx)
  const invRy2 = 1 / (safeRy * safeRy)

  const stamp = (cx: number, cy: number) => {
    const lx = cx - box.x
    const ly = cy - box.y
    const x0 = clamp(Math.floor(lx - safeRx), 0, box.w - 1)
    const x1 = clamp(Math.ceil(lx + safeRx), 0, box.w - 1)
    const y0 = clamp(Math.floor(ly - safeRy), 0, box.h - 1)
    const y1 = clamp(Math.ceil(ly + safeRy), 0, box.h - 1)
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - ly
      const dy2 = dy * dy * invRy2
      if (dy2 > 1) continue
      const row = y * box.w
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - lx
        if (dx * dx * invRx2 + dy2 <= 1) {
          out[row + x] = 255
        }
      }
    }
  }

  stamp(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const dist = Math.hypot((b.x - a.x) / safeRx, (b.y - a.y) / safeRy)
    const steps = Math.max(1, Math.ceil(dist / 0.35))
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      stamp(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
    }
  }
  return out
}

/** 扫描线多边形填充：将圈选路径闭合光栅化为 ROI 局部 strokeMask (0 / 255) */
function rasterizePolygonToRoi(pts: Pt[], box: MaskBox): Uint8Array {
  if (pts.length < 3) {
    return rasterizePolylineToRoi(pts, 10, 10, box)
  }
  const out = new Uint8Array(box.w * box.h)
  const n = pts.length
  const xs: number[] = []

  for (let y = 0; y < box.h; y++) {
    const sy = box.y + y + 0.5
    xs.length = 0
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const pi = pts[i]
      const pj = pts[j]
      if ((pi.y > sy) !== (pj.y > sy)) {
        const ix = pi.x + ((sy - pi.y) * (pj.x - pi.x)) / (pj.y - pi.y)
        xs.push(ix - box.x)
      }
    }
    if (xs.length < 2) continue
    xs.sort((a, b) => a - b)
    const row = y * box.w
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = clamp(Math.floor(xs[k]), 0, box.w - 1)
      const x1 = clamp(Math.ceil(xs[k + 1]), 0, box.w - 1)
      for (let x = x0; x <= x1; x++) out[row + x] = 255
    }
  }

  // 叠加 1.5px 闭合边界，防止极细套索出现零像素空区
  const border = rasterizePolylineToRoi([...pts, pts[0]], 1.5, 1.5, box)
  for (let i = 0; i < out.length; i++) {
    if (border[i]) out[i] = 255
  }
  return out
}

/** 提取 ROI 内新贴合的轮廓边界点（用于 250ms 贴边微光反馈） */
function extractContourPulsePoints(
  beforeU8: Uint8Array,
  afterMask: Float32Array,
  maskW: number,
  box: MaskBox,
): Float32Array {
  const coords: number[] = []
  for (let y = 1; y < box.h - 1; y++) {
    const gy = box.y + y
    const row = gy * maskW
    const bRow = y * box.w
    for (let x = 1; x < box.w - 1; x++) {
      const gx = box.x + x
      const i = row + gx
      const a = afterMask[i]
      if (a < 0.45) continue
      const isEdge =
        afterMask[i - 1] < 0.45 ||
        afterMask[i + 1] < 0.45 ||
        afterMask[i - maskW] < 0.45 ||
        afterMask[i + maskW] < 0.45
      if (!isEdge) continue
      const diff = Math.abs(a - beforeU8[bRow + x] / 255)
      if (diff > 0.06 || Math.abs(afterMask[i - 1] - beforeU8[bRow + x - 1] / 255) > 0.06) {
        coords.push(gx + 0.5, gy + 0.5)
      }
    }
  }
  const maxPts = 800
  const count = coords.length >> 1
  if (count <= maxPts) return Float32Array.from(coords)
  const out = new Float32Array(maxPts * 2)
  const stride = count / maxPts
  for (let k = 0; k < maxPts; k++) {
    const idx = Math.min(count - 1, Math.floor(k * stride)) * 2
    out[k * 2] = coords[idx]
    out[k * 2 + 1] = coords[idx + 1]
  }
  return out
}

function traceRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w * 0.5, h * 0.5)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** 构造高对比度暗色冷红斜纹图案：无论深色咖啡、暖色木桌还是白色物体都能一眼辨清边界 */
function createHighContrastStripePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = makeOffscreen(14, 14)
  const tctx = tile.getContext('2d')
  if (!tctx) return null
  tctx.clearRect(0, 0, 14, 14)
  tctx.strokeStyle = 'rgba(255, 255, 255, 0.11)'
  tctx.lineWidth = 1.4
  tctx.beginPath()
  tctx.moveTo(-4, 10)
  tctx.lineTo(10, -4)
  tctx.moveTo(0, 14)
  tctx.lineTo(14, 0)
  tctx.moveTo(4, 18)
  tctx.lineTo(18, 4)
  tctx.stroke()
  return ctx.createPattern(tile, 'repeat')
}

/** Catmull-Rom 样条插值点（t in 0..1） */
function catmullRom(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const t2 = t * t
  const t3 = t2 * t
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  }
}

function strokePaletteFor(tool: PrimaryTool): { stroke: string; fill: string; pulse: string } {
  switch (tool) {
    case 'erase':
      return {
        stroke: 'rgba(224, 96, 74, 0.78)',
        fill: 'rgba(224, 96, 74, 0.36)',
        pulse: '#ff967a',
      }
    case 'restore':
      return {
        stroke: 'rgba(56, 168, 142, 0.8)',
        fill: 'rgba(56, 168, 142, 0.36)',
        pulse: '#6be3c5',
      }
    case 'edge-refine':
      return {
        stroke: 'rgba(240, 174, 62, 0.85)',
        fill: 'rgba(245, 184, 85, 0.38)',
        pulse: '#ffd978',
      }
    case 'region':
      return {
        stroke: 'rgba(229, 143, 107, 0.96)',
        fill: 'rgba(229, 143, 107, 0.16)',
        pulse: '#ffe2a8',
      }
  }
}

export function MaskEditor({
  photo,
  initialMask,
  maskW,
  maskH,
  blobs,
  onBoxRecut,
  onApply,
  onCancel,
}: MaskEditorProps): JSX.Element {
  const [closing, close] = useClosing(onCancel, 190)
  useBack(close)

  const safeW = Math.max(1, Math.round(maskW))
  const safeH = Math.max(1, Math.round(maskH))
  const maskLen = safeW * safeH

  const validBlobs = useMemo(() => {
    if (!blobs || blobs.length === 0) return []
    return blobs.filter((b) => b.pixels && b.pixels.length === maskLen)
  }, [blobs, maskLen])
  const hasMultiBlobs = validBlobs.length >= 2

  const blobCentroids = useMemo<BlobCentroid[]>(() => {
    return validBlobs.map((b) => {
      let sx = 0
      let sy = 0
      let cnt = 0
      const px = b.pixels
      for (let i = 0; i < maskLen; i++) {
        if (px[i]) {
          sx += (i % safeW) + 0.5
          sy += ((i / safeW) | 0) + 0.5
          cnt++
        }
      }
      if (cnt === 0) {
        return { cx: b.box.x + b.box.w * 0.5, cy: b.box.y + b.box.h * 0.5 }
      }
      return { cx: sx / cnt, cy: sy / cnt }
    })
  }, [validBlobs, maskLen, safeW])

  const initialMaskCopy = useMemo(() => {
    const copy = new Float32Array(maskLen)
    const n = Math.min(initialMask.length, maskLen)
    for (let i = 0; i < n; i++) copy[i] = clamp(initialMask[i], 0, 1)
    return copy
  }, [initialMask, maskLen])

  const initialBlobFlags = useMemo(() => validBlobs.map((b) => Boolean(b.selected)), [validBlobs])

  // ---------- UI 状态 ----------
  const [tool, setTool] = useState<PrimaryTool>('erase')
  const [brushStyle, setBrushStyle] = useState<BrushStyle>('smart')
  const [viewMode, setViewMode] = useState<ViewMode>('compare')
  const [smartBrushPx, setSmartBrushPx] = useState<number>(28)
  const [fineBrushPx, setFineBrushPx] = useState<number>(20)
  const [refineBrushPx, setRefineBrushPx] = useState<number>(30)
  const [peeking, setPeeking] = useState(false)
  const [spacePanning, setSpacePanning] = useState(false)
  const [isDraggingPan, setIsDraggingPan] = useState(false)
  const [blobFlags, setBlobFlags] = useState<boolean[]>(() => [...initialBlobFlags])
  const [undoCount, setUndoCount] = useState(0)
  const [redoCount, setRedoCount] = useState(0)
  const [hasForeground, setHasForeground] = useState(() => {
    for (let i = 0; i < initialMaskCopy.length; i++) if (initialMaskCopy[i] > 0.05) return true
    return false
  })
  const [zoomPct, setZoomPct] = useState(100)
  const [bannerTip, setBannerTip] = useState<string | null>('直接粗涂要去掉的背景，松手自动贴合真实边缘')
  const [solvingLabel, setSolvingLabel] = useState<string | null>(null)
  const [pendingSolves, setPendingSolves] = useState(0)
  const [activeLasso, setActiveLasso] = useState<ActiveLasso | null>(null)

  const isFineMode = (tool === 'erase' || tool === 'restore') && brushStyle === 'fine'
  const activeBrushPx =
    tool === 'edge-refine' ? refineBrushPx : isFineMode ? fineBrushPx : smartBrushPx

  // ---------- 核心可变引用（60fps 交互零 React 重渲染） ----------
  const workingMaskRef = useRef<Float32Array>(new Float32Array(initialMaskCopy))
  const blobFlagsRef = useRef<boolean[]>([...initialBlobFlags])
  const undoStackRef = useRef<HistoryPatch[]>([])
  const redoStackRef = useRef<HistoryPatch[]>([])

  // Worker 会话 & 原始像素缓存（工作分辨率 safeW x safeH）
  const sessionRef = useRef<MaskSession | null>(null)
  const sessionReadyRef = useRef<Promise<void> | null>(null)
  const photoRgbaRef = useRef<Uint8ClampedArray | null>(null)
  const cancelEpochRef = useRef(0)
  const solveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const pendingSolvesRef = useRef(0)
  const lassoTagSeqRef = useRef(0)
  const rimReqSeqRef = useRef(0)
  const rimThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const solvingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)

  // 舞台画布、离屏图层 & 相机变换
  const stageWrapRef = useRef<HTMLDivElement>(null)
  const stageCanvasRef = useRef<HTMLCanvasElement>(null)
  const loupeWrapRef = useRef<HTMLDivElement>(null)
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null)
  const stageSizeRef = useRef<{ w: number; h: number }>({ w: 340, h: 420 })
  const camRef = useRef<{ zoom: number; panX: number; panY: number }>({ zoom: 1, panX: 0, panY: 0 })

  const dimPhotoCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const fgCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const fgImgDataRef = useRef<ImageData | null>(null)
  const rimCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const rimMetaRef = useRef<{ padX: number; padY: number; innerW: number; innerH: number }>({
    padX: 0,
    padY: 0,
    innerW: safeW,
    innerH: safeH,
  })
  const gridPatternCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const darkCheckCanvasRef = useRef<HTMLCanvasElement | null>(null)

  // 脏矩形聚合（rAF 批量 putImageData，杜绝 pointermove 同步全图重绘）
  const pendingFineDirtyRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null)

  // 精修画笔单笔累积权重缓存
  const strokeBaseU8Ref = useRef<Uint8Array | null>(null)
  const strokeBaseBlobsRef = useRef<boolean[] | null>(null)
  const strokeWeightRef = useRef<Uint8Array>(new Uint8Array(maskLen))

  // 智能涂抹/圈选的实时叠加与贴边微光反馈
  const liveStrokeRef = useRef<{
    ptsMask: Pt[]
    brushRMask: number
    isLasso: boolean
    strokeColor: string
    fillColor: string
  } | null>(null)
  const solvingOverlayRef = useRef<SolvingStrokeOverlay | null>(null)
  const snapPulseRef = useRef<SnapPulseOverlay | null>(null)

  // 指针与多指手势状态机
  const ptrsRef = useRef<Map<number, Pt>>(new Map())
  const activeCursorRef = useRef<{ sx: number; sy: number; visible: boolean }>({ sx: 0, sy: 0, visible: false })
  const blobBadgeRectsRef = useRef<{ idx: number; x: number; y: number; w: number; h: number }[]>([])
  const lastTapRef = useRef<{ x: number; y: number; t: number }>({ x: 0, y: 0, t: 0 })
  const spaceHeldRef = useRef(false)

  const gestureRef = useRef<
    | null
    | {
        kind: 'fine-brush'
        pointerId: number
        startedAt: number
        startScreen: Pt
        pathScreenLen: number
        committedInk: boolean
        mutated: boolean
        ptsMask: Pt[]
        drawnSegs: number
        dirtyBox: { x0: number; y0: number; x1: number; y1: number }
      }
    | {
        kind: 'smart-stroke'
        pointerId: number
        startedAt: number
        startScreen: Pt
        pathScreenLen: number
        ptsMask: Pt[]
        brushRMask: number
        mode: LocalRefineMode
        strokeColor: string
        fillColor: string
        pulseColor: string
      }
    | {
        kind: 'lasso-or-blob'
        pointerId: number
        startedAt: number
        startScreen: Pt
        pathScreenLen: number
        isDraggingLasso: boolean
        ptsMask: Pt[]
      }
    | {
        kind: 'pan'
        pointerId: number
        startScreen: Pt
        startPanX: number
        startPanY: number
      }
    | {
        kind: 'pinch'
        mid0: Pt
        dist0: number
        startZoom: number
        startPanX: number
        startPanY: number
      }
  >(null)

  const rafRef = useRef<number>(0)
  const tipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stateSnapRef = useRef({
    tool,
    brushStyle,
    isFineMode,
    viewMode,
    activeBrushPx,
    peeking,
    activeLasso,
  })
  stateSnapRef.current = {
    tool,
    brushStyle,
    isFineMode,
    viewMode,
    activeBrushPx,
    peeking,
    activeLasso,
  }

  const showTempTip = useCallback((msg: string, ms = 1900) => {
    setBannerTip(msg)
    if (tipTimerRef.current) clearTimeout(tipTimerRef.current)
    tipTimerRef.current = setTimeout(() => {
      setBannerTip(null)
      tipTimerRef.current = null
    }, ms)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    const t = setTimeout(() => setBannerTip(null), 3200)
    return () => {
      mountedRef.current = false
      clearTimeout(t)
      if (tipTimerRef.current) clearTimeout(tipTimerRef.current)
      if (solvingTimerRef.current) clearTimeout(solvingTimerRef.current)
      if (rimThrottleTimerRef.current) clearTimeout(rimThrottleTimerRef.current)
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  // ---------- 布局与相机 ----------
  const getLayout = useCallback(() => {
    const { w: sw, h: sh } = stageSizeRef.current
    const pw = Math.max(1, photo.width)
    const ph = Math.max(1, photo.height)
    const availW = Math.max(80, sw - 28)
    const availH = Math.max(80, sh - 66)
    const fitScale = Math.min(availW / pw, availH / ph)
    const { zoom, panX, panY } = camRef.current
    const dispW = pw * fitScale * zoom
    const dispH = ph * fitScale * zoom
    const ox = sw * 0.5 - dispW * 0.5 + panX
    const oy = sh * 0.5 + 8 - dispH * 0.5 + panY
    return { sw, sh, pw, ph, fitScale, zoom, dispW, dispH, ox, oy }
  }, [photo])

  const clampPan = useCallback(
    (panX: number, panY: number, zoom: number) => {
      if (zoom <= 1.001) return { panX: 0, panY: 0 }
      const { w: sw, h: sh } = stageSizeRef.current
      const pw = Math.max(1, photo.width)
      const ph = Math.max(1, photo.height)
      const fitScale = Math.min(Math.max(80, sw - 28) / pw, Math.max(80, sh - 66) / ph)
      const dispW = pw * fitScale * zoom
      const dispH = ph * fitScale * zoom
      const maxX = Math.max(36, dispW * 0.5 + sw * 0.12)
      const maxY = Math.max(36, dispH * 0.5 + sh * 0.12)
      return {
        panX: clamp(panX, -maxX, maxX),
        panY: clamp(panY, -maxY, maxY),
      }
    },
    [photo],
  )

  const getBrushRadii = useCallback(
    (dispW: number, dispH: number, zoom: number, curBrushPx: number) => {
      const screenRadius = curBrushPx * Math.pow(zoom, 0.14)
      const rx = Math.max(1.0, screenRadius / (dispW / safeW))
      const ry = Math.max(1.0, screenRadius / (dispH / safeH))
      const actualScreenR = rx * (dispW / safeW)
      return { rx, ry, actualScreenR }
    },
    [safeW, safeH],
  )

  // ---------- 局部脏矩形写入 fgCanvas（零全图重绘） ----------
  const syncFgDirtyRect = useCallback(
    (box: MaskBox, decontaminatedRoiRgba?: Uint8ClampedArray) => {
      const fgCanvas = fgCanvasRef.current
      const fgImgData = fgImgDataRef.current
      const photoRgba = photoRgbaRef.current
      if (!fgCanvas || !fgImgData || !photoRgba) return

      const x0 = clamp(Math.floor(box.x), 0, safeW - 1)
      const y0 = clamp(Math.floor(box.y), 0, safeH - 1)
      const x1 = clamp(Math.ceil(box.x + box.w) - 1, x0, safeW - 1)
      const y1 = clamp(Math.ceil(box.y + box.h) - 1, y0, safeH - 1)
      const rw = x1 - x0 + 1
      const rh = y1 - y0 + 1
      if (rw <= 0 || rh <= 0) return

      const dst = fgImgData.data
      const mask = workingMaskRef.current
      const useDecontam =
        decontaminatedRoiRgba &&
        decontaminatedRoiRgba.length === box.w * box.h * 4 &&
        x0 === box.x &&
        y0 === box.y &&
        rw === box.w &&
        rh === box.h

      if (useDecontam && decontaminatedRoiRgba) {
        for (let y = 0; y < rh; y++) {
          const dstRow = ((y0 + y) * safeW + x0) * 4
          const srcRow = y * rw * 4
          dst.set(decontaminatedRoiRgba.subarray(srcRow, srcRow + rw * 4), dstRow)
        }
      } else {
        for (let y = y0; y <= y1; y++) {
          let idx = y * safeW + x0
          for (let x = x0; x <= x1; x++, idx++) {
            const p = idx * 4
            dst[p] = photoRgba[p]
            dst[p + 1] = photoRgba[p + 1]
            dst[p + 2] = photoRgba[p + 2]
            dst[p + 3] = quantizeAlpha(mask[idx])
          }
        }
      }

      const fctx = fgCanvas.getContext('2d')!
      fctx.putImageData(fgImgData, 0, 0, x0, y0, rw, rh)
    },
    [safeH, safeW],
  )

  const refreshForegroundStatus = useCallback(() => {
    const m = workingMaskRef.current
    let found = false
    for (let i = 0; i < m.length; i += 2) {
      if (m[i] > 0.05) {
        found = true
        break
      }
    }
    if (!found) {
      for (let i = 1; i < m.length; i += 2) {
        if (m[i] > 0.05) {
          found = true
          break
        }
      }
    }
    setHasForeground(found)
  }, [])

  // ---------- 异步 EDT 白边贴纸轮廓（通过 MaskSession Worker 计算，不阻塞主线程） ----------
  const scheduleRenderRef = useRef<() => void>(() => undefined)

  const requestStickerRimUpdate = useCallback(() => {
    if (stateSnapRef.current.viewMode !== 'outline') return
    const session = sessionRef.current
    if (!session) return

    const reqId = ++rimReqSeqRef.current
    const rimMax = 512
    const scale = Math.min(1, rimMax / Math.max(safeW, safeH))
    const innerW = Math.max(1, Math.round(safeW * scale))
    const innerH = Math.max(1, Math.round(safeH * scale))
    const rimRadius = Math.max(4, Math.round(Math.max(innerW, innerH) * 0.024))
    const pad = Math.ceil(rimRadius) + 4
    const rimW = innerW + pad * 2
    const rimH = innerH + pad * 2

    const mask = workingMaskRef.current
    const paddedAlpha = new Uint8Array(rimW * rimH)
    for (let y = 0; y < innerH; y++) {
      const sy = Math.min(safeH - 1, Math.floor(((y + 0.5) * safeH) / innerH))
      const srcRow = sy * safeW
      const dstRow = (y + pad) * rimW + pad
      for (let x = 0; x < innerW; x++) {
        const sx = Math.min(safeW - 1, Math.floor(((x + 0.5) * safeW) / innerW))
        paddedAlpha[dstRow + x] = quantizeAlpha(mask[srcRow + sx])
      }
    }

    ;(async () => {
      try {
        if (sessionReadyRef.current) await sessionReadyRef.current
        if (!mountedRef.current || reqId !== rimReqSeqRef.current) return
        const rgba = await session.renderStickerRim(paddedAlpha, rimW, rimH, rimRadius)
        if (!mountedRef.current || reqId !== rimReqSeqRef.current) return
        if (rgba.length !== rimW * rimH * 4) return

        let rc = rimCanvasRef.current
        if (!rc || rc.width !== rimW || rc.height !== rimH) {
          rc = makeOffscreen(rimW, rimH)
          rimCanvasRef.current = rc
        }
        const rctx = rc.getContext('2d')!
        const imgData = rctx.createImageData(rimW, rimH)
        imgData.data.set(rgba)
        rctx.putImageData(imgData, 0, 0)
        rimMetaRef.current = { padX: pad, padY: pad, innerW, innerH }
        scheduleRenderRef.current()
      } catch {
        // 静默忽略旧请求或销毁时的 Worker 报错
      }
    })()
  }, [safeH, safeW])

  const requestStickerRimThrottled = useCallback(() => {
    if (stateSnapRef.current.viewMode !== 'outline') return
    if (rimThrottleTimerRef.current) return
    rimThrottleTimerRef.current = setTimeout(() => {
      rimThrottleTimerRef.current = null
      requestStickerRimUpdate()
    }, 120)
  }, [requestStickerRimUpdate])

  const runDecontaminateRoi = useCallback(
    async (box: MaskBox, expectedEpoch?: number) => {
      const session = sessionRef.current
      if (!session) return
      const padded = padBox(box, 12, safeW, safeH)
      const roiAlpha = extractRoiAlphaF32(workingMaskRef.current, safeW, padded)
      try {
        if (sessionReadyRef.current) await sessionReadyRef.current
        if (!mountedRef.current) return
        if (expectedEpoch !== undefined && expectedEpoch !== cancelEpochRef.current) return
        const { roiRgba } = await session.decontaminateRoi({ box: padded, roiAlpha })
        if (!mountedRef.current) return
        if (expectedEpoch !== undefined && expectedEpoch !== cancelEpochRef.current) return
        syncFgDirtyRect(padded, roiRgba)
        scheduleRenderRef.current()
      } catch {
        // 降级保留原始 RGB + alpha 显示
      }
    },
    [safeH, safeW, syncFgDirtyRect],
  )

  // ---------- 主画布 + 放大镜渲染（严格在 rAF 内执行） ----------
  const renderNow = useCallback(() => {
    rafRef.current = 0

    // 先批量把精修画笔在本帧累积的脏矩形刷到 fgCanvas（每帧最多一次 putImageData）
    const pendingDirty = pendingFineDirtyRef.current
    if (pendingDirty && pendingDirty.x1 >= pendingDirty.x0 && pendingDirty.y1 >= pendingDirty.y0) {
      syncFgDirtyRect({
        x: pendingDirty.x0,
        y: pendingDirty.y0,
        w: pendingDirty.x1 - pendingDirty.x0 + 1,
        h: pendingDirty.y1 - pendingDirty.y0 + 1,
      })
      pendingFineDirtyRef.current = null
    }

    const canvas = stageCanvasRef.current
    const dimCanvas = dimPhotoCanvasRef.current
    const fgCanvas = fgCanvasRef.current
    const rimCanvas = rimCanvasRef.current
    if (!canvas || !dimCanvas || !fgCanvas) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    const { sw, sh, dispW, dispH, ox, oy, zoom } = getLayout()
    const targetW = Math.max(1, Math.round(sw * dpr))
    const targetH = Math.max(1, Math.round(sh * dpr))
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }

    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, sw, sh)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    const {
      tool: curTool,
      isFineMode: curFine,
      viewMode: curView,
      activeBrushPx: curBrushPx,
      peeking: isPeeking,
      activeLasso: curLasso,
    } = stateSnapRef.current

    const drawScene = (
      g: CanvasRenderingContext2D,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
      inLoupe: boolean,
    ) => {
      if (isPeeking) {
        g.drawImage(photo, dx, dy, dw, dh)
        return
      }

      if (curView === 'compare') {
        if (!inLoupe) {
          g.save()
          g.shadowColor = 'rgba(40, 26, 18, 0.22)'
          g.shadowBlur = 18
          g.shadowOffsetY = 4
          g.fillStyle = '#20242e'
          g.fillRect(dx, dy, dw, dh)
          g.restore()
        }
        // 高对比度暗冷红底图 + 去杂色前景，无论暖色物体还是白物体边界都一清二楚
        g.drawImage(dimCanvas, dx, dy, dw, dh)
        g.drawImage(fgCanvas, dx, dy, dw, dh)
      } else if (curView === 'inspect') {
        // 暗色棋盘查边模式：直接裸显去杂色后的前景，任何白边/灰雾/残点立现
        if (inLoupe && darkCheckCanvasRef.current) {
          const pat = g.createPattern(darkCheckCanvasRef.current, 'repeat')
          if (pat) {
            g.fillStyle = pat
            g.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)
          }
        }
        g.drawImage(fgCanvas, dx, dy, dw, dh)
      } else {
        // 白边贴纸 WYSIWYG 预览模式（EDT 真实光滑白边）
        if (inLoupe && gridPatternCanvasRef.current) {
          const pat = g.createPattern(gridPatternCanvasRef.current, 'repeat')
          if (pat) {
            g.fillStyle = pat
            g.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)
          }
        }
        g.save()
        g.globalAlpha = inLoupe ? 0.14 : 0.07
        g.drawImage(photo, dx, dy, dw, dh)
        g.restore()

        if (rimCanvas) {
          const { padX, padY, innerW, innerH } = rimMetaRef.current
          const kx = dw / Math.max(1, innerW)
          const ky = dh / Math.max(1, innerH)
          g.save()
          g.shadowColor = 'rgba(72, 46, 22, 0.25)'
          g.shadowBlur = inLoupe ? 6 : 12
          g.shadowOffsetY = inLoupe ? 2 : 4
          g.drawImage(
            rimCanvas,
            dx - padX * kx,
            dy - padY * ky,
            rimCanvas.width * kx,
            rimCanvas.height * ky,
          )
          g.restore()
        }
        g.drawImage(fgCanvas, dx, dy, dw, dh)
      }
    }

    drawScene(ctx, ox, oy, dispW, dispH, false)

    // 圈选/区块模式：绘制多连通块虚线框与点选徽章
    blobBadgeRectsRef.current = []
    if (curTool === 'region' && hasMultiBlobs && !isPeeking) {
      const flags = blobFlagsRef.current
      const placedCenters: Pt[] = []
      validBlobs.forEach((b, idx) => {
        const sel = flags[idx]
        const bx = ox + (b.box.x / safeW) * dispW
        const by = oy + (b.box.y / safeH) * dispH
        const bw = Math.max(14, (b.box.w / safeW) * dispW)
        const bh = Math.max(14, (b.box.h / safeH) * dispH)

        ctx.save()
        ctx.strokeStyle = sel ? 'rgba(229, 143, 107, 0.92)' : 'rgba(255, 250, 242, 0.85)'
        ctx.lineWidth = sel ? 2 : 1.5
        ctx.setLineDash(sel ? [6, 4] : [4, 4])
        traceRoundRect(ctx, bx, by, bw, bh, 8)
        ctx.stroke()
        ctx.restore()

        const c = blobCentroids[idx]
        let cx = ox + (c.cx / safeW) * dispW
        let cy = oy + (c.cy / safeH) * dispH
        for (const prev of placedCenters) {
          if (Math.hypot(cx - prev.x, cy - prev.y) < 34) cy += 28
        }
        cx = clamp(cx, 36, sw - 36)
        cy = clamp(cy, 52, sh - 54)
        placedCenters.push({ x: cx, y: cy })

        const label = sel ? `✓ #${idx + 1}` : `+ #${idx + 1}`
        ctx.save()
        ctx.font = '700 11.5px system-ui, -apple-system, sans-serif'
        const tw = ctx.measureText(label).width
        const pwPill = tw + 14
        const phPill = 22
        const px = cx - pwPill * 0.5
        const py = cy - phPill * 0.5

        ctx.shadowColor = 'rgba(40, 24, 14, 0.28)'
        ctx.shadowBlur = 6
        ctx.shadowOffsetY = 2
        ctx.fillStyle = sel ? '#e58f6b' : 'rgba(255, 250, 242, 0.95)'
        traceRoundRect(ctx, px, py, pwPill, phPill, 11)
        ctx.fill()

        ctx.shadowColor = 'transparent'
        ctx.strokeStyle = sel ? '#ffffff' : '#d5c3ad'
        ctx.lineWidth = 1.2
        ctx.stroke()

        ctx.fillStyle = sel ? '#ffffff' : '#6f5a49'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(label, cx, cy + 0.5)
        ctx.restore()

        blobBadgeRectsRef.current.push({ idx, x: px - 4, y: py - 4, w: pwPill + 8, h: phPill + 8 })
      })
    }

    // 绘制活跃套索的轻轮廓提示（在切换 4 胶囊模式时方便看清圈选范围）
    if (curLasso && !liveStrokeRef.current && !isPeeking && curLasso.pts.length >= 2) {
      ctx.save()
      ctx.beginPath()
      for (let i = 0; i < curLasso.pts.length; i++) {
        const sx = ox + (curLasso.pts[i].x / safeW) * dispW
        const sy = oy + (curLasso.pts[i].y / safeH) * dispH
        if (i === 0) ctx.moveTo(sx, sy)
        else ctx.lineTo(sx, sy)
      }
      ctx.closePath()
      ctx.strokeStyle = 'rgba(255, 250, 242, 0.85)'
      ctx.lineWidth = 2.4
      ctx.setLineDash([6, 4])
      ctx.stroke()
      ctx.strokeStyle = 'rgba(229, 143, 107, 0.95)'
      ctx.lineWidth = 1.4
      ctx.lineDashOffset = 5
      ctx.stroke()
      ctx.restore()
    }

    // 60fps 轻量化荧光笔 / 套索实时轨迹层（拖拽期零重算）
    const overlay = liveStrokeRef.current ?? solvingOverlayRef.current
    let needsNextFrame = false
    if (overlay && overlay.ptsMask.length > 0 && !isPeeking) {
      const isSolving = overlay === solvingOverlayRef.current
      let alphaMul = 1
      if (isSolving) {
        const elapsed = performance.now() - (overlay as SolvingStrokeOverlay).startedAt
        if (elapsed > 40) {
          alphaMul = 0.55 + 0.35 * Math.sin(elapsed * 0.015)
        }
        needsNextFrame = true
      }

      ctx.save()
      ctx.globalAlpha = alphaMul
      ctx.beginPath()
      for (let i = 0; i < overlay.ptsMask.length; i++) {
        const sx = ox + (overlay.ptsMask[i].x / safeW) * dispW
        const sy = oy + (overlay.ptsMask[i].y / safeH) * dispH
        if (i === 0) ctx.moveTo(sx, sy)
        else ctx.lineTo(sx, sy)
      }
      if (overlay.isLasso) {
        if (overlay.ptsMask.length >= 3) {
          ctx.closePath()
          ctx.fillStyle = overlay.fillColor
          ctx.fill()
        }
        ctx.strokeStyle = 'rgba(255, 250, 242, 0.92)'
        ctx.lineWidth = 3
        ctx.setLineDash([6, 4])
        ctx.stroke()
        ctx.strokeStyle = overlay.strokeColor
        ctx.lineWidth = 1.8
        ctx.lineDashOffset = 4
        ctx.stroke()
      } else {
        const strokeScreenDia = Math.max(6, overlay.brushRMask * 2 * (dispW / safeW))
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.lineWidth = strokeScreenDia
        ctx.strokeStyle = overlay.fillColor
        if (overlay.ptsMask.length === 1) {
          const sx = ox + (overlay.ptsMask[0].x / safeW) * dispW
          const sy = oy + (overlay.ptsMask[0].y / safeH) * dispH
          ctx.beginPath()
          ctx.arc(sx, sy, strokeScreenDia * 0.5, 0, Math.PI * 2)
          ctx.fillStyle = overlay.fillColor
          ctx.fill()
        } else {
          ctx.stroke()
          // 中心细导引线让涂抹路径更直观
          ctx.lineWidth = 2
          ctx.strokeStyle = overlay.strokeColor
          ctx.stroke()
        }
      }
      ctx.restore()
    }

    // 250ms 贴边完成微光脉冲
    const pulse = snapPulseRef.current
    if (pulse && !isPeeking) {
      const elapsed = performance.now() - pulse.startedAt
      if (elapsed >= pulse.duration) {
        snapPulseRef.current = null
      } else {
        const t = elapsed / pulse.duration
        const fade = (1 - t) * (1 - t)
        const pts = pulse.points
        ctx.save()
        ctx.globalAlpha = fade * 0.92
        ctx.fillStyle = pulse.color
        ctx.shadowColor = '#ffffff'
        ctx.shadowBlur = 5
        const dotR = Math.max(1.2, Math.min(2.6, (dispW / safeW) * 1.15))
        for (let i = 0; i < pts.length; i += 2) {
          const sx = ox + (pts[i] / safeW) * dispW
          const sy = oy + (pts[i + 1] / safeH) * dispH
          ctx.fillRect(sx - dotR * 0.5, sy - dotR * 0.5, dotR, dotR)
        }
        ctx.restore()
        needsNextFrame = true
      }
    }

    // 光标圆环（精修模式同时驱动悬浮放大镜；智能/修边模式仅画轻圆环、关闭放大镜）
    const cur = activeCursorRef.current
    if (cur.visible && curTool !== 'region' && !isPeeking) {
      const { actualScreenR } = getBrushRadii(dispW, dispH, zoom, curBrushPx)
      const ringColor =
        curTool === 'erase' ? '#e0644c' : curTool === 'restore' ? '#3f9c88' : '#e59d2c'

      ctx.save()
      ctx.beginPath()
      ctx.arc(cur.sx, cur.sy, actualScreenR, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(255, 250, 242, 0.95)'
      ctx.lineWidth = 2.4
      ctx.stroke()
      ctx.strokeStyle = ringColor
      ctx.lineWidth = 1.5
      ctx.setLineDash([4, 3])
      ctx.stroke()
      ctx.restore()

      // 悬浮放大镜：严格仅在精修（fallback fine）模式下渲染
      if (curFine) {
        const lCanvas = loupeCanvasRef.current
        if (lCanvas) {
          const lw = Math.round(LOUPE_SIZE * dpr)
          if (lCanvas.width !== lw || lCanvas.height !== lw) {
            lCanvas.width = lw
            lCanvas.height = lw
          }
          const lctx = lCanvas.getContext('2d')!
          lctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          lctx.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)
          lctx.fillStyle =
            curView === 'inspect' ? '#1f2126' : curView === 'outline' ? '#fffaf2' : '#20242e'
          lctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)
          lctx.imageSmoothingEnabled = true
          lctx.imageSmoothingQuality = 'high'

          const lDispW = dispW * LOUPE_MAG
          const lDispH = dispH * LOUPE_MAG
          const lox = LOUPE_SIZE * 0.5 - (cur.sx - ox) * LOUPE_MAG
          const loy = LOUPE_SIZE * 0.5 - (cur.sy - oy) * LOUPE_MAG
          drawScene(lctx, lox, loy, lDispW, lDispH, true)

          const loupeBrushR = actualScreenR * LOUPE_MAG
          lctx.save()
          lctx.beginPath()
          lctx.arc(LOUPE_SIZE * 0.5, LOUPE_SIZE * 0.5, loupeBrushR, 0, Math.PI * 2)
          lctx.strokeStyle = 'rgba(255, 255, 255, 0.95)'
          lctx.lineWidth = 2.2
          lctx.stroke()
          lctx.strokeStyle = ringColor
          lctx.lineWidth = 1.4
          lctx.setLineDash([4, 3])
          lctx.stroke()

          lctx.setLineDash([])
          lctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
          lctx.lineWidth = 1.2
          lctx.beginPath()
          lctx.moveTo(LOUPE_SIZE * 0.5 - 4, LOUPE_SIZE * 0.5)
          lctx.lineTo(LOUPE_SIZE * 0.5 + 4, LOUPE_SIZE * 0.5)
          lctx.moveTo(LOUPE_SIZE * 0.5, LOUPE_SIZE * 0.5 - 4)
          lctx.lineTo(LOUPE_SIZE * 0.5, LOUPE_SIZE * 0.5 + 4)
          lctx.stroke()
          lctx.restore()
        }
      }
    }

    if (needsNextFrame) {
      rafRef.current = requestAnimationFrame(renderNow)
    }
  }, [blobCentroids, getBrushRadii, getLayout, hasMultiBlobs, photo, safeH, safeW, syncFgDirtyRect, validBlobs])

  const scheduleRender = useCallback(() => {
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(renderNow)
    }
  }, [renderNow])
  scheduleRenderRef.current = scheduleRender

  // ---------- 初始化离屏层与 Worker MaskSession ----------
  useEffect(() => {
    workingMaskRef.current = new Float32Array(initialMaskCopy)
    if (strokeWeightRef.current.length !== maskLen) {
      strokeWeightRef.current = new Uint8Array(maskLen)
    }
    blobFlagsRef.current = [...initialBlobFlags]
    setBlobFlags([...initialBlobFlags])
    undoStackRef.current = []
    redoStackRef.current = []
    setUndoCount(0)
    setRedoCount(0)
    setActiveLasso(null)
    camRef.current = { zoom: 1, panX: 0, panY: 0 }
    setZoomPct(100)
    pendingFineDirtyRef.current = null
    liveStrokeRef.current = null
    solvingOverlayRef.current = null
    snapPulseRef.current = null

    // 1. 一次性提取工作分辨率 (safeW x safeH) 的干净原图 RGBA
    const srcC = makeOffscreen(safeW, safeH)
    const sctx = srcC.getContext('2d', { willReadFrequently: true })!
    sctx.imageSmoothingEnabled = true
    sctx.imageSmoothingQuality = 'high'
    sctx.drawImage(photo, 0, 0, safeW, safeH)
    const photoImg = sctx.getImageData(0, 0, safeW, safeH)
    const photoRgba = new Uint8ClampedArray(photoImg.data)
    photoRgbaRef.current = photoRgba

    // 2. 启动轻量化 MaskSession Worker（一次传输原图，后续每次涂抹只传十几 KB ROI）
    const session = createMaskSession()
    sessionRef.current = session
    const initPromise = session.init(photoRgba.slice(), safeW, safeH).catch(() => undefined)
    sessionReadyRef.current = initPromise

    // 3. 高对比度暗冷红底图（解决暖色调/咖啡/木桌对比不足）
    const dimC = makeOffscreen(safeW, safeH)
    const dctx = dimC.getContext('2d')!
    dctx.drawImage(srcC, 0, 0, safeW, safeH)
    dctx.fillStyle = 'rgba(18, 22, 32, 0.56)'
    dctx.fillRect(0, 0, safeW, safeH)
    dctx.fillStyle = 'rgba(214, 52, 78, 0.24)'
    dctx.fillRect(0, 0, safeW, safeH)
    const stripePat = createHighContrastStripePattern(dctx)
    if (stripePat) {
      dctx.fillStyle = stripePat
      dctx.fillRect(0, 0, safeW, safeH)
    }
    dimPhotoCanvasRef.current = dimC

    // 4. 放大镜背景纹样（白边网格 + 暗色查边棋盘）
    const gridTile = makeOffscreen(20, 20)
    const gctx = gridTile.getContext('2d')!
    gctx.fillStyle = '#fffaf2'
    gctx.fillRect(0, 0, 20, 20)
    gctx.fillStyle = '#efe3d2'
    gctx.fillRect(0, 0, 20, 1)
    gctx.fillRect(0, 0, 1, 20)
    gridPatternCanvasRef.current = gridTile

    const darkTile = makeOffscreen(20, 20)
    const dkctx = darkTile.getContext('2d')!
    dkctx.fillStyle = '#1f2126'
    dkctx.fillRect(0, 0, 20, 20)
    dkctx.fillStyle = '#2c2f36'
    dkctx.fillRect(0, 0, 10, 10)
    dkctx.fillRect(10, 10, 10, 10)
    darkCheckCanvasRef.current = darkTile

    // 5. 前景合成画布（与 maskW x maskH 等大，所有修补均走脏矩形 putImageData）
    const fgC = makeOffscreen(safeW, safeH)
    const fctx = fgC.getContext('2d')!
    fgCanvasRef.current = fgC
    fgImgDataRef.current = fctx.createImageData(safeW, safeH)
    rimCanvasRef.current = null

    const fullBox: MaskBox = { x: 0, y: 0, w: safeW, h: safeH }
    syncFgDirtyRect(fullBox)
    refreshForegroundStatus()
    scheduleRender()

    // 初始开屏执行一次异步局部去杂色，确保与 CaptureSheet 预览 100% WYSIWYG
    const initEpoch = ++cancelEpochRef.current
    pendingSolvesRef.current = 0
    setPendingSolves(0)
    solveQueueRef.current = Promise.resolve()
    void initPromise.then(() => {
      if (!mountedRef.current || initEpoch !== cancelEpochRef.current) return
      let x0 = safeW
      let y0 = safeH
      let x1 = -1
      let y1 = -1
      const m = workingMaskRef.current
      for (let y = 0; y < safeH; y++) {
        const row = y * safeW
        for (let x = 0; x < safeW; x++) {
          if (m[row + x] > 0.04) {
            if (x < x0) x0 = x
            if (x > x1) x1 = x
            if (y < y0) y0 = y
            if (y > y1) y1 = y
          }
        }
      }
      if (x1 >= x0 && y1 >= y0) {
        void runDecontaminateRoi({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, initEpoch)
      }
    })

    return () => {
      session.dispose()
      if (sessionRef.current === session) {
        sessionRef.current = null
        sessionReadyRef.current = null
      }
    }
  }, [
    initialBlobFlags,
    initialMaskCopy,
    maskLen,
    photo,
    refreshForegroundStatus,
    runDecontaminateRoi,
    safeH,
    safeW,
    scheduleRender,
    syncFgDirtyRect,
  ])

  useEffect(() => {
    if (viewMode === 'outline') {
      requestStickerRimUpdate()
    }
    scheduleRender()
  }, [viewMode, requestStickerRimUpdate, scheduleRender])

  useEffect(() => {
    scheduleRender()
  }, [tool, brushStyle, peeking, activeLasso, scheduleRender])

  // 舞台尺寸监听
  useLayoutEffect(() => {
    const el = stageWrapRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        stageSizeRef.current = { w: r.width, h: r.height }
        scheduleRender()
      }
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [scheduleRender])

  // ---------- 紧凑 ROI 补丁历史栈 (MAX_HISTORY = 30) ----------
  const pushPatchUndo = useCallback((patch: HistoryPatch) => {
    const stack = undoStackRef.current
    stack.push(patch)
    if (stack.length > MAX_HISTORY) stack.shift()
    redoStackRef.current = []
    setUndoCount(stack.length)
    setRedoCount(0)
  }, [])

  const invalidateInFlightSolves = useCallback(() => {
    cancelEpochRef.current++
    if (solvingTimerRef.current) {
      clearTimeout(solvingTimerRef.current)
      solvingTimerRef.current = null
    }
    solvingOverlayRef.current = null
    setSolvingLabel(null)
  }, [])

  const handleUndo = useCallback(() => {
    const stack = undoStackRef.current
    const entry = stack.pop()
    if (!entry) return
    invalidateInFlightSolves()
    setActiveLasso(null)

    redoStackRef.current.push(entry)
    applyRoiMaskU8(workingMaskRef.current, safeW, entry.box, entry.before)
    blobFlagsRef.current = [...entry.blobBefore]
    setBlobFlags([...entry.blobBefore])
    setUndoCount(stack.length)
    setRedoCount(redoStackRef.current.length)

    syncFgDirtyRect(entry.box)
    void runDecontaminateRoi(entry.box, cancelEpochRef.current)
    refreshForegroundStatus()
    requestStickerRimUpdate()
    scheduleRender()
  }, [
    invalidateInFlightSolves,
    refreshForegroundStatus,
    requestStickerRimUpdate,
    runDecontaminateRoi,
    safeW,
    scheduleRender,
    syncFgDirtyRect,
  ])

  const handleRedo = useCallback(() => {
    const rstack = redoStackRef.current
    const entry = rstack.pop()
    if (!entry) return
    invalidateInFlightSolves()
    setActiveLasso(null)

    undoStackRef.current.push(entry)
    applyRoiMaskU8(workingMaskRef.current, safeW, entry.box, entry.after)
    blobFlagsRef.current = [...entry.blobAfter]
    setBlobFlags([...entry.blobAfter])
    setUndoCount(undoStackRef.current.length)
    setRedoCount(rstack.length)

    syncFgDirtyRect(entry.box)
    void runDecontaminateRoi(entry.box, cancelEpochRef.current)
    refreshForegroundStatus()
    requestStickerRimUpdate()
    scheduleRender()
  }, [
    invalidateInFlightSolves,
    refreshForegroundStatus,
    requestStickerRimUpdate,
    runDecontaminateRoi,
    safeW,
    scheduleRender,
    syncFgDirtyRect,
  ])

  const handleReset = useCallback(() => {
    invalidateInFlightSolves()
    setActiveLasso(null)
    const fullBox: MaskBox = { x: 0, y: 0, w: safeW, h: safeH }
    const before = extractRoiMaskU8(workingMaskRef.current, safeW, fullBox)
    const blobBefore = [...blobFlagsRef.current]
    workingMaskRef.current.set(initialMaskCopy)
    const after = extractRoiMaskU8(workingMaskRef.current, safeW, fullBox)
    blobFlagsRef.current = [...initialBlobFlags]
    setBlobFlags([...initialBlobFlags])
    pushPatchUndo({ box: fullBox, before, after, blobBefore, blobAfter: [...initialBlobFlags] })

    syncFgDirtyRect(fullBox)
    void runDecontaminateRoi(fullBox, cancelEpochRef.current)
    refreshForegroundStatus()
    requestStickerRimUpdate()
    scheduleRender()
    showTempTip('已恢复初始抠图结果')
  }, [
    initialBlobFlags,
    initialMaskCopy,
    invalidateInFlightSolves,
    pushPatchUndo,
    refreshForegroundStatus,
    requestStickerRimUpdate,
    runDecontaminateRoi,
    safeH,
    safeW,
    scheduleRender,
    showTempTip,
    syncFgDirtyRect,
  ])

  const handleClearAll = useCallback(() => {
    invalidateInFlightSolves()
    setActiveLasso(null)
    const fullBox: MaskBox = { x: 0, y: 0, w: safeW, h: safeH }
    const before = extractRoiMaskU8(workingMaskRef.current, safeW, fullBox)
    const blobBefore = [...blobFlagsRef.current]
    workingMaskRef.current.fill(0)
    const after = new Uint8Array(maskLen)
    const cleared = blobFlagsRef.current.map(() => false)
    blobFlagsRef.current = cleared
    setBlobFlags(cleared)
    pushPatchUndo({ box: fullBox, before, after, blobBefore, blobAfter: cleared })

    setTool('restore')
    setBrushStyle('smart')
    syncFgDirtyRect(fullBox)
    refreshForegroundStatus()
    requestStickerRimUpdate()
    scheduleRender()
    showTempTip('已清空，粗涂要保留的主体即可自动抠出')
  }, [
    invalidateInFlightSolves,
    maskLen,
    pushPatchUndo,
    refreshForegroundStatus,
    requestStickerRimUpdate,
    safeH,
    safeW,
    scheduleRender,
    showTempTip,
    syncFgDirtyRect,
  ])

  const toggleQuickZoom = useCallback(
    (anchor?: Pt) => {
      const cur = camRef.current
      if (cur.zoom > 1.05) {
        camRef.current = { zoom: 1, panX: 0, panY: 0 }
        setZoomPct(100)
        scheduleRender()
        return
      }
      const nextZoom = 2.5
      const { w: sw, h: sh } = stageSizeRef.current
      const cx = sw * 0.5
      const cy = sh * 0.5 + 8
      const ax = anchor ? anchor.x : cx
      const ay = anchor ? anchor.y : cy
      const rawPanX = (cx - ax) * (nextZoom - 1)
      const rawPanY = (cy - ay) * (nextZoom - 1)
      const clamped = clampPan(rawPanX, rawPanY, nextZoom)
      camRef.current = { zoom: nextZoom, panX: clamped.panX, panY: clamped.panY }
      setZoomPct(Math.round(nextZoom * 100))
      scheduleRender()
    },
    [clampPan, scheduleRender],
  )

  // ---------- 智能 ROI 求解调度（串行队列：连续快涂绝不丢笔；仅撤销/重做/重置/精修等才取消队列） ----------
  const executeSmartRefine = useCallback(
    (params: {
      box: MaskBox
      strokeMask: Uint8Array
      mode: LocalRefineMode
      ptsMask: Pt[]
      brushRMask: number
      isLasso: boolean
      strokeColor: string
      fillColor: string
      pulseColor: string
      replaceLassoTag?: number
      preBoxOverride?: Uint8Array
      preBlobsOverride?: boolean[]
      tipOnDone?: string
      onCommitted?: (capturedBeforeU8: Uint8Array, capturedBlobs: boolean[]) => void
    }): Promise<void> => {
      const session = sessionRef.current
      if (!session) return Promise.resolve()

      const epoch = cancelEpochRef.current
      pendingSolvesRef.current++
      setPendingSolves(pendingSolvesRef.current)

      const runTask = async () => {
        try {
          if (!mountedRef.current || epoch !== cancelEpochRef.current) return
          const startedAt = performance.now()
          solvingOverlayRef.current = {
            startedAt,
            ptsMask: params.ptsMask,
            brushRMask: params.brushRMask,
            isLasso: params.isLasso,
            strokeColor: params.strokeColor,
            fillColor: params.fillColor,
          }
          scheduleRender()

          if (solvingTimerRef.current) clearTimeout(solvingTimerRef.current)
          solvingTimerRef.current = setTimeout(() => {
            if (mountedRef.current && epoch === cancelEpochRef.current && pendingSolvesRef.current > 0) {
              setSolvingLabel('智能贴合边缘…')
            }
          }, 40)

          if (sessionReadyRef.current) await sessionReadyRef.current
          if (!mountedRef.current || epoch !== cancelEpochRef.current) return

          // 在串行队列中于上一笔生效后再读取基准蒙版；若传入 preBoxOverride 则构造临时缓冲，绝不提前篡改 workingMaskRef
          let beforeU8: Uint8Array
          let roiAlpha: Float32Array
          if (params.preBoxOverride) {
            beforeU8 = new Uint8Array(params.preBoxOverride)
            roiAlpha = new Float32Array(params.preBoxOverride.length)
            for (let i = 0; i < params.preBoxOverride.length; i++) {
              roiAlpha[i] = params.preBoxOverride[i] / 255
            }
          } else {
            beforeU8 = extractRoiMaskU8(workingMaskRef.current, safeW, params.box)
            roiAlpha = extractRoiAlphaF32(workingMaskRef.current, safeW, params.box)
          }
          const blobBefore = params.preBlobsOverride ? [...params.preBlobsOverride] : [...blobFlagsRef.current]

          const res = await session.refineRoi({
            box: params.box as RefineBox,
            roiAlpha,
            strokeMask: params.strokeMask,
            mode: params.mode,
            decontaminate: true,
          })

          if (!mountedRef.current || epoch !== cancelEpochRef.current) return

          applyRoiAlphaF32(workingMaskRef.current, safeW, params.box, res.roiAlpha)
          const afterU8 = extractRoiMaskU8(workingMaskRef.current, safeW, params.box)

          const stack = undoStackRef.current
          if (
            params.replaceLassoTag !== undefined &&
            stack.length > 0 &&
            stack[stack.length - 1].lassoTag === params.replaceLassoTag
          ) {
            stack[stack.length - 1] = {
              box: params.box,
              before: beforeU8,
              after: afterU8,
              blobBefore,
              blobAfter: [...blobFlagsRef.current],
              lassoTag: params.replaceLassoTag,
            }
            redoStackRef.current = []
            setRedoCount(0)
          } else {
            pushPatchUndo({
              box: params.box,
              before: beforeU8,
              after: afterU8,
              blobBefore,
              blobAfter: [...blobFlagsRef.current],
              lassoTag: params.replaceLassoTag,
            })
          }

          syncFgDirtyRect(params.box, res.roiRgba)
          if (!res.roiRgba) {
            void runDecontaminateRoi(params.box, epoch)
          }

          const contourPts = extractContourPulsePoints(beforeU8, workingMaskRef.current, safeW, params.box)
          if (contourPts.length > 0) {
            snapPulseRef.current = {
              startedAt: performance.now(),
              duration: 260,
              points: contourPts,
              color: params.pulseColor,
            }
          }

          params.onCommitted?.(beforeU8, blobBefore)
          refreshForegroundStatus()
          requestStickerRimUpdate()
          if (params.tipOnDone) showTempTip(params.tipOnDone, 1400)
        } catch (err) {
          console.warn('[MaskEditor refineRoi]', err)
          if (mountedRef.current && epoch === cancelEpochRef.current) {
            showTempTip('局部精修失败，可切换精修画笔微调', 1700)
          }
        } finally {
          pendingSolvesRef.current = Math.max(0, pendingSolvesRef.current - 1)
          if (mountedRef.current) {
            setPendingSolves(pendingSolvesRef.current)
          }
          if (pendingSolvesRef.current === 0) {
            if (solvingTimerRef.current) {
              clearTimeout(solvingTimerRef.current)
              solvingTimerRef.current = null
            }
            solvingOverlayRef.current = null
            if (mountedRef.current) {
              setSolvingLabel(null)
              scheduleRender()
            }
          }
        }
      }

      const next = solveQueueRef.current.then(runTask, runTask)
      solveQueueRef.current = next
      return next
    },
    [
      pushPatchUndo,
      refreshForegroundStatus,
      requestStickerRimUpdate,
      runDecontaminateRoi,
      safeW,
      scheduleRender,
      showTempTip,
      syncFgDirtyRect,
    ],
  )

  // ---------- 圈选浮动 4 胶囊切换（自动修边 / 保留此区 / 抠除此区 / AI重抠） ----------
  const handleLassoOverride = useCallback(
    async (action: LassoAction) => {
      const cur = stateSnapRef.current.activeLasso
      if (!cur) return
      if (action === 'ai-recut' && !onBoxRecut) return

      // 取消上一轮尚未完成的圈选切换，但绝不提前覆盖 workingMaskRef，避免失败或中断时与画布/撤销栈失步
      invalidateInFlightSolves()

      if (action === 'ai-recut') {
        const recutFn = onBoxRecut!
        const epoch = cancelEpochRef.current
        const pal = strokePaletteFor('region')
        pendingSolvesRef.current++
        setPendingSolves(pendingSolvesRef.current)

        const runRecut = async () => {
          try {
            if (!mountedRef.current || epoch !== cancelEpochRef.current) return
            solvingOverlayRef.current = {
              startedAt: performance.now(),
              ptsMask: cur.pts,
              brushRMask: 2,
              isLasso: true,
              strokeColor: pal.stroke,
              fillColor: pal.fill,
            }
            setSolvingLabel('AI 局部重抠中…')
            scheduleRender()

            // 在临时副本上还原圈选前基准蒙版再交给 AI 重抠，确保失败或取消时主画布零副作用
            const baseFullMask = new Float32Array(workingMaskRef.current)
            applyRoiMaskU8(baseFullMask, safeW, cur.box, cur.preBoxU8)
            const updatedFull = await recutFn(baseFullMask, cur.box)
            if (!mountedRef.current || epoch !== cancelEpochRef.current) return
            if (updatedFull.length === maskLen) {
              workingMaskRef.current.set(updatedFull)
            }

            const afterU8 = extractRoiMaskU8(workingMaskRef.current, safeW, cur.box)
            const stack = undoStackRef.current
            if (stack.length > 0 && stack[stack.length - 1].lassoTag === cur.tag) {
              stack[stack.length - 1] = {
                box: cur.box,
                before: new Uint8Array(cur.preBoxU8),
                after: afterU8,
                blobBefore: [...cur.preBlobs],
                blobAfter: [...blobFlagsRef.current],
                lassoTag: cur.tag,
              }
              redoStackRef.current = []
              setRedoCount(0)
            } else {
              pushPatchUndo({
                box: cur.box,
                before: new Uint8Array(cur.preBoxU8),
                after: afterU8,
                blobBefore: [...cur.preBlobs],
                blobAfter: [...blobFlagsRef.current],
                lassoTag: cur.tag,
              })
            }

            setActiveLasso((prev) => (prev && prev.tag === cur.tag ? { ...prev, activeAction: 'ai-recut' } : prev))
            syncFgDirtyRect(cur.box)
            void runDecontaminateRoi(cur.box, epoch)
            const contourPts = extractContourPulsePoints(cur.preBoxU8, workingMaskRef.current, safeW, cur.box)
            if (contourPts.length > 0) {
              snapPulseRef.current = {
                startedAt: performance.now(),
                duration: 260,
                points: contourPts,
                color: pal.pulse,
              }
            }
            refreshForegroundStatus()
            requestStickerRimUpdate()
            showTempTip('已完成 AI 局部重抠', 1400)
          } catch (err) {
            console.warn('[MaskEditor AI recut]', err)
            if (mountedRef.current && epoch === cancelEpochRef.current) {
              showTempTip('AI 局部重抠暂不可用，可试试「保留此区」', 1700)
            }
          } finally {
            pendingSolvesRef.current = Math.max(0, pendingSolvesRef.current - 1)
            if (mountedRef.current) {
              setPendingSolves(pendingSolvesRef.current)
            }
            if (pendingSolvesRef.current === 0) {
              solvingOverlayRef.current = null
              if (mountedRef.current) {
                setSolvingLabel(null)
                scheduleRender()
              }
            }
          }
        }

        const next = solveQueueRef.current.then(runRecut, runRecut)
        solveQueueRef.current = next
        await next
        return
      }

      const pal = strokePaletteFor('region')
      await executeSmartRefine({
        box: cur.box,
        strokeMask: cur.strokeMask,
        mode: action,
        ptsMask: cur.pts,
        brushRMask: 2,
        isLasso: true,
        strokeColor: pal.stroke,
        fillColor: pal.fill,
        pulseColor: pal.pulse,
        replaceLassoTag: cur.tag,
        preBoxOverride: cur.preBoxU8,
        preBlobsOverride: cur.preBlobs,
        onCommitted: () =>
          setActiveLasso((prev) => (prev && prev.tag === cur.tag ? { ...prev, activeAction: action } : prev)),
      })
    },
    [
      executeSmartRefine,
      invalidateInFlightSolves,
      maskLen,
      onBoxRecut,
      pushPatchUndo,
      refreshForegroundStatus,
      requestStickerRimUpdate,
      runDecontaminateRoi,
      safeW,
      scheduleRender,
      showTempTip,
      syncFgDirtyRect,
    ],
  )

  // ---------- 区块点选切换逻辑 ----------
  const toggleBlobAt = useCallback(
    (idx: number) => {
      const target = validBlobs[idx]
      if (!target) return

      invalidateInFlightSolves()
      setActiveLasso(null)
      const dirtyBox = padBox(target.box, 3, safeW, safeH)
      const before = extractRoiMaskU8(workingMaskRef.current, safeW, dirtyBox)
      const blobBefore = [...blobFlagsRef.current]

      const nextSelected = !blobFlagsRef.current[idx]
      const nextFlags = [...blobFlagsRef.current]
      nextFlags[idx] = nextSelected
      blobFlagsRef.current = nextFlags
      setBlobFlags(nextFlags)

      const mask = workingMaskRef.current
      const px = target.pixels
      const otherSelected = new Uint8Array(maskLen)
      validBlobs.forEach((ob, oIdx) => {
        if (oIdx !== idx && nextFlags[oIdx]) {
          const opx = ob.pixels
          for (let i = 0; i < maskLen; i++) if (opx[i]) otherSelected[i] = 1
        }
      })

      const x0 = dirtyBox.x
      const y0 = dirtyBox.y
      const x1 = dirtyBox.x + dirtyBox.w - 1
      const y1 = dirtyBox.y + dirtyBox.h - 1

      if (!nextSelected) {
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const i = y * safeW + x
            if (px[i]) {
              mask[i] = 0
            } else if (!otherSelected[i]) {
              const near =
                (x > 0 && px[i - 1]) ||
                (x < safeW - 1 && px[i + 1]) ||
                (y > 0 && px[i - safeW]) ||
                (y < safeH - 1 && px[i + safeW])
              if (near) mask[i] *= 0.15
            }
          }
        }
      } else {
        let sumInit = 0
        let cnt = 0
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const i = y * safeW + x
            if (px[i]) {
              sumInit += initialMaskCopy[i]
              cnt++
            }
          }
        }
        const hasSoftInit = cnt > 0 && sumInit / cnt > 0.45

        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const i = y * safeW + x
            if (px[i]) {
              if (hasSoftInit) {
                mask[i] = Math.max(mask[i], clamp(initialMaskCopy[i], 0.75, 1))
              } else {
                const onEdge =
                  x === 0 ||
                  x === safeW - 1 ||
                  y === 0 ||
                  y === safeH - 1 ||
                  !px[i - 1] ||
                  !px[i + 1] ||
                  !px[i - safeW] ||
                  !px[i + safeW]
                mask[i] = Math.max(mask[i], onEdge ? 0.82 : 1)
              }
            } else {
              const near =
                (x > 0 && px[i - 1]) ||
                (x < safeW - 1 && px[i + 1]) ||
                (y > 0 && px[i - safeW]) ||
                (y < safeH - 1 && px[i + safeW])
              if (near) {
                const fringe = hasSoftInit ? Math.max(0.24, initialMaskCopy[i]) : 0.28
                mask[i] = Math.max(mask[i], fringe)
              }
            }
          }
        }
      }

      const after = extractRoiMaskU8(workingMaskRef.current, safeW, dirtyBox)
      pushPatchUndo({ box: dirtyBox, before, after, blobBefore, blobAfter: nextFlags })
      syncFgDirtyRect(dirtyBox)
      void runDecontaminateRoi(dirtyBox, cancelEpochRef.current)
      refreshForegroundStatus()
      requestStickerRimUpdate()
      scheduleRender()
      showTempTip(nextSelected ? `已保留区块 #${idx + 1}` : `已去除区块 #${idx + 1}`, 1300)
    },
    [
      initialMaskCopy,
      invalidateInFlightSolves,
      maskLen,
      pushPatchUndo,
      refreshForegroundStatus,
      requestStickerRimUpdate,
      runDecontaminateRoi,
      safeH,
      safeW,
      scheduleRender,
      showTempTip,
      syncFgDirtyRect,
      validBlobs,
    ],
  )

  // ---------- 升级版精修画笔：更实核心 (innerCore = 0.80) + 实时色彩边缘吸附 ----------
  const stampFineBrushAt = useCallback(
    (
      mx: number,
      my: number,
      rx: number,
      ry: number,
      mode: 'erase' | 'restore',
      dirtyOut: { x0: number; y0: number; x1: number; y1: number },
    ): boolean => {
      const baseU8 = strokeBaseU8Ref.current
      const photoRgba = photoRgbaRef.current
      if (!baseU8 || !photoRgba) return false
      const weights = strokeWeightRef.current
      const mask = workingMaskRef.current

      const x0 = clamp(Math.floor(mx - rx - 1), 0, safeW - 1)
      const x1 = clamp(Math.ceil(mx + rx + 1), 0, safeW - 1)
      const y0 = clamp(Math.floor(my - ry - 1), 0, safeH - 1)
      const y1 = clamp(Math.ceil(my + ry + 1), 0, safeH - 1)

      const cx = clamp(Math.round(mx), 0, safeW - 1)
      const cy = clamp(Math.round(my), 0, safeH - 1)
      const cOff = (cy * safeW + cx) * 4
      const cr = photoRgba[cOff]
      const cg = photoRgba[cOff + 1]
      const cb = photoRgba[cOff + 2]
      const invTwoSigma2 = 1 / (2 * 46 * 46)

      const invRx = 1 / Math.max(0.5, rx)
      const invRy = 1 / Math.max(0.5, ry)
      const innerCore = 0.8
      const invFeatherSpan = 1 / (1 - innerCore)

      let changed = false
      for (let y = y0; y <= y1; y++) {
        const dy = (y + 0.5 - my) * invRy
        const dy2 = dy * dy
        if (dy2 >= 1) continue
        let idx = y * safeW + x0
        for (let x = x0; x <= x1; x++, idx++) {
          const dx = (x + 0.5 - mx) * invRx
          const d2 = dx * dx + dy2
          if (d2 >= 1) continue
          const d = Math.sqrt(d2)
          let geomW = 1
          if (d > innerCore) {
            const t = clamp((1 - d) * invFeatherSpan, 0, 1)
            geomW = t * t * (3 - 2 * t)
          }

          // 色彩边缘吸附：中心 35% 半径始终尊重用户落笔，外圈自动遇强色彩边界急停
          let colorW = 1
          if (d > 0.35) {
            const p = idx * 4
            const dr = photoRgba[p] - cr
            const dg = photoRgba[p + 1] - cg
            const db = photoRgba[p + 2] - cb
            const rawAff = Math.exp(-(dr * dr + dg * dg + db * db) * invTwoSigma2)
            const blend = d >= 0.55 ? 1 : (d - 0.35) / 0.2
            colorW = 1 - blend + blend * rawAff
          }

          const w = geomW * colorW
          const wByte = (w * 255 + 0.5) | 0
          if (wByte <= weights[idx]) continue
          weights[idx] = wByte

          const base = baseU8[idx] / 255
          const wf = wByte / 255
          const next = mode === 'restore' ? base + (1 - base) * wf : base * (1 - wf)
          if (Math.abs(next - mask[idx]) > 1e-4) {
            mask[idx] = next
            changed = true
          }
        }
      }

      if (changed) {
        if (x0 < dirtyOut.x0) dirtyOut.x0 = x0
        if (y0 < dirtyOut.y0) dirtyOut.y0 = y0
        if (x1 > dirtyOut.x1) dirtyOut.x1 = x1
        if (y1 > dirtyOut.y1) dirtyOut.y1 = y1
      }
      return changed
    },
    [safeH, safeW],
  )

  const stampFineSegment = useCallback(
    (
      a: Pt,
      b: Pt,
      rx: number,
      ry: number,
      mode: 'erase' | 'restore',
      dirtyOut: { x0: number; y0: number; x1: number; y1: number },
    ): boolean => {
      const dist = Math.hypot((b.x - a.x) / rx, (b.y - a.y) / ry)
      const steps = Math.max(1, Math.ceil(dist / 0.26))
      let anyChanged = false
      for (let s = 0; s <= steps; s++) {
        const t = s / steps
        if (stampFineBrushAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, rx, ry, mode, dirtyOut)) {
          anyChanged = true
        }
      }
      return anyChanged
    },
    [stampFineBrushAt],
  )

  const stampFineSplineTail = useCallback(
    (
      pts: Pt[],
      fromSeg: number,
      flushLast: boolean,
      rx: number,
      ry: number,
      mode: 'erase' | 'restore',
      strokeDirtyBox: { x0: number; y0: number; x1: number; y1: number },
    ): { nextSeg: number; mutated: boolean } => {
      const dirty = { x0: safeW, y0: safeH, x1: -1, y1: -1 }
      let mutated = false
      let seg = fromSeg

      if (pts.length === 1 && flushLast && seg === 0) {
        mutated = stampFineBrushAt(pts[0].x, pts[0].y, rx, ry, mode, dirty)
        seg = 1
      } else {
        const maxSeg = flushLast ? pts.length - 1 : pts.length - 2
        while (seg < maxSeg) {
          const p0 = pts[Math.max(0, seg - 1)]
          const p1 = pts[seg]
          const p2 = pts[seg + 1]
          const p3 = pts[Math.min(pts.length - 1, seg + 2)]
          const chord = Math.hypot((p2.x - p1.x) / rx, (p2.y - p1.y) / ry)
          const sub = Math.max(1, Math.ceil(chord / 0.35))
          let prev = p1
          for (let k = 1; k <= sub; k++) {
            const cur = catmullRom(p0, p1, p2, p3, k / sub)
            if (stampFineSegment(prev, cur, rx, ry, mode, dirty)) mutated = true
            prev = cur
          }
          seg++
        }
      }

      if (dirty.x1 >= dirty.x0) {
        if (dirty.x0 < strokeDirtyBox.x0) strokeDirtyBox.x0 = dirty.x0
        if (dirty.y0 < strokeDirtyBox.y0) strokeDirtyBox.y0 = dirty.y0
        if (dirty.x1 > strokeDirtyBox.x1) strokeDirtyBox.x1 = dirty.x1
        if (dirty.y1 > strokeDirtyBox.y1) strokeDirtyBox.y1 = dirty.y1

        // 合并到 rAF 脏矩形，绝不在 pointermove 里同步重绘大画布
        const prev = pendingFineDirtyRef.current
        if (prev) {
          if (dirty.x0 < prev.x0) prev.x0 = dirty.x0
          if (dirty.y0 < prev.y0) prev.y0 = dirty.y0
          if (dirty.x1 > prev.x1) prev.x1 = dirty.x1
          if (dirty.y1 > prev.y1) prev.y1 = dirty.y1
        } else {
          pendingFineDirtyRef.current = { ...dirty }
        }
        requestStickerRimThrottled()
        scheduleRender()
      }
      return { nextSeg: seg, mutated }
    },
    [requestStickerRimThrottled, safeH, safeW, scheduleRender, stampFineBrushAt, stampFineSegment],
  )

  // ---------- 悬浮放大镜定位（严格仅精修模式显示） ----------
  const updateLoupePosition = useCallback((sx: number, sy: number, visible: boolean) => {
    activeCursorRef.current = { sx, sy, visible }
    const el = loupeWrapRef.current
    if (!el) return
    const showNow = visible && stateSnapRef.current.isFineMode && !stateSnapRef.current.peeking
    if (!showNow) {
      el.classList.remove('shown')
      return
    }
    const { w: sw, h: sh } = stageSizeRef.current
    const half = LOUPE_SIZE * 0.5 + 8
    let lx = clamp(sx, half, sw - half)
    let ly = sy - 96
    if (ly < half + 36) {
      ly = clamp(sy + 86, half + 36, sh - half)
      lx = sx > sw * 0.5 ? clamp(sx - 68, half, sw - half) : clamp(sx + 68, half, sw - half)
    }
    el.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`
    el.classList.add('shown')
  }, [])

  // ---------- 舞台指针事件（双指缩放平移 + 桌面空格/中键平移 + 智能粗涂 / 圈选 / 精修） ----------
  const screenPointFromEvent = (clientX: number, clientY: number): Pt => {
    const rect = stageCanvasRef.current!.getBoundingClientRect()
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  const screenToMaskPt = useCallback(
    (sp: Pt): Pt => {
      const { dispW, dispH, ox, oy } = getLayout()
      return {
        x: ((sp.x - ox) / dispW) * safeW,
        y: ((sp.y - oy) / dispH) * safeH,
      }
    },
    [getLayout, safeH, safeW],
  )

  const beginPinchFromPointers = useCallback(() => {
    const pts = [...ptrsRef.current.values()]
    if (pts.length < 2) return
    const [a, b] = pts
    liveStrokeRef.current = null
    gestureRef.current = {
      kind: 'pinch',
      mid0: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 },
      dist0: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
      startZoom: camRef.current.zoom,
      startPanX: camRef.current.panX,
      startPanY: camRef.current.panY,
    }
    updateLoupePosition(0, 0, false)
    scheduleRender()
  }, [scheduleRender, updateLoupePosition])

  const onStagePointerDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (peeking) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const sp = screenPointFromEvent(e.clientX, e.clientY)
    ptrsRef.current.set(e.pointerId, sp)

    // 桌面端：空格+左键 或 鼠标中键 触发画布平移
    if (e.button === 1 || spaceHeldRef.current) {
      e.preventDefault()
      gestureRef.current = {
        kind: 'pan',
        pointerId: e.pointerId,
        startScreen: sp,
        startPanX: camRef.current.panX,
        startPanY: camRef.current.panY,
      }
      setIsDraggingPan(true)
      updateLoupePosition(0, 0, false)
      return
    }

    // 第二根手指落下：切换为双指缩放平移，立刻取消未提交的智能涂抹或回滚精修误触
    if (ptrsRef.current.size >= 2) {
      const curGest = gestureRef.current
      if (curGest?.kind === 'fine-brush') {
        const elapsed = performance.now() - curGest.startedAt
        if (curGest.mutated && (elapsed < 200 || curGest.pathScreenLen < 28) && strokeBaseU8Ref.current) {
          applyRoiMaskU8(workingMaskRef.current, safeW, { x: 0, y: 0, w: safeW, h: safeH }, strokeBaseU8Ref.current)
          syncFgDirtyRect({ x: 0, y: 0, w: safeW, h: safeH })
        } else if (
          curGest.mutated &&
          strokeBaseU8Ref.current &&
          strokeBaseBlobsRef.current &&
          curGest.dirtyBox.x1 >= curGest.dirtyBox.x0
        ) {
          const box: MaskBox = {
            x: curGest.dirtyBox.x0,
            y: curGest.dirtyBox.y0,
            w: curGest.dirtyBox.x1 - curGest.dirtyBox.x0 + 1,
            h: curGest.dirtyBox.y1 - curGest.dirtyBox.y0 + 1,
          }
          const before = new Uint8Array(box.w * box.h)
          for (let y = 0; y < box.h; y++) {
            const sRow = (box.y + y) * safeW + box.x
            before.set(strokeBaseU8Ref.current.subarray(sRow, sRow + box.w), y * box.w)
          }
          const after = extractRoiMaskU8(workingMaskRef.current, safeW, box)
          pushPatchUndo({
            box,
            before,
            after,
            blobBefore: strokeBaseBlobsRef.current,
            blobAfter: [...blobFlagsRef.current],
          })
          refreshForegroundStatus()
        }
        strokeBaseU8Ref.current = null
        strokeBaseBlobsRef.current = null
      }
      beginPinchFromPointers()
      return
    }

    // 新一笔开始，自动收起上一轮圈选浮动栏
    if (activeLasso) setActiveLasso(null)

    const mp = screenToMaskPt(sp)

    // 1. 圈选 / 区块模式
    if (tool === 'region') {
      gestureRef.current = {
        kind: 'lasso-or-blob',
        pointerId: e.pointerId,
        startedAt: performance.now(),
        startScreen: sp,
        pathScreenLen: 0,
        isDraggingLasso: false,
        ptsMask: [mp],
      }
      return
    }

    // 2. 精修画笔（Fallback Fine Mode）
    if (isFineMode) {
      invalidateInFlightSolves()
      strokeBaseU8Ref.current = extractRoiMaskU8(workingMaskRef.current, safeW, { x: 0, y: 0, w: safeW, h: safeH })
      strokeBaseBlobsRef.current = [...blobFlagsRef.current]
      strokeWeightRef.current.fill(0)
      gestureRef.current = {
        kind: 'fine-brush',
        pointerId: e.pointerId,
        startedAt: performance.now(),
        startScreen: sp,
        pathScreenLen: 0,
        committedInk: false,
        mutated: false,
        ptsMask: [mp],
        drawnSegs: 0,
        dirtyBox: { x0: safeW, y0: safeH, x1: -1, y1: -1 },
      }
      updateLoupePosition(sp.x, sp.y, true)
      scheduleRender()
      return
    }

    // 3. 智能粗涂模式（智能抠除 / 智能补回 / 涂抹修边）— 拖拽期只绘 60fps 荧光路径，松手才求局部精修
    const { dispW, dispH, zoom } = getLayout()
    const { rx } = getBrushRadii(dispW, dispH, zoom, activeBrushPx)
    const pal = strokePaletteFor(tool)
    const mode: LocalRefineMode =
      tool === 'erase' ? 'smart-erase' : tool === 'restore' ? 'smart-restore' : 'edge-refine'

    const ptsMask = [mp]
    gestureRef.current = {
      kind: 'smart-stroke',
      pointerId: e.pointerId,
      startedAt: performance.now(),
      startScreen: sp,
      pathScreenLen: 0,
      ptsMask,
      brushRMask: rx,
      mode,
      strokeColor: pal.stroke,
      fillColor: pal.fill,
      pulseColor: pal.pulse,
    }
    liveStrokeRef.current = {
      ptsMask,
      brushRMask: rx,
      isLasso: false,
      strokeColor: pal.stroke,
      fillColor: pal.fill,
    }
    updateLoupePosition(sp.x, sp.y, true)
    scheduleRender()
  }

  const onStagePointerMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!ptrsRef.current.has(e.pointerId)) return
    const sp = screenPointFromEvent(e.clientX, e.clientY)
    const prevSp = ptrsRef.current.get(e.pointerId)!
    ptrsRef.current.set(e.pointerId, sp)

    const g = gestureRef.current
    if (!g) return

    if (g.kind === 'pan' && g.pointerId === e.pointerId) {
      const dx = sp.x - g.startScreen.x
      const dy = sp.y - g.startScreen.y
      const clamped = clampPan(g.startPanX + dx, g.startPanY + dy, camRef.current.zoom)
      camRef.current = { ...camRef.current, panX: clamped.panX, panY: clamped.panY }
      scheduleRender()
      return
    }

    if (g.kind === 'pinch' && ptrsRef.current.size >= 2) {
      const [a, b] = [...ptrsRef.current.values()]
      const mid1 = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 }
      const dist1 = Math.max(12, Math.hypot(b.x - a.x, b.y - a.y))
      const nextZoom = clamp(g.startZoom * (dist1 / g.dist0), 1, 6)
      const ratio = nextZoom / g.startZoom
      const { w: sw, h: sh } = stageSizeRef.current
      const cx = sw * 0.5
      const cy = sh * 0.5 + 8
      const rawPanX = mid1.x - cx - (g.mid0.x - cx - g.startPanX) * ratio
      const rawPanY = mid1.y - cy - (g.mid0.y - cy - g.startPanY) * ratio
      const clamped = clampPan(rawPanX, rawPanY, nextZoom)
      camRef.current = { zoom: nextZoom, panX: clamped.panX, panY: clamped.panY }
      setZoomPct(Math.round(nextZoom * 100))
      scheduleRender()
      return
    }

    if (g.kind === 'lasso-or-blob' && g.pointerId === e.pointerId) {
      const stepDist = Math.hypot(sp.x - prevSp.x, sp.y - prevSp.y)
      g.pathScreenLen += stepDist
      if (!g.isDraggingLasso && Math.hypot(sp.x - g.startScreen.x, sp.y - g.startScreen.y) > 8) {
        g.isDraggingLasso = true
        const pal = strokePaletteFor('region')
        liveStrokeRef.current = {
          ptsMask: g.ptsMask,
          brushRMask: 2,
          isLasso: true,
          strokeColor: pal.stroke,
          fillColor: pal.fill,
        }
      }
      if (g.isDraggingLasso) {
        const mp = screenToMaskPt(sp)
        const last = g.ptsMask[g.ptsMask.length - 1]
        if (Math.hypot(mp.x - last.x, mp.y - last.y) >= 1.5) {
          g.ptsMask.push(mp)
        }
        scheduleRender()
      }
      return
    }

    if (g.kind === 'smart-stroke' && g.pointerId === e.pointerId) {
      g.pathScreenLen += Math.hypot(sp.x - prevSp.x, sp.y - prevSp.y)
      updateLoupePosition(sp.x, sp.y, true)
      const mp = screenToMaskPt(sp)
      const last = g.ptsMask[g.ptsMask.length - 1]
      if (Math.hypot(mp.x - last.x, mp.y - last.y) >= 1.2) {
        g.ptsMask.push(mp)
      }
      scheduleRender()
      return
    }

    if (g.kind === 'fine-brush' && g.pointerId === e.pointerId && (tool === 'erase' || tool === 'restore')) {
      g.pathScreenLen += Math.hypot(sp.x - prevSp.x, sp.y - prevSp.y)
      updateLoupePosition(sp.x, sp.y, true)

      if (!g.committedInk && g.pathScreenLen < 3.5) {
        scheduleRender()
        return
      }
      g.committedInk = true

      const { dispW, dispH, zoom } = getLayout()
      const { rx, ry } = getBrushRadii(dispW, dispH, zoom, fineBrushPx)
      const coalesced =
        typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : null
      if (coalesced && coalesced.length > 1) {
        for (const ce of coalesced) {
          const csp = screenPointFromEvent(ce.clientX, ce.clientY)
          const cmp = screenToMaskPt(csp)
          const last = g.ptsMask[g.ptsMask.length - 1]
          if (Math.hypot(cmp.x - last.x, cmp.y - last.y) >= 0.3) {
            g.ptsMask.push(cmp)
          }
        }
      } else {
        const mp = screenToMaskPt(sp)
        const last = g.ptsMask[g.ptsMask.length - 1]
        if (Math.hypot(mp.x - last.x, mp.y - last.y) >= 0.3) {
          g.ptsMask.push(mp)
        }
      }

      const res = stampFineSplineTail(g.ptsMask, g.drawnSegs, false, rx, ry, tool, g.dirtyBox)
      g.drawnSegs = res.nextSeg
      if (res.mutated) g.mutated = true
    }
  }

  const finishStagePointer = (e: RPointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    if (!ptrsRef.current.has(e.pointerId)) return
    const sp = screenPointFromEvent(e.clientX, e.clientY)
    ptrsRef.current.delete(e.pointerId)

    const g = gestureRef.current
    if (ptrsRef.current.size >= 2) {
      beginPinchFromPointers()
      return
    }
    if (ptrsRef.current.size === 1) {
      gestureRef.current = null
      liveStrokeRef.current = null
      setIsDraggingPan(false)
      updateLoupePosition(0, 0, false)
      scheduleRender()
      return
    }

    gestureRef.current = null
    liveStrokeRef.current = null
    setIsDraggingPan(false)
    updateLoupePosition(0, 0, false)

    if (!g) {
      scheduleRender()
      return
    }

    if (g.kind === 'pan' || g.kind === 'pinch') {
      scheduleRender()
      return
    }

    // 1. 圈选 / 区块松手
    if (g.kind === 'lasso-or-blob') {
      if (cancelled) {
        scheduleRender()
        return
      }
      if (!g.isDraggingLasso) {
        // 轻点：先检查区块徽章或像素命中
        if (hasMultiBlobs) {
          for (let k = blobBadgeRectsRef.current.length - 1; k >= 0; k--) {
            const br = blobBadgeRectsRef.current[k]
            if (sp.x >= br.x && sp.x <= br.x + br.w && sp.y >= br.y && sp.y <= br.y + br.h) {
              toggleBlobAt(br.idx)
              return
            }
          }
          const mp = screenToMaskPt(sp)
          const px = Math.floor(mp.x)
          const py = Math.floor(mp.y)
          let hitIdx = -1
          if (px >= 0 && px < safeW && py >= 0 && py < safeH) {
            const flat = py * safeW + px
            for (let i = 0; i < validBlobs.length; i++) {
              if (validBlobs[i].pixels[flat]) {
                hitIdx = i
                break
              }
            }
          }
          if (hitIdx < 0) {
            let bestD2 = 64
            for (let dy = -8; dy <= 8; dy++) {
              const yy = py + dy
              if (yy < 0 || yy >= safeH) continue
              for (let dx = -8; dx <= 8; dx++) {
                const xx = px + dx
                if (xx < 0 || xx >= safeW) continue
                const d2 = dx * dx + dy * dy
                if (d2 >= bestD2) continue
                const flat = yy * safeW + xx
                for (let i = 0; i < validBlobs.length; i++) {
                  if (validBlobs[i].pixels[flat]) {
                    bestD2 = d2
                    hitIdx = i
                    break
                  }
                }
              }
            }
          }
          if (hitIdx >= 0) {
            toggleBlobAt(hitIdx)
            return
          }
        }
        // 未点中区块：支持双击快速缩放 1x ↔ 2.5x
        const now = performance.now()
        const prevTap = lastTapRef.current
        if (now - prevTap.t < 320 && Math.hypot(sp.x - prevTap.x, sp.y - prevTap.y) < 22) {
          lastTapRef.current = { x: 0, y: 0, t: 0 }
          toggleQuickZoom(sp)
          return
        }
        lastTapRef.current = { x: sp.x, y: sp.y, t: now }
        showTempTip('单指圈出一块问题区域，松手自动修边或重抠', 1500)
        return
      }

      // 圈选松手：计算 ROI + 光栅化闭合多边形 → 串行队列跑 lasso-auto，落盘后再弹出 4 胶囊微调条（确保基准蒙版含先前队列笔触）
      const box = computePaddedRoiFromPts(g.ptsMask, 4, safeW, safeH)
      const strokeMask = rasterizePolygonToRoi(g.ptsMask, box)
      const tag = ++lassoTagSeqRef.current
      const lassoPts = [...g.ptsMask]
      if (bannerTip) setBannerTip(null)

      const pal = strokePaletteFor('region')
      void executeSmartRefine({
        box,
        strokeMask,
        mode: 'lasso-auto',
        ptsMask: lassoPts,
        brushRMask: 2,
        isLasso: true,
        strokeColor: pal.stroke,
        fillColor: pal.fill,
        pulseColor: pal.pulse,
        replaceLassoTag: tag,
        onCommitted: (capturedBeforeU8, capturedBlobs) =>
          setActiveLasso({
            tag,
            pts: lassoPts,
            box,
            strokeMask,
            preBoxU8: new Uint8Array(capturedBeforeU8),
            preBlobs: [...capturedBlobs],
            activeAction: 'lasso-auto',
          }),
      })
      return
    }

    // 2. 智能粗涂松手（智能抠除 / 智能补回 / 涂抹修边）
    if (g.kind === 'smart-stroke') {
      if (cancelled || g.ptsMask.length === 0) {
        scheduleRender()
        return
      }
      // 画面外双击快速缩放
      const { ox, oy, dispW, dispH } = getLayout()
      const outsidePhoto = sp.x < ox || sp.x > ox + dispW || sp.y < oy || sp.y > oy + dispH
      if (outsidePhoto && g.pathScreenLen < 6) {
        const now = performance.now()
        const prevTap = lastTapRef.current
        if (now - prevTap.t < 320 && Math.hypot(sp.x - prevTap.x, sp.y - prevTap.y) < 22) {
          lastTapRef.current = { x: 0, y: 0, t: 0 }
          toggleQuickZoom(sp)
          return
        }
        lastTapRef.current = { x: sp.x, y: sp.y, t: now }
        scheduleRender()
        return
      }

      if (bannerTip) setBannerTip(null)
      const box = computePaddedRoiFromPts(g.ptsMask, g.brushRMask, safeW, safeH)
      const strokeMask = rasterizePolylineToRoi(g.ptsMask, g.brushRMask, g.brushRMask, box)
      void executeSmartRefine({
        box,
        strokeMask,
        mode: g.mode,
        ptsMask: g.ptsMask,
        brushRMask: g.brushRMask,
        isLasso: false,
        strokeColor: g.strokeColor,
        fillColor: g.fillColor,
        pulseColor: g.pulseColor,
      })
      return
    }

    // 3. 精修画笔松手
    if (g.kind === 'fine-brush' && (tool === 'erase' || tool === 'restore')) {
      if (cancelled) {
        if (g.mutated && strokeBaseU8Ref.current) {
          applyRoiMaskU8(workingMaskRef.current, safeW, { x: 0, y: 0, w: safeW, h: safeH }, strokeBaseU8Ref.current)
          syncFgDirtyRect({ x: 0, y: 0, w: safeW, h: safeH })
        }
      } else {
        const { dispW, dispH, zoom } = getLayout()
        const { rx, ry } = getBrushRadii(dispW, dispH, zoom, fineBrushPx)
        const res = stampFineSplineTail(g.ptsMask, g.drawnSegs, true, rx, ry, tool, g.dirtyBox)
        if (res.mutated) g.mutated = true

        if (
          g.mutated &&
          strokeBaseU8Ref.current &&
          strokeBaseBlobsRef.current &&
          g.dirtyBox.x1 >= g.dirtyBox.x0
        ) {
          const box: MaskBox = {
            x: g.dirtyBox.x0,
            y: g.dirtyBox.y0,
            w: g.dirtyBox.x1 - g.dirtyBox.x0 + 1,
            h: g.dirtyBox.y1 - g.dirtyBox.y0 + 1,
          }
          const before = new Uint8Array(box.w * box.h)
          for (let y = 0; y < box.h; y++) {
            const sRow = (box.y + y) * safeW + box.x
            before.set(strokeBaseU8Ref.current.subarray(sRow, sRow + box.w), y * box.w)
          }
          const after = extractRoiMaskU8(workingMaskRef.current, safeW, box)
          pushPatchUndo({
            box,
            before,
            after,
            blobBefore: strokeBaseBlobsRef.current,
            blobAfter: [...blobFlagsRef.current],
          })

          // 精修落笔后立刻局部去杂色 + 更新白边
          invalidateInFlightSolves()
          void runDecontaminateRoi(box, cancelEpochRef.current)
          requestStickerRimUpdate()
          refreshForegroundStatus()
          if (bannerTip) setBannerTip(null)
        }
      }
      strokeBaseU8Ref.current = null
      strokeBaseBlobsRef.current = null
      scheduleRender()
    }
  }

  // ---------- 桌面端滚轮缩放 + 快捷键（Ctrl/Cmd+Z, Shift+Z, [, ], Space 平移, \ 原图） ----------
  useEffect(() => {
    const canvas = stageCanvasRef.current
    if (!canvas) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const sp = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      const cur = camRef.current
      const factor = Math.exp(-e.deltaY * 0.0018)
      const nextZoom = clamp(cur.zoom * factor, 1, 6)
      if (Math.abs(nextZoom - cur.zoom) < 1e-4) return
      const ratio = nextZoom / cur.zoom
      const { w: sw, h: sh } = stageSizeRef.current
      const cx = sw * 0.5
      const cy = sh * 0.5 + 8
      const rawPanX = sp.x - cx - (sp.x - cx - cur.panX) * ratio
      const rawPanY = sp.y - cy - (sp.y - cy - cur.panY) * ratio
      const clamped = clampPan(rawPanX, rawPanY, nextZoom)
      camRef.current = { zoom: nextZoom, panX: clamped.panX, panY: clamped.panY }
      setZoomPct(Math.round(nextZoom * 100))
      scheduleRender()
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [clampPan, scheduleRender])

  useEffect(() => {
    const adjustBrush = (delta: number) => {
      const snap = stateSnapRef.current
      if (snap.tool === 'edge-refine') {
        setRefineBrushPx((v) => clamp(v + delta, MIN_BRUSH_PX, MAX_BRUSH_PX))
      } else if (snap.isFineMode) {
        setFineBrushPx((v) => clamp(v + delta, MIN_BRUSH_PX, 44))
      } else if (snap.tool === 'erase' || snap.tool === 'restore') {
        setSmartBrushPx((v) => clamp(v + delta, 16, MAX_BRUSH_PX))
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        handleRedo()
        return
      }
      if (e.key === '[') {
        e.preventDefault()
        adjustBrush(-4)
        return
      }
      if (e.key === ']') {
        e.preventDefault()
        adjustBrush(4)
        return
      }
      if (e.key === '\\') {
        e.preventDefault()
        setPeeking(true)
        return
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault()
        spaceHeldRef.current = true
        setSpacePanning(true)
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '\\') {
        setPeeking(false)
      } else if (e.code === 'Space') {
        spaceHeldRef.current = false
        setSpacePanning(false)
      }
    }

    const onBlur = () => {
      spaceHeldRef.current = false
      setSpacePanning(false)
      setPeeking(false)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [handleRedo, handleUndo])

  // ---------- 工具切换 ----------
  const selectTool = (next: PrimaryTool) => {
    setTool(next)
    setActiveLasso(null)
    if (next === 'erase') {
      showTempTip(
        brushStyle === 'smart' ? '粗涂不需要的背景，松手自动贴边抠除' : '精修模式：边缘吸附细笔，配悬浮放大镜',
        1600,
      )
    } else if (next === 'restore') {
      showTempTip(
        brushStyle === 'smart' ? '粗涂漏掉的主体部位，松手自动沿边缘补回' : '精修模式：边缘吸附细笔，配悬浮放大镜',
        1600,
      )
    } else if (next === 'edge-refine') {
      showTempTip('用粗笔直接涂过毛边或发丝区域，松手自动净化边缘', 1800)
    } else {
      showTempTip(
        hasMultiBlobs ? '单指圈选局部自动修边，或轻点区块一键增删' : '单指圈出问题区域，松手自动修边或局部重抠',
        1800,
      )
    }
  }

  // ---------- 提交完成 ----------
  const handleApply = () => {
    if (pendingSolvesRef.current > 0) return
    const outMask = new Float32Array(maskLen)
    const cur = workingMaskRef.current
    for (let i = 0; i < maskLen; i++) outMask[i] = clamp(cur[i], 0, 1)

    const outBlobs: MaskBlobItem[] | undefined = blobs
      ? blobs.map((b) => {
          const vIdx = validBlobs.indexOf(b)
          return {
            ...b,
            box: { ...b.box },
            selected: vIdx >= 0 ? blobFlagsRef.current[vIdx] : b.selected,
          }
        })
      : undefined

    onApply(outMask, outBlobs)
  }

  const sliderMin = isFineMode ? MIN_BRUSH_PX : 14
  const sliderMax = isFineMode ? 44 : MAX_BRUSH_PX
  const sliderVal = isFineMode ? fineBrushPx : refineBrushPx
  const sliderPct = Math.round(((sliderVal - sliderMin) / (sliderMax - sliderMin)) * 100)

  const stageWrapClass =
    'me-stage-wrap' +
    (viewMode === 'inspect' ? ' preview-inspect' : viewMode === 'outline' ? ' preview-outline' : '')

  const canvasClass =
    'me-canvas' + (isDraggingPan ? ' panning' : spacePanning ? ' pan-ready' : '')

  return (
    <div className={'mask-editor' + (closing ? ' closing' : '')} role="dialog" aria-label="智能修补抠图">
      <header className="topbar me-topbar">
        <button className="tb-btn" onClick={close}>
          取消
        </button>
        <div className="tb-title">修补抠图</div>
        <button className="tb-btn accent" disabled={!hasForeground || pendingSolves > 0} onClick={handleApply}>
          {pendingSolves > 0 ? (
            '处理中…'
          ) : (
            <>
              <Icon name="check" size={15} /> 完成
            </>
          )}
        </button>
      </header>

      <div ref={stageWrapRef} className={stageWrapClass}>
        {/* 舞台顶部 3 模式高对比预览胶囊 + 缩放/原图对比 */}
        <div className="me-hud-top">
          <div className="me-view-pill" role="tablist" aria-label="预览模式">
            <button
              role="tab"
              aria-selected={viewMode === 'compare'}
              className={viewMode === 'compare' ? 'on' : ''}
              onClick={() => setViewMode('compare')}
            >
              对比原图
            </button>
            <button
              role="tab"
              aria-selected={viewMode === 'inspect'}
              className={viewMode === 'inspect' ? 'on' : ''}
              onClick={() => setViewMode('inspect')}
            >
              暗底查边
            </button>
            <button
              role="tab"
              aria-selected={viewMode === 'outline'}
              className={viewMode === 'outline' ? 'on' : ''}
              onClick={() => setViewMode('outline')}
            >
              白边贴纸
            </button>
          </div>

          <div className="me-hud-right">
            <button
              className="me-mini-pill"
              onClick={() => toggleQuickZoom()}
              aria-label={zoomPct > 105 ? '还原缩放' : '放大至 250%'}
            >
              {zoomPct > 105 ? `${zoomPct}% · 还原` : '100%'}
            </button>
            <button
              className={'me-mini-pill' + (peeking ? ' holding' : '')}
              onPointerDown={(e) => {
                e.stopPropagation()
                e.currentTarget.setPointerCapture(e.pointerId)
                setPeeking(true)
              }}
              onPointerUp={() => setPeeking(false)}
              onPointerCancel={() => setPeeking(false)}
              onLostPointerCapture={() => setPeeking(false)}
              aria-label="按住对比原图"
            >
              <EyeSvg /> 原图
            </button>
          </div>
        </div>

        <canvas
          ref={stageCanvasRef}
          className={canvasClass}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={(e) => finishStagePointer(e, false)}
          onPointerCancel={(e) => finishStagePointer(e, true)}
        />

        {/* 悬浮放大镜：严格仅在精修画笔模式下显示 */}
        <div ref={loupeWrapRef} className="me-loupe" aria-hidden>
          <canvas ref={loupeCanvasRef} />
          <span className={'me-loupe-tag ' + (tool === 'restore' ? 'restore' : 'erase')}>
            {tool === 'restore' ? '精修补回' : '精修擦除'}
          </span>
        </div>

        {/* 圈选后非阻塞浮动 4 胶囊微调栏 */}
        {activeLasso && !solvingLabel && (
          <div className="me-lasso-bar" role="toolbar" aria-label="圈选处理方式">
            <button
              className={'me-lasso-btn' + (activeLasso.activeAction === 'lasso-auto' ? ' on' : '')}
              onClick={() => void handleLassoOverride('lasso-auto')}
            >
              自动修边
            </button>
            <button
              className={'me-lasso-btn' + (activeLasso.activeAction === 'lasso-keep' ? ' on' : '')}
              onClick={() => void handleLassoOverride('lasso-keep')}
            >
              保留此区
            </button>
            <button
              className={'me-lasso-btn' + (activeLasso.activeAction === 'lasso-erase' ? ' on' : '')}
              onClick={() => void handleLassoOverride('lasso-erase')}
            >
              抠除此区
            </button>
            {onBoxRecut && (
              <button
                className={'me-lasso-btn ai' + (activeLasso.activeAction === 'ai-recut' ? ' on' : '')}
                onClick={() => void handleLassoOverride('ai-recut')}
              >
                AI重抠
              </button>
            )}
            <button
              className="me-lasso-close"
              onClick={() => setActiveLasso(null)}
              aria-label="关闭圈选条"
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        )}

        {solvingLabel && (
          <div className="me-solving-pill" role="status">
            <i className="me-solving-dot" />
            {solvingLabel}
          </div>
        )}

        {bannerTip && !activeLasso && !solvingLabel && <div className="me-stage-tip">{bannerTip}</div>}
        {!hasForeground && !bannerTip && !activeLasso && !solvingLabel && (
          <div className="me-stage-tip">粗涂想要做成贴纸的画面区域，松手自动贴合</div>
        )}
      </div>

      {/* 底部意图优先 4 标签修补坞 */}
      <div className="me-dock">
        <div className="me-tool-seg" role="tablist" aria-label="修补工具">
          <button
            role="tab"
            aria-selected={tool === 'erase'}
            className={(tool === 'erase' ? 'on ' : '') + 'erase-tab'}
            onClick={() => selectTool('erase')}
          >
            <EraserSvg /> 智能抠除
          </button>
          <button
            role="tab"
            aria-selected={tool === 'restore'}
            className={(tool === 'restore' ? 'on ' : '') + 'restore-tab'}
            onClick={() => selectTool('restore')}
          >
            <BrushSvg /> 智能补回
          </button>
          <button
            role="tab"
            aria-selected={tool === 'edge-refine'}
            className={(tool === 'edge-refine' ? 'on ' : '') + 'refine-tab'}
            onClick={() => selectTool('edge-refine')}
          >
            <SparkWandSvg /> 涂抹修边
          </button>
          <button
            role="tab"
            aria-selected={tool === 'region'}
            className={(tool === 'region' ? 'on ' : '') + 'region-tab'}
            onClick={() => selectTool('region')}
          >
            <LassoSvg /> {hasMultiBlobs ? '区域' : '圈选'}
            {hasMultiBlobs && <span className="me-blob-count">{validBlobs.length}</span>}
          </button>
        </div>

        {/* 二级参数行（固定高度 42px，切换不跳动） */}
        <div className="me-subrow">
          {(tool === 'erase' || tool === 'restore') && (
            <div className="me-brush-row">
              <div className="me-mode-toggle" role="group" aria-label="笔刷模式">
                <button
                  className={brushStyle === 'smart' ? 'on smart-on' : ''}
                  onClick={() => {
                    setBrushStyle('smart')
                    showTempTip('智能吸附：粗略一涂，松手自动贴合真实边缘', 1400)
                  }}
                >
                  智能 ✦
                </button>
                <button
                  className={brushStyle === 'fine' ? 'on' : ''}
                  onClick={() => {
                    setBrushStyle('fine')
                    showTempTip('精修细笔：边缘吸附 + 放大镜逐像素微调', 1400)
                  }}
                >
                  精修
                </button>
              </div>

              {brushStyle === 'smart' ? (
                <>
                  <div className="me-size-presets" role="group" aria-label="粗涂大小">
                    {SMART_SIZE_PRESETS.map((p) => {
                      const active = Math.abs(smartBrushPx - p.px) <= 4
                      return (
                        <button
                          key={p.label}
                          className={'me-size-btn' + (active ? ' on' : '')}
                          onClick={() => setSmartBrushPx(p.px)}
                        >
                          <i className="me-size-dot" style={{ width: p.dot, height: p.dot }} />
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                  <span className="me-inline-hint">粗涂松手自动贴边</span>
                </>
              ) : (
                <>
                  <div className="me-size-presets" role="group" aria-label="精修画笔大小">
                    {FINE_SIZE_PRESETS.map((p) => {
                      const active = Math.abs(fineBrushPx - p.px) <= 3
                      return (
                        <button
                          key={p.label}
                          className={'me-size-btn' + (active ? ' on' : '')}
                          onClick={() => setFineBrushPx(p.px)}
                        >
                          <i className="me-size-dot" style={{ width: p.dot, height: p.dot }} />
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                  <div className="me-slider-wrap">
                    <input
                      type="range"
                      className="me-slider"
                      min={MIN_BRUSH_PX}
                      max={44}
                      step={1}
                      value={fineBrushPx}
                      style={cssVars({ '--pct': `${sliderPct}%` })}
                      aria-label="调整精修画笔大小"
                      onChange={(e) => setFineBrushPx(Number(e.target.value))}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {tool === 'edge-refine' && (
            <div className="me-brush-row">
              <div className="me-size-presets" role="group" aria-label="修边画笔大小">
                {REFINE_SIZE_PRESETS.map((p) => {
                  const active = Math.abs(refineBrushPx - p.px) <= 4
                  return (
                    <button
                      key={p.label}
                      className={'me-size-btn' + (active ? ' on' : '')}
                      onClick={() => setRefineBrushPx(p.px)}
                    >
                      <i className="me-size-dot" style={{ width: p.dot, height: p.dot }} />
                      {p.label}
                    </button>
                  )
                })}
              </div>
              <div className="me-slider-wrap">
                <input
                  type="range"
                  className="me-slider"
                  min={14}
                  max={MAX_BRUSH_PX}
                  step={1}
                  value={refineBrushPx}
                  style={cssVars({ '--pct': `${sliderPct}%` })}
                  aria-label="调整修边画笔大小"
                  onChange={(e) => setRefineBrushPx(Number(e.target.value))}
                />
              </div>
            </div>
          )}

          {tool === 'region' &&
            (hasMultiBlobs ? (
              <div className="me-blob-chips">
                {validBlobs.map((b, idx) => {
                  const on = blobFlags[idx]
                  return (
                    <button
                      key={b.id ?? idx}
                      className={'me-blob-chip' + (on ? ' on' : '')}
                      onClick={() => toggleBlobAt(idx)}
                    >
                      <i className="me-chip-dot" />
                      {idx === 0 ? '主物体 #1' : `区块 #${idx + 1}`}
                      {on ? ' ✓' : ' +'}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="me-region-hint">
                <LassoSvg />
                <span>单指随手圈出毛边或缺失区域，松手自动处理</span>
              </div>
            ))}
        </div>

        <div className="me-actions-row">
          <button className="me-act-btn" disabled={undoCount === 0} onClick={handleUndo} aria-label="撤销上一步">
            <Icon name="undo" size={16} /> 撤销
          </button>
          <button className="me-act-btn" disabled={redoCount === 0} onClick={handleRedo} aria-label="重做">
            <RedoSvg /> 重做
          </button>
          <button className="me-act-btn" onClick={handleReset} aria-label="重置为初始抠图">
            <ResetSvg /> 重置
          </button>
          <button className="me-act-btn warn" onClick={handleClearAll} aria-label="全部清空重新涂抹">
            <ClearSvg /> 全清重涂
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------- 与 src/ui/icons.tsx 同风格的暖色手账描边小图标 ----------

function EraserSvg(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M14.2 4.6L19.6 10L10.8 18.8H5.8L4.2 17.2L14.2 4.6Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9.6 9.8L14.8 15" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      <path d="M10.8 18.8H19.6" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
    </svg>
  )
}

function BrushSvg(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M15.8 4.2C17.1 2.9 19.1 2.9 20.1 3.9C21.1 4.9 21.1 6.9 19.8 8.2L12.6 15.4L8.6 11.4L15.8 4.2Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinejoin="round"
      />
      <path
        d="M8.6 11.4C6.4 12.1 5.6 13.8 5.4 15.9C5.25 17.3 4.5 18.2 3.6 18.8C5.5 19.7 7.9 19.6 9.7 18.3C11.1 17.3 11.9 16.3 12.6 15.4"
        fill="currentColor"
        fillOpacity="0.24"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function SparkWandSvg(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4.5 19.5L14.6 9.4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M15.6 4.2L16.7 7.3L19.8 8.4L16.7 9.5L15.6 12.6L14.5 9.5L11.4 8.4L14.5 7.3L15.6 4.2Z"
        fill="currentColor"
        fillOpacity="0.24"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="8.2" cy="6.2" r="1.2" fill="currentColor" />
      <circle cx="19" cy="14.8" r="1.15" fill="currentColor" />
    </svg>
  )
}

function LassoSvg(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <ellipse
        cx="12"
        cy="10.8"
        rx="7.6"
        ry="5.8"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeDasharray="3.2 2.2"
      />
      <circle cx="9.6" cy="16.4" r="1.7" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1.6" />
      <path d="M9.6 18.1C9.6 19.6 11 20.5 12.8 20.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

function RedoSvg(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M15.5 5.5L19.5 9.3L15.5 13.1"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18.8 9.3H10.4C7.14 9.3 4.5 11.85 4.5 15C4.5 17.6 6.3 19.2 9.2 19.5"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ResetSvg(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4.8 11.5C5.1 7.4 8.5 4.2 12.7 4.2C17.1 4.2 20.6 7.7 20.6 12C20.6 16.3 17.1 19.8 12.7 19.8C9.8 19.8 7.3 18.3 5.9 16"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
      />
      <path
        d="M4.2 7.4V11.8H8.6"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ClearSvg(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r="8.2"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeDasharray="3.2 2.4"
      />
      <path d="M9.2 9.2L14.8 14.8M14.8 9.2L9.2 14.8" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
    </svg>
  )
}

function EyeSvg(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M2.6 12C4.5 7.6 8 5.4 12 5.4C16 5.4 19.5 7.6 21.4 12C19.5 16.4 16 18.6 12 18.6C8 18.6 4.5 16.4 2.6 12Z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}
