// 返回键栈：打开的弹层登记一个「关掉自己」的回调，按系统返回键时先关最上面那个
import { useEffect, useRef } from 'react'

const stack: { fn: () => void }[] = []

/** 当前返回键栈深度 */
export function backStackSize(): number {
  return stack.length
}

/** 有弹层就关掉最上面的一个并返回 true；没有则返回 false，由调用方决定怎么后退 */
export function handleBack(): boolean {
  const top = stack[stack.length - 1]
  if (!top) return false
  top.fn()
  return true
}

/** 组件挂载期间接管返回键 */
export function useBack(fn: () => void) {
  const latest = useRef(fn)
  latest.current = fn
  useEffect(() => {
    const entry = { fn: () => latest.current() }
    stack.push(entry)
    return () => {
      const i = stack.indexOf(entry)
      if (i >= 0) stack.splice(i, 1)
    }
  }, [])
}
