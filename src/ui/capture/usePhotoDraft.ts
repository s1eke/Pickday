import { useCallback, useEffect, useRef, useState } from 'react'
import { generateComment, getCommentPersona } from '../../ai/comment'
import { extractExifDate } from '../../lib/exif'
import { parseKey } from '../../lib/dates'
import { trackSave } from '../../lib/saver'
import { deleteDraft, emptyPage, loadPage, saveDraft } from '../../lib/store'
import type { Page, StickerMeta } from '../../lib/types'
import { groupPhotos, journalDate, updatePhoto, type DraftPhoto, type PhotoDraft } from './draft'
import { preparePhoto } from './process-photo'

// 每批只解码一张大图，序号失效后丢弃旧结果。切后台或卸载时只需恢复未完成的条目。
export function usePhotoDraft(initial: PhotoDraft, page: Page, library: StickerMeta[], recent: string[], creation?: Promise<number>) {
  const [draft, setDraft] = useState(initial)
  const [pages, setPages] = useState(() => new Map([[page.date, page]]))
  const [syncError, setSyncError] = useState(false)
  const [active, setActive] = useState('')
  const current = useRef(initial)
  const ended = useRef(false)
  const savedVersion = useRef(initial.draftVersion ?? 0)
  const writing = useRef(Promise.resolve())
  useEffect(() => {
    if (creation) writing.current = creation.then((v) => { savedVersion.current = v })
  }, [creation])
  const pagesRef = useRef(pages)
  const job = useRef<AbortController | null>(null)
  const [cycle, setCycle] = useState(0)

  const persist = useCallback((value: PhotoDraft) => {
    const write = writing.current.catch(() => undefined).then(async () => {
      if (value === current.current && !ended.current) {
        savedVersion.current = await saveDraft(value.id, value, savedVersion.current)
      }
    })
    writing.current = trackSave(write)
    write.then(() => setSyncError(false), () => setSyncError(true))
    return write
  }, [])

  const scheduled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    const flush = () => {
      if (!scheduled.current) return
      clearTimeout(scheduled.current)
      scheduled.current = undefined
      if (!ended.current) void persist(current.current)
    }
    const onHide = () => { if (document.hidden) flush() }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [persist])

  const change = useCallback((fn: (prev: PhotoDraft) => PhotoDraft, typing = false) => {
    if (ended.current) return
    const next = fn(current.current)
    if (next === current.current) return
    current.current = next
    setDraft(next)
    clearTimeout(scheduled.current)
    scheduled.current = undefined
    if (typing) {
      // 输入过程中合并连续击键，避免每个字符都要复制整批蒙版。
      scheduled.current = setTimeout(() => {
        scheduled.current = undefined
        void persist(next)
      }, 180)
    } else void persist(next)
  }, [persist])

  // 所有日期先解析完再分组，避免用户输入时突然换页。
  useEffect(() => {
    let stale = false
    if (initial.photos.every((p) => p.capturedAt !== undefined)) return
    void Promise.all(initial.photos.map(async (p) =>
      p.capturedAt === undefined ? (await extractExifDate(p.file))?.getTime() ?? null : p.capturedAt,
    )).then((times) => {
      if (stale) return
      const values = new Map(initial.photos.map((p, i) => [p.id, times[i]]))
      change((prev) => ({ ...prev, photos: prev.photos.map((p) => ({ ...p, capturedAt: values.get(p.id) })) }))
    })
    return () => { stale = true }
  }, [change, initial, persist])

  const datesKnown = draft.photos.every((p) => p.capturedAt !== undefined)
  const dates = Array.from(groupPhotos(draft).keys()).sort().join(',')
  const [pageError, setPageError] = useState(false)
  useEffect(() => {
    let stale = false
    if (!datesKnown) return
    setPageError(false)
    const missing = dates.split(',').filter((date) => date && !pagesRef.current.has(date))
    if (!missing.length) return
    void Promise.all(missing.map(loadPage)).then((results) => {
      if (stale) return
      const next = new Map(pagesRef.current)
      for (const result of results) next.set(result.date, result)
      pagesRef.current = next
      setPages(next)
    }, () => { if (!stale) setPageError(true) })
    return () => { stale = true }
  }, [datesKnown, dates, cycle])

  const pagesKnown = datesKnown && dates.split(',').every((key) => pages.has(key))

  // 合并或拆分日期后只重写日期已改变的自动评语，保留手写内容和主动清空的空串。
  useEffect(() => {
    if (!pagesKnown) return
    change((d) => {
      let edited = false
      const photos = d.photos.map((p) => {
        const r = p.result
        if (!p.finished || !r?.comment || r.handwritten || !r.commentDate) return p
        const date = journalDate(d, p)
        if (date === r.commentDate) return p
        const page = pages.get(date)
        if (!page) return p
        const time = parseKey(date)
        const shot = p.capturedAt ? new Date(p.capturedAt) : null
        time.setHours(shot?.getHours() ?? 12)
        const comment = generateComment({
          thing: r.thing, vibe: r.vibe, now: time, hasExactHour: !!shot, pageDate: date, mood: page.mood,
          weather: page.weather, persona: getCommentPersona(), library, recentComments: recent,
        })
        edited = true
        return { ...p, result: { ...r, comment, commentDate: date } }
      })
      return edited ? { ...d, photos } : d
    })
  }, [draft.photos, dates, pages, pagesKnown, change, library, recent])

  useEffect(() => {
    if (!pagesKnown) return
    const controller = new AbortController()
    job.current = controller
    const { signal } = controller
    void (async () => {
      while (!signal.aborted && !ended.current) {
        const photo = current.current.photos.find((p) => !p.finished && !p.error)
        if (!photo) break
        setActive(photo.id)
        const update = (patch: Partial<DraftPhoto>) => {
          if (!signal.aborted) change((prev) => updatePhoto(prev, photo, patch))
        }
        try {
          const result = await preparePhoto(photo, signal,
            (preview) => update({ result: preview }), library, () => {
              const date = journalDate(current.current, photo)
              return pagesRef.current.get(date) ?? emptyPage(date)
            }, recent, photo.whole)
          update({ result, previous: undefined, finished: true })
        } catch (e) {
          if (!signal.aborted) update({ error: e instanceof Error ? e.message : '无法处理这张照片' })
        }
      }
      if (!signal.aborted) setActive('')
    })()
    return () => controller.abort()
  }, [cycle, pagesKnown, library, recent, change])

  const restart = () => setCycle((v) => v + 1)
  const stop = async () => {
    job.current?.abort()
    setActive('')
    // 在停止接收结果前冻结当前版本，避免 IDB 提交后迟到的自动保存复活草稿。
    ended.current = true
    clearTimeout(scheduled.current)
    scheduled.current = undefined
    await writing.current.catch(() => undefined)
    return { ...current.current, draftVersion: savedVersion.current }
  }
  const resume = () => {
    ended.current = false
    void persist(current.current)
    restart()
  }
  const close = async (discard: boolean) => {
    const latest = await stop()
    if (discard) await trackSave(deleteDraft(latest.id, savedVersion.current))
    else savedVersion.current = await trackSave(saveDraft(latest.id, latest, savedVersion.current))
  }
  return { draft, pages, active, datesKnown, syncError, pageError, change, restart, stop, resume, close }
}
