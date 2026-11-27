// 我的：统计、扩展偏好、抠图引擎、离线字体包、安装指引、隐私锁、WebDAV 云同步、存储与备份
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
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
import { getLockConfig, type PrivacyLockConfig } from '../lib/privacy-lock'
import {
  cleanOrphanStorage,
  exportBackup,
  getLastBackupAt,
  inspectBackup,
  scanOrphanStorage,
  type BackupInspection,
  type OrphanScanResult,
} from '../lib/store'
import type { Page, StickerMeta } from '../lib/types'
import { APP_VERSION } from '../lib/version'
import {
  checkRemoteBackupMeta,
  clearWebDavConfig,
  DEFAULT_WEBDAV_PATH,
  downloadBackupFromWebDav,
  loadWebDavConfig,
  saveWebDavConfig,
  testWebDavConnection,
  uploadBackupToWebDav,
  type RemoteBackupMeta,
  type WebDavConfig,
} from '../lib/webdav'
import { BackupImportSheet } from './BackupImportSheet'
import { formatAutoLockLabel, PrivacyLockSettingsSheet } from './LockScreen'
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

function formatLastBackupTime(ts: number | null | undefined): string {
  if (!ts) return '尚未备份'
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  const days = Math.floor(diff / 86_400_000)
  if (days < 30) return `${days} 天前`
  return dateKey(new Date(ts))
}

