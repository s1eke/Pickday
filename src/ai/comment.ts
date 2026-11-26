// 评语：根据「拍到了什么 + 现在几点 + 最近拍过几次」给每张贴纸写一句话
import { CATEGORY_NAME, thingOf } from './taxonomy'
import type { Category, Thing } from './taxonomy'
import type { StickerMeta } from '../lib/types'

const EMOJI: Record<Category, string[]> = {
  food: ['🍽️', '😋', '🥢'],
  fruit: ['🧺', '🍃', '✨'],
  dessert: ['🍰', '🧁', '✨'],
  drink: ['🥤', '🧋', '💧'],
  coffee: ['☕', '☕', '🤎'],
  cat: ['🐱', '🐾', '😺'],
  dog: ['🐶', '🐾', '🦴'],
  animal: ['🐾', '🌿', '✨'],
  plant: ['🌿', '🌼', '🪴'],
  stationery: ['✏️', '📎', '🖍️'],
  book: ['📖', '📚', '🔖'],
  digital: ['💻', '🔌', '📱'],
  clothing: ['👗', '🧥', '✨'],
  beauty: ['💄', '✨', '🎀'],
  home: ['🏠', '🛋️', '🕯️'],
  kitchen: ['🍳', '🧂', '🥄'],
  toy: ['🧸', '🎈', '🎠'],
  sport: ['🏃', '💪', '🏀'],
  music: ['🎵', '🎧', '🎶'],
  travel: ['🚗', '🧭', '🚲'],
  scenery: ['🏞️', '🌤️', '📍'],
  shop: ['🛍️', '🛒', '📍'],
  health: ['💊', '🩹', '🍵'],
  generic: ['✨', '📌', '🌟'],
}

// 常见的东西有专属 emoji，其余用所在类别的通用 emoji
const NAME_EMOJI: Record<string, string> = {
  草莓: '🍓', 橙子: '🍊', 柠檬: '🍋', 香蕉: '🍌', 菠萝: '🍍', 青苹果: '🍏', 栗子: '🌰', 石榴: '🍎',
  冰淇淋: '🍦', 冰棍: '🍭', 巧克力酱: '🍫', 糖果: '🍬', 甜品杯: '🍮',
  披萨: '🍕', 汉堡: '🍔', 热狗: '🌭', 意面: '🍝', 火锅: '🍲', 热汤: '🥣', 法棍: '🥖', 贝果: '🥯', 碱水结: '🥨',
  面包: '🍞', 卷饼: '🌯', 玉米: '🌽', 西兰花: '🥦', 黄瓜: '🥒', 彩椒: '🫑', 蘑菇: '🍄', 南瓜: '🎃',
  小龙虾: '🦞', 大龙虾: '🦞', 螃蟹: '🦀', 大螃蟹: '🦀', 帝王蟹: '🦀',
  咖啡: '☕', 马克杯: '☕', 啤酒: '🍺', 红酒: '🍷', 汽水: '🥤', 茶壶: '🫖', 高脚杯: '🍷', 奶饮: '🥛', 水杯: '💧',
  金鱼: '🐠', 兔子: '🐰', 仓鼠: '🐹', 企鹅: '🐧', 鸭子: '🦆', 蝴蝶: '🦋', 蜜蜂: '🐝', 瓢虫: '🐞', 蜗牛: '🐌',
  乌龟: '🐢', 大熊猫: '🐼', 考拉: '🐨', 小猪: '🐷', 松鼠: '🐿️', 鹦鹉: '🦜', 小鸟: '🐦', 小鱼: '🐟',
  小雏菊: '🌼', 油菜花: '🌼', 盆栽: '🪴', 花瓶: '💐',
  手机: '📱', 笔记本电脑: '💻', 电脑: '🖥️', 键盘: '⌨️', 鼠标: '🖱️', 相机: '📷', 拍立得: '📸', 电视: '📺', 游戏手柄: '🎮',
  书: '📖', 漫画: '📚', 钢笔: '🖋️', 圆珠笔: '🖊️', 信封: '✉️', 尺子: '📏', 画笔: '🖌️', 拼图: '🧩',
  T恤: '👕', 牛仔裤: '👖', 跑鞋: '👟', 凉鞋: '👡', 靴子: '👢', 袜子: '🧦', 手套: '🧤', 围巾: '🧣', 墨镜: '🕶️',
  包包: '👜', 双肩包: '🎒', 雨伞: '☂️', 口红: '💄', 香水: '🧴', 乳液: '🧴', 防晒霜: '🧴',
  蜡烛: '🕯️', 台灯: '💡', 时钟: '⏰', 挂钟: '🕰️', 沙发: '🛋️', 小熊玩偶: '🧸', 气球: '🎈',
  篮球: '🏀', 足球: '⚽', 网球: '🎾', 排球: '🏐', 棒球: '⚾', 乒乓球: '🏓', 自行车: '🚲', 山地车: '🚵', 哑铃: '🏋️',
  吉他: '🎸', 电吉他: '🎸', 钢琴: '🎹', 小提琴: '🎻', 鼓: '🥁', 萨克斯: '🎷',
  飞机: '✈️', 高铁: '🚄', 火车: '🚆', 公交车: '🚌', 出租车: '🚕', 摩托车: '🏍️', 小电驴: '🛵', 小船: '⛵',
  雪山: '🏔️', 海边: '🏖️', 湖边: '🏞️', 火山: '🌋', 城堡: '🏰', 教堂: '⛪', 帐篷: '⛺',
}

