// 动效小工具：退场动画、数字滚动、打字机、星星迸发、跟手倾斜
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'

/** 系统开了「减少动态效果」就别折腾了 */
export const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** 给 style 里塞 CSS 变量（比如错峰入场用的 --i） */
export const cssVars = (vars: Record<string, string | number>) => vars as CSSProperties

/**
 * 先播退场动画再真正关掉：返回 [正在退场, 触发关闭]。
 * 退场期间组件被父级直接卸载的话就不再回调，避免重复关闭。
 */
export function useClosing(onClose: () => void, ms = 190): [boolean, () => void] {
  const [closing, setClosing] = useState(false)
  const latest = useRef(onClose)
  latest.current = onClose
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const close = useCallback(() => {
    if (timer.current) return
    if (reducedMotion()) return latest.current()
    setClosing(true)
    timer.current = setTimeout(() => latest.current(), ms)
  }, [ms])
  return [closing, close]
}

/** 数字从旧值滚到新值 */
export function CountUp({ value, ms = 700 }: { value: number; ms?: number }) {
  const [shown, setShown] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    const start = from.current
    if (start === value || reducedMotion()) {
      from.current = value
      setShown(value)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms)
      const cur = Math.round(start + (value - start) * (1 - Math.pow(1 - p, 3)))
      from.current = cur
      setShown(cur)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, ms])
  return <>{shown}</>
}

/** 文字变了就一个字一个字打出来（第一次显示不打）；没打出来的部分先占着位置，高度不会跳 */
export function TypeText({ text }: { text: string }) {
  const chars = Array.from(text)
  const [n, setN] = useState(chars.length)
  const first = useRef(true)
  useEffect(() => {
    const total = Array.from(text).length
    if (first.current || reducedMotion() || total === 0) {
      first.current = false
      setN(total)
      return
    }
    setN(0)
    let raf = 0
    const t0 = performance.now()
    const dur = Math.min(900, total * 38)
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / dur)
      setN(Math.ceil(total * p))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [text])
  if (n >= chars.length) return <>{text}</>
  return (
    <>
      {chars.slice(0, n).join('')}
      <span className="type-caret" />
      <span className="type-rest">{chars.slice(n).join('')}</span>
    </>
  )
}

const SPARKS = ['✨', '⭐', '✨', '💫', '✨', '🌟', '✨', '⭐']

/** 以自己所在位置为中心迸出一圈小星星，播完后由父级移除 */
export function Sparkles({
  x,
  y,
  size = 1,
  delay = 0,
}: {
  x: number | string
  y: number | string
  size?: number
  /** 等多少毫秒再迸（比如等贴纸先落稳） */
  delay?: number
}) {
  // 角度、距离在挂载时定下来，重渲染不变
  const [parts] = useState(() =>
    SPARKS.map((ch, i) => {
      const a = (i / SPARKS.length) * Math.PI * 2 + Math.random() * 0.5
      const d = (58 + Math.random() * 34) * size
      return { ch, dx: Math.cos(a) * d, dy: Math.sin(a) * d, s: 0.7 + Math.random() * 0.7, delay: delay + Math.random() * 90 }
    }),
  )
  return (
    <div className="sparkles" style={{ left: x, top: y }} aria-hidden>
      <i className="spark-ring" style={cssVars({ '--s': size, animationDelay: delay + 'ms' })} />
      {parts.map((p, i) => (
        <span
          key={i}
          style={cssVars({ '--dx': p.dx + 'px', '--dy': p.dy + 'px', '--s': p.s * size, animationDelay: p.delay + 'ms' })}
        >
          {p.ch}
        </span>
      ))}
    </div>
  )
}

/** 手指 / 鼠标在容器上划过时，把位置写成 --tx / --ty（-1 ~ 1），CSS 里拿去做 3D 倾斜和反光 */
export function useTilt(ref: RefObject<HTMLElement | null>, enabled = true) {
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled || reducedMotion()) return
    const set = (tx: number, ty: number) => {
      el.style.setProperty('--tx', tx.toFixed(3))
      el.style.setProperty('--ty', ty.toFixed(3))
    }
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      el.classList.add('tilting')
      set(
        Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1)),
        Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1)),
      )
    }
    const leave = () => {
      el.classList.remove('tilting')
      set(0, 0)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerdown', move)
    el.addEventListener('pointerleave', leave)
    el.addEventListener('pointerup', leave)
    el.addEventListener('pointercancel', leave)
    return () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerdown', move)
      el.removeEventListener('pointerleave', leave)
      el.removeEventListener('pointerup', leave)
      el.removeEventListener('pointercancel', leave)
    }
  }, [ref, enabled])
}

/** 骰子转一圈（Web Animations，不用重新挂载元素） */
export function spin(el: Element | null) {
  if (!el || !el.animate || reducedMotion()) return
  el.animate(
    [
      { transform: 'rotate(0) scale(1)' },
      { transform: 'rotate(200deg) scale(1.4)', offset: 0.5 },
      { transform: 'rotate(360deg) scale(1)' },
    ],
    { duration: 480, easing: 'cubic-bezier(.3,1.3,.5,1)' },
  )
}

/** 内容被换掉时闪一下，提示「这里变了」 */
export function flash(el: Element | null) {
  if (!el || !el.animate || reducedMotion()) return
  el.animate(
    [
      { boxShadow: '0 0 0 0 rgba(229,143,107,.55)', transform: 'scale(.985)' },
      { boxShadow: '0 0 0 8px rgba(229,143,107,0)', transform: 'scale(1)' },
    ],
    { duration: 420, easing: 'ease-out' },
  )
}
