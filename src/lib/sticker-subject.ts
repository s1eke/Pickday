import type { Page, StickerMeta } from './types'

/** 用户明确保存过同名才合并。没有来源的旧贴纸仍能按自身图片 ID 查看足迹。 */
export function confirmedSubject(sticker: StickerMeta): string | null {
  if (sticker.labelSource !== 'confirmed' || sticker.decorative || sticker.builtin || sticker.imgId.startsWith('builtin:')) {
    return null
  }
  return sticker.label?.trim().toLowerCase() || null
}

export function stickerFootprints(sticker: StickerMeta, library: StickerMeta[], pages: Page[]): string[] {
  const ids = new Set([sticker.imgId])
  const key = confirmedSubject(sticker)
  if (key) {
    for (const s of library) {
      if (confirmedSubject(s) === key) ids.add(s.imgId)
    }
  }
  const dates = new Set<string>()
  for (const page of pages) {
    if (page.items.some((it) => it.kind === 'sticker' && ids.has(it.imgId))) dates.add(page.date)
  }
  return [...dates].sort().reverse()
}
