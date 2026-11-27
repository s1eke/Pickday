// 评语与识别决策引擎：校准 Top-3 类别聚合 + 语义槽位防翻车 + 天气/心情/视觉氛围感知 + 最近评语去重
import { CATEGORY_NAME, inferTraits, thingOf } from './taxonomy'
import type { Category, Thing, ThingTraits } from './taxonomy'
import { ensureThingTraits, inferThingFromCustomName } from './zh-dict'

export { inferThingFromCustomName }

/** 评语人设包 */
export type CommentPersona = 'warm' | 'witty' | 'poetic' | 'foodie'

export const COMMENT_PERSONAS: { key: CommentPersona; name: string; desc: string }[] = [
  { key: 'warm', name: '温柔拾光', desc: '温暖克制的手账日常' },
  { key: 'witty', name: '轻松吐槽', desc: '轻幽默与生活观察' },
  { key: 'poetic', name: '简短诗意', desc: '清简抒情的一行小诗' },
  { key: 'foodie', name: '吃货日常', desc: '元气感官与烟火热爱' },
]

const PERSONA_STORAGE_KEY = 'pickday:comment-persona'
const VALID_PERSONAS = new Set<CommentPersona>(['warm', 'witty', 'poetic', 'foodie'])

export function getCommentPersona(): CommentPersona {
  try {
    if (typeof localStorage === 'undefined') return 'warm'
    const raw = localStorage.getItem(PERSONA_STORAGE_KEY)
    if (raw && VALID_PERSONAS.has(raw as CommentPersona)) return raw as CommentPersona
  } catch {
    // ignore storage errors in SSR / private mode
  }
  return 'warm'
}

export function setCommentPersona(p: CommentPersona): void {
  if (!VALID_PERSONAS.has(p)) return
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(PERSONA_STORAGE_KEY, p)
  } catch {
    // ignore storage errors in SSR / private mode
  }
}

/** 贴纸库条目最小结构（兼容 StickerMeta，不强耦合 types.ts） */
export interface CommentLibraryEntry {
  imgId?: string
  label?: string
  category?: string
  createdAt: number
}

/** 开放词表共享空间预计算的 10 种画面氛围标签 */
export type VibeKey =
  | 'hot_steaming'
  | 'iced_cool'
  | 'cozy_desk'
  | 'sunny_outdoor'
  | 'warm_night'
  | 'rainy_window'
  | 'cute_plush'
  | 'feast_share'
  | 'fresh_bloom'
  | 'retro_film'

export interface VocabConcept {
  name: string
  category: Category
  traits?: ThingTraits
}

export interface Recognition {
  /** 最有把握的结果；拿不准就是 null（宁可不说，也不乱猜） */
  thing: Thing | null
  /** 其他可能的结果（含 thing），按把握从大到小，给用户一键点选纠正 */
  candidates: Thing[]
  /** 视觉氛围（开放词表零成本顺带识别，无则为 null） */
  vibe?: VibeKey | null
  /** 最高概念置信度（0..1） */
  confidence?: number
  /** 是否直接来自个人贴纸库视觉记忆 */
  fromMemory?: boolean
}

interface LineRule {
  text: string
  /** 附加槽位或语境约束；不传则对该分类任意词安全（含 {n} 时仍会自动检查名词可嵌入性） */
  when?: (t: ThingTraits, ctx: ResolvedContext) => boolean
}

interface ResolvedContext {
  cat: Category
  name: string
  canEmbedName: boolean
  traits: ThingTraits
  date: Date
  hour: number
  hasExactHour: boolean
  weather?: string
  mood?: string
  vibe?: VibeKey | null
}

const ok = (text: string, when?: LineRule['when']): LineRule => ({ text, when })

