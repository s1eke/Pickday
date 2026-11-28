// 备份恢复冲突策略确认弹层：展示预检摘要、冲突处理选项与恢复前快照保护
import { useState } from 'react'
import { dateKey } from '../lib/dates'
import { importBackup, type BackupInspection, type ImportConflictStrategy } from '../lib/store'
import { Sheet, toast } from './common'
import { Icon } from './icons'

export interface BackupImportSheetProps {
  file: Blob
  sourceLabel?: string
  inspection: BackupInspection
  onClose: () => void
  onImported: (result: { pages: number; skipped: number; images: number }) => void
  onExportSnapshot: () => Promise<void>
}

const STRATEGY_OPTIONS: {
  value: ImportConflictStrategy
  title: string
  desc: string
}[] = [
  {
    value: 'newer',
    title: '保留较新（推荐）',
    desc: '同一天的手账自动比较最后编辑时间，保留更新的那一版',
  },
  {
    value: 'missing_only',
    title: '仅补缺不覆盖',
    desc: '只导入本机还没有的日期，已有手账完全保持原样',
  },
  {
    value: 'overwrite',
    title: '全部以备份覆盖',
    desc: '冲突日期一律替换为备份里的内容，并刷新首页缩略图',
  },
]

function formatBackupDate(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '未知时间'
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${dateKey(d)} ${hh}:${mm}`
}

export function BackupImportSheet({
  file,
  sourceLabel,
  inspection,
  onClose,
  onImported,
  onExportSnapshot,
}: BackupImportSheetProps) {
  const [strategy, setStrategy] = useState<ImportConflictStrategy>('newer')
  const [exportBefore, setExportBefore] = useState<boolean>(inspection.conflictPages > 0)
  const [busy, setBusy] = useState(false)
  const [stepLabel, setStepLabel] = useState('')

  const handleConfirm = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (exportBefore) {
        setStepLabel('正在导出当前快照…')
        await onExportSnapshot()
      }
      setStepLabel('正在恢复手账与图片…')
      const res = await importBackup(file, { strategy })
      onImported(res)
      onClose()
    } catch (err) {
      toast(err instanceof Error ? err.message : '恢复备份失败，请重试')
    } finally {
      setBusy(false)
      setStepLabel('')
    }
  }

  const previewConflicts = inspection.conflictDates.slice(0, 6)
  const extraConflicts = inspection.conflictDates.length - previewConflicts.length

  return (
    <Sheet title="恢复手账备份" onClose={() => (!busy ? onClose() : undefined)}>
      <div className="bi-body">
        <div className="bi-summary-card">
          <div className="bi-summary-main">
            新增 <strong>{inspection.newPages}</strong> 页 · 冲突 <strong>{inspection.conflictPages}</strong> 页 · 共{' '}
            <strong>{inspection.imageCount}</strong> 张图片
          </div>
          <div className="bi-summary-sub">
            {sourceLabel ? <span>{sourceLabel}</span> : null}
            <span>备份时间：{formatBackupDate(inspection.exportedAt)}</span>
            <span>自制贴纸：{inspection.stickerCount} 张</span>
          </div>
          {previewConflicts.length > 0 && (
            <div className="bi-conflict-chips" aria-label="冲突日期">
              {previewConflicts.map((d) => (
                <span key={d} className="bi-chip">
                  {d}
                </span>
              ))}
              {extraConflicts > 0 && <span className="bi-chip more">+{extraConflicts} 天</span>}
            </div>
          )}
        </div>

        <div className="bi-section-title">
          {inspection.conflictPages > 0 ? '遇到同一天手账冲突时：' : '导入策略'}
        </div>

        <div className="bi-radio-list" role="radiogroup" aria-label="选择备份冲突处理策略">
          {STRATEGY_OPTIONS.map((opt) => {
            const active = strategy === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                className={`bi-radio-card${active ? ' active' : ''}`}
                onClick={() => setStrategy(opt.value)}
              >
                <div className="bi-radio-top">
                  <span>{opt.title}</span>
                  {active && <Icon name="check-circle" size={16} />}
                </div>
                <div className="bi-radio-desc">{opt.desc}</div>
              </button>
            )
          })}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={exportBefore}
          disabled={busy}
          className="bi-snapshot-row"
          style={{
            width: '100%',
            alignItems: 'center',
            justifyContent: 'space-between',
            textAlign: 'left',
            borderColor: exportBefore ? 'rgba(229, 143, 107, 0.45)' : undefined,
            background: exportBefore ? 'linear-gradient(145deg, #fffdf8 0%, #fff4e4 100%)' : undefined,
          }}
          onClick={() => setExportBefore((v) => !v)}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="bi-snapshot-title">恢复前先导出当前快照</div>
            <div className="bi-snapshot-desc">避免误覆盖重要页面，先将本机现有手账存成一份 ZIP</div>
          </div>
          <span
            aria-hidden="true"
            style={{
              flex: 'none',
              width: 40,
              height: 23,
              borderRadius: 12,
              padding: 2.5,
              display: 'inline-flex',
              alignItems: 'center',
              background: exportBefore ? 'var(--accent)' : '#e1d2be',
              transition: 'background-color 0.22s ease',
            }}
          >
            <i
              style={{
                width: 18,
                height: 18,
                borderRadius: '50%',
                background: '#fffdf9',
                boxShadow: '0 1px 3px rgba(60, 38, 20, 0.22)',
                transform: exportBefore ? 'translateX(17px)' : 'translateX(0)',
                transition: 'transform 0.22s var(--spring)',
              }}
            />
          </span>
        </button>

        <div className="bi-actions">
          <button
            type="button"
            className="btn"
            style={{ flex: '0 0 auto', padding: '0 18px' }}
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            style={{ flex: '1 1 auto', minWidth: 0, padding: '0 14px' }}
            disabled={busy}
            onClick={handleConfirm}
          >
            <Icon name="upload" size={16} />
            {busy ? stepLabel || '恢复中…' : exportBefore ? '导出快照并恢复' : '确认恢复'}
          </button>
        </div>
      </div>
    </Sheet>
  )
}
