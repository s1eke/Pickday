// 纯前端 WebDAV 云端同步客户端（支持坚果云 / Nextcloud / 自建 NAS）

export const WEBDAV_STORAGE_KEY = 'pickday:webdav-config'
export const DEFAULT_WEBDAV_PATH = 'pickday-backup.zip'

export interface WebDavConfig {
  url: string
  username: string
  password: string
  path: string
  lastSyncAt?: number
}

export interface WebDavTestResult {
  ok: boolean
  message: string
  status?: number
}

export interface RemoteBackupMeta {
  exists: boolean
  lastModified?: number
  size?: number
  etag?: string
}

const DEFAULT_CONFIG: WebDavConfig = {
  url: '',
  username: '',
  password: '',
  path: DEFAULT_WEBDAV_PATH,
}

export function loadWebDavConfig(): WebDavConfig {
  try {
    const raw = globalThis.localStorage?.getItem(WEBDAV_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_CONFIG }
    const parsed = JSON.parse(raw) as Partial<WebDavConfig>
    return {
      url: typeof parsed.url === 'string' ? parsed.url : '',
      username: typeof parsed.username === 'string' ? parsed.username : '',
      password: typeof parsed.password === 'string' ? parsed.password : '',
      path: typeof parsed.path === 'string' && parsed.path.trim() ? parsed.path.trim() : DEFAULT_WEBDAV_PATH,
      lastSyncAt:
        typeof parsed.lastSyncAt === 'number' && Number.isFinite(parsed.lastSyncAt) && parsed.lastSyncAt > 0
          ? parsed.lastSyncAt
          : undefined,
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export function saveWebDavConfig(cfg: WebDavConfig): void {
  try {
    const normalized: WebDavConfig = {
      url: cfg.url.trim(),
      username: cfg.username.trim(),
      password: cfg.password,
      path: cfg.path.trim() || DEFAULT_WEBDAV_PATH,
      ...(cfg.lastSyncAt && Number.isFinite(cfg.lastSyncAt) ? { lastSyncAt: Math.floor(cfg.lastSyncAt) } : {}),
    }
    globalThis.localStorage?.setItem(WEBDAV_STORAGE_KEY, JSON.stringify(normalized))
  } catch {
    /* 隐私模式或存储受限时忽略 */
  }
}

export function clearWebDavConfig(): void {
  try {
    globalThis.localStorage?.removeItem(WEBDAV_STORAGE_KEY)
  } catch {
    /* 忽略 */
  }
}

/** UTF-8 安全的 Basic Auth 编码，避免中文用户名或特殊密码触发 btoa 异常 */
function encodeBasicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function buildAuthHeaders(cfg: WebDavConfig, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra }
  if (cfg.username || cfg.password) {
    headers['Authorization'] = `Basic ${encodeBasicAuth(cfg.username, cfg.password)}`
  }
  return headers
}

function validateAndResolveUrls(cfg: WebDavConfig): {
  baseDirUrl: string
  fileUrl: string
  parentDirUrl: string
} {
  const rawBase = cfg.url.trim()
  if (!rawBase) {
    throw new Error('请先填写 WebDAV 服务器地址')
  }
  if (!/^https?:\/\//i.test(rawBase)) {
    throw new Error('WebDAV 地址需要以 https:// 或 http:// 开头')
  }

  let parsedBase: URL
  try {
    parsedBase = new URL(rawBase)
  } catch {
    throw new Error('WebDAV 服务器地址格式无效')
  }

  const baseNoSlash = parsedBase.toString().replace(/\/+$/, '')
  const rawPath = (cfg.path || DEFAULT_WEBDAV_PATH).trim().replace(/^\/+/, '')
  const normalizedPath = !rawPath
    ? DEFAULT_WEBDAV_PATH
    : rawPath.endsWith('/')
      ? `${rawPath}${DEFAULT_WEBDAV_PATH}`
      : rawPath

  const encodedSegments = normalizedPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(decodeSafe(seg)))

  const fileUrl = `${baseNoSlash}/${encodedSegments.join('/')}`
  const lastSlash = fileUrl.lastIndexOf('/')
  const parentDirUrl = lastSlash > 0 ? fileUrl.slice(0, lastSlash + 1) : `${baseNoSlash}/`
  const baseDirUrl = `${baseNoSlash}/`

  return { baseDirUrl, fileUrl, parentDirUrl }
}

function decodeSafe(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function describeHttpError(status: number, action: string): string {
  switch (status) {
    case 401:
      return `${action}失败（401）：账号或应用密码错误，坚果云请使用「应用密码」而非登录密码`
    case 403:
      return `${action}失败（403）：没有权限访问该目录，请检查目录路径与授权`
    case 404:
      return `${action}失败（404）：远端路径或备份文件不存在`
    case 405:
      return `${action}失败（405）：服务器不支持该 WebDAV 方法，请检查地址是否为 WebDAV 入口`
    case 409:
      return `${action}失败（409）：父目录不存在，请先在网盘中创建上级目录`
    case 413:
      return `${action}失败（413）：备份文件超出服务器单文件大小限制`
    case 507:
      return `${action}失败（507）：云端存储空间不足`
    default:
      return `${action}失败（HTTP ${status}），请稍后重试`
  }
}

function describeNetworkError(err: unknown, action: string): string {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return `${action}超时，请检查网络连接或服务器响应速度`
  }
  const raw = err instanceof Error ? err.message : ''
  if (/failed to fetch|networkerror|load failed|cors/i.test(raw) || err instanceof TypeError) {
    return `${action}失败：无法连接到服务器。浏览器 PWA 模式下，坚果云等 WebDAV 服务可能拦截跨域（CORS）请求；建议使用 Android 安装包，或在自建 NAS / Nextcloud 中允许本域名跨域。`
  }
  return raw || `${action}失败，请检查网络与 WebDAV 配置`
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  action: string,
): Promise<Response> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    return await fetch(url, {
      ...init,
      mode: 'cors',
      credentials: 'omit',
      signal: ac.signal,
    })
  } catch (err) {
    throw new Error(describeNetworkError(err, action))
  } finally {
    clearTimeout(timer)
  }
}

