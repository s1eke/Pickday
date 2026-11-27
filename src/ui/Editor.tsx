// 手账编辑页：一天一页，贴纸和文字都可以拖动、双指缩放旋转、磁吸对齐、翻转、手绘涂鸦；点一下贴纸看大图和评语
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as RPointerEvent, ReactNode } from 'react'
import { inferThingFromCustomName, rerollComment } from '../ai/comment'
import { CATEGORY_NAME } from '../ai/taxonomy'
import type { Category } from '../ai/taxonomy'
import { cnDate, weekday } from '../lib/dates'
import { hapticLight, hapticMedium, hapticSnap } from '../lib/haptics'
import { primeImageUrl } from '../lib/images'
import { pickPhotos, shareFile } from '../lib/platform'
import { canvasToBlob, renderPage, strokePathD } from '../lib/render'
import { trackSave } from '../lib/saver'
import { addToLibrary, deletePage, loadLibrary, loadPage, saveImage, savePage, saveThumb } from '../lib/store'
import { PAPERS, TIP_COLORS, TIP_FONT, TIP_STYLES, paperCss } from '../lib/tipstyle'
import { PAGE_H, PAGE_W, uid } from '../lib/types'
import type { Item, Page, PaperKind, StickerItem, StickerMeta, StrokeItem, TipItem } from '../lib/types'
import { CaptureSheet } from './CaptureSheet'
import type { CaptureResult } from './CaptureSheet'
import { Sheet, StickerImg, TipView, toast } from './common'
import './editor-extra.css'
import { Sparkles, cssVars } from './fx'
import {
  Icon,
  MOOD_KEYS,
  MOOD_LABELS,
  MoodIcon,
  ThingIcon,
  WEATHER_KEYS,
  WEATHER_LABELS,
  WeatherIcon,
  normalizeMood,
  normalizeWeather,
} from './icons'
import './stickers.css'
import {
  DECO_GROUP_LABELS,
  DECO_GROUP_ORDER,
  DecoGroupIcon,
  isDecoMeta,
} from './Stickers'
import type { DecoGroup, DecoMeta } from './Stickers'
import { Viewer } from './Viewer'

type DecoStickerItem = StickerItem & { decorative?: boolean }
const isDecoItem = (it: StickerItem) => Boolean((it as DecoStickerItem).decorative || it.imgId.startsWith('builtin:'))

// 新贴纸依次落在这些位置，避免全叠在一起
const SLOTS: [number, number][] = [
  [180, 225],
  [130, 440],
  [240, 430],
  [112, 205],
  [250, 195],
  [180, 330],
]

// 自由画笔暖色手账调色板（6色）
const DRAW_COLORS = ['#4a382c', '#e58f6b', '#e06d66', '#f0b84c', '#63a995', '#7699c9'] as const
const PEN_WIDTHS = [2.5, 4.8, 8.2] as const
const HIGHLIGHTER_WIDTHS = [12, 18, 26] as const
const WIDTH_DOT_PX = [6, 10, 14] as const

const SNAP_POS_THRESHOLD = 6
const SNAP_ROT_THRESHOLD = 4

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const round1 = (v: number) => Math.round(v * 10) / 10

const BREAK_AFTER_RE = /[，。！？；、：,.!?; ]/
const NO_LINE_START_RE = /[，。！？；、：,.!?;”’）》】…]/

function charUnits(ch: string): number {
  return /[\u0020-\u007e]/.test(ch) ? 0.55 : 1
}

/** 将长评语按约 14 字/行平衡断行（优先标点处折行），避免单行气泡超出画布左右边界 */
function wrapPinComment(raw: string, maxUnits = 14): { text: string; maxLineUnits: number; lineCount: number } {
  const lines: string[] = []
  let maxLineUnits = 0

  for (const para of raw.split(/\r?\n/)) {
    const trimmedPara = para.trim()
    if (!trimmedPara) continue
    const chars = Array.from(trimmedPara)
    let pos = 0
    while (pos < chars.length) {
      let remUnits = 0
      for (let i = pos; i < chars.length; i++) remUnits += charUnits(chars[i])
      if (remUnits <= maxUnits + 0.5) {
        const line = chars.slice(pos).join('').trim()
        if (line) {
          lines.push(line)
          maxLineUnits = Math.max(maxLineUnits, remUnits)
        }
        break
      }
      const estLines = Math.ceil(remUnits / maxUnits)
      const ideal = Math.min(maxUnits, remUnits / estLines + 0.8)

      let u = 0
      let hardEnd = pos
      let bestPunc = -1
      let idealEnd = pos
      for (let i = pos; i < chars.length; i++) {
        const cu = charUnits(chars[i])
        if (u + cu > maxUnits && i > pos) break
        u += cu
        hardEnd = i + 1
        if (u <= ideal) idealEnd = i + 1
        if (BREAK_AFTER_RE.test(chars[i]) && u >= Math.max(4, ideal * 0.55)) {
          bestPunc = i + 1
        }
      }

      let cut = bestPunc > pos ? bestPunc : idealEnd > pos ? idealEnd : hardEnd
      while (cut < chars.length && NO_LINE_START_RE.test(chars[cut]) && cut - pos <= maxUnits + 1) {
        cut++
      }
      if (chars.length - cut === 1 && NO_LINE_START_RE.test(chars[cut])) {
        cut = chars.length
      }
      const line = chars.slice(pos, cut).join('').trim()
      if (line) {
        let lineU = 0
        for (const c of Array.from(line)) lineU += charUnits(c)
        lines.push(line)
        maxLineUnits = Math.max(maxLineUnits, lineU)
      }
      pos = cut
      while (pos < chars.length && chars[pos] === ' ') pos++
    }
  }

  return {
    text: lines.join('\n'),
    maxLineUnits,
    lineCount: Math.max(1, lines.length),
  }
}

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
  /** 挂在这张贴纸上的文字（手势开始时的状态），会跟着贴纸一起动 */
  followers: TipItem[]
  p0: Pt[]
  moved: boolean
}

interface SnapState {
  x: boolean
  y: boolean
  rot: number | null
}

const NO_SNAP: SnapState = { x: false, y: false, rot: null }

type SheetKind = null | 'paper' | 'mood' | 'library' | 'tip'

