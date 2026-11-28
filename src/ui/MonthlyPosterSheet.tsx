// 月度拾光海报弹层：实时统计概览 + 1080×1680 海报预览 + 保存/分享
import { useEffect, useMemo, useState } from 'react'
import { pad2 } from '../lib/dates'
import { computeMonthlyStats, renderMonthlyPoster } from '../lib/monthly-poster'
import { shareFile } from '../lib/platform'
import { canvasToBlob } from '../lib/render'
import type { Page, StickerMeta } from '../lib/types'
import { Sheet, StickerImg, toast } from './common'
import { CountUp } from './fx'
import { Icon, MoodIcon, WeatherIcon } from './icons'

interface Props {
  year: number
  /** 1-12 */
  month: number
  pages: Page[]
  library?: StickerMeta[]
  onClose: () => void
}

export function MonthlyPosterSheet({ year, month, pages, library, onClose }: Props) {
  const stats = useMemo(() => computeMonthlyStats(year, month, pages, library), [year, month, pages, library])
  const [posterUrl, setPosterUrl] = useState<string | null>(null)
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null)
  const [rendering, setRendering] = useState(true)
  const [error, setError] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [retrySeq, setRetrySeq] = useState(0)

  useEffect(() => {
    let alive = true
    let madeUrl: string | null = null
    setRendering(true)
    setError(false)
    setPosterBlob(null)
    setPosterUrl(null)

    ;(async () => {
      try {
        const canvas = await renderMonthlyPoster(stats)
        const blob = await canvasToBlob(canvas, 'image/png')
        if (!alive) return
        madeUrl = URL.createObjectURL(blob)
        setPosterBlob(blob)
        setPosterUrl(madeUrl)
        setRendering(false)
      } catch (e) {
        console.warn('[monthly-poster]', e)
        if (alive) {
          setError(true)
          setRendering(false)
        }
      }
    })()

    return () => {
      alive = false
      if (madeUrl) URL.revokeObjectURL(madeUrl)
    }
  }, [stats, retrySeq])

  const handleShare = async () => {
    if (!posterBlob || sharing) return
    setSharing(true)
    try {
      const filename = `拾光月报-${year}-${pad2(month)}.png`
      const title = `${year} 年 ${month} 月 · 拾光月报`
      const res = await shareFile(posterBlob, filename, title)
      if (res === 'shared') toast('已打开分享')
      else if (res === 'saved') toast('已保存月报海报')
    } catch {
      toast('保存失败，请重试')
    } finally {
      setSharing(false)
    }
  }

  const maxMood = Math.max(1, stats.moods[0]?.count ?? 1)

  return (
    <Sheet title={`${year} 年 ${month} 月 · 拾光月报`} onClose={onClose}>
      <div className="poster-sheet">
        <div className="poster-stats-row">
          <div className="poster-stat">
            <b>
              <CountUp value={stats.recordedDays} />
            </b>
            <span>记录天数</span>
          </div>
          <div className="poster-stat">
            <b>
              <CountUp value={stats.stickerCount} />
            </b>
            <span>贴纸数</span>
          </div>
          <div className="poster-stat">
            <b>
              <CountUp value={stats.commentCount} />
            </b>
            <span>评语数</span>
          </div>
        </div>

        {(stats.moods.length > 0 || stats.weathers.length > 0) && (
          <div className="poster-live-card">
            {stats.moods.length > 0 && (
              <div className="poster-mood-list">
                {stats.moods.slice(0, 4).map((m) => (
                  <div className="poster-mood-row" key={m.key}>
                    <span className="poster-mood-label">
                      <MoodIcon value={m.key} size={18} />
                      {m.label}
                    </span>
                    <div className="poster-mood-track">
                      <i style={{ width: `${Math.max(10, Math.round((m.count / maxMood) * 100))}%` }} />
                    </div>
                    <em className="poster-mood-val">{m.count}天</em>
                  </div>
                ))}
              </div>
            )}

            {stats.weathers.length > 0 && (
              <div className="poster-weather-row">
                {stats.weathers.slice(0, 4).map((w) => (
                  <span className="poster-weather-pill" key={w.key}>
                    <WeatherIcon value={w.key} size={15} />
                    {w.label} {w.count}
                  </span>
                ))}
              </div>
            )}

            {stats.topItems.length > 0 && (
              <div className="poster-top-items">
                <span className="poster-top-title">常客</span>
                <div className="poster-top-list">
                  {stats.topItems.map((it, i) => (
                    <span className="poster-top-pill" key={it.label}>
                      <i>#{i + 1}</i>
                      {it.imgId && <StickerImg imgId={it.imgId} className="poster-top-thumb" />}
                      <b>{it.label}</b>
                      <em>×{it.count}</em>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="poster-preview-wrap">
          {rendering ? (
            <div className="poster-loading" role="status" aria-live="polite">
              <div className="poster-spinner" />
              <span>正在排版你的月度拾光海报…</span>
            </div>
          ) : error || !posterUrl ? (
            <div className="poster-loading">
              <span>海报生成遇到了一点小问题</span>
              <button className="btn small" style={{ marginLeft: 0 }} onClick={() => setRetrySeq((s) => s + 1)}>
                重新生成
              </button>
            </div>
          ) : (
            <img
              className="poster-preview-img"
              src={posterUrl}
              alt={`${year} 年 ${month} 月拾光月报海报预览`}
            />
          )}
        </div>

        <div className="poster-actions">
          <button
            className="btn primary big"
            disabled={rendering || !posterBlob || sharing}
            onClick={handleShare}
          >
            <Icon name="share" size={18} />
            {sharing ? '正在导出…' : '保存 / 分享月报'}
          </button>
        </div>
      </div>
    </Sheet>
  )
}
