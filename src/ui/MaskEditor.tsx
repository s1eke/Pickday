// 交互式抠图修补器：双指缩放平移、单指柔和画笔擦除/恢复（带悬浮放大镜）、连通区块一键点选增删
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { JSX, PointerEvent as RPointerEvent } from 'react'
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
  /** Called with a new Float32Array (length = maskW * maskH) when user taps 完成 */
  onApply: (editedMask: Float32Array, updatedBlobs?: MaskBlobItem[]) => void
  onCancel: () => void
}

type ToolMode = 'erase' | 'restore' | 'blob'
type ViewMode = 'compare' | 'outline'

interface Pt {
  x: number
  y: number
}

interface HistoryEntry {
  mask: Uint8Array
  blobSelected: boolean[]
}

interface BlobCentroid {
  cx: number
  cy: number
}

const MAX_HISTORY = 15
const MIN_BRUSH_PX = 6
const MAX_BRUSH_PX = 44
const BRUSH_PRESETS: { label: string; px: number; dot: number }[] = [
  { label: '细', px: 10, dot: 5 },
  { label: '中', px: 22, dot: 8 },
  { label: '粗', px: 38, dot: 12 },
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

function packMaskToU8(src: Float32Array): Uint8Array {
  const out = new Uint8Array(src.length)
  for (let i = 0; i < src.length; i++) {
    const v = src[i]
    out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255)
  }
  return out
}

