// 手账编辑页：一天一页，贴纸和文字支持拖动、双指缩放旋转、磁吸对齐、锁定、一键排版、翻转、置底/置顶涂鸦与整笔擦除
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { inferThingFromCustomName, rerollComment } from '../ai/comment'
import { CATEGORY_NAME } from '../ai/taxonomy'
import type { Category } from '../ai/taxonomy'
import { cnDate, weekday } from '../lib/dates'
import { hapticLight, hapticMedium } from '../lib/haptics'
import { primeImageUrl } from '../lib/images'
import { pickPhotos, shareFile } from '../lib/platform'
import { canvasToBlob, renderPage } from '../lib/render'
import { trackSave } from '../lib/saver'
import { addToLibrary, deletePage, listPages, loadLibrary, loadPage, saveImage, savePage, saveThumb } from '../lib/store'
import { PAPERS, TIP_COLORS, TIP_FONT, TIP_STYLES, paperCss } from '../lib/tipstyle'
import { PAGE_H, PAGE_W, uid } from '../lib/types'
import type { Item, Page, PaperKind, StickerItem, StickerMeta, TipItem } from '../lib/types'
import { CaptureSheet } from './CaptureSheet'
import type { CaptureResult } from './CaptureSheet'
import { DatePickerSheet } from './DatePickerSheet'
import { Sheet, StickerImg, TipView, toast } from './common'
import './editor-extra.css'
import { Sparkles } from './fx'
import {
  Icon,
  MOOD_KEYS,
  MOOD_LABELS,
  MoodIcon,
  WEATHER_KEYS,
  WEATHER_LABELS,
  WeatherIcon,
} from './icons'
import './stickers.css'
import { isDecoMeta } from './Stickers'
import type { DecoMeta } from './Stickers'
import { Viewer } from './Viewer'
import { LAYOUT_PRESETS, applyAutoLayout } from './editor/auto-layout'
import type { LayoutPreset } from './editor/auto-layout'
import { DraftStrokeSvg, DrawingOverlay, DrawingToolbar, StrokeSvg, useDrawing } from './editor/DrawingLayer'
import { EditorMainBar, EditorSelectedBar, EditorTopbar, LayoutSheet, LockIcon } from './editor/EditorToolbar'
import { LibraryPickerSheet } from './editor/LibraryPickerSheet'
import { useCanvasGestures } from './editor/useCanvasGestures'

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

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const rand = (a: number, b: number) => a + Math.random() * (b - a)

const BREAK_AFTER_RE = /[，。！？；、：,.!?; ]/
const NO_LINE_START_RE = /[，。！？；、：,.!?;”’）》】…]/

function charUnits(ch: string): number {
  return /[\u0020-\u007e]/.test(ch) ? 0.55 : 1
}

/** 将长评语按约 maxUnits 字/行平衡断行（优先标点处折行），避免单行气泡超出画布左右边界 */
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

/** 本地降级今日小结文案（当未传入 onGenerateSummary 时使用） */
function buildFallbackSummary(page: Page, lib: StickerMeta[]): string {
  const weatherLabel = WEATHER_LABELS[page.weather] ?? '好天气'
  const moodLabel = MOOD_LABELS[page.mood] ?? '平静'
  const mainStickers = page.items.filter((it): it is StickerItem => it.kind === 'sticker' && !isDecoItem(it))
  const labelMap = new Map(lib.map((s) => [s.imgId, s.label?.trim()]))
  const labels: string[] = []
  for (const st of mainStickers) {
    const name = labelMap.get(st.imgId)
    if (name && !labels.includes(name)) labels.push(name)
    if (labels.length >= 2) break
  }
  const dateLabel = cnDate(page.date)
  if (labels.length > 0) {
    return `${dateLabel} · ${weatherLabel}，${moodLabel}地收下「${labels.join('、')}」等 ${mainStickers.length} 枚日常小确幸`
  }
  if (mainStickers.length > 0) {
    return `${dateLabel} · ${weatherLabel}，${moodLabel}地把 ${mainStickers.length} 帧日常悄悄夹进手账里`
  }
  return `${dateLabel} · ${weatherLabel}，${moodLabel}的一天也要留一页给今天`
}

