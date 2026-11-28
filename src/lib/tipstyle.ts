// tips 标签的外观规格。DOM 编辑视图和 canvas 导出共用这一份，保证导出的图和屏幕上一致。
import { isFontEnabled } from './font-cache'
import type { PaperKind, TipStyle } from './types'

export const SYSTEM_FONT =
  '"PingFang SC","HarmonyOS Sans SC","MiSans","Noto Sans SC",system-ui,-apple-system,sans-serif'

export const TIP_FONT_FALLBACK =
  '"Kaiti SC","STKaiti","KaiTi","Yuanti SC","PingFang SC","HarmonyOS Sans SC","MiSans","Noto Sans SC",system-ui,sans-serif'

export const TIP_FONT = `"LXGW WenKai Screen","LXGW WenKai",${TIP_FONT_FALLBACK}`

/** 根据手写字体启用状态返回用于 Canvas 导出的字体栈 */
export function getJournalFont(): string {
  return isFontEnabled() ? TIP_FONT : TIP_FONT_FALLBACK
}

export const INK = '#4a382c'

export const TIP_COLORS = ['#f6b8ae', '#f8d57e', '#a8dccf', '#b3cff2', '#d3c1ee', '#f0a987', '#6b4a3a']

export const TIP_STYLES: { key: TipStyle; name: string }[] = [
  { key: 'tape', name: '胶带' },
  { key: 'bubble', name: '气泡' },
  { key: 'tag', name: '标签' },
  { key: 'hand', name: '手写' },
  { key: 'stamp', name: '印章' },
]

export interface TipSpec {
  fontSize: number
  fontWeight: number
  lineHeight: number
  padX: number
  padY: number
  radius: number
  bg: string | null
  border: string | null
  borderWidth: number
  color: string
  /** 文字外圈的浅色描边（没有底色时保证可读） */
  halo: boolean
  shadow: boolean
}

/** 深色用作文字色时直接用，浅色的话压暗一点 */
function inkOf(color: string): string {
  const n = parseInt(color.slice(1), 16)
  const r = n >> 16
  const g = (n >> 8) & 255
  const b = n & 255
  const lum = 0.299 * r + 0.587 * g + 0.114 * b
  if (lum < 140) return color
  const k = 0.62
  return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`
}

function isDark(color: string): boolean {
  const n = parseInt(color.slice(1), 16)
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 140
}

export function tipSpec(style: TipStyle, color: string): TipSpec {
  const base = { fontSize: 15, fontWeight: 600, lineHeight: 1.35, halo: false, shadow: false }
  switch (style) {
    case 'tape':
      return {
        ...base,
        padX: 12,
        padY: 4,
        radius: 2,
        bg: color + 'd9',
        border: null,
        borderWidth: 0,
        color: isDark(color) ? '#fffaf2' : INK,
      }
    case 'bubble':
      return {
        ...base,
        padX: 10,
        padY: 5,
        radius: 12,
        bg: '#fffdf8',
        border: isDark(color) ? color : inkOf(color),
        borderWidth: 1.5,
        color: INK,
        shadow: true,
      }
    case 'tag':
      return {
        ...base,
        padX: 11,
        padY: 4,
        radius: 999,
        bg: color,
        border: null,
        borderWidth: 0,
        color: isDark(color) ? '#fffaf2' : INK,
        shadow: true,
      }
    case 'hand':
      return {
        ...base,
        fontSize: 17,
        padX: 4,
        padY: 2,
        radius: 0,
        bg: null,
        border: null,
        borderWidth: 0,
        color: inkOf(color),
        halo: true,
      }
    case 'stamp':
      return {
        ...base,
        fontSize: 13,
        fontWeight: 700,
        padX: 8,
        padY: 4,
        radius: 5,
        bg: null,
        border: inkOf(color),
        borderWidth: 1.8,
        color: inkOf(color),
      }
  }
}

// ---------- 纸张 ----------

export interface PaperSpec {
  name: string
  bg: string
  line: string
  pattern: 'grid' | 'dot' | 'line' | 'none'
  step: number
  ink: string
}

export const PAPERS: Record<PaperKind, PaperSpec> = {
  grid: { name: '方格', bg: '#fffaf2', line: '#efe3d2', pattern: 'grid', step: 20, ink: INK },
  dot: { name: '点阵', bg: '#fffaf2', line: '#d8c8b2', pattern: 'dot', step: 18, ink: INK },
  line: { name: '横线', bg: '#fffdf7', line: '#e6d9c6', pattern: 'line', step: 28, ink: INK },
  plain: { name: '白纸', bg: '#fffcf6', line: '#fffcf6', pattern: 'none', step: 20, ink: INK },
  pink: { name: '樱花', bg: '#fdf0f1', line: '#f7d9dd', pattern: 'grid', step: 20, ink: '#5a3a3f' },
  kraft: { name: '牛皮', bg: '#dcc3a1', line: '#cfb48f', pattern: 'dot', step: 18, ink: '#4a3524' },
}

/** 纸张的 CSS 背景（和 render.ts 里 canvas 的画法对应） */
export function paperCss(kind: PaperKind): React.CSSProperties {
  const p = PAPERS[kind]
  const s = p.step
  switch (p.pattern) {
    case 'grid':
      return {
        backgroundColor: p.bg,
        backgroundImage: `linear-gradient(${p.line} 1px, transparent 1px), linear-gradient(90deg, ${p.line} 1px, transparent 1px)`,
        backgroundSize: `${s}px ${s}px`,
      }
    case 'dot':
      return {
        backgroundColor: p.bg,
        backgroundImage: `radial-gradient(circle at ${s / 2}px ${s / 2}px, ${p.line} 1.2px, transparent 1.6px)`,
        backgroundSize: `${s}px ${s}px`,
      }
    case 'line':
      return {
        backgroundColor: p.bg,
        backgroundImage: `linear-gradient(transparent ${s - 1}px, ${p.line} ${s - 1}px)`,
        backgroundSize: `100% ${s}px`,
      }
    default:
      return { backgroundColor: p.bg }
  }
}
