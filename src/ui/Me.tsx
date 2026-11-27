// 我的：统计、抠图引擎、离线字体包、安装指引、存储与备份
import { useCallback, useEffect, useRef, useState } from 'react'
import { getSegSpec, setSegModelMode, type SegModelMode } from '../ai/client'
import {
  HD_MODEL_EXPECTED_BYTES,
  deleteHdModel,
  downloadHdModel,
  formatModelBytes,
  getHdModelState,
  type HdDownloadProgress,
  type HdModelState,
} from '../ai/hd-model'
import { isBuiltinId } from '../lib/builtins'
import { dateKey } from '../lib/dates'
import {
  FONT_EXPECTED_BYTES,
  deleteCachedFont,
  downloadCachedFont,
  formatFontBytes,
  getFontCacheState,
  setFontEnabled,
  type FontCacheState,
  type FontDownloadProgress,
} from '../lib/font-cache'
import { canPromptInstall, isIOS, isNative, isStandalone, onInstallChange, promptInstall, shareFile } from '../lib/platform'
import { exportBackup, getLastBackupAt, importBackup } from '../lib/store'
import type { Page, StickerMeta } from '../lib/types'
import { APP_VERSION } from '../lib/version'
import { AppLogo } from './Logo'
import { toast } from './common'
import { CountUp } from './fx'
import { Icon } from './icons'
import './me-extra.css'

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000

function formatStorageMb(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  if (mb >= 1000) return `${Math.round(mb)} MB`
  if (mb >= 10) return `${mb.toFixed(1)} MB`
  return `${mb.toFixed(2)} MB`
}

function formatLastBackupTime(ts: number | null): string {
  if (!ts) return '尚未备份'
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  const days = Math.floor(diff / 86_400_000)
  if (days < 30) return `${days} 天前`
  return dateKey(new Date(ts))
}

