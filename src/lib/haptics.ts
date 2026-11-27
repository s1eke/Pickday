// 轻量级触觉反馈封装：安全调用 navigator.vibrate，并尊重系统减弱动态效果偏好

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function vibrate(pattern: number | number[]): void {
  if (prefersReducedMotion()) return
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
  try {
    navigator.vibrate(pattern)
  } catch {
    // 部分浏览器或权限策略下忽略触觉异常
  }
}

/** 轻触反馈：撤销/重做、按钮切换 */
export function hapticLight(): void {
  vibrate(8)
}

/** 中等反馈：贴纸落地、评语贴页 */
export function hapticMedium(): void {
  vibrate(16)
}

/** 磁吸卡位反馈：居中或 90° 角度吸附锁定 */
export function hapticSnap(): void {
  vibrate(11)
}