// 每个分类 11~14 句温暖克制、手账感自然的中文评语；所有 {n} 模板均受语义槽位严格保护
const LINES: Record<Category, LineRule[]> = {
  food: [
    ok('认真吃饭的人，运气都不会太差。'),
    ok('这口{n}下去，今天就不算白过。', (t) => !!t.edible && !t.isPlace),
    ok('吃饱了，才有力气应付剩下的事。'),
    ok('好好吃饭，是对自己最基本的温柔。'),
    ok('碳水带来的踏实感，简单又实在。'),
    ok('{n}端上桌的那一刻，烦恼先往后排。', (t) => !!t.edible && !t.isPlace),
    ok('胃被妥帖安顿好了，心也就跟着稳了。'),
    ok('热乎乎地吃一顿，把消耗的电量慢慢补回来。'),
    ok('{n}看起来很不错，记得趁热慢慢吃。', (t) => !!t.edible && !t.isPlace),
    ok('人间烟火最抚人心，今天这顿记一笔。'),
    ok('再忙也要把饭吃好，这比什么都要紧。'),
    ok('今天的快乐很具体，就藏在眼前的{n}里。', (t) => !!t.edible && !t.isPlace),
    ok('一餐一饭都算数，日子就是这样暖起来的。'),
  ],
  fruit: [
    ok('今天的维 C 已到账，身体会谢谢你的。'),
    ok('清清爽爽的一口甜，刚好配今天的心情。'),
    ok('{n}自由达成，生活又甜了一点。', (t) => !!t.sweetTreat && !t.isPlace),
    ok('吃点新鲜水灵的，整个人都跟着轻快起来。'),
    ok('认真吃水果的一天，值得给自己点个赞。'),
    ok('季节把最好的味道，悄悄藏进了{n}里。', (t) => !!t.edible && !t.isPlace),
    ok('洗干净摆好盘的那一刻，就很有生活感。'),
    ok('自然的清甜最耐吃，一口下去眉眼都舒展了。'),
    ok('今天份的新鲜补给，是清甜的{n}。', (t) => !!t.edible && !t.isPlace),
    ok('把果香留进手账页，今天也是元气满满的一天。'),
    ok('挑到了合心意的{n}，小确幸喜加一。', (t) => !!t.edible && !t.isPlace),
  ],
  dessert: [
    ok('甜食装在另一个胃里，从来不占地方。'),
    ok('给自己一点小奖励，不需要特别找理由。'),
    ok('快乐有时候很简单，一口{n}就够了。', (t) => !!t.edible && !t.isPlace),
    ok('今天辛苦啦，吃点甜的哄哄自己。'),
    ok('热量的事，留给明天的自己去操心吧。'),
    ok('{n}的一点甜，刚好把平淡的日子点亮。', (t) => !!t.edible && !t.isPlace),
    ok('生活偶尔微苦，幸好还有甜品兜底。'),
    ok('小心翼翼挖下一勺的时候，仪式感拉满了。'),
    ok('这大概就是今天最温柔的糖分补给。'),
    ok('没有什么坏情绪，是一份{n}哄不好的。', (t) => !!t.edible && !t.isPlace),
    ok('甜度刚刚好，不腻，很治愈。'),
    ok('把这份甜存进手账，翻出来看也会开心。'),
  ],
  drink: [
    ok('喝一口，慢慢回血。', (t) => !!t.drinkable),
    ok('记得好好补水，这一条今天算你超额完成。', (t) => !!t.drinkable),
    ok('这杯{n}在手，心情先好了一半。', (t) => !!t.drinkable && !t.isPlace),
    ok('吨吨吨，把琐碎的小烦恼也一起咽下去。', (t) => !!t.drinkable),
    ok('补充水分，也顺便补充一点好心情。', (t) => !!t.drinkable),
    ok('捧在手心里的温度，让节奏慢了半拍。'),
    ok('喜欢的杯子装什么都好喝，连心情也透亮了。', (t) => !t.drinkable),
    ok('顺手记下这只{n}，日常喝水也有了仪式感。', (t) => !t.drinkable && !t.isPlace),
    ok('第一口下去最治愈，今天也算圆满了一小块。', (t) => !!t.drinkable),
    ok('忙里偷闲喝口{n}，给自己放五分钟小假。', (t) => !!t.drinkable && !t.isPlace),
    ok('把时间泡进杯子里，不着急，慢慢来。'),
    ok('今日份快乐水已签收，干杯。', (t) => !!t.drinkable),
  ],
  coffee: [
    ok('咖啡因已到账，剩下的交给清醒的自己。', (t) => !!t.drinkable),
    ok('还没完全开机？喝完这杯再慢慢说。', (t) => !!t.drinkable),
    ok('一杯{n}下肚，整个人都重新接上电了。', (t) => !!t.drinkable && !t.isPlace),
    ok('有咖啡香气的日子，再忙也算从容体面。'),
    ok('这一杯的时间，是稳稳属于自己的。', (t) => !!t.drinkable),
    ok('闻到咖啡香的那几秒，心就先静下来了。'),
    ok('靠这杯{n}续上今日份精神头。', (t) => !!t.drinkable && !t.isPlace),
    ok('趁手的{n}在手边，自己动手也格外有仪式感。', (t) => !t.drinkable && !t.isPlace),
    ok('苦味散开之后，回甘刚刚好。', (t) => !!t.drinkable),
    ok('找个舒服的角落坐一会儿，不赶时间。'),
    ok('今日份打工搭子已就位，稳稳当当。', (t) => !!t.drinkable),
    ok('拉花也好，冰块碰撞也好，都是今天的小浪漫。', (t) => !!t.drinkable),
  ],
  cat: [
    ok('小猫咪能有什么坏心思呢。'),
    ok('今日吸猫圆满完成，烦恼自动清零。'),
    ok('被{n}看了一眼，心都软成一团了。'),
    ok('毛茸茸的小家伙今天也很营业，值得多拍几张。'),
    ok('和小猫待在一起发呆的时间，从来不算浪费。'),
    ok('揣着小手蹲在那儿，世界都安静温柔下来。'),
    ok('路过一只{n}，今天的幸运值悄悄加满。'),
    ok('只要它呼噜呼噜，天大的事也能放一放。'),
    ok('宇宙第一可爱的毛球，今天也在认真卖萌。'),
    ok('悄悄存下这张猫片，留着以后随时回血。'),
    ok('柔软的毛毛和慢悠悠的哈欠，专治一切不开心。'),
  ],
  dog: [
    ok('摇着尾巴的小天使，今天也把快乐写在脸上。'),
    ok('被热情的{n}狠狠治愈的一天。'),
    ok('它永远这么高兴，像每次都是第一次见到你。'),
    ok('今日撸狗达成，嘴角不自觉往上翘。'),
    ok('修勾的快乐总是直来直去，看着看着自己也笑了。'),
    ok('湿漉漉的眼睛一望过来，什么脾气都没啦。'),
    ok('和{n}打了个招呼，步子都变轻快了。'),
    ok('毛茸茸的小太阳，走到哪儿都自带暖意。'),
    ok('它奔跑起来的时候，风好像都是快乐的。'),
    ok('今天也被忠诚又热烈的善意包围了。'),
    ok('存下这张笑脸，心情阴天的时候拿出来晒晒。'),
  ],
  animal: [
    ok('偶遇一只小可爱，今天的运气真不错。'),
    ok('你好呀，今天刚遇见的{n}。'),
    ok('大自然悄悄塞过来的一个小惊喜。'),
    ok('被萌到了，忍不住放轻脚步多看两眼。'),
    ok('愿意为小生命停下脚步的人，心都很柔软。'),
    ok('它自顾自地忙活，一点也不知道自己有多可爱。'),
    ok('平凡路途上的小小奇遇，赶紧记进手账。'),
    ok('和{n}打了个照面，今天多了点童话感。'),
    ok('世界很大，幸好还有这些灵动的小邻居。'),
    ok('静静看一会儿，心里的浮躁就慢慢落下来了。'),
    ok('把这次可爱的偶遇，认认真真贴进今天。'),
  ],
  plant: [
    ok('它在安安静静地生长，你也是。', (t) => !t.isPlace),
    ok('路边不起眼的小美好，今天被你接住了。'),
    ok('给视线加一点自然色，心也跟着舒展开来。'),
    ok('{n}开得正好，今天也是。', (t) => !!t.blooming),
    ok('花花草草从不催促谁，只是安静地好看。'),
    ok('一低头撞见这抹温柔，季节就有了实感。'),
    ok('把一束春光似的{n}留住，房间都亮堂起来。', (t) => !!t.blooming),
    ok('看着小叶子慢慢舒展，日子也有了向上的劲儿。', (t) => !t.blooming && !t.isPlace),
    ok('有植物陪着的角落，连呼吸都清爽几分。'),
    ok('不慌不忙地扎根、发芽，时间自会给答案。', (t) => !t.isPlace),
    ok('留住今天的{n}，就算花期过了也还在手账里。', (t) => !!t.blooming),
    ok('阳光落在枝叶上的时候，什么都不用多想。'),
  ],
  stationery: [
    ok('文具控的快乐，向来这么朴素又踏实。'),
    ok('趁手的小工具备齐了，接下来就看你的啦。'),
    ok('新{n}到手，突然很想认认真真写点什么。', (t) => !!t.writable),
    ok('喜欢落笔有声的人，日子也过得格外认真。'),
    ok('手账桌上的好搭子，今天又多了一位。'),
    ok('纸张和笔尖摩挲的质感，再多屏幕也替代不了。', (t) => !!t.writable),
    ok('把喜欢的{n}摆整齐，心里的秩序感就回来了。', (t) => !t.isPlace),
    ok('零零碎碎的小文具，拼起了独属于自己的小天地。'),
    ok('挑文具时的那点欢喜，不管几岁都不会变。'),
    ok('慢慢贴、慢慢记，留住手边摸得着的日常。'),
    ok('看着桌面一点点变好看，干活都多了几分盼头。'),
  ],
  book: [
    ok('读几页算几页，好书从来不会催你赶路。'),
    ok('翻开书页的那一刻，就推开了另一个世界的门。'),
    ok('今天也给精神世界喂了一顿好饭。'),
    ok('把手机放远一点，这段安静的时间只归自己。'),
    ok('慢慢读，打动你的句子自然会留下来。'),
    ok('纸页翻动的沙沙声，是最好听的白噪音。'),
    ok('和{n}待上一会儿，脑子里的杂音都轻了。'),
    ok('书里藏着别人走过的远方，也照见自己的日常。'),
    ok('哪怕只读了薄薄几页，心也踏实了不少。'),
    ok('逛进书香里的时光，连脚步都不自觉慢下来。', (t) => !!t.isPlace),
    ok('把今天的阅读切片收好，留待日后翻看。'),
  ],
  digital: [
    ok('陪我连轴转的好搭子，今天也辛苦啦。'),
    ok('和{n}相处的一天，记得抬头让眼睛歇一歇。', (t) => !!t.screenDevice),
    ok('设备电量满满，人也要保持元气在线。'),
    ok('忙里偷闲随手拍一张，今日摸鱼小目标达成。'),
    ok('工具趁手，繁琐的事情就顺了一大半。'),
    ok('定格瞬间也好，陪伴日常也好，多亏有{n}在。', (t) => !t.screenDevice && !t.isPlace),
    ok('按下快门存住此刻，生活就多了一格底片。'),
    ok('桌面上的老伙计，见证了多少专注的时刻。'),
    ok('关掉多余的弹窗，留一点时间给眼前的生活。', (t) => !!t.screenDevice),
    ok('小小一件{n}，把日常的幸福感悄悄拉高了一截。', (t) => !t.isPlace),
    ok('科技负责提高效率，手账负责留住温度。'),
  ],
  clothing: [
    ok('今天的穿搭顺眼又自在，值得记上一笔。', (t) => t.wearable !== false),
    ok('穿上合心意的行头，推门出去都多一点自信。', (t) => t.wearable !== false),
    ok('就爱这件{n}，舒服好看，没什么道理可讲。', (t) => !!t.garmentPiece),
    ok('挑到心头好的快乐，至少能稳稳持续一整天。'),
    ok('认真打理自己的外表，首先是取悦自己。'),
    ok('今日份随身好物是{n}，好看又好搭。', (t) => !t.garmentPiece && !t.isPlace),
    ok('带着喜欢的{n}出门，路上都多了点期待。', (t) => t.wearable === false && !t.isPlace),
    ok('衣角带风，步履轻快，今天也是清爽的自己。', (t) => t.wearable !== false),
    ok('哪怕只是寻常出门，也要挑喜欢的配饰同行。'),
    ok('实用又顺眼的小物件，陪我走过晴天和雨天。'),
    ok('审美落进日常里，每一天都不算将就。'),
  ],
  beauty: [
    ok('清清爽爽的精致感，从这一小步开始。'),
    ok('好好照顾皮肤，也顺便好好照顾今天的心情。'),
    ok('{n}安排上，今天也要神采奕奕的。', (t) => !t.isPlace),
    ok('认真对待自己的人，时间总会多偏爱一点。'),
    ok('变好看这件事不用急，贵在每天一点小坚持。'),
    ok('闻着舒服的香气，连睡前或出门都变得温柔起来。'),
    ok('细节里的小讲究，只有自己最懂那份开心。'),
    ok('低头看见好看的指尖或气色，心情瞬间亮一格。'),
    ok('把疲惫洗掉，留一张干干净净的好状态。'),
    ok('取悦自己这件事，花多少心思都值得。'),
    ok('今日份精致打卡，状态在线。'),
  ],
  home: [
    ok('家里的寻常小角落，藏着最让人安心的日常。'),
    ok('随手收拾妥当，心情也跟着清清爽爽。'),
    ok('回到自己的小窝，紧绷的肩膀一下就松开了。'),
    ok('舒舒服服宅在家里，也是高质量的一天。'),
    ok('热气腾腾的日子，就是由这些小物件撑起来的。'),
    ok('柔和的光落在{n}上，屋子里满是安稳感。', (t) => !t.isPlace),
    ok('把房间布置成喜欢的样子，每天回家都是度假。'),
    ok('窗明几净，器物顺手，平凡日子就有了光泽。'),
    ok('外面的世界再吵，关上门就是自己的安全区。'),
    ok('喜欢这种不慌不忙、被熟悉气息包裹的时刻。'),
    ok('添置一点称心的小东西，幸福感立竿见影。'),
  ],
  kitchen: [
    ok('厨房里升起的烟火气，最能安抚忙碌的心。'),
    ok('自己动手丰衣足食，做出来的味道格外香。'),
    ok('今日小当家准时上线，给自己加鸡腿。'),
    ok('愿意花心思下厨的人，一定也在认真热爱生活。'),
    ok('开火！今天的满足感是自己亲手做出来的。'),
    ok('锅碗瓢盆轻轻碰撞，奏响今天最踏实的背景音。'),
    ok('有趁手的{n}帮忙，下厨也变成一件解压的事。', (t) => !t.isPlace),
    ok('洗洗切切的时候，脑子反而得到了最好的休息。'),
    ok('不用多复杂的菜式，热乎干净就是家的味道。'),
    ok('把厨房收拾得干干净净，成就感不输做完大项目。'),
    ok('一蔬一饭亲手料理，日子过得有滋有味。'),
  ],
  toy: [
    ok('不管几岁，童心未泯都是很珍贵的超能力。'),
    ok('{n}也太可爱了吧，带回家一点都不亏。', (t) => !!t.takeHome),
    ok('成熟的大人，也完全可以拥有幼稚的快乐。'),
    ok('摆在手边陪着自己，连空气都变得软乎乎的。', (t) => !!t.takeHome),
    ok('可可爱爱没有脑袋，看一眼烦恼自动退散。'),
    ok('为心爱的小东西买单，每一分都是情绪价值。', (t) => !!t.takeHome),
    ok('把童话感装进日常，今天也是被可爱包围的一天。'),
    ok('拆开惊喜的那几秒，快乐纯粹得像小时候。', (t) => !!t.takeHome),
    ok('一眼戳中心巴的{n}，必须拥有手账专属席位。'),
    ok('偶尔在游乐与梦幻里放空，给心里充充电。', (t) => !t.takeHome),
    ok('有喜欢的小家伙坐镇桌面，今天心情稳赢。', (t) => !!t.takeHome),
  ],
  sport: [
    ok('迈出第一步动起来的那一刻，今天就已经赢了。'),
    ok('畅快淋漓出一身汗，积攒的烦恼也蒸发了一大半。'),
    ok('今日份运动打卡完成，未来的自己会感谢现在。'),
    ok('好状态没有捷径，都是一次次坚持攒出来的。'),
    ok('身体最诚实，你流过的每一滴汗它都记得。'),
    ok('把精力释放出去，整个人反而更轻盈有劲了。'),
    ok('带上{n}去吹吹风，筋骨舒展了心情也敞亮。', (t) => !t.isPlace),
    ok('不纠结配速和成绩，动起来本身就很酷。'),
    ok('呼吸和心跳同频的时候，杂念全都追不上你。'),
    ok('给久坐的身体松松绑，今晚一定能睡个好觉。'),
    ok('运动后的多巴胺，是最健康免费的快乐源泉。'),
  ],
  music: [
    ok('今日份生活 BGM 已就位，氛围感刚刚好。'),
    ok('旋律一响起来，寻常的一天就有了电影感。'),
    ok('戴上耳朵的滤镜，给忙碌的自己放个小假。'),
    ok('花在{n}上的时间不会骗人，今天又熟练了一点。', (t) => !t.isPlace),
    ok('有些说不出口的细碎情绪，只有音乐稳稳接得住。'),
    ok('几个音符轻轻落下，心里的褶皱就被抚平了。'),
    ok('拨响琴弦或按下播放键，世界瞬间安静又辽阔。'),
    ok('把这一刻听见的好心情，连同画面一起存下来。'),
    ok('不管晴天雨天，有音乐陪着就不算孤单。'),
    ok('沉浸在节奏里的时刻，时间总是过得特别快。'),
    ok('值得反复单曲循环的一段好时光。'),
  ],
  travel: [
    ok('在路上的时候，眼睛和心都是敞开的。'),
    ok('决定出发本身，就已经是很棒的一件事了。'),
    ok('哪怕只是短途出门，也算给日常透一口新鲜空气。'),
    ok('换一片街景呼吸，连攒着的小疲惫都散得很快。'),
    ok('好风景不只在终点，也在慢悠悠晃过去的路上。'),
    ok('收好这张{n}，把出发的心跳留在手账页里。', (t, c) => !t.isPlace && c.name.endsWith('票')),
    ok('车窗外流动的光影，是最耐看的无声电影。'),
    ok('去没去过的地方走走，生活就多了一页新故事。'),
    ok('步履不停，今天又把地图点亮了一小块。'),
    ok('带着好心情上路，去哪儿都是好天气。'),
    ok('记录下一段路程，以后翻看都是鲜活的记忆。'),
  ],
  scenery: [
    ok('让人忍不住停下脚步、多看两眼的好风景。'),
    ok('眼睛被温柔地治愈了，今天这趟门没白出。'),
    ok('站在开阔的天地间，手头那点烦恼瞬间变小了。'),
    ok('咔嚓一声，把这一刻的风和光影妥帖存好。'),
    ok('难得的好景致，刚好被路过的你稳稳接住。'),
    ok('抬起头看看天和远方，紧绷的神经就松了绑。'),
    ok('眼前的{n}太美，光看照片都能想起当时的微风。'),
    ok('大自然是最好的调色师，随手一拍都是明信片。'),
    ok('什么都不用想，静静发呆五分钟就很幸福。'),
    ok('人间值得的瞬间，今天又收集到了一个。'),
    ok('把眼睛看到的辽阔，折进今天这一页手账里。'),
  ],
  shop: [
    ok('漫无目的地逛一逛，就算空手而归也很开心。'),
    ok('人间烟火气最热闹的地方，藏着满满的生活感。'),
    ok('路过顺手记一笔，今天也是认真参与生活的一天。'),
    ok('收获了合心意的小战利品，快乐结结实实。'),
    ok('逛街最大的乐趣，就在于转角偶遇未知的惊喜。'),
    ok('在{n}里慢慢挑、慢慢看，时间不知不觉就溜走了。', (t) => !!t.isPlace),
    ok('推着满满当当的收获，安全感和幸福感双双拉满。', (_t, c) => c.name.includes('车') || c.name.includes('袋')),
    ok('不用赶行程的闲逛，是给自己最好的周末感。'),
    ok('看看琳琅满目的架子，心里的烦心事都被挤走了。'),
    ok('留下一张纪念，记下今天热热闹闹的好心情。'),
    ok('生活需要一点新鲜感，出门走走总有新发现。'),
  ],
  health: [
    ok('身体舒舒服服最重要，其他事情都可以慢半拍。'),
    ok('按时吃药、好好喝水，早点满血复活呀。', (t, c) => !!t.medicine || c.mood === 'sick'),
    ok('照顾好自己的身体，是一切快乐的底气。'),
    ok('愿每一天都健健康康、平平安安，比什么都要紧。'),
    ok('累了不舒服的时候，就大大方方允许自己歇一歇。'),
    ok('把日常小习惯坚持好，身体会一点点回馈你。', (t) => !t.medicine),
    ok('备好{n}在手边，给自己多添一份安心感。', (t) => !t.medicine && !t.isPlace),
    ok('好好睡觉、规律作息，就是最高级的养生。'),
    ok('今天也在认真关照自己的身心状态。'),
    ok('放慢脚步深呼吸，温柔对待辛劳的自己。'),
    ok('把健康放在第一位，日子才能稳稳往前走。'),
  ],
  generic: [
    ok('平凡的一天里，也有值得认真记下来的小事。'),
    ok('能被你停下来拍到的，都是今天闪光的小确幸。'),
    ok('细碎的生活切片攒多了，就成了温暖的日子。'),
    ok('看似普通，但细想起来其实很可爱的一天。'),
    ok('今天份的小小发现，先妥帖地存在这一页。'),
    ok('愿意花心思记录的人，日子永远不会过得太潦草。'),
    ok('把视线留给身边的细节，每天都有新鲜感。'),
    ok('留下一张小贴纸，给今天的记忆打个书签。'),
    ok('{n}，今天也被认认真真记进手账啦。'),
    ok('今天和{n}打了个照面，值得专门记上一笔。'),
    ok('有{n}出现的今天，不算千篇一律。'),
    ok('{n}落在这一页，今天的日常就多了点具体内容。'),
  ],
}

