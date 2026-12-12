// 手账编辑页：一天一页，贴纸和文字支持拖动、双指缩放旋转、磁吸对齐、锁定、一键排版、翻转、置底/置顶涂鸦与整笔擦除
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { generatePageSummary, inferThingFromCustomName, rerollComment } from '../ai/comment'
import { CATEGORY_NAME } from '../ai/taxonomy'
import type { Category } from '../ai/taxonomy'
import { cnDate, weekday } from '../lib/dates'
import { hapticLight, hapticMedium } from '../lib/haptics'
import { MAX_PICK_PHOTOS, pickPhotos, shareFile } from '../lib/platform'
import { canvasToBlob, renderPage } from '../lib/render'
import { trackSave } from '../lib/saver'
import {
  PageConflictError, deletePage, ensurePageThumb, listPageSummaries, loadLibrary, loadPage, saveDraft, savePage, type PageSummary,
} from '../lib/store'
import { PAPERS, TIP_COLORS, TIP_FONT, TIP_STYLES, paperCss } from '../lib/tipstyle'
import { PAGE_H, PAGE_W, uid } from '../lib/types'
import type { Item, Page, PaperKind, StickerItem, StickerMeta, TipItem } from '../lib/types'
import { CaptureSheet } from './CaptureSheet'
import { DraftSheet } from './capture/DraftSheet'
import { startDraft, type PhotoDraft } from './capture/draft'
import type { commitDraft } from './capture/commit'
import { openVersion, saveVersion } from './capture/version'
import { useStickerShapes } from './editor/useStickerShapes'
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
import { arrangeNewStickers, applyAutoLayout } from './editor/auto-layout'
import type { LayoutPreset } from './editor/auto-layout'
import { DraftStrokeSvg, DrawingOverlay, DrawingToolbar, StrokeSvg, useDrawing } from './editor/DrawingLayer'
import { EditorMainBar, EditorSelectedBar, EditorTopbar, LayoutSheet, LockIcon } from './editor/EditorToolbar'
import { LibraryPickerSheet } from './editor/LibraryPickerSheet'
import { useCanvasGestures } from './editor/useCanvasGestures'

type DecoStickerItem = StickerItem & { decorative?: boolean }
const isDecoItem = (it: StickerItem) => Boolean((it as DecoStickerItem).decorative || it.imgId.startsWith('builtin:'))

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

type SheetKind = null | 'paper' | 'mood' | 'library' | 'tip' | 'layout' | 'date'

interface Props {
  date: string
  canLeaveRef: React.RefObject<(() => Promise<boolean>) | null>
  /** 最近的手账页列表（用于跨页评语去重） */
  summaries: PageSummary[]
  /** 批量导入的多张照片队列 */
  initialPhotos?: Blob[]
  initialDraft?: PhotoDraft
  onConsumed?: () => void
  /** 从贴纸库带过来的、要贴上的贴纸 */
  initialSticker?: StickerMeta | null
  /** 切换到其他日期的手账页 */
  onSwitchDate?: (date: string) => void
  /** 打开翻页阅读器 */
  onOpenReader?: (date: string) => void
  onBack: () => void
}

