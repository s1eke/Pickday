// Android EdgeOne 增量热更新客户端：
// - 封装原生 PickdayOta Capacitor 插件（Web / PWA 端自动降级为空操作）
// - 启动后确认当前版本就绪（取消回滚看门狗），空闲时静默检查并拉取增量差异文件
// - 下载并校验完成后通过全局响应式状态通知浮层提示条与「关于拾光」页面，点击「立即重启生效」先落盘手账再热切换
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { useEffect, useState } from 'react'
import { isAndroidNative } from './native-extras'
import { whenSaved } from './saver'
import { OTA_ORIGIN } from './version'

export type OtaDecision =
  | 'up_to_date'
  | 'update_available'
  | 'staged_ready'
  | 'needs_native_update'
  | 'skipped_failed_release'

export interface OtaStatus {
  nativeVersionCode: number
  nativeVersionName: string
  builtInVersion: string
  builtInBundleHash: string
  isOtaActive: boolean
  runningReleaseId: string
  runningVersion: string
  runningBundleHash: string
  stagedReleaseId: string
  stagedVersion: string
  stagedBundleHash: string
  lastRolledBackReleaseId: string
  lastUpdatedAt: number
}

export interface OtaCheckResult {
  decision: OtaDecision
  remoteVersion: string
  remoteReleaseId: string
  remoteBundleHash: string
  minNativeVersionCode: number
  nativeVersionCode: number
  downloadFiles: number
  downloadBytes: number
  reusedFiles: number
  reusedBytes: number
  totalFiles: number
  totalBytes: number
}

export interface OtaDownloadResult {
  status: 'ready' | 'up_to_date' | 'needs_native_update' | 'skipped_failed'
  releaseId?: string
  version?: string
  remoteVersion?: string
  remoteReleaseId?: string
  downloadFiles?: number
  downloadBytes?: number
  reusedFiles?: number
  reusedBytes?: number
  minNativeVersionCode?: number
  nativeVersionCode?: number
}

export interface OtaProgress {
  phase: 'preparing' | 'downloading' | 'ready' | string
  completedFiles: number
  totalFiles: number
  downloadedBytes: number
  totalDownloadBytes: number
  percent: number
}

export type OtaPhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'ready'
  | 'applying'
  | 'up_to_date'
  | 'needs_native_update'
  | 'error'

export interface OtaUiState {
  supported: boolean
  status: OtaStatus | null
  phase: OtaPhase
  remoteVersion: string | null
  remoteReleaseId: string | null
  downloadFiles: number
  downloadBytes: number
  progress: OtaProgress | null
  bannerDismissed: boolean
  error: string | null
  lastCheckedAt: number | null
}

interface PickdayOtaPlugin {
  getStatus(): Promise<OtaStatus>
  checkUpdate(options?: { origin?: string; force?: boolean }): Promise<OtaCheckResult>
  downloadUpdate(options?: { origin?: string; force?: boolean }): Promise<OtaDownloadResult>
  applyUpdate(): Promise<{ applied: boolean; releaseId: string; version: string }>
  notifyReady(): Promise<OtaStatus>
  resetToBuiltIn(): Promise<{ reset: boolean }>
  addListener(eventName: 'otaProgress', listenerFunc: (ev: OtaProgress) => void): Promise<PluginListenerHandle>
}

const PickdayOta = registerPlugin<PickdayOtaPlugin>('PickdayOta')

const AUTO_CHECK_COOLDOWN_MS = 30 * 60 * 1000

export function normalizeOtaOrigin(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '')
  if (trimmed.startsWith('https://') && trimmed.length > 'https://'.length) {
    return trimmed
  }
  return 'https://updates.invalid'
}

