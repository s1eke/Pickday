// 画布手势 Hook：单指拖动、双指缩放旋转、把手缩放旋转、磁吸居中/90°吸附，并严格尊重 item.locked
import { useCallback, useRef, useState } from 'react'
import type { PointerEvent as RPointerEvent, RefObject } from 'react'
import { hapticSnap } from '../../lib/haptics'
import { PAGE_H, PAGE_W } from '../../lib/types'
import type { Item, Page, StickerItem, TipItem } from '../../lib/types'

const SNAP_POS_THRESHOLD = 6
const SNAP_ROT_THRESHOLD = 4

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function normalizeSnapDeg(deg: number): number {
  const norm = (((deg % 360) + 540) % 360) - 180
  return norm === -180 ? 180 : norm
}

interface Pt {
  x: number
  y: number
}

interface Gesture {
  id: string
  mode: 'move' | 'handle'
  start: Item
  wasSelected: boolean
  /** 挂在这张贴纸上的未锁定文字（手势开始时的状态），会跟着贴纸一起动 */
  followers: TipItem[]
  p0: Pt[]
  moved: boolean
}

export interface SnapState {
  x: boolean
  y: boolean
  rot: number | null
}

export const NO_SNAP: SnapState = { x: false, y: false, rot: null }

export interface UseCanvasGesturesOptions {
  stageRef: RefObject<HTMLDivElement | null>
  pageRef: RefObject<Page | null>
  selRef: RefObject<string | null>
  kRef: RefObject<number>
  drawMode: boolean
  isDecoItem: (it: StickerItem) => boolean
  setSel: (id: string | null) => void
  setViewing: (id: string | null) => void
  openTipSheet: () => void
  snapshot: () => void
  commit: (fn: (p: Page) => Page, record?: boolean) => void
}

