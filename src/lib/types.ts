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
export type WeatherKey = (typeof WEATHER_KEYS)[number] | 'unknown'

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
export type MoodKey = (typeof MOOD_KEYS)[number] | 'unknown'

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
  commentSource?: 'auto' | 'user'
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
  /** 旧记录可能没有来源，自动猜测不作为用户确认过的专属名字 */
  labelSource?: 'auto' | 'confirmed'
  capturedAt?: number
  journalDate?: string
  /** 含用户选择保留的本地编辑素材，供另存为新版本 */
  editable?: boolean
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

// ---------- 时光合集（贴纸自动收集与视觉排版） ----------

export type CollectionLayout = 'collage' | 'specimen' | 'ribbon' | 'poster'
export type CollectionRangePreset = 'recent7' | 'thisMonth' | 'recent30' | 'thisQuarter' | 'thisYear' | 'custom'

export interface CollectionStickerSource {
  id: string
  imgId: string
  date: string
  w: number
  h: number
  flipX?: boolean
  label?: string
  category?: string
  comment?: string
  decorative?: boolean
  mood?: MoodKey
  weather?: WeatherKey
}

export interface CollectionSummary {
  startDate: string
  endDate: string
  dateRangeLabel: string
  recordedDays: number
  /** 当前版式精选展示的贴纸数量 */
  stickerCount: number
  /** 时间段内去重后的候选贴纸总数（精选前） */
  totalStickerCount?: number
  commentCount: number
  dominantMood?: MoodKey
  dominantWeather?: WeatherKey
  topLabels: string[]
  summaryLine: string
}

export interface CollectionPlacement {
  sourceId: string
  imgId: string
  date: string
  label?: string
  comment?: string
  flipX?: boolean
  mood?: MoodKey
  /** 贴纸中心点 X 坐标（画布坐标系 0..width） */
  x: number
  /** 贴纸中心点 Y 坐标（画布坐标系 0..height） */
  y: number
  /** 贴纸排版宽度 */
  w: number
  /** 贴纸排版高度 */
  h: number
  /** 旋转角度（度，围绕中心点旋转） */
  rot: number
  zIndex: number
  featured?: boolean
  /** 可选卡片/展台外框（左上角坐标 x, y 与宽高 w, h，圆角 r） */
  frame?: { x: number; y: number; w: number; h: number; r: number }
  tag?: string
  caption?: string
  quote?: string
}

export interface CollectionAccent {
  kind: 'tape' | 'dot' | 'sparkle'
  /** 装饰中心点 X 坐标 */
  x: number
  /** 装饰中心点 Y 坐标 */
  y: number
  w: number
  h: number
  rot: number
  color: string
}

export interface CollectionLayoutSpec {
  layout: CollectionLayout
  seed: number
  width: number
  height: number
  headerY: number
  contentTop: number
  contentBottom: number
  footerY: number
  title: string
  subtitle: string
  badge: string
  summary: CollectionSummary
  /** 精选前候选贴纸总数 */
  totalCandidateCount: number
  /** 当前版式推荐承载上限 */
  limit: number
  placements: CollectionPlacement[]
  accents: CollectionAccent[]
  ribbonPath?: { x: number; y: number }[]
}

export interface CollectionRecord {
  id: string
  title: string
  startDate: string
  endDate: string
  rangePreset: CollectionRangePreset
  layout: CollectionLayout
  paper: PaperKind
  seed: number
  /** 独立精选随机种子（默认 0），用于「换一批精选」而不打乱版式排布逻辑 */
  curateSeed?: number
  includeDeco: boolean
  /** 时间段内完整去重候选贴纸池，切换版式或换一批时实时从中精选 */
  stickers: CollectionStickerSource[]
  summary: CollectionSummary
  createdAt: number
  updatedAt: number
}
