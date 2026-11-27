// 贴纸库：实拍日常主角贴纸（配手账便签寄语） + 手账装饰贴纸（精简拼贴预览卡）
import { useRef, useState } from 'react'
import type { JSX } from 'react'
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

export type DecoGroup = 'tape' | 'clip' | 'stamp' | 'accent'

export type DecoMeta = StickerMeta & {
  builtin?: boolean
  defaultComment?: string
  decorative?: boolean
  decoGroup?: DecoGroup
  decoHint?: string
  defaultSize?: number
}

export const isDecoMeta = (s: StickerMeta): boolean =>
  Boolean((s as DecoMeta).decorative || s.imgId.startsWith('builtin:'))

export const DECO_GROUP_ORDER: DecoGroup[] = ['tape', 'clip', 'stamp', 'accent']

export const DECO_GROUP_LABELS: Record<DecoGroup, string> = {
  tape: '胶带纸条',
  clip: '夹子票根',
  stamp: '印章火漆',
  accent: '压花星芒',
}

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

export function DecoGroupIcon({ group, size = 14 }: { group: DecoGroup; size?: number }): JSX.Element {
  const sw = 1.75
  switch (group) {
    case 'tape':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <g transform="rotate(-12 12 12)">
            <path
              d="M3.8 8.2L5 9.7L3.8 11.2L5 12.7L3.8 14.2L5 15.8H20.2L19 14.2L20.2 12.7L19 11.2L20.2 9.7L19 8.2H3.8Z"
              fill="#ffd88a"
              fillOpacity={0.68}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinejoin="round"
            />
            <path
              d="M9 8.5L7.3 15.5M13.6 8.5L11.9 15.5M17.8 8.5L16.1 15.5"
              stroke="currentColor"
              strokeWidth={1.35}
              strokeLinecap="round"
              strokeOpacity={0.75}
            />
          </g>
        </svg>
      )
    case 'clip':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <g transform="rotate(20 12 12)">
            <rect x="8.3" y="5.2" width="6.8" height="13.2" rx="3.4" fill="#ffd88a" fillOpacity={0.5} />
            <path
              d="M8.8 15.4V7.4C8.8 5.47 10.37 3.9 12.3 3.9C14.23 3.9 15.8 5.47 15.8 7.4V16.1C15.8 18.47 13.87 20.4 11.5 20.4C9.13 20.4 7.2 18.47 7.2 16.1V9.2C7.2 7.82 8.32 6.7 9.7 6.7C11.08 6.7 12.2 7.82 12.2 9.2V15.2"
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      )
    case 'stamp':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle
            cx="12"
            cy="12"
            r="8.3"
            fill="#f6b8ae"
            fillOpacity={0.7}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <circle
            cx="12"
            cy="12"
            r="5.3"
            stroke="currentColor"
            strokeWidth={1.25}
            strokeDasharray="2.1 1.8"
          />
          <path
            d="M12 14.5C12 14.5 9.3 12.7 9.3 10.9C9.3 9.95 10.05 9.3 10.9 9.3C11.45 9.3 11.85 9.6 12 10C12.15 9.6 12.55 9.3 13.1 9.3C13.95 9.3 14.7 9.95 14.7 10.9C14.7 12.7 12 14.5 12 14.5Z"
            fill="currentColor"
          />
        </svg>
      )
    case 'accent':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M11 3.6L12.95 9.05L18.4 11L12.95 12.95L11 18.4L9.05 12.95L3.6 11L9.05 9.05L11 3.6Z"
            fill="#ffd88a"
            fillOpacity={0.75}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M18.6 3.6V7.2M16.8 5.4H20.4"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
          />
          <circle cx="17.8" cy="17.8" r="1.25" fill="currentColor" />
        </svg>
      )
  }
}

