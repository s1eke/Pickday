// 拍照之后的流程：抠出主体 → 做成贴纸 → 认出是什么、写一句评语 → 确认贴到手账
import { useEffect, useMemo, useRef, useState } from 'react'
import { emojiOf, generateComment, rerollComment, resolveThing } from '../ai/comment'
import { cutout, decodePhoto, makeSticker, photoBlob, recognize, stickerBlob } from '../ai/cutout'
import type { CutoutResult, StickerStyle } from '../ai/cutout'
import type { Thing } from '../ai/taxonomy'
import { useBack } from '../lib/backstack'
import type { StickerMeta } from '../lib/types'
import { Sparkles, flash, spin, useTilt } from './fx'

export interface CaptureResult {
  blob: Blob
  /** 原图（缩小过），点开贴纸时看的是它 */
  photo: Blob | null
  w: number
  h: number
  style: StickerStyle
  thing: Thing | null
  comment: string
}

interface Props {
  photo: Blob
  library: StickerMeta[]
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
  { key: 'outline', name: '白边贴纸' },
  { key: 'clean', name: '无边抠图' },
  { key: 'polaroid', name: '拍立得' },
]

export function CaptureSheet({ photo, library, onCancel, onDone }: Props) {
  useBack(onCancel)
  const [phase, setPhase] = useState<Phase>('decode')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [slow, setSlow] = useState(false)
  const [style, setStyle] = useState<StickerStyle>('outline')
  const [thing, setThing] = useState<Thing | null>(null)
  const [candidates, setCandidates] = useState<Thing[]>([])
  const [comment, setComment] = useState('')
  /** 评语被手动改过之后，换识别结果时就不再自动覆盖 */
  const [touched, setTouched] = useState(false)
  const [naming, setNaming] = useState(false)
  const [busy, setBusy] = useState(false)
  const work = useRef<{ photo: HTMLCanvasElement; res: CutoutResult } | null>(null)
  const [version, setVersion] = useState(0)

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
  useTilt(previewRef, phase === 'ready')

  useEffect(() => {
    let alive = true
    const slowTimer = setTimeout(() => alive && setSlow(true), 3500)
    ;(async () => {
      try {
        const canvas = await decodePhoto(photo)
        if (!alive) return
        setPhase('cutout')
        let res: CutoutResult
        try {
          res = await cutout(canvas)
          if (!res.ok) setNote('没找到明显的主体，先做成拍立得啦')
        } catch (e) {
          console.warn('[cutout]', e)
          res = { cut: canvas, box: { x: 0, y: 0, w: canvas.width, h: canvas.height }, coverage: 1, ok: false }
          setNote('抠图模块没加载成功，先做成拍立得啦')
        }
        if (!alive) return
        if (!res.ok) setStyle('polaroid')
        setPhase('think')
        let found = resolveThing(null)
        try {
          found = resolveThing(await recognize(canvas, res.box))
        } catch (e) {
          console.warn('[recognize]', e)
        }
        if (!alive) return
        work.current = { photo: canvas, res }
        setThing(found.thing)
        setCandidates(found.candidates)
        setComment(generateComment({ thing: found.thing, library }))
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

  // 当前样式的贴纸预览
  const sticker = useMemo(() => {
    const w = work.current
    if (!w) return null
    const canvas = makeSticker(w.photo, w.res, style)
    return { canvas, url: canvas.toDataURL('image/png') }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, version])

  /** 纠正识别结果：评语没被手动改过的话，跟着重写一句 */
  const choose = (next: Thing | null) => {
    setThing(next)
    setNaming(false)
    if (!touched) setComment(generateComment({ thing: next, library }))
  }
  const isCustom = !!thing && !candidates.some((c) => c.name === thing.name)

  const confirm = async () => {
    if (!sticker || busy) return
    setBusy(true)
    try {
      const blob = await stickerBlob(sticker.canvas)
      const photo = await photoBlob(work.current!.photo).catch(() => null)
      onDone({
        blob,
        photo,
        w: sticker.canvas.width,
        h: sticker.canvas.height,
        style: work.current!.res.ok ? style : 'polaroid',
        thing: thing && thing.name.trim() ? { ...thing, name: thing.name.trim() } : null,
        comment: comment.trim(),
      })
    } catch (e) {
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
        <span className="tb-btn ghost" />
      </header>

      {phase !== 'ready' && phase !== 'error' && (
        <div className="capture-loading">
          <div className={'scan ' + phase}>
            {photoUrl && <img src={photoUrl} alt="" draggable={false} onError={() => setPhotoUrl(null)} />}
            <i className="scan-line" />
            <svg className="scan-ants" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              <rect x="14" y="14" width="72" height="72" rx="10" pathLength="100" />
            </svg>
            <span className="scan-scissors">
              <b>{phase === 'think' ? '💭' : '✂️'}</b>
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
          {slow && <div className="loading-sub">第一次用要加载识别模型（约 20MB），之后就快了</div>}
        </div>
      )}

      {phase === 'error' && (
        <div className="capture-loading">
          <div className="scissors">😵</div>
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
            </div>
            {note && <div className="capture-note">{note}</div>}

            {work.current!.res.ok && (
              <div className="seg">
                {STYLES.map((s) => (
                  <button key={s.key} className={style === s.key ? 'on' : ''} onClick={() => setStyle(s.key)}>
                    {s.name}
                  </button>
                ))}
              </div>
            )}

            <div className="section-title">这是</div>
            <div className="guess-chips">
              {candidates.map((c) => (
                <button key={c.category + c.name} className={thing?.name === c.name ? 'on' : ''} onClick={() => choose(c)}>
                  {emojiOf(c)} {c.name}
                </button>
              ))}
              {naming || isCustom ? (
                <input
                  autoFocus={naming}
                  className="chip-input"
                  placeholder="自己写，比如 奶茶"
                  maxLength={10}
                  value={isCustom ? thing!.name : ''}
                  onChange={(e) => setThing(e.target.value ? { name: e.target.value, category: 'generic' } : null)}
                  onBlur={(e) => choose(e.target.value.trim() ? { name: e.target.value.trim(), category: 'generic' } : null)}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              ) : (
                <button onClick={() => setNaming(true)}>✏️ 自己写</button>
              )}
              {thing && !naming && !isCustom && <button onClick={() => choose(null)}>都不是</button>}
            </div>
            {!candidates.length && !thing && !naming && <div className="hint">这次没认出来，可以自己写一个名字</div>}

            <div className="section-title">
              评语
              <button
                className="link"
                onClick={() => {
                  setComment(rerollComment(comment, { thing, library }))
                  setTouched(false)
                  spin(diceRef.current)
                  flash(commentRef.current)
                }}
              >
                <span className="dice" ref={diceRef}>
                  🎲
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
            <div className="hint">贴上去之后，点一下贴纸就能看原图和这句评语</div>
          </div>
          <div className="capture-foot">
            <button className="btn primary big" disabled={busy} onClick={confirm}>
              贴到手账
            </button>
          </div>
        </>
      )}
    </div>
  )
}