/** 名字前面配的小图标 */
export function emojiOf(thing: Thing | null): string {
  if (!thing) return '✨'
  return NAME_EMOJI[thing.name] ?? EMOJI[thing.category][0]
}

// 评语正文，{n} 会被替换成识别出的名字
const LINES: Record<Category, string[]> = {
  food: [
    '认真吃饭的人，运气都不会太差。',
    '这口{n}下去，今天就不算白过。',
    '吃饱了，才有力气应付剩下的事。',
    '好好吃饭，是对自己最基本的温柔。',
    '碳水带来的快乐，简单又实在。',
    '{n}看起来很不错，记得慢慢吃。',
  ],
  fruit: [
    '今天的维 C 已到账，身体会谢谢你的。',
    '酸酸甜甜的，刚好配今天的心情。',
    '{n}自由达成，生活又甜了一点。',
    '吃点新鲜的，整个人都清爽了。',
    '认真吃水果的一天，值得表扬。',
  ],
  dessert: [
    '甜食装在另一个胃里，不占地方。',
    '给自己一点小奖励，不需要理由。',
    '快乐有时候很简单，一口{n}就够了。',
    '今天辛苦了，吃点甜的吧。',
    '热量的事，留给明天的自己操心。',
  ],
  drink: [
    '喝一口，慢慢回血。',
    '记得多喝水，这一条今天算你完成了。',
    '{n}在手，心情先好了一半。',
    '吨吨吨，把烦恼也一起咽下去。',
    '补充水分，也补充一点好心情。',
  ],
  coffee: [
    '咖啡因已到账，剩下的交给清醒的自己。',
    '还没完全清醒？喝完这杯再说。',
    '一杯下肚，整个人都接上电了。',
    '有咖啡的日子，再忙也算体面。',
    '这一杯的时间，是只属于自己的。',
  ],
  cat: [
    '小猫咪能有什么坏心思呢。',
    '今日吸猫完成，烦恼清零。',
    '被{n}看了一眼，心都化了。',
    '主子今天也很可爱，值得多拍几张。',
    '和小猫待在一起的时间，从来不算浪费。',
  ],
  dog: [
    '摇着尾巴的小天使，今天也很快乐。',
    '被{n}治愈的一天。',
    '它永远这么热情，像第一次见到你一样。',
    '今日撸狗完成，心情加一分。',
    '修勾的快乐很简单，看着看着自己也笑了。',
  ],
  animal: [
    '偶遇一只小可爱，今天的运气不错。',
    '你好呀，{n}。',
    '大自然悄悄塞过来的一个小惊喜。',
    '被萌到了，忍不住停下来多看两眼。',
    '愿意为小生命停下脚步的人，心都很软。',
  ],
  plant: [
    '它在安安静静地长大，你也是。',
    '路边的小美好，被你看见了。',
    '给生活加一点绿，心也跟着舒展开。',
    '{n}开得正好，今天也是。',
    '花花草草不说话，但很治愈。',
  ],
  stationery: [
    '文具控的快乐，就是这么朴素。',
    '工具备齐了，接下来就看你的啦。',
    '新{n}到手，想好好写点什么。',
    '认真写字的人，日子也过得认真。',
    '手账搭子又多了一位。',
  ],
  book: [
    '读几页是几页，书不会催你。',
    '翻开书，就去了另一个世界。',
    '今天也给精神喂了点好吃的。',
    '安静读书的时间，是自己的。',
    '慢慢读，好句子会留下来。',
  ],
  digital: [
    '打工人的搭子，今天也辛苦了。',
    '和{n}相处的一天，记得让眼睛歇一歇。',
    '电量满满，人也要满满的。',
    '忙里偷闲拍一张，也算摸鱼成功。',
    '工具趁手，事情就顺了一半。',
  ],
  clothing: [
    '今天的穿搭，值得被记下来。',
    '穿上喜欢的衣服，出门都自信一点。',
    '就爱这件{n}，没什么道理可讲。',
    '新衣服的快乐，至少能持续一整天。',
    '好好打扮，是给自己看的。',
  ],
  beauty: [
    '精致的一天，从这一步开始。',
    '好好照顾自己的脸，也好好照顾自己的心情。',
    '{n}用起来，今天也要好看。',
    '认真护肤的人，时间会偏爱一点。',
    '变美这件事，贵在坚持。',
  ],
  home: [
    '家里的小角落，藏着最踏实的日常。',
    '收拾一下，心情也跟着整齐了。',
    '回到自己的小窝，整个人都松下来了。',
    '舒舒服服待在家，也是很好的一天。',
    '日子就是由这些小物件撑起来的。',
  ],
  kitchen: [
    '厨房里的烟火气，最抚人心。',
    '自己动手，吃起来格外香。',
    '小当家上线，今天辛苦啦。',
    '认真做饭的人，是在认真生活。',
    '开火！今天的幸福自己做。',
  ],
  toy: [
    '童心未泯，是很珍贵的事。',
    '{n}也太可爱了，带回家不亏。',
    '大人也需要一点幼稚的快乐。',
    '有它陪着，日子都软乎乎的。',
    '可可爱爱，烦恼退散。',
  ],
  sport: [
    '动起来的那一刻，就已经赢了。',
    '出一身汗，烦恼也蒸发了一半。',
    '今天的运动打卡，未来的自己会感谢你。',
    '坚持这件事，一次一次攒出来的。',
    '身体记得每一次努力。',
  ],
  music: [
    '今天的 BGM 已选好。',
    '音乐响起来，日常就有了配乐。',
    '让耳朵度个假吧。',
    '练习不会骗人，今天又进步了一点。',
    '有些情绪，只有音乐接得住。',
  ],
  travel: [
    '在路上的时候，心也是打开的。',
    '出发本身，就是很棒的事。',
    '今天的路程，也算一段小旅行。',
    '换个地方呼吸，脑子都清醒了。',
    '风景都在路上，慢慢走。',
  ],
  scenery: [
    '值得停下来多看两眼的风景。',
    '被风景治愈了，今天没白出门。',
    '天地这么大，烦恼就显得小了。',
    '到此一游，把这一刻存起来。',
    '好天气和好风景，都被你赶上了。',
  ],
  shop: [
    '逛一逛，不买也开心。',
    '钱包瘦了，快乐胖了。',
    '路过看一眼，也算参与了生活。',
    '今天的战利品，值得记一笔。',
    '逛街的快乐，在于随便看看。',
  ],
  health: [
    '身体最重要，其他都可以慢一点。',
    '好好照顾自己，早点好起来。',
    '按时吃药，也按时休息。',
    '愿你健健康康的，这比什么都要紧。',
    '难受的时候，就允许自己歇一歇。',
  ],
  generic: [
    '平凡的一天，也有值得记下来的小事。',
    '被你拍到的，都是今天的小确幸。',
    '生活的碎片攒多了，就成了日子。',
    '普通，但是可爱的一天。',
    '今天的小发现，先存在这里。',
    '愿意记录的人，日子不会过得太潦草。',
    '{n}，今天被认真记下来了。',
    '今天和{n}打了个照面，值得记一笔。',
    '有{n}的一天，不算普通。',
    '{n}出现在今天，日子多了一点内容。',
  ],
}