export function Me({ pages, library, onChange }: { pages: Page[]; library: StickerMeta[]; onChange: () => void }) {
  const [, force] = useState(0)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const fontAbortRef = useRef<AbortController | null>(null)

  const [hdState, setHdState] = useState<HdModelState>({
    available: false,
    source: 'none',
    bytes: 0,
    preferredMode: 'standard',
  })
  const [activeMode, setActiveMode] = useState<SegModelMode>('standard')
  const [downloading, setDownloading] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [progress, setProgress] = useState<HdDownloadProgress | null>(null)
  const [hdError, setHdError] = useState<string | null>(null)

  const [fontState, setFontState] = useState<FontCacheState>({
    cached: false,
    enabled: false,
    loaded: false,
    source: 'none',
    bytes: 0,
  })
  const [fontDownloading, setFontDownloading] = useState(false)
  const [fontBusy, setFontBusy] = useState(false)
  const [fontProgress, setFontProgress] = useState<FontDownloadProgress | null>(null)
  const [fontError, setFontError] = useState<string | null>(null)

  const [storageInfo, setStorageInfo] = useState<{ usage: number; quota: number } | null>(null)
  const [lastBackupAt, setLastBackupAtState] = useState<number | null>(() => getLastBackupAt())

  const refreshStorageEstimate = useCallback(() => {
    if (!navigator.storage?.estimate) return
    navigator.storage
      .estimate()
      .then((est) => {
        if (typeof est.usage === 'number' && typeof est.quota === 'number' && est.quota > 0) {
          setStorageInfo({ usage: est.usage, quota: est.quota })
        }
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => onInstallChange(() => force((n) => n + 1)), [])

  useEffect(() => {
    let alive = true
    Promise.all([getHdModelState(), getSegSpec().catch(() => null), getFontCacheState()]).then(
      ([st, spec, fState]) => {
        if (!alive) return
        setHdState(st)
        if (spec) setActiveMode(spec.mode)
        else setActiveMode(st.available ? st.preferredMode : 'standard')
        setFontState(fState)
      },
    )
    refreshStorageEstimate()
    return () => {
      alive = false
      abortRef.current?.abort()
      fontAbortRef.current?.abort()
    }
  }, [refreshStorageEstimate])

  useEffect(() => {
    refreshStorageEstimate()
  }, [pages.length, library.length, refreshStorageEstimate])

  const userStickers = library.filter((s) => !s.builtin && !isBuiltinId(s.imgId))
  const comments = pages.reduce((n, p) => n + p.items.filter((i) => i.kind === 'sticker' && i.comment).length, 0)

  const doDownloadHd = async () => {
    if (downloading || switching) return
    setHdError(null)
    setDownloading(true)
    setProgress({ loaded: 0, total: HD_MODEL_EXPECTED_BYTES, percent: 0, sourceLabel: '连接模型源' })
    const ac = new AbortController()
    abortRef.current = ac
    try {
      const res = await downloadHdModel((p) => setProgress(p), ac.signal)
      const spec = await setSegModelMode('hd')
      const nextState = await getHdModelState()
      setHdState({ ...nextState, available: true, bytes: res.bytes || nextState.bytes })
      setActiveMode(spec.mode)
      refreshStorageEstimate()
      toast(spec.mode === 'hd' ? '高清抠图模型已就绪并启用' : '模型已缓存，可在下方切换')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        toast('已取消下载')
      } else {
        const msg = err instanceof Error ? err.message : '高清模型下载失败，请稍后重试'
        setHdError(msg)
        toast(msg)
      }
    } finally {
      abortRef.current = null
      setDownloading(false)
      setProgress(null)
    }
  }

  const doCancelDownload = () => {
    abortRef.current?.abort()
  }

  const doSwitchMode = async (mode: SegModelMode) => {
    if (switching || downloading || mode === activeMode) return
    if (mode === 'hd' && !hdState.available) return
    setHdError(null)
    setSwitching(true)
    try {
      const spec = await setSegModelMode(mode)
      setActiveMode(spec.mode)
      if (mode === 'hd' && spec.mode !== 'hd') {
        const nextState = await getHdModelState()
        setHdState(nextState)
        setHdError('高清模型加载失败，已自动切回标准模型')
        toast('高清模型加载失败，已回退标准模式')
      } else {
        setHdState((prev) => ({ ...prev, preferredMode: spec.mode }))
        toast(spec.mode === 'hd' ? '已切换为高清精细抠图 (IS-Net)' : '已切换为标准极速抠图 (TRACER)')
      }
    } catch {
      toast('切换引擎失败，已保持当前模式')
    } finally {
      setSwitching(false)
    }
  }

  const doDeleteHd = async () => {
    if (downloading || switching) return
    setHdError(null)
    setSwitching(true)
    try {
      await deleteHdModel()
      const spec = await setSegModelMode('standard')
      const nextState = await getHdModelState()
      setHdState(nextState)
      setActiveMode(spec.mode)
      refreshStorageEstimate()
      toast('已删除高清模型缓存')
    } catch {
      toast('清理缓存失败')
    } finally {
      setSwitching(false)
    }
  }

  const doDownloadFont = async () => {
    if (fontDownloading || fontBusy) return
    setFontError(null)
    setFontDownloading(true)
    setFontProgress({ loaded: 0, total: FONT_EXPECTED_BYTES, percent: 0, sourceLabel: '连接字体源' })
    const ac = new AbortController()
    fontAbortRef.current = ac
    try {
      const res = await downloadCachedFont((p) => setFontProgress(p), ac.signal)
      const next = await getFontCacheState()
      setFontState({ ...next, cached: true, bytes: res.bytes || next.bytes })
      refreshStorageEstimate()
      toast('手写字体包已就绪并启用')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        toast('已取消下载')
      } else {
        const msg = err instanceof Error ? err.message : '字体包下载失败，请稍后重试'
        setFontError(msg)
        toast(msg)
      }
    } finally {
      fontAbortRef.current = null
      setFontDownloading(false)
      setFontProgress(null)
    }
  }

  const doCancelFontDownload = () => {
    fontAbortRef.current?.abort()
  }

  const doToggleFont = async () => {
    if (fontDownloading || fontBusy || !fontState.cached) return
    setFontError(null)
    setFontBusy(true)
    const nextEnabled = !fontState.enabled
    try {
      await setFontEnabled(nextEnabled)
      const next = await getFontCacheState()
      setFontState(next)
      toast(nextEnabled ? '已启用霞鹜文楷手写字体' : '已暂停手写字体，恢复系统默认字体')
    } catch {
      toast('切换字体状态失败')
    } finally {
      setFontBusy(false)
    }
  }

  const doDeleteFont = async () => {
    if (fontDownloading || fontBusy) return
    setFontError(null)
    setFontBusy(true)
    try {
      await deleteCachedFont()
      const next = await getFontCacheState()
      setFontState(next)
      refreshStorageEstimate()
      toast('已清理手写字体缓存')
    } catch {
      toast('清理字体缓存失败')
    } finally {
      setFontBusy(false)
    }
  }

  const doExport = async () => {
    setBusy(true)
    try {
      const blob = await exportBackup()
      setLastBackupAtState(getLastBackupAt())
      const r = await shareFile(blob, `拾光备份-${dateKey()}.zip`, '拾光备份')
      if (r === 'saved') toast('备份文件已保存')
    } catch (e) {
      toast(e instanceof Error ? e.message : '导出失败')
    } finally {
      setBusy(false)
    }
  }

  const doImport = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const r = await importBackup(file)
      refreshStorageEstimate()
      toast(r.images > 0 ? `已恢复 ${r.pages} 页手账、${r.images} 张图片` : `已恢复 ${r.pages} 页手账`)
      onChange()
    } catch (e) {
      toast(e instanceof Error ? e.message : '这个文件读不了')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const storagePercent = storageInfo && storageInfo.quota > 0 ? Math.min(100, (storageInfo.usage / storageInfo.quota) * 100) : 0
  const needsBackupReminder =
    pages.length >= 3 && (lastBackupAt === null || Date.now() - lastBackupAt > FOURTEEN_DAYS_MS)
  const backupReminderText = lastBackupAt === null ? '建议导出首份备份' : '已超 14 天未备份'

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <h1>我的</h1>
          <p>慢慢记，拾起的时光会攒成厚厚一本</p>
        </div>
      </header>

      <section className="card stats">
        <div>
          <b>
            <CountUp value={pages.length} />
          </b>
          <span>页手账</span>
        </div>
        <div>
          <b>
            <CountUp value={userStickers.length} />
          </b>
          <span>张自制贴纸</span>
        </div>
        <div>
          <b>
            <CountUp value={comments} />
          </b>
          <span>句评语</span>
        </div>
      </section>

      <section className="card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>
            <Icon name="scissors" size={16} />
            抠图引擎
          </h3>
          <span className="ver-pill">
            {switching ? '切换中…' : activeMode === 'hd' ? '高清精细 · IS-Net' : '标准极速 · TRACER'}
          </span>
        </div>

        <p className="p">
          {hdState.available
            ? '两套端侧模型均在本机离线运行。拍复杂背景、毛发或杯柄镂空时，推荐开启高清精细模式。'
            : '内置标准极速模型（14 MB）。可按需下载高清精细模型（IS-Net，约 42 MB），一次缓存、永久离线，显著减少发丝与细边毛刺。'}
        </p>

        {isNative && (
          <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
            Android 端会优先尝试系统原生主体分割；离线或无 Google 服务设备自动使用下方本机模型。
          </p>
        )}

        {downloading && progress ? (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              background: '#fbf3e8',
              border: '1px solid var(--line)',
              marginBottom: 10,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 13,
                marginBottom: 6,
                color: 'var(--ink)',
              }}
            >
              <span>正在下载高清模型（{progress.sourceLabel}）</span>
              <strong style={{ fontVariantNumeric: 'tabular-nums', color: '#b86441' }}>{progress.percent}%</strong>
            </div>
            <div
              style={{
                height: 8,
                borderRadius: 999,
                background: '#eadfce',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${Math.max(3, progress.percent)}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: 'var(--accent)',
                  transition: 'width 0.16s ease-out',
                }}
              />
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginTop: 8,
                fontSize: 12,
                color: 'var(--sub)',
              }}
            >
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatModelBytes(progress.loaded)} / {formatModelBytes(progress.total)}
              </span>
              <button className="btn small" style={{ marginLeft: 0 }} onClick={doCancelDownload}>
                取消下载
              </button>
            </div>
          </div>
        ) : hdState.available ? (
          <>
            <div
              role="radiogroup"
              aria-label="选择抠图引擎"
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
                marginBottom: 10,
              }}
            >
              <button
                type="button"
                role="radio"
                aria-checked={activeMode === 'standard'}
                disabled={switching}
                onClick={() => doSwitchMode('standard')}
                style={{
                  textAlign: 'left',
                  padding: '10px 12px',
                  borderRadius: 12,
                  border: activeMode === 'standard' ? '1.5px solid var(--accent)' : '1.5px solid var(--line)',
                  background: activeMode === 'standard' ? 'rgba(229, 143, 107, 0.10)' : '#fff',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 600, fontSize: 14 }}>
                  <span>标准极速</span>
                  {activeMode === 'standard' && <Icon name="check-circle" size={15} />}
                </div>
                <div style={{ fontSize: 12, color: 'var(--sub)', marginTop: 2 }}>TRACER-TE3 · 更快省电</div>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={activeMode === 'hd'}
                disabled={switching}
                onClick={() => doSwitchMode('hd')}
                style={{
                  textAlign: 'left',
                  padding: '10px 12px',
                  borderRadius: 12,
                  border: activeMode === 'hd' ? '1.5px solid var(--accent)' : '1.5px solid var(--line)',
                  background: activeMode === 'hd' ? 'rgba(229, 143, 107, 0.10)' : '#fff',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 600, fontSize: 14 }}>
                  <span>高清精细</span>
                  {activeMode === 'hd' && <Icon name="check-circle" size={15} />}
                </div>
                <div style={{ fontSize: 12, color: 'var(--sub)', marginTop: 2 }}>
                  IS-Net · {formatModelBytes(hdState.bytes || HD_MODEL_EXPECTED_BYTES)}
                </div>
              </button>
            </div>

            {hdState.source !== 'bundled' && (
              <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="hint" style={{ margin: 0 }}>
                  已离线缓存（{formatModelBytes(hdState.bytes || HD_MODEL_EXPECTED_BYTES)}）
                </span>
                <button className="btn small danger" style={{ marginLeft: 0 }} disabled={switching} onClick={doDeleteHd}>
                  <Icon name="trash" size={14} />
                  清理高清缓存
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="row">
            <button className="btn primary" disabled={downloading || switching} onClick={doDownloadHd}>
              <Icon name="download" size={16} />
              下载高清模型（约 {formatModelBytes(HD_MODEL_EXPECTED_BYTES)}）
            </button>
          </div>
        )}

        {hdError && (
          <p className="hint" style={{ color: '#c45343', marginTop: 8 }}>
            {hdError}
          </p>
        )}
      </section>

      <section className="card">
        <div className="me-card-head">
          <h3>
            <Icon name="text" size={16} />
            手写字体包（霞鹜文楷）
          </h3>
          <span className="ver-pill">
            {fontDownloading
              ? '下载中…'
              : fontState.cached
                ? fontState.enabled
                  ? '已启用 · 离线'
                  : '已暂停'
                : '未下载'}
          </span>
        </div>

        <p className="p">
          {fontState.cached
            ? '手写字体已缓存在本机，离线也可用于手账文字标签与导出卡片，可随时开启或暂停。'
            : '可选按需下载开源手写体「霞鹜文楷屏幕版」（常用字子集约 2.1 MB），一次缓存、永久离线，让手账标签更有手写温度。'}
        </p>

        {fontDownloading && fontProgress ? (
          <div className="me-progress-box">
            <div className="me-progress-top">
              <span>正在下载手写字体包（{fontProgress.sourceLabel}）</span>
              <strong>{fontProgress.percent}%</strong>
            </div>
            <div className="me-progress-track">
              <div className="me-progress-fill" style={{ width: `${Math.max(3, fontProgress.percent)}%` }} />
            </div>
            <div className="me-progress-foot">
              <span>
                {formatFontBytes(fontProgress.loaded)} / {formatFontBytes(fontProgress.total)}
              </span>
              <button type="button" className="btn small" onClick={doCancelFontDownload}>
                取消下载
              </button>
            </div>
          </div>
        ) : fontState.cached ? (
          <>
            <div className={`me-font-switch-row${fontState.enabled ? ' active' : ''}`}>
              <div className="me-font-switch-copy">
                <div className="me-font-switch-title">{fontState.enabled ? '已启用手写字体' : '已暂停手写字体'}</div>
                <div className="me-font-switch-sub">LXGW WenKai Screen · 立即生效无需重启</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={fontState.enabled}
                aria-label="切换霞鹜文楷手写字体"
                className="me-switch"
                disabled={fontBusy}
                onClick={doToggleFont}
              />
            </div>

            {fontState.enabled && <div className="me-font-preview">慢慢记，把今天的微光折进手账纸里。</div>}

            <div className="me-cache-foot">
              <span className="hint">已离线缓存（{formatFontBytes(fontState.bytes || FONT_EXPECTED_BYTES)}）</span>
              <button
                type="button"
                className="btn small danger"
                disabled={fontBusy}
                onClick={doDeleteFont}
              >
                <Icon name="trash" size={14} />
                清理字体缓存
              </button>
            </div>
          </>
        ) : (
          <div className="row">
            <button
              type="button"
              className="btn primary"
              disabled={fontDownloading || fontBusy}
              onClick={doDownloadFont}
            >
              <Icon name="download" size={16} />
              下载手写字体包（约 {formatFontBytes(FONT_EXPECTED_BYTES)}）
            </button>
          </div>
        )}

        {fontError && <p className="hint me-error-hint">{fontError}</p>}
      </section>

      {!isNative && (
        <section className="card">
          <h3>
            <Icon name="smartphone" size={16} />
            安装到手机
          </h3>
          {isStandalone() ? (
            <p className="p inline-status">
              <Icon name="check-circle" size={16} />
              <span>已经安装好啦，现在就是以 App 的方式在运行</span>
            </p>
          ) : isIOS ? (
            <ol className="steps">
              <li>
                用 <b>Safari</b> 打开本页面
              </li>
              <li>
                点底部工具栏的 <b>分享</b> 按钮（方框加向上箭头）
              </li>
              <li>
                选择 <b>添加到主屏幕</b>
              </li>
              <li>从主屏幕图标打开，全屏使用、离线可用</li>
            </ol>
          ) : canPromptInstall() ? (
            <>
              <p className="p">安装后可以从桌面直接打开，离线也能用。</p>
              <button className="btn primary" onClick={() => promptInstall()}>
                安装到桌面
              </button>
            </>
          ) : (
            <p className="p">
              在浏览器菜单里选择 <b>安装应用</b> 或 <b>添加到主屏幕</b>。iPhone / iPad 请用 Safari 打开后，点分享 →
              添加到主屏幕。
            </p>
          )}
        </section>
      )}

      <section className="card">
        <div className="me-card-head">
          <h3>
            <Icon name="archive" size={16} />
            备份与存储
          </h3>
          {needsBackupReminder && <span className="me-remind-pill">{backupReminderText}</span>}
        </div>
        <p className="p">手账只保存在这台设备上。换手机或清理浏览器数据前，记得导出一份 ZIP 备份（兼容旧版 JSON）。</p>

        {storageInfo && (
          <div className="me-storage-box">
            <div className="me-storage-row">
              <span>本机已用空间</span>
              <strong>
                {formatStorageMb(storageInfo.usage)} / {formatStorageMb(storageInfo.quota)}
              </strong>
            </div>
            <div
              className="me-storage-bar"
              role="progressbar"
              aria-label="本机存储占用"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(storagePercent)}
            >
              <div
                className={`me-storage-fill${storagePercent >= 80 ? ' warn' : ''}`}
                style={{ width: `${storageInfo.usage > 0 ? Math.max(2, storagePercent) : 0}%` }}
              />
            </div>
          </div>
        )}

        <div className="me-backup-meta">
          <span>
            上次备份时间：<strong>{formatLastBackupTime(lastBackupAt)}</strong>
          </span>
        </div>

        <div className="row">
          <button type="button" className="btn" disabled={busy} onClick={doExport}>
            <Icon name="download" size={16} />
            导出备份 (.zip)
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={16} />
            从备份恢复
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".zip,.json,application/zip,application/json"
            hidden
            onChange={(e) => doImport(e.target.files?.[0])}
          />
        </div>
      </section>

      <section className="card">
        <h3>
          <Icon name="shield" size={16} />
          关于隐私
        </h3>
        <p className="p">
          抠图和识别用的是装在本机的小模型，照片不会上传到任何服务器；所有手账、贴纸都只存在你的设备里。
        </p>
      </section>

      <section className="card brand-card">
        <AppLogo size={48} variant="badge" className="brand-card-logo" />
        <div className="brand-card-body">
          <div className="brand-card-top">
            <strong>拾光</strong>
            <span className="ver-pill">v{APP_VERSION}</span>
          </div>
          <p>拍照抠图做贴纸 · 自动配评语的日常手账</p>
        </div>
      </section>
    </div>
  )
}
