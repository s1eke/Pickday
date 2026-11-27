// 贴纸库：所有抠过的日常贴纸 + 内置精选贴纸 + 贴纸与寄语便签预览卡
import { useRef, useState } from 'react'
import { inferThingFromCustomName, rerollComment } from '../ai/comment'
import { CATEGORY_NAME } from '../ai/taxonomy'
import type { Category, Thing } from '../ai/taxonomy'
import { useBack } from '../lib/backstack'
import { shareFile } from '../lib/platform'
import { getImage, removeFromLibrary } from '../lib/store'
import { TIP_FONT } from '../lib/tipstyle'
import type { StickerMeta } from '../lib/types'
import { StickerImg, toast } from './common'
import { TypeText, cssVars, flash, spin, useClosing, useTilt } from './fx'
import { Icon, ThingIcon } from './icons'
import './stickers.css'

type RichStickerMeta = StickerMeta & { builtin?: boolean; defaultComment?: string }
const isBuiltin = (s: StickerMeta) => Boolean((s as RichStickerMeta).builtin || s.imgId.startsWith('builtin:'))

type SourceFilter = 'all' | 'mine' | 'builtin'

interface Props {
  library: StickerMeta[]
  onChange: () => void
  onUse: (s: StickerMeta) => void
  onCapture: () => void
}

function BuiltinSpark({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 1.4L9.65 6.35L14.6 8L9.65 9.65L8 14.6L6.35 9.65L1.4 8L6.35 6.35L8 1.4Z"
        fill="#f5b855"
        stroke="#4a382c"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="1.1" fill="#fffaf2" />
    </svg>
  )
}

function resolveStickerThing(s: StickerMeta, library: StickerMeta[]): Thing | null {
  if (s.label) {
    if (s.category && s.category !== 'generic') {
      return { name: s.label, category: s.category as Category }
    }
    return inferThingFromCustomName(s.label, library)
  }
  if (s.category && s.category !== 'generic') {
    const cat = s.category as Category
    return { name: CATEGORY_NAME[cat] ?? '', category: cat }
  }
  return null
}