function mealOf(hour: number): string {
  if (hour < 5 || hour >= 23) return '深夜加餐'
  if (hour < 9) return '早餐'
  if (hour < 11) return '上午加餐'
  if (hour < 14) return '午饭'
  if (hour < 17) return '下午茶'
  if (hour < 20) return '晚饭'
  return '夜宵'
}

const WEEK_LEADS = [
  ['慢悠悠的周日。', '周末只剩一点点了。'],
  ['周一也没有亏待自己。', '新的一周，开了个好头。'],
  ['平平淡淡的周二。'],
  ['一周过半啦。'],
  ['周四了，再坚持一下。', '离周末不远了。'],
  ['快乐星期五。', '周五了，给自己松口气。'],
  ['不赶时间的周六。', '周末愉快。'],
]

const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
/** 这些类别名太笼统，嵌进句子里读着别扭（「今天的午饭是美食」），只有它们的时候就不提名字 */
const VAGUE = new Set(['美食', '蔬果', '饮品', '阅读', '数码', '穿搭', '美妆', '家居', '厨房', '运动', '音乐', '出行', '风景', '逛逛', '健康', '日常'])

export interface Recognition {
  /** 最有把握的结果；拿不准就是 null（宁可不说） */
  thing: Thing | null
  /** 其他可能的结果（含 thing），按把握从大到小，给用户点选纠正用 */
  candidates: Thing[]
}

