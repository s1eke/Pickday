import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requestWidgetPin } from '../src/lib/native-extras'

const { platform, requestPin, isLockEnabled } = vi.hoisted(() => ({
  platform: vi.fn(),
  requestPin: vi.fn(),
  isLockEnabled: vi.fn(),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => platform() !== 'web',
    getPlatform: platform,
  },
  registerPlugin: (name: string) => name === 'PickdayWidget' ? { requestPin } : {},
}))
vi.mock('../src/lib/privacy-lock', () => ({ isLockEnabled }))

describe('requestWidgetPin', () => {
  beforeEach(() => {
    platform.mockReturnValue('android')
    requestPin.mockReset()
    isLockEnabled.mockReturnValue(false)
  })

  it.each(['web', 'ios'])('does not contact Android from %s', async (name) => {
    platform.mockReturnValue(name)
    expect(await requestWidgetPin('desk')).toBe('manual')
    expect(requestPin).not.toHaveBeenCalled()
  })

  it('only sends the chosen provider and the current persisted lock setting', async () => {
    requestPin.mockResolvedValueOnce({ status: 'requested' }).mockResolvedValueOnce({ status: 'privacyPending' })
    expect(await requestWidgetPin('desk')).toBe('requested')
    isLockEnabled.mockReturnValue(true)
    expect(await requestWidgetPin('frame')).toBe('privacyPending')
    expect(requestPin.mock.calls).toEqual([
      [{ kind: 'desk', privacyLocked: false }],
      [{ kind: 'frame', privacyLocked: true }],
    ])
  })

  it('allows manual addition when the launcher is unsupported and privacy has been checked', async () => {
    isLockEnabled.mockReturnValue(true)
    requestPin.mockResolvedValue({ status: 'manual' })
    expect(await requestWidgetPin('frame')).toBe('manual')
  })

  it('withholds manual guidance when privacy is enabled and the bridge fails', async () => {
    requestPin.mockRejectedValueOnce(new Error('unavailable'))
    expect(await requestWidgetPin('desk')).toBe('manual')
    isLockEnabled.mockReturnValue(true)
    requestPin.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ status: 'unknown' })
    expect(await requestWidgetPin('desk')).toBe('privacyPending')
    expect(await requestWidgetPin('frame')).toBe('privacyPending')
  })
})
