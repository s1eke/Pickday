import 'fake-indexeddb/auto'
import { clear, createStore, get, set } from 'idb-keyval'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addStickerVersion, addToLibrary, cleanOrphanStorage, commitPhotoBatch, deleteDraft, deletePage, emptyPage,
  ensurePageThumb, exportBackup, getImage, getSource, getThumb, importBackup, listDraftIds, listPages,
  listPageSummaries, loadDraft, loadLibrary, loadPage, loadStickerMetas, removeFromLibrary, saveDraft,
  saveImage, savePage, saveStickerComment, saveThumb, updateStickerMeta, type PhotoBatchEntry,
} from '../src/lib/store'
import { trackSave, whenSaved } from '../src/lib/saver'
import type { TipItem } from '../src/lib/types'
import { buildZipBlob, readZip } from '../src/lib/zip'

const { render, encode } = vi.hoisted(() => ({ render: vi.fn(), encode: vi.fn() }))
vi.mock('../src/lib/render', () => ({ renderPage: render, canvasToBlob: encode }))

const db = createStore('pickday-journal', 'kv')
const day = '2026-12-09'
const other = '2026-12-10'
const note: TipItem = {
  id: 'note', kind: 'tip', text: '下班后', color: '#fff', style: 'hand', x: 150, y: 480, rot: 0, scale: 1,
}
function entry(id: string, date = day): PhotoBatchEntry {
  const imgId = 'img-' + id
  return {
    date,
    meta: {
      imgId, w: 50, h: 50, createdAt: 300, label: '猫', labelSource: 'auto', capturedAt: 123, editable: true,
    },
    item: {
      kind: 'sticker', id, imgId, w: 40, h: 40, x: 100, y: 120, rot: 0, scale: 1, comment: '在这里遇到小猫',
    },
    blob: new Blob(['image-' + id], { type: 'image/webp' }),
    source: new Blob(['mask-' + id], { type: 'application/zip' }),
  }
}