/** 从全部类别的概率里挑一个靠谱的识别结果 */
export function resolveThing(probs: ArrayLike<number> | null): Recognition {
  if (!probs?.length) return { thing: null, candidates: [] }
  // 同一个叫法、同一类的概率都加在一起再判断：
  // 比如几种鹦鹉各占一点，合起来就是「鹦鹉」；几种狗各占一点，合起来肯定是狗
  const byName = new Map<string, { thing: Thing; sum: number }>()
  const byCat = new Map<Category, number>()
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i]
    if (p < 0.002) continue
    const thing = thingOf(i)
    if (!thing) continue
    const key = thing.category + '/' + thing.name
    const cur = byName.get(key)
    if (cur) cur.sum += p
    else byName.set(key, { thing, sum: p })
    byCat.set(thing.category, (byCat.get(thing.category) ?? 0) + p)
  }
  const names = [...byName.values()].sort((a, b) => b.sum - a.sum)
  const candidates = names.filter((n) => n.sum >= 0.04).slice(0, 4).map((n) => n.thing)

  let cat: Category | null = null
  let catSum = 0
  for (const [c, sum] of byCat) if (sum > catSum) (cat = c), (catSum = sum)
  // 门槛是拿样例照片实测定的：再低，「认错」涨得比「认对」快
  if (!cat || catSum < 0.3) return { thing: null, candidates }

  const best = names.find((n) => n.thing.category === cat)!
  // 类别有把握但具体是哪个没把握：只用类别名
  const thing = best.sum >= 0.18 ? best.thing : { name: CATEGORY_NAME[cat], category: cat }
  return { thing, candidates: [thing, ...candidates.filter((c) => c.name !== thing.name)].slice(0, 4) }
}

export interface CommentContext {
  thing: Thing | null
  now?: Date
  /** 贴纸库，用来算「本月第几次」 */
  library?: StickerMeta[]
}

/** 写一句评语：可能带一句开场（第几次 / 哪一餐 / 星期几），再接一句正文 */
export function generateComment({ thing, now = new Date(), library = [] }: CommentContext): string {
  const cat: Category = thing?.category ?? 'generic'
  const hour = now.getHours()
  // 只有具体的名字才往句子里放：「美食」「数码」这种笼统的类别名、「一盘好吃的」这种短语，嵌进去读着别扭
  const n = thing && !VAGUE.has(thing.name) && !thing.name.includes('的') ? thing.name : ''

  let lead = ''
  const times = n
    ? library.filter((s) => {
        const d = new Date(s.createdAt)
        return s.label === n && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
      }).length + 1
    : 1
  if (times >= 2) lead = pick([`这个月第 ${times} 次拍到${n}了。`, `${n}，本月第 ${times} 次出镜。`])
  else if (cat === 'food' && Math.random() < 0.6) lead = n ? `今天的${mealOf(hour)}是${n}。` : `${mealOf(hour)}时间。`
  else if (hour < 5 || hour >= 23) lead = '这么晚了还醒着呀。'
  else if (Math.random() < 0.3) lead = pick(WEEK_LEADS[now.getDay()])

  // 开场已经提过名字，正文就不再重复
  // 自己写的名字没有对应的分类，就只挑提到名字的句子，评语才和它有关
  const named = cat === 'generic' && n && !lead.includes(n)
  const usable = LINES[cat].filter((l) => (named ? l.includes('{n}') : !l.includes('{n}') || (n && !lead.includes(n))))
  return lead + pick(usable).replace('{n}', n)
}

/** 「换一句」 */
export function rerollComment(old: string, ctx: CommentContext): string {
  for (let i = 0; i < 8; i++) {
    const next = generateComment(ctx)
    if (next !== old) return next
  }
  return old
}
