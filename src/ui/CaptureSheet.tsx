// 拍照之后的流程：抠出主体（支持手动修边/抠图）→ 做成贴纸 → 认出是什么、结合语境写评语 → 确认贴到手账
import { useEffect, useMemo, useRef, useState } from 'react'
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
  cutout,
  decodePhoto,
  makeSticker,
  rebuildCutoutFromMask,
  runBoxRecut,
  stickerBlob,
} from '../ai/cutout'
import type { CandidateBlob, DetailedCutoutResult, StickerStyle } from '../ai/cutout'
import { recognizeSubject } from '../ai/recognize'
import type { RecognizeSubjectResult } from '../ai/recognize'
import type { Thing } from '../ai/taxonomy'
import { useBack } from '../lib/backstack'
import { cnDate, dateKey } from '../lib/dates'
import { resolvePhotoTime } from '../lib/exif'
import type { StickerMeta } from '../lib/types'
import { MaskEditor } from './MaskEditor'
import type { MaskBox } from './MaskEditor'
import './capture-extra.css'
import { Sparkles, flash, spin, useTilt } from './fx'
import { Icon, ScanFrameSvg, ThingIcon } from './icons'

export interface CaptureResult {
  blob: Blob
  /** 旧版原图字段（保留兼容，现直接展示所选样式的贴纸大图） */
  photo?: Blob | null
  w: number
  h: number
  style: StickerStyle
  thing: Thing | null
  comment: string
  /** 主体视觉特征紧凑向量（Int8 Base64），用于个人贴纸记忆 k-NN 检索 */
  embed?: string
  /** 目标手账页日期（YYYY-MM-DD）；若用户切换为照片 EXIF 拍摄日，则与当前编辑页不同 */
  targetDate?: string
}

