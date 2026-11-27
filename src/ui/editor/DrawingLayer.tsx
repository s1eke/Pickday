// 自由手绘图层、整笔橡皮擦命中检测与手绘工具栏（支持置底 / 置顶层级）
import { useCallback, useRef, useState } from 'react'
import type { PointerEvent as RPointerEvent, RefObject } from 'react'
import { hapticLight } from '../../lib/haptics'
import { strokePathD } from '../../lib/render'
import { PAGE_H, PAGE_W, uid } from '../../lib/types'
import type { Page, StrokeItem } from '../../lib/types'
import { Icon } from '../icons'

export type DrawTool = 'pen' | 'highlighter' | 'eraser'
export type StrokeLayer = 'back' | 'front'

// 自由画笔暖色手账调色板（6色）
export const DRAW_COLORS = ['#4a382c', '#e58f6b', '#e06d66', '#f0b84c', '#63a995', '#7699c9'] as const
export const PEN_WIDTHS = [2.5, 4.8, 8.2] as const
export const HIGHLIGHTER_WIDTHS = [12, 18, 26] as const
export const WIDTH_DOT_PX = [6, 10, 14] as const

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round1 = (v: number) => Math.round(v * 10) / 10

/** 点 (px, py) 到线段 (ax, ay)-(bx, by) 的最短距离（逻辑坐标） */
export function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 1e-6) return Math.hypot(px - ax, py - ay)
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1)
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** 整笔橡皮擦命中检测：阈值 <= Math.max(12, stroke.width / 2 + 8)（逻辑 360×600 坐标） */
export function hitTestStroke(pt: [number, number], stroke: StrokeItem): boolean {
  const pts = stroke.points
  if (pts.length === 0) return false

  // 将逻辑点转换到笔画局部坐标系（兼容未来可能带平移/旋转/缩放的笔画）
  let lx = pt[0] - (stroke.x || 0)
  let ly = pt[1] - (stroke.y || 0)
  if (stroke.rot) {
    const rad = (-stroke.rot * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const rx = lx * cos - ly * sin
    const ry = lx * sin + ly * cos
    lx = rx
    ly = ry
  }
  const scale = stroke.scale || 1
  if (scale !== 1) {
    lx /= scale
    ly /= scale
  }

  const threshold = Math.max(12, stroke.width / 2 + 8) / Math.max(0.25, Math.abs(scale))
  if (pts.length === 1) {
    return Math.hypot(lx - pts[0][0], ly - pts[0][1]) <= threshold
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i]
    const [bx, by] = pts[i + 1]
    if (pointToSegmentDist(lx, ly, ax, ay, bx, by) <= threshold) return true
  }
  return false
}

export interface UseDrawingOptions {
  stageRef: RefObject<HTMLDivElement | null>
  pageRef: RefObject<Page | null>
  snapshot: () => void
  commit: (fn: (p: Page) => Page, record?: boolean) => void
  onEnter?: () => void
}