describe('手账事务与目录', () => {
  beforeEach(async () => {
    await clear(db)
    vi.clearAllMocks()
  })

  it('首次读取迁移旧库和大笔画页，后续查询直接取轻量目录及指定贴纸', async () => {
    const { meta, item } = entry('a')
    const oldMeta = { ...meta, labelSource: undefined, capturedAt: undefined, embed: 'known-vector' }
    const oldPage = { ...emptyPage(day), mood: 'happy', weather: 'sunny', items: [
      item, { kind: 'stroke', points: Array.from({ length: 1000 }, (_, i) => [i / 3, i / 2]) },
    ], updatedAt: 123 }
    await set('library', [oldMeta, { ...meta, imgId: 'builtin:flower' }], db)
    await set('page:' + day, oldPage, db)
    await Promise.all([listPageSummaries(), addToLibrary(entry('b').meta), loadLibrary()])
    expect(await loadStickerMetas(['img-a', 'img-a', 'missing'])).toEqual([oldMeta])
    expect(await get('library', db)).toBeUndefined()
    expect(await get('sticker:img-a', db)).toEqual(oldMeta)
    expect(await loadPage(day)).toEqual(oldPage)
    const summaries = await listPageSummaries()
    expect(summaries[0]).toMatchObject({
      commentCount: 1, stickerCount: 1, snippet: '在这里遇到小猫', itemCount: 2, updatedAt: 123, mood: 'happy',
    })
    expect(summaries[0]).not.toHaveProperty('items')
    expect((await loadLibrary()).filter((s) => !s.builtin)).toHaveLength(2)
    await deletePage(day)
    expect(await listPageSummaries()).toEqual([])
  })

  it('并发写入贴纸、改名和切换装饰属性互不覆盖', async () => {
    await Promise.all(Array.from({ length: 40 }, (_, i) => addToLibrary(entry(String(i)).meta)))
    await Promise.all([
      updateStickerMeta('img-1', { label: '  杏仁  ' }),
      updateStickerMeta('img-1', { decorative: true }),
    ])
    expect((await loadLibrary()).filter((s) => !s.builtin)).toHaveLength(40)
    expect((await loadStickerMetas(['img-1']))[0]).toMatchObject({
      label: '杏仁', labelSource: 'confirmed', decorative: true,
    })
  })

  it('并发跨日草稿可重试，题记随照片加入且不会重复，索引、草稿和缩略图同步更新', async () => {
    await savePage({ ...emptyPage(day), items: [note], updatedAt: 1 })
    await saveThumb(day, new Blob(['old']))
    await saveDraft('d', { source: entry('a').source })
    await saveDraft('other', { type: 'draft' })
    expect(await listDraftIds()).toEqual(['d', 'other'])
    expect(await (await loadDraft<{ source: Blob }>('d'))?.source.text()).toBe('mask-a')
    const entries = [entry('a'), entry('b', other)]
    const notes = [{ date: day, item: { ...note, id: 'new' } }, { date: other, item: note }]
    await Promise.all([
      commitPhotoBatch(entries, 'd', notes),
      commitPhotoBatch([entry('c')]),
      commitPhotoBatch(entries, 'd', notes),
    ])
    const pages = await listPages()
    expect(pages.map((p) => p.date)).toEqual([other, day])
    expect(pages[0].items.map((it) => it.id)).toEqual(['b', 'note'])
    expect(pages[1].items.map((it) => it.id).sort()).toEqual(['a', 'c', 'new', 'note'])
    expect(pages[0]).toMatchObject({ weather: 'unknown', mood: 'unknown' })
    expect((await listPageSummaries()).map((p) => p.itemCount)).toEqual([2, 4])
    expect(await getThumb(day)).toBeNull()
    expect(await listDraftIds()).toEqual(['other'])
    expect(await loadDraft('d')).toBeUndefined()
    await deleteDraft('other')
    expect(await listDraftIds()).toEqual([])
  })

  it('只把当前空页的天气、心情和纸张带到新页，不带入临时元素或覆盖当天其他记录', async () => {
    const defaults = { ...emptyPage(day), paper: 'pink' as const, weather: 'rainy' as const, mood: 'cool' as const, items: [note] }
    await commitPhotoBatch([entry('a'), entry('b', other)], 'd', [], defaults)
    expect(await loadPage(day)).toMatchObject({ paper: 'pink', weather: 'rainy', mood: 'cool', items: [entry('a').item] })
    expect(await loadPage(other)).toMatchObject({ paper: 'grid', weather: 'unknown', mood: 'unknown' })
    await commitPhotoBatch([entry('c')], 'd2', [], emptyPage(day))
    expect(await loadPage(day)).toMatchObject({ paper: 'pink', weather: 'rainy', mood: 'cool' })
  })

  it('异步约束错误或同步输入校验错误都能回滚整批，保留原草稿与旧库', async () => {
    await set('library', [entry('old').meta], db)
    await saveDraft('d', { text: '草稿' })
    await saveImage(new Blob(['keep']), 'img-b')
    await expect(commitPhotoBatch([entry('a'), entry('b', other)], 'd')).rejects.toThrow()
    await expect(commitPhotoBatch([entry('a'), { ...entry('b'), item: entry('c').item }], 'd')).rejects.toThrow()
    expect(await listPages()).toEqual([])
    expect(await listPageSummaries()).toEqual([])
    expect(await get('library', db)).toEqual([entry('old').meta])
    expect(await getImage('img-a')).toBeNull()
    expect(await getSource('img-a')).toBeNull()
    expect(await (await getImage('img-b'))?.text()).toBe('keep')
    expect(await loadDraft('d')).toMatchObject({ text: '草稿' })
  })

  it('阅读时修改、清空评语和同日追加照片并发时，保留用户的意图及新贴纸', async () => {
    await commitPhotoBatch([entry('a')])
    await Promise.all([commitPhotoBatch([entry('b')]), saveStickerComment(day, 'a', '今年第一只')])
    expect((await listPageSummaries())[0]).toMatchObject({ snippet: '今年第一只', stickerCount: 2 })
    await Promise.all([saveStickerComment(day, 'a', ''), commitPhotoBatch([entry('c')])])
    expect((await loadPage(day)).items[0]).toMatchObject({ comment: '', commentSource: 'user' })
    expect((await listPageSummaries())[0]).toMatchObject({ commentCount: 2, stickerCount: 3 })
    expect(await saveStickerComment(day, 'missing', '有更新')).toBe(false)
  })

  it('旧版本的编辑和删除不能覆盖新批次', async () => {
    const [saved] = await commitPhotoBatch([entry('a')])
    await commitPhotoBatch([entry('b')])
    await expect(savePage(saved)).rejects.toThrow(/已有更新/)
    await expect(deletePage(day, saved.updatedAt)).rejects.toThrow(/已有更新/)
    expect((await loadPage(day)).items).toHaveLength(2)
  })

  it('修边保留旧版本，ZIP v2 往返保留 MIME、拍摄时间和源文件，清理只回收无人引用的素材', async () => {
    await commitPhotoBatch([entry('a')])
    const version = entry('v2')
    await addStickerVersion(version.meta, version.blob, version.source!)
    expect(await (await getImage('img-a'))?.text()).toBe('image-a')
    const backup = await exportBackup()
    const files = await readZip(backup)
    expect(files.has('sources/img-a.zip')).toBe(true)
    await clear(db)
    await importBackup(backup)
    expect(await (await getSource('img-v2'))?.text()).toBe('mask-v2')
    expect((await getSource('img-a'))?.type).toBe('application/zip')
    expect((await loadStickerMetas(['img-a']))[0]).toMatchObject({
      capturedAt: 123, journalDate: day, labelSource: 'auto', editable: true,
    })
    await removeFromLibrary('img-a')
    expect(await getSource('img-a')).not.toBeNull()
    await deletePage(day)
    const result = await cleanOrphanStorage()
    expect(result.freedBytes).toBe(entry('a').blob.size + entry('a').source!.size)
    expect(await getSource('img-a')).toBeNull()
    expect(await getSource('img-v2')).not.toBeNull()
  })

  it('损坏的备份不会覆盖本地手账', async () => {
    const [original] = await commitPhotoBatch([entry('a')])
    const damaged = buildZipBlob([{ name: 'manifest.json', data: JSON.stringify({
      app: 'pickday-journal', version: 2, pages: [emptyPage(day)], imageFiles: { a: { path: 'images/a.png' } },
    }) }])
    await expect(importBackup(damaged)).rejects.toThrow(/备份文件不完整/)
    expect(await loadPage(day)).toEqual(original)
  })

  it('缩略图共享渲染，较慢的旧版本不会写回新页面', async () => {
    const [page] = await commitPhotoBatch([entry('a')])
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    render.mockImplementationOnce(() => gate)
    encode.mockResolvedValue(new Blob(['cover']))
    const first = ensurePageThumb(day, page.updatedAt)
    expect(ensurePageThumb(day, page.updatedAt)).toBe(first)
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1))
    const [next] = await commitPhotoBatch([entry('b')])
    release()
    expect(await first).toBeNull()
    expect(await getThumb(day)).toBeNull()
    expect(await (await ensurePageThumb(day, next.updatedAt))?.text()).toBe('cover')
    expect(await (await getThumb(day))?.text()).toBe('cover')
  })

  it('刷新列表前等待上一笔落盘期间提交的写入', async () => {
    const events: string[] = []
    const first = trackSave(Promise.resolve().then(() => {
      trackSave(new Promise<void>((resolve) => setTimeout(() => {
        events.push('saved')
        resolve()
      }, 10)))
    }))
    await Promise.all([first, whenSaved()])
    expect(events).toEqual(['saved'])
  })
  it('过期页面的修改时间即使更新，也不能覆盖另一窗口已追加的贴纸或删页', async () => {
    const before = { ...emptyPage(day), updatedAt: 10, items: [note] }
    await savePage(before, 0)
    const [after] = await commitPhotoBatch([entry('new')])
    await expect(savePage({ ...before, updatedAt: after.updatedAt + 1 }, before.updatedAt)).rejects.toThrow('其他窗口')
    await expect(deletePage(day, after.updatedAt + 2, before.updatedAt)).rejects.toThrow('其他窗口')
    expect(await loadPage(day)).toEqual(after)
    await deletePage(day, after.updatedAt + 3, after.updatedAt)
    await expect(savePage(after, after.updatedAt)).rejects.toThrow('其他窗口')
  })

  it('另一窗口编辑、提交或舍弃后，旧草稿不能覆盖、删除或复活', async () => {
    const base = await saveDraft('shared', { text: '初始' })
    const changed = await saveDraft('shared', { text: '新题记' }, base)
    await expect(saveDraft('shared', { text: '旧题记' }, base)).rejects.toThrow('其他窗口')
    await expect(deleteDraft('shared', base)).rejects.toThrow('其他窗口')
    await expect(commitPhotoBatch([entry('x')], 'shared', [], undefined, base)).rejects.toThrow('其他窗口')
    expect(await loadDraft('shared')).toMatchObject({ text: '新题记', draftVersion: changed })
    expect(await listPages()).toEqual([])
    await commitPhotoBatch([entry('y')], 'shared', [], undefined, changed)
    await expect(saveDraft('shared', { text: '过期' }, changed)).rejects.toThrow('其他窗口')
    expect(await listDraftIds()).toEqual([])
    const v = await saveDraft('test', { text: '放弃' })
    await deleteDraft('test', v)
    await expect(commitPhotoBatch([entry('z')], 'test', [], undefined, v)).rejects.toThrow('其他窗口')
    expect((await loadPage(day)).items).toHaveLength(1)
  })

})