export function Me({
  pages,
  library,
  onChange,
  extraCards,
}: {
  pages: Page[]
  library: StickerMeta[]
  onChange: () => void
  extraCards?: ReactNode
}) {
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

  // 备份恢复预检弹层
  const [pendingImport, setPendingImport] = useState<{
    file: Blob
    sourceLabel: string
    inspection: BackupInspection
  } | null>(null)

  // 孤儿缓存扫描与清理
  const [gcScanning, setGcScanning] = useState(false)
  const [gcCleaning, setGcCleaning] = useState(false)
  const [gcScan, setGcScan] = useState<OrphanScanResult | null>(null)

  // WebDAV 云端同步
  const [davCfg, setDavCfg] = useState<WebDavConfig>(() => loadWebDavConfig())
  const [davExpanded, setDavExpanded] = useState<boolean>(() => !loadWebDavConfig().url)
  const [davShowPwd, setDavShowPwd] = useState(false)
  const [davBusy, setDavBusy] = useState<'test' | 'upload' | 'download' | null>(null)
  const [davNotice, setDavNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [remoteMeta, setRemoteMeta] = useState<RemoteBackupMeta | null>(null)

  // 隐私锁
  const [lockCfg, setLockCfg] = useState<PrivacyLockConfig>(() => getLockConfig())
  const [lockSheetOpen, setLockSheetOpen] = useState(false)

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

  const exportSnapshotBlob = useCallback(async () => {
    const blob = await exportBackup()
    setLastBackupAtState(getLastBackupAt())
    const r = await shareFile(blob, `拾光备份-${dateKey()}.zip`, '拾光备份')
    if (r === 'saved') toast('备份文件已保存')
  }, [])

  const doExport = async () => {
    setBusy(true)
    try {
      await exportSnapshotBlob()
    } catch (e) {
      toast(e instanceof Error ? e.message : '导出失败')
    } finally {
      setBusy(false)
    }
  }

  const openBackupImportSheet = async (file: Blob, sourceLabel: string) => {
    setBusy(true)
    try {
      const inspection = await inspectBackup(file)
      setPendingImport({ file, sourceLabel, inspection })
    } catch (e) {
      toast(e instanceof Error ? e.message : '这个文件读不了')
    } finally {
      setBusy(false)
    }
  }

  const doSelectImportFile = async (file: File | undefined) => {
    if (!file) return
    if (fileRef.current) fileRef.current.value = ''
    await openBackupImportSheet(file, file.name || '本地备份文件')
  }

  const handleImported = (r: { pages: number; skipped: number; images: number }) => {
    refreshStorageEstimate()
    setGcScan(null)
    const parts = [`已恢复 ${r.pages} 页手账`]
    if (r.skipped > 0) parts.push(`保留本机 ${r.skipped} 页`)
    if (r.images > 0) parts.push(`${r.images} 张图片`)
    toast(parts.join(' · '))
    onChange()
  }

  const doScanOrphans = async () => {
    if (gcScanning || gcCleaning) return
    setGcScanning(true)
    try {
      const result = await scanOrphanStorage()
      setGcScan(result)
      if (result.orphanImageIds.length === 0 && result.orphanThumbDates.length === 0) {
        toast('没有发现冗余缓存')
      }
    } catch {
      toast('扫描冗余缓存失败')
    } finally {
      setGcScanning(false)
    }
  }

  const doCleanOrphans = async () => {
    if (gcScanning || gcCleaning) return
    setGcCleaning(true)
    try {
      const res = await cleanOrphanStorage()
      setGcScan({ orphanImageIds: [], orphanThumbDates: [], totalBytes: 0 })
      refreshStorageEstimate()
      toast(
        res.removedImages + res.removedThumbs > 0
          ? `已清理 ${res.removedImages} 张图片与 ${res.removedThumbs} 张缩略图，释放 ${formatStorageMb(res.freedBytes)}`
          : '缓存已清理干净',
      )
    } catch {
      toast('清理冗余缓存失败')
    } finally {
      setGcCleaning(false)
    }
  }

  const updateDavField = <K extends keyof WebDavConfig>(key: K, value: WebDavConfig[K]) => {
    setDavCfg((prev) => ({ ...prev, [key]: value }))
    setDavNotice(null)
  }

  const persistDavCfg = (): WebDavConfig => {
    const next: WebDavConfig = {
      ...davCfg,
      url: davCfg.url.trim(),
      username: davCfg.username.trim(),
      path: davCfg.path.trim() || DEFAULT_WEBDAV_PATH,
    }
    saveWebDavConfig(next)
    setDavCfg(next)
    return next
  }

  const doTestWebDav = async () => {
    if (davBusy) return
    const cfg = persistDavCfg()
    setDavBusy('test')
    setDavNotice(null)
    try {
      const res = await testWebDavConnection(cfg)
      if (res.ok) {
        let extra = ''
        try {
          const meta = await checkRemoteBackupMeta(cfg)
          setRemoteMeta(meta)
          if (meta.exists) {
            extra = `；云端已有备份（${meta.size ? formatStorageMb(meta.size) : '大小未知'}）`
          } else {
            extra = '；云端尚未上传备份'
          }
        } catch {
          setRemoteMeta(null)
        }
        setDavNotice({ ok: true, text: res.message + extra })
        toast('WebDAV 连接成功')
      } else {
        setRemoteMeta(null)
        setDavNotice({ ok: false, text: res.message })
      }
    } finally {
      setDavBusy(null)
    }
  }

  const doUploadWebDav = async () => {
    if (davBusy) return
    const cfg = persistDavCfg()
    setDavBusy('upload')
    setDavNotice(null)
    try {
      const zipBlob = await exportBackup()
      setLastBackupAtState(getLastBackupAt())
      const res = await uploadBackupToWebDav(cfg, zipBlob)
      setDavCfg((prev) => ({ ...prev, lastSyncAt: res.syncedAt }))
      setRemoteMeta({ exists: true, lastModified: res.syncedAt, size: res.bytes })
      setDavNotice({ ok: true, text: `已上传同步到云端（${formatStorageMb(res.bytes)}）` })
      toast('云端同步完成')
    } catch (err) {
      const msg = err instanceof Error ? err.message : '上传云端备份失败'
      setDavNotice({ ok: false, text: msg })
      toast('云端同步失败')
    } finally {
      setDavBusy(null)
    }
  }

  const doDownloadWebDav = async () => {
    if (davBusy) return
    const cfg = persistDavCfg()
    setDavBusy('download')
    setDavNotice(null)
    try {
      const blob = await downloadBackupFromWebDav(cfg)
      const inspection = await inspectBackup(blob)
      setPendingImport({
        file: blob,
        sourceLabel: 'WebDAV 云端备份',
        inspection,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : '拉取云端备份失败'
      setDavNotice({ ok: false, text: msg })
      toast('拉取云端备份失败')
    } finally {
      setDavBusy(null)
    }
  }

  const doClearWebDav = () => {
    clearWebDavConfig()
    setDavCfg(loadWebDavConfig())
    setRemoteMeta(null)
    setDavNotice(null)
    setDavExpanded(true)
    toast('已清除 WebDAV 配置')
  }

  const storagePercent =
    storageInfo && storageInfo.quota > 0 ? Math.min(100, (storageInfo.usage / storageInfo.quota) * 100) : 0
  const needsBackupReminder =
    pages.length >= 3 && (lastBackupAt === null || Date.now() - lastBackupAt > FOURTEEN_DAYS_MS)
  const backupReminderText = lastBackupAt === null ? '建议导出首份备份' : '已超 14 天未备份'
  const davConfigured = Boolean(davCfg.url.trim())
  const totalOrphans = gcScan ? gcScan.orphanImageIds.length + gcScan.orphanThumbDates.length : 0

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

      {extraCards}

      <section className="card">
        <div className="me-card-head">
          <h3>
            <Icon name="shield" size={16} />
            隐私锁
          </h3>
          <span className="ver-pill">{lockCfg.enabled ? '已开启' : '未开启'}</span>
        </div>
        <p className="p">
          {lockCfg.enabled
            ? `已启用 ${lockCfg.pinLength === 6 ? '6 位' : '4 位'}数字密码，${formatAutoLockLabel(lockCfg.autoLockMinutes)}。`
            : '设置 4 位或 6 位本地数字密码，离开应用一段时间或重新打开时锁定手账，防止他人翻看。'}
        </p>
        <div className="me-lock-row">
          <span className="me-lock-meta">
            {lockCfg.enabled ? (
              <>
                密码保护：<strong>仅本机哈希校验</strong>
              </>
            ) : (
              '纯本地锁定，不上传云端'
            )}
          </span>
          <button
            type="button"
            className={`btn small${lockCfg.enabled ? '' : ' primary'}`}
            style={{ marginLeft: 0 }}
            onClick={() => setLockSheetOpen(true)}
          >
            {lockCfg.enabled ? '管理隐私锁' : '设置隐私锁'}
          </button>
        </div>
      </section>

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
            onChange={(e) => doSelectImportFile(e.target.files?.[0])}
          />
        </div>

        <div className="me-gc-box">
          <div className="me-gc-copy">
            {!gcScan ? (
              <span>可扫描删除手账或贴纸后残留的孤儿图片与旧缩略图。</span>
            ) : totalOrphans === 0 ? (
              <span>
                <strong>本机缓存很干净</strong>，未发现冗余图片或旧缩略图。
              </span>
            ) : (
              <span>
                发现 <strong>{gcScan.orphanImageIds.length}</strong> 张孤儿图片
                {gcScan.orphanThumbDates.length > 0 ? (
                  <>
                    、<strong>{gcScan.orphanThumbDates.length}</strong> 张旧缩略图
                  </>
                ) : null}
                ，可释放 <strong>{formatStorageMb(gcScan.totalBytes)}</strong>
              </span>
            )}
          </div>
          <div className="me-gc-actions">
            <button
              type="button"
              className="btn small"
              disabled={gcScanning || gcCleaning}
              onClick={doScanOrphans}
            >
              {gcScanning ? '扫描中…' : gcScan ? '重新扫描' : '扫描冗余缓存'}
            </button>
            {totalOrphans > 0 && (
              <button
                type="button"
                className="btn small danger"
                disabled={gcScanning || gcCleaning}
                onClick={doCleanOrphans}
              >
                <Icon name="trash" size={14} />
                {gcCleaning ? '清理中…' : '一键清理'}
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="me-card-head">
          <h3>
            <Icon name="upload" size={16} />
            云端同步（WebDAV）
          </h3>
          <button
            type="button"
            className="me-collapse-btn"
            aria-expanded={davExpanded}
            onClick={() => setDavExpanded((v) => !v)}
          >
            {davExpanded ? '收起配置' : davConfigured ? '编辑配置' : '配置服务'}
          </button>
        </div>

        <p className="p">
          直连你自己的坚果云、Nextcloud 或家庭 NAS，无需中间服务器，随时上传备份或跨设备拉取合并。
        </p>

        <div className="me-backup-meta">
          <span>
            状态：<strong>{davConfigured ? '已配置' : '未配置'}</strong>
          </span>
          {davCfg.lastSyncAt && (
            <span>
              上次同步：<strong>{formatLastBackupTime(davCfg.lastSyncAt)}</strong>
            </span>
          )}
          {remoteMeta?.exists && remoteMeta.size !== undefined && (
            <span>
              云端文件：<strong>{formatStorageMb(remoteMeta.size)}</strong>
            </span>
          )}
        </div>

        {davExpanded && (
          <div className="me-webdav-form">
            <div className="me-field">
              <label htmlFor="dav-url">WebDAV 目录地址</label>
              <input
                id="dav-url"
                type="url"
                className="me-input"
                placeholder="https://dav.jianguoyun.com/dav/Pickday/"
                value={davCfg.url}
                onChange={(e) => updateDavField('url', e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <p className="me-field-hint">
                坚果云示例：https://dav.jianguoyun.com/dav/Pickday/（需在安全选项生成「应用密码」）
              </p>
            </div>

            <div className="me-field">
              <label htmlFor="dav-user">用户名 / 邮箱</label>
              <input
                id="dav-user"
                type="text"
                className="me-input"
                placeholder="your@email.com"
                value={davCfg.username}
                onChange={(e) => updateDavField('username', e.target.value)}
                autoComplete="username"
              />
            </div>

            <div className="me-field">
              <label htmlFor="dav-pwd">应用密码</label>
              <div className="me-input-wrap">
                <input
                  id="dav-pwd"
                  type={davShowPwd ? 'text' : 'password'}
                  className="me-input has-toggle"
                  placeholder="请输入 WebDAV 应用密码"
                  value={davCfg.password}
                  onChange={(e) => updateDavField('password', e.target.value)}
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="me-input-toggle"
                  onClick={() => setDavShowPwd((v) => !v)}
                >
                  {davShowPwd ? '隐藏' : '显示'}
                </button>
              </div>
            </div>

            <div className="me-field">
              <label htmlFor="dav-path">远端备份文件名</label>
              <input
                id="dav-path"
                type="text"
                className="me-input"
                placeholder={DEFAULT_WEBDAV_PATH}
                value={davCfg.path}
                onChange={(e) => updateDavField('path', e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </div>

            <div className="row">
              <button
                type="button"
                className="btn small"
                style={{ marginLeft: 0 }}
                disabled={davBusy !== null || !davCfg.url.trim()}
                onClick={doTestWebDav}
              >
                {davBusy === 'test' ? '测试中…' : '测试连接'}
              </button>
              {davConfigured && (
                <button
                  type="button"
                  className="btn small danger"
                  style={{ marginLeft: 0 }}
                  disabled={davBusy !== null}
                  onClick={doClearWebDav}
                >
                  清除配置
                </button>
              )}
            </div>
          </div>
        )}

        <div className="row">
          <button
            type="button"
            className="btn primary"
            disabled={davBusy !== null || !davConfigured}
            onClick={doUploadWebDav}
          >
            <Icon name="upload" size={16} />
            {davBusy === 'upload' ? '正在上传…' : '上传同步到云端'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={davBusy !== null || !davConfigured}
            onClick={doDownloadWebDav}
          >
            <Icon name="download" size={16} />
            {davBusy === 'download' ? '正在拉取…' : '从云端拉取恢复'}
          </button>
        </div>

        {davNotice && (
          <div className={`me-status-banner ${davNotice.ok ? 'ok' : 'err'}`} role="status">
            {davNotice.text}
          </div>
        )}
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
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontWeight: 600,
                    fontSize: 14,
                  }}
                >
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
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontWeight: 600,
                    fontSize: 14,
                  }}
                >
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
              <button type="button" className="btn small danger" disabled={fontBusy} onClick={doDeleteFont}>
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
        <h3>
          <Icon name="shield" size={16} />
          关于隐私
        </h3>
        <p className="p">
          抠图和识别用的是装在本机的小模型，照片不会上传到任何服务器；所有手账、贴纸都只存在你的设备里（仅在你主动触发 WebDAV 同步时上传到你配置的私人网盘）。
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

      {pendingImport && (
        <BackupImportSheet
          file={pendingImport.file}
          sourceLabel={pendingImport.sourceLabel}
          inspection={pendingImport.inspection}
          onClose={() => setPendingImport(null)}
          onImported={handleImported}
          onExportSnapshot={exportSnapshotBlob}
        />
      )}

      {lockSheetOpen && (
        <PrivacyLockSettingsSheet
          onClose={() => setLockSheetOpen(false)}
          onChange={() => setLockCfg(getLockConfig())}
        />
      )}
    </div>
  )
}
