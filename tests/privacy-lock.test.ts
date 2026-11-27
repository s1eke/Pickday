import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  PRIVACY_LOCK_KEY,
  disableLock,
  getLockConfig,
  isLockEnabled,
  setAutoLockMinutes,
  setupPin,
  shouldLockOnResume,
  verifyPin,
} from '../src/lib/privacy-lock'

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

describe('privacy-lock', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const originalCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto')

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
    if (originalCryptoDesc) {
      Object.defineProperty(globalThis, 'crypto', originalCryptoDesc)
    }
  })

  it('defaults to disabled and validates PIN length/format on setup', async () => {
    expect(isLockEnabled()).toBe(false)
    expect(getLockConfig().autoLockMinutes).toBe(5)

    await expect(setupPin('123')).rejects.toThrow(/4 位或 6 位/)
    await expect(setupPin('12345')).rejects.toThrow(/4 位或 6 位/)
    await expect(setupPin('12ab')).rejects.toThrow(/4 位或 6 位/)
    expect(isLockEnabled()).toBe(false)

    const cfg = await setupPin('2580', 1)
    expect(cfg.enabled).toBe(true)
    expect(cfg.pinLength).toBe(4)
    expect(cfg.autoLockMinutes).toBe(1)
    expect(cfg.pinHash).toMatch(/^[0-9a-f]{64}$/)
    expect(cfg.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(isLockEnabled()).toBe(true)

    // Plaintext PIN must never be persisted to localStorage
    const rawStored = globalThis.localStorage.getItem(PRIVACY_LOCK_KEY) ?? ''
    expect(rawStored).not.toContain('2580')
  })

  it('verifies correct/wrong PIN and requires current PIN to disableLock', async () => {
    await setupPin('135790', 5)
    expect(getLockConfig().pinLength).toBe(6)

    expect(await verifyPin('135790')).toBe(true)
    expect(await verifyPin('135791')).toBe(false)
    expect(await verifyPin('')).toBe(false)
    expect(await verifyPin('abcdef')).toBe(false)

    // Wrong PIN fails to disable lock
    expect(await disableLock('000000')).toBe(false)
    expect(isLockEnabled()).toBe(true)

    // Correct PIN disables lock and clears hash/salt
    expect(await disableLock('135790')).toBe(true)
    expect(isLockEnabled()).toBe(false)
    expect(getLockConfig().pinHash).toBe('')
    expect(getLockConfig().salt).toBe('')
    expect(await verifyPin('135790')).toBe(false)
  })

  it('pure-JS SHA-256 fallback produces byte-identical digests to WebCrypto subtle.digest', async () => {
    // 1. Setup under WebCrypto, verify under pure-JS fallback (no crypto.subtle)
    await setupPin('4826', 5)

    const cryptoNoSubtle = {
      getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto),
    }
    Object.defineProperty(globalThis, 'crypto', {
      value: cryptoNoSubtle,
      configurable: true,
      writable: true,
    })

    expect(await verifyPin('4826')).toBe(true)
    expect(await verifyPin('4827')).toBe(false)

    // 2. Setup under pure-JS fallback, verify under WebCrypto
    await setupPin('904123', 0)
    if (originalCryptoDesc) {
      Object.defineProperty(globalThis, 'crypto', originalCryptoDesc)
    }

    expect(await verifyPin('904123')).toBe(true)
    expect(await verifyPin('904124')).toBe(false)
  })

  it('evaluates shouldLockOnResume timeout accurately for immediate and delayed thresholds', async () => {
    const base = 1_700_000_000_000
    // Disabled lock never locks on resume
    expect(shouldLockOnResume(base, base + 999_999)).toBe(false)

    await setupPin('1122', 5)
    expect(shouldLockOnResume(base, base + 4 * 60_000 + 59_999)).toBe(false)
    expect(shouldLockOnResume(base, base + 5 * 60_000)).toBe(true)
    expect(shouldLockOnResume(base, base + 10 * 60_000)).toBe(true)
    expect(shouldLockOnResume(0, base)).toBe(true)

    // 0 minutes => immediate lock on any foreground resume
    setAutoLockMinutes(0)
    expect(shouldLockOnResume(base, base)).toBe(true)
    expect(shouldLockOnResume(base, base + 100)).toBe(true)
  })
})