export function useDrawing({ stageRef, pageRef, snapshot, commit, onEnter }: UseDrawingOptions) {
  const [drawMode, setDrawMode] = useState(false)
  const [drawTool, setDrawTool] = useState<DrawTool>('pen')
  const [drawLayer, setDrawLayer] = useState<StrokeLayer>('front')
  const [drawColor, setDrawColor] = useState<string>(DRAW_COLORS[0])
  const [drawWidthIdx, setDrawWidthIdx] = useState<number>(1)
  const [draftPoints, setDraftPoints] = useState<[number, number][] | null>(null)
  const [eraserPos, setEraserPos] = useState<[number, number] | null>(null)

  const drawPtrId = useRef<number | null>(null)
  const draftPtsRef = useRef<[number, number][]>([])
  const prevEraserPtRef = useRef<[number, number] | null>(null)
  const erasedInGestureRef = useRef(false)

  const currentDrawWidth = (drawTool === 'highlighter' ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS)[drawWidthIdx]

  const toStagePoint = useCallback(
    (clientX: number, clientY: number): [number, number] | null => {
      const rect = stageRef.current?.getBoundingClientRect()
      if (!rect || rect.width === 0 || rect.height === 0) return null
      const x = clamp(((clientX - rect.left) / rect.width) * PAGE_W, 0, PAGE_W)
      const y = clamp(((clientY - rect.top) / rect.height) * PAGE_H, 0, PAGE_H)
      return [round1(x), round1(y)]
    },
    [stageRef],
  )

  const eraseAlong = useCallback(
    (from: [number, number] | null, to: [number, number]) => {
      const items = pageRef.current?.items
      if (!items || items.length === 0) return

      // 沿拖动路径做小步长采样，避免快速滑动跳过细笔画
      const samples: [number, number][] = []
      if (from) {
        const dist = Math.hypot(to[0] - from[0], to[1] - from[1])
        const steps = Math.max(1, Math.ceil(dist / 6))
        for (let i = 1; i <= steps; i++) {
          const t = i / steps
          samples.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t])
        }
      } else {
        samples.push(to)
      }

      const hitIds = new Set<string>()
      for (const it of items) {
        if (it.kind !== 'stroke') continue
        for (const s of samples) {
          if (hitTestStroke(s, it)) {
            hitIds.add(it.id)
            break
          }
        }
      }
      if (hitIds.size === 0) return

      if (!erasedInGestureRef.current) {
        snapshot()
        erasedInGestureRef.current = true
      }
      commit((p) => ({ ...p, items: p.items.filter((it) => !hitIds.has(it.id)) }), false)
      hapticLight()
    },
    [pageRef, snapshot, commit],
  )

  const onDrawDown = useCallback(
    (e: RPointerEvent<SVGSVGElement>) => {
      e.stopPropagation()
      if (drawPtrId.current !== null) return
      const pt = toStagePoint(e.clientX, e.clientY)
      if (!pt) return
      drawPtrId.current = e.pointerId
      e.currentTarget.setPointerCapture(e.pointerId)

      if (drawTool === 'eraser') {
        erasedInGestureRef.current = false
        prevEraserPtRef.current = pt
        setEraserPos(pt)
        eraseAlong(null, pt)
        return
      }

      draftPtsRef.current = [pt]
      setDraftPoints([pt])
    },
    [toStagePoint, drawTool, eraseAlong],
  )

  const onDrawMove = useCallback(
    (e: RPointerEvent<SVGSVGElement>) => {
      e.stopPropagation()
      if (drawPtrId.current !== e.pointerId) return
      const pt = toStagePoint(e.clientX, e.clientY)
      if (!pt) return

      if (drawTool === 'eraser') {
        const prev = prevEraserPtRef.current
        setEraserPos(pt)
        eraseAlong(prev, pt)
        prevEraserPtRef.current = pt
        return
      }

      const pts = draftPtsRef.current
      const last = pts[pts.length - 1]
      if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 2) return
      pts.push(pt)
      setDraftPoints([...pts])
    },
    [toStagePoint, drawTool, eraseAlong],
  )

  const finishDrawStroke = useCallback(
    (e: RPointerEvent<SVGSVGElement>) => {
      e.stopPropagation()
      if (drawPtrId.current !== e.pointerId) return
      drawPtrId.current = null

      if (drawTool === 'eraser') {
        prevEraserPtRef.current = null
        erasedInGestureRef.current = false
        setEraserPos(null)
        return
      }

      const pts = draftPtsRef.current
      draftPtsRef.current = []
      setDraftPoints(null)
      if (pts.length === 0) return

      const stroke: StrokeItem = {
        id: uid(),
        kind: 'stroke',
        x: 0,
        y: 0,
        rot: 0,
        scale: 1,
        points: pts,
        color: drawColor,
        width: currentDrawWidth,
        pen: drawTool,
        layer: drawLayer,
      }
      commit((p) => ({ ...p, items: [...p.items, stroke] }))
    },
    [drawTool, drawColor, currentDrawWidth, drawLayer, commit],
  )

  const resetDrawing = useCallback(() => {
    drawPtrId.current = null
    draftPtsRef.current = []
    prevEraserPtRef.current = null
    erasedInGestureRef.current = false
    setDraftPoints(null)
    setEraserPos(null)
    setDrawMode(false)
  }, [])

  const enterDrawMode = useCallback(() => {
    onEnter?.()
    setDrawMode(true)
    hapticLight()
  }, [onEnter])

  const exitDrawMode = useCallback(() => {
    resetDrawing()
    hapticLight()
  }, [resetDrawing])

  const undoLastStroke = useCallback(() => {
    const items = pageRef.current?.items
    if (!items) return
    let idx = -1
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].kind === 'stroke') {
        idx = i
        break
      }
    }
    if (idx < 0) return
    commit((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))
    hapticLight()
  }, [pageRef, commit])

  return {
    drawMode,
    drawTool,
    setDrawTool,
    drawLayer,
    setDrawLayer,
    drawColor,
    setDrawColor,
    drawWidthIdx,
    setDrawWidthIdx,
    currentDrawWidth,
    draftPoints,
    eraserPos,
    enterDrawMode,
    exitDrawMode,
    resetDrawing,
    undoLastStroke,
    onDrawDown,
    onDrawMove,
    finishDrawStroke,
  }
}

