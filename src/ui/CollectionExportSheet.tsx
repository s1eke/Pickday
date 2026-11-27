// 多页手账合集导出底部弹层：支持九宫格拼图（PNG，2–9 页）与 A5 打印手账本（PDF，不限页数）
import { useEffect, useMemo, useRef, useState } from 'react'
import { exportPagesPdf, formatDateRange, renderCollageGrid } from '../lib/collection-export'
import { pad2 } from '../lib/dates'
import { shareFile } from '../lib/platform'
import { canvasToBlob } from '../lib/render'
import { getThumb } from '../lib/store'
import type { Page } from '../lib/types'
import { Sheet, toast } from './common'
import './collection-export.css'
import { Icon, MoodIcon } from './icons'

export interface CollectionExportSheetProps {
  pages: Page[]
  defaultYear?: number
  /** 1-12 */
  defaultMonth?: number
  onClose: () => void
}

type RangePreset = 'recent7' | 'thisMonth' | 'custom'
type ExportMode = 'collage' | 'pdf'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function shortDateLabel(date: string): string {
  const [, m, d] = date.split('-')
  return `${Number(m)}/${Number(d)}`
}

function SelectableThumb({
  page,
  order,
  onToggle,
}: {
  page: Page
  /** 选中序号（1-based），0 表示未选中 */
  order: number
  onToggle: () => void
}) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    let made: string | null = null
    getThumb(page.date)
      .then((b) => {
        if (!alive || !b) return
        made = URL.createObjectURL(b)
        setUrl(made)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [page.date, page.updatedAt])

  const selected = order > 0

  return (
    <button
      type="button"
      className={'ce-thumb' + (selected ? ' on' : '')}
      aria-pressed={selected}
      onClick={onToggle}
    >
      <div className="ce-thumb-img">
        {url ? <img src={url} alt="" /> : <MoodIcon value={page.mood} size={26} />}
      </div>
      <span className="ce-thumb-date">{shortDateLabel(page.date)}</span>
      <span className="ce-check" aria-hidden="true">
        {selected ? order : ''}
      </span>
    </button>
  )
}