// 视觉氛围与天气/心情专属补充句（在满足条件时合入候选池，让评语更懂照片现场感）
const VIBE_LINES: Partial<Record<VibeKey, LineRule[]>> = {
  hot_steaming: [
    ok('冒着热气的瞬间最诱人，暖意从手心一路传到胃里。', (t, c) =>
      c.cat === 'food' || c.cat === 'drink' || c.cat === 'coffee' || !!t.edible || !!t.drinkable,
    ),
    ok('热气腾腾端上来的时候，幸福感简直肉眼可见。', (_t, c) => c.cat === 'food' || c.cat === 'kitchen'),
  ],
  iced_cool: [
    ok('冰冰凉凉一口下去，整个人瞬间清爽透亮。', (t, c) =>
      (c.cat === 'drink' || c.cat === 'coffee' || c.cat === 'dessert') && (!!t.drinkable || !!t.edible),
    ),
    ok('听见冰块轻轻碰撞的声音，燥热一下就散了。', (t, c) => (c.cat === 'drink' || c.cat === 'coffee') && !!t.drinkable),
  ],
  cozy_desk: [
    ok('守着一方整洁舒服的小书桌，心也很容易静下来。', (_t, c) =>
      c.cat === 'stationery' || c.cat === 'book' || c.cat === 'digital' || c.cat === 'coffee',
    ),
  ],
  sunny_outdoor: [
    ok('阳光慷慨地洒下来，连影子都显得精神奕奕。'),
    ok('趁着好阳光出门晃晃，把好心情晒得蓬松暖和。', (_t, c) =>
      c.cat === 'scenery' || c.cat === 'plant' || c.cat === 'travel' || c.cat === 'sport',
    ),
  ],
  warm_night: [
    ok('暖黄色的灯光一亮，夜晚就多了几分温柔的松弛感。'),
    ok('白天的忙碌告一段落，夜晚的时间只属于自己。'),
  ],
  rainy_window: [
    ok('听着外面的雨声待在屋里，安心感翻倍。'),
  ],
  cute_plush: [
    ok('软乎乎、圆滚滚的可爱劲儿，看一眼心都要化了。', (_t, c) =>
      c.cat === 'toy' || c.cat === 'cat' || c.cat === 'dog' || c.cat === 'animal',
    ),
  ],
  feast_share: [
    ok('满满当当摆了一桌，热闹和美味今天全都占齐了。', (_t, c) => c.cat === 'food' || c.cat === 'dessert'),
  ],
  fresh_bloom: [
    ok('生机勃勃的颜色映进眼里，呼吸都跟着清甜起来。', (_t, c) => c.cat === 'plant' || c.cat === 'scenery'),
  ],
  retro_film: [
    ok('自带故事感的光影色调，像从旧电影里截出来的一帧。'),
  ],
}

const WEATHER_LEADS: Record<string, string[]> = {
  rainy: ['淅淅沥沥的下雨天。', '窗外飘着小雨。'],
  stormy: ['外面风雨交加，幸好手边有安稳的小确幸。'],
  snowy: ['下雪天，世界都变得轻声细语。', '冷飕飕的雪天里，更懂温暖的可贵。'],
  sunny: ['阳光明媚的好天气。', '晴朗通透的一天。'],
  rainbow: ['今天遇见彩虹的好运气！'],
  foggy: ['雾蒙蒙的天气，节奏也跟着慢了半拍。'],
}

const MOOD_LEADS: Record<string, string[]> = {
  sad: ['心情有点低落也没关系，抱抱今天的自己。', '慢慢来，允许自己偶尔不开心。'],
  angry: ['深呼吸松口气，别让小插曲偷走好心情。'],
  sleepy: ['困困的一天，记得今晚早点钻进被窝。'],
  yawn: ['有点犯困的时刻，给身心充个小电。'],
  sick: ['身体不太舒服的日子，一切以休息为先。'],
  loved: ['心里软乎乎、充满喜欢的一天。'],
  yummy: ['今日份馋虫大满足！'],
  mindblown: ['今天遇到了让人眼前一亮的瞬间！'],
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
  ['慢悠悠的周日。', '周末的尾巴，好好享受当下。'],
  ['周一也没有亏待自己。', '新的一周，稳稳开了个好头。'],
  ['平平淡淡却踏实的周二。', '周二啦，按自己的节奏走。'],
  ['不知不觉一周过半啦。', '周三中场休息，给自己打打气。'],
  ['周四了，再坚持一下下。', '离周末越来越近啦。'],
  ['快乐星期五！', '周五啦，紧绷了一周终于能松口气。'],
  ['不赶时间的周六。', '周末愉快，时间全归自己支配。'],
]

const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]

/** 这些类别名太笼统，嵌进句子里读着别扭（「今天的午饭是美食」），只有它们的时候就不提名字 */
export const VAGUE_NAMES = new Set([
  '美食',
  '蔬果',
  '甜点',
  '饮品',
  '阅读',
  '数码',
  '穿搭',
  '美妆',
  '家居',
  '厨房',
  '运动',
  '音乐',
  '出行',
  '风景',
  '逛逛',
  '健康',
  '日常',
  '一盘好吃的',
  '一碗好吃的',
])

const pad2 = (n: number) => String(n).padStart(2, '0')
const dateKeyOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

function parsePageNoon(pageDate: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(pageDate.trim())
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const out = new Date(y, mo - 1, d, 12, 0, 0, 0)
  return out.getFullYear() === y && out.getMonth() === mo - 1 && out.getDate() === d ? out : null
}

/**
 * 通用校准 Top-3 类别聚合算法：
 * 杜绝大类（如 animal/dog/home 含几十上百个细项）靠长尾微弱概率累加压倒高置信度具体单品的旧缺陷！
 */
export function aggregateTopConcepts(
  entries: readonly { thing: Thing; prob: number }[],
  opts: {
    minConceptProb?: number
    candidateThreshold?: number
    catThreshold?: number
    nameThreshold?: number
  } = {},
): Recognition {
  if (!entries.length) return { thing: null, candidates: [] }

  const minConceptProb = opts.minConceptProb ?? 0.002
  const candidateThreshold = opts.candidateThreshold ?? 0.035
  const catThreshold = opts.catThreshold ?? 0.24
  const nameThreshold = opts.nameThreshold ?? 0.14

  // 1. 同名概念合并（仅聚合前 2 个同义子项，避免 ImageNet 多序号虚胖）
  const byKey = new Map<string, { thing: Thing; probs: number[] }>()
  for (const { thing, prob } of entries) {
    if (prob < minConceptProb) continue
    const key = `${thing.category}/${thing.name}`
    let g = byKey.get(key)
    if (!g) {
      g = { thing, probs: [prob] }
      byKey.set(key, g)
    } else {
      g.probs.push(prob)
    }
  }

  const concepts: { thing: Thing; sum: number }[] = []
  for (const g of byKey.values()) {
    g.probs.sort((a, b) => b - a)
    const sum = g.probs[0] + (g.probs[1] ?? 0) * 0.65 + (g.probs[2] ?? 0) * 0.35
    concepts.push({ thing: g.thing, sum })
  }
  concepts.sort((a, b) => b.sum - a.sum)
  if (!concepts.length) return { thing: null, candidates: [] }

  const candidates = concepts
    .filter((c) => c.sum >= candidateThreshold)
    .slice(0, 4)
    .map((c) => c.thing)

  // 2. 每个 Category 严格只取 Top-3 概念得分做衰减加权（绝不累加长尾！）
  const perCat = new Map<Category, number[]>()
  for (const c of concepts) {
    const arr = perCat.get(c.thing.category)
    if (!arr) perCat.set(c.thing.category, [c.sum])
    else if (arr.length < 3) arr.push(c.sum)
  }

  let bestCat: Category | null = null
  let bestCatScore = 0
  let bestCatRawTop3 = 0
  for (const [c, top] of perCat) {
    const rawTop3 = (top[0] ?? 0) + (top[1] ?? 0) + (top[2] ?? 0)
    const weighted = (top[0] ?? 0) + (top[1] ?? 0) * 0.55 + (top[2] ?? 0) * 0.3
    if (weighted > bestCatScore) {
      bestCat = c
      bestCatScore = weighted
      bestCatRawTop3 = rawTop3
    }
  }

  const topConcept = concepts[0]

  // 若某个具体概念自身概率已经很高（如 >= 0.22），绝不允许被另一个大类的三个微弱项凑分反超
  if (topConcept.sum >= 0.22 && (!bestCat || topConcept.thing.category !== bestCat)) {
    const winningCatBest = concepts.find((c) => c.thing.category === bestCat)?.sum ?? 0
    if (topConcept.sum >= winningCatBest * 1.12) {
      bestCat = topConcept.thing.category
      bestCatRawTop3 = Math.max(bestCatRawTop3, topConcept.sum)
    }
  }

  if (!bestCat || (bestCatRawTop3 < catThreshold && topConcept.sum < 0.2)) {
    return { thing: null, candidates, confidence: topConcept.sum }
  }

  const bestInCat = concepts.find((n) => n.thing.category === bestCat)!
  const thing: Thing =
    bestInCat.sum >= nameThreshold
      ? bestInCat.thing
      : { name: CATEGORY_NAME[bestCat], category: bestCat, traits: inferTraits(CATEGORY_NAME[bestCat], bestCat) }

  const deduped: Thing[] = [thing]
  for (const c of candidates) {
    if (c.name !== thing.name && deduped.length < 4) deduped.push(c)
  }
  return { thing, candidates: deduped, confidence: bestInCat.sum }
}

/**
 * 从模型输出向量挑出靠谱识别结果：
 * - 若传入开放词表 concepts，按词表概念聚合 Top-3
 * - 若未传 concepts 且长度为 1000，兼容旧 ImageNet-1k 概率向量并同样执行 Top-3 去偏聚合
 */
