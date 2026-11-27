// 本地隐私锁全屏解锁浮层 & 隐私锁设置弹层
import { useCallback, useEffect, useRef, useState } from 'react'
import { hapticLight, hapticMedium } from '../lib/haptics'
import {
  disableLock,
  getLockConfig,
  setAutoLockMinutes,
  setupPin,
  verifyPin,
  type PrivacyLockConfig,
} from '../lib/privacy-lock'
import { AppLogo } from './Logo'
import { Sheet, toast } from './common'
import { Icon } from './icons'
import './lock-screen.css'

export const AUTO_LOCK_OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 0, label: '立即' },
  { minutes: 1, label: '1 分钟' },
  { minutes: 5, label: '5 分钟' },
  { minutes: 15, label: '15 分钟' },
]

export function formatAutoLockLabel(minutes: number): string {
  if (minutes <= 0) return '切回时立即锁定'
  return `离开 ${minutes} 分钟后锁定`
}

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

function PinDots({
  length,
  filled,
  shaking,
}: {
  length: number
  filled: number
  shaking: boolean
}) {
  return (
    <div className={`lock-dots${shaking ? ' shake' : ''}`} aria-live="polite" aria-label={`已输入 ${filled} / ${length} 位密码`}>
      {Array.from({ length }, (_, idx) => (
        <span
          key={idx}
          className={`lock-dot${idx < filled ? ' filled' : ''}${shaking && idx < filled ? ' error' : ''}`}
        />
      ))}
    </div>
  )
}

function NumericKeypad({
  onDigit,
  onBackspace,
  onClear,
  disabled,
  compact,
}: {
  onDigit: (d: string) => void
  onBackspace: () => void
  onClear: () => void
  disabled?: boolean
  compact?: boolean
}) {
  return (
    <div className={`lock-keypad${compact ? ' compact' : ''}`}>
      {KEYPAD_DIGITS.map((d) => (
        <button
          key={d}
          type="button"
          className="lock-key"
          disabled={disabled}
          onClick={() => {
            hapticLight()
            onDigit(d)
          }}
        >
          {d}
        </button>
      ))}
      <button
        type="button"
        className="lock-key aux"
        disabled={disabled}
        onClick={() => {
          hapticLight()
          onClear()
        }}
      >
        清空
      </button>
      <button
        type="button"
        className="lock-key"
        disabled={disabled}
        onClick={() => {
          hapticLight()
          onDigit('0')
        }}
      >
        0
      </button>
      <button
        type="button"
        className="lock-key aux"
        aria-label="退格"
        disabled={disabled}
        onClick={() => {
          hapticLight()
          onBackspace()
        }}
      >
        退格
      </button>
    </div>
  )
}

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [cfg] = useState<PrivacyLockConfig>(() => getLockConfig())
  const pinLen = cfg.pinLength === 6 ? 6 : 4
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [shaking, setShaking] = useState(false)
  const [checking, setChecking] = useState(false)
  const [attempts, setAttempts] = useState(0)
  const pinRef = useRef('')
  const checkingRef = useRef(false)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    }
  }, [])

  const submitPin = useCallback(
    async (candidate: string) => {
      checkingRef.current = true
      setChecking(true)
      try {
        const ok = await verifyPin(candidate)
        if (ok) {
          hapticMedium()
          onUnlock()
          return
        }
        const nextAttempts = attempts + 1
        setAttempts(nextAttempts)
        setShaking(true)
        setError(nextAttempts >= 5 ? '多次密码错误，请仔细回想您设置的数字密码' : '密码不对，请再试一次')
        if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
        resetTimerRef.current = setTimeout(() => {
          setShaking(false)
          pinRef.current = ''
          setPin('')
          checkingRef.current = false
          setChecking(false)
        }, 420)
      } catch {
        setError('校验失败，请重试')
        pinRef.current = ''
        setPin('')
        checkingRef.current = false
        setChecking(false)
      }
    },
    [attempts, onUnlock],
  )

  const handleDigit = useCallback(
    (d: string) => {
      if (checkingRef.current) return
      if (pinRef.current.length >= pinLen) return
      setError('')
      const next = pinRef.current + d
      pinRef.current = next
      setPin(next)
      if (next.length === pinLen) {
        void submitPin(next)
      }
    },
    [pinLen, submitPin],
  )

  const handleBackspace = useCallback(() => {
    if (checkingRef.current) return
    setError('')
    const next = pinRef.current.slice(0, -1)
    pinRef.current = next
    setPin(next)
  }, [])

  const handleClear = useCallback(() => {
    if (checkingRef.current) return
    setError('')
    pinRef.current = ''
    setPin('')
  }, [])

  // 桌面/外接键盘支持数字输入（捕获阶段拦截，防止底层已挂载的阅读器等监听 Escape/方向键）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault()
        e.stopImmediatePropagation()
        handleDigit(e.key)
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        e.stopImmediatePropagation()
        handleBackspace()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        handleClear()
      } else {
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [handleDigit, handleBackspace, handleClear])

  return (
    <div className="lock-screen" role="dialog" aria-modal="true" aria-label="拾光隐私锁">
      <div className="lock-screen-inner">
        <div className="lock-brand">
          <AppLogo size={54} variant="badge" />
          <h2 className="lock-title">拾光已锁定</h2>
          <p className="lock-subtitle">请输入 {pinLen} 位手账密码继续</p>
        </div>

        <PinDots length={pinLen} filled={pin.length} shaking={shaking} />

        <div className="lock-error-msg" role="alert">
          {error}
        </div>

        <NumericKeypad
          onDigit={handleDigit}
          onBackspace={handleBackspace}
          onClear={handleClear}
          disabled={checking}
        />
      </div>
    </div>
  )
}