export function StrokeSvg({ stroke }: { stroke: StrokeItem }) {
  const hasTransform = stroke.x !== 0 || stroke.y !== 0 || stroke.rot !== 0 || stroke.scale !== 1
  return (
    <svg
      className="stroke-item"
      viewBox={`0 0 ${PAGE_W} ${PAGE_H}`}
      width={PAGE_W}
      height={PAGE_H}
      aria-hidden="true"
    >
      <g
        transform={
          hasTransform ? `translate(${stroke.x} ${stroke.y}) rotate(${stroke.rot}) scale(${stroke.scale})` : undefined
        }
      >
        <path
          d={strokePathD(stroke.points)}
          fill="none"
          stroke={stroke.color}
          strokeWidth={stroke.width}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={stroke.pen === 'highlighter' ? 0.36 : 0.92}
        />
      </g>
    </svg>
  )
}

export function DraftStrokeSvg({
  points,
  color,
  width,
  pen,
}: {
  points: [number, number][]
  color: string
  width: number
  pen: 'pen' | 'highlighter'
}) {
  if (points.length === 0) return null
  return (
    <svg
      className="stroke-item"
      viewBox={`0 0 ${PAGE_W} ${PAGE_H}`}
      width={PAGE_W}
      height={PAGE_H}
      aria-hidden="true"
    >
      <path
        d={strokePathD(points)}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity={pen === 'highlighter' ? 0.36 : 0.92}
      />
    </svg>
  )
}

function EraserIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M15.2 4.6L20.4 9.8C21.2 10.6 21.2 11.9 20.4 12.7L13.5 19.6H7.2L3.6 16C2.8 15.2 2.8 13.9 3.6 13.1L12.3 4.6C13.1 3.8 14.4 3.8 15.2 4.6Z"
        fill="currentColor"
        fillOpacity={0.18}
        stroke="currentColor"
        strokeWidth={1.85}
        strokeLinejoin="round"
      />
      <path d="M8.7 8.2L16.3 15.8M13.5 19.6H20.5" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" />
    </svg>
  )
}

export function DrawingOverlay({
  drawTool,
  drawLayer,
  eraserPos,
  onDrawDown,
  onDrawMove,
  onDrawUp,
}: {
  drawTool: DrawTool
  drawLayer: StrokeLayer
  eraserPos: [number, number] | null
  onDrawDown: (e: RPointerEvent<SVGSVGElement>) => void
  onDrawMove: (e: RPointerEvent<SVGSVGElement>) => void
  onDrawUp: (e: RPointerEvent<SVGSVGElement>) => void
}) {
  const badgeText =
    drawTool === 'eraser'
      ? '橡皮擦 · 划过线条即可擦除'
      : `${drawTool === 'highlighter' ? '荧光笔' : '画笔'} · ${drawLayer === 'back' ? '置底层' : '置顶层'}`

  return (
    <>
      <div className="draw-mode-badge" aria-hidden="true">
        {drawTool === 'eraser' ? <EraserIcon size={12} /> : <Icon name="pen" size={12} active />}
        {badgeText}
      </div>
      <svg
        className={'draw-layer' + (drawTool === 'eraser' ? ' eraser-cursor' : '')}
        viewBox={`0 0 ${PAGE_W} ${PAGE_H}`}
        width={PAGE_W}
        height={PAGE_H}
        onPointerDown={onDrawDown}
        onPointerMove={onDrawMove}
        onPointerUp={onDrawUp}
        onPointerCancel={onDrawUp}
      >
        {drawTool === 'eraser' && eraserPos && (
          <circle
            cx={eraserPos[0]}
            cy={eraserPos[1]}
            r={13}
            fill="rgba(229, 143, 107, 0.14)"
            stroke="#c96b45"
            strokeWidth={1.5}
            strokeDasharray="3 2.5"
          />
        )}
      </svg>
    </>
  )
}

