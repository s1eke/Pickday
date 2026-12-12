// 单张精修只负责当前选择。导入调度、日期分组与提交由整页草稿管理。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  VAGUE_NAMES,
  generateComment,
  getCommentPersona,
  inferThingFromCustomName,
  rerollComment,
  setCommentPersona,
} from '../ai/comment'
import type { CommentContext, CommentPersona, VibeKey } from '../ai/comment'
import {
  createFallbackCutoutResult,
  decodePhoto,
  makeStickerAsync,
  rebuildCutoutFromMaskAsync,
  runBoxRecut,
  stickerBlob,
} from '../ai/cutout'
import type { CandidateBlob, DetailedCutoutResult, StickerStyle } from '../ai/cutout'
import { recognizeSubject } from '../ai/recognize'
import { extractCandidateBlobs } from '../ai/mask-refine'
import type { CaptureResult } from './capture/draft'
import { expandMask, packMask } from './capture/recipe'
import { sampleStickerShape } from './editor/auto-layout'
import type { Thing } from '../ai/taxonomy'
import { useBack } from '../lib/backstack'
import { dateKey } from '../lib/dates'
import { resolvePhotoTime } from '../lib/exif'
import type { MoodKey, StickerMeta, WeatherKey } from '../lib/types'
import { MaskEditor } from './MaskEditor'
import type { MaskBox } from './MaskEditor'
import './capture-extra.css'
import { Sparkles, flash, spin, useTilt } from './fx'
import { Icon, ScanFrameSvg, ThingIcon } from './icons'

interface Props {
  photo: Blob
  library: StickerMeta[]
  pageDate?: string
  weather?: WeatherKey
  mood?: MoodKey
  recentComments?: string[]
  initial: CaptureResult
  editingVersion?: boolean
  onCancel: () => void
  onDone: (r: CaptureResult) => void | Promise<void>
}

type Phase = 'decode' | 'cutout' | 'think' | 'ready' | 'error'

const PHASE_TEXT: Record<Phase, string> = {
  decode: '正在看照片…',
  cutout: '正在把主体剪下来…',
  think: '正在想评语…',
  ready: '',
  error: '',
}

const STYLES: { key: StickerStyle; name: string }[] = [
  { key: 'outline', name: '白边' },
  { key: 'cream', name: '奶油边' },
  { key: 'stamp', name: '邮票' },
  { key: 'clean', name: '无边' },
  { key: 'polaroid', name: '拍立得' },
]

const PERSONA_PILLS: { key: CommentPersona; short: string; title: string }[] = [
  { key: 'warm', short: '温柔', title: '温柔拾光' },
  { key: 'witty', short: '吐槽', title: '轻松吐槽' },
  { key: 'poetic', short: '诗意', title: '简短诗意' },
  { key: 'foodie', short: '元气', title: '吃货日常' },
]

function formatPolaroidDate(dateStr: string): string {
  return dateStr.replace(/-/g, '.')
}

