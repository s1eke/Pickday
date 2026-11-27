export type PaperKind = 'grid' | 'dot' | 'line' | 'plain' | 'kraft' | 'pink'
export type TipStyle = 'tape' | 'bubble' | 'tag' | 'hand' | 'stamp'
export type DecoGroup = 'tape' | 'clip' | 'stamp' | 'accent'

export const WEATHER_KEYS = [
  'sunny',
  'partly-cloudy',
  'cloudy',
  'rainy',
  'stormy',
  'snowy',
  'foggy',
  'rainbow',
] as const
export type WeatherKey = (typeof WEATHER_KEYS)[number]

export const MOOD_KEYS = [
  'happy',
  'loved',
  'cool',
  'yummy',
  'sleepy',
  'yawn',
  'sad',
  'angry',
  'sick',
  'mindblown',
] as const
export type MoodKey = (typeof MOOD_KEYS)[number]

/** 手账页的逻辑尺寸（所有坐标都用这个单位，显示时整体缩放） */
export const PAGE_W = 360
export const PAGE_H = 600

interface BaseItem {
  id: string
  /** 中心点坐标 */
  x: number
  y: number
  /** 旋转角度（度） */
  rot: number
  scale: number
  /** 是否锁定（锁定后可选中解锁或查看，不可拖动、缩放、旋转或删除） */
  locked?: boolean
}

export interface StickerItem extends BaseItem {
  kind: 'sticker'
  imgId: string
  /** scale = 1 时的尺寸 */
  w: number
  h: number
  /** 是否水平镜像翻转 */
  flipX?: boolean
  /** 评语：点开贴纸时显示在图片下面 */
  comment?: string
  /** 是否为纯拼贴装饰贴纸（画布单击直接选中移动/旋转，不弹评语详情页） */
  decorative?: boolean
}

export interface TipItem extends BaseItem {
  kind: 'tip'
  text: string
  style: TipStyle
  color: string
  /** 挂在某张贴纸上的文字（旧版自动打的 tips）：拖动 / 缩放贴纸时跟着走，删贴纸时一起删 */
  anchor?: string
}

export interface StrokeItem extends BaseItem {
  kind: 'stroke'
  /** 逻辑画布坐标点列表 [x, y][] */
  points: [number, number][]
  color: string
  width: number
  pen: 'pen' | 'highlighter'
  /** 涂鸦层级：back 置于贴纸与文字下方，front（默认）置于贴纸与文字上方 */
  layer?: 'back' | 'front'
}

export type Item = StickerItem | TipItem | StrokeItem

export interface Page {
  /** YYYY-MM-DD，一天一页 */
  date: string
  paper: PaperKind
  weather: WeatherKey
  mood: MoodKey
  /** 数组顺序即层级，越靠后越在上面 */
  items: Item[]
  updatedAt: number
}

/** 贴纸库里的一张贴纸 */
export interface StickerMeta {
  imgId: string
  /** 图片像素尺寸 */
  w: number
  h: number
  label?: string
  category?: string
  /** 主体视觉特征紧凑向量（Int8 Base64），用于个人贴纸记忆 k-NN 检索 */
  embed?: string
  /** 是否为内置精选贴纸 */
  builtin?: boolean
  /** 预设默认评语 */
  defaultComment?: string
  /** 是否为手账装饰贴纸 */
  decorative?: boolean
  /** 装饰贴纸分组：胶带纸条 / 夹子票根 / 印章火漆 / 压花星芒 */
  decoGroup?: DecoGroup
  /** 贴纸库预览卡里的一句话拼贴用法提示 */
  decoHint?: string
  /** 贴到手账画布时的默认最大边长（逻辑像素，默认装饰贴纸比主图小巧） */
  defaultSize?: number
  createdAt: number
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
