// 本地隐私锁：仅以加盐 SHA-256 哈希保存数字密码，绝不落盘明文

export const PRIVACY_LOCK_KEY = 'pickday:privacy-lock'

export interface PrivacyLockConfig {
  enabled: boolean
  pinHash: string
  salt: string
  autoLockMinutes: number
  biometricEnabled?: boolean
  pinLength?: number
}

const DEFAULT_LOCK_CONFIG: PrivacyLockConfig = {
  enabled: false,
  pinHash: '',
  salt: '',
  autoLockMinutes: 5,
  pinLength: 4,
}

const PIN_PATTERN = /^(\d{4}|\d{6})$/

// 标准 FIPS 180-4 SHA-256 纯 JS 回退实现（用于局域网 HTTP 调试等无 crypto.subtle 环境，结果与 WebCrypto 完全一致）
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits))
}

function sha256Fallback(data: Uint8Array): string {
  const bitLen = data.length * 8
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  const hi = Math.floor(bitLen / 0x100000000)
  const lo = bitLen >>> 0
  view.setUint32(paddedLen - 8, hi, false)
  view.setUint32(paddedLen - 4, lo, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (s0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('')
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

function generateSalt(): string {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  return bytesToHex(bytes)
}

async function hashPin(salt: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}`)
  if (globalThis.crypto?.subtle?.digest) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
      return bytesToHex(new Uint8Array(digest))
    } catch {
      /* 安全上下文受限时回退纯 JS SHA-256 */
    }
  }
  return sha256Fallback(data)
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

type LockChangeListener = (cfg: PrivacyLockConfig) => void
const lockChangeListeners = new Set<LockChangeListener>()

/** 订阅隐私锁配置变化（开启、关闭、修改密码或超时后立即通知） */
export function subscribeLockChange(listener: LockChangeListener): () => void {
  lockChangeListeners.add(listener)
  return () => {
    lockChangeListeners.delete(listener)
  }
}

function notifyLockChange(cfg: PrivacyLockConfig): void {
  for (const listener of lockChangeListeners) {
    try {
      listener(cfg)
    } catch {
      /* 单个监听回调失败不影响其余订阅者 */
    }
  }
}

function saveLockConfig(cfg: PrivacyLockConfig): void {
  try {
    globalThis.localStorage?.setItem(PRIVACY_LOCK_KEY, JSON.stringify(cfg))
  } catch {
    /* 隐私模式或存储受限时忽略 */
  }
  notifyLockChange({ ...cfg })
}

export function getLockConfig(): PrivacyLockConfig {
  try {
    const raw = globalThis.localStorage?.getItem(PRIVACY_LOCK_KEY)
    if (!raw) return { ...DEFAULT_LOCK_CONFIG }
    const parsed = JSON.parse(raw) as Partial<PrivacyLockConfig>
    const enabled = Boolean(parsed.enabled && parsed.pinHash && parsed.salt)
    const autoLockMinutes =
      typeof parsed.autoLockMinutes === 'number' && Number.isFinite(parsed.autoLockMinutes) && parsed.autoLockMinutes >= 0
        ? parsed.autoLockMinutes
        : DEFAULT_LOCK_CONFIG.autoLockMinutes
    return {
      enabled,
      pinHash: typeof parsed.pinHash === 'string' ? parsed.pinHash : '',
      salt: typeof parsed.salt === 'string' ? parsed.salt : '',
      autoLockMinutes,
      biometricEnabled: typeof parsed.biometricEnabled === 'boolean' ? parsed.biometricEnabled : undefined,
      pinLength: parsed.pinLength === 6 ? 6 : 4,
    }
  } catch {
    return { ...DEFAULT_LOCK_CONFIG }
  }
}

export function isLockEnabled(): boolean {
  return getLockConfig().enabled
}

/** 设置或更新数字密码（仅支持 4 位或 6 位数字） */
export async function setupPin(pin: string, autoLockMinutes?: number): Promise<PrivacyLockConfig> {
  if (!PIN_PATTERN.test(pin)) {
    throw new Error('请输入 4 位或 6 位纯数字密码')
  }
  const current = getLockConfig()
  const salt = generateSalt()
  const pinHash = await hashPin(salt, pin)
  const mins =
    typeof autoLockMinutes === 'number' && Number.isFinite(autoLockMinutes) && autoLockMinutes >= 0
      ? Math.floor(autoLockMinutes)
      : current.autoLockMinutes

  const next: PrivacyLockConfig = {
    enabled: true,
    pinHash,
    salt,
    autoLockMinutes: mins,
    biometricEnabled: current.biometricEnabled,
    pinLength: pin.length,
  }
  saveLockConfig(next)
  return next
}

/** 校验用户输入的数字密码 */
export async function verifyPin(pin: string): Promise<boolean> {
  const cfg = getLockConfig()
  if (!cfg.enabled || !cfg.pinHash || !cfg.salt) return false
  if (!pin || !/^\d+$/.test(pin)) return false
  const candidate = await hashPin(cfg.salt, pin)
  return constantTimeEqual(candidate, cfg.pinHash)
}

/** 关闭隐私锁前必须校验当前密码，返回是否成功关闭 */
export async function disableLock(currentPin: string): Promise<boolean> {
  const ok = await verifyPin(currentPin)
  if (!ok) return false
  const current = getLockConfig()
  const next: PrivacyLockConfig = {
    enabled: false,
    pinHash: '',
    salt: '',
    autoLockMinutes: current.autoLockMinutes,
    pinLength: 4,
  }
  saveLockConfig(next)
  return true
}

/** 调整切回前台的自动锁定超时（0 表示立即锁定） */
export function setAutoLockMinutes(mins: number): PrivacyLockConfig {
  const safeMins = Number.isFinite(mins) && mins >= 0 ? Math.floor(mins) : DEFAULT_LOCK_CONFIG.autoLockMinutes
  const next: PrivacyLockConfig = {
    ...getLockConfig(),
    autoLockMinutes: safeMins,
  }
  saveLockConfig(next)
  return next
}

/** 判断应用从后台切回前台时是否应该重新锁定 */
export function shouldLockOnResume(lastActiveAt: number, now = Date.now()): boolean {
  const cfg = getLockConfig()
  if (!cfg.enabled) return false
  if (cfg.autoLockMinutes <= 0) return true
  if (!Number.isFinite(lastActiveAt) || lastActiveAt <= 0) return true
  const elapsedMs = now - lastActiveAt
  return elapsedMs >= cfg.autoLockMinutes * 60_000
}
