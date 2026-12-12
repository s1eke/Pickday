// 可持久化的导入批次。这里只存文件、蒙版与用户选择，绝不保存 canvas 或临时 URL。
import type { StickerStyle } from '../../ai/cutout'
import type { VibeKey } from '../../ai/comment'
import type { Thing } from '../../ai/taxonomy'
import { dateKey } from '../../lib/dates'
import { uid, type Page, type StickerItem, type StickerMeta, type TipItem } from '../../lib/types'
import { applyAutoLayout, arrangeNewStickers, type LayoutPreset, type StickerShape } from '../editor/auto-layout'

export interface MaskData {
  width: number
  height: number
  alpha: Uint8Array
  ok: boolean
}

export interface CaptureResult {
  blob: Blob
  w: number
  h: number
  style: StickerStyle
  thing: Thing | null
  comment: string
  embed?: string
  confirmed?: boolean
  handwritten?: boolean
  candidates?: Thing[]
  vibe?: VibeKey
  mask: MaskData
  mark?: boolean
  shape?: StickerShape
  fallback?: boolean
  commentDate?: string
}

export interface DraftPhoto {
  id: string
  imgId: string
  file: Blob
  capturedAt?: number | null
  result?: CaptureResult
  whole?: boolean
  /** 重新处理时保留已手写的名称和评语，以及切换整张照片前的蒙版。 */
  previous?: CaptureResult
  error?: string
  /** 只有用户主动操作或本轮识别完成后置为真 */
  finished?: boolean
  revision: number
}

export interface PhotoDraft {
  draftVersion?: number
  id: string
  date: string
  byDate: boolean
  photos: DraftPhoto[]
  notes: Record<string, string>
  layouts: Record<string, LayoutPreset | undefined>
  keepSource: boolean
}

export function startDraft(date: string, files: Blob[], byDate: boolean): PhotoDraft {
  return {
    id: date + '-' + uid(),
    date, byDate, notes: {}, layouts: {}, keepSource: false,
    photos: files.map((file) => ({ id: uid(), imgId: uid(), file, revision: 0 })),
  }
}

export function journalDate(draft: PhotoDraft, photo: DraftPhoto, today = dateKey()): string {
  if (draft.byDate && photo.capturedAt) {
    const d = dateKey(new Date(photo.capturedAt))
    if (d <= today) return d
  }
  return draft.date
}

export function groupPhotos(draft: PhotoDraft): Map<string, DraftPhoto[]> {
  const groups = new Map<string, DraftPhoto[]>()
  for (const photo of draft.photos) {
    const date = journalDate(draft, photo)
    const group = groups.get(date) ?? []
    group.push(photo)
    groups.set(date, group)
  }
  return groups
}

/** 旧识别结果不能复活已删除的照片，也不能覆盖用户刚刚保存的文字和修边。 */
export function updatePhoto(draft: PhotoDraft, input: DraftPhoto, patch: Partial<DraftPhoto>): PhotoDraft {
  const i = draft.photos.findIndex((p) => p.id === input.id && p.revision === input.revision)
  if (i < 0) return draft
  const photos = draft.photos.slice()
  photos[i] = { ...photos[i], ...patch }
  return { ...draft, photos }
}

export function photoMeta(photo: DraftPhoto, date: string, editable: boolean): StickerMeta {
  const r = photo.result
  if (!r) throw new Error('照片尚未制作完成')
  return {
    imgId: photo.imgId,
    w: r.w, h: r.h, label: r.thing?.name, category: r.thing?.category,
    labelSource: r.thing ? (r.confirmed ? 'confirmed' : 'auto') : undefined,
    embed: r.embed, createdAt: Date.now(), capturedAt: photo.capturedAt ?? undefined, journalDate: date,
    editable: editable || undefined,
  }
}

export function noteFor(draft: PhotoDraft, date: string): TipItem | undefined {
  const text = draft.notes[date]?.trim()
  if (!text) return undefined
  return {
    kind: 'tip', id: draft.id + '-' + date, text, x: 180, y: 559,
    style: 'tape', color: '#ffe2b2', rot: -2, scale: 1,
  }
}

export function arrangeDraft(
  photos: DraftPhoto[], page: Page, preset?: LayoutPreset, shapes?: Map<string, StickerShape>,
): StickerItem[] {
  const added: StickerItem[] = photos.map(({ id, imgId, result }) => {
    const side = result?.style === 'polaroid' ? 150 : 170
    const width = result?.w || 1
    const height = result?.h || 1
    const scale = side / Math.max(width, height)
    return {
      kind: 'sticker', id, imgId, x: 180, y: 305, scale: 1, rot: 0,
      w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)),
      comment: result?.comment,
      commentSource: result?.handwritten ? 'user' : 'auto',
    }
  })
  const contours = new Map(shapes)
  for (const photo of photos) if (photo.result?.shape) contours.set(photo.imgId, photo.result.shape)
  const placed = preset
    ? applyAutoLayout([...page.items.map((it) => ({ ...it, locked: true })), ...added], preset, contours)
        .slice(page.items.length) as StickerItem[]
    : arrangeNewStickers(page.items, added, contours)
  // 新页始终留出一行题记，用户打字时版式不跳动。
  if (page.items.length) return placed
  return placed.map((it) => ({ ...it, y: 70 + (it.y - 70) * 0.89, scale: it.scale * 0.89 }))
}

export function withEdits(result: CaptureResult, previous?: CaptureResult, whole = false): CaptureResult {
  if (!previous) return result
  const next = { ...result }
  if (whole) {
    // 切回拍立得仅改变外观，不删除已经修好的选区。
    next.mask = previous.mask
    next.embed = previous.embed
    next.thing = previous.thing
    next.candidates = previous.candidates
    next.comment = previous.comment
    next.commentDate = previous.commentDate
    next.vibe = previous.vibe
  }
  if (previous.confirmed) {
    next.thing = previous.thing
    next.confirmed = true
  }
  if (previous.handwritten || previous.confirmed) {
    next.comment = previous.comment
    next.commentDate = previous.commentDate
    next.handwritten = previous.handwritten
  }
  return next
}

// 多窗口出现冲突时另存一份，重新生成项目与图片 ID，以免与已收好的贴纸相互覆盖。
export function copyDraft(draft: PhotoDraft): PhotoDraft {
  const copy = startDraft(draft.date, draft.photos.map((p) => p.file), draft.byDate)
  return {
    ...draft, id: copy.id, draftVersion: undefined,
    photos: draft.photos.map((photo, i) => ({ ...photo, id: copy.photos[i].id, imgId: copy.photos[i].imgId })),
  }
}
