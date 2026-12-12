import { decodePhoto } from '../../ai/cutout'
import { primeImageUrl } from '../../lib/images'
import { trackSave } from '../../lib/saver'
import { commitPhotoBatch, ensurePageThumb, type PhotoBatchEntry } from '../../lib/store'
import type { Page, TipItem } from '../../lib/types'
import type { StickerShape } from '../editor/auto-layout'
import { arrangeDraft, groupPhotos, noteFor, photoMeta, type PhotoDraft } from './draft'
import { packSource } from './recipe'

export async function commitDraft(
  draft: PhotoDraft, page: Page, pages: Map<string, Page>, shapes: Map<string, StickerShape>,
) {
  const entries: PhotoBatchEntry[] = []
  const notes: { date: string; item: TipItem }[] = []
  for (const [date, photos] of groupPhotos(draft)) {
    const target = pages.get(date)
    if (!target) throw new Error('正在读取手账，请稍后再试')
    const placed = arrangeDraft(photos, target, draft.layouts[date], shapes)
    const note = noteFor(draft, date)
    if (note) notes.push({ date, item: note })
    for (const [index, photo] of photos.entries()) {
      const result = photo.result
      if (!result || photo.error || !photo.finished) throw new Error('还有照片未处理完成')
      const source = draft.keepSource ? await packSource(await decodePhoto(photo.file), result) : undefined
      entries.push({ date, blob: result.blob, item: placed[index], source, meta: photoMeta(photo, date, draft.keepSource) })
    }
  }
  const saved = await trackSave(commitPhotoBatch(entries, draft.id, notes, page, draft.draftVersion))
  for (const entry of entries) primeImageUrl(entry.meta.imgId, entry.blob)
  for (const p of saved) void ensurePageThumb(p.date, p.updatedAt).catch(() => undefined)
  return { saved, entries }
}
