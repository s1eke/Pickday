import { describe, expect, it } from 'vitest'
import {
  applyOtaNow,
  checkAndDownloadOta,
  formatOtaBytes,
  formatOtaError,
  getOtaSnapshot,
  normalizeOtaOrigin,
  notifyOtaReady,
} from '../src/lib/ota-updater'

describe('src/lib/ota-updater', () => {
  it('normalizes HTTPS EdgeOne origins and falls back safely on invalid values', () => {
    expect(normalizeOtaOrigin('https://updates.invalid/')).toBe('https://updates.invalid')
    expect(normalizeOtaOrigin('  https://cdn.example.com///  ')).toBe('https://cdn.example.com')
    expect(normalizeOtaOrigin('http://insecure.example.com')).toBe('https://updates.invalid')
    expect(normalizeOtaOrigin('')).toBe('https://updates.invalid')
    expect(normalizeOtaOrigin(undefined)).toBe('https://updates.invalid')
  })

  it('formats incremental byte sizes readably', () => {
    expect(formatOtaBytes(0)).toBe('0 KB')
    expect(formatOtaBytes(512)).toBe('512 B')
    expect(formatOtaBytes(15 * 1024)).toBe('15 KB')
    expect(formatOtaBytes(1.25 * 1024 * 1024)).toBe('1.25 MB')
    expect(formatOtaBytes(14.8 * 1024 * 1024)).toBe('14.8 MB')
  })

  it('maps native OTA error codes to user-friendly Chinese messages', () => {
    expect(formatOtaError(new Error('manifest_http_404'))).toContain('清单')
    expect(formatOtaError(new Error('file_sha256_mismatch:assets/index.js'))).toContain('校验未通过')
    expect(formatOtaError(new Error('Unable to resolve host'))).toContain('网络')
    expect(formatOtaError(new Error('update_already_in_progress'))).toContain('正在后台下载')
  })

  it('behaves as a safe no-op in non-Android / Node environments', async () => {
    expect(getOtaSnapshot().supported).toBe(false)
    expect(await notifyOtaReady()).toBeNull()
    expect(await applyOtaNow()).toBe(false)
    const snap = await checkAndDownloadOta({ silent: true })
    expect(snap.phase).toBe('idle')
  })
})
