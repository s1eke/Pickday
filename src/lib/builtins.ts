// 内置手账拼贴装饰贴纸包：12 款精修模切透明底 WebP 贴纸资源（静态导入，离线预缓存，完整保留真实宽高比）
import brassClipUrl from '../assets/stickers/brass-clip.webp'
import kraftScrapUrl from '../assets/stickers/kraft-scrap.webp'
import plaidTapeUrl from '../assets/stickers/plaid-tape.webp'
import polkaTapeUrl from '../assets/stickers/polka-tape.webp'
import postmarkUrl from '../assets/stickers/postmark.webp'
import pressedDaisyUrl from '../assets/stickers/pressed-daisy.webp'
import retroTicketUrl from '../assets/stickers/retro-ticket.webp'
import ribbonBowUrl from '../assets/stickers/ribbon-bow.webp'
import sparkleStarsUrl from '../assets/stickers/sparkle-stars.webp'
import sunnySealUrl from '../assets/stickers/sunny-seal.webp'
import waxSealUrl from '../assets/stickers/wax-seal.webp'
import woodPegUrl from '../assets/stickers/wood-peg.webp'
import type { Category } from '../ai/taxonomy'
import type { DecoGroup, StickerMeta } from './types'

export const BUILTIN_PREFIX = 'builtin:'

export function isBuiltinId(imgId: string): boolean {
  return imgId.startsWith(BUILTIN_PREFIX)
}

export const DECO_GROUP_NAME: Record<DecoGroup, string> = {
  tape: '胶带纸条',
  clip: '夹子票根',
  stamp: '印章火漆',
  accent: '压花星芒',
}

interface BuiltinDecoSpec {
  slug: string
  url: string
  w: number
  h: number
  label: string
  category: Category
  decoGroup: DecoGroup
  decoHint: string
  defaultSize: number
}

const BASE_CREATED_AT = 1700000000000