type SourceFilter = 'all' | 'mine' | 'builtin'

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

  const userCount = library.filter((s) => !isDecoMeta(s)).length
  const builtinCount = library.filter(isDecoMeta).length

  const activeSource: SourceFilter =
    (source === 'mine' && userCount === 0) || (source === 'builtin' && builtinCount === 0) ? 'all' : source

  const bySource =
    activeSource === 'mine'
      ? library.filter((s) => !isDecoMeta(s))
      : activeSource === 'builtin'
        ? library.filter(isDecoMeta)
        : library

  const userCats = [
    ...new Set(
      bySource
        .filter((s) => !isDecoMeta(s))
        .map((s) => s.category)
        .filter(Boolean),
    ),
  ] as Category[]

  const decoGroups = DECO_GROUP_ORDER.filter((g) =>
    bySource.some((s) => isDecoMeta(s) && (s as DecoMeta).decoGroup === g),
  )

  const showFilterRow = decoGroups.length > 0 || userCats.length > 1

  const activeFilter =
    filter === 'all' ||
    (filter.startsWith('deco:') && decoGroups.includes(filter.slice(5) as DecoGroup)) ||
    (filter.startsWith('cat:') && userCats.includes(filter.slice(4) as Category))
      ? filter
      : 'all'

  const shown =
    activeFilter === 'all'
      ? bySource
      : activeFilter.startsWith('deco:')
        ? bySource.filter((s) => isDecoMeta(s) && (s as DecoMeta).decoGroup === activeFilter.slice(5))
        : bySource.filter((s) => !isDecoMeta(s) && s.category === activeFilter.slice(4))

  const pickSource = (next: SourceFilter) => {
    setSource(next)
    setFilter('all')
  }

  const save = async (s: StickerMeta) => {
    const blob = await getImage(s.imgId)
    if (!blob) return
    const ext = blob.type === 'image/webp' ? 'webp' : 'png'
    const r = await shareFile(blob, `贴纸-${s.label ?? s.imgId}.${ext}`, s.label ?? '贴纸')
    if (r === 'saved') toast('已保存图片')
    setCur(null)
  }

  const remove = async (s: StickerMeta) => {
    if (isDecoMeta(s)) return
    await removeFromLibrary(s.imgId)
    setCur(null)
    onChange()
    toast('已从贴纸库删除')
  }

  const subtitle =
    userCount > 0 && builtinCount > 0
      ? `拍下 ${userCount} 张日常主角 · ${builtinCount} 款手账装饰贴纸`
      : userCount > 0
        ? `拍下 ${userCount} 张日常主角，随时贴进今天`
        : builtinCount > 0
          ? `内置 ${builtinCount} 款手账装饰贴纸 · 拍下日常小物做主角`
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
                <p>拍一张手边的日常小物做主角，再用胶带印章拼贴点缀</p>
              </div>
              <button className="stk-invite-btn" onClick={onCapture}>
                拍一张试试
              </button>
            </div>
          )}

          <div className="stk-source-row" role="tablist" aria-label="贴纸来源">
            <button
              className={'stk-src-pill' + (activeSource === 'all' ? ' on' : '')}
              onClick={() => pickSource('all')}
            >
              全部 <i>{library.length}</i>
            </button>
            {userCount > 0 && (
              <button
                className={'stk-src-pill' + (activeSource === 'mine' ? ' on' : '')}
                onClick={() => pickSource('mine')}
              >
                我拍的 <i>{userCount}</i>
              </button>
            )}
            {builtinCount > 0 && (
              <button
                className={'stk-src-pill' + (activeSource === 'builtin' ? ' on' : '')}
                onClick={() => pickSource('builtin')}
              >
                装饰贴纸 <i>{builtinCount}</i>
              </button>
            )}
          </div>

          {showFilterRow && (
            <div className="chips stk-cat-chips">
              <button className={activeFilter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
                全部
              </button>
              {userCats.map((c) => (
                <button
                  key={'cat:' + c}
                  className={activeFilter === 'cat:' + c ? 'on' : ''}
                  onClick={() => setFilter('cat:' + c)}
                >
                  <ThingIcon thing={{ name: '', category: c }} size={14} />
                  {CATEGORY_NAME[c] ?? c}
                </button>
              ))}
              {userCats.length > 0 && decoGroups.length > 0 && <i className="stk-chip-sep" aria-hidden="true" />}
              {decoGroups.map((g) => (
                <button
                  key={'deco:' + g}
                  className={activeFilter === 'deco:' + g ? 'on' : ''}
                  onClick={() => setFilter('deco:' + g)}
                >
                  <DecoGroupIcon group={g} size={14} />
                  {DECO_GROUP_LABELS[g]}
                </button>
              ))}
            </div>
          )}

          <div className="lib-grid page stk-grid" key={activeSource + ':' + activeFilter}>
            {shown.map((s, i) => {
              const deco = isDecoMeta(s)
              return (
                <button
                  key={s.imgId}
                  className={'lib-cell stk-cell' + (deco ? ' is-builtin' : ' is-user')}
                  style={cssVars({ '--i': Math.min(i, 15) })}
                  onClick={() => setCur(s)}
                >
                  {deco && (
                    <span className="stk-cell-spark" title="装饰贴纸">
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
          onUse={(chosen) => {
            setCur(null)
            onUse(chosen)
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

function StickerPreviewModal(props: ModalProps) {
  if (isDecoMeta(props.sticker)) {
    return <DecoStickerPreviewModal {...props} />
  }
  return <UserStickerPreviewModal {...props} />
}

/** 精简装饰预览卡：手账拼贴底座 + 一句话拼贴小贴士 + 直接贴上今天 */
function DecoStickerPreviewModal({ sticker, onClose, onUse, onSave }: ModalProps) {
  const [closing, close] = useClosing(onClose, 200)
  useBack(close)

  const stageRef = useRef<HTMLDivElement>(null)
  useTilt(stageRef)

  const meta = sticker as DecoMeta
  const group: DecoGroup = meta.decoGroup ?? 'accent'
  const groupLabel = meta.decoGroup ? DECO_GROUP_LABELS[meta.decoGroup] : '拼贴点缀'
  const hint = meta.decoHint?.trim() || '贴在手账照片边角或空白处，自由旋转缩放做拼贴点缀'

  return (
    <div className={'sheet-mask stk-modal-mask' + (closing ? ' closing' : '')} onClick={close}>
      <div
        className="stk-modal stk-deco-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={sticker.label ?? '装饰贴纸预览'}
      >
        <div className="stk-modal-grip" />
        <button className="stk-modal-close" onClick={close} aria-label="关闭">
          <Icon name="close" size={17} />
        </button>

        {/* 1. 点阵/方格迷你手账拼贴展示台（~136px 高，支持触摸倾斜） */}
        <div className="stk-deco-showcase">
          <div className="stk-deco-stage" ref={stageRef}>
            <i className="stk-deco-mat" aria-hidden="true" />
            <StickerImg imgId={sticker.imgId} className="stk-deco-stage-img" />
          </div>
          <div className="stk-meta-row">
            <span className="stk-meta-pill name">
              <DecoGroupIcon group={group} size={15} />
              <span>{sticker.label ?? '手账装饰'}</span>
            </span>
            <span className="stk-meta-pill builtin">
              <BuiltinSpark size={12} />
              {groupLabel} · 手账装饰
            </span>
          </div>
        </div>

        {/* 2. 温暖精简的拼贴小贴士条（无评语编辑框、无换一句） */}
        <div className="stk-deco-tip">
          <div className="stk-deco-tip-head">
            <span className="stk-deco-tip-kicker">
              <i />
              拼贴小贴士
            </span>
            <span className="stk-deco-tip-badge">{groupLabel}</span>
          </div>
          <p className="stk-deco-tip-text">{hint}</p>
          <div className="stk-deco-tip-note">
            <Icon name="resize-handle" size={13} />
            <span>贴上画布后单击即可旋转、缩放或调整上下层级</span>
          </div>
        </div>

        {/* 3. 底部操作：贴到今天 + 保存 / 分享（无删除按钮） */}
        <div className="stk-actions">
          <button className="btn primary stk-btn-use" onClick={() => onUse(sticker)}>
            <Icon name="journal" size={18} active />
            贴到今天
          </button>
          <div className="stk-actions-sub">
            <button className="btn stk-btn-sub" onClick={() => onSave(sticker)}>
              <Icon name="share" size={15} />
              保存 / 分享
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 实拍主角贴纸详情卡：小巧标本展示台 + 放大的手账寄语便签卡 */
function UserStickerPreviewModal({ sticker, library, onClose, onUse, onSave, onRemove }: ModalProps) {
  const [closing, close] = useClosing(onClose, 200)
  useBack(close)

  const thing = resolveStickerThing(sticker, library)
  const catKey = (thing?.category ?? (sticker.category as Category | undefined) ?? 'generic') as Category
  const catLabel = CATEGORY_NAME[catKey] ?? '日常'

  const [previewTip, setPreviewTip] = useState<string>(() => {
    const preset = (sticker as DecoMeta).defaultComment?.trim()
    if (preset) return preset
    const others = library.filter((s) => s.imgId !== sticker.imgId && !isDecoMeta(s))
    return rerollComment('', {
      thing,
      now: new Date(sticker.createdAt),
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
    const others = library.filter((s) => s.imgId !== sticker.imgId && !isDecoMeta(s))
    const next = rerollComment(current, {
      thing,
      now: new Date(sticker.createdAt),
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
            <span className="stk-meta-pill date">{formatCaptureDate(sticker.createdAt)}</span>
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
            <button className="btn danger stk-btn-sub stk-btn-del" onClick={() => onRemove(sticker)}>
              <Icon name="trash" size={15} />
              删除
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