async function ensureParentDirectories(cfg: WebDavConfig, baseDirUrl: string, parentDirUrl: string): Promise<void> {
  // 依次尝试对基础目录与子目录发 MKCOL（已存在通常返回 405/301，直接忽略）
  const targets = new Set<string>()
  targets.add(baseDirUrl)
  if (parentDirUrl !== baseDirUrl && parentDirUrl.startsWith(baseDirUrl)) {
    const rel = parentDirUrl.slice(baseDirUrl.length).replace(/\/+$/, '')
    let acc = baseDirUrl
    for (const seg of rel.split('/').filter(Boolean)) {
      acc += `${seg}/`
      targets.add(acc)
    }
  } else {
    targets.add(parentDirUrl)
  }

  for (const dirUrl of targets) {
    try {
      const res = await fetchWithTimeout(
        dirUrl,
        {
          method: 'MKCOL',
          headers: buildAuthHeaders(cfg),
        },
        15_000,
        '创建远端目录',
      )
      // 401/403 明确是凭证或权限错误，直接抛出
      if (res.status === 401 || res.status === 403) {
        throw new Error(describeHttpError(res.status, '访问远端目录'))
      }
    } catch (err) {
      if (err instanceof Error && /(401|403|超时|跨域)/.test(err.message)) {
        throw err
      }
      /* 其他情况 best-effort 忽略，由后续 PUT 决定是否成功 */
    }
  }
}

/** 测试 WebDAV 连接与账号权限（PROPFIND Depth:0，必要时回退 OPTIONS） */
export async function testWebDavConnection(cfg: WebDavConfig): Promise<WebDavTestResult> {
  let urls: ReturnType<typeof validateAndResolveUrls>
  try {
    urls = validateAndResolveUrls(cfg)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '配置无效' }
  }

  try {
    const res = await fetchWithTimeout(
      urls.baseDirUrl,
      {
        method: 'PROPFIND',
        headers: buildAuthHeaders(cfg, { Depth: '0' }),
      },
      15_000,
      '测试连接',
    )

    if (res.status === 200 || res.status === 204 || res.status === 207) {
      return { ok: true, status: res.status, message: 'WebDAV 连接成功，账号与目录均可访问' }
    }

    if (res.status === 404) {
      // 目标子目录尚未创建时，尝试用 OPTIONS 或上级目录验证账号凭证
      const optRes = await fetchWithTimeout(
        urls.baseDirUrl,
        {
          method: 'OPTIONS',
          headers: buildAuthHeaders(cfg),
        },
        15_000,
        '测试连接',
      )
      if (optRes.status === 200 || optRes.status === 204) {
        return { ok: true, status: optRes.status, message: '连接成功（目标目录尚未创建，首次上传时会自动建立）' }
      }
      if (optRes.status === 401 || optRes.status === 403) {
        return { ok: false, status: optRes.status, message: describeHttpError(optRes.status, '测试连接') }
      }
      return { ok: false, status: 404, message: '远端目录不存在（404），请确认地址或先在网盘中新建该文件夹' }
    }

    if (res.status === 405 || res.status === 501) {
      const optRes = await fetchWithTimeout(
        urls.baseDirUrl,
        {
          method: 'OPTIONS',
          headers: buildAuthHeaders(cfg),
        },
        15_000,
        '测试连接',
      )
      if (optRes.ok) {
        return { ok: true, status: optRes.status, message: 'WebDAV 连接成功' }
      }
      return { ok: false, status: optRes.status, message: describeHttpError(optRes.status, '测试连接') }
    }

    return { ok: false, status: res.status, message: describeHttpError(res.status, '测试连接') }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : '测试连接失败',
    }
  }
}