export function useCanvasGestures({
  stageRef,
  pageRef,
  selRef,
  kRef,
  drawMode,
  isDecoItem,
  setSel,
  setViewing,
  openTipSheet,
  snapshot,
  commit,
}: UseCanvasGesturesOptions) {
  /** 正在被拖着走的元素：稍微「拎起来」一点 */
  const [dragId, setDragId] = useState<string | null>(null)
  /** 磁吸辅助线与角度锁定显示 */
  const [snapGuides, setSnapGuides] = useState<SnapState>(NO_SNAP)

  const ptrs = useRef(new Map<number, Pt>())
  const gest = useRef<Gesture | null>(null)
  const snapLock = useRef<SnapState>(NO_SNAP)
  const lastTap = useRef({ id: '', t: 0 })

  const updateSnapState = useCallback((nextSnap: SnapState) => {
    const prev = snapLock.current
    const enteredX = nextSnap.x && !prev.x
    const enteredY = nextSnap.y && !prev.y
    const enteredRot = nextSnap.rot !== null && nextSnap.rot !== prev.rot
    if (enteredX || enteredY || enteredRot) hapticSnap()
    snapLock.current = nextSnap
    setSnapGuides((cur) =>
      cur.x === nextSnap.x && cur.y === nextSnap.y && cur.rot === nextSnap.rot ? cur : nextSnap,
    )
  }, [])

  const clearSnapState = useCallback(() => {
    snapLock.current = NO_SNAP
    setSnapGuides((cur) => (cur.x || cur.y || cur.rot !== null ? NO_SNAP : cur))
  }, [])

  const resetGestures = useCallback(() => {
    ptrs.current.clear()
    gest.current = null
    setDragId(null)
    clearSnapState()
  }, [clearSnapState])

  const begin = useCallback(
    (id: string, mode: Gesture['mode'], moved = false, wasSelected = false) => {
      const start = pageRef.current?.items.find((it) => it.id === id)
      if (!start) return
      // 把手缩放旋转对已锁定元素直接禁止
      if (mode === 'handle' && start.locked) return
      const followers =
        start.kind === 'sticker'
          ? (pageRef.current!.items.filter(
              (it) => it.kind === 'tip' && it.anchor === id && !it.locked,
            ) as TipItem[])
          : []
      const nearest90 = Math.round(start.rot / 90) * 90
      snapLock.current = {
        x: Math.abs(start.x - PAGE_W / 2) <= SNAP_POS_THRESHOLD,
        y: Math.abs(start.y - PAGE_H / 2) <= SNAP_POS_THRESHOLD,
        rot: Math.abs(start.rot - nearest90) <= SNAP_ROT_THRESHOLD ? normalizeSnapDeg(nearest90) : null,
      }
      gest.current = {
        id,
        mode,
        start,
        wasSelected,
        followers,
        p0: [...ptrs.current.values()].map((p) => ({ ...p })),
        moved,
      }
    },
    [pageRef],
  )

  const onPointerDown = useCallback(
    (e: RPointerEvent<HTMLDivElement>) => {
      if (drawMode) return
      const target = e.target as HTMLElement
      const onHandle = !!target.closest('[data-handle]')
      const hitId = target.closest<HTMLElement>('[data-id]')?.dataset.id ?? null
      stageRef.current?.setPointerCapture(e.pointerId)
      ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

      if (onHandle && selRef.current) {
        begin(selRef.current, 'handle', false, true)
      } else if (ptrs.current.size === 1) {
        if (hitId) {
          const wasSelected = selRef.current === hitId
          setSel(hitId)
          selRef.current = hitId
          begin(hitId, 'move', false, wasSelected)
        } else {
          gest.current = null
        }
      } else if (ptrs.current.size === 2 && selRef.current) {
        // 第二根手指落下：对选中的未锁定元素做缩放 / 旋转（手指不必都按在元素上）
        const curItem = pageRef.current?.items.find((it) => it.id === selRef.current)
        if (curItem && !curItem.locked) {
          begin(selRef.current, 'move', gest.current?.moved, true)
        }
      }
    },
    [drawMode, stageRef, selRef, pageRef, setSel, begin],
  )

  const onPointerMove = useCallback(
    (e: RPointerEvent<HTMLDivElement>) => {
      if (drawMode) return
      if (!ptrs.current.has(e.pointerId)) return
      ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const g = gest.current
      if (!g) return
      // 锁定元素禁止拖动、缩放、旋转
      if (g.start.locked) return

      const pts = [...ptrs.current.values()]
      const scaleK = kRef.current
      const s = g.start
      let next: Partial<Item>

      if (g.mode === 'handle') {
        const rect = stageRef.current!.getBoundingClientRect()
        const cx = rect.left + s.x * scaleK
        const cy = rect.top + s.y * scaleK
        const v0 = { x: g.p0[0].x - cx, y: g.p0[0].y - cy }
        const v1 = { x: pts[0].x - cx, y: pts[0].y - cy }
        const d0 = Math.hypot(v0.x, v0.y) || 1
        next = {
          scale: clamp((s.scale * Math.hypot(v1.x, v1.y)) / d0, 0.25, 5),
          rot: s.rot + ((Math.atan2(v1.y, v1.x) - Math.atan2(v0.y, v0.x)) * 180) / Math.PI,
        }
      } else if (pts.length >= 2 && g.p0.length >= 2) {
        const [a0, b0] = g.p0
        const [a1, b1] = pts
        const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1
        const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y)
        next = {
          x: s.x + ((a1.x + b1.x) / 2 - (a0.x + b0.x) / 2) / scaleK,
          y: s.y + ((a1.y + b1.y) / 2 - (a0.y + b0.y) / 2) / scaleK,
          scale: clamp((s.scale * d1) / d0, 0.25, 5),
          rot: s.rot + ((Math.atan2(b1.y - a1.y, b1.x - a1.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x)) * 180) / Math.PI,
        }
      } else {
        const dx = pts[0].x - g.p0[0].x
        const dy = pts[0].y - g.p0[0].y
        if (!g.moved && Math.hypot(dx, dy) < 4) return // 小抖动算点击
        next = { x: s.x + dx / scaleK, y: s.y + dy / scaleK }
      }

      let snappedX = false
      let snappedY = false
      let snappedRot: number | null = null

      if (next.x !== undefined) {
        next.x = clamp(next.x, 0, PAGE_W)
        if (Math.abs(next.x - PAGE_W / 2) <= SNAP_POS_THRESHOLD) {
          next.x = PAGE_W / 2
          snappedX = true
        }
      }
      if (next.y !== undefined) {
        next.y = clamp(next.y, 0, PAGE_H)
        if (Math.abs(next.y - PAGE_H / 2) <= SNAP_POS_THRESHOLD) {
          next.y = PAGE_H / 2
          snappedY = true
        }
      }
      if (next.rot !== undefined) {
        const nearest90 = Math.round(next.rot / 90) * 90
        if (Math.abs(next.rot - nearest90) <= SNAP_ROT_THRESHOLD) {
          next.rot = nearest90
          snappedRot = normalizeSnapDeg(nearest90)
        }
      }

      if (!g.moved) {
        g.moved = true
        snapshot()
        if (g.mode === 'move') setDragId(g.id)
      }

      updateSnapState({ x: snappedX, y: snappedY, rot: snappedRot })

      const patches = new Map<string, Partial<Item>>([[g.id, next]])
      if (g.followers.length) {
        // 贴纸怎么动，挂在它上面的文字就绕着贴纸中心做同样的平移 / 旋转 / 缩放
        const ns = { ...s, ...next }
        const dRot = ns.rot - s.rot
        const ratio = ns.scale / s.scale
        const cos = Math.cos((dRot * Math.PI) / 180)
        const sin = Math.sin((dRot * Math.PI) / 180)
        for (const f of g.followers) {
          const vx = (f.x - s.x) * ratio
          const vy = (f.y - s.y) * ratio
          patches.set(f.id, {
            x: clamp(ns.x + vx * cos - vy * sin, 0, PAGE_W),
            y: clamp(ns.y + vx * sin + vy * cos, 0, PAGE_H),
            rot: f.rot + dRot,
            scale: clamp(f.scale * Math.sqrt(ratio), 0.25, 5), // 标签字号变化比贴纸温和一点
          })
        }
      }
      commit(
        (p) => ({
          ...p,
          items: p.items.map((it) => (patches.has(it.id) ? ({ ...it, ...patches.get(it.id) } as Item) : it)),
        }),
        false,
      )
    },
    [drawMode, kRef, stageRef, snapshot, updateSnapState, commit],
  )

  const onPointerUp = useCallback(
    (e: RPointerEvent<HTMLDivElement>) => {
      if (drawMode) return
      if (!ptrs.current.delete(e.pointerId)) return
      const g = gest.current
      if (ptrs.current.size > 0) {
        // 还有手指按着：以当前状态为新起点继续
        if (g && !g.start.locked) begin(g.id, 'move', g.moved, g.wasSelected)
        return
      }
      gest.current = null
      setDragId(null)
      clearSnapState()
      if (!g) {
        setSel(null) // 点了空白处
        return
      }
      if (!g.moved && g.mode === 'move') {
        const now = Date.now()
        const isDouble = lastTap.current.id === g.id && now - lastTap.current.t < 380
        lastTap.current = { id: g.id, t: now }
        if (g.start.kind === 'sticker') {
          // 实拍主角贴纸：未锁定时点一下看大图；锁定时首次点击先选中（方便解锁），再次点击看大图
          if (!isDecoItem(g.start) && (!g.start.locked || g.wasSelected)) {
            setViewing(g.id)
          }
        } else if (g.start.kind === 'tip' && isDouble && !g.start.locked) {
          openTipSheet()
        }
      }
    },
    [drawMode, begin, clearSnapState, setSel, isDecoItem, setViewing, openTipSheet],
  )

  return {
    dragId,
    snapGuides,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    resetGestures,
  }
}