const SPECS: BuiltinDecoSpec[] = [
  // ==================== 1. tape (胶带纸条) ====================
  {
    slug: 'plaid-tape',
    url: plaidTapeUrl,
    w: 512,
    h: 276,
    label: '暖橘格纹胶带',
    category: 'stationery',
    decoGroup: 'tape',
    decoHint: '斜贴在实拍贴纸的边角，像和纸胶带一样把照片稳稳压住',
    defaultSize: 122,
  },
  {
    slug: 'polka-tape',
    url: polkaTapeUrl,
    w: 512,
    h: 263,
    label: '薄荷波点胶带',
    category: 'stationery',
    decoGroup: 'tape',
    decoHint: '贴在照片上方或手账页留白处，添一抹清爽薄荷手账感',
    defaultSize: 120,
  },
  {
    slug: 'kraft-scrap',
    url: kraftScrapUrl,
    w: 512,
    h: 365,
    label: '撕边牛皮纸条',
    category: 'stationery',
    decoGroup: 'tape',
    decoHint: '垫在主角贴纸或文字底下打底，轻松叠出复古纸张层次',
    defaultSize: 128,
  },

  // ==================== 2. clip (夹子票根) ====================
  {
    slug: 'brass-clip',
    url: brassClipUrl,
    w: 362,
    h: 512,
    label: '黄铜回形针',
    category: 'stationery',
    decoGroup: 'clip',
    decoHint: '别在拍立得照片或便签纸上沿，像把今日记忆轻轻夹进本子',
    defaultSize: 84,
  },
  {
    slug: 'wood-peg',
    url: woodPegUrl,
    w: 464,
    h: 512,
    label: '迷你原木夹',
    category: 'stationery',
    decoGroup: 'clip',
    decoHint: '夹在实拍小物贴纸顶端，营造像照片绳一样的温暖收纳感',
    defaultSize: 88,
  },
  {
    slug: 'retro-ticket',
    url: retroTicketUrl,
    w: 512,
    h: 290,
    label: '复古齿孔票根',
    category: 'stationery',
    decoGroup: 'clip',
    decoHint: '叠放在咖啡甜点或出游照片旁，替今天留下一张纪念票根',
    defaultSize: 120,
  },

  // ==================== 3. stamp (印章火漆) ====================
  {
    slug: 'wax-seal',
    url: waxSealUrl,
    w: 506,
    h: 512,
    label: '火漆蜡封章',
    category: 'stationery',
    decoGroup: 'stamp',
    decoHint: '盖在纸条交界处或照片右下角，给这一页盖上郑重的火漆印',
    defaultSize: 88,
  },
  {
    slug: 'postmark',
    url: postmarkUrl,
    w: 512,
    h: 316,
    label: '波浪邮戳贴',
    category: 'stationery',
    decoGroup: 'stamp',
    decoHint: '轻轻压在照片边缘与空白处之间，像寄给未来自己的一封信',
    defaultSize: 116,
  },
  {
    slug: 'sunny-seal',
    url: sunnySealUrl,
    w: 510,
    h: 512,
    label: '晴日花边章',
    category: 'stationery',
    decoGroup: 'stamp',
    decoHint: '贴在标题旁或今日主角侧边，像一枚记录好心情的纪念邮票',
    defaultSize: 92,
  },

  // ==================== 4. accent (压花星芒) ====================
  {
    slug: 'pressed-daisy',
    url: pressedDaisyUrl,
    w: 367,
    h: 512,
    label: '小雏菊压花',
    category: 'stationery',
    decoGroup: 'accent',
    decoHint: '点缀在手账角落或茶杯甜点旁，把干花标本的温柔收进纸页',
    defaultSize: 106,
  },
  {
    slug: 'ribbon-bow',
    url: ribbonBowUrl,
    w: 512,
    h: 404,
    label: '丝带蝴蝶结',
    category: 'stationery',
    decoGroup: 'accent',
    decoHint: '系在礼物感小物旁或照片边角，让整页排版多一点俏皮温柔',
    defaultSize: 94,
  },
  {
    slug: 'sparkle-stars',
    url: sparkleStarsUrl,
    w: 512,
    h: 473,
    label: '闪烁星芒簇',
    category: 'stationery',
    decoGroup: 'accent',
    decoHint: '撒在主角贴纸四周的细碎空白里，瞬间点亮整页手账的呼吸感',
    defaultSize: 88,
  },
]

const imageUrlById = new Map<string, string>()
const metaById = new Map<string, StickerMeta>()

export const BUILTIN_STICKERS: StickerMeta[] = SPECS.map((spec, index) => {
  const imgId = `${BUILTIN_PREFIX}${spec.slug}`
  imageUrlById.set(imgId, spec.url)
  const meta: StickerMeta = {
    imgId,
    w: spec.w,
    h: spec.h,
    label: spec.label,
    category: spec.category,
    builtin: true,
    decorative: true,
    decoGroup: spec.decoGroup,
    decoHint: spec.decoHint,
    defaultSize: spec.defaultSize,
    createdAt: BASE_CREATED_AT - index * 1000,
  }
  metaById.set(imgId, meta)
  return meta
})

export function getBuiltinImageUrl(imgId: string): string | null {
  if (!isBuiltinId(imgId)) return null
  return imageUrlById.get(imgId) ?? null
}

/** @deprecated 请改用 getBuiltinImageUrl */
export const getBuiltinSvgDataUrl = getBuiltinImageUrl

export async function renderBuiltinPngBlob(imgId: string, maxSide = 512): Promise<Blob | null> {
  const url = getBuiltinImageUrl(imgId)
  if (!url || typeof document === 'undefined') return null
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image()
    el.decoding = 'async'
    el.onload = () => resolve(el)
    el.onerror = () => resolve(null)
    el.src = url
  })
  if (!img) return null
  const meta = metaById.get(imgId)
  const srcW = img.naturalWidth || meta?.w || maxSide
  const srcH = img.naturalHeight || meta?.h || maxSide
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH))
  const outW = Math.max(1, Math.round(srcW * scale))
  const outH = Math.max(1, Math.round(srcH * scale))
  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.clearRect(0, 0, outW, outH)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, outW, outH)
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png')
  })
}
