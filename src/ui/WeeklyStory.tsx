import { useEffect, useMemo, useState } from 'react'
import { cnDate, dateKey, weekday } from '../lib/dates'
import { loadPage, loadStickerMetas, type PageSummary } from '../lib/store'
import type { CollectionRecord } from '../lib/types'
import { chooseWeeklyStory, recentStoryDays, weeklyCollection, type Story } from '../lib/weekly-story'
import { StickerImg, toast } from './common'
import { Icon } from './icons'
import './weekly-story.css'

interface WeeklyStoryProps {
  summaries: PageSummary[]
  onRead: (date: string) => void
  onCreate: (col: CollectionRecord) => Promise<void>
}

function shortDate(date: string) {
  return date.slice(5).replace('-', '.')
}

export function WeeklyStory({ summaries, onRead, onCreate }: WeeklyStoryProps) {
  const today = dateKey()
  const recent = useMemo(
    () => recentStoryDays(summaries, today).filter((day) => day.itemCount > 0),
    [summaries, today],
  )
  const [story, setStory] = useState<Story | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let stale = false
    if (recent.length < 2) {
      setStory(null)
      return
    }
    void (async () => {
      const pages = await Promise.all(recent.map((p) => loadPage(p.date)))
      if (stale) return
      const ids = pages.flatMap((p) => p.items.flatMap((it) =>
        it.kind === 'sticker' && !it.decorative ? [it.imgId] : []))
      const library = await loadStickerMetas(ids)
      if (!stale) setStory(chooseWeeklyStory(pages, library, today))
    })().catch((error) => {
      if (!stale) {
        setStory(null)
        console.warn('[weekly-story]', error)
      }
    })
    return () => { stale = true }
  }, [recent, today])

  if (!story || recent.length < 2) return null
  const { days, startDate, endDate, regular, quote } = story
  const create = async () => {
    if (busy) return
    setBusy(true)
    try {
      await onCreate(weeklyCollection(story))
    } catch (error) {
      toast(error instanceof Error ? error.message : '未能保存合集，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="weekly-story" aria-label="一周回忆">
      <div className="weekly-heading">
        <div>
          <h2>一周回忆</h2>
          <span>{shortDate(startDate)} – {shortDate(endDate)} · 记录了 {days.length} 天</span>
        </div>
        {days.some((day) => day.moment) && (
          <button type="button" disabled={busy} onClick={create} className="weekly-save">
            <Icon name="archive" size={16} />
            {busy ? '保存中…' : '存为合集'}
          </button>
        )}
      </div>
      <div className="weekly-days">
        {days.map(({ date, moment, note }) => (
          <button
            key={date}
            type="button"
            onClick={() => onRead(date)}
            aria-label={`翻阅${cnDate(date)}的手账`}
          >
            <span className="weekly-stamp">
              {moment ? (
                <StickerImg
                  imgId={moment.item.imgId}
                  thumbnail={moment.meta}
                  className={moment.item.flipX ? 'weekly-flipped' : undefined}
                />
              ) : note ? (
                <span className="weekly-note">{note}</span>
              ) : (
                <span className="weekly-date">{Number(date.slice(-2))}</span>
              )}
            </span>
            {weekday(date)}
          </button>
        ))}
      </div>
      {regular && <p className="weekly-repeat">这周有 {regular.days} 天记下了「{regular.label}」</p>}
      {quote && (
        <button className="weekly-quote" type="button" onClick={() => onRead(quote.date)}>
          <time dateTime={quote.date}>{shortDate(quote.date)}</time>
          <span>{quote.text}</span>
          <Icon name="chevron-right" size={14} />
        </button>
      )}
    </section>
  )
}
