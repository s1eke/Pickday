import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_WEBDAV_PATH,
  checkRemoteBackupMeta,
  clearWebDavConfig,
  downloadBackupFromWebDav,
  loadWebDavConfig,
  saveWebDavConfig,
  testWebDavConnection,
  uploadBackupToWebDav,
  type WebDavConfig,
} from '../src/lib/webdav'

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
  }
}

describe('webdav client', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    if (originalLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc)
    } else {
      delete (globalThis as Record<string, unknown>).localStorage
    }
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('persists, trims, defaults, and clears WebDAV configuration', () => {
    expect(loadWebDavConfig()).toEqual({
      url: '',
      username: '',
      password: '',
      path: DEFAULT_WEBDAV_PATH,
    })

    saveWebDavConfig({
      url: '  https://dav.example.com/pickday/  ',
      username: '  拾光用户  ',
      password: '  keep-spaces  ',
      path: '   ',
      lastSyncAt: 1700000123456.7,
    })

    expect(loadWebDavConfig()).toEqual({
      url: 'https://dav.example.com/pickday/',
      username: '拾光用户',
      password: '  keep-spaces  ',
      path: DEFAULT_WEBDAV_PATH,
      lastSyncAt: 1700000123456,
    })

    clearWebDavConfig()
    expect(loadWebDavConfig().url).toBe('')
  })

  it('encodes UTF-8 Basic Auth credentials safely without btoa Latin1 failures', async () => {
    let seenAuth = ''
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>
      seenAuth = headers?.Authorization ?? ''
      return new Response('', { status: 207 })
    })
    globalThis.fetch = mockFetch as unknown as typeof fetch

    const cfg: WebDavConfig = {
      url: 'https://dav.jianguoyun.com/dav/Pickday',
      username: '拾光小助手',
      password: '密码!@#☕',
      path: 'backup.zip',
    }

    const res = await testWebDavConnection(cfg)
    expect(res.ok).toBe(true)
    expect(res.status).toBe(207)
    expect(seenAuth.startsWith('Basic ')).toBe(true)

    const decoded = Buffer.from(seenAuth.slice('Basic '.length), 'base64').toString('utf8')
    expect(decoded).toBe('拾光小助手:密码!@#☕')
  })

  it('handles connection test validation, OPTIONS fallback, 401 error, and network/CORS errors', async () => {
    expect((await testWebDavConnection({ url: '', username: '', password: '', path: '' })).message).toContain(
      '请先填写 WebDAV 服务器地址',
    )
    expect((await testWebDavConnection({ url: 'ftp://dav.test', username: '', password: '', path: '' })).message).toContain(
      'https://',
    )

    const baseCfg: WebDavConfig = {
      url: 'https://dav.example.com/folder',
      username: 'u',
      password: 'p',
      path: 'pickday.zip',
    }

    // 404 on PROPFIND -> falls back to OPTIONS 200
    const methods: string[] = []
    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method ?? '')
      if (init?.method === 'PROPFIND') return new Response('', { status: 404 })
      return new Response('', { status: 200 })
    }) as unknown as typeof fetch

    const optOk = await testWebDavConnection(baseCfg)
    expect(optOk.ok).toBe(true)
    expect(methods).toEqual(['PROPFIND', 'OPTIONS'])

    // 401 surfaces clear Chinese app-password hint
    globalThis.fetch = vi.fn(async () => new Response('', { status: 401 })) as unknown as typeof fetch
    const authErr = await testWebDavConnection(baseCfg)
    expect(authErr.ok).toBe(false)
    expect(authErr.status).toBe(401)
    expect(authErr.message).toContain('应用密码')

    // CORS / TypeError surfaces clear Chinese network message
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    const netErr = await testWebDavConnection(baseCfg)
    expect(netErr.ok).toBe(false)
    expect(netErr.message).toContain('跨域')
  })

  it('uploads backup via MKCOL + PUT and persists lastSyncAt', async () => {
    const calls: { method: string; url: string }[] = []
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ method: init?.method ?? '', url: String(url) })
      if (init?.method === 'MKCOL') return new Response('', { status: 405 }) // already exists
      return new Response('', { status: 201 })
    }) as unknown as typeof fetch

    const cfg: WebDavConfig = {
      url: 'https://dav.example.com/root',
      username: 'alice',
      password: 'secret',
      path: '2026/我的备份.zip',
    }
    const zipBlob = new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], { type: 'application/zip' })

    const res = await uploadBackupToWebDav(cfg, zipBlob)
    expect(res.ok).toBe(true)
    expect(res.bytes).toBe(4)
    expect(res.url).toBe('https://dav.example.com/root/2026/%E6%88%91%E7%9A%84%E5%A4%87%E4%BB%BD.zip')
    expect(calls.map((c) => c.method)).toEqual(['MKCOL', 'MKCOL', 'PUT'])
    expect(loadWebDavConfig().lastSyncAt).toBe(res.syncedAt)

    // 507 insufficient storage throws Chinese error
    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'MKCOL') return new Response('', { status: 201 })
      return new Response('', { status: 507 })
    }) as unknown as typeof fetch
    await expect(uploadBackupToWebDav(cfg, zipBlob)).rejects.toThrow(/存储空间不足/)
  })

  it('downloads backup Blob, maps 404 cleanly, and parses HEAD / PROPFIND remote metadata', async () => {
    const cfg: WebDavConfig = {
      url: 'https://dav.example.com/root',
      username: 'alice',
      password: 'secret',
      path: 'pickday-backup.zip',
    }

    // Successful download
    globalThis.fetch = vi.fn(
      async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'Content-Type': 'application/zip' } }),
    ) as unknown as typeof fetch
    const downloaded = await downloadBackupFromWebDav(cfg)
    expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]))

    // 404 friendly message
    globalThis.fetch = vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch
    await expect(downloadBackupFromWebDav(cfg)).rejects.toThrow(/还没有找到拾光备份文件/)

    // HEAD 200 metadata
    const lastMod = 'Wed, 06 May 2026 12:00:00 GMT'
    globalThis.fetch = vi.fn(
      async () =>
        new Response('', {
          status: 200,
          headers: {
            'Last-Modified': lastMod,
            'Content-Length': '2048',
            ETag: '"abc-123"',
          },
        }),
    ) as unknown as typeof fetch
    const metaHead = await checkRemoteBackupMeta(cfg)
    expect(metaHead).toEqual({
      exists: true,
      lastModified: Date.parse(lastMod),
      size: 2048,
      etag: 'abc-123',
    })

    // HEAD 405 -> PROPFIND XML fallback
    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'HEAD') return new Response('', { status: 405 })
      return new Response(
        `<d:multistatus><d:response><d:propstat><d:prop>
          <d:getlastmodified>${lastMod}</d:getlastmodified>
          <d:getcontentlength>4096</d:getcontentlength>
          <d:getetag>"xyz-9"</d:getetag>
        </d:prop></d:propstat></d:response></d:multistatus>`,
        { status: 207 },
      )
    }) as unknown as typeof fetch
    const metaProp = await checkRemoteBackupMeta(cfg)
    expect(metaProp).toEqual({
      exists: true,
      lastModified: Date.parse(lastMod),
      size: 4096,
      etag: 'xyz-9',
    })
  })
})