type SettingsFlow =
  | 'overview'
  | 'setup-new'
  | 'setup-confirm'
  | 'change-verify'
  | 'change-new'
  | 'change-confirm'
  | 'disable-verify'

export function PrivacyLockSettingsSheet({
  onClose,
  onChange,
}: {
  onClose: () => void
  onChange?: () => void
}) {
  const [cfg, setCfg] = useState<PrivacyLockConfig>(() => getLockConfig())
  const [flow, setFlow] = useState<SettingsFlow>(() => (getLockConfig().enabled ? 'overview' : 'setup-new'))
  const [pinLen, setPinLen] = useState<4 | 6>(() => (getLockConfig().pinLength === 6 ? 6 : 4))
  const [autoLockMins, setAutoLockMins] = useState<number>(() => getLockConfig().autoLockMinutes)
  const [pin, setPin] = useState('')
  const [firstPin, setFirstPin] = useState('')
  const [error, setError] = useState('')
  const [shaking, setShaking] = useState(false)
  const [busy, setBusy] = useState(false)
  const mismatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (mismatchTimerRef.current) clearTimeout(mismatchTimerRef.current)
    }
  }, [])

  const currentExpectedLen =
    flow === 'change-verify' || flow === 'disable-verify' ? (cfg.pinLength === 6 ? 6 : 4) : pinLen

  const triggerMismatch = (msg: string) => {
    setError(msg)
    setShaking(true)
    if (mismatchTimerRef.current) clearTimeout(mismatchTimerRef.current)
    mismatchTimerRef.current = setTimeout(() => {
      setShaking(false)
      setPin('')
      setBusy(false)
    }, 380)
  }

  const handleCompletePin = async (entered: string) => {
    setBusy(true)
    try {
      if (flow === 'setup-new') {
        setFirstPin(entered)
        setPin('')
        setError('')
        setFlow('setup-confirm')
        setBusy(false)
        return
      }

      if (flow === 'setup-confirm') {
        if (entered !== firstPin) {
          triggerMismatch('两次输入的密码不一致，请重新确认')
          return
        }
        const next = await setupPin(entered, autoLockMins)
        setCfg(next)
        hapticMedium()
        toast('隐私锁已开启')
        onChange?.()
        onClose()
        return
      }

      if (flow === 'change-verify') {
        const ok = await verifyPin(entered)
        if (!ok) {
          triggerMismatch('当前密码不正确')
          return
        }
        setPin('')
        setError('')
        setFlow('change-new')
        setBusy(false)
        return
      }

      if (flow === 'change-new') {
        setFirstPin(entered)
        setPin('')
        setError('')
        setFlow('change-confirm')
        setBusy(false)
        return
      }

      if (flow === 'change-confirm') {
        if (entered !== firstPin) {
          triggerMismatch('两次输入的新密码不一致，请重新确认')
          return
        }
        const next = await setupPin(entered, autoLockMins)
        setCfg(next)
        hapticMedium()
        toast('手账密码已更新')
        onChange?.()
        setPin('')
        setFirstPin('')
        setFlow('overview')
        setBusy(false)
        return
      }

      if (flow === 'disable-verify') {
        const ok = await disableLock(entered)
        if (!ok) {
          triggerMismatch('密码不正确，无法关闭隐私锁')
          return
        }
        setCfg(getLockConfig())
        hapticMedium()
        toast('已关闭隐私锁')
        onChange?.()
        onClose()
      }
    } catch (err) {
      triggerMismatch(err instanceof Error ? err.message : '操作失败，请重试')
    }
  }

  const handleDigit = (d: string) => {
    if (busy) return
    setError('')
    if (pin.length >= currentExpectedLen) return
    const next = pin + d
    setPin(next)
    if (next.length === currentExpectedLen) {
      void handleCompletePin(next)
    }
  }

  const handleSelectTimeout = (mins: number) => {
    setAutoLockMins(mins)
    if (cfg.enabled) {
      const next = setAutoLockMinutes(mins)
      setCfg(next)
      onChange?.()
      toast(mins <= 0 ? '已设为切回前台立即锁定' : `已设为离开 ${mins} 分钟后锁定`)
    }
  }

  const promptTitle = (() => {
    switch (flow) {
      case 'setup-new':
        return `请设置 ${pinLen} 位数字密码`
      case 'setup-confirm':
        return '请再次输入以确认密码'
      case 'change-verify':
        return '请先验证当前密码'
      case 'change-new':
        return `请输入新的 ${pinLen} 位密码`
      case 'change-confirm':
        return '请再次输入新密码'
      case 'disable-verify':
        return '输入当前密码以关闭隐私锁'
      default:
        return ''
    }
  })()

  return (
    <Sheet title="隐私锁设置" onClose={onClose}>
      <div className="lock-sheet-body">
        {flow === 'overview' && cfg.enabled ? (
          <>
            <div className="lock-sheet-status">
              <div>
                <strong>隐私锁已开启</strong>
                <p>
                  {cfg.pinLength === 6 ? '6 位' : '4 位'}数字密码 · {formatAutoLockLabel(cfg.autoLockMinutes)}
                </p>
              </div>
              <span className="ver-pill">保护中</span>
            </div>

            <div>
              <div className="lock-sheet-label">切回前台自动锁定</div>
              <div className="lock-seg-row" role="radiogroup" aria-label="自动锁定时间">
                {AUTO_LOCK_OPTIONS.map((opt) => (
                  <button
                    key={opt.minutes}
                    type="button"
                    role="radio"
                    aria-checked={autoLockMins === opt.minutes}
                    className={`lock-seg-btn${autoLockMins === opt.minutes ? ' active' : ''}`}
                    onClick={() => handleSelectTimeout(opt.minutes)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="lock-sheet-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setPin('')
                  setFirstPin('')
                  setError('')
                  setFlow('change-verify')
                }}
              >
                <Icon name="edit" size={15} />
                修改数字密码
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  setPin('')
                  setError('')
                  setFlow('disable-verify')
                }}
              >
                <Icon name="shield" size={15} />
                关闭隐私锁
              </button>
            </div>

            <p className="hint center" style={{ marginTop: 0 }}>
              密码仅以加盐 SHA-256 哈希保存在本机，遗忘后无法找回，请妥善记住。
            </p>
          </>
        ) : (
          <>
            {(flow === 'setup-new' || flow === 'change-new') && (
              <div>
                <div className="lock-sheet-label">密码位数</div>
                <div className="lock-seg-row two" role="radiogroup" aria-label="选择密码位数">
                  {([4, 6] as const).map((len) => (
                    <button
                      key={len}
                      type="button"
                      role="radio"
                      aria-checked={pinLen === len}
                      className={`lock-seg-btn${pinLen === len ? ' active' : ''}`}
                      onClick={() => {
                        setPinLen(len)
                        setPin('')
                        setError('')
                      }}
                    >
                      {len} 位数字
                    </button>
                  ))}
                </div>
              </div>
            )}

            {flow === 'setup-new' && (
              <div>
                <div className="lock-sheet-label">自动锁定时间</div>
                <div className="lock-seg-row" role="radiogroup" aria-label="自动锁定时间">
                  {AUTO_LOCK_OPTIONS.map((opt) => (
                    <button
                      key={opt.minutes}
                      type="button"
                      role="radio"
                      aria-checked={autoLockMins === opt.minutes}
                      className={`lock-seg-btn${autoLockMins === opt.minutes ? ' active' : ''}`}
                      onClick={() => handleSelectTimeout(opt.minutes)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="lock-pin-stage">
              <div className="lock-pin-prompt">{promptTitle}</div>
              {(flow === 'setup-confirm' || flow === 'change-confirm') && (
                <div className="lock-pin-sub">确认无误后将立即生效</div>
              )}

              <PinDots length={currentExpectedLen} filled={pin.length} shaking={shaking} />

              <div className="lock-error-msg" role="alert">
                {error}
              </div>

              <NumericKeypad
                compact
                disabled={busy}
                onDigit={handleDigit}
                onBackspace={() => {
                  if (busy) return
                  setError('')
                  setPin((prev) => prev.slice(0, -1))
                }}
                onClear={() => {
                  if (busy) return
                  setError('')
                  setPin('')
                }}
              />
            </div>

            {(flow === 'setup-confirm' ||
              flow === 'change-verify' ||
              flow === 'change-new' ||
              flow === 'change-confirm' ||
              flow === 'disable-verify') && (
              <div className="sheet-actions">
                <button
                  type="button"
                  className="btn small"
                  style={{ marginLeft: 0 }}
                  onClick={() => {
                    setPin('')
                    setFirstPin('')
                    setError('')
                    if (flow === 'setup-confirm') setFlow('setup-new')
                    else if (flow === 'change-confirm') setFlow('change-new')
                    else setFlow('overview')
                  }}
                >
                  返回上一步
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  )
}
