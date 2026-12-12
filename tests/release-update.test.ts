import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveUpdateRepository } from '../scripts/update-config'
import { readRelease } from '../src/lib/release-update'
import pkg from '../package.json'

const native = vi.hoisted(() => ({
  android: vi.fn(() => true),
  info: vi.fn(async () => ({ build: '2000' })),
  get: vi.fn(),
}))
vi.mock('../src/lib/native-extras', () => ({ isAndroidNative: native.android }))
vi.mock('@capacitor/app', () => ({ App: { getInfo: native.info } }))
vi.mock('@capacitor/core', () => ({ CapacitorHttp: { get: native.get } }))

const repo = 'example/My-Fork'
const payload = {
  tag_name: 'v0.10.1', prerelease: false, draft: false, body: '改善离线体验',
  html_url: 'https://untrusted.invalid',
  assets: [
    { name: 'pickday-v0.10.1.apk', size: 100, state: 'uploaded', browser_download_url: 'https://untrusted.invalid' },
  ],
}

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

async function loadClient(repository: string) {
  vi.resetModules()
  vi.stubGlobal('__UPDATE_REPOSITORY__', repository)
  return import('../src/lib/release-update')
}

describe('update channels', () => {
  it('defaults to offline, even on GitHub and with an obsolete origin variable', () => {
    expect(resolveUpdateRepository(pkg.updates, {
      GITHUB_REPOSITORY: repo,
      PICKDAY_UPDATE_REPOSITORY: repo,
      PICKDAY_OTA_ORIGIN: 'https://unused.invalid',
    })).toBe('')
    expect(resolveUpdateRepository({ provider: 'github', repository: repo }, {
      PICKDAY_UPDATE_PROVIDER: 'offline',
    })).toBe('')
  })

  it('can opt into a fork’s own releases at build time', () => {
    expect(resolveUpdateRepository(pkg.updates, {
      PICKDAY_UPDATE_PROVIDER: 'github', PICKDAY_UPDATE_REPOSITORY: repo,
    })).toBe(repo)
    expect(() => resolveUpdateRepository({ provider: 'custom' }, {})).toThrow()
  })

  it.each(['', 'org', 'https://example.com/path', 'org/../evil', 'org/..', 'org/name#x', 'org/repo?q', 'org/%2f'])(
    'rejects invalid release sources (%s)', (repository) => {
      expect(() => resolveUpdateRepository({ provider: 'github', repository }, {})).toThrow()
    },
  )

  it('never contacts GitHub on offline Android or Web, even if the check function is called', async () => {
    const offline = await loadClient('')
    expect((await offline.checkForRelease()).phase).toBe('idle')
    native.android.mockReturnValue(false)
    const web = await loadClient(repo)
    expect((await web.checkForRelease()).phase).toBe('idle')
    expect(native.info).not.toHaveBeenCalled()
    expect(native.get).not.toHaveBeenCalled()
  })

  it('contacts only the configured repository when asked and never fetches the APK', async () => {
    const android = await loadClient(repo)
    expect(native.get).not.toHaveBeenCalled()
    native.get.mockResolvedValue({ status: 200, data: payload })
    const result = await android.checkForRelease()
    expect(native.get).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      url: 'https://api.github.com/repos/example/My-Fork/releases/latest',
      disableRedirects: true,
    }))
    expect(native.info).toHaveBeenCalledOnce()
    expect(result).toMatchObject({
      phase: 'available',
      release: {
        tag: 'v0.10.1',
        notes: '改善离线体验',
        url: 'https://github.com/example/My-Fork/releases/tag/v0.10.1',
        apkUrl: 'https://github.com/example/My-Fork/releases/download/v0.10.1/pickday-v0.10.1.apk',
      },
    })
  })

  it('treats no public releases, rate limits and network errors separately from a current APK', async () => {
    const android = await loadClient(repo)
    native.get.mockResolvedValueOnce({ status: 404 })
    expect(await android.checkForRelease()).toMatchObject({ phase: 'unavailable', release: null })
    for (const status of [403, 429, 500]) {
      native.get.mockResolvedValueOnce({ status })
      expect(await android.checkForRelease()).toMatchObject({ phase: 'error', release: null })
    }
    native.get.mockRejectedValueOnce(new Error('network'))
    expect((await android.checkForRelease()).phase).toBe('error')
  })
})

describe('release metadata', () => {
  it('does not offer same-version or older APKs', () => {
    for (const code of [10001, 10002, 1000000]) {
      expect(readRelease(repo, code, payload)).toMatchObject({ phase: 'current', release: { apkUrl: null } })
    }
  })

  it('keeps notes but no download link if the exact release asset is missing or incomplete', () => {
    for (const assets of [[], [{ ...payload.assets[0], name: 'debug.apk' }],
      [{ ...payload.assets[0], state: 'starter' }], [{ ...payload.assets[0], size: 0 }]]) {
      expect(readRelease(repo, 2000, { ...payload, assets })).toMatchObject({
        phase: 'unavailable', release: { apkUrl: null, notes: payload.body },
      })
    }
  })

  it('rejects malformed, draft and prerelease responses', () => {
    for (const tag_name of ['v0.2.0-rc.1', 'v1.1000.1', 'v01.2.0', 'v1.0.0/other', 'v9999.0.0']) {
      expect(readRelease(repo, 2000, { ...payload, tag_name }).phase).toBe('error')
    }
    for (const data of [null, {}, { ...payload, draft: true }, { ...payload, prerelease: true }]) {
      expect(readRelease(repo, 2000, data).phase).toBe('error')
    }
    expect(readRelease(repo, NaN, payload).phase).toBe('error')
  })
})