type SheetKind = null | 'paper' | 'mood' | 'library' | 'tip' | 'layout' | 'date'

interface Props {
  date: string
  /** 最近的手账页列表（用于跨页评语去重） */
  pages?: Page[]
  /** 批量导入的多张照片队列 */
  initialPhotos?: Blob[]
  /** 从贴纸库带过来的、要贴上的贴纸 */
  initialSticker?: StickerMeta | null
  /** 切换到其他日期的手账页 */
  onSwitchDate?: (date: string) => void
  /** 打开翻页阅读器 */
  onOpenReader?: (date: string) => void
  /** 生成今日小结文案 */
  onGenerateSummary?: (page: Page, lib: StickerMeta[]) => string
  onBack: () => void
}

export function Editor({
  date,
  pages,
  initialPhotos,
  initialSticker,
  onSwitchDate,
  onOpenReader,
  onGenerateSummary,
  onBack,
}: Props) {
  const [page, setPage] = useState<Page | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [sheet, setSheet] = useState<SheetKind>(null)
  /** 正在点开看的贴纸 */
  const [viewing, setViewing] = useState<string | null>(null)
  /** 最近一次应用的一键排版预设 */
  const [lastLayoutPreset, setLastLayoutPreset] = useState<LayoutPreset | null>(null)
  /** 多图导入队列：依次送进 CaptureSheet 处理，同时保留本批总张数用于显示 第 X / Y 张 */
  const [photoBatch, setPhotoBatch] = useState<{ items: Blob[]; total: number; index: number }>(() => {
    const seed = initialPhotos && initialPhotos.length > 0 ? [...initialPhotos] : []
    return { items: seed, total: seed.length, index: 0 }
  })
  const [captureSeq, setCaptureSeq] = useState(0)
  const [crossDateJump, setCrossDateJump] = useState<string | null>(null)

  const [library, setLibrary] = useState<StickerMeta[]>([])
  const [libFilter, setLibFilter] = useState<string>('all')
  const [loadedMarkedDates, setLoadedMarkedDates] = useState<string[] | null>(null)
  const [k, setK] = useState(1)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  /** 贴纸落到纸上时迸出的小星星 */
  const [bursts, setBursts] = useState<{ key: string; x: number; y: number }[]>([])

  const pageRef = useRef<Page | null>(null)
  const selRef = useRef<string | null>(null)
  const kRef = useRef(1)
  const dirty = useRef(false)
  const history = useRef<Page[]>([])
  const future = useRef<Page[]>([])
  const wrapRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  /** 打开页面时各元素错峰入场的延迟（毫秒），播完就清掉 */
  const introDelay = useRef(new Map<string, number>())
  /** 这次新贴上去的贴纸：入场用「啪地贴上」的动画 */
  const fresh = useRef(new Set<string>())
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  pageRef.current = page
  selRef.current = sel
  kRef.current = k

  const activePhoto = photoBatch.items[0] ?? null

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

  const flushDirty = useCallback(async () => {
    const p = pageRef.current
    if (p && dirty.current) {
      dirty.current = false
      await trackSave(persist(p, true)).catch(() => undefined)
    }
  }, [persist])

  // ---------- 修改 / 撤销 / 重做 ----------
  const snapshot = useCallback(() => {
    if (!pageRef.current) return
    history.current.push(pageRef.current)
    if (history.current.length > 40) history.current.shift()
    future.current = []
    setCanUndo(true)
    setCanRedo(false)
  }, [])

  const commit = useCallback(
    (fn: (p: Page) => Page, record = true) => {
      if (!pageRef.current) return
      if (record) snapshot()
      dirty.current = true
      setPage((p) => (p ? { ...fn(p), updatedAt: Date.now() } : p))
    },
    [snapshot],
  )

  const patchItem = useCallback(
    (id: string, patch: Partial<Item>, record = false) =>
      commit((p) => ({ ...p, items: p.items.map((it) => (it.id === id ? ({ ...it, ...patch } as Item) : it)) }), record),
    [commit],
  )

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

  // ---------- 自由手绘 Hook ----------
  const drawing = useDrawing({
    stageRef,
    pageRef,
    snapshot,
    commit,
    onEnter: useCallback(() => {
      setSel(null)
      setSheet(null)
    }, []),
  })

  // ---------- 画布手势 Hook ----------
  const gestures = useCanvasGestures({
    stageRef,
    pageRef,
    selRef,
    kRef,
    drawMode: drawing.drawMode,
    isDecoItem,
    setSel,
    setViewing,
    openTipSheet: useCallback(() => setSheet('tip'), []),
    snapshot,
    commit,
  })

  // ---------- 加载 ----------
  useEffect(() => {
    let alive = true
    history.current = []
    future.current = []
    setCanUndo(false)
    setCanRedo(false)
    setSel(null)
    setViewing(null)
    setLastLayoutPreset(null)
    drawing.resetDrawing()
    gestures.resetGestures()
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

    const targetSize = r.style === 'polaroid' || r.style === 'stamp' ? 150 : 170
    const { targetDate } = r
    if (targetDate && targetDate !== date) {
      const targetPage = await loadPage(targetDate)
      const st = stickerFromMeta(meta, targetPage.items, targetSize, {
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

    const st = stickerFromMeta(meta, pageRef.current?.items ?? [], targetSize, {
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
    if (!onSwitchDate || targetDate === date) return
    setCrossDateJump(null)
    await flushDirty()
    onSwitchDate(targetDate)
  }

  const openReader = async (targetDate: string) => {
    if (!onOpenReader) return
    await flushDirty()
    onOpenReader(targetDate)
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

  /** 一键生成并插入「今日小结」便签（记入撤销栈） */
  const insertDailySummary = () => {
    const curPage = pageRef.current
    if (!curPage) return
    const raw = (onGenerateSummary ? onGenerateSummary(curPage, library) : buildFallbackSummary(curPage, library))
      .trim()
      .slice(0, 100)
    if (!raw) return
    const wrapped = wrapPinComment(raw, 18)
    const bottomCrowded = curPage.items.some((it) => it.kind === 'sticker' && it.y + (it.h * it.scale) / 2 > 528)
    const tipY = bottomCrowded ? 86 : PAGE_H - 42
    const tip: TipItem = {
      id: uid(),
      kind: 'tip',
      text: wrapped.text,
      style: 'tape',
      color: TIP_COLORS[1],
      x: PAGE_W / 2,
      y: tipY,
      rot: 0,
      scale: 0.92,
    }
    commit((p) => ({ ...p, items: [...p.items, tip] }))
    setSel(tip.id)
    setSheet(null)
    hapticMedium()
    toast('已贴上今日小结')
  }

  /** 应用一键自动排版预设（记入撤销栈） */
  const applyLayoutPreset = (preset: LayoutPreset) => {
    commit((p) => ({ ...p, items: applyAutoLayout(p.items, preset) }))
    setLastLayoutPreset(preset)
    setSel(null)
    hapticMedium()
    const meta = LAYOUT_PRESETS.find((p) => p.key === preset)
    if (meta) toast(`已应用「${meta.name}」排版`)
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
    if (!sel || selected?.locked) return
    // 删贴纸时，挂在它上面的未锁定文字也一起拿掉（锁定的文字保留并解除锚定）
    commit((p) => ({
      ...p,
      items: p.items
        .filter((it) => it.locked || (it.id !== sel && !(it.kind === 'tip' && it.anchor === sel)))
        .map((it) => (it.kind === 'tip' && it.anchor === sel ? { ...it, anchor: undefined } : it)),
    }))
    setSel(null)
    setSheet(null)
    hapticLight()
  }

  const reorder = (dir: 1 | -1) => {
    if (!sel || selected?.locked) return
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

  const toggleLock = () => {
    if (!selected || selected.kind === 'stroke') return
    const nextLocked = !selected.locked
    patchItem(selected.id, { locked: nextLocked }, true)
    hapticLight()
    toast(nextLocked ? '已锁定元素' : '已解锁元素')
  }

  const toggleFlipX = () => {
    if (!selected || selected.kind !== 'sticker' || selected.locked) return
    patchItem(selected.id, { flipX: !selected.flipX }, true)
    hapticLight()
  }

  const duplicate = () => {
    if (!selected) return
    const copy = {
      ...selected,
      id: uid(),
      locked: false,
      x: clamp(selected.x + 18, 0, PAGE_W),
      y: clamp(selected.y + 18, 0, PAGE_H),
    }
    commit((p) => ({ ...p, items: [...p.items, copy] }))
    setSel(copy.id)
    hapticLight()
  }

  const closeTipSheet = () => {
    setSheet(null)
    if (selected?.kind === 'tip' && !selected.text.trim() && !selected.locked) removeSel()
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
    drawing.resetDrawing()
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
    await flushDirty()
    onBack()
  }

  const ink = PAPERS[page?.paper ?? 'grid'].ink
  const canPinComment =
    selected?.kind === 'sticker' && !isDecoItem(selected) && Boolean(selected.comment?.trim())
  const hasLayoutTarget = Boolean(page?.items.some((it) => it.kind === 'sticker' && !it.locked))
  const hasLockedItems = Boolean(page?.items.some((it) => it.locked))

  // 与 render.ts 保持一致：置底涂鸦先画在最底层，其余贴纸/文字/涂鸦按原顺序渲染
  const backStrokes = useMemo(
    () => (page ? page.items.filter((it) => it.kind === 'stroke' && it.layer === 'back') : []),
    [page],
  )
  const foregroundItems = useMemo(
    () => (page ? page.items.filter((it) => !(it.kind === 'stroke' && it.layer === 'back')) : []),
    [page],
  )

  // 打开日期选择器时刷新本地已有记录日期，确保小红点/暖点标记准确
  useEffect(() => {
    if (sheet !== 'date') return
    let alive = true
    listPages()
      .then((all) => {
        if (!alive) return
        setLoadedMarkedDates(all.filter((p) => p.items.length > 0).map((p) => p.date))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [sheet])

  const markedDates = useMemo(() => {
    const out = new Set<string>()
    if (loadedMarkedDates) {
      for (const d of loadedMarkedDates) out.add(d)
    } else if (pages) {
      for (const p of pages) {
        if (p.items.length > 0) out.add(p.date)
      }
    }
    if (page) {
      if (page.items.length > 0) out.add(page.date)
      else out.delete(page.date)
    }
    return out
  }, [loadedMarkedDates, pages, page])

  return (
    <div className="editor">
      <EditorTopbar
        date={date}
        canUndo={canUndo}
        canRedo={canRedo}
        canExport={Boolean(page?.items.length)}
        exporting={exporting}
        onBack={back}
        onSwitchDate={onSwitchDate ? switchToDate : undefined}
        onOpenDatePicker={onSwitchDate ? () => setSheet('date') : undefined}
        onOpenReader={onOpenReader ? openReader : undefined}
        onUndo={undo}
        onRedo={redo}
        onExport={exportPage}
      />

      <div className="stage-wrap" ref={wrapRef}>
        <div className="stage-box" style={{ width: PAGE_W * k, height: PAGE_H * k }}>
          {page && (
            <div
              ref={stageRef}
              className={'stage' + (drawing.drawMode ? ' drawing-active' : '')}
              style={{ width: PAGE_W, height: PAGE_H, transform: `scale(${k})`, ...paperCss(page.paper) }}
              onPointerDown={gestures.onPointerDown}
              onPointerMove={gestures.onPointerMove}
              onPointerUp={gestures.onPointerUp}
              onPointerCancel={gestures.onPointerUp}
            >
              <div className="page-head" style={{ color: ink, fontFamily: TIP_FONT }}>
                <div className="ph-left">
                  <span className="ph-date">{cnDate(date)}</span>
                  <span className="ph-week">{weekday(date)}</span>
                </div>
                <button
                  className="ph-mood"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => !drawing.drawMode && setSheet('mood')}
                  aria-label="天气和心情"
                >
                  <span className="pop-swap" key={page.weather + page.mood}>
                    <WeatherIcon value={page.weather} size={20} />
                    <MoodIcon value={page.mood} size={20} />
                  </span>
                </button>
                <i style={{ borderColor: ink }} />
              </div>

              {page.items.length === 0 && !drawing.drawMode && (
                <div className="stage-empty" style={{ color: ink }}>
                  <div className="big">
                    <Icon name="camera-illust" size={46} />
                  </div>
                  拍一张今天的小东西
                  <br />
                  自动抠成贴纸、配一句评语
                </div>
              )}

              {/* 1. 置底涂鸦层（在贴纸与文字下方，与 render.ts 一致） */}
              {backStrokes.map((it) => (it.kind === 'stroke' ? <StrokeSvg key={it.id} stroke={it} /> : null))}

              {drawing.drawMode &&
                drawing.drawLayer === 'back' &&
                drawing.drawTool !== 'eraser' &&
                drawing.draftPoints && (
                  <DraftStrokeSvg
                    points={drawing.draftPoints}
                    color={drawing.drawColor}
                    width={drawing.currentDrawWidth}
                    pen={drawing.drawTool}
                  />
                )}

              {/* 2. 贴纸、文字与常规/置顶涂鸦 */}
              {foregroundItems.map((it) => {
                if (it.kind === 'stroke') {
                  return <StrokeSvg key={it.id} stroke={it} />
                }
                return (
                  <div
                    key={it.id}
                    data-id={it.id}
                    className={
                      'item ' +
                      it.kind +
                      (gestures.dragId === it.id ? ' dragging' : '') +
                      (it.locked ? ' locked' : '')
                    }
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

              {drawing.drawMode &&
                drawing.drawLayer === 'front' &&
                drawing.drawTool !== 'eraser' &&
                drawing.draftPoints && (
                  <DraftStrokeSvg
                    points={drawing.draftPoints}
                    color={drawing.drawColor}
                    width={drawing.currentDrawWidth}
                    pen={drawing.drawTool}
                  />
                )}

              {/* 磁吸辅助线与角度提示 */}
              {gestures.snapGuides.x && (
                <div className="snap-guide snap-guide-v" style={{ left: PAGE_W / 2 }} aria-hidden="true" />
              )}
              {gestures.snapGuides.y && (
                <div className="snap-guide snap-guide-h" style={{ top: PAGE_H / 2 }} aria-hidden="true" />
              )}
              {gestures.snapGuides.rot !== null && (
                <div className="snap-angle-pill" aria-hidden="true">
                  {gestures.snapGuides.rot}°
                </div>
              )}

              {/* 贴纸落下的小星星 */}
              {bursts.map((b) => (
                <Sparkles key={b.key} x={b.x} y={b.y} />
              ))}

              {/* 选中框单独画在最上层：未锁定时显示缩放把手，锁定时显示锁标 */}
              {!drawing.drawMode && selected && selected.kind !== 'stroke' && selSize && (
                <div
                  className={
                    'sel-overlay' +
                    (gestures.dragId ? ' dragging' : '') +
                    (selected.locked ? ' is-locked' : '')
                  }
                  style={{
                    left: selected.x,
                    top: selected.y,
                    width: selSize.w * selected.scale + 10,
                    height: selSize.h * selected.scale + 10,
                    transform: `translate(-50%,-50%) rotate(${selected.rot}deg)`,
                  }}
                >
                  {selected.locked ? (
                    <div className="sel-lock-badge" aria-label="已锁定">
                      <LockIcon locked size={12} />
                    </div>
                  ) : (
                    <div className="handle" data-handle>
                      <Icon name="resize-handle" size={15} />
                    </div>
                  )}
                </div>
              )}

              {/* 自由画笔 / 橡皮擦交互层 */}
              {drawing.drawMode && (
                <DrawingOverlay
                  drawTool={drawing.drawTool}
                  drawLayer={drawing.drawLayer}
                  eraserPos={drawing.eraserPos}
                  onDrawDown={drawing.onDrawDown}
                  onDrawMove={drawing.onDrawMove}
                  onDrawUp={drawing.finishDrawStroke}
                />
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

      {drawing.drawMode ? (
        <DrawingToolbar
          drawTool={drawing.drawTool}
          setDrawTool={drawing.setDrawTool}
          drawLayer={drawing.drawLayer}
          setDrawLayer={drawing.setDrawLayer}
          drawColor={drawing.drawColor}
          setDrawColor={drawing.setDrawColor}
          drawWidthIdx={drawing.drawWidthIdx}
          setDrawWidthIdx={drawing.setDrawWidthIdx}
          hasStroke={hasStroke}
          undoLastStroke={drawing.undoLastStroke}
          onDone={drawing.exitDrawMode}
        />
      ) : selected && selected.kind !== 'stroke' ? (
        <EditorSelectedBar
          selected={selected}
          isDeco={selected.kind === 'sticker' && isDecoItem(selected)}
          canPinComment={canPinComment}
          onEditTip={() => setSheet('tip')}
          onViewSticker={() => setViewing(selected.id)}
          onPinComment={(st) => pinCommentAsTip(st, st.comment!)}
          onToggleLock={toggleLock}
          onToggleFlipX={toggleFlipX}
          onReorder={reorder}
          onDuplicate={duplicate}
          onRemove={removeSel}
          onDone={() => setSel(null)}
        />
      ) : (
        <EditorMainBar
          onTakePhoto={takePhoto}
          onOpenLibrary={() => setSheet('library')}
          onAddText={addText}
          onEnterDraw={drawing.enterDrawMode}
          onOpenLayout={() => setSheet('layout')}
          onOpenPaper={() => setSheet('paper')}
          onOpenMood={() => setSheet('mood')}
        />
      )}

      {sheet === 'date' && onSwitchDate && (
        <DatePickerSheet
          value={date}
          markedDates={markedDates}
          onSelect={(nextDate) => {
            setSheet(null)
            void switchToDate(nextDate)
          }}
          onClose={() => setSheet(null)}
        />
      )}

      {sheet === 'layout' && page && (
        <LayoutSheet
          hasLayoutTarget={hasLayoutTarget}
          hasLockedItems={hasLockedItems}
          lastPreset={lastLayoutPreset}
          canUndo={canUndo}
          onApplyPreset={applyLayoutPreset}
          onGenerateSummary={insertDailySummary}
          onUndo={undo}
          onClose={() => setSheet(null)}
        />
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
                className={page.weather === w ? 'on' : ''}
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
                className={page.mood === m ? 'on' : ''}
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
            rows={3}
            maxLength={100}
            placeholder="写点什么…"
            value={selected.text}
            onFocus={(e) => selected.text === '写点什么' && e.target.select()}
            onChange={(e) => patchItem(selected.id, { text: e.target.value })}
          />
          <div className="tip-meta-row">
            <button
              type="button"
              className="tip-summary-pill"
              onClick={() => {
                if (!page) return
                const raw = (onGenerateSummary ? onGenerateSummary(page, library) : buildFallbackSummary(page, library))
                  .trim()
                  .slice(0, 100)
                if (!raw) return
                const wrapped = wrapPinComment(raw, 18)
                patchItem(selected.id, { text: wrapped.text }, true)
                hapticLight()
              }}
            >
              <Icon name="sparkles" size={13} active />
              填入今日小结
            </button>
            <span className="tip-char-count">{selected.text.length}/100</span>
          </div>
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