/** 上传 ZIP 备份到 WebDAV（自动 best-effort 创建父目录并 PUT 写入） */
export async function uploadBackupToWebDav(
  cfg: WebDavConfig,
  zipBlob: Blob,
): Promise<{ ok: true; syncedAt: number; url: string; bytes: number }> {
  const { baseDirUrl, fileUrl, parentDirUrl } = validateAndResolveUrls(cfg)

  await ensureParentDirectories(cfg, baseDirUrl, parentDirUrl)

  const res = await fetchWithTimeout(
    fileUrl,
    {
      method: 'PUT',
      headers: buildAuthHeaders(cfg, {
        'Content-Type': zipBlob.type || 'application/zip',
      }),
      body: zipBlob,
    },
    90_000,
    '上传云端备份',
  )

  if (!res.ok) {
    throw new Error(describeHttpError(res.status, '上传云端备份'))
  }

  const syncedAt = Date.now()
  saveWebDavConfig({ ...cfg, lastSyncAt: syncedAt })
  return { ok: true, syncedAt, url: fileUrl, bytes: zipBlob.size }
}

/** 从 WebDAV 拉取备份文件 Blob */
export async function downloadBackupFromWebDav(cfg: WebDavConfig): Promise<Blob> {
  const { fileUrl } = validateAndResolveUrls(cfg)

  const res = await fetchWithTimeout(
    fileUrl,
    {
      method: 'GET',
      headers: buildAuthHeaders(cfg),
    },
    90_000,
    '拉取云端备份',
  )

  if (res.status === 404) {
    throw new Error('云端还没有找到拾光备份文件，请先点击「上传同步到云端」')
  }
  if (!res.ok) {
    throw new Error(describeHttpError(res.status, '拉取云端备份'))
  }

  return res.blob()
}

function parsePropfindMeta(xml: string): { lastModified?: number; size?: number; etag?: string } {
  const lmMatch = xml.match(/<(?:[a-zA-Z0-9_-]+:)?getlastmodified[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?getlastmodified>/i)
  const lenMatch = xml.match(
    /<(?:[a-zA-Z0-9_-]+:)?getcontentlength[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?getcontentlength>/i,
  )
  const etagMatch = xml.match(/<(?:[a-zA-Z0-9_-]+:)?getetag[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?getetag>/i)

  const parsedLm = lmMatch ? Date.parse(lmMatch[1].trim()) : NaN
  const parsedLen = lenMatch ? Number(lenMatch[1].trim()) : NaN
  return {
    lastModified: Number.isFinite(parsedLm) ? parsedLm : undefined,
    size: Number.isFinite(parsedLen) && parsedLen >= 0 ? parsedLen : undefined,
    etag: etagMatch ? etagMatch[1].trim().replace(/^"|"$/g, '') : undefined,
  }
}

/** 检查远端备份文件的元信息（修改时间与大小），优先 HEAD，必要时回退 PROPFIND */
export async function checkRemoteBackupMeta(cfg: WebDavConfig): Promise<RemoteBackupMeta> {
  const { fileUrl } = validateAndResolveUrls(cfg)

  const res = await fetchWithTimeout(
    fileUrl,
    {
      method: 'HEAD',
      headers: buildAuthHeaders(cfg),
    },
    15_000,
    '查询云端备份状态',
  )

  if (res.status === 404) {
    return { exists: false }
  }

  if (res.ok) {
    const lmHeader = res.headers.get('last-modified')
    const lenHeader = res.headers.get('content-length')
    const etagHeader = res.headers.get('etag')
    const lm = lmHeader ? Date.parse(lmHeader) : NaN
    const len = lenHeader ? Number(lenHeader) : NaN
    return {
      exists: true,
      lastModified: Number.isFinite(lm) ? lm : undefined,
      size: Number.isFinite(len) && len >= 0 ? len : undefined,
      etag: etagHeader ? etagHeader.replace(/^"|"$/g, '') : undefined,
    }
  }

  if (res.status === 405 || res.status === 501) {
    const propRes = await fetchWithTimeout(
      fileUrl,
      {
        method: 'PROPFIND',
        headers: buildAuthHeaders(cfg, { Depth: '0' }),
      },
      15_000,
      '查询云端备份状态',
    )
    if (propRes.status === 404) return { exists: false }
    if (propRes.status === 200 || propRes.status === 207) {
      const xml = await propRes.text()
      return { exists: true, ...parsePropfindMeta(xml) }
    }
    throw new Error(describeHttpError(propRes.status, '查询云端备份状态'))
  }

  throw new Error(describeHttpError(res.status, '查询云端备份状态'))
}
