import { decodePhoto } from '../../ai/cutout'
import { inferThingFromCustomName } from '../../ai/comment'
import type { Category } from '../../ai/taxonomy'
import { primeImageUrl } from '../../lib/images'
import { trackSave } from '../../lib/saver'
import { addStickerVersion, getImage, getSource } from '../../lib/store'
import { uid, type StickerItem, type StickerMeta } from '../../lib/types'
import { photoMeta, type CaptureResult } from './draft'
import { packSource, unpackSource } from './recipe'

export async function openVersion(item: StickerItem, meta: StickerMeta) {
  const [source, blob] = await Promise.all([getSource(item.imgId), getImage(item.imgId)])
  if (!source || !blob) throw new Error('找不到这张贴纸的编辑素材')
  const { file, mask, style, mark } = await unpackSource(source)
  const initial: CaptureResult = {
    mask, mark, style, blob,
    w: meta.w, h: meta.h, embed: meta.embed,
    thing: meta.label ? meta.category
      ? { name: meta.label, category: meta.category as Category }
      : inferThingFromCustomName(meta.label, []) : null,
    confirmed: meta.labelSource === 'confirmed',
    comment: item.comment ?? '', handwritten: item.commentSource !== 'auto',
  }
  return { item, file, initial, capturedAt: meta.capturedAt }
}

// 只替换当前实例的引用，同一贴纸在其他日期、合集和撤销快照中的旧版本保持可用。
export async function saveVersion(version: Awaited<ReturnType<typeof openVersion>>, result: CaptureResult, date: string) {
  const { file, item, capturedAt } = version
  const imgId = uid()
  const meta = photoMeta({ id: item.id, imgId, file, result, capturedAt, revision: 0 }, date, true)
  const source = await packSource(await decodePhoto(file), result)
  await trackSave(addStickerVersion(meta, result.blob, source))
  primeImageUrl(imgId, result.blob)
  const scale = Math.max(item.w, item.h) / Math.max(result.w, result.h)
  const patch: Partial<StickerItem> = {
    imgId, w: Math.max(1, Math.round(result.w * scale)), h: Math.max(1, Math.round(result.h * scale)),
    comment: result.comment, commentSource: result.handwritten ? 'user' : 'auto',
  }
  return { meta, patch }
}
