// 评语与识别决策引擎：校准 Top-3 类别聚合 + 语义槽位防翻车 + 天气/心情/视觉氛围感知 + 最近评语去重
import { CATEGORY_NAME, inferTraits, thingOf } from './taxonomy'
import type { Category, Thing, ThingTraits } from './taxonomy'
import { ensureThingTraits, inferThingFromCustomName } from './zh-dict'

export { inferThingFromCustomName }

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
  const baseRules = LINES[r.cat] ?? LINES.generic
  const extraRules = r.vibe && VIBE_LINES[r.vibe] ? VIBE_LINES[r.vibe]! : []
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

/** 写一句评语：结合「拍到了什么 + 拍摄/手账日期时刻 + 本月第几次 + 天气心情氛围」，并自动去重 */
export function generateComment(ctx: CommentContext): string {
  const r = buildResolvedContext(ctx)
  const library = ctx.library ?? []
  const n = r.name

  const avoidSet = new Set<string>([
    ...RECENT_RING,
    ...(ctx.recentComments ?? []),
  ])

  let lead = ''
  const times = n
    ? library.filter((s) => {
        const d = new Date(s.createdAt)
        return s.label === n && d.getFullYear() === r.date.getFullYear() && d.getMonth() === r.date.getMonth()
      }).length + 1
    : 1

  if (times >= 2) {
    lead = pick([
      `这个月第 ${times} 次拍到${n}了。`,
      `${n}，本月第 ${times} 次出镜。`,
      `本月和${n}的第 ${times} 次照面。`,
    ])
  } else if (r.mood && MOOD_LEADS[r.mood] && (r.mood === 'sad' || r.mood === 'sick' || Math.random() < 0.42)) {
    lead = pick(MOOD_LEADS[r.mood])
  } else if (
    r.cat === 'food' &&
    r.traits.edible &&
    !r.traits.isPlace &&
    r.hasExactHour &&
    Math.random() < 0.55
  ) {
    lead = n ? `今天的${mealOf(r.hour)}是${n}。` : `${mealOf(r.hour)}时间。`
  } else if (
    (r.cat === 'coffee' || r.cat === 'drink' || r.cat === 'dessert') &&
    (r.traits.drinkable || r.traits.edible) &&
    r.hasExactHour &&
    r.hour >= 14 &&
    r.hour < 17 &&
    Math.random() < 0.45
  ) {
    lead = n && !lead.includes(n) ? `下午茶时间，来一份${n}。` : '惬意的下午茶时间。'
  } else if (r.weather && WEATHER_LEADS[r.weather] && Math.random() < 0.38) {
    lead = pick(WEATHER_LEADS[r.weather])
  } else if (r.hasExactHour && (r.hour < 5 || r.hour >= 23)) {
    lead = pick(['这么晚了还醒着呀。', '夜深了，留一点安静给自己。'])
  } else if (Math.random() < 0.28) {
    lead = pick(WEEK_LEADS[r.date.getDay()])
  }

  const leadMentionsName = !!(n && lead.includes(n))
  const mustMentionName = r.cat === 'generic' && !!n && !leadMentionsName

  const allTemplates = getEligibleBodyTemplates(ctx)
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