export function DrawingToolbar({
  drawTool,
  setDrawTool,
  drawLayer,
  setDrawLayer,
  drawColor,
  setDrawColor,
  drawWidthIdx,
  setDrawWidthIdx,
  hasStroke,
  undoLastStroke,
  onDone,
}: {
  drawTool: DrawTool
  setDrawTool: (t: DrawTool) => void
  drawLayer: StrokeLayer
  setDrawLayer: (l: StrokeLayer) => void
  drawColor: string
  setDrawColor: (c: string) => void
  drawWidthIdx: number
  setDrawWidthIdx: (idx: number) => void
  hasStroke: boolean
  undoLastStroke: () => void
  onDone: () => void
}) {
  return (
    <nav className="draw-bar" key="draw" aria-label="画笔工具栏">
      <div className="draw-bar-row">
        <div className="draw-pen-seg" role="tablist" aria-label="画笔工具">
          <button
            className={drawTool === 'pen' ? 'on' : ''}
            onClick={() => {
              setDrawTool('pen')
              hapticLight()
            }}
          >
            钢笔
          </button>
          <button
            className={drawTool === 'highlighter' ? 'on' : ''}
            onClick={() => {
              setDrawTool('highlighter')
              hapticLight()
            }}
          >
            荧光笔
          </button>
          <button
            className={drawTool === 'eraser' ? 'on' : ''}
            onClick={() => {
              setDrawTool('eraser')
              hapticLight()
            }}
          >
            橡皮
          </button>
        </div>

        <div className="draw-layer-seg" role="tablist" aria-label="涂鸦层级">
          <button
            className={drawLayer === 'back' ? 'on' : ''}
            title="涂鸦置于贴纸与文字下方"
            onClick={() => {
              setDrawLayer('back')
              hapticLight()
            }}
          >
            置底
          </button>
          <button
            className={drawLayer === 'front' ? 'on' : ''}
            title="涂鸦置于贴纸与文字上方"
            onClick={() => {
              setDrawLayer('front')
              hapticLight()
            }}
          >
            置顶
          </button>
        </div>

        <button className="draw-undo-btn" disabled={!hasStroke} onClick={undoLastStroke} aria-label="撤销上一笔">
          <Icon name="undo" size={14} />
          撤一笔
        </button>
      </div>

      <div className="draw-bar-row">
        {drawTool === 'eraser' ? (
          <div className="draw-eraser-hint">
            <EraserIcon size={14} />
            <span>轻划或点按涂鸦即可整笔擦除</span>
          </div>
        ) : (
          <>
            <div className="draw-colors" aria-label="画笔颜色">
              {DRAW_COLORS.map((c) => (
                <button
                  key={c}
                  className={'draw-color-btn' + (drawColor === c ? ' on' : '')}
                  style={{ background: c }}
                  aria-label={'画笔颜色 ' + c}
                  onClick={() => {
                    setDrawColor(c)
                    hapticLight()
                  }}
                />
              ))}
            </div>
            <div className="draw-widths" aria-label="笔刷粗细">
              {WIDTH_DOT_PX.map((dot, i) => (
                <button
                  key={dot}
                  className={'draw-width-btn' + (drawWidthIdx === i ? ' on' : '')}
                  aria-label={`粗细 ${i + 1}`}
                  onClick={() => {
                    setDrawWidthIdx(i)
                    hapticLight()
                  }}
                >
                  <i style={{ width: dot, height: dot, background: drawColor }} />
                </button>
              ))}
            </div>
          </>
        )}

        <button className="draw-done-btn" onClick={onDone}>
          完成
        </button>
      </div>
    </nav>
  )
}
