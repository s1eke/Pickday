import { generateComment, getCommentPersona } from '../../ai/comment'
import { createFallbackCutoutResult, cutout, decodePhoto, makeStickerAsync, stickerBlob } from '../../ai/cutout'
import { recognizeSubject } from '../../ai/recognize'
import { resolvePhotoTime } from '../../lib/exif'
import type { Page, StickerMeta } from '../../lib/types'
import { sampleStickerShape } from '../editor/auto-layout'
import { packMask } from './recipe'
import { withEdits, type CaptureResult, type DraftPhoto } from './draft'

export async function preparePhoto(
  photo: DraftPhoto,
  signal: AbortSignal,
  show: (result: CaptureResult) => void,
  library: StickerMeta[],
  getPage: () => Page,
  recentComments: string[],
  whole = false,
): Promise<CaptureResult> {
  const canvas = await decodePhoto(photo.file)
  signal.throwIfAborted()
  let fallback = false
  const res = whole ? createFallbackCutoutResult(canvas) : await cutout(canvas, { signal }).catch(() => {
    fallback = true
    return createFallbackCutoutResult(canvas)
  })
  signal.throwIfAborted()
  const style = res.ok ? 'outline' : 'polaroid'
  const sticker = await makeStickerAsync(canvas, res, style)
  signal.throwIfAborted()
  const preview: CaptureResult = {
    blob: await stickerBlob(sticker), w: sticker.width, h: sticker.height, style, mask: packMask(res),
    mark: false, fallback, shape: sampleStickerShape(sticker), comment: '', thing: null,
  }
  signal.throwIfAborted()
  const shown = withEdits(preview, photo.previous, whole)
  show(shown)
  if (whole) return shown
  // 用户已经能修改或保存成品，识别失败不影响贴纸。
  try {
    const found = await recognizeSubject(canvas, res, { library, signal })
    signal.throwIfAborted()
    const page = getPage()
    const time = await resolvePhotoTime(photo.file, page.date)
    const comment = found.thing || found.vibe ? generateComment({
      thing: found.thing, now: time.date, hasExactHour: time.hasExactHour, pageDate: page.date,
      mood: page.mood, weather: page.weather, vibe: found.vibe, persona: getCommentPersona(),
      library, recentComments,
    }) : ''
    return withEdits({
      ...preview, comment, commentDate: page.date, thing: found.thing, candidates: found.candidates,
      embed: found.embed, vibe: found.vibe ?? undefined,
    }, photo.previous)
  } catch {
    signal.throwIfAborted()
    return shown
  }
}