export function CollectionExportSheet({
  pages,
  defaultYear,
  defaultMonth,
  onClose,
}: CollectionExportSheetProps) {
  // 展示顺序按最新在前（方便挑选最近手账）
  const newestFirst = useMemo(
    () => [...pages].sort((a, b) => b.date.localeCompare(a.date)),
    [pages],
  )

  const refDate = useMemo(() => {
    if (defaultYear && defaultMonth) return { y: defaultYear, m: defaultMonth }
    if (newestFirst.length > 0) {
      const [y, m] = newestFirst[0].date.split('-').map(Number)
      return { y, m }
    }
    const now = new Date()
    return { y: now.getFullYear(), m: now.getMonth() + 1 }
  }, [defaultYear, defaultMonth, newestFirst])

  const monthPrefix = `${refDate.y}-${pad2(refDate.m)}-`

  const [mode, setMode] = useState<ExportMode>(() => (pages.length >= 2 ? 'collage' : 'pdf'))
  const [preset, setPreset] = useState<RangePreset>('recent7')
  const [selectedDates, setSelectedDates] = useState<string[]>(() =>
    newestFirst.slice(0, 7).map((p) => p.date),
  )
  const [customTitle, setCustomTitle] = useState(() => `${refDate.y}年${refDate.m}月 · 拾光手账`)

  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 })
  const [result, setResult] = useState<{
    mode: ExportMode
    blob: Blob
    previewUrl: string | null
    pageCount: number
    rangeLabel: string
    filename: string
    shareTitle: string
  } | null>(null)
  const [sharing, setSharing] = useState(false)

  const genSeqRef = useRef(0)
  const previewUrlRef = useRef<string | null>(null)

  const clearResult = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
    setResult(null)
  }

  useEffect(
    () => () => {
      genSeqRef.current++
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = null
      }
    },
    [],
  )

  // 将选中的日期按时间从旧到新排好（拼图与装订打印均按时间顺序阅读）
  const selectedPagesChrono = useMemo(() => {
    const set = new Set(selectedDates)
    return pages
      .filter((p) => set.has(p.date))
      .sort((a, b) => a.date.localeCompare(b.date))
  }, [pages, selectedDates])

  // 为网格缩略图计算选中序号（按时间顺序 1..N）
  const orderByDate = useMemo(() => {
    const map = new Map<string, number>()
    selectedPagesChrono.forEach((p, i) => map.set(p.date, i + 1))
    return map
  }, [selectedPagesChrono])

  const applyPreset = (next: RangePreset) => {
    setPreset(next)
    clearResult()
    if (next === 'recent7') {
      setSelectedDates(newestFirst.slice(0, 7).map((p) => p.date))
    } else if (next === 'thisMonth') {
      const inMonth = newestFirst.filter((p) => p.date.startsWith(monthPrefix)).map((p) => p.date)
      if (inMonth.length > 0) {
        setSelectedDates(inMonth)
      } else if (newestFirst.length > 0) {
        const latestPrefix = newestFirst[0].date.slice(0, 8)
        setSelectedDates(newestFirst.filter((p) => p.date.startsWith(latestPrefix)).map((p) => p.date))
      }
    }
  }

  const toggleDate = (date: string) => {
    setPreset('custom')
    clearResult()
    setSelectedDates((prev) =>
      prev.includes(date) ? prev.filter((d) => d !== date) : [...prev, date],
    )
  }

  const keepLatest9 = () => {
    setPreset('custom')
    clearResult()
    const latest9 = selectedPagesChrono.slice(-9).map((p) => p.date)
    setSelectedDates(latest9)
  }

  const selectAll = () => {
    setPreset('custom')
    clearResult()
    setSelectedDates(newestFirst.map((p) => p.date))
  }

  const clearAll = () => {
    setPreset('custom')
    clearResult()
    setSelectedDates([])
  }

  const selCount = selectedPagesChrono.length
  const collageTooFew = mode === 'collage' && selCount < 2
  const collageTooMany = mode === 'collage' && selCount > 9
  const canGenerate =
    !generating &&
    (mode === 'collage' ? selCount >= 2 && selCount <= 9 : selCount >= 1)

  const handleGenerate = async () => {
    if (!canGenerate) return
    const seq = ++genSeqRef.current
    clearResult()
    setGenerating(true)
    setProgress({ done: 0, total: selCount })

    const safeTitle = customTitle.trim() || `${refDate.y}年${refDate.m}月 · 拾光手账`
    const fileSlug = safeTitle.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 24) || '拾光合集'
    const rangeLabel = formatDateRange(selectedPagesChrono)

    try {
      if (mode === 'collage') {
        const canvas = await renderCollageGrid(selectedPagesChrono, {
          title: safeTitle,
        })
        const blob = await canvasToBlob(canvas, 'image/png')
        canvas.width = 0
        canvas.height = 0
        if (seq !== genSeqRef.current) return

        const url = URL.createObjectURL(blob)
        previewUrlRef.current = url
        setResult({
          mode: 'collage',
          blob,
          previewUrl: url,
          pageCount: selCount,
          rangeLabel,
          filename: `${fileSlug}-拼图.png`,
          shareTitle: safeTitle,
        })
      } else {
        const blob = await exportPagesPdf(selectedPagesChrono, (done, total) => {
          if (seq === genSeqRef.current) setProgress({ done, total })
        })
        if (seq !== genSeqRef.current) return

        setResult({
          mode: 'pdf',
          blob,
          previewUrl: null,
          pageCount: selCount,
          rangeLabel,
          filename: `${fileSlug}-A5手账本.pdf`,
          shareTitle: `${safeTitle}（A5 打印版）`,
        })
      }
    } catch (e) {
      if (seq === genSeqRef.current) {
        toast(e instanceof Error ? e.message : '导出生成失败，请稍后重试')
      }
    } finally {
      if (seq === genSeqRef.current) {
        setGenerating(false)
      }
    }
  }

  const handleShare = async () => {
    if (!result || sharing) return
    setSharing(true)
    try {
      const res = await shareFile(result.blob, result.filename, result.shareTitle)
      if (res === 'shared') toast('已打开分享')
      else if (res === 'saved') toast(result.mode === 'pdf' ? '已保存 A5 PDF 手账本' : '已保存手账合集拼图')
    } catch {
      toast('保存失败，请稍后重试')
    } finally {
      setSharing(false)
    }
  }

  const pct = progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0

  return (
    <Sheet title="合集拼图 / A5 打印手账本" onClose={onClose}>
      <div className="ce-sheet">
        {/* 1. 导出模式选择 */}
        <div className="ce-modes" role="radiogroup" aria-label="选择导出格式">
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'collage'}
            className={'ce-mode-card' + (mode === 'collage' ? ' on' : '')}
            disabled={generating}
            onClick={() => {
              setMode('collage')
              clearResult()
            }}
          >
            <span className="ce-mode-top">
              <Icon name="album" size={16} />
              九宫格拼图 (PNG)
            </span>
            <span className="ce-mode-sub">2–9 页 · 适合分享海报</span>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={mode === 'pdf'}
            className={'ce-mode-card' + (mode === 'pdf' ? ' on' : '')}
            disabled={generating}
            onClick={() => {
              setMode('pdf')
              clearResult()
            }}
          >
            <span className="ce-mode-top">
              <Icon name="journal" size={16} />
              A5 手账本 (PDF)
            </span>
            <span className="ce-mode-sub">不限页数 · 打印装订</span>
          </button>
        </div>

        {/* 2. 生成中或已有结果视图 vs 选择页面视图 */}
        {generating ? (
          <div className="ce-progress-box" role="status" aria-live="polite">
            <div className="ce-spinner" />
            <div className="ce-progress-text">
              {mode === 'pdf'
                ? `正在排版渲染第 ${Math.min(progress.done + 1, progress.total)} / ${progress.total} 页…`
                : `正在合成 ${selCount} 页拾光拼图…`}
            </div>
            {mode === 'pdf' && progress.total > 0 && (
              <div className="ce-progress-track">
                <div className="ce-progress-fill" style={{ width: `${Math.max(8, pct)}%` }} />
              </div>
            )}
          </div>
        ) : result ? (
          <>
            <div className="ce-preview-box">
              {result.mode === 'collage' && result.previewUrl ? (
                <>
                  <img
                    className="ce-preview-img"
                    src={result.previewUrl}
                    alt="拾光合集拼图预览"
                  />
                  <span className="ce-preview-meta">
                    1080px 高清 PNG · {result.pageCount} 页 · {formatBytes(result.blob.size)}
                  </span>
                </>
              ) : (
                <div className="ce-pdf-card">
                  <div className="ce-pdf-badge">
                    <b>PDF</b>
                    <span>A5 竖版</span>
                  </div>
                  <div className="ce-pdf-info">
                    <strong>{result.shareTitle}</strong>
                    <span>
                      共 {result.pageCount} 页 · {result.rangeLabel}
                    </span>
                    <span>
                      148 × 210 mm 适配打印 · {formatBytes(result.blob.size)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="ce-actions">
              <button
                type="button"
                className="btn ce-retry-btn"
                disabled={sharing}
                onClick={clearResult}
              >
                重新选择
              </button>
              <button
                type="button"
                className="btn primary big"
                disabled={sharing}
                onClick={() => void handleShare()}
              >
                <Icon name="share" size={17} />
                {sharing ? '正在导出…' : result.mode === 'pdf' ? '保存 / 分享 PDF' : '保存 / 分享拼图'}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* 快捷范围选择 */}
            <div className="ce-range-row">
              <button
                type="button"
                className={'ce-range-btn' + (preset === 'recent7' ? ' on' : '')}
                onClick={() => applyPreset('recent7')}
              >
                最近 7 页
              </button>
              <button
                type="button"
                className={'ce-range-btn' + (preset === 'thisMonth' ? ' on' : '')}
                onClick={() => applyPreset('thisMonth')}
              >
                本月全部
              </button>
              <button
                type="button"
                className={'ce-range-btn' + (preset === 'custom' ? ' on' : '')}
                onClick={() => setPreset('custom')}
              >
                自定义选择
              </button>

              <div className="ce-range-meta">
                <span>已选 {selCount} 页</span>
                {selCount < newestFirst.length ? (
                  <button type="button" className="ce-mini-link" onClick={selectAll}>
                    全选
                  </button>
                ) : (
                  <button type="button" className="ce-mini-link" onClick={clearAll}>
                    清空
                  </button>
                )}
              </div>
            </div>

            {/* 可选自定义标题 */}
            <label className="ce-title-field">
              <span>合集标题</span>
              <input
                type="text"
                maxLength={32}
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder={`${refDate.y}年${refDate.m}月 · 拾光手账`}
              />
            </label>

            {/* 页面缩略图多选网格 */}
            <div className="ce-thumb-grid" role="group" aria-label="选择要导出的手账页">
              {newestFirst.map((p) => (
                <SelectableThumb
                  key={p.date}
                  page={p}
                  order={orderByDate.get(p.date) ?? 0}
                  onToggle={() => toggleDate(p.date)}
                />
              ))}
            </div>

            {/* 数量校验提示 */}
            {collageTooFew && (
              <div className="ce-warn">
                <span>九宫格拼图需要至少选择 2 页手账（1 页可直接导出 PDF 或单页分享）</span>
              </div>
            )}
            {collageTooMany && (
              <div className="ce-warn">
                <span>拼图最多支持 9 页，当前已选 {selCount} 页</span>
                <button type="button" onClick={keepLatest9}>
                  仅留最近 9 页
                </button>
              </div>
            )}

            <div className="ce-actions">
              <button
                type="button"
                className="btn primary big"
                disabled={!canGenerate}
                onClick={() => void handleGenerate()}
              >
                <Icon name="download" size={17} />
                {mode === 'collage'
                  ? `生成 ${selCount} 页合集拼图`
                  : `生成 ${selCount} 页 A5 PDF`}
              </button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  )
}
