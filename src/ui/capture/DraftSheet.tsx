import { useEffect, useMemo, useRef, useState } from 'react'
import { useBack } from '../../lib/backstack'
import { cnDate, dateKey } from '../../lib/dates'
import { DraftConflictError, saveDraft } from '../../lib/store'
import type { Page, StickerMeta } from '../../lib/types'
import { CaptureSheet } from '../CaptureSheet'
import { Sheet, toast } from '../common'
import { Icon } from '../icons'
import { LAYOUT_PRESETS, type LayoutPreset } from '../editor/auto-layout'
import { useStickerShapes } from '../editor/useStickerShapes'
import { commitDraft } from './commit'
import { copyDraft, groupPhotos, updatePhoto, type DraftPhoto, type PhotoDraft } from './draft'
import { SheetPreview } from './SheetPreview'
import { usePhotoDraft } from './usePhotoDraft'
import './draft.css'

interface Props {
  initial: PhotoDraft
  creation?: Promise<number>
  page: Page
  library: StickerMeta[]
  recent: string[]
  beforeSave: () => Promise<void>
  onCommitted: (result: Awaited<ReturnType<typeof commitDraft>>) => void
  onClose: (later: boolean) => void
}

const layouts: LayoutPreset[] = ['scatter', 'magazine', 'grid', 'timeline']