interface Props {
  date: string
  /** 最近的手账页列表（用于跨页评语去重） */
  pages?: Page[]
  /** 从首页带过来的、待处理的照片 */
  initialPhoto?: Blob | null
  /** 批量导入的多张照片队列 */
  initialPhotos?: Blob[]
  /** 从贴纸库带过来的、要贴上的贴纸 */
  initialSticker?: StickerMeta | null
  /** 切换到其他日期的手账页 */
  onSwitchDate?: (date: string) => void
  onBack: () => void
}

export function Editor({ date, pages, initialPhoto, initialPhotos, initialSticker, onSwitchDate, onBack }: Props) {
  const [page, setPage] = useState<Page | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [sheet, setSheet] = useState<SheetKind>(null)
  /** 正在点开看的贴纸 */
  const [viewing, setViewing] = useState<string | null>(null)
  /** 多图导入队列：依次送进 CaptureSheet 处理，同时保留本批总张数用于显示 第 X / Y 张 */
  const [photoBatch, setPhotoBatch] = useState<{ items: Blob[]; total: number; index: number }>(() => {
    const seed = initialPhotos && initialPhotos.length > 0 ? [...initialPhotos] : initialPhoto ? [initialPhoto] : []
    return { items: seed, total: seed.length, index: 0 }
  })
  const [captureSeq, setCaptureSeq] = useState(0)
  const [crossDateJump, setCrossDateJump] = useState<string | null>(null)

  const [library, setLibrary] = useState<StickerMeta[]>([])
  const [libFilter, setLibFilter] = useState<string>('all')
  const [k, setK] = useState(1)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  /** 正在被拖着走的元素：稍微「拎起来」一点 */
  const [dragId, setDragId] = useState<string | null>(null)
  /** 贴纸落到纸上时迸出的小星星 */
  const [bursts, setBursts] = useState<{ key: string; x: number; y: number }[]>([])
  /** 磁吸辅助线与角度锁定显示 */
  const [snapGuides, setSnapGuides] = useState<SnapState>(NO_SNAP)

  /** 自由画笔模式 */
  const [drawMode, setDrawMode] = useState(false)
  const [drawPen, setDrawPen] = useState<'pen' | 'highlighter'>('pen')
  const [drawColor, setDrawColor] = useState<string>(DRAW_COLORS[0])
  const [drawWidthIdx, setDrawWidthIdx] = useState<number>(1)
  const [draftPoints, setDraftPoints] = useState<[number, number][] | null>(null)

  const pageRef = useRef<Page | null>(null)
  const selRef = useRef<string | null>(null)
  const kRef = useRef(1)
  const dirty = useRef(false)
  const history = useRef<Page[]>([])
  const future = useRef<Page[]>([])
  const wrapRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const ptrs = useRef(new Map<number, Pt>())
  const gest = useRef<Gesture | null>(null)
  const snapLock = useRef<SnapState>(NO_SNAP)
  const lastTap = useRef({ id: '', t: 0 })
  const drawPtrId = useRef<number | null>(null)
  const draftPtsRef = useRef<[number, number][]>([])
  /** 打开页面时各元素错峰入场的延迟（毫秒），播完就清掉 */
  const introDelay = useRef(new Map<string, number>())
  /** 这次新贴上去的贴纸：入场用「啪地贴上」的动画 */
  const fresh = useRef(new Set<string>())
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  pageRef.current = page
  selRef.current = sel
  kRef.current = k

  const activePhoto = photoBatch.items[0] ?? null
  const currentDrawWidth = (drawPen === 'highlighter' ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS)[drawWidthIdx]

  const enqueuePhotos = useCallback((blobs: Blob[]) => {
    if (blobs.length === 0) return
    setPhotoBatch((prev) =>
      prev.items.length === 0
        ? { items: [...blobs], total: blobs.length, index: 0 }
        : { items: [...prev.items, ...blobs], total: prev.total + blobs.length, index: prev.index },
    )
  }, [])

  // 若编辑页已停留在目标日期，系统分享等外部入口传入新批次照片时直接并入队列
  const seenInitialPhotos = useRef<Blob[] | undefined>(initialPhotos)
  useEffect(() => {
    if (initialPhotos && initialPhotos !== seenInitialPhotos.current && initialPhotos.length > 0) {
      seenInitialPhotos.current = initialPhotos
      enqueuePhotos(initialPhotos)
    }
  }, [initialPhotos, enqueuePhotos])

  // ---------- 动效 ----------
  const later = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.current.delete(t)
      fn()
    }, ms)
    timers.current.add(t)
  }, [])

  useEffect(() => {
    const all = timers.current
    return () => {
      all.forEach(clearTimeout)
      all.clear()
    }
  }, [])

  /** 新贴纸落下：啪地贴上，再迸一圈星星 */
  const land = (st: StickerItem, delay = 0) => {
    fresh.current.add(st.id)
    later(() => {
      const key = uid()
      setBursts((b) => [...b, { key, x: st.x, y: st.y }])
      later(() => setBursts((b) => b.filter((x) => x.key !== key)), 1000)
    }, delay + 170)
  }

  // ---------- 保存 ----------
  const persist = useCallback(async (p: Page, withThumb: boolean) => {
    if (p.items.length === 0) {
      await deletePage(p.date) // 空白页不留记录
      return
    }
    await savePage(p)
    if (withThumb) {
      const canvas = await renderPage(p, 1)
      await saveThumb(p.date, await canvasToBlob(canvas, 'image/jpeg', 0.82))
    }
  }, [])

  // ---------- 加载 ----------
  useEffect(() => {
    let alive = true
    history.current = []
    future.current = []
    setCanUndo(false)
    setCanRedo(false)
    setSel(null)
    setViewing(null)
    setDrawMode(false)
    setSnapGuides(NO_SNAP)
    snapLock.current = NO_SNAP
    dirty.current = false

    Promise.all([loadPage(date), loadLibrary()]).then(([p, lib]) => {
      if (!alive) return
      // 纸先落下，上面的东西再一个个冒出来
      introDelay.current = new Map(p.items.map((it, i) => [it.id, 160 + Math.min(i, 10) * 55]))
      later(() => introDelay.current.clear(), 1600)
      setPage(p)
      setLibrary(lib)
      if (initialSticker) {
        const st = stickerFromMeta(initialSticker, p.items, undefined, { page: p, lib })
        const delay = 220 + Math.min(p.items.length, 10) * 55
        introDelay.current.set(st.id, delay)
        land(st, delay)
        dirty.current = true
        setPage({ ...p, items: [...p.items, st] })
      }
    })
    return () => {
      alive = false
      const prev = pageRef.current
      if (prev && dirty.current) {
        dirty.current = false
        trackSave(persist(prev, true))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date])

  // ---------- 自适应缩放 ----------
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const fit = () => {
      const w = el.clientWidth - 24
      const h = el.clientHeight - 20
      if (w > 0 && h > 0) setK(Math.min(w / PAGE_W, h / PAGE_H))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!page || !dirty.current) return
    const t = setTimeout(() => trackSave(persist(page, false)), 500)
    return () => clearTimeout(t)
  }, [page, persist])

  // 离开时（包括按系统返回键）把页面和缩略图都存好
  useEffect(
    () => () => {
      const p = pageRef.current
      if (p && dirty.current) {
        dirty.current = false
        trackSave(persist(p, true))
      }
    },
    [persist],
  )

  // ---------- 修改 / 撤销 / 重做 ----------
  const snapshot = () => {
    if (!pageRef.current) return
    history.current.push(pageRef.current)
    if (history.current.length > 40) history.current.shift()
    future.current = []
    setCanUndo(true)
    setCanRedo(false)
  }

  const commit = (fn: (p: Page) => Page, record = true) => {
    if (!pageRef.current) return
    if (record) snapshot()
    dirty.current = true
    setPage((p) => (p ? { ...fn(p), updatedAt: Date.now() } : p))
  }

  const patchItem = (id: string, patch: Partial<Item>, record = false) =>
    commit((p) => ({ ...p, items: p.items.map((it) => (it.id === id ? ({ ...it, ...patch } as Item) : it)) }), record)

  const undo = () => {
    const prev = history.current.pop()
    if (!prev) return
    if (pageRef.current) {
      future.current.push(pageRef.current)
      if (future.current.length > 40) future.current.shift()
    }
    dirty.current = true
    setPage({ ...prev, updatedAt: Date.now() })
    setSel(null)
    setCanUndo(history.current.length > 0)
    setCanRedo(future.current.length > 0)
    hapticLight()
  }

  const redo = () => {
    const next = future.current.pop()
    if (!next) return
    if (pageRef.current) {
      history.current.push(pageRef.current)
      if (history.current.length > 40) history.current.shift()
    }
    dirty.current = true
    setPage({ ...next, updatedAt: Date.now() })
    setSel(null)
    setCanUndo(history.current.length > 0)
    setCanRedo(future.current.length > 0)
    hapticLight()
  }

  // ---------- 手势（含磁吸居中与 90° 角度吸附） ----------
  const updateSnapState = (nextSnap: SnapState) => {
    const prev = snapLock.current
    const enteredX = nextSnap.x && !prev.x
    const enteredY = nextSnap.y && !prev.y
    const enteredRot = nextSnap.rot !== null && nextSnap.rot !== prev.rot
    if (enteredX || enteredY || enteredRot) hapticSnap()
    snapLock.current = nextSnap
    setSnapGuides((cur) =>
      cur.x === nextSnap.x && cur.y === nextSnap.y && cur.rot === nextSnap.rot ? cur : nextSnap,
    )
  }

  const clearSnapState = () => {
    snapLock.current = NO_SNAP
    setSnapGuides((cur) => (cur.x || cur.y || cur.rot !== null ? NO_SNAP : cur))
  }

  const begin = (id: string, mode: Gesture['mode'], moved = false) => {
    const start = pageRef.current?.items.find((it) => it.id === id)
    if (!start) return
    const followers =
      start.kind === 'sticker'
        ? (pageRef.current!.items.filter((it) => it.kind === 'tip' && it.anchor === id) as TipItem[])
        : []
    const nearest90 = Math.round(start.rot / 90) * 90
    snapLock.current = {
      x: Math.abs(start.x - PAGE_W / 2) <= SNAP_POS_THRESHOLD,
      y: Math.abs(start.y - PAGE_H / 2) <= SNAP_POS_THRESHOLD,
      rot: Math.abs(start.rot - nearest90) <= SNAP_ROT_THRESHOLD ? normalizeSnapDeg(nearest90) : null,
    }
    gest.current = { id, mode, start, followers, p0: [...ptrs.current.values()].map((p) => ({ ...p })), moved }
  }

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (drawMode) return
    const target = e.target as HTMLElement
    const onHandle = !!target.closest('[data-handle]')
    const hitId = target.closest<HTMLElement>('[data-id]')?.dataset.id ?? null
    stageRef.current?.setPointerCapture(e.pointerId)
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (onHandle && selRef.current) {
      begin(selRef.current, 'handle')
    } else if (ptrs.current.size === 1) {
      if (hitId) {
        setSel(hitId)
        selRef.current = hitId
        begin(hitId, 'move')
      } else {
        gest.current = null
      }
    } else if (ptrs.current.size === 2 && selRef.current) {
      // 第二根手指落下：对选中的元素做缩放 / 旋转（手指不必都按在元素上）
      begin(selRef.current, 'move', gest.current?.moved)
    }
  }

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (drawMode) return
    if (!ptrs.current.has(e.pointerId)) return
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gest.current
    if (!g) return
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
      (p) => ({ ...p, items: p.items.map((it) => (patches.has(it.id) ? ({ ...it, ...patches.get(it.id) } as Item) : it)) }),
      false,
    )
  }

  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (drawMode) return
    if (!ptrs.current.delete(e.pointerId)) return
    const g = gest.current
    if (ptrs.current.size > 0) {
      // 还有手指按着：以当前状态为新起点继续
      if (g) begin(g.id, 'move', g.moved)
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
        // 实拍主角贴纸点一下看大图与评语；手账装饰贴纸保持选中，直接拖动/旋转缩放/调层级
        if (!isDecoItem(g.start)) setViewing(g.id)
      } else if (g.start.kind === 'tip' && isDouble) {
        setSheet('tip')
      }
    }
  }

  // ---------- 自由手绘交互 ----------
  const toStagePoint = (clientX: number, clientY: number): [number, number] | null => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) return null
    const x = clamp(((clientX - rect.left) / rect.width) * PAGE_W, 0, PAGE_W)
    const y = clamp(((clientY - rect.top) / rect.height) * PAGE_H, 0, PAGE_H)
    return [round1(x), round1(y)]
  }

  const onDrawDown = (e: RPointerEvent<SVGSVGElement>) => {
    e.stopPropagation()
    if (drawPtrId.current !== null) return
    const pt = toStagePoint(e.clientX, e.clientY)
    if (!pt) return
    drawPtrId.current = e.pointerId
    e.currentTarget.setPointerCapture(e.pointerId)
    draftPtsRef.current = [pt]
    setDraftPoints([pt])
  }

  const onDrawMove = (e: RPointerEvent<SVGSVGElement>) => {
    e.stopPropagation()
    if (drawPtrId.current !== e.pointerId) return
    const pt = toStagePoint(e.clientX, e.clientY)
    if (!pt) return
    const pts = draftPtsRef.current
    const last = pts[pts.length - 1]
    if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 2) return
    pts.push(pt)
    setDraftPoints([...pts])
  }

  const finishDrawStroke = (e: RPointerEvent<SVGSVGElement>) => {
    e.stopPropagation()
    if (drawPtrId.current !== e.pointerId) return
    drawPtrId.current = null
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
      pen: drawPen,
    }
    commit((p) => ({ ...p, items: [...p.items, stroke] }))
  }

  const enterDrawMode = () => {
    setSel(null)
    setSheet(null)
    setDrawMode(true)
    hapticLight()
  }

  const exitDrawMode = () => {
    drawPtrId.current = null
    draftPtsRef.current = []
    setDraftPoints(null)
    setDrawMode(false)
    hapticLight()
  }

  const undoLastStroke = () => {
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
  }

  const hasStroke = Boolean(page?.items.some((it) => it.kind === 'stroke'))

  // ---------- 添加内容 ----------
  function stickerFromMeta(
    meta: StickerMeta,
    existing: Item[],
    maxSide?: number,
    ctx?: { page?: Page | null; lib?: StickerMeta[]; pageDate?: string },
  ): StickerItem {
    const deco = isDecoMeta(meta)
    const decoMax = (meta as DecoMeta).defaultSize ?? 112
    const targetMax = deco ? decoMax : (maxSide ?? 170)
    const f = targetMax / Math.max(meta.w, meta.h)
    const n = existing.filter((it) => it.kind === 'sticker').length
    const [sx, sy] = SLOTS[n % SLOTS.length]

    let comment: string | undefined
    if (!deco) {
      const activePage = ctx?.page !== undefined ? ctx.page : pageRef.current
      const activeLib = ctx?.lib ?? library

      comment = (meta as DecoMeta).defaultComment?.trim() || undefined
      if (!comment && (meta.label || meta.category)) {
        const thing = meta.label
          ? meta.category && meta.category !== 'generic'
            ? { name: meta.label, category: meta.category as Category }
            : inferThingFromCustomName(meta.label, activeLib)
          : meta.category && meta.category !== 'generic'
            ? { name: CATEGORY_NAME[meta.category as Category] ?? '', category: meta.category as Category }
            : null
        const pageRecent: string[] = []
        for (let i = existing.length - 1; i >= 0; i--) {
          const it = existing[i]
          if (it.kind === 'sticker' && !isDecoItem(it) && it.comment?.trim()) pageRecent.push(it.comment.trim())
        }
        const others = activeLib.filter((s) => s.imgId !== meta.imgId && !isDecoMeta(s))
        comment = rerollComment('', {
          thing,
          now: new Date(meta.createdAt),
          pageDate: ctx?.pageDate ?? date,
          weather: activePage?.weather,
          mood: activePage?.mood,
          recentComments: [...pageRecent, ...recentComments],
          library: others,
        })
      }
    }

    const item: DecoStickerItem = {
      id: uid(),
      kind: 'sticker',
      imgId: meta.imgId,
      w: Math.round(meta.w * f),
      h: Math.round(meta.h * f),
      x: sx + rand(-8, 8),
      y: sy + rand(-8, 8),
      rot: rand(-6, 6),
      scale: 1,
      ...(deco ? { decorative: true } : {}),
      ...(comment ? { comment } : {}),
    }
    return item
  }

  const shiftPhotoQueue = () => {
    setPhotoBatch((prev) => {
      const nextItems = prev.items.slice(1)
      return nextItems.length === 0
        ? { items: [], total: 0, index: 0 }
        : { items: nextItems, total: prev.total, index: prev.index + 1 }
    })
    setCaptureSeq((n) => n + 1)
  }

  const onCaptureDone = async (r: CaptureResult) => {
    const remaining = Math.max(0, photoBatch.items.length - 1)
    shiftPhotoQueue()
    const imgId = await saveImage(r.blob)
    primeImageUrl(imgId, r.blob)
    const meta: StickerMeta = {
      imgId,
      w: r.w,
      h: r.h,
      label: r.thing?.name,
      category: r.thing?.category,
      ...(r.embed ? { embed: r.embed } : {}),
      createdAt: Date.now(),
    }
    await addToLibrary(meta)
    const nextLib = [meta, ...library]
    setLibrary(nextLib)

    const { targetDate } = r
    if (targetDate && targetDate !== date) {
      const targetPage = await loadPage(targetDate)
      const st = stickerFromMeta(meta, targetPage.items, r.style === 'polaroid' ? 150 : 170, {
        page: targetPage,
        lib: nextLib,
        pageDate: targetDate,
      })
      if (r.comment) st.comment = r.comment
      const updatedTarget: Page = {
        ...targetPage,
        items: [...targetPage.items, st],
        updatedAt: Date.now(),
      }
      await trackSave(
        (async () => {
          await savePage(updatedTarget)
          const canvas = await renderPage(updatedTarget, 1)
          await saveThumb(targetDate, await canvasToBlob(canvas, 'image/jpeg', 0.82))
        })(),
      )
      hapticMedium()
      toast(`已贴到 ${cnDate(targetDate)} 的手账`)
      if (onSwitchDate) {
        setCrossDateJump(targetDate)
        later(() => setCrossDateJump((cur) => (cur === targetDate ? null : cur)), 4500)
      }
      return
    }

    const st = stickerFromMeta(meta, pageRef.current?.items ?? [], r.style === 'polaroid' ? 150 : 170, {
      lib: nextLib,
    })
    if (r.comment) st.comment = r.comment
    land(st)
    commit((p) => ({ ...p, items: [...p.items, st] }))
    setSel(null)
    hapticMedium()
    toast(remaining > 0 ? `贴好啦，还有 ${remaining} 张待处理` : '贴好啦，点一下贴纸可以看大图和评语')
  }

  const switchToDate = async (targetDate: string) => {
    if (!onSwitchDate) return
    setCrossDateJump(null)
    const p = pageRef.current
    if (p && dirty.current) {
      dirty.current = false
      await trackSave(persist(p, true)).catch(() => undefined)
    }
    onSwitchDate(targetDate)
  }

  const takePhoto = async (source: 'camera' | 'album') => {
    const blobs = await pickPhotos(source)
    enqueuePhotos(blobs)
  }

  const addText = () => {
    const tip: TipItem = {
      id: uid(),
      kind: 'tip',
      text: '写点什么',
      style: 'hand',
      color: TIP_COLORS[6],
      x: PAGE_W / 2 + rand(-20, 20),
      y: 110 + rand(-10, 30),
      rot: rand(-3, 3),
      scale: 1,
    }
    commit((p) => ({ ...p, items: [...p.items, tip] }))
    setSel(tip.id)
    setSheet('tip')
  }

  const addFromLibrary = (meta: StickerMeta) => {
    const st = stickerFromMeta(meta, pageRef.current?.items ?? [])
    land(st)
    commit((p) => ({ ...p, items: [...p.items, st] }))
    setSel(st.id)
    setSheet(null)
    hapticMedium()
  }

  /** 将贴纸评语钉成一条绑定在该贴纸下方的手账文字便签 */
  const pinCommentAsTip = (sticker: StickerItem, text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    const wrapped = wrapPinComment(trimmed)
    const halfH = (sticker.h * sticker.scale) / 2
    const estHalfW = Math.min(148, (wrapped.maxLineUnits * 15) / 2 + 16)
    const estHalfH = (wrapped.lineCount * 15 * 1.35) / 2 + 8
    const minY = 68 + estHalfH
    const maxY = PAGE_H - 16 - estHalfH
    const belowY = sticker.y + halfH + estHalfH + 10
    const aboveY = sticker.y - halfH - estHalfH - 10
    const tipY = belowY <= maxY ? clamp(belowY, minY, maxY) : clamp(aboveY, minY, maxY)
    const tipX = clamp(sticker.x, estHalfW + 12, PAGE_W - estHalfW - 12)
    const tip: TipItem = {
      id: uid(),
      kind: 'tip',
      text: wrapped.text,
      style: 'bubble',
      color: TIP_COLORS[0],
      x: tipX,
      y: tipY,
      rot: clamp(sticker.rot * 0.35, -4, 4),
      scale: 1,
      anchor: sticker.id,
    }
    commit((p) => ({ ...p, items: [...p.items, tip] }))
    setSel(tip.id)
    hapticMedium()
    toast('评语已贴到手账页上')
  }

  // ---------- 选中元素的操作 ----------
  const selected = page?.items.find((it) => it.id === sel) ?? null
  const viewedItem = viewing ? page?.items.find((it) => it.id === viewing) : null
  const viewed = viewedItem?.kind === 'sticker' && !isDecoItem(viewedItem) ? viewedItem : null

  const recentComments = useMemo(() => {
    const out: string[] = []
    const push = (c?: string) => {
      const t = c?.trim()
      if (t && !out.includes(t)) out.push(t)
    }
    if (page) {
      for (let i = page.items.length - 1; i >= 0; i--) {
        const it = page.items[i]
        if (it.kind === 'sticker') push(it.comment)
      }
    }
    if (pages) {
      for (const p of pages) {
        if (p.date === date) continue
        for (let i = p.items.length - 1; i >= 0; i--) {
          const it = p.items[i]
          if (it.kind === 'sticker') push(it.comment)
          if (out.length >= 16) return out
        }
      }
    }
    return out.slice(0, 16)
  }, [page, pages, date])

  // 选中元素的实际排版尺寸（文字的宽高由内容决定，得量一下）
  const [selSize, setSelSize] = useState<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const el = sel ? stageRef.current?.querySelector<HTMLElement>(`[data-id="${sel}"]`) : null
    const next = el ? { w: el.offsetWidth, h: el.offsetHeight } : null
    setSelSize((cur) => (cur?.w === next?.w && cur?.h === next?.h ? cur : next))
  }, [sel, page])

  const removeSel = () => {
    if (!sel) return
    // 删贴纸时，挂在它上面的文字也一起拿掉（可以撤销）
    commit((p) => ({ ...p, items: p.items.filter((it) => it.id !== sel && !(it.kind === 'tip' && it.anchor === sel)) }))
    setSel(null)
    setSheet(null)
    hapticLight()
  }

  const reorder = (dir: 1 | -1) => {
    if (!sel) return
    commit((p) => {
      const items = [...p.items]
      const i = items.findIndex((it) => it.id === sel)
      const j = clamp(i + dir, 0, items.length - 1)
      if (i < 0 || i === j) return p
      ;[items[i], items[j]] = [items[j], items[i]]
      return { ...p, items }
    })
    hapticLight()
  }

  const toggleFlipX = () => {
    if (!selected || selected.kind !== 'sticker') return
    patchItem(selected.id, { flipX: !selected.flipX }, true)
    hapticLight()
  }

  const duplicate = () => {
    if (!selected) return
    const copy = { ...selected, id: uid(), x: clamp(selected.x + 18, 0, PAGE_W), y: clamp(selected.y + 18, 0, PAGE_H) }
    commit((p) => ({ ...p, items: [...p.items, copy] }))
    setSel(copy.id)
    hapticLight()
  }

  const closeTipSheet = () => {
    setSheet(null)
    if (selected?.kind === 'tip' && !selected.text.trim()) removeSel()
  }

  // ---------- 导出 ----------
  const [exporting, setExporting] = useState(false)
  /** 每点一次「分享」加一，让快门闪光重新播一遍（导出很快，不能跟着 exporting 走） */
  const [snap, setSnap] = useState(0)
  const exportPage = async () => {
    if (!page || exporting) return
    setExporting(true)
    setSnap((n) => n + 1)
    setSel(null)
    setDrawMode(false)
    try {
      const canvas = await renderPage(page, 3)
      const blob = await canvasToBlob(canvas, 'image/png')
      const r = await shareFile(blob, `手账-${page.date}.png`, `${cnDate(page.date)}的手账`)
      if (r === 'saved') toast('已保存图片')
    } catch (e) {
      toast(e instanceof Error ? e.message : '导出失败')
    } finally {
      setExporting(false)
    }
  }

  const back = async () => {
    const p = pageRef.current
    if (p && dirty.current) {
      dirty.current = false
      await trackSave(persist(p, true)).catch(() => undefined)
    }
    onBack()
  }

  const ink = PAPERS[page?.paper ?? 'grid'].ink
  const canPinComment =
    selected?.kind === 'sticker' && !isDecoItem(selected) && Boolean(selected.comment?.trim())

  return (
    <div className="editor">
      <header className="topbar">
        <button className="tb-btn" onClick={back} aria-label="返回">
          <Icon name="chevron-left" size={18} />
          返回
        </button>
        <div className="tb-title">
          {cnDate(date)} <small>{weekday(date)}</small>
        </div>
        <div className="tb-actions">
          <button className="tb-icon" disabled={!canUndo} onClick={undo} aria-label="撤销">
            <Icon name="undo" size={20} />
          </button>
          <button className="tb-icon" disabled={!canRedo} onClick={redo} aria-label="重做">
            <Icon name="redo" size={20} />
          </button>
          <button className="tb-btn accent" disabled={!page?.items.length || exporting} onClick={exportPage}>
            {exporting ? (
              '…'
            ) : (
              <>
                <Icon name="share" size={15} />
                分享
              </>
            )}
          </button>
        </div>
      </header>

      <div className="stage-wrap" ref={wrapRef}>
        <div className="stage-box" style={{ width: PAGE_W * k, height: PAGE_H * k }}>
          {page && (
            <div
              ref={stageRef}
              className={'stage' + (drawMode ? ' drawing-active' : '')}
              style={{ width: PAGE_W, height: PAGE_H, transform: `scale(${k})`, ...paperCss(page.paper) }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              <div className="page-head" style={{ color: ink, fontFamily: TIP_FONT }}>
                <div className="ph-left">
                  <span className="ph-date">{cnDate(date)}</span>
                  <span className="ph-week">{weekday(date)}</span>
                </div>
                <button
                  className="ph-mood"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => !drawMode && setSheet('mood')}
                  aria-label="天气和心情"
                >
                  <span className="pop-swap" key={page.weather + page.mood}>
                    <WeatherIcon value={page.weather} size={20} />
                    <MoodIcon value={page.mood} size={20} />
                  </span>
                </button>
                <i style={{ borderColor: ink }} />
              </div>

              {page.items.length === 0 && !drawMode && (
                <div className="stage-empty" style={{ color: ink }}>
                  <div className="big">
                    <Icon name="camera-illust" size={46} />
                  </div>
                  拍一张今天的小东西
                  <br />
                  自动抠成贴纸、配一句评语
                </div>
              )}

              {page.items.map((it) => {
                if (it.kind === 'stroke') {
                  const hasTransform = it.x !== 0 || it.y !== 0 || it.rot !== 0 || it.scale !== 1
                  return (
                    <svg
                      key={it.id}
                      className="stroke-item"
                      viewBox={`0 0 ${PAGE_W} ${PAGE_H}`}
                      width={PAGE_W}
                      height={PAGE_H}
                      aria-hidden="true"
                    >
                      <g
                        transform={
                          hasTransform ? `translate(${it.x} ${it.y}) rotate(${it.rot}) scale(${it.scale})` : undefined
                        }
                      >
                        <path
                          d={strokePathD(it.points)}
                          fill="none"
                          stroke={it.color}
                          strokeWidth={it.width}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeOpacity={it.pen === 'highlighter' ? 0.36 : 0.92}
                        />
                      </g>
                    </svg>
                  )
                }
                return (
                  <div
                    key={it.id}
                    data-id={it.id}
                    className={'item ' + it.kind + (dragId === it.id ? ' dragging' : '')}
                    style={{
                      left: it.x,
                      top: it.y,
                      transform: `translate(-50%,-50%) rotate(${it.rot}deg) scale(${it.scale})`,
                    }}
                  >
                    {/* 入场 / 拎起的动效都做在里面这层，不碰外层的定位变换 */}
                    <div
                      className={'item-in' + (fresh.current.has(it.id) ? ' slap' : '')}
                      style={{ animationDelay: (introDelay.current.get(it.id) ?? 0) + 'ms' }}
                    >
                      {it.kind === 'sticker' ? (
                        <StickerImg
                          imgId={it.imgId}
                          w={it.w}
                          h={it.h}
                          className={'sticker-img' + (it.flipX ? ' flipped' : '')}
                        />
                      ) : (
                        <TipView text={it.text} style={it.style} color={it.color} />
                      )}
                    </div>
                  </div>
                )
              })}

              {/* 磁吸辅助线与角度提示 */}
              {snapGuides.x && <div className="snap-guide snap-guide-v" style={{ left: PAGE_W / 2 }} aria-hidden="true" />}
              {snapGuides.y && <div className="snap-guide snap-guide-h" style={{ top: PAGE_H / 2 }} aria-hidden="true" />}
              {snapGuides.rot !== null && (
                <div className="snap-angle-pill" aria-hidden="true">
                  {snapGuides.rot}°
                </div>
              )}

              {/* 选中框单独画在最上层：不管元素被谁压着，缩放把手都点得到 */}
              {bursts.map((b) => (
                <Sparkles key={b.key} x={b.x} y={b.y} />
              ))}

              {!drawMode && selected && selected.kind !== 'stroke' && selSize && (
                <div
                  className={'sel-overlay' + (dragId ? ' dragging' : '')}
                  style={{
                    left: selected.x,
                    top: selected.y,
                    width: selSize.w * selected.scale + 10,
                    height: selSize.h * selected.scale + 10,
                    transform: `translate(-50%,-50%) rotate(${selected.rot}deg)`,
                  }}
                >
                  <div className="handle" data-handle>
                    <Icon name="resize-handle" size={15} />
                  </div>
                </div>
              )}

              {/* 自由画笔交互层 */}
              {drawMode && (
                <>
                  <div className="draw-mode-badge" aria-hidden="true">
                    <Icon name="pen" size={12} active />
                    {drawPen === 'highlighter' ? '荧光笔绘制中' : '画笔绘制中'}
                  </div>
                  <svg
                    className="draw-layer"
                    viewBox={`0 0 ${PAGE_W} ${PAGE_H}`}
                    width={PAGE_W}
                    height={PAGE_H}
                    onPointerDown={onDrawDown}
                    onPointerMove={onDrawMove}
                    onPointerUp={finishDrawStroke}
                    onPointerCancel={finishDrawStroke}
                  >
                    {draftPoints && draftPoints.length > 0 && (
                      <path
                        d={strokePathD(draftPoints)}
                        fill="none"
                        stroke={drawColor}
                        strokeWidth={currentDrawWidth}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeOpacity={drawPen === 'highlighter' ? 0.36 : 0.92}
                      />
                    )}
                  </svg>
                </>
              )}
            </div>
          )}
          {snap > 0 && <i className="shutter" key={snap} />}
        </div>
      </div>

      {crossDateJump && onSwitchDate && !activePhoto && (
        <button className="cross-date-pill" onClick={() => switchToDate(crossDateJump)}>
          已贴到 {cnDate(crossDateJump)} · <em>去看看</em>
          <Icon name="chevron-right" size={14} />
        </button>
      )}

      {drawMode ? (
        <nav className="draw-bar" key="draw" aria-label="画笔工具栏">
          <div className="draw-bar-row">
            <div className="draw-pen-seg" role="tablist" aria-label="笔刷类型">
              <button
                className={drawPen === 'pen' ? 'on' : ''}
                onClick={() => {
                  setDrawPen('pen')
                  hapticLight()
                }}
              >
                钢笔
              </button>
              <button
                className={drawPen === 'highlighter' ? 'on' : ''}
                onClick={() => {
                  setDrawPen('highlighter')
                  hapticLight()
                }}
              >
                荧光笔
              </button>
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
            <button className="draw-undo-btn" disabled={!hasStroke} onClick={undoLastStroke} aria-label="撤销上一笔">
              <Icon name="undo" size={15} />
              撤一笔
            </button>
          </div>
          <div className="draw-bar-row">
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
            <button className="draw-done-btn" onClick={exitDrawMode}>
              完成
            </button>
          </div>
        </nav>
      ) : selected && selected.kind !== 'stroke' ? (
        <nav className="toolbar selected-bar" key="selected">
          {selected.kind === 'tip' ? (
            <Tool icon={<Icon name="edit" size={21} />} label="编辑" onClick={() => setSheet('tip')} />
          ) : !isDecoItem(selected) ? (
            <Tool icon={<Icon name="search" size={21} />} label="查看" onClick={() => setViewing(selected.id)} />
          ) : null}
          {canPinComment && selected.kind === 'sticker' && (
            <Tool
              icon={<Icon name="pin" size={21} />}
              label="评语贴页"
              onClick={() => pinCommentAsTip(selected, selected.comment!)}
            />
          )}
          {selected.kind === 'sticker' && (
            <Tool
              icon={<Icon name="flip-h" size={21} active={Boolean(selected.flipX)} />}
              label="翻转"
              active={Boolean(selected.flipX)}
              onClick={toggleFlipX}
            />
          )}
          <Tool icon={<Icon name="layer-up" size={21} />} label="上移" onClick={() => reorder(1)} />
          <Tool icon={<Icon name="layer-down" size={21} />} label="下移" onClick={() => reorder(-1)} />
          <Tool icon={<Icon name="copy" size={21} />} label="复制" onClick={duplicate} />
          <Tool icon={<Icon name="trash" size={21} />} label="删除" onClick={removeSel} />
          <Tool icon={<Icon name="check" size={21} />} label="完成" onClick={() => setSel(null)} />
        </nav>
      ) : (
        <nav className="toolbar" key="main">
          <Tool icon={<Icon name="camera" size={21} />} label="拍照" primary onClick={() => takePhoto('camera')} />
          <Tool icon={<Icon name="album" size={21} />} label="相册" onClick={() => takePhoto('album')} />
          <Tool icon={<Icon name="stickers" size={21} />} label="贴纸" onClick={() => setSheet('library')} />
          <Tool icon={<Icon name="text" size={21} />} label="文字" onClick={addText} />
          <Tool icon={<Icon name="pen" size={21} />} label="画笔" onClick={enterDrawMode} />
          <Tool icon={<Icon name="paper" size={21} />} label="纸张" onClick={() => setSheet('paper')} />
          <Tool icon={<Icon name="mood" size={21} />} label="心情" onClick={() => setSheet('mood')} />
        </nav>
      )}

      {sheet === 'paper' && page && (
        <Sheet title="换张纸" onClose={() => setSheet(null)}>
          <div className="paper-grid">
            {(Object.keys(PAPERS) as PaperKind[]).map((kind) => (
              <button
                key={kind}
                className={'paper-swatch' + (page.paper === kind ? ' on' : '')}
                onClick={() => commit((p) => ({ ...p, paper: kind }))}
              >
                <span style={paperCss(kind)} />
                {PAPERS[kind].name}
              </button>
            ))}
          </div>
        </Sheet>
      )}

      {sheet === 'mood' && page && (
        <Sheet title="今天的天气和心情" onClose={() => setSheet(null)}>
          <div className="emoji-row">
            {WEATHER_KEYS.map((w) => (
              <button
                key={w}
                className={normalizeWeather(page.weather) === w ? 'on' : ''}
                aria-label={WEATHER_LABELS[w]}
                title={WEATHER_LABELS[w]}
                onClick={() => commit((p) => ({ ...p, weather: w }))}
              >
                <WeatherIcon value={w} size={26} />
              </button>
            ))}
          </div>
          <div className="emoji-row">
            {MOOD_KEYS.map((m) => (
              <button
                key={m}
                className={normalizeMood(page.mood) === m ? 'on' : ''}
                aria-label={MOOD_LABELS[m]}
                title={MOOD_LABELS[m]}
                onClick={() => commit((p) => ({ ...p, mood: m }))}
              >
                <MoodIcon value={m} size={26} />
              </button>
            ))}
          </div>
        </Sheet>
      )}

      {sheet === 'library' && (
        <LibraryPickerSheet
          library={library}
          filter={libFilter}
          onFilter={setLibFilter}
          onPick={addFromLibrary}
          onClose={() => setSheet(null)}
        />
      )}

      {sheet === 'tip' && selected?.kind === 'tip' && (
        <Sheet onClose={closeTipSheet}>
          <textarea
            className="tip-textarea"
            autoFocus
            rows={2}
            maxLength={60}
            placeholder="写点什么…"
            value={selected.text}
            onFocus={(e) => selected.text === '写点什么' && e.target.select()}
            onChange={(e) => patchItem(selected.id, { text: e.target.value })}
          />
          <div className="style-row">
            {TIP_STYLES.map((s) => (
              <button
                key={s.key}
                className={selected.style === s.key ? 'on' : ''}
                onClick={() => patchItem(selected.id, { style: s.key }, true)}
              >
                <TipView text={s.name} style={s.key} color={selected.color} />
              </button>
            ))}
          </div>
          <div className="color-row">
            {TIP_COLORS.map((c) => (
              <button
                key={c}
                className={selected.color === c ? 'on' : ''}
                style={{ background: c }}
                aria-label={'颜色 ' + c}
                onClick={() => patchItem(selected.id, { color: c }, true)}
              />
            ))}
            <button className="btn small" onClick={closeTipSheet}>
              完成
            </button>
          </div>
        </Sheet>
      )}

      {viewed && (
        <Viewer
          item={viewed}
          meta={library.find((s) => s.imgId === viewed.imgId)}
          library={library}
          pageDate={date}
          weather={page?.weather}
          mood={page?.mood}
          recentComments={recentComments.filter((c) => c !== viewed.comment)}
          onChange={(comment) => patchItem(viewed.id, { comment }, true)}
          onPinComment={(text) => pinCommentAsTip(viewed, text)}
          onClose={() => setViewing(null)}
        />
      )}

      {activePhoto && (
        <CaptureSheet
          key={captureSeq}
          photo={activePhoto}
          library={library}
          pageDate={date}
          weather={page?.weather}
          mood={page?.mood}
          recentComments={recentComments}
          queueIndex={photoBatch.index}
          queueTotal={photoBatch.total}
          onCancel={shiftPhotoQueue}
          onDone={onCaptureDone}
        />
      )}
    </div>
  )
}