export function resolveThing(probs: ArrayLike<number> | null, concepts?: readonly VocabConcept[]): Recognition {
  if (!probs?.length) return { thing: null, candidates: [] }

  if (concepts && concepts.length === probs.length) {
    const entries: { thing: Thing; prob: number }[] = []
    for (let i = 0; i < probs.length; i++) {
      const p = probs[i]
      if (p < 0.001) continue
      const c = concepts[i]
      entries.push({
        thing: { name: c.name, category: c.category, traits: c.traits ?? inferTraits(c.name, c.category) },
        prob: p,
      })
    }
    return aggregateTopConcepts(entries, {
      minConceptProb: 0.0015,
      candidateThreshold: 0.028,
      catThreshold: 0.16,
      nameThreshold: 0.075,
    })
  }

  const entries: { thing: Thing; prob: number }[] = []
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i]
    if (p < 0.002) continue
    const thing = thingOf(i)
    if (thing) entries.push({ thing, prob: p })
  }
  return aggregateTopConcepts(entries, {
    minConceptProb: 0.002,
    candidateThreshold: 0.04,
    catThreshold: 0.28,
    nameThreshold: 0.16,
  })
}

// 非默认人设（轻松吐槽 / 简短诗意 / 吃货日常）分品类模板池，同样严格遵循语义槽位安全规则
const PERSONA_LINES: Record<Exclude<CommentPersona, 'warm'>, Record<Category, LineRule[]>> = {
  witty: {
    food: [
      ok('减肥大业今天先战略性休假一天。'),
      ok('这口{n}下去，热量和烦恼双双失忆。', (t) => !!t.edible && !t.isPlace),
      ok('干饭不积极，思想有问题，今日考核通过。'),
      ok('嘴上说着随便吃点，筷子倒是很诚实。'),
      ok('{n}一上桌，手机先吃，理智后退。', (t) => !!t.edible && !t.isPlace),
      ok('碳水是人类文明的伟大发明，反驳无效。'),
      ok('今天唯一的正经 KPI：把眼前这顿干完。'),
    ],
    fruit: [
      ok('吃点水果假装自己是个自律养生人。'),
      ok('{n}已就位，今天的健康进度条勉强涨了 5%。', (t) => !!t.edible && !t.isPlace),
      ok('维 C 到账，熬夜的良心稍微安稳了一点点。'),
      ok('达成{n}自由的一天，嘴角比平时难压。', (t) => !!t.sweetTreat && !t.isPlace),
      ok('洗好切好摆好盘，仪式感大于吃本身。'),
      ok('脆甜多汁，大自然终于没在味道上敷衍我。'),
    ],
    dessert: [
      ok('主食胃已经满了，但甜品胃刚刚开机。'),
      ok('这份{n}零卡——只要我不看配料表就是零卡。', (t) => !!t.edible && !t.isPlace),
      ok('糖分是合法外挂，今天准许开一次挂。'),
      ok('吃{n}的时候，明天的健身计划自动静音。', (t) => !!t.edible && !t.isPlace),
      ok('生活已经够苦了，这口甜我理直气壮。'),
      ok('小勺一挖，情绪值瞬间从及格线飙到满分。'),
    ],
    drink: [
      ok('成年人的回血方式：吨吨吨，先续命再说。', (t) => !!t.drinkable),
      ok('这杯{n}喝下去，今天又勉强可以原谅世界了。', (t) => !!t.drinkable && !t.isPlace),
      ok('八杯水KPI完成度未知，但快乐水绝不缺席。', (t) => !!t.drinkable),
      ok('好杯子配好心情，白开水都能喝出高级感。', (t) => !t.drinkable),
      ok('新宠{n}上线，今天喝水都积极了三倍。', (t) => !t.drinkable && !t.isPlace),
      ok('嘴里没味的时候，喝口{n}比讲道理管用。', (t) => !!t.drinkable && !t.isPlace),
      ok('手里捧着点喝的，安全感直接拉满。'),
    ],
    coffee: [
      ok('今日份人类启动液已注入，请勿在喝完前找我。', (t) => !!t.drinkable),
      ok('一杯{n}续命成功，灵魂终于赶上肉体上班了。', (t) => !!t.drinkable && !t.isPlace),
      ok('咖啡因在血管里蹦迪，大脑宣布正式开机。', (t) => !!t.drinkable),
      ok('苦是真的苦，但清醒也是真的清醒。', (t) => !!t.drinkable),
      ok('没有这杯{n}，今天大概只能靠眼神发电。', (t) => !!t.drinkable && !t.isPlace),
      ok('装备到位，{n}一摆出来专业度先赢一半。', (t) => !t.drinkable && !t.isPlace),
      ok('咖啡香气一飘出来，摸鱼都显得很体面。'),
    ],
    cat: [
      ok('这位毛茸茸的房东今天表情依然很拽。'),
      ok('被{n}赐予了一个正眼，本日 KPI 提前完成。'),
      ok('它什么都不用干，光喘气就能月入百万夸夸。'),
      ok('猫主子今日营业状态：看心情，大概率不理人。'),
      ok('遇到一只{n}，脚步自动锁死三分钟。'),
      ok('人类拼命内卷，它负责在阳光下揣手发呆。'),
    ],
    dog: [
      ok('快乐小狗永远满电，不像人类动不动就低电量。'),
      ok('被{n}的热情撞了个满怀，电量直接充爆。'),
      ok('它摇尾巴的频率，已经超过我大脑的转速了。'),
      ok('修勾看世界自带滤镜：人！好人！贴贴！'),
      ok('今天和{n}建交成功，双方都很满意。'),
      ok('要是我也有它一半没心没肺，烦恼早失业了。'),
    ],
    animal: [
      ok('路遇一位不知名的萌物，先拍为敬。'),
      ok('你好呀{n}，今天也在认真当大自然 NPC 吗。'),
      ok('它好像完全没把人类放在眼里，挺好，很有个性。'),
      ok('本来赶着路呢，被这小家伙硬控了三十秒。'),
      ok('今日奇遇：{n}本尊现身，可爱度超标。'),
      ok('大自然随机刷新的彩蛋，手快有手慢无。'),
    ],
    plant: [
      ok('它连早起打卡都不用，光晒太阳就这么好看。', (t) => !t.isPlace),
      ok('{n}开得这么嚣张，不拍一张都显得我不礼貌。', (t) => !!t.blooming),
      ok('看两眼绿色假装护眼成功，心理作用拉满。'),
      ok('路边随便长长都比我精心打理还精神。', (t) => !t.isPlace),
      ok('今日份自然美学由{n}倾情赞助。', (t) => !t.isPlace),
      ok('植物不内耗，有光就长，建议人类全文背诵。', (t) => !t.isPlace),
    ],
    stationery: [
      ok('买文具的时候：我即将成为高效自律大师。'),
      ok('新{n}到位，字好不好看另说，装备不能输。', (t) => !!t.writable),
      ok('差生文具多？不，这叫情绪生产力投资。'),
      ok('把{n}排得整整齐齐，莫名觉得人生也掌控了。', (t) => !t.isPlace),
      ok('文具控的尽头就是买回来供着舍不得用。'),
      ok('桌面变好看的瞬间，干活意愿飙升 0.5%。'),
    ],
    book: [
      ok('翻开书的那一刻，气质先自动升级一档。'),
      ok('和{n}约会一会儿，手机今天先坐冷板凳。'),
      ok('买书如山倒，看书如抽丝，今天好歹抽了几页。'),
      ok('只要我看得够慢，这本好书就永远不会剧终。'),
      ok('逛进{n}里，钱包和求知欲开始激烈拔河。', (t) => !!t.isPlace),
      ok('今日精神食粮已签收，脑子表示有点撑但开心。'),
    ],
    digital: [
      ok('电量满格才有安全感，当代人的共同软肋。'),
      ok('和{n}深情对视一整天，眼睛申请工伤补贴。', (t) => !!t.screenDevice),
      ok('科技改变生活，主要是改变了我花钱的速度。'),
      ok('这件{n}买得值不值不知道，反正开心值满格。', (t) => !t.isPlace),
      ok('工欲善其事，必先给桌面换个顺眼的新搭子。'),
      ok('生产力工具已就位，至于产不产出先别问。'),
    ],
    clothing: [
      ok('今日穿搭：主打一个自己看着顺眼就完事。', (t) => t.wearable !== false),
      ok('这件{n}穿上身，走路都自带一点小风。', (t) => !!t.garmentPiece),
      ok('衣柜永远缺一件，今天这单算刚需补货。'),
      ok('带上心爱的{n}，出门气场先加两分。', (t) => !t.garmentPiece && !t.isPlace),
      ok('出门前纠结十分钟，最后还是选了最舒服这套。', (t) => t.wearable !== false),
      ok('审美在线的一天，镜子都多看了我两眼。'),
    ],
    beauty: [
      ok('精致是给自己的，别人看不看得出来无所谓。'),
      ok('{n}安排上，今天也是努力维持体面的大人。', (t) => !t.isPlace),
      ok('护肤这事就像存钱，今天先往脸上存一笔。'),
      ok('香香的、亮亮的，心情立刻上浮十个百分点。'),
      ok('认真打扮完对着镜子点点头：行，今天能见人。'),
      ok('花点心思哄自己开心，比买啥都划算。'),
    ],
    home: [
      ok('外面再精彩，也比不上自家小窝的引力大。'),
      ok('房间稍微一收拾，整个人都像重启了一遍。'),
      ok('今日宅家进度 100%，舒适度遥遥领先。'),
      ok('这只{n}摆在这儿，瞬间有了生活博主的错觉。', (t) => !t.isPlace),
      ok('只要门一关，世界和平立刻实现。'),
      ok('居家好物喜加一，懒人幸福感稳步提升。'),
    ],
    kitchen: [
      ok('今天灶台开火了，外卖软件感到一丝危机。'),
      ok('有{n}助攻，我离中华小当家只差亿点点距离。', (t) => !t.isPlace),
      ok('自己做的饭，就算咸了也是独一无二的风味。'),
      ok('下厨半小时拍照五分钟，仪式感必须到位。'),
      ok('厨房烟火一冒起来，打工人秒变生活家。'),
      ok('今天没炸厨房还挺好吃，值得写进光荣榜。'),
    ],
    toy: [
      ok('谁说大人不能买玩具？我挣钱不就图这个吗。'),
      ok('{n}这么可爱，带回家当桌面精神股东不过分吧。', (t) => !!t.takeHome),
      ok('钱包：你冷静点。我：你看它眼睛在叫我带它走。', (t) => !!t.takeHome),
      ok('毫无实用价值，但情绪价值直接封神。', (t) => !!t.takeHome),
      ok('把{n}收进今日战绩，童心余额依然充足。'),
      ok('成熟太累了，今天申请当三分钟小朋友。'),
    ],
    sport: [
      ok('只要迈出家门动起来，就已经战胜 80% 的懒觉。'),
      ok('汗流出来了，昨天的夜宵应该也抵消了一点吧。'),
      ok('带上{n}运动打卡，朋友圈自律人设稳住了。', (t) => !t.isPlace),
      ok('腿有点酸，但心里莫名很嚣张，这大概就是多巴胺。'),
      ok('运动前一百个借口，运动后觉得自己强得可怕。'),
      ok('今天也给这副躯壳做了次正经保养。'),
    ],
    music: [
      ok('耳机一戴，世界静音，今天的主角 BGM 上线。'),
      ok('和{n}死磕一会儿，邻里关系暂且稳定。', (t) => !t.isPlace),
      ok('有些话讲不明白，直接循环一首歌就全懂了。'),
      ok('今日份耳朵享福时刻，俗事退散。'),
      ok('旋律一响，走路都自动踩上电影转场节奏。'),
      ok('没有音乐的日子，总觉得少了点灵魂配音。'),
    ],
    travel: [
      ok('只要不在工位上，连堵车都显得眉清目秀。'),
      ok('收好这张{n}，正式宣布开启出逃副本。', (t, c) => !t.isPlace && c.name.endsWith('票')),
      ok('换个地方吹吹风，感觉脑子里的缓存都清干净了。'),
      ok('在路上就是爽，哪怕只是换个街区晃悠。'),
      ok('今天成功把自己从日常地图里刷新出去了。'),
      ok('脚步迈出去，快乐自己就跟上来了。'),
    ],
    scenery: [
      ok('肉眼看美十倍，相机今天只能算尽力局。'),
      ok('这片{n}免费给我看，大自然真是太大方了。'),
      ok('本来低头赶路，抬头直接被美得按了暂停键。'),
      ok('今日份无滤镜壁纸已由老天爷亲自派送。'),
      ok('站这儿发呆五分钟，班味瞬间淡了一半。'),
      ok('好风景不等人，幸好今天手速跟上了眼神。'),
    ],
    shop: [
      ok('说好只看不买，最后提着袋子出来也是常规操作。'),
      ok('在{n}里逛一圈，步数和快乐双双达标。', (t) => !!t.isPlace),
      ok('逛街治百病，尤其是无目的乱晃的那种。'),
      ok('钱包瘦了一点，但我的快乐胖了一圈。'),
      ok('人间烟火气最浓的地方，连发呆都很热闹。'),
      ok('今天又给本地消费事业贡献了微薄力量。'),
    ],
    health: [
      ok('年纪轻轻就开始懂养生的含金量了。'),
      ok('乖乖吃药喝水，争取明天恢复出厂设置。', (t, c) => !!t.medicine || c.mood === 'sick'),
      ok('手边备好{n}，安全感比啥都实在。', (t) => !t.medicine && !t.isPlace),
      ok('身体发来温和提醒：今天别太拼，准你早点躺平。'),
      ok('早睡早起还在努力中，但照顾好自己从现在开始。'),
      ok('健康是 1，其他都是后面的 0，今天先把 1 守住。'),
    ],
    generic: [
      ok('平平无奇的一天，但被我抓到了一个亮点。'),
      ok('今日份{n}已归档，档案编号：随便但开心。'),
      ok('生活随机掉落的{n}，先截个图留作证据。'),
      ok('别问为啥拍{n}，问就是当时觉得很有意思。'),
      ok('记一笔{n}，证明今天没有在自动巡航。'),
      ok('虽然不是什么大事，但就是想贴进这一页。'),
      ok('日常碎片喜加一，凑够一百块召唤好心情。'),
    ],
  },

  poetic: {
    food: [
      ok('一碗烟火气，落进寻常暮色里。'),
      ok('尝一口{n}，把这一刻的暖意留住。', (t) => !!t.edible && !t.isPlace),
      ok('四季更迭，唯有一餐热饭最安稳。'),
      ok('热气漫过桌角，时间慢了一寸。'),
      ok('{n}香氤氲，平凡日子也有了回甘。', (t) => !!t.edible && !t.isPlace),
      ok('慢食细咽，人间至味原本清欢。'),
    ],
    fruit: [
      ok('枝头的一点清甜，落进了今日掌心。'),
      ok('{n}带着微凉果香，像咬住一角晴光。', (t) => !!t.edible && !t.isPlace),
      ok('时令不语，只把甘甜藏在果肉里。'),
      ok('水润清甜，唇齿间尽是风物的信笺。'),
      ok('一盘{n}，盛着季节最轻盈的馈赠。', (t) => !!t.edible && !t.isPlace),
      ok('素净色泽里，藏着光阴晒透的甜。'),
    ],
    dessert: [
      ok('一点微甜，轻轻点亮半日流光。'),
      ok('{n}化在舌尖，像云朵落进下午的风。', (t) => !!t.edible && !t.isPlace),
      ok('白日偶有微涩，幸有这一抹温柔余甜。'),
      ok('奶油与光影交叠，留住片刻松软时光。'),
      ok('将这份{n}的甜意，折进纸页深处。', (t) => !!t.edible && !t.isPlace),
      ok('一勺清欢，便足以安顿今日心绪。'),
    ],
    drink: [
      ok('轻啜一口，心湖泛起细碎微澜。', (t) => !!t.drinkable),
      ok('杯中{n}映着天光，缓缓咽下今日清凉。', (t) => !!t.drinkable && !t.isPlace),
      ok('水色清浅，把急促的呼吸放慢半拍。', (t) => !!t.drinkable),
      ok('器物素静，盛住一室安然光阴。', (t) => !t.drinkable),
      ok('一方{n}在案头，映出日常细微的亮。', (t) => !t.drinkable && !t.isPlace),
      ok('把光阴泡进这杯{n}，任它慢慢舒展。', (t) => !!t.drinkable && !t.isPlace),
      ok('手心余温尚在，此刻无需远行。'),
    ],
    coffee: [
      ok('一缕苦香漫开，白日自此清醒。', (t) => !!t.drinkable),
      ok('{n}微温，窗外云影正缓缓移动。', (t) => !!t.drinkable && !t.isPlace),
      ok('深焙香气里，时光像细沙静静落定。'),
      ok('半盏微苦，换来午后一方清净天地。', (t) => !!t.drinkable),
      ok('案头{n}相伴，独处亦觉丰盈。', (t) => !t.drinkable && !t.isPlace),
      ok('轻抿一口{n}，把琐碎隔在杯沿之外。', (t) => !!t.drinkable && !t.isPlace),
    ],
    cat: [
      ok('它蜷在光影交界处，像一首不肯醒来的诗。'),
      ok('与{n}对望一瞬，风声都柔软下来。'),
      ok('一团蓬松暖意，安静接住白日的喧嚣。'),
      ok('猫影轻落窗台，把午后拉得很长很长。'),
      ok('偶遇这只{n}，像拾到一枚毛茸茸的句号。'),
      ok('呼噜声轻如落雨，世界忽然有了留白。'),
    ],
    dog: [
      ok('它奔向风的模样，像一束会发光的晴天。'),
      ok('{n}眼里盛着清澈欢喜，照亮这一程。'),
      ok('尾尖扫过微风，把所有阴霾轻轻拂散。'),
      ok('热忱而纯粹的目光，是人间最暖的注脚。'),
      ok('路遇{n}的片刻，心底也跟着明亮起来。'),
      ok('它不懂流年匆匆，只把此刻活得滚烫。'),
    ],
    animal: [
      ok('与一方小小生灵擦肩，万物皆有灵犀。'),
      ok('{n}静静掠过视野，像自然落下的轻笔。'),
      ok('放轻脚步的瞬间，听见风与生命同频。'),
      ok('尘世喧嚣之外，它自有从容节拍。'),
      ok('留住此刻的{n}，如拾起一片林间微光。'),
      ok('一次不期而遇，让寻常路途生出微光。'),
    ],
    plant: [
      ok('草木无言，却把季节写得清清楚楚。', (t) => !t.isPlace),
      ok('{n}开在光影里，不争不抢，自有芳华。', (t) => !!t.blooming),
      ok('一抹新绿映眸，心上的尘埃悄然落定。'),
      ok('阳光穿过叶脉，把平凡午后描成画卷。', (t) => !t.isPlace),
      ok('将这株{n}收进纸页，留住永不凋落的此刻。', (t) => !t.isPlace),
      ok('静观枝叶舒展，方知慢即是深。', (t) => !t.blooming && !t.isPlace),
    ],
    stationery: [
      ok('笔墨纸砚虽小，却能安放整片心境。'),
      ok('执起{n}，在素纸上落下一行温柔痕迹。', (t) => !!t.writable),
      ok('一方书案静好，细碎心事皆有所归。'),
      ok('手边{n}轻置，日常便有了书写的仪式。', (t) => !t.isPlace),
      ok('纸页微响，是光阴落笔的回音。', (t) => !!t.writable),
      ok('器物虽微，陪我记下无数朝暮。'),
    ],
    book: [
      ok('翻过一页纸声，心便远行了万里。'),
      ok('与{n}静坐片刻，听见字句落雪的声音。'),
      ok('墨香深处，藏着另一重明朗天地。'),
      ok('合卷抬头时，窗外天色恰好温柔。'),
      ok('步入{n}，时光在书架间放慢了脚步。', (t) => !!t.isPlace),
      ok('读几行清净文字，给心留一扇透光的窗。'),
    ],
    digital: [
      ok('微光映照案头，记下专注流淌的时刻。'),
      ok('屏幕之外亦有清风，记得抬头看一眼云。', (t) => !!t.screenDevice),
      ok('快门轻响，把易逝的光影凝成琥珀。'),
      ok('小小{n}随行，替记忆保存细碎波光。', (t) => !t.isPlace),
      ok('像素冰冷，而镜头后的目光始终温热。'),
      ok('于方寸之间，收藏今日闪过的微光。'),
    ],
    clothing: [
      ok('衣袂沾着微风，步履轻盈地走过今日。', (t) => t.wearable !== false),
      ok('一袭{n}素净合意，自有从容气象。', (t) => !!t.garmentPiece),
      ok('寻常日子里，以喜爱之物温柔相伴。'),
      ok('携一只{n}同行，连街景也多几分清雅。', (t) => !t.garmentPiece && !t.isPlace),
      ok('织物柔软，裹住今天恰好合拍的心情。', (t) => t.wearable !== false),
      ok('把欢喜穿行于市井清风之间。'),
    ],
    beauty: [
      ok('清淡幽香萦绕，眉目间自有晴朗。'),
      ok('一抹{n}，为平凡朝暮点染轻盈光彩。', (t) => !t.isPlace),
      ok('镜前片刻从容，是留给自己的温柔礼赞。'),
      ok('细水长流地照料自己，光阴自会偏爱。'),
      ok('清清爽爽，如晨露初落叶尖。'),
      ok('在微小讲究里，与更好的自己重逢。'),
    ],
    home: [
      ok('一室微光安稳，门外风雨皆成远声。'),
      ok('光影斜落{n}之上，家便有了呼吸感。', (t) => !t.isPlace),
      ok('屋檐之下，自有最妥帖的四时清欢。'),
      ok('尘埃落定的角落，藏着最深的松弛。'),
      ok('慢守一方小窗，看日影从东移向西。'),
      ok('寻常器物相安无事，便是极好的一天。'),
    ],
    kitchen: [
      ok('灶火微暖，烟火人间最是动人诗行。'),
      ok('执{n}料理三餐，把光阴熬出温润香气。', (t) => !t.isPlace),
      ok('水汽升腾间，寻常蔬果皆生暖意。'),
      ok('一羹一饭亲手成，岁月便踏实了下来。'),
      ok('锅铲轻响，奏出屋檐下最安稳的节拍。'),
      ok('清淡烟火气，最能抚平一路风尘。'),
    ],
    toy: [
      ok('留一点稚气在案头，便留住了心底的晴空。'),
      ok('小小{n}静坐窗边，替我守着一角童话。', (t) => !!t.takeHome),
      ok('世事偶有沉重，幸而可爱轻盈如初。'),
      ok('一眼心动的{n}，是今日拾得的微甜星光。'),
      ok('把童心折进纸页，岁月便不曾催老。'),
      ok('柔软小小一物，盛着最干净的欢喜。', (t) => !!t.takeHome),
    ],
    sport: [
      ok('迎风奔赴的每一步，都在与自由撞个满怀。'),
      ok('汗水映着天光，心跳如鼓点清脆明朗。'),
      ok('携{n}穿行微风，身心俱觉轻盈舒展。', (t) => !t.isPlace),
      ok('呼吸与步履同频，杂念尽数落在身后。'),
      ok('把倦意交给清风，换一身澄澈轻快。'),
      ok('向前迈步之时，世界便跟着开阔起来。'),
    ],
    music: [
      ok('几个音符轻轻落下，夜色便有了形状。'),
      ok('指尖或耳畔的{n}，接住所有欲言又止。', (t) => !t.isPlace),
      ok('旋律如溪水流过心田，褶皱悄然舒平。'),
      ok('一曲未终，窗外已有晚风徐徐。'),
      ok('声音无形，却把此刻的温柔定格得最深。'),
      ok('在节奏里栖息片刻，听见内心的回响。'),
    ],
    travel: [
      ok('在路上的风，总带着一丝新鲜的远方气息。'),
      ok('珍藏这张{n}，记下启程时微微发亮的心跳。', (t, c) => !t.isPlace && c.name.endsWith('票')),
      ok('车窗流动着光与影，像翻过一卷无字长诗。'),
      ok('走过陌生街角，才知人间原如此辽阔。'),
      ok('步履所至，皆为今日独一无二的风景。'),
      ok('出发不必宏大，换一处天色便已足够动人。'),
    ],
    scenery: [
      ok('清风拂过眼前{n}，万千言语皆成多余。'),
      ok('天地阔大，容得下一切细碎悲欢。'),
      ok('光影恰好停在这一刻，像自然寄来的明信片。'),
      ok('抬头望见这片天色，心便悄然澄明。'),
      ok('云卷云舒之间，把今日风声收进手账。'),
      ok('人间偶得一帧清景，足以抵过漫长平淡。'),
    ],
    shop: [
      ok('穿行于灯火市集，拾起人间鲜活的烟火气。'),
      ok('在{n}慢行片刻，看琐碎日常泛起温润光泽。', (t) => !!t.isPlace),
      ok('漫无目的的闲游，往往遇见最意外的欢喜。'),
      ok('街巷人声轻轻漫过，今天也认真活在人间。'),
      ok('逛过一程烟火，带回满袖松弛与微光。'),
      ok('平凡街角里，藏着日子最踏实的温度。'),
    ],
    health: [
      ok('安顿好身体与呼吸，余事皆可缓缓而行。'),
      ok('温水与静养相伴，愿明日又见清朗。', (t, c) => !!t.medicine || c.mood === 'sick'),
      ok('备一物{n}在侧，护这一程平稳安康。', (t) => !t.medicine && !t.isPlace),
      ok('放慢脚步听见身心低语，是对光阴的敬意。'),
      ok('愿朝暮平安顺遂，睡得安稳，醒来明朗。'),
      ok('温柔关照自己，方能长久奔赴远方。'),
    ],
    generic: [
      ok('寻常光阴里，静静落下一枚微小的句点。'),
      ok('今日与{n}相逢，留作纸页间一点余温。'),
      ok('把{n}折进此刻，待日后翻阅仍有微风。'),
      ok('细碎如星的{n}，缀亮了这一页流年。'),
      ok('万物皆有切片，此刻的{n}恰好落进眼底。'),
      ok('不疾不徐，将今日清欢细细收好。'),
    ],
  },

  foodie: {
    food: [
      ok('哇！这口{n}香迷糊了，幸福感直接冲上天灵盖！', (t) => !!t.edible && !t.isPlace),
      ok('热气腾腾炫一大口，活着真好呀！', (t) => !!t.edible && !t.isPlace),
      ok('碳水和油脂的美妙魔法，今天狠狠被治愈了！'),
      ok('{n}一入口，味蕾原地放起小烟花！', (t) => !!t.edible && !t.isPlace),
      ok('光看卖相就已经流口水，今天这顿绝对满分！', (t) => !t.isPlace),
      ok('好好干饭，元气满满，胃里暖呼呼的超踏实！'),
      ok('这口美味必须永久封存进吃货荣誉殿堂！', (t) => !!t.edible && !t.isPlace),
      ok('美食雷达全开，今天这顿的幸福感稳稳拿捏！'),
    ],
    fruit: [
      ok('咬下去咔嚓爆汁！今天的{n}甜度超标啦！', (t) => !!t.edible && !t.isPlace),
      ok('鲜灵水嫩的一口果香，清清爽爽超解腻！'),
      ok('{n}自由太快乐了，炫完一盘还想再来一盘！', (t) => !!t.sweetTreat && !t.isPlace),
      ok('大自然牌天然小甜水，维 C 和快乐双倍到账！'),
      ok('刚洗完还挂着水珠，看着就让人元气满满！'),
      ok('当季新鲜果子果然最绝，一口吃进好心情！'),
    ],
    dessert: [
      ok('软绵香甜的{n}来袭，甜品胃欢呼雀跃！', (t) => !!t.edible && !t.isPlace),
      ok('一口绵密幸福感爆棚，谁能拒绝这么可爱的甜点呀！'),
      ok('今日份多巴胺补给：香香甜甜的{n}安排到位！', (t) => !!t.edible && !t.isPlace),
      ok('甜度刚刚好，幸福得想在椅子上晃脚丫！'),
      ok('吃甜食的瞬间，感觉整个人都在冒粉红泡泡！'),
      ok('人生得意须尽甜，把这口快乐牢牢记下来！'),
    ],
    drink: [
      ok('吸溜一大口{n}，透心爽快，瞬间满血复活！', (t) => !!t.drinkable && !t.isPlace),
      ok('吨吨吨喝起来，今天也是水润元气的一天！', (t) => !!t.drinkable),
      ok('这口香气太绝了，配什么小零食都搭！', (t) => !!t.drinkable),
      ok('好看的{n}装啥都更香，喝水积极性拉满！', (t) => !t.drinkable && !t.isPlace),
      ok('手捧心爱的好杯子，连白水都喝出甜丝丝的感觉！', (t) => !t.drinkable),
      ok('干杯！有这杯{n}陪着，下午干劲十足！', (t) => !!t.drinkable && !t.isPlace),
      ok('喝一口润润喉，把好味道和好心情一起咽下去！', (t) => !!t.drinkable),
    ],
    coffee: [
      ok('浓郁的{n}香气一飘出来，精神和味蕾同时苏醒！', (t) => !!t.drinkable && !t.isPlace),
      ok('丝滑香醇！喝完这杯就能元气满满干大事啦！', (t) => !!t.drinkable),
      ok('咖啡配点心，打工人的顶级快乐套餐启动！', (t) => !!t.drinkable),
      ok('闻着烘焙焦香就好治愈，今天也是活力拉满！'),
      ok('用上心爱的{n}，在家也能冲出咖啡馆的快乐！', (t) => !t.drinkable && !t.isPlace),
      ok('这杯{n}口感绝佳，回甘香到让人忍不住再喝一口！', (t) => !!t.drinkable && !t.isPlace),
    ],
    cat: [
      ok('软fufu像颗糯米糍一样的{n}，可爱到想一口亲亲！'),
      ok('毛茸茸的小团子，今天也圆滚滚超治愈！'),
      ok('吸完这口猫，快乐值直接跟吃顿大餐持平！'),
      ok('看它粉嫩嫩的小爪子，心都化成了草莓奶昔！'),
      ok('遇到一只软乎乎的{n}，今天运气好到爆棚！'),
      ok('小猫咪就是行走的快乐能源站，元气补满！'),
    ],
    dog: [
      ok('活力四射的{n}冲过来，快乐像汽水一样冒泡泡！'),
      ok('摇尾巴小马达启动，看一眼整个人都跟着开心起来！'),
      ok('毛茸茸热乎乎的小太阳，今天的能量值加满啦！'),
      ok('笑得这么灿烂的修勾，必须给它加一根大鸡腿！'),
      ok('和热情的{n}打招呼，心情瞬间像刚出炉的面包一样暖！'),
      ok('超治愈的元气小狗，今天也要开心奔跑呀！'),
    ],
    animal: [
      ok('哇塞偶遇一只灵动的{n}，今天的好运雷达满分！'),
      ok('蹦蹦跳跳圆滚滚的，大自然也太会捏小可爱了吧！'),
      ok('被这个小机灵鬼萌到心花怒放，赶紧拍下来珍藏！'),
      ok('今日惊喜小彩蛋：{n}出场，元气值直接 +100！'),
      ok('充满生命力的小家伙，看着它就觉得生活热气腾腾！'),
      ok('一路小跑着遇见小可爱，今天绝对是幸运日！'),
    ],
    plant: [
      ok('水灵灵鲜嫩嫩的色彩，看得眼睛都清清爽爽！'),
      ok('{n}开得这么热烈灿烂，空气里好像都有甜香味！', (t) => !!t.blooming),
      ok('生机勃勃的小绿意，让人忍不住深呼吸一口新鲜空气！', (t) => !t.isPlace),
      ok('晒足阳光的{n}元气满满，今天也要像它一样向上长！', (t) => !t.isPlace),
      ok('色泽鲜亮得像刚摘下来的果蔬，心情瞬间明朗起来！'),
      ok('路边撞见这么鲜活的小美好，步子都变轻快啦！'),
    ],
    stationery: [
      ok('颜值超高的文具到手，立刻元气满满开启记录模式！'),
      ok('握着顺手的{n}，感觉灵感和好心情都在噼里啪啦往外冒！', (t) => !!t.writable),
      ok('把喜欢的{n}摆上桌，小窝立刻变得元气又可爱！', (t) => !t.isPlace),
      ok('色彩缤纷的小文具，就像书桌上的糖果罐一样治愈！'),
      ok('贴贴写写超解压，今天的手账一定热热闹闹的！'),
      ok('挑到心头好文具的快乐，绝对不输拆零食大礼包！'),
    ],
    book: [
      ok('给大脑来一顿丰盛的精神大餐，越读越香！'),
      ok('泡杯热茶配{n}，这才是顶级享受的悠闲时光！'),
      ok('好书读起来就像品尝一道回味无穷的好菜！'),
      ok('逛进香喷喷充满纸墨味的{n}，简直乐不思蜀！', (t) => !!t.isPlace),
      ok('津津有味啃完几页，心里充实又满足！'),
      ok('精神食粮管饱，今天也是能量满满的充实一天！'),
    ],
    digital: [
      ok('电量满格！趁手的装备陪我元气满满冲鸭！'),
      ok('忙完一阵记得离开{n}去吃点好吃的犒劳自己呀！', (t) => !!t.screenDevice),
      ok('咔嚓定格美好瞬间，有{n}在生活更好玩啦！', (t) => !t.isPlace),
      ok('亮晶晶的新鲜感，科技好物带来实打实的开心！'),
      ok('记录美食和日常的得力小帮手，给你记一功！'),
      ok('把今天的鲜活瞬间稳稳存好，随时回味！'),
    ],
    clothing: [
      ok('穿上喜欢的新行头，今天整个人都在发光呀！', (t) => t.wearable !== false),
      ok('这件{n}太显元气了，推门出去心情好到飞起！', (t) => !!t.garmentPiece),
      ok('带上心爱的{n}出门觅食逛街，快乐双倍！', (t) => !t.garmentPiece && !t.isPlace),
      ok('配色清爽又亮眼，今天也是活力满满的一天！'),
      ok('穿得舒舒服服美美哒，连走路都带着欢快小节拍！', (t) => t.wearable !== false),
      ok('挑中这么合心意的单品，幸福感立竿见影！'),
    ],
    beauty: [
      ok('香香润润状态超赞，元气值一整个拉满！'),
      ok('用上喜欢的{n}，香甜好心情从早持续到晚！', (t) => !t.isPlace),
      ok('气色红润亮晶晶的，照镜子都要夸自己一句真不错！'),
      ok('淡淡的清新香气太治愈了，像刚剥开一颗橘子！'),
      ok('认真把自己打理得清清爽爽，能量满满出发！'),
      ok('精致又开心的一天，值得给自己比个大大的赞！'),
    ],
    home: [
      ok('暖融融香喷喷的小窝，回来就觉得幸福感爆棚！'),
      ok('摆上这只{n}，家里瞬间变得温馨又可爱！', (t) => !t.isPlace),
      ok('吃饱喝足窝在舒服的角落里，神仙日子不过如此！'),
      ok('把小家收拾得亮亮堂堂，生活热气腾腾的真好！'),
      ok('软乎乎暖洋洋的居家时刻，给身心充满 100% 电量！'),
      ok('满屋子都是喜欢的气息，宅家也是超棒的享受！'),
    ],
    kitchen: [
      ok('滋啦滋啦香气扑鼻！大厨今日火力全开！'),
      ok('有趁手的{n}在，做饭变成超有成就感的快乐游戏！', (t) => !t.isPlace),
      ok('自己亲手折腾出来的美食，光闻香味就忍不住咽口水！'),
      ok('锅里咕嘟咕嘟冒泡的声音，是世界上最治愈的音乐！'),
      ok('热油下锅香气四溢，今天的餐桌绝对大丰收！'),
      ok('认真下厨喂饱自己，热爱生活的气息藏都藏不住！'),
    ],
    toy: [
      ok('啊呜太可爱了吧！{n}必须火速抱回家宠着！', (t) => !!t.takeHome),
      ok('圆滚滚软萌萌的，看一眼心情甜度飙升！'),
      ok('拥有{n}的今天，快乐得像拿到了游乐园通票！'),
      ok('桌面萌物小分队喜添新成员，元气值飙升！', (t) => !!t.takeHome),
      ok('可可爱爱能量爆棚，大人也要理直气壮拥有快乐！'),
      ok('拆出惊喜那一秒的欢呼，怎么都不会嫌多！', (t) => !!t.takeHome),
    ],
    sport: [
      ok('痛快暴汗一场，感觉等会儿干饭都更香啦！'),
      ok('带上{n}动起来，把活力值充到 100%！', (t) => !t.isPlace),
      ok('风呼呼吹过耳边，浑身上下都透着畅快劲儿！'),
      ok('运动完喝口水，整个人神清气爽像刚充满电！'),
      ok('今天迈开的每一步，都是在给快乐加码！'),
      ok('挥洒汗水超解压，活力满满的自己最闪耀！'),
    ],
    music: [
      ok('节奏一响脚尖跟着点拍，快乐氛围瞬间拉满！'),
      ok('和{n}一起摇摆，今天的好心情有了专属伴奏！', (t) => !t.isPlace),
      ok('好听的旋律像加了气泡的果汁，一听就提神！'),
      ok('把最爱的歌单循环起来，干什么都带劲儿！'),
      ok('耳朵大饱口福，生活的甜度又悄悄加了一勺！'),
      ok('满格律动在线，平凡一天也能过成音乐节！'),
    ],
    travel: [
      ok('出发去探索新风景和新美食啦，期待值拉满！'),
      ok('攥着这张{n}，感觉好运和好吃的都在前方招手！', (t, c) => !t.isPlace && c.name.endsWith('票')),
      ok('吹着一路清爽的风，眼睛和心情一起大饱眼福！'),
      ok('出门溜达总能撞见惊喜，今天活力值满分！'),
      ok('换个地方大口呼吸新鲜空气，超解压超畅快！'),
      ok('脚步轻快出发，把这一路的鲜活快乐都打包带走！'),
    ],
    scenery: [
      ok('哇！眼前的{n}美到让人忍不住深呼吸一大口！'),
      ok('阳光和微风配得刚刚好，今天这趟出门赚翻啦！'),
      ok('色彩亮丽得像一幅水彩画，眼睛大饱眼福！'),
      ok('站在这片开阔风景里，整个人瞬间元气满满！'),
      ok('随手一拍都是大片，今天的好天气太给力啦！'),
      ok('把这片热烈的光影装进手账，心情跟着晴朗一整天！'),
    ],
    shop: [
      ok('逛吃逛吃热热闹闹，人间烟火气最让人开心啦！'),
      ok('在{n}里寻宝一样挑来选去，满载而归超满足！', (t) => !!t.isPlace),
      ok('琳琅满目看得眼花缭乱，每一样都想带回家试试！'),
      ok('战利品到手，今天这份热腾腾的快乐实打实！'),
      ok('热热闹闹出门晃一圈，幸福感像气球一样鼓起来！'),
      ok('发现宝藏好去处，下次还要元气满满再来逛！'),
    ],
    health: [
      ok('乖乖照顾好身体，才能继续开心吃遍全世界呀！'),
      ok('按时吃药多喝温水，祝自己火速满血复活！', (t, c) => !!t.medicine || c.mood === 'sick'),
      ok('备上贴心的{n}，健康和元气一样都不能少！', (t) => !t.medicine && !t.isPlace),
      ok('吃好睡好精力足，身体棒棒才是头等快乐大事！'),
      ok('今天给自己充个养生电，明天继续活蹦乱跳！'),
      ok('把好状态养得足足的，日子才会越来越有滋味！'),
    ],
    generic: [
      ok('鲜活又可爱的小瞬间，必须元气满满记一笔！'),
      ok('今日份宝藏{n}已签收，开心值稳稳上涨！'),
      ok('捕捉到一只超棒的{n}，生活果然处处藏着彩蛋！'),
      ok('把眼前的{n}贴进手账，今天也是热气腾腾的一天！'),
      ok('和{n}碰面啦，小确幸进度条火速推进！'),
      ok('热热闹闹记下这一刻，热爱生活的人永远有糖吃！'),
    ],
  },
}