export function CaptureSheet({
  photo,
  library,
  pageDate,
  weather,
  mood,
  recentComments,
  initial,
  editingVersion,
  onCancel,
  onDone,
}: Props) {
  useBack(() => { if (!busy) onCancel() })
  const [phase, setPhase] = useState<Phase>('decode')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [confirmed, setConfirmed] = useState(!!initial.confirmed)
  const [style, setStyle] = useState<StickerStyle>(initial.style)
  const [thing, setThing] = useState<Thing | null>(initial.thing)
  const [candidates, setCandidates] = useState<Thing[]>(() => initial.candidates?.length ? initial.candidates : initial.thing ? [initial.thing] : [])
  const [vibe, setVibe] = useState<VibeKey | null>(initial.vibe ?? null)
  const [embed, setEmbed] = useState<string | undefined>(initial.embed)
  const [fromMemory, setFromMemory] = useState(Boolean(initial.thing?.traits?.fromMemory))
  const [comment, setComment] = useState(initial.comment)
  const [persona, setPersona] = useState<CommentPersona>(() => getCommentPersona())
  const [showPolaroidMark, setShowPolaroidMark] = useState(!!initial.mark)
  /** 评语被手动改过之后，换识别结果或切换目标日期时就不再自动覆盖 */
  const [touched, setTouched] = useState(!!initial.handwritten)
  const [naming, setNaming] = useState(false)
  const [custom, setCustom] = useState(initial.confirmed ? initial.thing?.name ?? '' : '')
  const [editingMask, setEditingMask] = useState(false)
  const [busy, setBusy] = useState(false)
  const work = useRef<{ photo: HTMLCanvasElement; res: DetailedCutoutResult } | null>(null)
  const timeRef = useRef<{ date: Date; hasExactHour: boolean; exifDate: Date | null }>({
    date: new Date(),
    hasExactHour: true,
    exifDate: null,
  })
  const aliveRef = useRef(true)
  const recogSeq = useRef(0)
  const [version, setVersion] = useState(0)

  const activeTargetDate = pageDate ?? dateKey()

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // 处理过程中把照片本身亮出来做「扫描」动画（浏览器显示不了的格式就只留剪刀）
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  useEffect(() => {
    const u = URL.createObjectURL(photo)
    setPhotoUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [photo])

  const previewRef = useRef<HTMLDivElement>(null)
  const commentRef = useRef<HTMLTextAreaElement>(null)
  const diceRef = useRef<HTMLSpanElement>(null)
  useTilt(previewRef, phase === 'ready' && !editingMask)

  const buildCommentCtx = (
    nextThing: Thing | null,
    nextVibe: VibeKey | null = vibe,
    nextPersona: CommentPersona = persona,
  ): CommentContext => {
    return {
      thing: nextThing,
      now: timeRef.current.date,
      pageDate,
      hasExactHour: timeRef.current.hasExactHour,
      weather,
      mood,
      vibe: nextVibe,
      library,
      recentComments,
      persona: nextPersona,
    }
  }

  useEffect(() => {
    let alive = true
    void Promise.all([decodePhoto(photo), resolvePhotoTime(photo, pageDate)]).then(async ([canvas, time]) => {
      if (!alive) return
      const { mask } = initial
      const alpha = expandMask(mask)
      const { blobs } = extractCandidateBlobs(alpha.slice(), mask.width, mask.height)
      const res = mask.ok
        ? await rebuildCutoutFromMaskAsync(canvas, alpha, mask.width, mask.height, blobs, false)
        : createFallbackCutoutResult(canvas, alpha, mask.width, mask.height, blobs)
      if (!alive) return
      if (!res.ok) {
        setStyle('polaroid')
        setNote('保留了完整画面。也可以手动选出你想贴的部分。')
      }
      timeRef.current = time
      work.current = { photo: canvas, res }
      setVersion((v) => v + 1)
      setPhase('ready')
    }).catch(() => {
      if (!alive) return
      setError('无法读取编辑素材')
      setPhase('error')
    })
    return () => { alive = false }
  }, [photo, pageDate, initial])

  const polaroidCaption = useMemo(() => {
    if (style !== 'polaroid' || !showPolaroidMark) return undefined
    const typed = custom.trim()
    if (typed) return typed
    const name = thing?.name.trim() ?? ''
    if (!name || VAGUE_NAMES.has(name)) return undefined
    return name
  }, [custom, thing, style, showPolaroidMark])

  const isPolaroidView = style === 'polaroid' || Boolean(work.current && !work.current.res.ok)
  const polaroidDateText = formatPolaroidDate(activeTargetDate)

  // 异步制作白边，连续切换时只接受当前选择的结果。
  const renderKey = JSON.stringify([version, style, showPolaroidMark, polaroidDateText, polaroidCaption])
  const [sticker, setSticker] = useState<{ canvas: HTMLCanvasElement; key: string } | null>(null)
  useEffect(() => {
    const w = work.current
    if (!w) return
    let stale = false
    const opts = isPolaroidView && showPolaroidMark ? { polaroidDate: polaroidDateText, polaroidCaption } : undefined
    void makeStickerAsync(w.photo, w.res, style, opts).then((canvas) => {
      if (!stale) setSticker({ canvas, key: renderKey })
    }).catch(() => {
      if (stale) return
      setError('这张贴纸未能生成，请重新打开')
      setPhase('error')
    })
    return () => { stale = true }
  }, [renderKey, style, isPolaroidView, polaroidCaption, polaroidDateText, showPolaroidMark])
  const drawPreview = useCallback((el: HTMLCanvasElement | null) => {
    if (!el || !sticker) return
    const ctx = el.getContext('2d')
    ctx?.clearRect(0, 0, el.width, el.height)
    ctx?.drawImage(sticker.canvas, 0, 0)
  }, [sticker])

  // 直接预览画布，反光层异步生成小图蒙版，不在键入名称时同步编码 PNG。
  const [shine, setShine] = useState('')
  useEffect(() => {
    if (!sticker) return
    let disposed = false
    let url = ''
    setShine('')
    const mask = document.createElement('canvas')
    mask.width = 128
    mask.height = Math.min(512, Math.max(1, Math.round(128 * sticker.canvas.height / sticker.canvas.width)))
    mask.getContext('2d')?.drawImage(sticker.canvas, 0, 0, mask.width, mask.height)
    mask.toBlob((blob) => {
      if (blob && !disposed) {
        url = URL.createObjectURL(blob)
        setShine(url)
      }
    })
    return () => {
      disposed = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [sticker])

  /** 纠正识别结果：评语没被手动改过的话，跟着重写一句 */
  const choose = (next: Thing | null, isMemory = false) => {
    recogSeq.current++
    setConfirmed(!!next)
    setThing(next)
    setFromMemory(isMemory)
    setNaming(false)
    if (!touched) setComment(generateComment(buildCommentCtx(next)))
  }

  const handleMaskApply = async (editedMask: Float32Array, updatedBlobs?: CandidateBlob[]) => {
    const w = work.current
    if (!w) {
      setEditingMask(false)
      return
    }
    // MaskEditor 已在工作分辨率实时完成局部精修与所见即所得确认，提交时关闭全局 snapEdges 避免覆盖手动修补
    const revision = ++recogSeq.current
    const nextRes = await rebuildCutoutFromMaskAsync(
      w.photo,
      editedMask,
      w.res.maskW,
      w.res.maskH,
      updatedBlobs ?? w.res.blobs,
      false,
    ).catch(() => null)
    if (!aliveRef.current || revision !== recogSeq.current) return
    if (!nextRes) {
      setEditingMask(false)
      setNote('修边失败，已保留之前的贴纸')
      return
    }
    w.res = nextRes
    if (nextRes.ok) {
      if (style === 'polaroid') setStyle('outline')
      setNote('')
    } else {
      setStyle('polaroid')
      setNote('当前没有保留前景区域，先切换成拍立得啦')
    }
    setVersion((v) => v + 1)
    setEditingMask(false)

    setEmbed(undefined)
    const seqId = ++recogSeq.current
    try {
      const found = await recognizeSubject(w.photo, nextRes, { library })
      if (!aliveRef.current || seqId !== recogSeq.current) return
      const nextVibe = found.vibe ?? null
      setEmbed(found.embed)
      setVibe(nextVibe)
      setCandidates(found.candidates)
      if (!touched && !confirmed && !custom.trim()) {
        setThing(found.thing)
        setFromMemory(Boolean(found.fromMemory && found.thing))
        setComment(generateComment(buildCommentCtx(found.thing, nextVibe)))
      }
    } catch (e) {
      console.warn('[re-recognize]', e)
    }
  }

  const handleBoxRecut = async (currentMask: Float32Array, roiBox: MaskBox): Promise<Float32Array> => {
    const w = work.current
    if (!w) return currentMask
    return runBoxRecut(w.photo, currentMask, w.res.maskW, w.res.maskH, roiBox)
  }

  const switchPersona = (nextPersona: CommentPersona) => {
    recogSeq.current++
    setPersona(nextPersona)
    setCommentPersona(nextPersona)
    setComment(rerollComment(comment, buildCommentCtx(thing, vibe, nextPersona)))
    setTouched(false)
    spin(diceRef.current)
    flash(commentRef.current)
  }

  const confirm = async () => {
    if (!sticker || sticker.key !== renderKey || busy) return
    setBusy(true)
    try {
      const blob = await stickerBlob(sticker.canvas)
      const finalThing =
        thing && thing.name.trim()
          ? thing.category === 'generic'
            ? inferThingFromCustomName(thing.name.trim(), library)
            : { ...thing, name: thing.name.trim() }
          : null
      await onDone({
        blob,
        w: sticker.canvas.width,
        h: sticker.canvas.height,
        style: work.current!.res.ok ? style : 'polaroid',
        thing: finalThing,
        comment: comment.trim(),
        embed,
        confirmed, candidates, handwritten: touched, vibe: vibe ?? undefined,
        mask: packMask(work.current!.res), shape: sampleStickerShape(sticker.canvas), mark: showPolaroidMark,
      })
    } catch (e) {
      setBusy(false)
      setNote(e instanceof Error ? e.message : '贴纸生成失败，请重试')
    }
  }

  return (
    <div className="capture">
      <header className="topbar">
        <button className="tb-btn" onClick={onCancel} disabled={busy}>
          取消
        </button>
        <div className="tb-title">{editingVersion ? '重新制作' : '修改贴纸'}</div>
        <span className="tb-btn ghost" />
      </header>

      {(!sticker || phase !== 'ready') && phase !== 'error' && (
        <div className="capture-loading">
          <div className={'scan ' + phase}>
            {photoUrl && <img src={photoUrl} alt="" draggable={false} onError={() => setPhotoUrl(null)} />}
            <i className="scan-line" />
            <ScanFrameSvg phase={phase} className="scan-ants" />
            <span className="scan-scissors">
              <b>
                <Icon name={phase === 'think' ? 'thought' : 'scissors'} size={28} />
              </b>
            </span>
          </div>
          <div className="loading-text" key={phase}>
            {PHASE_TEXT[phase] || '正在制作预览…'}
          </div>
          <div className="phase-steps" aria-hidden>
            {(['decode', 'cutout', 'think'] as Phase[]).map((p, i, all) => (
              <i key={p} className={p === phase ? 'on' : all.indexOf(phase) > i ? 'done' : ''} />
            ))}
          </div>

        </div>
      )}

      {phase === 'error' && (
        <div className="capture-loading">
          <div className="scissors">
            <Icon name="dizzy" size={52} />
          </div>
          <div className="loading-text">{error}</div>
          <button className="btn" onClick={onCancel}>
            返回
          </button>
        </div>
      )}

      {phase === 'ready' && sticker && (
        <>
          <div className="capture-body">
            <div className="capture-preview" ref={previewRef}>
              {/* 宽度用容器查询单位按贴纸比例算出来，这样反光层能和贴纸严丝合缝；不支持的浏览器退回样式表里的写法 */}
              <div
                className={'preview-wrap ' + style}
                key={style}
                style={{
                  aspectRatio: `${sticker.canvas.width} / ${sticker.canvas.height}`,
                  width: `min(78cqw, calc(84cqh * ${(sticker.canvas.width / sticker.canvas.height).toFixed(4)}))`,
                }}
              >
                <canvas className="preview-sticker" aria-label="贴纸预览"
                  width={sticker.canvas.width} height={sticker.canvas.height}
                  ref={drawPreview} />
                {shine && <i className="holo" style={{ maskImage: 'url(' + shine + ')', WebkitMaskImage: 'url(' + shine + ')' }} />}
              </div>
              <Sparkles key={version} x="50%" y="50%" size={1.3} delay={220} />
              <button
                type="button"
                className={'preview-edit-btn' + (work.current!.res.ok ? '' : ' rescue')}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setEditingMask(true)}
              >
                <Icon name="scissors" size={15} />
                {work.current!.res.ok ? '修补边缘' : '手动抠图'}
              </button>
            </div>
            {note && <div className="capture-note">{note}</div>}

            {work.current!.res.ok && (
              <div className="seg capture-style-seg" role="tablist" aria-label="贴纸样式">
                {STYLES.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    role="tab"
                    aria-selected={style === s.key}
                    className={style === s.key ? 'on' : ''}
                    onClick={() => setStyle(s.key)}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            )}

            {isPolaroidView && (
              <div className="capture-polaroid-bar">
                <button
                  type="button"
                  role="switch"
                  aria-checked={showPolaroidMark}
                  className={'capture-mark-pill' + (showPolaroidMark ? ' on' : '')}
                  onClick={() => setShowPolaroidMark((v) => !v)}
                >
                  <i className="capture-mark-dot" aria-hidden="true" />
                  <span>显示日期印记</span>
                  {showPolaroidMark && <em className="capture-mark-val">{polaroidDateText}</em>}
                </button>
              </div>
            )}

            <div className="section-title">
              <span className="sec-title-left">
                {confirmed ? '你确认的名字' : '选择或填写名字'}
                {fromMemory && thing && <em className="mem-badge">记得你的「{thing.name}」</em>}
              </span>
            </div>
            <div className="guess-chips">
              {candidates.filter((c) => !custom || c.name !== custom).map((c) => (
                <button
                  key={c.category + ':' + c.name}
                  className={!naming && !custom && thing?.category === c.category && thing?.name === c.name ? 'on' : ''}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setCustom('')
                    choose(c, Boolean(c.traits?.fromMemory))
                  }}
                >
                  <ThingIcon thing={c} size={16} /> {c.name}
                </button>
              ))}
              {naming ? (
                <input
                  autoFocus
                  className="chip-input"
                  placeholder="自己写，比如 生椰拿铁"
                  maxLength={12}
                  value={custom}
                  onChange={(e) => {
                    const v = e.target.value
                    recogSeq.current++
                    setConfirmed(!!v.trim())
                    setCustom(v)
                    const trimmed = v.trim()
                    setFromMemory(false)
                    setThing(trimmed ? inferThingFromCustomName(trimmed, library) : null)
                  }}
                  onBlur={(e) => {
                    const trimmed = e.currentTarget.value.trim()
                    if (trimmed) {
                      setCustom(trimmed)
                      choose(inferThingFromCustomName(trimmed, library), false)
                    } else {
                      setCustom('')
                      choose(null, false)
                    }
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              ) : custom ? (
                <>
                  <button className="on" onClick={() => setNaming(true)}>
                    <Icon name="edit" size={14} /> {custom}
                  </button>
                  {candidates.length === 0 && (
                    <button
                      onClick={() => {
                        setCustom('')
                        choose(null, false)
                      }}
                    >
                      不写名字
                    </button>
                  )}
                </>
              ) : (
                <button onClick={() => setNaming(true)}>
                  <Icon name="edit" size={14} /> 自己写
                </button>
              )}
              {candidates.length > 0 && (
                <button
                  className={!thing && !naming ? 'on' : ''}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setCustom('')
                    choose(null, false)
                  }}
                >
                  都不是
                </button>
              )}
            </div>
            {!candidates.length && !thing && !naming && <div className="hint">这次没认出来，可以自己写一个名字</div>}

            <div className="section-title capture-comment-head">
              <span className="capture-comment-left">
                <span>评语</span>
                <span className="capture-persona-bar" role="radiogroup" aria-label="评语风格">
                  {PERSONA_PILLS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      role="radio"
                      aria-checked={persona === p.key}
                      title={p.title}
                      className={'capture-persona-pill' + (persona === p.key ? ' on' : '')}
                      onClick={() => switchPersona(p.key)}
                    >
                      {p.short}
                    </button>
                  ))}
                </span>
              </span>
              <button
                type="button"
                className="link"
                onClick={() => {
                  recogSeq.current++
                  setComment(rerollComment(comment, buildCommentCtx(thing)))
                  setTouched(false)
                  spin(diceRef.current)
                  flash(commentRef.current)
                }}
              >
                <span className="dice" ref={diceRef}>
                  <Icon name="dice" size={16} />
                </span>{' '}
                换一句
              </button>
            </div>
            <textarea
              ref={commentRef}
              className="comment-input"
              rows={3}
              maxLength={80}
              placeholder="写一句评语…"
              value={comment}
              onChange={(e) => {
                recogSeq.current++
                setComment(e.target.value)
                setTouched(true)
              }}
            />
            <div className="hint">贴上去之后，点一下贴纸就能看大图和这句评语</div>
          </div>
          <div className="capture-foot">
            <button className="btn primary big" disabled={busy || sticker.key !== renderKey} onClick={confirm}>
              {busy ? '正在保存…' : editingVersion ? '另存新版并替换本张' : '完成修改'}
            </button>
          </div>
        </>
      )}

      {editingMask && work.current && (
        <MaskEditor
          photo={work.current.photo}
          initialMask={work.current.res.rawMask}
          maskW={work.current.res.maskW}
          maskH={work.current.res.maskH}
          blobs={work.current.res.blobs}
          onBoxRecut={handleBoxRecut}
          onCancel={() => { recogSeq.current++; setEditingMask(false) }}
          onApply={handleMaskApply}
        />
      )}
    </div>
  )
}