interface Props {
  photo: Blob
  library: StickerMeta[]
  pageDate?: string
  weather?: string
  mood?: string
  recentComments?: string[]
  /** 批量队列中的当前序号（从 0 开始） */
  queueIndex?: number
  /** 批量队列总张数 */
  queueTotal?: number
  onCancel: () => void
  onDone: (r: CaptureResult) => void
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
  queueIndex,
  queueTotal,
  onCancel,
  onDone,
}: Props) {
  useBack(onCancel)
  const [phase, setPhase] = useState<Phase>('decode')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [slow, setSlow] = useState(false)
  const [style, setStyle] = useState<StickerStyle>('outline')
  const [thing, setThing] = useState<Thing | null>(null)
  const [candidates, setCandidates] = useState<Thing[]>([])
  const [vibe, setVibe] = useState<VibeKey | null>(null)
  const [embed, setEmbed] = useState<string | undefined>(undefined)
  const [fromMemory, setFromMemory] = useState(false)
  const [comment, setComment] = useState('')
  const [persona, setPersona] = useState<CommentPersona>(() => getCommentPersona())
  const [showPolaroidMark, setShowPolaroidMark] = useState(true)
  /** 评语被手动改过之后，换识别结果或切换目标日期时就不再自动覆盖 */
  const [touched, setTouched] = useState(false)
  const [naming, setNaming] = useState(false)
  const [custom, setCustom] = useState('')
  const [editingMask, setEditingMask] = useState(false)
  const [busy, setBusy] = useState(false)
  /** 照片 EXIF 拍摄日期（YYYY-MM-DD）；仅当与当前页不同且不在未来时提供切换 */
  const [exifDateKey, setExifDateKey] = useState<string | null>(null)
  /** 用户当前选择的目标手账页日期 */
  const [targetDate, setTargetDate] = useState<string | undefined>(pageDate)

  const work = useRef<{ photo: HTMLCanvasElement; res: DetailedCutoutResult } | null>(null)
  const timeRef = useRef<{ date: Date; hasExactHour: boolean; exifDate: Date | null }>({
    date: new Date(),
    hasExactHour: true,
    exifDate: null,
  })
  const aliveRef = useRef(true)
  const recogSeq = useRef(0)
  const [version, setVersion] = useState(0)

  const todayKey = dateKey()
  const basePageDate = pageDate ?? todayKey
  const activeTargetDate = targetDate ?? basePageDate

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
    nextTargetDate: string | undefined = targetDate,
    nextPersona: CommentPersona = persona,
  ): CommentContext => {
    const effectiveDate = nextTargetDate ?? pageDate
    const useExifTarget = Boolean(exifDateKey && effectiveDate === exifDateKey && timeRef.current.exifDate)
    return {
      thing: nextThing,
      now: useExifTarget ? timeRef.current.exifDate! : timeRef.current.date,
      pageDate: effectiveDate,
      hasExactHour: useExifTarget ? true : timeRef.current.hasExactHour,
      weather: useExifTarget ? undefined : weather,
      mood: useExifTarget ? undefined : mood,
      vibe: nextVibe,
      library,
      recentComments,
      persona: nextPersona,
    }
  }

  useEffect(() => {
    let alive = true
    recogSeq.current++
    setPhase('decode')
    setError('')
    setNote('')
    setSlow(false)
    setStyle('outline')
    setThing(null)
    setCandidates([])
    setVibe(null)
    setEmbed(undefined)
    setFromMemory(false)
    setTouched(false)
    setNaming(false)
    setCustom('')
    setEditingMask(false)
    setBusy(false)
    setExifDateKey(null)
    setTargetDate(pageDate)
    const slowTimer = setTimeout(() => alive && setSlow(true), 3500)
    ;(async () => {
      try {
        const [canvas, timeInfo] = await Promise.all([
          decodePhoto(photo),
          resolvePhotoTime(photo, pageDate),
        ])
        if (!alive) return
        timeRef.current = {
          date: timeInfo.date,
          hasExactHour: timeInfo.hasExactHour,
          exifDate: timeInfo.exifDate,
        }
        const nowTodayKey = dateKey()
        const currentPageKey = pageDate ?? nowTodayKey
        const parsedExifKey = timeInfo.exifDate ? dateKey(timeInfo.exifDate) : null
        if (parsedExifKey && parsedExifKey !== currentPageKey && parsedExifKey <= nowTodayKey) {
          setExifDateKey(parsedExifKey)
        }
        setPhase('cutout')
        let res: DetailedCutoutResult
        try {
          res = await cutout(canvas)
          if (!res.ok) setNote('没找到明显的主体，先做成拍立得啦，也可以点右下角手动抠出来')
        } catch (e) {
          console.warn('[cutout]', e)
          res = createFallbackCutoutResult(canvas)
          setNote('抠图模块没加载成功，先做成拍立得啦，也可以点右下角手动抠出来')
        }
        if (!alive) return
        if (!res.ok) setStyle('polaroid')
        setPhase('think')
        let found: RecognizeSubjectResult = { thing: null, candidates: [] }
        try {
          found = await recognizeSubject(canvas, res, { library })
        } catch (e) {
          console.warn('[recognize]', e)
        }
        if (!alive) return
        const resolvedVibe = found.vibe ?? null
        work.current = { photo: canvas, res }
        setThing(found.thing)
        setCandidates(found.candidates)
        setVibe(resolvedVibe)
        setEmbed(found.embed)
        setFromMemory(Boolean(found.fromMemory && found.thing))
        setComment(
          generateComment({
            thing: found.thing,
            now: timeInfo.date,
            pageDate,
            hasExactHour: timeInfo.hasExactHour,
            weather,
            mood,
            vibe: resolvedVibe,
            library,
            recentComments,
            persona: getCommentPersona(),
          }),
        )
        setVersion((v) => v + 1)
        setPhase('ready')
      } catch (e) {
        if (!alive) return
        setError(e instanceof Error ? e.message : '处理失败了')
        setPhase('error')
      } finally {
        clearTimeout(slowTimer)
      }
    })()
    return () => {
      alive = false
      clearTimeout(slowTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo])

  const polaroidCaption = useMemo(() => {
    const typed = custom.trim()
    if (typed) return typed
    const name = thing?.name.trim() ?? ''
    if (!name || VAGUE_NAMES.has(name)) return undefined
    return name
  }, [custom, thing])

  const isPolaroidView = style === 'polaroid' || Boolean(work.current && !work.current.res.ok)
  const polaroidDateText = formatPolaroidDate(activeTargetDate)

  // 当前样式的贴纸预览
  const sticker = useMemo(() => {
    const w = work.current
    if (!w) return null
    const usePolaroidOpts = style === 'polaroid' || !w.res.ok
    const canvas = makeSticker(
      w.photo,
      w.res,
      style,
      usePolaroidOpts && showPolaroidMark
        ? { polaroidDate: polaroidDateText, polaroidCaption }
        : undefined,
    )
    return { canvas, url: canvas.toDataURL('image/png') }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, version, showPolaroidMark, polaroidDateText, polaroidCaption])

  /** 纠正识别结果：评语没被手动改过的话，跟着重写一句 */
  const choose = (next: Thing | null, isMemory = false) => {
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
    const nextRes = rebuildCutoutFromMask(
      w.photo,
      editedMask,
      w.res.maskW,
      w.res.maskH,
      updatedBlobs ?? w.res.blobs,
      false,
    )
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

    const seqId = ++recogSeq.current
    try {
      const found = await recognizeSubject(w.photo, nextRes, { library })
      if (!aliveRef.current || seqId !== recogSeq.current) return
      const nextVibe = found.vibe ?? null
      setEmbed(found.embed)
      setVibe(nextVibe)
      setCandidates(found.candidates)
      if (!touched && !custom.trim()) {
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
    setPersona(nextPersona)
    setCommentPersona(nextPersona)
    setComment(rerollComment(comment, buildCommentCtx(thing, vibe, targetDate, nextPersona)))
    setTouched(false)
    spin(diceRef.current)
    flash(commentRef.current)
  }

  const switchTargetDate = (nextDate: string) => {
    if (nextDate === activeTargetDate) return
    setTargetDate(nextDate)
    if (!touched) {
      setComment(generateComment(buildCommentCtx(thing, vibe, nextDate)))
      flash(commentRef.current)
    }
  }

  const confirm = async () => {
    if (!sticker || busy) return
    setBusy(true)
    try {
      const blob = await stickerBlob(sticker.canvas)
      const finalThing =
        thing && thing.name.trim()
          ? thing.category === 'generic'
            ? inferThingFromCustomName(thing.name.trim(), library)
            : { ...thing, name: thing.name.trim() }
          : null
      onDone({
        blob,
        photo: null,
        w: sticker.canvas.width,
        h: sticker.canvas.height,
        style: work.current!.res.ok ? style : 'polaroid',
        thing: finalThing,
        comment: comment.trim(),
        embed,
        targetDate: targetDate ?? pageDate,
      })
    } catch (e) {
      setBusy(false)
      setError(e instanceof Error ? e.message : '贴纸生成失败')
      setPhase('error')
    }
  }

  return (
    <div className="capture">
      <header className="topbar">
        <button className="tb-btn" onClick={onCancel}>
          取消
        </button>
        <div className="tb-title">做贴纸</div>
        {queueTotal && queueTotal > 1 ? (
          <span className="capture-queue-pill" aria-live="polite">
            第 {(queueIndex ?? 0) + 1} / {queueTotal} 张
          </span>
        ) : (
          <span className="tb-btn ghost" />
        )}
      </header>

      {phase !== 'ready' && phase !== 'error' && (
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
            {PHASE_TEXT[phase]}
          </div>
          <div className="phase-steps" aria-hidden>
            {(['decode', 'cutout', 'think'] as Phase[]).map((p, i, all) => (
              <i key={p} className={p === phase ? 'on' : all.indexOf(phase) > i ? 'done' : ''} />
            ))}
          </div>
          {slow && <div className="loading-sub">第一次用要加载端侧抠图与识别模型（约 40MB），之后就快了</div>}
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
                <img className="preview-sticker" src={sticker.url} alt="贴纸预览" draggable={false} />
                <i
                  className="holo"
                  style={{ maskImage: `url("${sticker.url}")`, WebkitMaskImage: `url("${sticker.url}")` }}
                />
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
                这是
                {fromMemory && thing && <em className="mem-badge">记得你的「{thing.name}」</em>}
              </span>
            </div>
            <div className="guess-chips">
              {candidates.map((c) => (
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
                setComment(e.target.value)
                setTouched(true)
              }}
            />
            <div className="hint">贴上去之后，点一下贴纸就能看大图和这句评语</div>
          </div>
          <div className="capture-foot">
            {exifDateKey && (
              <div className="capture-date-bar" role="radiogroup" aria-label="选择贴入日期">
                <button
                  type="button"
                  role="radio"
                  aria-checked={activeTargetDate !== exifDateKey}
                  className={'capture-date-opt' + (activeTargetDate !== exifDateKey ? ' on' : '')}
                  onClick={() => switchTargetDate(basePageDate)}
                >
                  {basePageDate === todayKey ? '贴到今天' : `贴到当前页 (${cnDate(basePageDate)})`}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={activeTargetDate === exifDateKey}
                  className={'capture-date-opt exif' + (activeTargetDate === exifDateKey ? ' on' : '')}
                  onClick={() => switchTargetDate(exifDateKey)}
                >
                  贴到拍摄日 ({cnDate(exifDateKey)})
                </button>
              </div>
            )}
            <button className="btn primary big" disabled={busy} onClick={confirm}>
              贴到手账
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
          onCancel={() => setEditingMask(false)}
          onApply={handleMaskApply}
        />
      )}
    </div>
  )
}