const PERSONA_WEATHER_LEADS: Record<Exclude<CommentPersona, 'warm'>, Record<string, string[]>> = {
  witty: {
    rainy: ['下雨天正好有借口理直气壮宅着。', '窗外下雨，非常适合室内摸鱼。'],
    stormy: ['外面电闪雷鸣，幸好我在安全区。'],
    snowy: ['下雪啦，冻手但拍照的嘴角很诚实。'],
    sunny: ['老天爷今天打光很给力。', '大晴天，不出门都觉得有点亏。'],
    rainbow: ['看见彩虹了，今日幸运值疑似作弊！'],
    foggy: ['外面雾得像没加载完的游戏地图。'],
  },
  poetic: {
    rainy: ['细雨叩窗，'],
    stormy: ['风雨过境时，'],
    snowy: ['落雪无声，'],
    sunny: ['晴光正好，'],
    rainbow: ['雨后见虹，'],
    foggy: ['薄雾轻笼，'],
  },
  foodie: {
    rainy: ['下雨天最适合窝着吃点热乎的啦！', '雨声配好味道，氛围感绝配！'],
    stormy: ['外面风雨大作，屋里正好加餐压压惊！'],
    snowy: ['下雪天和热乎乎的快乐最配啦！'],
    sunny: ['阳光灿烂，连心情都晒得香喷喷的！'],
    rainbow: ['哇遇见彩虹啦，今天绝对好运爆棚！'],
    foggy: ['雾蒙蒙的天气，来点鲜亮小确幸提提神！'],
  },
}

