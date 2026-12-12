import { CapacitorHttp } from '@capacitor/core'
import { useRef, useState } from 'react'
import { isAndroidNative } from './native-extras'

interface Release {
  tag: string
  notes: string
  url: string
  apkUrl: string | null
}

interface UpdateStatus {
  phase: 'idle' | 'checking' | 'unavailable' | 'current' | 'available' | 'error'
  release: Release | null
  error: string | null
}

const idle: UpdateStatus = { phase: 'idle', release: null, error: null }
const repository = typeof __UPDATE_REPOSITORY__ === 'string' ? __UPDATE_REPOSITORY__ : ''

function failed(error: string): UpdateStatus {
  return { phase: 'error', release: null, error }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object'
}

// Match the release tags and numeric Android versionCode used by scripts/version.mjs.
function versionCode(tag: string) {
  const match = /^v(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.exec(tag)
  if (!match) return null
  const code = Number(match[1]) * 1_000_000 + Number(match[2]) * 1_000 + Number(match[3])
  return code > 2_100_000_000 ? null : Math.max(code, 1)
}

export function readRelease(repo: string, installed: number, data: unknown): UpdateStatus {
  if (!isObject(data) || typeof data.tag_name !== 'string' || data.draft !== false || data.prerelease !== false) {
    return failed('没有可用的正式版本信息。')
  }
  const tag = data.tag_name
  const code = versionCode(tag)
  if (code === null) return failed('无法识别发布版本号。')
  if (!Number.isSafeInteger(installed) || installed < 1) return failed('无法读取当前 APK 版本。')
  const newer = code > installed
  const file = `pickday-${tag}.apk`
  const hasApk = Array.isArray(data.assets) && data.assets.some(
    (asset) => isObject(asset) && asset.name === file && asset.state === 'uploaded' &&
      typeof asset.size === 'number' && asset.size > 0,
  )
  // Never open arbitrary URLs from the release body or asset metadata.
  const base = `https://github.com/${repo}/releases`
  return {
    phase: !newer ? 'current' : hasApk ? 'available' : 'unavailable',
    release: {
      tag,
      url: `${base}/tag/${tag}`,
      apkUrl: newer && hasApk ? `${base}/download/${tag}/${file}` : null,
      notes: typeof data.body === 'string' ? data.body.trim() : '',
    },
    error: null,
  }
}

// The only network entry point. Invoked exclusively by the About screen's check button.
export async function checkForRelease(): Promise<UpdateStatus> {
  if (!repository || !isAndroidNative()) return idle
  try {
    const { App } = await import('@capacitor/app')
    const installed = Number((await App.getInfo()).build)
    const response = await CapacitorHttp.get({
      url: `https://api.github.com/repos/${repository}/releases/latest`,
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Pickday-Android' },
      disableRedirects: true,
      connectTimeout: 10_000,
      readTimeout: 10_000,
      responseType: 'json',
    })
    if (response.status === 404) return { ...idle, phase: 'unavailable' }
    if (response.status === 403 || response.status === 429) return failed('GitHub 暂时限制了访问，请稍后重试。')
    if (response.status !== 200) return failed(`GitHub 请求失败（${response.status}），请稍后重试。`)
    return readRelease(repository, installed, response.data)
  } catch {
    return failed('暂时无法获取更新信息，请检查网络后重试。')
  }
}

export function useReleaseUpdate() {
  const [status, setStatus] = useState(idle)
  const checking = useRef(false)
  async function check() {
    if (checking.current || !repository || !isAndroidNative()) return
    checking.current = true
    setStatus({ ...idle, phase: 'checking' })
    try {
      setStatus(await checkForRelease())
    } finally {
      checking.current = false
    }
  }
  return { ...status, provider: repository ? 'github' : 'offline', repository, check }
}
