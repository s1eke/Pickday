// 点开一张贴纸：上面看贴纸大图，底部是评语（可以改、可以换一句）
import { useRef, useState } from 'react'
import { inferThingFromCustomName, rerollComment } from '../ai/comment'
import type { Category } from '../ai/taxonomy'
import { useBack } from '../lib/backstack'
import { pad2 } from '../lib/dates'
import { useImageUrl } from '../lib/images'
import type { StickerItem, StickerMeta } from '../lib/types'
import { TypeText, spin, useClosing } from './fx'
import { Icon, ThingIcon } from './icons'

interface Props {
  item: StickerItem
  /** 这张贴纸在贴纸库里的记录（认出来是什么、什么时候拍的）；已从库里删掉就没有 */
  meta?: StickerMeta
  library: StickerMeta[]
  pageDate?: string
  weather?: string
  mood?: string
  recentComments?: string[]
  onChange: (comment: string) => void
  onClose: () => void
}

export function Viewer({
  item,
  meta,
  library,
  pageDate,
  weather,
  mood,
  recentComments,
  onChange,
  onClose,
}: Props) {
  const [closing, close] = useClosing(onClose, 200)
  useBack(close)
  const dice = useRef<HTMLSpanElement>(null)
  const stickerUrl = useImageUrl(item.imgId)
  const [draft, setDraft] = useState<string | null>(null) // 不是 null 就是正在改
  const openedAt = useRef(Date.now())
  const comment = item.comment ?? ''
  const thing = meta?.label
    ? meta.category && meta.category !== 'generic'
      ? { name: meta.label, category: meta.category as Category }
      : inferThingFromCustomName(meta.label, library)
    : null
  const at = meta ? new Date(meta.createdAt) : null

  const save = () => {
    if (draft !== null && draft.trim() !== comment) onChange(draft.trim())
    setDraft(null)
  }
  const reroll = () => {
    // 评语里的「第几次」「哪一餐」按拍的那一刻与手账页上下文算，而且不把这张自己算进去
    const others = library.filter((s) => s.imgId !== item.imgId)
    onChange(
      rerollComment(comment, {
        thing,
        now: at ?? undefined,
        pageDate,
        weather,
        mood,
        recentComments,
        library: others,
      }),
    )
    setDraft(null)
    spin(dice.current)
  }

  return (
    <div
      className={'viewer' + (closing ? ' closing' : '')}
      // 点图片的任意位置关掉。打开它的那一下点击有的浏览器会落到这里，所以刚打开的一瞬间不算
      onClick={() => Date.now() - openedAt.current > 350 && close()}
    >
      <button
        className="viewer-close"
        aria-label="关闭"
        onClick={(e) => {
          e.stopPropagation()
          close()
        }}
      >
        <Icon name="close" size={18} />
      </button>
      <div className="viewer-img">
        {stickerUrl && <img className="is-sticker" src={stickerUrl} alt={thing?.name ?? '贴纸'} draggable={false} />}
      </div>
      <div className="viewer-foot" onClick={(e) => e.stopPropagation()}>
        {(thing || at) && (
          <div className="viewer-meta">
            {thing && (
              <b>
                <ThingIcon thing={thing} size={17} /> {thing.name}
              </b>
            )}
            {at && (
              <span>
                {at.getMonth() + 1}月{at.getDate()}日 {pad2(at.getHours())}:{pad2(at.getMinutes())}
              </span>
            )}
          </div>
        )}
        {draft !== null ? (
          <textarea
            autoFocus
            className="viewer-input"
            rows={3}
            maxLength={80}
            placeholder="写一句评语…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
          />
        ) : (
          <p className={'viewer-comment' + (comment ? '' : ' empty')} onClick={() => setDraft(comment)}>
            {comment ? <TypeText text={comment} /> : '还没有评语，点这里写一句'}
          </p>
        )}
        <div className="viewer-actions">
          <button onClick={() => setDraft(comment)}>
            <Icon name="edit" size={15} /> 改一改
          </button>
          <button onPointerDown={(e) => e.preventDefault()} onClick={reroll}>
            <span className="dice" ref={dice}>
              <Icon name="dice" size={16} />
            </span>{' '}
            换一句
          </button>
        </div>
      </div>
    </div>
  )
}