const PERSONA_MOOD_LEADS: Record<Exclude<CommentPersona, 'warm'>, Record<string, string[]>> = {
  witty: {
    sad: ['emo 一会儿允许，但快乐还是要抓紧补货。'],
    angry: ['深呼吸，不跟破事一般见识，气大伤胃。'],
    sleepy: ['电量不足 10%，启动省电糊弄模式。'],
    yawn: ['打了个长达三秒的哈欠，急需精神补给。'],
    sick: ['身体罢工抗议中，今天准许全权躺平。'],
    loved: ['心花怒放，藏都藏不住的那种。'],
    yummy: ['馋虫今天彻底接管了大脑指挥权！'],
    mindblown: ['震撼我一整天，必须火速留档！'],
  },
  poetic: {
    sad: ['偶有微云遮月，'],
    angry: ['暂收锋芒，'],
    sleepy: ['倦意轻垂，'],
    yawn: ['午后微醺，'],
    sick: ['且安心静养，'],
    loved: ['心生欢喜，'],
    yummy: ['唇齿留香，'],
    mindblown: ['惊鸿一瞥，'],
  },
  foodie: {
    sad: ['不开心的时候更要用好东西狠狠哄自己！'],
    angry: ['哼！别气啦，开心的小事马上来救场！'],
    sleepy: ['困得眼皮打架，快给自己充点甜甜的电！'],
    yawn: ['犯困时刻，来点小快乐唤醒元气！'],
    sick: ['乖乖休息养足精神，满血后继续吃香喝辣！'],
    loved: ['满心都是甜甜的喜欢，幸福冒泡啦！'],
    yummy: ['今日馋虫大获全胜，开心到转圈圈！'],
    mindblown: ['哇塞太惊艳了，眼睛和心一起发光！'],
  },
}