export function Editor({
  date,
  canLeaveRef,
  summaries,
  initialPhotos,
  initialDraft,
  onConsumed,
  initialSticker,
  onSwitchDate,
  onOpenReader,
  onBack,
}: Props) {
  const [page, setPage] = useState<Page | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [sheet, setSheet] = useState<SheetKind>(null)
  /** 正在点开看的贴纸 */
  const [viewing, setViewing] = useState<string | null>(null)
  const [layoutPreview, setLayoutPreview] = useState<LayoutPreset | null>(null)
  const [version, setVersion] = useState<Awaited<ReturnType<typeof openVersion>> | null>(null)
  const [drafts, setDrafts] = useState<PhotoDraft[]>(() => initialDraft ? [initialDraft] : [])
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const draft = drafts[0]
  const creating = useRef(new Map<string, Promise<number>>())
  const [conflict, setConflict] = useState(false)
  const baseVersion = useRef(0)
  const saveQueue = useRef(Promise.resolve())
  const fromHome = useRef(Boolean(initialDraft || initialPhotos?.length))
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

  const enqueuePhotos = useCallback((blobs: Blob[], byDate: boolean) => {
    if (!blobs.length) return
    const added: PhotoDraft[] = []
    for (let i = 0; i < blobs.length; i += MAX_PICK_PHOTOS) {
      added.push(startDraft(date, blobs.slice(i, i + MAX_PICK_PHOTOS), byDate))
    }
    setDrafts((prev) => [...prev, ...added])
    if (added.length > 1) toast('分为 ' + added.length + ' 份草稿，依次整理')
    // 系统分享或相册超出单页容量时，后续批次也立即进入本机草稿箱。
    for (const d of added) {
      const creation = trackSave(saveDraft(d.id, d)).catch(() => {
        toast('暂存失败，请在离开前收好照片')
        return 0
      })
      creating.current.set(d.id, creation)
    }
  }, [date])

  const seenInitialPhotos = useRef<Blob[] | undefined>(undefined)
  useEffect(() => {
    if (initialPhotos?.length && initialPhotos !== seenInitialPhotos.current) {
      seenInitialPhotos.current = initialPhotos
      enqueuePhotos(initialPhotos, true)
      onConsumed?.()
    } else if (initialDraft) onConsumed?.()
  }, [initialPhotos, initialDraft, enqueuePhotos, onConsumed])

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
  const persist = useCallback((p: Page, withThumb: boolean) => {
    // 同一编辑器的自动保存和主动退出串行提交。比较打开时的版本，避免覆盖其他窗口后写入的内容。
    const write = saveQueue.current.catch(() => undefined).then(async () => {
      if (p.items.length === 0) {
        await deletePage(p.date, p.updatedAt, baseVersion.current)
        baseVersion.current = 0
      } else {
        if (baseVersion.current !== p.updatedAt) await savePage(p, baseVersion.current)
        baseVersion.current = p.updatedAt
        if (withThumb) void ensurePageThumb(p.date, p.updatedAt).catch(() => undefined)
      }
    })
    saveQueue.current = write
    return trackSave(write)
  }, [])

  const flushDirty = useCallback(async () => {
    const p = pageRef.current
    if (!p || !dirty.current) return
    await persist(p, true)
    if (p === pageRef.current) dirty.current = false
  }, [persist])

  const canLeave = useCallback(async () => {
    try {
      await flushDirty()
      return !dirty.current
    } catch (error) {
      if (error instanceof PageConflictError) setConflict(true)
      else toast('这页未能保存，请检查存储空间后重试')
      return false
    }
  }, [flushDirty])

  useLayoutEffect(() => {
    canLeaveRef.current = canLeave
    return () => { canLeaveRef.current = null }
  }, [canLeave, canLeaveRef])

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
      setPage((p) => (p ? { ...fn(p), updatedAt: Math.max(Date.now(), p.updatedAt + 1) } : p))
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
    setPage({ ...prev, updatedAt: Math.max(Date.now(), (pageRef.current?.updatedAt ?? 0) + 1) })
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
    setPage({ ...next, updatedAt: Math.max(Date.now(), (pageRef.current?.updatedAt ?? 0) + 1) })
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
    setLayoutPreview(null)
    setLoadError(false)
    drawing.resetDrawing()
    gestures.resetGestures()
    dirty.current = false

    Promise.all([loadPage(date), loadLibrary()]).then(([p, lib]) => {
      if (!alive) return
      // 纸先落下，上面的东西再一个个冒出来
      introDelay.current = new Map(p.items.map((it, i) => [it.id, 160 + Math.min(i, 10) * 55]))
      later(() => introDelay.current.clear(), 1600)
      baseVersion.current = p.updatedAt
      setPage(p)
      setLibrary(lib)
      if (initialSticker) {
        const st = stickerFromMeta(initialSticker, p.items, undefined, { page: p, lib })
        const delay = 220 + Math.min(p.items.length, 10) * 55
        introDelay.current.set(st.id, delay)
        land(st, delay)
        dirty.current = true
        history.current = [p]
        setCanUndo(true)
        setPage({ ...p, items: [...p.items, st], updatedAt: Math.max(Date.now(), p.updatedAt + 1) })
        onConsumed?.()
      }
    }).catch(() => { if (alive) setLoadError(true) })
    return () => {
      alive = false
      const prev = pageRef.current
      if (prev && dirty.current) {
        dirty.current = false
        void persist(prev, true).catch(() => toast('手账保存失败，请检查本机空间'))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, loadAttempt])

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
    const t = setTimeout(() => {
      if (dirty.current) void persist(page, false).catch((error) => {
        toast(error instanceof PageConflictError ? error.message : '自动保存失败，请检查本机空间')
      })
    }, 500)
    return () => clearTimeout(t)
  }, [page, persist])

  useEffect(() => {
    const onHide = () => {
      if (document.hidden) void flushDirty().catch(() => toast('手账尚未保存'))
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [flushDirty])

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
      x: 180, y: 300, rot: 0,
      scale: 1,
      ...(deco ? { decorative: true } : {}),
      ...(comment ? { comment, commentSource: 'auto' } : {}),
    }
    return arrangeNewStickers(existing, [item])[0]
  }

  const closeDraft = async (saveForLater: boolean) => {
    creating.current.delete(draft.id)
    let rest = drafts.slice(1)
    if (saveForLater && rest.length) {
      // 批量选图后点「稍后」应回到上一级。仅保留尚未落盘的批次，避免丢失。
      const saved = await Promise.all(rest.map((d) => creating.current.get(d.id)))
      rest = rest.filter((_, i) => !saved[i])
      if (rest.length) toast('还有草稿无法暂存，请先收好')
    }
    setDrafts(rest)
    if (fromHome.current && !rest.length) onBack()
  }

  const receiveDraft = ({ saved, entries }: Awaited<ReturnType<typeof commitDraft>>) => {
    const here = saved.find((p) => p.date === date)
    const other = saved.find((p) => p.date !== date)
    creating.current.delete(draft.id)
    if (here) {
      // 撤销只移除本批新增项，保留事务合并进来的其他窗口同期作品。
      const added = new Set(entries.map((e) => e.item.id))
      added.add(draft.id + '-' + date)
      pageRef.current = { ...here, items: here.items.filter((it) => !added.has(it.id)) }
      snapshot()
      baseVersion.current = here.updatedAt
      dirty.current = false
      pageRef.current = here
      setPage(here)
      entries.filter((entry) => entry.date === date).forEach(({ item }, i) => land(item, i * 70))
    }
    const ids = new Set(entries.map(({ meta }) => meta.imgId))
    setLibrary((prev) => [...entries.map((e) => e.meta), ...prev.filter((m) => !ids.has(m.imgId))])
    setSel(null)
    fromHome.current = false
    setDrafts((prev) => prev.slice(1))
    hapticMedium()
    if (other && !here && drafts.length === 1 && onSwitchDate) onSwitchDate(other.date)
    else if (other) setCrossDateJump(other.date)
    toast('收好了 ' + entries.length + ' 张贴纸' + (saved.length > 1 ? '，共 ' + saved.length + ' 页' : ''))
  }

  const switchToDate = async (targetDate: string) => {
    if (!onSwitchDate || targetDate === date) return
    setCrossDateJump(null)
    if (await canLeave()) onSwitchDate(targetDate)
  }

  const openReader = async (targetDate: string) => {
    if (!onOpenReader) return
    if (await canLeave()) onOpenReader(targetDate)
  }

  const takePhoto = async (source: 'camera' | 'album') => {
    const blobs = await pickPhotos(source, toast)
    enqueuePhotos(blobs, false)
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
    const raw = generatePageSummary(curPage, library)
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

  const shapes = useStickerShapes(sheet === 'layout' && page ? [page] : [])
  const displayedItems = useMemo(() => {
    if (!page) return []
    if (sheet !== 'layout' || !layoutPreview) return page.items
    return applyAutoLayout(page.items, layoutPreview, shapes)
  }, [page, sheet, layoutPreview, shapes])

  const closeLayout = () => {
    setLayoutPreview(null)
    setSheet(null)
  }
  const confirmLayout = () => {
    if (layoutPreview) {
      commit((p) => ({ ...p, items: displayedItems }))
      setSel(null)
      hapticMedium()
    }
    closeLayout()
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
    for (const p of summaries) {
      if (p.date !== date) push(p.snippet)
      if (out.length >= 16) break
    }
    return out.slice(0, 16)
  }, [page, summaries, date])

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
    if (await canLeave()) onBack()
  }

  const ink = PAPERS[page?.paper ?? 'grid'].ink
  const canPinComment =
    selected?.kind === 'sticker' && !isDecoItem(selected) && Boolean(selected.comment?.trim())
  const hasLayoutTarget = Boolean(page?.items.some((it) => it.kind === 'sticker' && !it.locked))
  const hasLockedItems = Boolean(page?.items.some((it) => it.locked))

  // 与 render.ts 保持一致：置底涂鸦先画在最底层，其余贴纸/文字/涂鸦按原顺序渲染
  const backStrokes = useMemo(
    () => displayedItems.filter((it) => it.kind === 'stroke' && it.layer === 'back'),
    [displayedItems],
  )
  const foregroundItems = useMemo(
    () => displayedItems.filter((it) => !(it.kind === 'stroke' && it.layer === 'back')),
    [displayedItems],
  )

  // 打开日期选择器时刷新本地已有记录日期，确保小红点/暖点标记准确
  useEffect(() => {
    if (sheet !== 'date') return
    let alive = true
    listPageSummaries()
      .then((all) => {
        if (!alive) return
        setLoadedMarkedDates(all.filter((p) => p.itemCount > 0).map((p) => p.date))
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
    } else {
      for (const p of summaries) {
        if (p.itemCount > 0) out.add(p.date)
      }
    }
    if (page) {
      if (page.items.length > 0) out.add(page.date)
      else out.delete(page.date)
    }
    return out
  }, [loadedMarkedDates, summaries, page])

  const versionMeta = selected?.kind === 'sticker' && library.find((m) => m.imgId === selected.imgId && m.editable)
  const overlay = !!page && (!!draft || !!version)
  return (
    <div className="editor">
      <div className="editor-content" inert={overlay || sheet === 'layout'}>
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
            {loadError && <button className="btn" onClick={() => setLoadAttempt((n) => n + 1)}>读取失败，重新打开</button>}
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
                      {page.weather !== 'unknown' && <WeatherIcon value={page.weather} size={20} />}
                      {page.mood !== 'unknown' && <MoodIcon value={page.mood} size={20} />}
                      {page.weather === 'unknown' && page.mood === 'unknown' && <small>＋ 天气与心情</small>}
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

        {crossDateJump && onSwitchDate && !draft && (
          <button className="cross-date-pill" onClick={() => switchToDate(crossDateJump)}>
            已贴到 {cnDate(crossDateJump)} · <em>去看看</em>
            <Icon name="chevron-right" size={14} />
          </button>
        )}

      </div>
      {sheet === 'layout' && page ? (
        <LayoutSheet
          hasLayoutTarget={hasLayoutTarget}
          hasLockedItems={hasLockedItems}
          lastPreset={layoutPreview}
          canUndo={!!layoutPreview}
          onApplyPreset={setLayoutPreview}
          onUndo={() => setLayoutPreview(null)}
          onConfirm={confirmLayout}
          onClose={closeLayout}
        />
      ) : overlay ? null : drawing.drawMode ? (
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
          onRemake={versionMeta && selected.kind === 'sticker' ? () => {
            void openVersion(selected, versionMeta).then(setVersion).catch(() => toast('无法读取这张贴纸的编辑素材'))
          } : undefined}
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
          onGenerateSummary={insertDailySummary}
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
          <p className="hint center">再次点选可以取消记录</p>
          <div className="emoji-row">
            {WEATHER_KEYS.map((w) => (
              <button
                key={w}
                className={page.weather === w ? 'on' : ''}
                aria-label={WEATHER_LABELS[w]}
                title={WEATHER_LABELS[w]}
                onClick={() => commit((p) => ({ ...p, weather: p.weather === w ? 'unknown' : w }))}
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
                onClick={() => commit((p) => ({ ...p, mood: p.mood === m ? 'unknown' : m }))}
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
                const raw = generatePageSummary(page, library)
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
          onChange={(comment, commentSource = 'user') => patchItem(viewed.id, { comment, commentSource }, true)}
          onPinComment={(text) => pinCommentAsTip(viewed, text)}
          onClose={() => setViewing(null)}
        />
      )}

      {conflict && (
        <Sheet title="这页已在其他窗口更新" onClose={() => setConflict(false)}>
          <p className="hint">当前修改尚未保存。可以先分享图片留存，或放弃本窗口的修改并重新打开手账。</p>
          <div className="sheet-actions">
            <button className="btn" onClick={() => { setConflict(false); void exportPage() }}>分享图片</button>
            <button className="btn danger" onClick={() => {
              dirty.current = false
              setConflict(false)
              setLoadAttempt((n) => n + 1)
            }}>放弃并重载</button>
          </div>
        </Sheet>
      )}
      {draft && page && (
        <DraftSheet key={draft.id} initial={draft} creation={creating.current.get(draft.id)} page={page} library={library} recent={recentComments}
          beforeSave={flushDirty} onCommitted={receiveDraft} onClose={closeDraft} />
      )}
      {version && page && (
        <CaptureSheet initial={version.initial} photo={version.file} library={library} pageDate={date}
          weather={page.weather} mood={page.mood} recentComments={recentComments} editingVersion
          onCancel={() => setVersion(null)} onDone={async (result) => {
            const { meta, patch } = await saveVersion(version, result, date)
            setLibrary((prev) => [meta, ...prev])
            patchItem(version.item.id, patch, true)
            setVersion(null)
            toast('已另存新版本，其他页面保留原贴纸')
          }} />
      )}
    </div>
  )
}