function formatCaptureDate(ts: number): string {
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日 拾光`
}

export function Stickers({ library, onChange, onUse, onCapture }: Props) {
  const [cur, setCur] = useState<StickerMeta | null>(null)
  const [source, setSource] = useState<SourceFilter>('all')
  const [filter, setFilter] = useState<string>('all')

  const userCount = library.filter((s) => !isBuiltin(s)).length
  const builtinCount = library.filter(isBuiltin).length

  const activeSource: SourceFilter =
    (source === 'mine' && userCount === 0) || (source === 'builtin' && builtinCount === 0) ? 'all' : source

  const bySource =
    activeSource === 'mine'
      ? library.filter((s) => !isBuiltin(s))
      : activeSource === 'builtin'
        ? library.filter(isBuiltin)
        : library

  const cats = [...new Set(bySource.map((s) => s.category).filter(Boolean))] as Category[]
  const activeCat = filter !== 'all' && !cats.includes(filter as Category) ? 'all' : filter
  const shown = activeCat === 'all' ? bySource : bySource.filter((s) => s.category === activeCat)

  const save = async (s: StickerMeta) => {
    const blob = await getImage(s.imgId)
    if (!blob) return
    const ext = blob.type === 'image/webp' ? 'webp' : 'png'
    const r = await shareFile(blob, `贴纸-${s.label ?? s.imgId}.${ext}`, s.label ?? '贴纸')
    if (r === 'saved') toast('已保存图片')
    setCur(null)
  }

  const remove = async (s: StickerMeta) => {
    if (isBuiltin(s)) return
    await removeFromLibrary(s.imgId)
    setCur(null)
    onChange()
    toast('已从贴纸库删除')
  }

  const subtitle =
    userCount > 0 && builtinCount > 0
      ? `拍下 ${userCount} 张日常 · 内置 ${builtinCount} 张手账贴纸`
      : userCount > 0
        ? `拍下 ${userCount} 张日常好物，随时贴进今天`
        : builtinCount > 0
          ? `已为你备好 ${builtinCount} 张手账贴纸，随时贴进今天`
          : '拍过的东西都收在这里，变成专属贴纸'

  return (
    <div className="home stk-page">
      <header className="home-head stk-head">
        <div className="stk-head-main">
          <h1>我的贴纸</h1>
          <p className="stk-head-sub">{subtitle}</p>
        </div>
        <button className="stk-capture-pill" onClick={onCapture}>
          <Icon name="camera" size={15} active />
          <span>+ 拍贴纸</span>
        </button>
      </header>

      {library.length === 0 ? (
        <div className="today-card">
          <div className="today-emoji">
            <Icon name="scissors-illust" size={40} />
          </div>
          <div className="today-text">
            <b>贴纸库还是空的</b>
            <span>拍照后会自动把主体抠出来，变成一张带白边的贴纸</span>
            <div className="today-actions">
              <button className="btn primary" onClick={onCapture}>
                拍一张试试
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {userCount === 0 && (
            <div className="stk-invite-banner">
              <div className="stk-invite-badge" aria-hidden="true">
                <Icon name="scissors-illust" size={28} />
              </div>
              <div className="stk-invite-body">
                <p>拍一张手边的小东西，自动抠成你的专属白边贴纸</p>
              </div>
              <button className="stk-invite-btn" onClick={onCapture}>
                拍一张试试
              </button>
            </div>
          )}

          <div className="stk-source-row" role="tablist" aria-label="贴纸来源">
            <button
              className={'stk-src-pill' + (activeSource === 'all' ? ' on' : '')}
              onClick={() => setSource('all')}
            >
              全部 <i>{library.length}</i>
            </button>
            {userCount > 0 && (
              <button
                className={'stk-src-pill' + (activeSource === 'mine' ? ' on' : '')}
                onClick={() => setSource('mine')}
              >
                我拍的 <i>{userCount}</i>
              </button>
            )}
            {builtinCount > 0 && (
              <button
                className={'stk-src-pill' + (activeSource === 'builtin' ? ' on' : '')}
                onClick={() => setSource('builtin')}
              >
                内置精选 <i>{builtinCount}</i>
              </button>
            )}
          </div>

          {cats.length > 1 && (
            <div className="chips stk-cat-chips">
              <button className={activeCat === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
                全部
              </button>
              {cats.map((c) => (
                <button key={c} className={activeCat === c ? 'on' : ''} onClick={() => setFilter(c)}>
                  <ThingIcon thing={{ name: '', category: c }} size={14} />
                  {CATEGORY_NAME[c] ?? c}
                </button>
              ))}
            </div>
          )}

          <div className="lib-grid page stk-grid" key={activeSource + ':' + activeCat}>
            {shown.map((s, i) => {
              const builtin = isBuiltin(s)
              return (
                <button
                  key={s.imgId}
                  className={'lib-cell stk-cell' + (builtin ? ' is-builtin' : ' is-user')}
                  style={cssVars({ '--i': Math.min(i, 15) })}
                  onClick={() => setCur(s)}
                >
                  {builtin && (
                    <span className="stk-cell-spark" title="内置精选">
                      <BuiltinSpark />
                    </span>
                  )}
                  <div className="stk-cell-art">
                    <StickerImg imgId={s.imgId} />
                  </div>
                  {s.label && <em className="stk-cell-tag">{s.label}</em>}
                </button>
              )
            })}
          </div>
        </>
      )}

      {cur && (
        <StickerPreviewModal
          key={cur.imgId}
          sticker={cur}
          library={library}
          onClose={() => setCur(null)}
          onUse={(withTip) => {
            setCur(null)
            onUse(withTip)
          }}
          onSave={save}
          onRemove={remove}
        />
      )}
    </div>
  )
}

interface ModalProps {
  sticker: StickerMeta
  library: StickerMeta[]
  onClose: () => void
  onUse: (s: StickerMeta) => void
  onSave: (s: StickerMeta) => void
  onRemove: (s: StickerMeta) => void
}

function StickerPreviewModal({ sticker, library, onClose, onUse, onSave, onRemove }: ModalProps) {
  const [closing, close] = useClosing(onClose, 200)
  useBack(close)

  const builtin = isBuiltin(sticker)
  const thing = resolveStickerThing(sticker, library)
  const catKey = (thing?.category ?? (sticker.category as Category | undefined) ?? 'generic') as Category
  const catLabel = CATEGORY_NAME[catKey] ?? '日常'

  const [previewTip, setPreviewTip] = useState<string>(() => {
    const preset = (sticker as RichStickerMeta).defaultComment?.trim()
    if (preset) return preset
    const others = library.filter((s) => s.imgId !== sticker.imgId && !isBuiltin(s))
    return rerollComment('', {
      thing,
      now: builtin ? undefined : new Date(sticker.createdAt),
      library: others,
    })
  })
  const [draft, setDraft] = useState<string | null>(null)

  const specimenRef = useRef<HTMLDivElement>(null)
  const noteCardRef = useRef<HTMLDivElement>(null)
  const diceRef = useRef<HTMLSpanElement>(null)
  useTilt(specimenRef)

  const commitDraft = () => {
    if (draft !== null) {
      const cleaned = draft.trim()
      if (cleaned) setPreviewTip(cleaned)
    }
    setDraft(null)
  }

  const reroll = () => {
    const current = (draft !== null ? draft : previewTip).trim() || previewTip
    const others = library.filter((s) => s.imgId !== sticker.imgId && !isBuiltin(s))
    const next = rerollComment(current, {
      thing,
      now: builtin ? undefined : new Date(sticker.createdAt),
      library: others,
    })
    setPreviewTip(next)
    setDraft(null)
    spin(diceRef.current)
    flash(noteCardRef.current)
  }

  const handleUse = () => {
    const chosen = (draft !== null ? draft : previewTip).trim() || previewTip
    onUse({ ...sticker, defaultComment: chosen } as StickerMeta)
  }

  return (
    <div className={'sheet-mask stk-modal-mask' + (closing ? ' closing' : '')} onClick={close}>
      <div
        className="stk-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={sticker.label ?? '贴纸详情'}
      >
        <div className="stk-modal-grip" />
        <button className="stk-modal-close" onClick={close} aria-label="关闭">
          <Icon name="close" size={17} />
        </button>

        {/* 1. 顶部小巧贴纸标本展示区 */}
        <div className={'stk-showcase' + (draft !== null ? ' editing' : '')}>
          <div className="stk-specimen" ref={specimenRef}>
            <StickerImg imgId={sticker.imgId} className="stk-specimen-img" />
          </div>
          <div className="stk-meta-row">
            <span className="stk-meta-pill name">
              <ThingIcon thing={thing ?? { name: '', category: 'generic' }} size={15} />
              <span>{sticker.label ?? (thing?.name || '日常贴纸')}</span>
            </span>
            {builtin ? (
              <span className="stk-meta-pill builtin">
                <BuiltinSpark size={12} />
                内置精选
              </span>
            ) : (
              <span className="stk-meta-pill date">{formatCaptureDate(sticker.createdAt)}</span>
            )}
          </div>
        </div>

        {/* 2. 中部放大的手账寄语便签卡 */}
        <div className="stk-note-wrap">
          <div className="stk-washi-tape" aria-hidden="true" />
          <div className="stk-note-card" ref={noteCardRef}>
            <div className="stk-note-head">
              <span className="stk-note-kicker">
                <i />
                TIPS · 手账便签
              </span>
              <span className="stk-note-stamp">{catLabel} · 拾光</span>
            </div>

            <div className="stk-note-body">
              <span className="stk-quote-mark open" aria-hidden="true">
                “
              </span>
              {draft !== null ? (
                <textarea
                  autoFocus
                  className="stk-note-textarea"
                  style={{ fontFamily: TIP_FONT }}
                  rows={3}
                  maxLength={90}
                  placeholder="写一句贴进手账的话…"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              ) : (
                <p
                  className={'stk-note-quote' + (previewTip.length > 46 ? ' long' : '')}
                  style={{ fontFamily: TIP_FONT }}
                  onClick={() => setDraft(previewTip)}
                  title="点一下修改寄语"
                >
                  <TypeText text={previewTip} />
                </p>
              )}
              <span className="stk-quote-mark close" aria-hidden="true">
                ”
              </span>
            </div>

            <div className="stk-note-foot">
              <span className="stk-note-hint">
                {draft !== null ? `${draft.length}/90 字` : '点文字可改写寄语'}
              </span>
              <div className="stk-note-tools">
                {draft !== null ? (
                  <>
                    <button className="stk-chip-btn ghost" onClick={() => setDraft(null)}>
                      取消
                    </button>
                    <button className="stk-chip-btn accent" onClick={commitDraft}>
                      <Icon name="check" size={14} />
                      写好了
                    </button>
                  </>
                ) : (
                  <button className="stk-chip-btn" onClick={() => setDraft(previewTip)}>
                    <Icon name="edit" size={14} />
                    改一改
                  </button>
                )}
                <button className="stk-chip-btn reroll" onPointerDown={(e) => e.preventDefault()} onClick={reroll}>
                  <span className="dice" ref={diceRef}>
                    <Icon name="dice" size={15} />
                  </span>
                  换一句
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 3. 底部操作按钮 */}
        <div className="stk-actions">
          <button className="btn primary stk-btn-use" onClick={handleUse}>
            <Icon name="journal" size={18} active />
            贴到今天
          </button>
          <div className="stk-actions-sub">
            <button className="btn stk-btn-sub" onClick={() => onSave(sticker)}>
              <Icon name="share" size={15} />
              保存 / 分享
            </button>
            {!builtin && (
              <button className="btn danger stk-btn-sub stk-btn-del" onClick={() => onRemove(sticker)}>
                <Icon name="trash" size={15} />
                删除
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