export interface CommentContext {
  thing: Thing | null
  now?: Date
  /** 贴纸库，用来算「本月第几次」 */
  library?: readonly CommentLibraryEntry[]
  /** 当前手账页所属日期 YYYY-MM-DD（补记过去手账时严格对齐该日星期，避免出现错误星期/深夜） */
  pageDate?: string
  /** 是否具备可信的具体拍摄小时（默认 true；补记往日且无当日 EXIF 时传 false） */
  hasExactHour?: boolean
  /** 当前手账页天气（如 sunny / rainy / snowy / rainbow） */
  weather?: string
  /** 当前手账页心情（如 happy / sad / sleepy / sick / yummy） */
  mood?: string
  /** 视觉编码器顺带输出的画面氛围 */
  vibe?: VibeKey | null
  /** 最近用过的评语列表（LRU 去重，避免连续几张贴纸出现雷同句子） */
  recentComments?: readonly string[]
  /** 评语人设（默认读取用户偏好 getCommentPersona()） */
  persona?: CommentPersona
}

// 模块级轻量最近记录，即使调用方未显式传 recentComments 也能自动规避连续重复
const RECENT_RING: string[] = []
const MAX_RECENT_RING = 8

function rememberComment(text: string) {
  if (!text) return
  const idx = RECENT_RING.indexOf(text)
  if (idx >= 0) RECENT_RING.splice(idx, 1)
  RECENT_RING.push(text)
  if (RECENT_RING.length > MAX_RECENT_RING) RECENT_RING.shift()
}

function buildResolvedContext(ctx: CommentContext): ResolvedContext {
  const realNow = new Date()
  let date = ctx.now ?? realNow
  let hasExactHour = ctx.hasExactHour ?? true

  if (ctx.pageDate) {
    const pageNoon = parsePageNoon(ctx.pageDate)
    if (pageNoon) {
      const pageKey = dateKeyOf(pageNoon)
      const dateKey = dateKeyOf(date)
      if (dateKey !== pageKey) {
        // 调用方没走 resolvePhotoTime 直接传了默认今天，而手账页是往日：强制对齐到 pageDate 正午并关闭精确小时
        date = pageNoon
        if (ctx.hasExactHour === undefined) hasExactHour = false
      } else if (ctx.now === undefined && ctx.hasExactHour === undefined && pageKey !== dateKeyOf(realNow)) {
        hasExactHour = false
      }
    }
  }

  let effectiveThing = ctx.thing
  // 如果传入的是 { name: '螺蛳粉', category: 'generic' }（比如旧版自定义输入直接塞了 generic），自动用中文词典升级分类与槽位！
  if (effectiveThing && effectiveThing.category === 'generic' && effectiveThing.name.trim()) {
    const upgraded = inferThingFromCustomName(effectiveThing.name, ctx.library)
    if (upgraded && upgraded.category !== 'generic') {
      effectiveThing = upgraded
    }
  }

  const cat: Category = effectiveThing?.category ?? 'generic'
  const traits = ensureThingTraits(effectiveThing)
  const rawName = effectiveThing?.name.trim() ?? ''
  const canEmbedName = !!rawName && !VAGUE_NAMES.has(rawName) && !rawName.includes('的')

  return {
    cat,
    name: canEmbedName ? rawName : '',
    canEmbedName,
    traits,
    date,
    hour: date.getHours(),
    hasExactHour,
    weather: ctx.weather?.trim(),
    mood: ctx.mood?.trim(),
    vibe: ctx.vibe ?? null,
  }
}

/** 列出当前上下文中语法 100% 合法的全部正文模板（同时暴露给全量语法审计单测） */
export function getEligibleBodyTemplates(ctx: CommentContext): string[] {
  const r = buildResolvedContext(ctx)
  const persona: CommentPersona = ctx.persona && VALID_PERSONAS.has(ctx.persona) ? ctx.persona : getCommentPersona()
  const baseRules =
    persona === 'warm'
      ? LINES[r.cat] ?? LINES.generic
      : PERSONA_LINES[persona][r.cat] ?? PERSONA_LINES[persona].generic
  const extraRules = persona === 'warm' && r.vibe && VIBE_LINES[r.vibe] ? VIBE_LINES[r.vibe]! : []
  const allRules = [...baseRules, ...extraRules]

  const out: string[] = []
  for (const rule of allRules) {
    const hasSlot = rule.text.includes('{n}')
    if (hasSlot && !r.canEmbedName) continue
    if (rule.when && !rule.when(r.traits, r)) continue
    out.push(rule.text)
  }
  return out
}