function Tool({
  icon,
  label,
  onClick,
  primary,
  active,
}: {
  icon: ReactNode
  label: string
  onClick: () => void
  primary?: boolean
  active?: boolean
}) {
  return (
    <button className={'tool' + (primary ? ' primary' : '') + (active ? ' active' : '')} onClick={onClick}>
      <span>{icon}</span>
      {label}
    </button>
  )
}

function LibraryPickerSheet({
  library,
  filter,
  onFilter,
  onPick,
  onClose,
}: {
  library: StickerMeta[]
  filter: string
  onFilter: (next: string) => void
  onPick: (s: StickerMeta) => void
  onClose: () => void
}) {
  const userCount = library.filter((s) => !isDecoMeta(s)).length
  const decoCount = library.filter(isDecoMeta).length

  const userCats = [
    ...new Set(
      library
        .filter((s) => !isDecoMeta(s))
        .map((s) => s.category)
        .filter(Boolean),
    ),
  ] as Category[]

  const decoGroups = DECO_GROUP_ORDER.filter((g) =>
    library.some((s) => isDecoMeta(s) && (s as DecoMeta).decoGroup === g),
  )

  const activeFilter =
    filter === 'all' ||
    (filter === 'src:mine' && userCount > 0) ||
    (filter === 'src:deco' && decoCount > 0) ||
    (filter.startsWith('deco:') && decoGroups.includes(filter.slice(5) as DecoGroup)) ||
    (filter.startsWith('cat:') && userCats.includes(filter.slice(4) as Category))
      ? filter
      : 'all'

  const shown =
    activeFilter === 'all'
      ? library
      : activeFilter === 'src:mine'
        ? library.filter((s) => !isDecoMeta(s))
        : activeFilter === 'src:deco'
          ? library.filter(isDecoMeta)
          : activeFilter.startsWith('deco:')
            ? library.filter((s) => isDecoMeta(s) && (s as DecoMeta).decoGroup === activeFilter.slice(5))
            : library.filter((s) => !isDecoMeta(s) && s.category === activeFilter.slice(4))

  return (
    <Sheet title="选择贴纸" onClose={onClose}>
      {library.length === 0 ? (
        <div className="empty-note">还没有贴纸，拍一张照片就有啦</div>
      ) : (
        <>
          <div className="chips stk-editor-chips">
            <button className={activeFilter === 'all' ? 'on' : ''} onClick={() => onFilter('all')}>
              全部
            </button>
            {userCount > 0 && (
              <button className={activeFilter === 'src:mine' ? 'on' : ''} onClick={() => onFilter('src:mine')}>
                我拍的
              </button>
            )}
            {decoCount > 0 && (
              <button className={activeFilter === 'src:deco' ? 'on' : ''} onClick={() => onFilter('src:deco')}>
                装饰贴纸
              </button>
            )}
            {(userCats.length > 0 || decoGroups.length > 0) && <i className="stk-chip-sep" aria-hidden="true" />}
            {userCats.map((c) => (
              <button
                key={'cat:' + c}
                className={activeFilter === 'cat:' + c ? 'on' : ''}
                onClick={() => onFilter('cat:' + c)}
              >
                <ThingIcon thing={{ name: '', category: c }} size={13} />
                {CATEGORY_NAME[c] ?? c}
              </button>
            ))}
            {decoGroups.map((g) => (
              <button
                key={'deco:' + g}
                className={activeFilter === 'deco:' + g ? 'on' : ''}
                onClick={() => onFilter('deco:' + g)}
              >
                <DecoGroupIcon group={g} size={13} />
                {DECO_GROUP_LABELS[g]}
              </button>
            ))}
          </div>
          <div className="lib-grid stk-editor-grid" key={activeFilter}>
            {shown.map((s, i) => (
              <button
                key={s.imgId}
                className="lib-cell stk-editor-cell"
                style={cssVars({ '--i': Math.min(i, 11) })}
                onClick={() => onPick(s)}
              >
                <StickerImg imgId={s.imgId} />
                {s.label && <em>{s.label}</em>}
              </button>
            ))}
          </div>
        </>
      )}
    </Sheet>
  )
}
