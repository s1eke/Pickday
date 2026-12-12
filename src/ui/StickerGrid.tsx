import { useLayoutEffect, useRef, useState } from 'react'
import type { StickerMeta } from '../lib/types'
import { StickerImg } from './common'
import { gridWindow, nextGridIndex } from './sticker-grid-layout'
import './stickers.css'

interface Props {
  items: StickerMeta[]
  picker?: boolean
  onPick: (item: StickerMeta) => void
}

interface GridLayout {
  first: number
  end: number
  step: number
  side: number
  left: number
}

// 复用外层滚动容器，保留搜索框和分类标签原有的滚动、焦点及软键盘行为。
export function StickerGrid({ items, picker = false, onPick }: Props) {
  const gridRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<GridLayout | null>(null)
  const [focused, setFocused] = useState<number | null>(null)
  const focusTarget = useRef<number | null>(null)
  const columns = picker ? 4 : 3
  const count = items.length

  useLayoutEffect(() => {
    const scroller = gridRef.current?.closest<HTMLElement>('.scroll, .sheet')
    if (scroller) scroller.scrollTop = 0
  }, [])

  useLayoutEffect(() => {
    const grid = gridRef.current
    const scroller = grid?.closest<HTMLElement>('.scroll, .sheet')
    if (!grid || !scroller) return

    let step = 0
    let side = 0
    let left = 0
    const offset = () => scroller.getBoundingClientRect().top - grid.getBoundingClientRect().top
    const update = () => {
      if (step <= 0) return
      const { first, end } = gridWindow(count, columns, step, offset(), scroller.clientHeight)
      setLayout((prev) =>
        prev?.first === first && prev.end === end && prev.step === step && prev.left === left && prev.side === side
          ? prev
          : { first, end, step, left, side },
      )
    }

    const measure = () => {
      const css = getComputedStyle(grid)
      const gap = parseFloat(css.columnGap)
      left = parseFloat(css.paddingLeft)
      const available = grid.clientWidth - left - parseFloat(css.paddingRight) - (columns - 1) * gap
      if (available <= 0) return
      const prevStep = step
      side = available / columns
      step = side + gap
      // 横竖屏切换时锚定当前行，不让用户跳回第一张。
      const y = offset()
      if (prevStep && prevStep !== step && y > 0) {
        scroller.scrollTop += y * (step / prevStep - 1)
      }
      update()
    }

    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(scroller)
    resize.observe(grid)
    scroller.addEventListener('scroll', update, { passive: true })
    return () => {
      resize.disconnect()
      scroller.removeEventListener('scroll', update)
    }
  }, [columns, count])

  useLayoutEffect(() => {
    const index = focusTarget.current
    if (index === null) return
    focusTarget.current = null
    const target = gridRef.current?.querySelector<HTMLButtonElement>(`[data-index="${index}"]`)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }, [focused])

  const indices: number[] = []
  if (layout) {
    for (let i = layout.first; i < Math.min(count, layout.end); i++) indices.push(i)
    // 保留正在使用键盘的那个按钮，滚动时不把焦点丢给 body。
    if (focused !== null && focused < count) {
      if (focused < layout.first) indices.unshift(focused)
      if (focused >= layout.end) indices.push(focused)
    }
  }
  return (
    <div
      ref={gridRef}
      className={'lib-grid sticker-window ' + (picker ? 'stk-editor-grid' : 'page stk-grid')}
      style={{ height: layout ? Math.ceil(count / columns) * layout.step : undefined }}
      role="group"
      aria-label={`共 ${count} 张贴纸`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(null)
      }}
    >
      {layout && indices.map((i) => {
        const item = items[i]
        const deco = item.decorative || item.builtin || item.imgId.startsWith('builtin:')
        return (
          <button
            key={item.imgId}
            type="button"
            className={picker ? 'lib-cell stk-editor-cell' : 'lib-cell stk-cell ' + (deco ? 'is-builtin' : 'is-user')}
            style={{
              width: layout.side,
              height: layout.side,
              top: Math.floor(i / columns) * layout.step,
              left: layout.left + (i % columns) * layout.step,
            }}
            data-index={i}
            aria-label={item.label || `贴纸 ${i + 1}`}
            onFocus={() => setFocused(i)}
            onKeyDown={(e) => {
              const next = nextGridIndex(e.key, i, count, columns)
              if (next === null || e.altKey || e.metaKey || e.ctrlKey) return
              e.preventDefault()
              if (next !== i) {
                focusTarget.current = next
                setFocused(next)
              }
            }}
            onClick={() => onPick(item)}
          >
            {!picker && deco && <span className="stk-cell-spark" title="装饰贴纸"><BuiltinSpark /></span>}
            <div className="stk-cell-art">
              <StickerImg imgId={item.imgId} thumbnail={item} />
            </div>
            {item.label && <em className={picker ? undefined : 'stk-cell-tag'}>{item.label}</em>}
          </button>
        )
      })}
    </div>
  )
}

export function BuiltinSpark({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 1.4L9.65 6.35L14.6 8L9.65 9.65L8 14.6L6.35 9.65L1.4 8L6.35 6.35L8 1.4Z"
        fill="#f5b855"
        stroke="#4a382c"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="1.1" fill="#fffaf2" />
    </svg>
  )
}