function buildLead(
  r: ResolvedContext,
  n: string,
  times: number,
  persona: CommentPersona,
): string {
  if (persona === 'warm') {
    if (times >= 2) {
      return pick([
        `这个月第 ${times} 次拍到${n}了。`,
        `${n}，本月第 ${times} 次出镜。`,
        `本月和${n}的第 ${times} 次照面。`,
      ])
    }
    if (r.mood && MOOD_LEADS[r.mood] && (r.mood === 'sad' || r.mood === 'sick' || Math.random() < 0.42)) {
      return pick(MOOD_LEADS[r.mood])
    }
    if (
      r.cat === 'food' &&
      r.traits.edible &&
      !r.traits.isPlace &&
      r.hasExactHour &&
      Math.random() < 0.55
    ) {
      return n ? `今天的${mealOf(r.hour)}是${n}。` : `${mealOf(r.hour)}时间。`
    }
    if (
      (r.cat === 'coffee' || r.cat === 'drink' || r.cat === 'dessert') &&
      (r.traits.drinkable || r.traits.edible) &&
      r.hasExactHour &&
      r.hour >= 14 &&
      r.hour < 17 &&
      Math.random() < 0.45
    ) {
      return n ? `下午茶时间，来一份${n}。` : '惬意的下午茶时间。'
    }
    if (r.weather && WEATHER_LEADS[r.weather] && Math.random() < 0.38) {
      return pick(WEATHER_LEADS[r.weather])
    }
    if (r.hasExactHour && (r.hour < 5 || r.hour >= 23)) {
      return pick(['这么晚了还醒着呀。', '夜深了，留一点安静给自己。'])
    }
    if (Math.random() < 0.28) {
      return pick(WEEK_LEADS[r.date.getDay()])
    }
    return ''
  }

  // 非默认人设（witty / poetic / foodie）的轻量化人设引语
  if (times >= 2) {
    if (persona === 'witty') {
      return pick([
        `本月第 ${times} 次拍${n}，真爱实锤了。`,
        `${n}本月第 ${times} 次上镜，出场费结一下。`,
      ])
    }
    if (persona === 'poetic') {
      return pick([`${n}，本月第 ${times} 次入画。`, `与${n}的本月第 ${times} 度重逢。`])
    }
    return pick([
      `本月第 ${times} 次打卡${n}，真的百看不厌！`,
      `${n}本月第 ${times} 次登场，快乐持续加倍！`,
    ])
  }

  const moodLeads = PERSONA_MOOD_LEADS[persona]
  const weatherLeads = PERSONA_WEATHER_LEADS[persona]

  if (r.mood && moodLeads[r.mood] && (r.mood === 'sad' || r.mood === 'sick' || Math.random() < 0.35)) {
    return pick(moodLeads[r.mood])
  }
  if (
    persona === 'foodie' &&
    r.cat === 'food' &&
    r.traits.edible &&
    !r.traits.isPlace &&
    r.hasExactHour &&
    Math.random() < 0.5
  ) {
    return n ? `今日${mealOf(r.hour)}主角：${n}！` : `开饭啦，${mealOf(r.hour)}时间到！`
  }
  if (
    persona === 'witty' &&
    r.cat === 'food' &&
    r.traits.edible &&
    !r.traits.isPlace &&
    r.hasExactHour &&
    Math.random() < 0.42
  ) {
    return n ? `今日${mealOf(r.hour)}赞助商：${n}。` : `${mealOf(r.hour)}时间，理智暂停。`
  }
  if (r.weather && weatherLeads[r.weather] && Math.random() < 0.32) {
    return pick(weatherLeads[r.weather])
  }
  if (r.hasExactHour && (r.hour < 5 || r.hour >= 23)) {
    if (persona === 'witty') return '深夜修仙中，睡意暂时失联。'
    if (persona === 'poetic') return '夜色已深，'
    return '深夜小确幸时间到！'
  }
  return ''
}

/** 写一句评语：结合「拍到了什么 + 拍摄/手账日期时刻 + 本月第几次 + 天气心情氛围 + 人设风格」，并自动去重 */
export function generateComment(ctx: CommentContext): string {
  const r = buildResolvedContext(ctx)
  const persona: CommentPersona = ctx.persona && VALID_PERSONAS.has(ctx.persona) ? ctx.persona : getCommentPersona()
  const library = ctx.library ?? []
  const n = r.name

  const avoidSet = new Set<string>([
    ...RECENT_RING,
    ...(ctx.recentComments ?? []),
  ])

  const times = n
    ? library.filter((s) => {
        const d = new Date(s.createdAt)
        return s.label === n && d.getFullYear() === r.date.getFullYear() && d.getMonth() === r.date.getMonth()
      }).length + 1
    : 1

  const lead = buildLead(r, n, times, persona)

  const leadMentionsName = !!(n && lead.includes(n))
  const mustMentionName = r.cat === 'generic' && !!n && !leadMentionsName

  const allTemplates = getEligibleBodyTemplates({ ...ctx, persona })
  let usable = allTemplates.filter((tpl) => {
    if (mustMentionName) return tpl.includes('{n}')
    if (tpl.includes('{n}')) return !!n && !leadMentionsName
    return true
  })

  if (usable.length === 0) {
    usable = allTemplates.filter((tpl) => !tpl.includes('{n}') || !!n)
  }
  if (usable.length === 0) {
    usable = ['平凡的一天里，也有值得认真记下来的小事。']
  }

  // 优先过滤掉与最近评语完全相同（或正文部分完全相同）的候选句
  const renderedCandidates = usable.map((tpl) => {
    const body = tpl.replace(/\{n\}/g, n)
    return { full: lead + body, body }
  })

  const freshCandidates = renderedCandidates.filter(
    (c) =>
      !avoidSet.has(c.full) &&
      ![...avoidSet].some((old) => old.endsWith(c.body)),
  )

  const chosen = pick(freshCandidates.length > 0 ? freshCandidates : renderedCandidates).full
  rememberComment(chosen)
  return chosen
}

/** 「换一句」：结合原句与最近记录去重，确保每次点骰子都换出新意 */
export function rerollComment(old: string, ctx: CommentContext): string {
  const mergedRecent = [old, ...(ctx.recentComments ?? [])]
  const nextCtx: CommentContext = { ...ctx, recentComments: mergedRecent }
  for (let i = 0; i < 12; i++) {
    const next = generateComment(nextCtx)
    if (next !== old) return next
  }
  return old
}

// ---------- 单页每日手账小结（结合当日贴纸主题、数量、天气、心情与人设） ----------

const SUMMARY_WEATHER_CN: Record<string, string> = {
  sunny: '晴朗',
  'partly-cloudy': '多云',
  cloudy: '阴天',
  rainy: '小雨',
  stormy: '雷雨',
  snowy: '下雪',
  foggy: '起雾',
  rainbow: '见彩虹',
}

const SUMMARY_MOOD_CN: Record<string, string> = {
  happy: '开心',
  loved: '满心欢喜',
  cool: '自在得意',
  yummy: '嘴馋满足',
  sleepy: '困困',
  yawn: '犯困',
  sad: '有点低落',
  angry: '略带小情绪',
  sick: '休养',
  mindblown: '惊喜连连',
}

function formatSummaryDate(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  if (!m) return '今天'
  return `${Number(m[2])}月${Number(m[3])}日`
}

/** 合成单页一句话每日手账小结 */
export function generatePageSummary(
  page: {
    date: string
    weather: string
    mood: string
    items: Array<{ kind: string; imgId?: string; comment?: string; decorative?: boolean; text?: string }>
  },
  library: CommentLibraryEntry[],
  persona?: CommentPersona,
): string {
  const activePersona: CommentPersona =
    persona && VALID_PERSONAS.has(persona) ? persona : getCommentPersona()

  const libMap = new Map<string, CommentLibraryEntry>()
  for (const entry of library) {
    if (entry.imgId) libMap.set(entry.imgId, entry)
  }

  const mainStickers = page.items.filter(
    (it) => it.kind === 'sticker' && !it.decorative && !(it.imgId && it.imgId.startsWith('builtin:')),
  )
  const totalStickers = page.items.filter((it) => it.kind === 'sticker').length
  const tipCount = page.items.filter((it) => it.kind === 'tip' && it.text?.trim()).length

  const labels: string[] = []
  const catCounts = new Map<Category, number>()

  for (const st of mainStickers) {
    const meta = st.imgId ? libMap.get(st.imgId) : undefined
    const rawLabel = meta?.label?.trim() ?? ''
    if (rawLabel && !VAGUE_NAMES.has(rawLabel) && !labels.includes(rawLabel)) {
      labels.push(rawLabel)
    }
    const rawCat = meta?.category as Category | undefined
    if (rawCat && rawCat in CATEGORY_NAME && rawCat !== 'generic') {
      catCounts.set(rawCat, (catCounts.get(rawCat) ?? 0) + 1)
    }
  }

  const topCats = [...catCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([cat]) => CATEGORY_NAME[cat])

  const weatherText = SUMMARY_WEATHER_CN[page.weather?.trim()] ?? ''
  const moodText = SUMMARY_MOOD_CN[page.mood?.trim()] ?? ''
  const dateLabel = formatSummaryDate(page.date)
  const count = mainStickers.length

  const highlight =
    labels.length >= 2
      ? `「${labels[0]}」和「${labels[1]}」`
      : labels.length === 1
        ? `「${labels[0]}」`
        : topCats.length >= 2
          ? `${topCats[0]}与${topCats[1]}`
          : topCats.length === 1
            ? `${topCats[0]}日常`
            : ''

  const weatherPrefix = weatherText ? `${weatherText}的${dateLabel}` : dateLabel

  if (count === 0) {
    const hasNotes = totalStickers > 0 || tipCount > 0
    if (activePersona === 'poetic') {
      return hasNotes
        ? `${weatherPrefix}，留白处落着几笔轻盈心绪。`
        : `${weatherPrefix}，纸页尚浅，静待一缕微风落款。`
    }
    if (activePersona === 'witty') {
      return hasNotes
        ? `${weatherPrefix}${moodText ? `（心情${moodText}）` : ''}，虽然没贴主角，但拼贴和碎碎念已经很有戏了。`
        : `${weatherPrefix}暂且留白，主打一个低调神秘的一天。`
    }
    if (activePersona === 'foodie') {
      return hasNotes
        ? `${weatherPrefix}${moodText ? `、${moodText}` : ''}，小小的拼贴里也藏着热腾腾的生活气！`
        : `${weatherPrefix}还空着呢，快贴一张今天的开心碎片进来吧！`
    }
    return hasNotes
      ? `${weatherPrefix}${moodText ? `，心情${moodText}` : ''}，把细碎的心情轻轻收进了这一页。`
      : `${weatherPrefix}${moodText ? `，心情${moodText}` : ''}，平平静静地给自己留了一页空白。`
  }

  const moodBit = moodText ? `带着${moodText}的心情` : ''
  const countText = count === 1 ? '1 枚日常碎片' : `${count} 枚日常切片`
  const hasMoreThanShown = labels.length > 0 && count > Math.min(2, labels.length)
  const linkWord = hasMoreThanShown ? '等 ' : '这 '

  if (activePersona === 'poetic') {
    if (highlight) {
      const subjectPhrase =
        count === 1 && labels.length === 1 ? highlight : `${highlight}${linkWord}${count} 帧微光`
      return `${weatherPrefix}，以${subjectPhrase}，写下一段${moodText || '清淡'}流年。`
    }
    return `${weatherPrefix}，收起 ${count} 帧寻常光影，留与日后慢读。`
  }

  if (activePersona === 'witty') {
    if (highlight) {
      const countSuffix = count > 1 ? `（共 ${count} 张贴纸）` : ''
      return `${weatherPrefix}${moodText ? `，心情${moodText}` : ''}，今日高光被${highlight}${countSuffix}成功承包。`
    }
    return `${weatherPrefix}${moodText ? `，状态${moodText}` : ''}，一口气攒了 ${count} 张日常碎片，今日没白混。`
  }

  if (activePersona === 'foodie') {
    if (highlight) {
      const subjectPhrase =
        count === 1 && labels.length === 1 ? `${highlight}这份元气快乐` : `${highlight}${linkWord}${count} 份元气快乐`
      return `${weatherPrefix}${moodText ? `、${moodText}满分` : ''}，收下${subjectPhrase}，超满足！`
    }
    return `${weatherPrefix}${moodText ? `、${moodText}在线` : ''}，热热闹闹攒齐 ${count} 枚宝藏碎片，元气满满！`
  }

  // warm (default)
  if (highlight) {
    const subjectPhrase =
      count === 1 && labels.length === 1 ? `${highlight}这枚日常碎片` : `${highlight}${linkWord}${countText}`
    return `${weatherPrefix}${moodBit ? `，${moodBit}` : ''}，用${subjectPhrase}，把今天妥帖收藏。`
  }
  return `${weatherPrefix}${moodBit ? `，${moodBit}` : ''}，认认真真攒下了 ${countText}。`
}
