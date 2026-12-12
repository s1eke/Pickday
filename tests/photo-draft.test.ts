import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clear, createStore } from 'idb-keyval'
import { computeMonthlyStats } from '../src/lib/monthly-poster'
import { emptyPage, listDraftIds, loadPage, saveDraft, savePage } from '../src/lib/store'
import { buildZipBlob, readZip } from '../src/lib/zip'
import { commitDraft } from '../src/ui/capture/commit'
import {
  arrangeDraft, groupPhotos, journalDate, noteFor, photoMeta, startDraft, updatePhoto, withEdits, type CaptureResult,
} from '../src/ui/capture/draft'
import { expandMask, packSource, unpackSource } from '../src/ui/capture/recipe'

vi.mock('../src/ai/cutout', () => ({ photoBlob: async () => new Blob(['jpeg']) }))
vi.mock('../src/lib/render', () => ({ renderPage: async () => ({}), canvasToBlob: async () => new Blob(['thumb']) }))

const date = '2024-03-02'
const yesterday = '2024-03-01'
const file = new Blob(['photo'])
const result: CaptureResult = {
  blob: new Blob(['rendered']), w: 130, h: 170, style: 'outline', comment: '午后的花',
  thing: { name: '花', category: 'generic' }, mask: { ok: true, width: 2, height: 1, alpha: Uint8Array.of(255, 0) },
}
const db = createStore('pickday-journal', 'kv')

describe('整页照片草稿', () => {
  beforeEach(() => clear(db))

  it('按拍摄日分组，未提供或日期异常时保留手账日，编辑器入口不拆页', () => {
    const d = startDraft(date, [file, file, file], true)
    const [p, q, r] = d.photos
    p.capturedAt = new Date(2024, 2, 1, 23, 59).getTime()
    q.capturedAt = new Date(2999, 1, 1).getTime()
    r.capturedAt = null
    expect(groupPhotos(d)).toEqual(new Map([[yesterday, [p]], [date, [q, r]]]))
    expect(journalDate({ ...d, byDate: false }, p)).toBe(date)
    expect(new Set(d.photos.map((p) => p.imgId)).size).toBe(3)
    p.result = result
    expect(photoMeta(p, yesterday, false)).toMatchObject({ labelSource: 'auto', journalDate: yesterday, capturedAt: p.capturedAt })
    expect(photoMeta({ ...p, result: { ...result, confirmed: true } }, date, true))
      .toMatchObject({ labelSource: 'confirmed', editable: true, journalDate: date, capturedAt: p.capturedAt })
  })

  it('迟到的识别不能恢复已移除的照片，或覆盖人工修边与清空的评语', () => {
    const d = startDraft(date, [file], false)
    const input = d.photos[0]
    const edited = { ...result, comment: '', handwritten: true, confirmed: true }
    const changed = updatePhoto(d, input, { result: edited, revision: 1, finished: true })
    expect(updatePhoto(changed, input, { result })).toBe(changed)
    const deleted = { ...changed, photos: [] }
    expect(updatePhoto(deleted, input, { result })).toBe(deleted)
    const whole = withEdits({ ...result, mask: { ...result.mask, ok: false }, style: 'polaroid' }, edited, true)
    expect(whole).toMatchObject({ style: 'polaroid', mask: result.mask, comment: '', handwritten: true })
    expect(withEdits({ ...result, thing: null }, edited)).toMatchObject({ thing: result.thing, confirmed: true, comment: '' })
    expect(arrangeDraft(changed.photos, emptyPage(date))[0]).toMatchObject({ comment: '', commentSource: 'user' })
  })

  it('预览与提交复用同一位置，空白页为题记预留空间，已有元素不移动', () => {
    const draft = startDraft(date, Array(6).fill(file), true)
    draft.notes[date] = '  春天到了  '
    const note = noteFor(draft, date)!
    expect(note.text).toBe('春天到了')
    const photos = draft.photos.map((p) => ({ ...p, result }))
    const page = emptyPage(date)
    for (const layout of [undefined, 'grid', 'scatter', 'timeline', 'magazine'] as const) {
      const items = arrangeDraft(photos, page, layout)
      expect(items).toEqual(arrangeDraft(photos, page, layout))
      expect(items.map((it) => it.id)).toEqual(photos.map((it) => it.id))
      for (const it of items) expect(it.y + it.h * it.scale / 2).toBeLessThan(note.y - 14)
    }
    const locked = Object.freeze({ ...note, locked: true })
    const existing = { ...page, items: [locked] }
    expect(arrangeDraft(photos, existing)).toHaveLength(6)
    expect(existing.items).toEqual([{ ...note, locked: true }])
  })

  it('离开后同日另写了内容，恢复草稿仍保留题记。保存失败前不写入半批贴纸', async () => {
    const d = startDraft(date, [file, file], true)
    d.notes[date] = '上一次写的题记'
    d.photos[0] = { ...d.photos[0], finished: true, result }
    d.photos[1] = { ...d.photos[1], result }
    const existing = { ...emptyPage(date), items: [{ ...noteFor(d, date)!, id: 'prior', text: '后来写的字' }] }
    await savePage(existing)
    await saveDraft(d.id, d)
    const pages = new Map([[date, existing]])
    await expect(commitDraft(d, existing, pages, new Map())).rejects.toThrow('未处理完成')
    expect(await loadPage(date)).toEqual(existing)
    expect(await listDraftIds()).toEqual([d.id])
    d.photos[1].finished = true
    const saved = await commitDraft(d, existing, pages, new Map())
    expect(saved.entries).toHaveLength(2)
    expect(saved.entries.every((e) => !e.source)).toBe(true)
    expect((await loadPage(date)).items.map((it) => it.id)).toEqual(['prior', ...d.photos.map((p) => p.id), noteFor(d, date)!.id])
    expect(await listDraftIds()).toEqual([])
  })

  it('未标注的心情和天气不会进入月报分布', () => {
    const stats = computeMonthlyStats(2024, 3, [emptyPage(date), { ...emptyPage(yesterday), weather: 'rainy' }])
    expect(stats.recordedDays).toBe(2)
    expect(stats.moods).toEqual([])
    expect(stats.weathers.map((w) => w.key)).toEqual(['rainy'])
  })
})

describe('本机可编辑素材', () => {
  it.each([true, false])('蒙版压缩与原始像素均可还原，使用 RLE %s', async (compressed) => {
    const alpha = Uint8Array.from({ length: 1024 }, (_, i) => compressed ? 255 : i % 256)
    const mask = { width: 32, height: 32, ok: true, alpha }
    const zip = await packSource({} as HTMLCanvasElement, { ...result, mask, style: 'cream' })
    const files = await readZip(zip)
    expect(files.get('mask')!.length < alpha.length).toBe(compressed)
    const decoded = await unpackSource(zip)
    expect(decoded.mask).toEqual(mask)
    expect(decoded.style).toBe('cream')
    expect(await decoded.file.text()).toBe('jpeg')
    expect(expandMask(decoded.mask)[255]).toBe(1)
  })

  it('拦截截断、溢出和非法长度的蒙版', async () => {
    for (const data of [[1], [1, 255], [7, 1], [0, 0]]) {
      const broken = buildZipBlob([
        { name: 'photo.jpg', data: 'jpeg' },
        { name: 'mask', data: new Uint8Array(data) },
        { name: 'recipe.json', data: JSON.stringify({ width: 2, height: 2, compressed: true, style: 'clean' }) },
      ])
      await expect(unpackSource(broken)).rejects.toThrow('蒙版')
    }
  })
})