export function formatOtaBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 1 : 2)} MB`
  }
  if (bytes >= 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  }
  return `${Math.round(bytes)} B`
}

export function formatOtaError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  if (!raw) return '检查更新失败，请稍后重试'
  if (raw.includes('update_already_in_progress')) return '正在后台下载更新，请稍候'
  if (raw.includes('manifest_http_404')) return '线上尚未生成热更新清单，请稍后再试'
  if (raw.includes('manifest_http_')) return '更新服务暂不可用，请稍后重试'
  if (raw.includes('manifest_invalid')) return '热更新清单格式校验未通过'
  if (raw.includes('file_sha256_mismatch') || raw.includes('file_size_mismatch')) {
    return '更新文件校验未通过，已放弃本次更新'
  }
  if (raw.includes('no_staged_update')) return '暂无已就绪的热更新包'
  if (/Unable to resolve host|Failed to connect|timeout|SocketTimeout|UnknownHost/i.test(raw)) {
    return '网络连接失败，请检查网络后重试'
  }
  return '检查或下载更新失败，请稍后重试'
}

const listeners = new Set<() => void>()
let readyNotified = false
let inflightCheck: Promise<OtaUiState> | null = null

let state: OtaUiState = {
  supported: isAndroidNative(),
  status: null,
  phase: 'idle',
  remoteVersion: null,
  remoteReleaseId: null,
  downloadFiles: 0,
  downloadBytes: 0,
  progress: null,
  bannerDismissed: false,
  error: null,
  lastCheckedAt: null,
}

function setState(patch: Partial<OtaUiState>) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

export function getOtaSnapshot(): OtaUiState {
  return state
}

export function subscribeOtaState(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function useOtaUpdater(): OtaUiState {
  const [snap, setSnap] = useState<OtaUiState>(() => getOtaSnapshot())
  useEffect(() => {
    setSnap(getOtaSnapshot())
    return subscribeOtaState(() => setSnap(getOtaSnapshot()))
  }, [])
  return snap
}

export function dismissOtaBanner(): void {
  setState({ bannerDismissed: true })
}

/** 启动完成后立刻通知原生层：当前版本渲染正常，取消回滚看门狗 */
export async function notifyOtaReady(): Promise<OtaStatus | null> {
  if (!isAndroidNative()) return null
  if (readyNotified && state.status) return state.status
  readyNotified = true
  try {
    const status = await PickdayOta.notifyReady()
    const hasStaged = Boolean(status.stagedReleaseId && status.stagedVersion)
    setState({
      supported: true,
      status,
      ...(hasStaged && state.phase !== 'applying'
        ? {
            phase: 'ready',
            remoteVersion: status.stagedVersion,
            remoteReleaseId: status.stagedReleaseId,
          }
        : {}),
    })
    return status
  } catch (err) {
    readyNotified = false
    console.warn('[ota] notifyReady failed', err)
    return null
  }
}

export async function refreshOtaStatus(): Promise<OtaStatus | null> {
  if (!isAndroidNative()) return null
  try {
    const status = await PickdayOta.getStatus()
    setState({ supported: true, status })
    return status
  } catch {
    return null
  }
}

/**
 * 检查 EdgeOne 热更新清单，发现可用新版本后自动按文件增量下载并校验。
 * - `silent: true`：用于启动/回前台自动检查，离线或网络异常时静默忽略，不打扰用户；
 * - `silent: false`：用于用户手动点击「检查更新」，完整展示进度与结果反馈。
 */
export async function checkAndDownloadOta(options?: {
  silent?: boolean
  force?: boolean
}): Promise<OtaUiState> {
  if (!isAndroidNative()) return state
  if (state.phase === 'applying') return state
  if (inflightCheck) return inflightCheck

  const silent = options?.silent ?? false
  const force = options?.force ?? !silent
  const origin = normalizeOtaOrigin(OTA_ORIGIN)

  if (silent && state.lastCheckedAt && Date.now() - state.lastCheckedAt < AUTO_CHECK_COOLDOWN_MS) {
    return state
  }

  const run = (async (): Promise<OtaUiState> => {
    let progressHandle: PluginListenerHandle | null = null
    try {
      setState({
        supported: true,
        phase: 'checking',
        error: null,
        progress: null,
      })

      const check = await PickdayOta.checkUpdate({ origin, force })
      const now = Date.now()

      if (check.decision === 'up_to_date') {
        const status = await refreshOtaStatus()
        setState({
          status: status ?? state.status,
          phase: 'up_to_date',
          remoteVersion: check.remoteVersion,
          remoteReleaseId: check.remoteReleaseId,
          downloadFiles: 0,
          downloadBytes: 0,
          progress: null,
          error: null,
          lastCheckedAt: now,
        })
        return state
      }

      if (check.decision === 'needs_native_update') {
        setState({
          phase: 'needs_native_update',
          remoteVersion: check.remoteVersion,
          remoteReleaseId: check.remoteReleaseId,
          downloadFiles: 0,
          downloadBytes: 0,
          progress: null,
          error: null,
          lastCheckedAt: now,
        })
        return state
      }

      if (check.decision === 'skipped_failed_release') {
        setState({
          phase: 'idle',
          remoteVersion: check.remoteVersion,
          remoteReleaseId: check.remoteReleaseId,
          progress: null,
          error: silent ? null : '该版本上次启动未通过安全校验，已自动跳过',
          lastCheckedAt: now,
        })
        return state
      }

      if (check.decision === 'staged_ready') {
        const status = await refreshOtaStatus()
        setState({
          status: status ?? state.status,
          phase: 'ready',
          remoteVersion: check.remoteVersion,
          remoteReleaseId: check.remoteReleaseId,
          downloadFiles: 0,
          downloadBytes: 0,
          progress: null,
          bannerDismissed: silent ? state.bannerDismissed : false,
          error: null,
          lastCheckedAt: now,
        })
        return state
      }

      // decision === 'update_available' -> 增量下载变化文件
      setState({
        phase: 'downloading',
        remoteVersion: check.remoteVersion,
        remoteReleaseId: check.remoteReleaseId,
        downloadFiles: check.downloadFiles,
        downloadBytes: check.downloadBytes,
        progress: {
          phase: 'preparing',
          completedFiles: 0,
          totalFiles: check.totalFiles,
          downloadedBytes: 0,
          totalDownloadBytes: check.downloadBytes,
          percent: 0,
        },
        error: null,
        lastCheckedAt: now,
      })

      progressHandle = await PickdayOta.addListener('otaProgress', (ev) => {
        setState({ progress: ev })
      })

      const dl = await PickdayOta.downloadUpdate({ origin, force })
      const status = await refreshOtaStatus()

      if (dl.status === 'ready') {
        setState({
          status: status ?? state.status,
          phase: 'ready',
          remoteVersion: dl.version ?? check.remoteVersion,
          remoteReleaseId: dl.releaseId ?? check.remoteReleaseId,
          downloadFiles: dl.downloadFiles ?? check.downloadFiles,
          downloadBytes: dl.downloadBytes ?? check.downloadBytes,
          progress: null,
          bannerDismissed: false,
          error: null,
          lastCheckedAt: Date.now(),
        })
      } else if (dl.status === 'needs_native_update') {
        setState({
          status: status ?? state.status,
          phase: 'needs_native_update',
          remoteVersion: dl.remoteVersion ?? check.remoteVersion,
          progress: null,
          error: null,
        })
      } else {
        setState({
          status: status ?? state.status,
          phase: 'up_to_date',
          progress: null,
          error: null,
        })
      }
      return state
    } catch (err) {
      if (silent) {
        // 离线或弱网静默检查失败，不弹错也不覆盖已就绪状态
        setState({
          phase: state.status?.stagedReleaseId ? 'ready' : 'idle',
          progress: null,
          error: null,
        })
      } else {
        setState({
          phase: 'error',
          progress: null,
          error: formatOtaError(err),
        })
      }
      return state
    } finally {
      await progressHandle?.remove().catch(() => undefined)
      inflightCheck = null
    }
  })()

  inflightCheck = run
  return run
}

/** 先确保未保存的手账落盘，再切换 Capacitor serverBasePath 并立即重载到新版本 */
export async function applyOtaNow(): Promise<boolean> {
  if (!isAndroidNative()) return false
  if (state.phase === 'applying') return false
  setState({ phase: 'applying', error: null })
  try {
    await whenSaved()
    await PickdayOta.applyUpdate()
    return true
  } catch (err) {
    setState({
      phase: state.status?.stagedReleaseId ? 'ready' : 'error',
      error: formatOtaError(err),
    })
    return false
  }
}

/** 恢复使用 APK 内置版本（应急排查入口） */
export async function resetOtaToBuiltIn(): Promise<boolean> {
  if (!isAndroidNative()) return false
  try {
    await whenSaved()
    await PickdayOta.resetToBuiltIn()
    return true
  } catch {
    return false
  }
}
