// 我的：精简清爽的分组设置列表，点选每项打开对应的底部弹层（零功能删减，视觉减负）
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { COMMENT_PERSONAS, getCommentPersona, setCommentPersona, type CommentPersona } from '../ai/comment'
import { warmup } from '../ai/client'
import { isBuiltinId } from '../lib/builtins'
import { dateKey } from '../lib/dates'
import {
  FONT_EXPECTED_BYTES,
  deleteCachedFont,
  downloadCachedFont,
  formatFontBytes,
  getFontCacheState,
  setFontEnabled,
  setFontScope,
  type FontCacheState,
  type FontDownloadProgress,
  type FontScope,
} from '../lib/font-cache'
import { getReminderConfig, type ReminderConfig } from '../lib/native-extras'
import {
  applyOtaNow,
  checkAndDownloadOta,
  formatOtaBytes,
  useOtaUpdater,
} from '../lib/ota-updater'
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
import { BellIcon, ReminderSettingsPanel, formatReminderTime } from './ReminderCard'
import { Sheet, toast } from './common'
import { CountUp } from './fx'
import { Icon } from './icons'
import './me-extra.css'

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000

type ActiveSheet = 'persona' | 'font' | 'reminder' | 'backup' | 'webdav' | 'install' | 'about' | null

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
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null)
  const [busy, setBusy] = useState(false)
  const [modelState, setModelState] = useState<'idle' | 'loading' | 'ready'>('idle')
  const fileRef = useRef<HTMLInputElement>(null)
  const fontAbortRef = useRef<AbortController | null>(null)

  // 评语语气
  const [persona, setPersona] = useState<CommentPersona>(() => getCommentPersona())

  // 每日提醒状态（用于在列表行实时展示摘要）
  const [reminderCfg, setReminderCfg] = useState<ReminderConfig>({ enabled: false, hour: 21, minute: 0 })

  // 离线手写字体包
  const [fontState, setFontState] = useState<FontCacheState>({
    cached: false,
    enabled: false,
    loaded: false,
    scope: 'global',
    source: 'none',
    bytes: 0,
  })
  const [fontDownloading, setFontDownloading] = useState(false)
  const [fontBusy, setFontBusy] = useState(false)
  const [fontProgress, setFontProgress] = useState<FontDownloadProgress | null>(null)
  const [fontError, setFontError] = useState<string | null>(null)

  // 存储与备份
  const [storageInfo, setStorageInfo] = useState<{ usage: number; quota: number } | null>(null)
  const [lastBackupAt, setLastBackupAtState] = useState<number | null>(() => getLastBackupAt())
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

  // Android EdgeOne 增量热更新
  const ota = useOtaUpdater()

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
    Promise.all([getFontCacheState(), getReminderConfig()]).then(([fState, remCfg]) => {
      if (!alive) return
      setFontState(fState)
      setReminderCfg(remCfg)
    })
    refreshStorageEstimate()
    return () => {
      alive = false
      fontAbortRef.current?.abort()
    }
  }, [refreshStorageEstimate])

  useEffect(() => {
    refreshStorageEstimate()
  }, [pages.length, library.length, refreshStorageEstimate])

  const userStickers = library.filter((s) => !s.builtin && !isBuiltinId(s.imgId))
  const comments = pages.reduce((n, p) => n + p.items.filter((i) => i.kind === 'sticker' && i.comment).length, 0)
  const activePersonaMeta = COMMENT_PERSONAS.find((p) => p.key === persona) ?? COMMENT_PERSONAS[0]

  const pickPersona = (next: CommentPersona) => {
    setPersona(next)
    setCommentPersona(next)
    const meta = COMMENT_PERSONAS.find((p) => p.key === next)
    if (meta) toast(`评语语气已切换为「${meta.name}」`)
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
      toast(next.scope === 'global' ? '霞鹜文楷已就绪并全局启用' : '霞鹜文楷已就绪并启用')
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
      toast(
        nextEnabled
          ? next.scope === 'global'
            ? '已全局启用霞鹜文楷手写字体'
            : '已启用霞鹜文楷（仅手账内容）'
          : '已恢复系统默认字体',
      )
    } catch {
      toast('切换字体状态失败')
    } finally {
      setFontBusy(false)
    }
  }

  const doChangeFontScope = (nextScope: FontScope) => {
    if (fontDownloading || fontBusy || nextScope === fontState.scope) return
    setFontScope(nextScope)
    setFontState((prev) => ({ ...prev, scope: nextScope }))
    toast(nextScope === 'global' ? '字体已设为全局生效（整个应用与手账）' : '字体已设为仅手账内容生效')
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
      setActiveSheet(null)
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
      setActiveSheet(null)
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

  const doCheckOta = async () => {
    const res = await checkAndDownloadOta({ silent: false, force: true })
    if (res.phase === 'up_to_date') {
      toast('当前已是最新版本')
    } else if (res.phase === 'ready') {
      toast(`新版本 v${res.remoteVersion ?? ''} 已就绪，可立即重启生效`)
    } else if (res.phase === 'needs_native_update') {
      toast('发现含原生更新的新版本，请安装新版 APK')
    } else if (res.error) {
      toast(res.error)
    }
  }

  const storagePercent =
    storageInfo && storageInfo.quota > 0 ? Math.min(100, (storageInfo.usage / storageInfo.quota) * 100) : 0
  const needsBackupReminder =
    pages.length >= 3 && (lastBackupAt === null || Date.now() - lastBackupAt > FOURTEEN_DAYS_MS)
  const backupReminderText = lastBackupAt === null ? '建议备份' : '超 14 天未备份'
  const davConfigured = Boolean(davCfg.url.trim())
  const totalOrphans = gcScan ? gcScan.orphanImageIds.length + gcScan.orphanThumbDates.length : 0
  const showInstallRow = !isNative && !isStandalone()

  // 各设置行的简洁实时状态文案
  const fontRowValue = fontDownloading && fontProgress
    ? `下载中 ${fontProgress.percent}%`
    : fontState.cached
      ? fontState.enabled
        ? fontState.scope === 'global'
          ? '霞鹜文楷 · 全局'
          : '霞鹜文楷 · 手账'
        : '系统默认'
      : '未下载'

  const reminderRowValue = reminderCfg.enabled
    ? `每天 ${formatReminderTime(reminderCfg.hour, reminderCfg.minute)}`
    : '未开启'

  const backupRowValue = lastBackupAt
    ? formatLastBackupTime(lastBackupAt)
    : storageInfo
      ? formatStorageMb(storageInfo.usage)
      : '仅存本机'

  const davRowValue = davBusy
    ? '同步中…'
    : davConfigured
      ? davCfg.lastSyncAt
        ? formatLastBackupTime(davCfg.lastSyncAt)
        : '已配置'
      : '未配置'

  return (
    <div className="home me-page">
      <header className="home-head me-head">
        <div>
          <h1>我的</h1>
          <p>慢慢记，拾起的时光会攒成厚厚一本</p>
        </div>
      </header>

      <section className="me-stats" aria-label="手账统计">
        <div className="me-stat-item">
          <b>
            <CountUp value={pages.length} />
          </b>
          <span>页手账</span>
        </div>
        <div className="me-stat-item">
          <b>
            <CountUp value={userStickers.length} />
          </b>
          <span>自制贴纸</span>
        </div>
        <div className="me-stat-item">
          <b>
            <CountUp value={comments} />
          </b>
          <span>句评语</span>
        </div>
      </section>

      {extraCards}

      {/* 组 1：手账体验 */}
      <section className="me-group" aria-label="手账体验">
        <div className="me-group-title">手账体验</div>
        <div className="me-list">
          <button type="button" className="me-row" onClick={() => setActiveSheet('persona')}>
            <span className="me-row-icon tone-coral">
              <Icon name="sparkles" size={17} />
            </span>
            <span className="me-row-title">评语语气</span>
            <span className="me-row-right">
              <span className="me-row-val">{activePersonaMeta.name}</span>
              <Icon name="chevron-right" size={16} className="me-row-chevron" />
            </span>
          </button>

          <button type="button" className="me-row" onClick={() => setActiveSheet('font')}>
            <span className="me-row-icon tone-amber">
              <Icon name="text" size={17} />
            </span>
            <span className="me-row-title">字体样式</span>
            <span className="me-row-right">
              <span className={`me-row-val${fontState.cached && fontState.enabled ? ' on' : ''}`}>{fontRowValue}</span>
              <Icon name="chevron-right" size={16} className="me-row-chevron" />
            </span>
          </button>

          {!isNative && (
            <button type="button" className="me-row" disabled={modelState !== 'idle'} onClick={async () => {
              setModelState('loading')
              try {
                await warmup()
                setModelState('ready')
                toast('本次已加载模型，离线使用取决于浏览器缓存')
              } catch {
                setModelState('idle')
                toast('模型加载失败，请检查网络后再试')
              }
            }}>
              <span className="me-row-icon tone-mint"><Icon name="download" size={17} /></span>
              <span className="me-row-title">提前加载抠图与识别</span>
              <span className="me-row-right">{modelState === 'idle' ? '约 53 MB' : modelState === 'ready' ? '已就绪' : '加载中…'}</span>
            </button>
          )}

          <button type="button" className="me-row" onClick={() => setActiveSheet('reminder')}>
            <span className="me-row-icon tone-mint">
              <BellIcon size={17} />
            </span>
            <span className="me-row-title">每日提醒</span>
            <span className="me-row-right">
              <span className={`me-row-val${reminderCfg.enabled ? ' on' : ''}`}>{reminderRowValue}</span>
              <Icon name="chevron-right" size={16} className="me-row-chevron" />
            </span>
          </button>
        </div>
      </section>

      {/* 组 2：隐私与数据 */}
      <section className="me-group" aria-label="隐私与数据">
        <div className="me-group-title">隐私与数据</div>
        <div className="me-list">
          <button type="button" className="me-row" onClick={() => setLockSheetOpen(true)}>
            <span className="me-row-icon tone-plum">
              <Icon name="shield" size={17} />
            </span>
            <span className="me-row-title">隐私锁</span>
            <span className="me-row-right">
              <span className={`me-row-val${lockCfg.enabled ? ' on' : ''}`}>
                {lockCfg.enabled ? '已开启' : '未开启'}
              </span>
              <Icon name="chevron-right" size={16} className="me-row-chevron" />
            </span>
          </button>

          <button type="button" className="me-row" onClick={() => setActiveSheet('backup')}>
            <span className="me-row-icon tone-coral">
              <Icon name="archive" size={17} />
            </span>
            <span className="me-row-title">备份与存储</span>
            <span className="me-row-right">
              {needsBackupReminder ? (
                <span className="me-row-alert">
                  <span className="me-row-alert-dot" aria-hidden="true" />
                  {backupReminderText}
                </span>
              ) : (
                <span className="me-row-val">{backupRowValue}</span>
              )}
              <Icon name="chevron-right" size={16} className="me-row-chevron" />
            </span>
          </button>

          <button type="button" className="me-row" onClick={() => setActiveSheet('webdav')}>
            <span className="me-row-icon tone-mint">
              <Icon name="upload" size={17} />
            </span>
            <span className="me-row-title">云端同步</span>
            <span className="me-row-right">
              <span className={`me-row-val${davConfigured ? ' on' : ''}`}>{davRowValue}</span>
              <Icon name="chevron-right" size={16} className="me-row-chevron" />
            </span>
          </button>
        </div>
      </section>

      {/* 组 3：应用与关于 */}
      <section className="me-group" aria-label={showInstallRow ? '应用与关于' : '关于'}>
        <div className="me-group-title">{showInstallRow ? '应用与关于' : '关于'}</div>
        <div className="me-list">
          {showInstallRow && (
            <button type="button" className="me-row" onClick={() => setActiveSheet('install')}>
              <span className="me-row-icon tone-amber">
                <Icon name="smartphone" size={17} />
              </span>
              <span className="me-row-title">安装到桌面</span>
              <span className="me-row-right">
                <span className="me-row-val">{canPromptInstall() ? '一键安装' : '查看指引'}</span>
                <Icon name="chevron-right" size={16} className="me-row-chevron" />
              </span>
            </button>
          )}

          <button type="button" className="me-row" onClick={() => setActiveSheet('about')}>
            <span className="me-row-icon tone-logo">
              <AppLogo size={30} variant="badge" />
            </span>
            <span className="me-row-title">关于拾光</span>
            <span className="me-row-right">
              {ota.supported && (ota.phase === 'ready' || ota.phase === 'needs_native_update') ? (
                <span className="me-row-alert">
                  <span className="me-row-alert-dot" aria-hidden="true" />
                  {ota.phase === 'ready' ? '新版本就绪' : '需更新 APK'}
                </span>
              ) : (
                <span className="me-row-val mono">v{APP_VERSION}</span>
              )}
              <Icon name="chevron-right" size={16} className="me-row-chevron" />
            </span>
          </button>
        </div>
      </section>

      {/* 隐藏的本地备份导入文件选择器，保持常驻避免弹层切换丢失 */}
      <input
        ref={fileRef}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => doSelectImportFile(e.target.files?.[0])}
      />

      {/* 弹层 1：评语语气 */}
      {activeSheet === 'persona' && (
        <Sheet title="评语语气" onClose={() => setActiveSheet(null)}>
          <div className="me-sheet-body">
            <p className="me-sheet-desc">
              拍照自动写评语、换一句与「今日小结」默认使用的语气风格，也可在拍照确认页随时切换。
            </p>
            <div role="radiogroup" aria-label="选择评语语气包" className="me-persona-grid">
              {COMMENT_PERSONAS.map((item) => {
                const active = item.key === persona
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`bi-radio-card${active ? ' active' : ''}`}
                    onClick={() => pickPersona(item.key)}
                  >
                    <div className="bi-radio-top">
                      <span>{item.name}</span>
                      {active && <Icon name="check" size={14} />}
                    </div>
                    <div className="bi-radio-desc">{item.desc}</div>
                  </button>
                )
              })}
            </div>
          </div>
        </Sheet>
      )}

      {/* 弹层 2：字体样式（全局生效） */}
      {activeSheet === 'font' && (
        <Sheet title="字体样式" onClose={() => setActiveSheet(null)}>
          <div className="me-sheet-body">
            <p className="me-sheet-desc">
              {fontState.cached
                ? fontState.enabled
                  ? fontState.scope === 'global'
                    ? '已全局启用「霞鹜文楷」：整个应用的界面文字、手账标签、评语与导出图片均已生效。'
                    : '当前仅对手账内容生效：应用界面保持系统默认字体，手账标签、评语与导出图片使用「霞鹜文楷」。'
                  : '「霞鹜文楷」已缓存在本机，开启后默认应用于整个应用界面、手账与导出图片。'
                : '按需下载开源手写体「霞鹜文楷屏幕版」（常用字子集约 2.1 MB），一次缓存、永久离线。启用后默认应用于整个应用界面、手账标签、评语与导出图片。'}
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
                    <div className="me-font-switch-title">
                      {fontState.enabled ? '已启用霞鹜文楷手写字体' : '启用霞鹜文楷手写字体'}
                    </div>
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

                {fontState.enabled && (
                  <>
                    <div className="me-scope-box">
                      <span className="me-scope-label">应用范围</span>
                      <div className="me-scope-seg" role="radiogroup" aria-label="选择手写字体生效范围">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={fontState.scope === 'global'}
                          className={`me-scope-btn${fontState.scope === 'global' ? ' on' : ''}`}
                          onClick={() => doChangeFontScope('global')}
                        >
                          <strong>全局生效</strong>
                          <span>整个应用与手账</span>
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={fontState.scope === 'journal'}
                          className={`me-scope-btn${fontState.scope === 'journal' ? ' on' : ''}`}
                          onClick={() => doChangeFontScope('journal')}
                        >
                          <strong>仅手账内容</strong>
                          <span>标签、评语与导出</span>
                        </button>
                      </div>
                    </div>

                    <div className="me-font-preview">
                      <span className="me-font-preview-tag">字体预览</span>
                      慢慢记，把今天的微光折进手账纸里。
                    </div>
                  </>
                )}

                <div className="me-cache-foot">
                  <span className="hint">已离线缓存（{formatFontBytes(fontState.bytes || FONT_EXPECTED_BYTES)}）</span>
                  <button type="button" className="btn small danger" disabled={fontBusy} onClick={doDeleteFont}>
                    <Icon name="trash" size={14} />
                    清理字体缓存
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                className="btn primary"
                style={{ width: '100%' }}
                disabled={fontDownloading || fontBusy}
                onClick={doDownloadFont}
              >
                <Icon name="download" size={16} />
                下载霞鹜文楷字体包（约 {formatFontBytes(FONT_EXPECTED_BYTES)}）
              </button>
            )}

            {fontError && <p className="hint me-error-hint">{fontError}</p>}
          </div>
        </Sheet>
      )}

      {/* 弹层 3：每日提醒 */}
      {activeSheet === 'reminder' && (
        <Sheet title="每日提醒" onClose={() => setActiveSheet(null)}>
          <ReminderSettingsPanel initialConfig={reminderCfg} onConfigChange={setReminderCfg} />
        </Sheet>
      )}

      {/* 弹层 4：备份与存储 */}
      {activeSheet === 'backup' && (
        <Sheet title="备份与存储" onClose={() => setActiveSheet(null)}>
          <div className="me-sheet-body">
            <p className="me-sheet-desc">
              换手机或清理数据前，请先备份。ZIP 和 WebDAV 备份包括你选择保留的编辑素材（含照片背景和蒙版）。未完成的草稿仅存在本机。
            </p>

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
                上次备份：<strong>{formatLastBackupTime(lastBackupAt)}</strong>
              </span>
              {needsBackupReminder && <span className="me-remind-pill">{backupReminderText}</span>}
            </div>

            <div className="me-sheet-actions">
              <button type="button" className="btn primary" disabled={busy} onClick={doExport}>
                <Icon name="download" size={16} />
                导出备份 (.zip)
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
                <Icon name="upload" size={16} />
                从备份恢复
              </button>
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
          </div>
        </Sheet>
      )}

      {/* 弹层 5：云端同步 (WebDAV) */}
      {activeSheet === 'webdav' && (
        <Sheet title="云端同步（WebDAV）" onClose={() => setActiveSheet(null)}>
          <div className="me-sheet-body">
            <p className="me-sheet-desc">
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
                  云端：<strong>{formatStorageMb(remoteMeta.size)}</strong>
                </span>
              )}
              <button
                type="button"
                className="me-collapse-btn"
                aria-expanded={davExpanded}
                onClick={() => setDavExpanded((v) => !v)}
              >
                {davExpanded ? '收起配置' : davConfigured ? '编辑配置' : '配置服务'}
              </button>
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

            <div className="me-sheet-actions">
              <button
                type="button"
                className="btn primary"
                disabled={davBusy !== null || !davConfigured}
                onClick={doUploadWebDav}
              >
                <Icon name="upload" size={16} />
                {davBusy === 'upload' ? '正在上传…' : '上传同步'}
              </button>
              <button
                type="button"
                className="btn"
                disabled={davBusy !== null || !davConfigured}
                onClick={doDownloadWebDav}
              >
                <Icon name="download" size={16} />
                {davBusy === 'download' ? '正在拉取…' : '拉取恢复'}
              </button>
            </div>

            {davNotice && (
              <div className={`me-status-banner ${davNotice.ok ? 'ok' : 'err'}`} role="status">
                {davNotice.text}
              </div>
            )}
          </div>
        </Sheet>
      )}

      {/* 弹层 6：安装到桌面 */}
      {activeSheet === 'install' && (
        <Sheet title="安装到桌面" onClose={() => setActiveSheet(null)}>
          <div className="me-sheet-body">
            {isStandalone() ? (
              <p className="me-sheet-desc inline-status">
                <Icon name="check-circle" size={16} />
                <span>已经安装好啦，现在就是以 App 的方式在运行。</span>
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
                <p className="me-sheet-desc">安装后可以从桌面直接打开，全屏体验、离线也能用。</p>
                <button
                  type="button"
                  className="btn primary"
                  style={{ width: '100%' }}
                  onClick={() => {
                    void promptInstall()
                    setActiveSheet(null)
                  }}
                >
                  <Icon name="smartphone" size={16} />
                  立即安装到桌面
                </button>
              </>
            ) : (
              <p className="me-sheet-desc">
                在浏览器菜单里选择 <b>安装应用</b> 或 <b>添加到主屏幕</b>。iPhone / iPad 请用 Safari 打开后，点分享 →
                添加到主屏幕。
              </p>
            )}
          </div>
        </Sheet>
      )}

      {/* 弹层 8：关于拾光 */}
      {activeSheet === 'about' && (
        <Sheet title="关于拾光" onClose={() => setActiveSheet(null)}>
          <div className="me-sheet-body">
            <div className="me-about-hero">
              <AppLogo size={52} variant="badge" className="brand-card-logo" />
              <div className="brand-card-body">
                <div className="brand-card-top">
                  <strong>拾光</strong>
                  <span className="ver-pill">v{APP_VERSION}</span>
                </div>
                <p>拍照抠图做贴纸 · 自动配评语的日常手账</p>
              </div>
            </div>

            <div className="me-about-box">
              <div className="me-about-box-title">
                <Icon name="shield" size={15} />
                <span>纯本地与隐私</span>
              </div>
              <p>
                照片在本机抠图和识别。草稿暂存原照片，收好或舍弃后移除草稿。若选择保留编辑素材，压缩照片和蒙版会随贴纸保存在本机，也会进入备份。只有主动上传 WebDAV 备份才会将它们发送到你配置的网盘。
              </p>
            </div>

            {lockCfg.enabled && (
              <p className="hint" style={{ marginTop: 0 }}>
                隐私锁已开启（{lockCfg.pinLength === 6 ? '6 位' : '4 位'}密码 · {formatAutoLockLabel(lockCfg.autoLockMinutes)}）
              </p>
            )}

            {!isNative && isStandalone() && (
              <p className="me-sheet-desc inline-status">
                <Icon name="check-circle" size={16} />
                <span>当前正以独立应用模式离线运行</span>
              </p>
            )}

            {ota.supported && (
              <div className="me-ota-box">
                <div className="me-ota-head">
                  <div className="me-about-box-title">
                    <Icon name="sparkles" size={15} />
                    <span>在线热更新</span>
                  </div>
                  <span className="me-ota-badge">
                    {ota.status?.isOtaActive ? '热更新版' : 'APK 内置版'}
                  </span>
                </div>

                <p className="me-ota-desc">
                  通过 EdgeOne 按文件增量同步界面与功能更新，大体积离线 AI 模型自动本地复用，重启后不丢手账数据。
                </p>

                {ota.phase === 'downloading' && ota.progress && (
                  <div className="me-progress-box">
                    <div className="me-progress-top">
                      <span>
                        正在增量下载（{ota.progress.completedFiles}/{ota.progress.totalFiles}）
                      </span>
                      <strong>{ota.progress.percent}%</strong>
                    </div>
                    <div className="me-progress-track">
                      <div
                        className="me-progress-fill"
                        style={{ width: `${Math.max(4, ota.progress.percent)}%` }}
                      />
                    </div>
                    <div className="me-progress-foot">
                      <span>
                        {formatOtaBytes(ota.progress.downloadedBytes)} /{' '}
                        {formatOtaBytes(ota.progress.totalDownloadBytes)}
                      </span>
                      <span>SHA-256 校验中</span>
                    </div>
                  </div>
                )}

                {ota.phase === 'ready' || ota.phase === 'applying' ? (
                  <div className="me-ota-ready">
                    <div className="me-ota-ready-text">
                      新版本 <strong>v{ota.remoteVersion}</strong> 已在本地校验就绪
                      {ota.downloadBytes > 0 ? `（本次增量 ${formatOtaBytes(ota.downloadBytes)}）` : ''}
                    </div>
                    <button
                      type="button"
                      className="btn primary"
                      style={{ width: '100%' }}
                      disabled={ota.phase === 'applying'}
                      onClick={() => void applyOtaNow()}
                    >
                      {ota.phase === 'applying' ? '正在重启生效…' : '立即重启生效'}
                    </button>
                  </div>
                ) : ota.phase === 'needs_native_update' ? (
                  <div className="me-status-banner err" role="status">
                    发现新版本 v{ota.remoteVersion}，包含原生能力升级，请下载安装新版 APK。
                  </div>
                ) : (
                  <div className="me-ota-foot">
                    <span className="hint" style={{ margin: 0 }}>
                      {ota.phase === 'up_to_date'
                        ? '当前已是最新版本'
                        : ota.error
                          ? ota.error
                          : ota.status?.lastRolledBackReleaseId
                            ? '上次热更新启动异常，已自动回退保护'
                            : '点击可手动检查线上新版本'}
                    </span>
                    <button
                      type="button"
                      className="btn small"
                      style={{ marginLeft: 0 }}
                      disabled={ota.phase === 'checking' || ota.phase === 'downloading'}
                      onClick={() => void doCheckOta()}
                    >
                      {ota.phase === 'checking'
                        ? '检查中…'
                        : ota.phase === 'downloading'
                          ? '下载中…'
                          : '检查热更新'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {isNative && (
              <div className="me-widget-tip">
                <strong>桌面小组件：</strong>
                长按手机桌面空白处 → 添加小组件 → 选择「拾光」，即可在桌面查看今日记录与连续天数。
              </div>
            )}
          </div>
        </Sheet>
      )}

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