function unpackU8ToMask(src: Uint8Array, dst: Float32Array) {
  const n = Math.min(src.length, dst.length)
  for (let i = 0; i < n; i++) dst[i] = src[i] / 255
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

/** 构造一张斜纹切割垫图案，叠在被裁掉的背景上，无论亮底还是暗底都能看清原图细节与裁切边界 */
function createCraftStripePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = makeOffscreen(16, 16)
  const tctx = tile.getContext('2d')
  if (!tctx) return null
  tctx.clearRect(0, 0, 16, 16)
  tctx.strokeStyle = 'rgba(255, 248, 238, 0.19)'
  tctx.lineWidth = 2
  tctx.beginPath()
  tctx.moveTo(-4, 12)
  tctx.lineTo(12, -4)
  tctx.moveTo(0, 16)
  tctx.lineTo(16, 0)
  tctx.moveTo(4, 20)
  tctx.lineTo(20, 4)
  tctx.stroke()

  tctx.strokeStyle = 'rgba(54, 34, 20, 0.16)'
  tctx.lineWidth = 1.5
  tctx.beginPath()
  tctx.moveTo(-4, 20)
  tctx.lineTo(20, -4)
  tctx.moveTo(4, 28)
  tctx.lineTo(28, 4)
  tctx.moveTo(-12, 12)
  tctx.lineTo(12, -12)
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

export function MaskEditor({
  photo,
  initialMask,
  maskW,
  maskH,
  blobs,
  onApply,
  onCancel,
}: MaskEditorProps): JSX.Element {
  const [closing, close] = useClosing(onCancel, 190)
  useBack(close)

  const safeW = Math.max(1, Math.round(maskW))
  const safeH = Math.max(1, Math.round(maskH))
  const maskLen = safeW * safeH

  // 过滤出像素长度合法的候选连通块
  const validBlobs = useMemo(() => {
    if (!blobs || blobs.length === 0) return []
    return blobs.filter((b) => b.pixels && b.pixels.length === maskLen)
  }, [blobs, maskLen])
  const hasMultiBlobs = validBlobs.length >= 2

  // 预计算每个连通块的真实像素质心（比外接框中心更准，能避开 L 形或空心区域）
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

  // 初始蒙版备份（深拷贝一份，重置时恢复精确浮点 alpha，绝不改动外部传入数组）
  const initialMaskCopy = useMemo(() => {
    const copy = new Float32Array(maskLen)
    const n = Math.min(initialMask.length, maskLen)
    for (let i = 0; i < n; i++) copy[i] = clamp(initialMask[i], 0, 1)
    return copy
  }, [initialMask, maskLen])

  const initialBlobFlags = useMemo(() => validBlobs.map((b) => Boolean(b.selected)), [validBlobs])

  // UI 状态
  const [tool, setTool] = useState<ToolMode>('erase')
  const [viewMode, setViewMode] = useState<ViewMode>('compare')
  const [brushPx, setBrushPx] = useState<number>(22)
  const [peeking, setPeeking] = useState(false)
  const [blobFlags, setBlobFlags] = useState<boolean[]>(() => [...initialBlobFlags])
  const [undoCount, setUndoCount] = useState(0)
  const [redoCount, setRedoCount] = useState(0)
  const [hasForeground, setHasForeground] = useState(() => {
    for (let i = 0; i < initialMaskCopy.length; i++) if (initialMaskCopy[i] > 0.05) return true
    return false
  })
  const [zoomPct, setZoomPct] = useState(100)
  const [bannerTip, setBannerTip] = useState<string | null>('双指缩放平移 · 单指涂抹修补细节')

  // 核心可变数据引用（避免 60fps 涂抹时频繁触发 React 整树重渲染）
  const workingMaskRef = useRef<Float32Array>(new Float32Array(initialMaskCopy))
  const blobFlagsRef = useRef<boolean[]>([...initialBlobFlags])
  const undoStackRef = useRef<HistoryEntry[]>([])
  const redoStackRef = useRef<HistoryEntry[]>([])

  // 视图几何与相机变换
  const stageWrapRef = useRef<HTMLDivElement>(null)
  const stageCanvasRef = useRef<HTMLCanvasElement>(null)
  const loupeWrapRef = useRef<HTMLDivElement>(null)
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null)
  const stageSizeRef = useRef<{ w: number; h: number }>({ w: 340, h: 420 })
  const camRef = useRef<{ zoom: number; panX: number; panY: number }>({ zoom: 1, panX: 0, panY: 0 })

  // 离屏渲染缓存层（GPU 加速合成，涂抹时只刷脏矩形）
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const maskImgDataRef = useRef<ImageData | null>(null)
  const dimPhotoCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const fgCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const rimCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const rimPadRef = useRef<{ padX: number; padY: number; scale: number }>({ padX: 0, padY: 0, scale: 1 })
  const gridPatternCanvasRef = useRef<HTMLCanvasElement | null>(null)

  // 笔刷单笔累积权重缓存（保证慢画/快画边缘羽化完全均匀，同时支持双指误触瞬时回滚）
  const strokeBaseU8Ref = useRef<Uint8Array | null>(null)
  const strokeBaseBlobsRef = useRef<boolean[] | null>(null)
  const strokeWeightRef = useRef<Uint8Array>(new Uint8Array(maskLen))

  // 指针与多指手势状态机
  const ptrsRef = useRef<Map<number, Pt>>(new Map())
  const activeCursorRef = useRef<{ sx: number; sy: number; visible: boolean }>({ sx: 0, sy: 0, visible: false })
  const blobBadgeRectsRef = useRef<{ idx: number; x: number; y: number; w: number; h: number }[]>([])
  const gestureRef = useRef<
    | null
    | {
        kind: 'brush'
        pointerId: number
        startedAt: number
        startScreen: Pt
        pathScreenLen: number
        committedInk: boolean
        mutated: boolean
        ptsMask: Pt[]
        drawnSegs: number
      }
    | {
        kind: 'blob-tap'
        pointerId: number
        startScreen: Pt
        startPanX: number
        startPanY: number
        moved: boolean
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

  // 最新只读状态同步到 ref 供 rAF 画布渲染读取
  const stateSnapRef = useRef({ tool, viewMode, brushPx, peeking })
  stateSnapRef.current = { tool, viewMode, brushPx, peeking }

  const showTempTip = useCallback((msg: string, ms = 1900) => {
    setBannerTip(msg)
    if (tipTimerRef.current) clearTimeout(tipTimerRef.current)
    tipTimerRef.current = setTimeout(() => {
      setBannerTip(null)
      tipTimerRef.current = null
    }, ms)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => setBannerTip(null), 3200)
    return () => {
      clearTimeout(t)
      if (tipTimerRef.current) clearTimeout(tipTimerRef.current)
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  // 计算原图在当前舞台里的自适应位置与缩放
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

  // 计算当前画笔在屏幕与蒙版坐标系中的半径（放大画面时画笔自动在图像空间变精细）
  const getBrushRadii = useCallback(
    (dispW: number, dispH: number, zoom: number, curBrushPx: number) => {
      const screenRadius = curBrushPx * Math.pow(zoom, 0.14)
      const rx = Math.max(0.95, screenRadius / (dispW / safeW))
      const ry = Math.max(0.95, screenRadius / (dispH / safeH))
      const actualScreenR = rx * (dispW / safeW)
      return { rx, ry, actualScreenR }
    },
    [safeW, safeH],
  )

  // 把 workingMask 的脏区域同步到离屏 maskCanvas + fgCanvas + rimCanvas
  const syncCompositeLayers = useCallback(
    (dirty?: { x0: number; y0: number; x1: number; y1: number }) => {
      const maskCanvas = maskCanvasRef.current
      const maskImgData = maskImgDataRef.current
      const fgCanvas = fgCanvasRef.current
      if (!maskCanvas || !maskImgData || !fgCanvas) return

      const mctx = maskCanvas.getContext('2d')!
      const data = maskImgData.data
      const mask = workingMaskRef.current

      const x0 = dirty ? clamp(Math.floor(dirty.x0), 0, safeW - 1) : 0
      const y0 = dirty ? clamp(Math.floor(dirty.y0), 0, safeH - 1) : 0
      const x1 = dirty ? clamp(Math.ceil(dirty.x1), 0, safeW - 1) : safeW - 1
      const y1 = dirty ? clamp(Math.ceil(dirty.y1), 0, safeH - 1) : safeH - 1

      if (x1 >= x0 && y1 >= y0) {
        for (let y = y0; y <= y1; y++) {
          let idx = y * safeW + x0
          for (let x = x0; x <= x1; x++, idx++) {
            const v = mask[idx]
            const p = idx * 4
            data[p] = 255
            data[p + 1] = 255
            data[p + 2] = 255
            data[p + 3] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0
          }
        }
        mctx.putImageData(maskImgData, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1)
      }

      // GPU 合成高清前景图层
      const fctx = fgCanvas.getContext('2d')!
      fctx.globalCompositeOperation = 'source-over'
      fctx.clearRect(0, 0, fgCanvas.width, fgCanvas.height)
      fctx.imageSmoothingEnabled = true
      fctx.imageSmoothingQuality = 'high'
      fctx.drawImage(photo, 0, 0, fgCanvas.width, fgCanvas.height)
      fctx.globalCompositeOperation = 'destination-in'
      fctx.drawImage(maskCanvas, 0, 0, fgCanvas.width, fgCanvas.height)
      fctx.globalCompositeOperation = 'source-over'

      // 生成边缘轮廓 / 白边贴纸底板（在轻量中分辨率层上盖印，保证 60fps 丝滑实时更新）
      const rimCanvas = rimCanvasRef.current
      if (rimCanvas) {
        const { padX, padY, scale } = rimPadRef.current
        const innerW = photo.width * scale
        const innerH = photo.height * scale
        const rctx = rimCanvas.getContext('2d')!
        rctx.globalCompositeOperation = 'source-over'
        rctx.clearRect(0, 0, rimCanvas.width, rimCanvas.height)
        rctx.imageSmoothingEnabled = true
        rctx.imageSmoothingQuality = 'high'

        const isOutline = stateSnapRef.current.viewMode === 'outline'
        const r = isOutline
          ? Math.max(4, Math.round(Math.max(innerW, innerH) * 0.022))
          : 1.6
        const steps = isOutline ? 22 : 10
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2
          rctx.drawImage(fgCanvas, padX + Math.cos(a) * r, padY + Math.sin(a) * r, innerW, innerH)
        }
        if (isOutline) {
          rctx.drawImage(fgCanvas, padX, padY, innerW, innerH)
          rctx.drawImage(fgCanvas, padX, padY, innerW, innerH)
        }
        rctx.globalCompositeOperation = 'source-in'
        rctx.fillStyle = isOutline ? '#ffffff' : 'rgba(255, 236, 185, 0.92)'
        rctx.fillRect(0, 0, rimCanvas.width, rimCanvas.height)
        rctx.globalCompositeOperation = 'source-over'
      }
    },
    [photo, safeW, safeH],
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

  // 绘制主舞台画布 + 放大镜画布
  const renderNow = useCallback(() => {
    rafRef.current = 0
    const canvas = stageCanvasRef.current
    const dimCanvas = dimPhotoCanvasRef.current
    const fgCanvas = fgCanvasRef.current
    const rimCanvas = rimCanvasRef.current
    if (!canvas || !dimCanvas || !fgCanvas) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    const { sw, sh, pw, ph, dispW, dispH, ox, oy, zoom } = getLayout()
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

    const { tool: curTool, viewMode: curView, brushPx: curBrushPx, peeking: isPeeking } = stateSnapRef.current

    // 绘制场景到给定上下文（供主画布与悬浮放大镜复用同一套视觉）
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
          g.shadowColor = 'rgba(70, 44, 22, 0.16)'
          g.shadowBlur = 16
          g.shadowOffsetY = 4
          g.fillStyle = '#efe3d2'
          g.fillRect(dx, dy, dw, dh)
          g.restore()
        }
        // 1. 暖色半透明压暗 + 切割垫斜纹底图（让被裁掉的原图细节清晰可见）
        g.drawImage(dimCanvas, dx, dy, dw, dh)

        // 2. 柔和暖奶油色剪影描边，亮底/暗底都能一眼分辨裁切边界
        if (rimCanvas) {
          const { padX, padY, scale } = rimPadRef.current
          const kx = dw / (pw * scale)
          const ky = dh / (ph * scale)
          g.drawImage(
            rimCanvas,
            dx - padX * kx,
            dy - padY * ky,
            rimCanvas.width * kx,
            rimCanvas.height * ky,
          )
        }

        // 3. 保留的明亮主体原图
        g.drawImage(fgCanvas, dx, dy, dw, dh)
      } else {
        // 预览白边贴纸模式
        if (inLoupe && gridPatternCanvasRef.current) {
          const pat = g.createPattern(gridPatternCanvasRef.current, 'repeat')
          if (pat) {
            g.fillStyle = pat
            g.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)
          }
        }
        // 轻微展示极淡的原图幽灵底框，方便涂抹恢复时定位位置
        g.save()
        g.globalAlpha = inLoupe ? 0.16 : 0.08
        g.drawImage(photo, dx, dy, dw, dh)
        g.restore()

        if (rimCanvas) {
          const { padX, padY, scale } = rimPadRef.current
          const kx = dw / (pw * scale)
          const ky = dh / (ph * scale)
          g.save()
          g.shadowColor = 'rgba(80, 50, 20, 0.25)'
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
          // 再叠一层白边让贴纸轮廓更扎实
          g.drawImage(
            rimCanvas,
            dx - padX * kx,
            dy - padY * ky,
            rimCanvas.width * kx,
            rimCanvas.height * ky,
          )
        }
        g.drawImage(fgCanvas, dx, dy, dw, dh)
      }
    }

    drawScene(ctx, ox, oy, dispW, dispH, false)

    // 区块点选模式：在画面上绘制连通块的虚线框与点选徽章
    blobBadgeRectsRef.current = []
    if (curTool === 'blob' && hasMultiBlobs && !isPeeking) {
      const flags = blobFlagsRef.current
      const placedCenters: Pt[] = []
      validBlobs.forEach((b, idx) => {
        const sel = flags[idx]
        const bx = ox + (b.box.x / safeW) * dispW
        const by = oy + (b.box.y / safeH) * dispH
        const bw = Math.max(14, (b.box.w / safeW) * dispW)
        const bh = Math.max(14, (b.box.h / safeH) * dispH)

        ctx.save()
        ctx.strokeStyle = sel ? 'rgba(229, 143, 107, 0.92)' : 'rgba(255, 250, 242, 0.88)'
        ctx.lineWidth = sel ? 2 : 1.6
        ctx.setLineDash(sel ? [6, 4] : [4, 4])
        traceRoundRect(ctx, bx, by, bw, bh, 8)
        ctx.stroke()
        ctx.restore()

        // 质心徽章（防重叠轻推）
        const c = blobCentroids[idx]
        let cx = ox + (c.cx / safeW) * dispW
        let cy = oy + (c.cy / safeH) * dispH
        for (const prev of placedCenters) {
          if (Math.hypot(cx - prev.x, cy - prev.y) < 34) {
            cy += 28
          }
        }
        cx = clamp(cx, 36, sw - 36)
        cy = clamp(cy, 52, sh - 22)
        placedCenters.push({ x: cx, y: cy })

        const label = sel ? `✓ #${idx + 1}` : `+ #${idx + 1}`
        ctx.save()
        ctx.font = '700 11.5px system-ui, -apple-system, sans-serif'
        const tw = ctx.measureText(label).width
        const pwPill = tw + 14
        const phPill = 22
        const px = cx - pwPill * 0.5
        const py = cy - phPill * 0.5

        ctx.shadowColor = 'rgba(50, 30, 15, 0.24)'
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

    // 单指涂抹时：绘制画笔光标圆环 + 悬浮放大镜内容
    const cur = activeCursorRef.current
    if (cur.visible && curTool !== 'blob' && !isPeeking) {
      const { actualScreenR } = getBrushRadii(dispW, dispH, zoom, curBrushPx)
      const ringColor = curTool === 'erase' ? '#e0644c' : '#43a08c'

      // 画面接触点双层高对比度圆环
      ctx.save()
      ctx.beginPath()
      ctx.arc(cur.sx, cur.sy, actualScreenR, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(255, 250, 242, 0.95)'
      ctx.lineWidth = 2.6
      ctx.stroke()
      ctx.strokeStyle = ringColor
      ctx.lineWidth = 1.6
      ctx.setLineDash([4, 3])
      ctx.stroke()
      ctx.restore()

      // 悬浮放大镜实时渲染（放大 2.5 倍，让拇指挡住的杯柄/猫耳边缘一清二楚）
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
        lctx.fillStyle = curView === 'outline' ? '#fffaf2' : '#f3e7d6'
        lctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)
        lctx.imageSmoothingEnabled = true
        lctx.imageSmoothingQuality = 'high'

        const lDispW = dispW * LOUPE_MAG
        const lDispH = dispH * LOUPE_MAG
        const lox = LOUPE_SIZE * 0.5 - (cur.sx - ox) * LOUPE_MAG
        const loy = LOUPE_SIZE * 0.5 - (cur.sy - oy) * LOUPE_MAG
        drawScene(lctx, lox, loy, lDispW, lDispH, true)

        // 放大镜中心精确画笔准星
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

        // 中心微十字准星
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
  }, [blobCentroids, getBrushRadii, getLayout, hasMultiBlobs, photo, safeH, safeW, validBlobs])

  const scheduleRender = useCallback(() => {
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(renderNow)
    }
  }, [renderNow])

  // 初始化所有离屏画布层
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
    camRef.current = { zoom: 1, panX: 0, panY: 0 }
    setZoomPct(100)

    const pw = Math.max(1, photo.width)
    const ph = Math.max(1, photo.height)

    // 1. 压暗暖色斜纹原图层
    const dimC = makeOffscreen(pw, ph)
    const dctx = dimC.getContext('2d')!
    dctx.imageSmoothingEnabled = true
    dctx.imageSmoothingQuality = 'high'
    dctx.drawImage(photo, 0, 0, pw, ph)
    dctx.fillStyle = 'rgba(58, 38, 26, 0.50)'
    dctx.fillRect(0, 0, pw, ph)
    dctx.fillStyle = 'rgba(229, 143, 107, 0.16)'
    dctx.fillRect(0, 0, pw, ph)
    const stripePat = createCraftStripePattern(dctx)
    if (stripePat) {
      dctx.fillStyle = stripePat
      dctx.fillRect(0, 0, pw, ph)
    }
    dimPhotoCanvasRef.current = dimC

    // 2. 放大镜白边预览用的暖米色方格纸纹理块
    const gridTile = makeOffscreen(20, 20)
    const gctx = gridTile.getContext('2d')!
    gctx.fillStyle = '#fffaf2'
    gctx.fillRect(0, 0, 20, 20)
    gctx.fillStyle = '#efe3d2'
    gctx.fillRect(0, 0, 20, 1)
    gctx.fillRect(0, 0, 1, 20)
    gridPatternCanvasRef.current = gridTile

    // 3. 蒙版离屏层与高清前景层
    const mCanvas = makeOffscreen(safeW, safeH)
    const mctx = mCanvas.getContext('2d')!
    maskCanvasRef.current = mCanvas
    maskImgDataRef.current = mctx.createImageData(safeW, safeH)
    fgCanvasRef.current = makeOffscreen(pw, ph)

    // 4. 轮廓 / 白边盖印层（长边 460，兼顾白边圆润度与 60fps 实时响应）
    const rimMax = 460
    const rimScale = Math.min(1, rimMax / Math.max(pw, ph))
    const padPx = Math.ceil(Math.max(pw * rimScale, ph * rimScale) * 0.04) + 6
    rimPadRef.current = { padX: padPx, padY: padPx, scale: rimScale }
    rimCanvasRef.current = makeOffscreen(pw * rimScale + padPx * 2, ph * rimScale + padPx * 2)

    syncCompositeLayers()
    refreshForegroundStatus()
    scheduleRender()
  }, [initialBlobFlags, initialMaskCopy, maskLen, photo, refreshForegroundStatus, safeH, safeW, scheduleRender, syncCompositeLayers])

  // 切换「对比背景 / 预览白边」时刷新边缘轮廓层
  useEffect(() => {
    syncCompositeLayers()
    scheduleRender()
  }, [viewMode, syncCompositeLayers, scheduleRender])

  useEffect(() => {
    scheduleRender()
  }, [tool, peeking, scheduleRender])

  // 监听舞台容器尺寸自适应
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

  // ---------- 历史栈操作 ----------
  const pushUndoSnapshot = useCallback((u8Mask: Uint8Array, flags: boolean[]) => {
    const stack = undoStackRef.current
    stack.push({ mask: u8Mask, blobSelected: [...flags] })
    if (stack.length > MAX_HISTORY) stack.shift()
    redoStackRef.current = []
    setUndoCount(stack.length)
    setRedoCount(0)
  }, [])

  const handleUndo = useCallback(() => {
    const stack = undoStackRef.current
    const prev = stack.pop()
    if (!prev) return
    redoStackRef.current.push({
      mask: packMaskToU8(workingMaskRef.current),
      blobSelected: [...blobFlagsRef.current],
    })
    unpackU8ToMask(prev.mask, workingMaskRef.current)
    blobFlagsRef.current = [...prev.blobSelected]
    setBlobFlags([...prev.blobSelected])
    setUndoCount(stack.length)
    setRedoCount(redoStackRef.current.length)
    syncCompositeLayers()
    refreshForegroundStatus()
    scheduleRender()
  }, [refreshForegroundStatus, scheduleRender, syncCompositeLayers])

  const handleRedo = useCallback(() => {
    const rstack = redoStackRef.current
    const next = rstack.pop()
    if (!next) return
    undoStackRef.current.push({
      mask: packMaskToU8(workingMaskRef.current),
      blobSelected: [...blobFlagsRef.current],
    })
    unpackU8ToMask(next.mask, workingMaskRef.current)
    blobFlagsRef.current = [...next.blobSelected]
    setBlobFlags([...next.blobSelected])
    setUndoCount(undoStackRef.current.length)
    setRedoCount(rstack.length)
    syncCompositeLayers()
    refreshForegroundStatus()
    scheduleRender()
  }, [refreshForegroundStatus, scheduleRender, syncCompositeLayers])

  const handleReset = useCallback(() => {
    pushUndoSnapshot(packMaskToU8(workingMaskRef.current), blobFlagsRef.current)
    workingMaskRef.current.set(initialMaskCopy)
    blobFlagsRef.current = [...initialBlobFlags]
    setBlobFlags([...initialBlobFlags])
    syncCompositeLayers()
    refreshForegroundStatus()
    scheduleRender()
    showTempTip('已恢复初始抠图结果')
  }, [initialBlobFlags, initialMaskCopy, pushUndoSnapshot, refreshForegroundStatus, scheduleRender, showTempTip, syncCompositeLayers])

  const handleClearAll = useCallback(() => {
    pushUndoSnapshot(packMaskToU8(workingMaskRef.current), blobFlagsRef.current)
    workingMaskRef.current.fill(0)
    const cleared = blobFlagsRef.current.map(() => false)
    blobFlagsRef.current = cleared
    setBlobFlags(cleared)
    setTool('restore')
    syncCompositeLayers()
    refreshForegroundStatus()
    scheduleRender()
    showTempTip('已清空，涂抹想要保留的主体即可')
  }, [pushUndoSnapshot, refreshForegroundStatus, scheduleRender, showTempTip, syncCompositeLayers])

  const resetZoom = useCallback(() => {
    camRef.current = { zoom: 1, panX: 0, panY: 0 }
    setZoomPct(100)
    scheduleRender()
  }, [scheduleRender])

  // ---------- 区块点选切换逻辑（同时支持保留其他手动笔触） ----------
  const toggleBlobAt = useCallback(
    (idx: number) => {
      const target = validBlobs[idx]
      if (!target) return

      pushUndoSnapshot(packMaskToU8(workingMaskRef.current), blobFlagsRef.current)
      const nextSelected = !blobFlagsRef.current[idx]
      const nextFlags = [...blobFlagsRef.current]
      nextFlags[idx] = nextSelected
      blobFlagsRef.current = nextFlags
      setBlobFlags(nextFlags)

      const mask = workingMaskRef.current
      const px = target.pixels

      // 计算其他仍被选中的连通块合集，防止擦除边缘羽化时误伤相邻已选区块
      const otherSelected = new Uint8Array(maskLen)
      validBlobs.forEach((ob, oIdx) => {
        if (oIdx !== idx && nextFlags[oIdx]) {
          const opx = ob.pixels
          for (let i = 0; i < maskLen; i++) if (opx[i]) otherSelected[i] = 1
        }
      })

      let dirtyX0 = Math.max(0, target.box.x - 2)
      let dirtyY0 = Math.max(0, target.box.y - 2)
      let dirtyX1 = Math.min(safeW - 1, target.box.x + target.box.w + 2)
      let dirtyY1 = Math.min(safeH - 1, target.box.y + target.box.h + 2)
      if (dirtyX1 < dirtyX0 || dirtyY1 < dirtyY0) {
        dirtyX0 = 0
        dirtyY0 = 0
        dirtyX1 = safeW - 1
        dirtyY1 = safeH - 1
      }

      if (!nextSelected) {
        // 去除该连通块，同时清理其外扩 1px 的半透明残边
        for (let y = dirtyY0; y <= dirtyY1; y++) {
          for (let x = dirtyX0; x <= dirtyX1; x++) {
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
        // 恢复该连通块：若 initialMask 里有该区域的原始软边置信度则优先复用，否则由 pixels 生成柔和羽化边缘
        let sumInit = 0
        let cnt = 0
        for (let y = dirtyY0; y <= dirtyY1; y++) {
          for (let x = dirtyX0; x <= dirtyX1; x++) {
            const i = y * safeW + x
            if (px[i]) {
              sumInit += initialMaskCopy[i]
              cnt++
            }
          }
        }
        const hasSoftInit = cnt > 0 && sumInit / cnt > 0.45

        for (let y = dirtyY0; y <= dirtyY1; y++) {
          for (let x = dirtyX0; x <= dirtyX1; x++) {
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

      syncCompositeLayers({ x0: dirtyX0, y0: dirtyY0, x1: dirtyX1, y1: dirtyY1 })
      refreshForegroundStatus()
      scheduleRender()
      showTempTip(nextSelected ? `已保留区块 #${idx + 1}` : `已去除区块 #${idx + 1}`, 1300)
    },
    [
      initialMaskCopy,
      maskLen,
      pushUndoSnapshot,
      refreshForegroundStatus,
      safeH,
      safeW,
      scheduleRender,
      showTempTip,
      syncCompositeLayers,
      validBlobs,
    ],
  )

  // ---------- 柔和羽化画笔盖印与样条插值 ----------
  const stampBrushAt = useCallback(
    (
      mx: number,
      my: number,
      rx: number,
      ry: number,
      mode: 'erase' | 'restore',
      dirtyOut: { x0: number; y0: number; x1: number; y1: number },
    ): boolean => {
      const baseU8 = strokeBaseU8Ref.current
      if (!baseU8) return false
      const weights = strokeWeightRef.current
      const mask = workingMaskRef.current

      const x0 = clamp(Math.floor(mx - rx - 1), 0, safeW - 1)
      const x1 = clamp(Math.ceil(mx + rx + 1), 0, safeW - 1)
      const y0 = clamp(Math.floor(my - ry - 1), 0, safeH - 1)
      const y1 = clamp(Math.ceil(my + ry + 1), 0, safeH - 1)

      const invRx = 1 / Math.max(0.5, rx)
      const invRy = 1 / Math.max(0.5, ry)
      const innerCore = 0.56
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
          let w = 1
          if (d > innerCore) {
            const t = clamp((1 - d) * invFeatherSpan, 0, 1)
            w = t * t * (3 - 2 * t) // smoothstep 羽化边缘
          }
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

  const stampSegment = useCallback(
    (
      a: Pt,
      b: Pt,
      rx: number,
      ry: number,
      mode: 'erase' | 'restore',
      dirtyOut: { x0: number; y0: number; x1: number; y1: number },
    ): boolean => {
      const dist = Math.hypot((b.x - a.x) / rx, (b.y - a.y) / ry)
      const steps = Math.max(1, Math.ceil(dist / 0.24))
      let anyChanged = false
      for (let s = 0; s <= steps; s++) {
        const t = s / steps
        if (stampBrushAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, rx, ry, mode, dirtyOut)) {
          anyChanged = true
        }
      }
      return anyChanged
    },
    [stampBrushAt],
  )

  const stampSplineTail = useCallback(
    (
      pts: Pt[],
      fromSeg: number,
      flushLast: boolean,
      rx: number,
      ry: number,
      mode: 'erase' | 'restore',
    ): { nextSeg: number; mutated: boolean } => {
      const dirty = { x0: safeW, y0: safeH, x1: -1, y1: -1 }
      let mutated = false
      let seg = fromSeg

      if (pts.length === 1 && flushLast && seg === 0) {
        mutated = stampBrushAt(pts[0].x, pts[0].y, rx, ry, mode, dirty)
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
            if (stampSegment(prev, cur, rx, ry, mode, dirty)) mutated = true
            prev = cur
          }
          seg++
        }
      }

      if (dirty.x1 >= dirty.x0) {
        syncCompositeLayers(dirty)
        scheduleRender()
      }
      return { nextSeg: seg, mutated }
    },
    [safeH, safeW, scheduleRender, stampBrushAt, stampSegment, syncCompositeLayers],
  )

  // 更新悬浮放大镜在舞台内的防遮挡位置（直接操作 DOM 合成层，涂抹期间零 React 重渲染）
  const updateLoupePosition = useCallback((sx: number, sy: number, visible: boolean) => {
    activeCursorRef.current = { sx, sy, visible }
    const el = loupeWrapRef.current
    if (!el) return
    const showNow = visible && stateSnapRef.current.tool !== 'blob' && !stateSnapRef.current.peeking
    if (!showNow) {
      el.classList.remove('shown')
      return
    }
    const { w: sw, h: sh } = stageSizeRef.current
    const half = LOUPE_SIZE * 0.5 + 8
    let lx = clamp(sx, half, sw - half)
    let ly = sy - 96
    if (ly < half + 36) {
      // 手指靠近舞台顶部时，把放大镜优雅地闪避到手指左/右斜下方，绝不挡住视线
      ly = clamp(sy + 86, half + 36, sh - half)
      lx = sx > sw * 0.5 ? clamp(sx - 68, half, sw - half) : clamp(sx + 68, half, sw - half)
    }
    el.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`
    el.classList.add('shown')
  }, [])

  // ---------- 舞台指针事件（双指缩放平移 + 单指防误触涂抹 / 区块点选） ----------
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

    // 第二根手指落下：切换成双指缩放平移；若刚才第一根手指只是刚落下的瞬时微移，立刻回滚掉误触墨迹
    if (ptrsRef.current.size >= 2) {
      const curGest = gestureRef.current
      if (curGest?.kind === 'brush') {
        const elapsed = performance.now() - curGest.startedAt
        if (curGest.mutated && (elapsed < 200 || curGest.pathScreenLen < 28) && strokeBaseU8Ref.current) {
          unpackU8ToMask(strokeBaseU8Ref.current, workingMaskRef.current)
          syncCompositeLayers()
        } else if (curGest.mutated && strokeBaseU8Ref.current && strokeBaseBlobsRef.current) {
          pushUndoSnapshot(strokeBaseU8Ref.current, strokeBaseBlobsRef.current)
          refreshForegroundStatus()
        }
        strokeBaseU8Ref.current = null
        strokeBaseBlobsRef.current = null
      }
      beginPinchFromPointers()
      return
    }

    if (tool === 'blob') {
      gestureRef.current = {
        kind: 'blob-tap',
        pointerId: e.pointerId,
        startScreen: sp,
        startPanX: camRef.current.panX,
        startPanY: camRef.current.panY,
        moved: false,
      }
      return
    }

    // 涂抹模式：保存当前笔触前快照并清零单笔权重累积表
    strokeBaseU8Ref.current = packMaskToU8(workingMaskRef.current)
    strokeBaseBlobsRef.current = [...blobFlagsRef.current]
    strokeWeightRef.current.fill(0)
    const mp = screenToMaskPt(sp)
    gestureRef.current = {
      kind: 'brush',
      pointerId: e.pointerId,
      startedAt: performance.now(),
      startScreen: sp,
      pathScreenLen: 0,
      committedInk: false,
      mutated: false,
      ptsMask: [mp],
      drawnSegs: 0,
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

    if (g.kind === 'blob-tap' && g.pointerId === e.pointerId) {
      const dx = sp.x - g.startScreen.x
      const dy = sp.y - g.startScreen.y
      if (!g.moved && Math.hypot(dx, dy) > 7) g.moved = true
      if (g.moved && camRef.current.zoom > 1.01) {
        const clamped = clampPan(g.startPanX + dx, g.startPanY + dy, camRef.current.zoom)
        camRef.current = { ...camRef.current, panX: clamped.panX, panY: clamped.panY }
        scheduleRender()
      }
      return
    }

    if (g.kind === 'brush' && g.pointerId === e.pointerId && (tool === 'erase' || tool === 'restore')) {
      g.pathScreenLen += Math.hypot(sp.x - prevSp.x, sp.y - prevSp.y)
      updateLoupePosition(sp.x, sp.y, true)

      // 超过 3.5px 移动防抖门槛后再真正落墨，彻底杜绝双指捏合前第一指微颤留下杂点
      if (!g.committedInk && g.pathScreenLen < 3.5) {
        scheduleRender()
        return
      }
      g.committedInk = true

      const { dispW, dispH, zoom } = getLayout()
      const { rx, ry } = getBrushRadii(dispW, dispH, zoom, brushPx)

      // 读取高刷屏幕合并指针采样点，配合 Catmull-Rom 样条平滑连接
      const coalesced =
        typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : null
      if (coalesced && coalesced.length > 1) {
        for (const ce of coalesced) {
          const csp = screenPointFromEvent(ce.clientX, ce.clientY)
          const cmp = screenToMaskPt(csp)
          const last = g.ptsMask[g.ptsMask.length - 1]
          if (Math.hypot(cmp.x - last.x, cmp.y - last.y) >= 0.25) {
            g.ptsMask.push(cmp)
          }
        }
      } else {
        const mp = screenToMaskPt(sp)
        const last = g.ptsMask[g.ptsMask.length - 1]
        if (Math.hypot(mp.x - last.x, mp.y - last.y) >= 0.25) {
          g.ptsMask.push(mp)
        }
      }

      const res = stampSplineTail(g.ptsMask, g.drawnSegs, false, rx, ry, tool)
      g.drawnSegs = res.nextSeg
      if (res.mutated) g.mutated = true
      scheduleRender()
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
      // 双指松开一指后平滑停住，不立刻把剩下的手指当成画笔乱画
      gestureRef.current = null
      updateLoupePosition(0, 0, false)
      scheduleRender()
      return
    }

    gestureRef.current = null
    updateLoupePosition(0, 0, false)

    if (!g) {
      scheduleRender()
      return
    }

    if (g.kind === 'blob-tap' && !cancelled && !g.moved) {
      // 1. 先检查是否点中了某个连通块的悬浮徽章
      for (let k = blobBadgeRectsRef.current.length - 1; k >= 0; k--) {
        const br = blobBadgeRectsRef.current[k]
        if (sp.x >= br.x && sp.x <= br.x + br.w && sp.y >= br.y && sp.y <= br.y + br.h) {
          toggleBlobAt(br.idx)
          return
        }
      }
      // 2. 再检查像素命中（带 6px 容差半径，细小勺子也能轻松点中）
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
        let bestD2 = 49 // 7px 搜索半径
        for (let dy = -7; dy <= 7; dy++) {
          const yy = py + dy
          if (yy < 0 || yy >= safeH) continue
          for (let dx = -7; dx <= 7; dx++) {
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
      } else {
        showTempTip('点选虚线框内的物体即可切换保留或去除', 1400)
      }
      return
    }

    if (g.kind === 'brush' && (tool === 'erase' || tool === 'restore')) {
      if (cancelled) {
        if (g.mutated && strokeBaseU8Ref.current) {
          unpackU8ToMask(strokeBaseU8Ref.current, workingMaskRef.current)
          syncCompositeLayers()
        }
      } else {
        // 把单点轻触或最后一小段样条收尾补齐
        const { dispW, dispH, zoom } = getLayout()
        const { rx, ry } = getBrushRadii(dispW, dispH, zoom, brushPx)
        const res = stampSplineTail(g.ptsMask, g.drawnSegs, true, rx, ry, tool)
        if (res.mutated) g.mutated = true

        if (g.mutated && strokeBaseU8Ref.current && strokeBaseBlobsRef.current) {
          pushUndoSnapshot(strokeBaseU8Ref.current, strokeBaseBlobsRef.current)
          refreshForegroundStatus()
          if (bannerTip) setBannerTip(null)
        }
      }
      strokeBaseU8Ref.current = null
      strokeBaseBlobsRef.current = null
      scheduleRender()
    }
  }

  // 桌面端滚轮 / 触控板非被动缩放监听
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

  // 完成提交：返回全新的 Float32Array 与更新后的连通块副本
  const handleApply = () => {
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

  const sliderPct = Math.round(((brushPx - MIN_BRUSH_PX) / (MAX_BRUSH_PX - MIN_BRUSH_PX)) * 100)

  return (
    <div className={'mask-editor' + (closing ? ' closing' : '')} role="dialog" aria-label="手动修边">
      <header className="topbar me-topbar">
        <button className="tb-btn" onClick={close}>
          取消
        </button>
        <div className="tb-title">修补抠图</div>
        <button className="tb-btn accent" disabled={!hasForeground} onClick={handleApply}>
          <Icon name="check" size={15} /> 完成
        </button>
      </header>

      <div
        ref={stageWrapRef}
        className={'me-stage-wrap' + (viewMode === 'outline' ? ' preview-outline' : '')}
      >
        {/* 舞台顶部模式切换与辅助胶囊 */}
        <div className="me-hud-top">
          <div className="me-view-pill" role="tablist" aria-label="背景预览模式">
            <button
              role="tab"
              aria-selected={viewMode === 'compare'}
              className={viewMode === 'compare' ? 'on' : ''}
              onClick={() => setViewMode('compare')}
            >
              对比背景
            </button>
            <button
              role="tab"
              aria-selected={viewMode === 'outline'}
              className={viewMode === 'outline' ? 'on' : ''}
              onClick={() => setViewMode('outline')}
            >
              预览白边
            </button>
          </div>

          <div className="me-hud-right">
            {zoomPct > 102 && (
              <button className="me-mini-pill" onClick={resetZoom} aria-label="还原缩放">
                {zoomPct}% · 还原
              </button>
            )}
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
          className={'me-canvas' + (tool === 'blob' ? ' blob-mode' : '')}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={(e) => finishStagePointer(e, false)}
          onPointerCancel={(e) => finishStagePointer(e, true)}
        />

        {/* 单指涂抹时的悬浮防遮挡放大镜（常驻 DOM，通过 shown 类切换，涂抹零重排） */}
        <div ref={loupeWrapRef} className="me-loupe" aria-hidden>
          <canvas ref={loupeCanvasRef} />
          <span className={'me-loupe-tag ' + tool}>{tool === 'erase' ? '擦除' : '恢复'}</span>
        </div>

        {bannerTip && <div className="me-stage-tip">{bannerTip}</div>}
        {!hasForeground && !bannerTip && (
          <div className="me-stage-tip">涂抹想要做成贴纸的画面区域，再点右上角完成</div>
        )}
      </div>

      {/* 底部手账风修边工具坞 */}
      <div className="me-dock">
        <div className="me-tool-seg" role="tablist" aria-label="修补工具">
          <button
            role="tab"
            aria-selected={tool === 'erase'}
            className={(tool === 'erase' ? 'on ' : '') + 'erase-tab'}
            onClick={() => setTool('erase')}
          >
            <EraserSvg /> 擦除
          </button>
          <button
            role="tab"
            aria-selected={tool === 'restore'}
            className={(tool === 'restore' ? 'on ' : '') + 'restore-tab'}
            onClick={() => setTool('restore')}
          >
            <BrushSvg /> 恢复
          </button>
          {hasMultiBlobs && (
            <button
              role="tab"
              aria-selected={tool === 'blob'}
              className={(tool === 'blob' ? 'on ' : '') + 'blob-tab'}
              onClick={() => {
                setTool('blob')
                showTempTip('轻点画面上的虚线区块或下方标签，一键保留/去除', 1800)
              }}
            >
              <BlobsSvg /> 区块 <span className="me-blob-count">{validBlobs.length}</span>
            </button>
          )}
        </div>

        <div className="me-subrow">
          {tool === 'blob' && hasMultiBlobs ? (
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
            <div className="me-brush-row">
              <div className="me-size-presets" role="group" aria-label="画笔粗细预设">
                {BRUSH_PRESETS.map((p) => {
                  const active = Math.abs(brushPx - p.px) <= 3
                  return (
                    <button
                      key={p.label}
                      className={'me-size-btn' + (active ? ' on' : '')}
                      onClick={() => setBrushPx(p.px)}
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
                  max={MAX_BRUSH_PX}
                  step={1}
                  value={brushPx}
                  style={cssVars({ '--pct': `${sliderPct}%` })}
                  aria-label="调整画笔大小"
                  onChange={(e) => setBrushPx(Number(e.target.value))}
                />
              </div>
            </div>
          )}
        </div>

        <div className="me-actions-row">
          <button className="me-act-btn" disabled={undoCount === 0} onClick={handleUndo} aria-label="撤销上一笔">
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
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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

function BlobsSvg(): JSX.Element {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="3.8"
        y="4.2"
        width="10.2"
        height="10.2"
        rx="3"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeDasharray="3 2.2"
      />
      <rect
        x="11.2"
        y="10.6"
        width="9"
        height="9"
        rx="2.8"
        fill="currentColor"
        fillOpacity="0.24"
        stroke="currentColor"
        strokeWidth="1.8"
      />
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
