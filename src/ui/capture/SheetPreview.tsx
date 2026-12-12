import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cnDate, weekday } from '../../lib/dates'
import { paperCss, PAPERS, TIP_FONT } from '../../lib/tipstyle'
import { PAGE_H, PAGE_W, type Page, type StickerItem } from '../../lib/types'
import { StickerImg, TipView } from '../common'
import { StrokeSvg } from '../editor/DrawingLayer'
import type { StickerShape } from '../editor/auto-layout'
import { Icon, MoodIcon, WeatherIcon } from '../icons'
import { PendingPhoto } from './PendingPhoto'
import { arrangeDraft, type DraftPhoto, type PhotoDraft } from './draft'

function PendingSticker({ photo, item, active, open, index }: {
  photo: DraftPhoto; item: StickerItem; active: boolean; open: () => void; index: number
}) {
  const [url, setUrl] = useState('')
  const blob = photo.result?.blob
  useEffect(() => {
    if (!blob) return
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return (
    <button type="button" aria-label={'修改第 ' + (index + 1) + ' 张贴纸'}
      className={'draft-sticker' + (!photo.result ? ' pending' : '') + (active ? ' working' : '')}
      style={{
        left: item.x, top: item.y, width: item.w * item.scale, height: item.h * item.scale,
        transform: 'translate(-50%,-50%) rotate(' + item.rot + 'deg)',
      }} onClick={open}>
      {!photo.error && !blob && <PendingPhoto file={photo.file} />}
      {blob && url && !photo.error && <img alt="" src={url} draggable={false} />}
      {photo.error && <span className="draft-alert">重试</span>}
      {photo.result?.handwritten && photo.result.comment && <span className="draft-ink"><Icon name="pen" size={13} /></span>}
    </button>
  )
}

export function SheetPreview({ page, draft, photos, shapes, active, onPhoto, onNote }: {
  page: Page; draft: PhotoDraft; photos: DraftPhoto[]; shapes: Map<string, StickerShape>; active: string
  onPhoto: (id: string) => void; onNote: () => void
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.75)
  useLayoutEffect(() => {
    const el = wrap.current!
    const resize = () => setScale(Math.max(0.1, Math.min((el.clientWidth - 32) / PAGE_W, (el.clientHeight - 22) / PAGE_H)))
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const preset = draft.layouts[page.date]
  const placed = useMemo(() => arrangeDraft(photos, page, preset, shapes), [photos, page, preset, shapes])
  const text = draft.notes[page.date]?.trim()
  return (
    <div className="stage-wrap" ref={wrap}>
      <div className="stage-box" style={{ width: PAGE_W * scale, height: PAGE_H * scale }}>
        <div className="stage" style={{ width: PAGE_W, height: PAGE_H, transform: 'scale(' + scale + ')', ...paperCss(page.paper) }}>
          <div className="page-head" style={{ color: PAPERS[page.paper].ink, fontFamily: TIP_FONT }}>
            <div className="ph-left"><span className="ph-date">{cnDate(page.date)}</span><span className="ph-week">{weekday(page.date)}</span></div>
            <div className="ph-mood">
              {page.weather !== 'unknown' && <WeatherIcon value={page.weather} />}
              {page.mood !== 'unknown' && <MoodIcon value={page.mood} />}
              {page.mood === 'unknown' && page.weather === 'unknown' && <span>{page.date.slice(0, 4)}</span>}
            </div>
            <i />
          </div>
          {page.items.map((it) => it.kind === 'stroke' ? <StrokeSvg key={it.id} stroke={it} /> : (
            <div key={it.id} className="item" style={{
              left: it.x, top: it.y, pointerEvents: 'none',
              transform: 'translate(-50%,-50%) rotate(' + it.rot + 'deg) scale(' + it.scale + ')',
            }}>
              {it.kind === 'sticker'
                ? <StickerImg imgId={it.imgId} w={it.w} h={it.h} className={'sticker-img' + (it.flipX ? ' flipped' : '')} />
                : <TipView text={it.text} style={it.style} color={it.color} />}
            </div>
          ))}
          {placed.map((item, i) => (
            <PendingSticker key={item.id} item={item} index={i} photo={photos[i]} active={active === item.id}
              open={() => onPhoto(item.id)} />
          ))}
          {(!page.items.length || text) && (
            <button className="draft-note" type="button" onClick={onNote}>
              {text ? <TipView text={text} style="tape" color="#ffe2b2" /> : <><Icon name="pen" size={16} /> 给这一天写句话</>}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