export function DraftSheet({ initial, creation, page, library, recent, beforeSave, onCommitted, onClose }: Props) {
  const session = usePhotoDraft(initial, page, library, recent, creation)
  const { draft, pages, active, datesKnown, change, restart, syncError, pageError } = session
  const [chosen, setChosen] = useState('')
  const [panel, setPanel] = useState<'options' | 'note' | 'discard' | 'conflict' | null>(null)
  const [selected, setSelected] = useState('')
  const [editing, setEditing] = useState<DraftPhoto | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [warning, setWarning] = useState('')
  const submitting = useRef(false)
  const groups = useMemo(() => groupPhotos(draft), [draft])
  const dates = [...groups.keys()]
  const date = groups.has(chosen) ? chosen : dates[0]
  const photos = groups.get(date)!
  const target = pages.get(date)
  const photo = photos.find((p) => p.id === selected)
  const shapes = useStickerShapes([...pages.values()])
  const split = draft.photos.some((p) => {
    const d = p.capturedAt && dateKey(new Date(p.capturedAt))
    return d && d !== draft.date && d <= dateKey()
  })
  const loaded = datesKnown && dates.every((d) => pages.has(d))
  const failed = draft.photos.find((p) => p.error)
  const left = draft.photos.filter((p) => !p.finished && !p.error).length
  const preset = draft.layouts[date] ?? 'scatter'
  const layoutName = LAYOUT_PRESETS.find((p) => p.key === preset)?.name
  const progress = draft.photos.length - left
  const hasNote = Object.values(draft.notes).some((n) => n.trim())

  const finish = async (action: 'later' | 'discard' | 'save') => {
    if (submitting.current) return
    submitting.current = true
    setSaving(true)
    setWaiting(false)
    setWarning('')
    setPanel(null)
    try {
      if (action === 'save') {
        const latest = await session.stop()
        await beforeSave()
        onCommitted(await commitDraft(latest, page, pages, shapes))
      } else {
        await session.close(action === 'discard')
        if (action === 'later') toast('草稿已留在首页')
        onClose(action === 'later')
      }
    } catch (error) {
      setWarning(error instanceof Error && error.name !== 'QuotaExceededError'
        ? error.message : '保存失败，请检查本机空间后重试')
      submitting.current = false
      setSaving(false)
      if (error instanceof DraftConflictError) setPanel('conflict')
      else session.resume()
    }
  }
  useBack(() => waiting ? setWaiting(false) : void finish('later'))

  // 可以在抠图期间点一次收好，完成后自动提交。出错时退回可操作状态。
  useEffect(() => {
    if (!waiting) return
    if (pageError || failed) setWaiting(false)
    else if (loaded && !left) void finish('save')
  })

  const changeLayout = (key: LayoutPreset, hero?: DraftPhoto) => {
    change((d) => ({
      ...d, layouts: { ...d.layouts, [date]: key },
      photos: hero ? [hero, ...d.photos.filter((p) => p.id !== hero.id)] : d.photos,
    }))
    setSelected('')
  }
  const retry = (p: DraftPhoto, whole: boolean) => {
    change((d) => updatePhoto(d, p, { revision: p.revision + 1, whole, previous: p.result ?? p.previous, result: undefined, finished: false, error: undefined }))
    restart()
    setSelected('')
  }
  const saveText = (value: string) => change((d) => ({ ...d, notes: { ...d.notes, [date]: value } }), true)
  const skipRemaining = () => {
    change((d) => ({ ...d, photos: d.photos.map((p) => p.finished ? p : {
      ...p, revision: p.revision + 1, whole: !p.result, finished: !!p.result, previous: p.result ? undefined : p.previous,
    }) }))
    restart()
  }
  const canRemove = draft.photos.length > 1 && (photos.length > 1 || !draft.notes[date]?.trim())

  return (
    <div className="draft-shell" role="dialog" aria-label="手账草稿" aria-modal="true">
      <div className="draft-body" inert={saving || !!panel || !!photo || !!editing}>
        <header className="draft-head">
          <button onClick={() => void finish('later')}><Icon name="chevron-left" size={16} />稍后</button>
          <strong>手账草稿 <small>· {draft.photos.length} 张</small></strong>
          <button disabled={waiting} onClick={() => setPanel('options')}>选项</button>
        </header>
        {split && datesKnown && (
          <div className="draft-dates">
            <button className="draft-group" disabled={waiting} onClick={() => {
              if (hasNote) return toast('先清空题记，再合并或拆分日期')
              if (draft.photos.some((p) => p.result?.style === 'polaroid' && p.result.mark)) {
                return toast('先关闭照片上的日期印记，再切换日期')
              }
              change((d) => ({ ...d, byDate: !d.byDate }))
            }}>{draft.byDate ? '合到 ' + cnDate(draft.date) : '按拍摄日分开'}</button>
            {dates.map((d) => <button key={d} aria-pressed={d === date} onClick={() => setChosen(d)}>{cnDate(d)}</button>)}
          </div>
        )}
        {target
          ? <SheetPreview page={target} draft={draft} photos={photos} shapes={shapes} active={active}
              onPhoto={(id) => { if (!waiting && loaded) setSelected(id) }}
              onNote={() => { if (!waiting && loaded) setPanel('note') }} />
          : <div className="stage-wrap">{pageError ? '这一天的手账没能打开' : '正在翻页…'}</div>}
        <footer className="draft-foot">
          <div className="draft-feedback" role="status" aria-live="polite">
            {warning || (pageError ? <button onClick={restart}>读取手账失败，点此重试</button>
              : failed ? <button onClick={() => {
                setChosen(dates.find((d) => groups.get(d)?.includes(failed))!)
                setSelected(failed.id)
              }}>有照片未能处理，点此查看</button>
              : syncError ? '无法暂存草稿，请先收好手账'
              : saving ? '正在收好这段时光…'
              : !loaded ? '正在核对拍摄日期…'
              : left ? <><span className="draft-dot" />正在整理 {progress + 1} / {draft.photos.length}
                {waiting && <button onClick={skipRemaining}>剩余用整张照片</button>}</>
              : photos.some((p) => p.result?.fallback) ? '部分照片保留了完整画面，点照片可以修边'
              : <>{layoutName}<span>·</span>点照片可修边、改评语</>)}
          </div>
          <div className="draft-buttons">
            <button className="draft-shuffle" disabled={!loaded || waiting} onClick={() =>
              changeLayout(layouts[(layouts.indexOf(preset) + 1) % layouts.length])}>
              <Icon name="dice" size={19} />换个排法
            </button>
            <button className="draft-save" disabled={!loaded || !!failed || pageError} onClick={() =>
              waiting ? setWaiting(false) : left ? setWaiting(true) : void finish('save')}>
              {!waiting && <Icon name="check" size={19} />}
              {waiting ? '取消自动收好' : dates.length > 1 ? '收好这 ' + dates.length + ' 页' : '收好这一页'}
            </button>
          </div>
        </footer>
      </div>
      {panel === 'conflict' && (
        <Sheet title="草稿在其他窗口有变化" onClose={() => { setPanel(null); session.resume() }}>
          <p className="draft-copy">其他窗口可能已修改、收好或舍弃这份草稿。可以把这里的修改另存为一份新草稿。</p>
          <div className="sheet-actions">
            <button className="btn" disabled={saving} onClick={() => onClose(false)}>放弃本窗口修改</button>
            <button className="btn primary" disabled={saving} onClick={async () => {
              const copy = copyDraft(draft)
              setSaving(true)
              try {
                await saveDraft(copy.id, copy)
                toast('新草稿已留在首页')
                onClose(true)
              } catch {
                setSaving(false)
                toast('暂存失败，请检查本机空间')
              }
            }}>另存为新草稿</button>
          </div>
        </Sheet>
      )}
      {panel === 'options' && (
        <Sheet title="草稿选项" onClose={() => setPanel(null)}>
          <label className="draft-check">
            <input type="checkbox" checked={draft.keepSource} onChange={() => change((d) => ({ ...d, keepSource: !d.keepSource }))} />
            在本机保留编辑素材
          </label>
          <p className="draft-copy">开启后可以重新修边，另存为新版本。备份也会包含压缩后的照片背景与蒙版。</p>
          <p className="draft-copy">草稿暂存原照片。收好或舍弃后会移除草稿，包括其中的原照片。</p>
          <div className="sheet-actions">
            <button className="btn danger" onClick={() => setPanel('discard')}>舍弃草稿</button>
            <button className="btn primary" onClick={() => setPanel(null)}>完成</button>
          </div>
        </Sheet>
      )}
      {panel === 'discard' && (
        <Sheet title="舍弃这份草稿？" onClose={() => setPanel(null)}>
          <p className="draft-copy">将移除草稿中的 {draft.photos.length} 张照片和题记，已有手账保持原样。</p>
          <div className="sheet-actions">
            <button className="btn" onClick={() => setPanel(null)}>取消</button>
            <button className="btn danger" onClick={() => void finish('discard')}>确认舍弃</button>
          </div>
        </Sheet>
      )}
      {panel === 'note' && (
        <Sheet title="给这一天写一句题记" onClose={() => setPanel(null)}>
          <input className="draft-input" autoFocus maxLength={16} placeholder="想记住的一个瞬间" aria-label="题记"
            value={draft.notes[date] ?? ''} onChange={(e) => saveText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) setPanel(null) }} />
          <div className="sheet-actions">
            <button className="btn" onClick={() => saveText('')}>清空</button>
            <button className="btn primary" onClick={() => setPanel(null)}>写好了</button>
          </div>
        </Sheet>
      )}
      {photo && (
        <Sheet title={photo.result?.thing?.name || '调整这张照片'} onClose={() => setSelected('')}>
          {photo.error && <p className="draft-copy">{photo.error}</p>}
          {!photo.result && !photo.error && <p className="draft-copy">正在准备贴纸，也可以直接保留整张照片。</p>}
          {photo.result?.comment && <p className="draft-copy">{photo.result.comment}</p>}
          <div className="draft-tools">
            {photo.result && <button onClick={() => { setEditing(photo); setSelected('') }}><Icon name="scissors" />修边与评语</button>}
            {photos.length > 1 && <button onClick={() => changeLayout('magazine', photo)}><Icon name="sparkles" />设为主角</button>}
            {(!photo.whole && photo.result?.style !== 'polaroid') &&
              <button onClick={() => retry(photo, true)}><Icon name="album" />用整张照片</button>}
            {(photo.error || (photo.whole && !photo.result?.mask.ok) || photo.result?.fallback) &&
              <button onClick={() => retry(photo, false)}><Icon name="redo" />重新处理</button>}
            {canRemove && <button onClick={() => {
              change((d) => ({ ...d, photos: d.photos.filter((p) => p.id !== photo.id) }))
              setSelected('')
              if (active === photo.id) restart()
            }}><Icon name="trash" />移除照片</button>}
            {draft.photos.length === 1 && photo.error && <button onClick={() => { setSelected(''); setPanel('discard') }}>舍弃草稿</button>}
          </div>
        </Sheet>
      )}
      {editing?.result && target && (
        <CaptureSheet initial={editing.result} photo={editing.file} pageDate={date} library={library}
          recentComments={recent} weather={target.weather} mood={target.mood} onCancel={() => setEditing(null)}
          onDone={(result) => {
            change((d) => updatePhoto(d, editing, { revision: editing.revision + 1, result: { ...result, commentDate: date }, previous: undefined, finished: true, error: undefined }))
            setEditing(null)
          }} />
      )}
    </div>
  )
}
