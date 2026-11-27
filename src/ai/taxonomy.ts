// 把分类模型的类别与开放词表概念，统一整理成日常手账用得上的「是什么 + 属于哪类 + 语义槽位特征」
export type Category =
  | 'food'
  | 'fruit'
  | 'dessert'
  | 'drink'
  | 'coffee'
  | 'cat'
  | 'dog'
  | 'animal'
  | 'plant'
  | 'stationery'
  | 'book'
  | 'digital'
  | 'clothing'
  | 'beauty'
  | 'home'
  | 'kitchen'
  | 'toy'
  | 'sport'
  | 'music'
  | 'travel'
  | 'scenery'
  | 'shop'
  | 'health'
  | 'generic'

/**
 * 语义槽位属性（防止评语模板出现量词或动宾搭配翻车，如「花瓶开得正好」「就爱这件跑鞋」「旋转木马带回家」）
 */
export interface ThingTraits {
  /** 可直接入口的食物/甜点/蔬果（允许「这口{n}」「一口{n}」「今天的午饭是{n}」） */
  edible?: boolean
  /** 可饮用的液体饮品，而非空杯壶器具（允许「这杯{n}」「喝一口{n}」） */
  drinkable?: boolean
  /** 会开花的花卉植物，而非花瓶/多肉/蘑菇/绿叶（允许「{n}开得正好」） */
  blooming?: boolean
  /** 可用于书写的笔或本子信纸，而非尺子/橡皮/算盘/贴纸（允许「新{n}到手，想好好写点什么」） */
  writable?: boolean
  /** 带屏幕的电子设备，而非耳机/相机/音箱/三脚架（允许「和{n}相处…让眼睛歇一歇」） */
  screenDevice?: boolean
  /** 量词可用「件」的上衣/外套/礼服裙装，而非鞋/帽/裤/包/伞（允许「就爱这件{n}」） */
  garmentPiece?: boolean
  /** 可穿戴在身上的衣物鞋帽配饰，而非雨伞/毛线/包包（允许「穿在身上」） */
  wearable?: boolean
  /** 可随手带回家的小玩偶/盲盒/谷子周边，而非旋转木马/秋千/泡泡（允许「{n}带回家不亏」） */
  takeHome?: boolean
  /** 适合搭配「{n}自由达成」的美味水果或甜品小食 */
  sweetTreat?: boolean
  /** 场所/建筑/大件设施（如书店/图书馆/超市/餐厅/温室），不当作手持小物件套量词 */
  isPlace?: boolean
  /** 明确的治疗药品（仅此时才允许提吃药养病，避免体重秤/创可贴误触发） */
  medicine?: boolean
  /** 来自用户个人贴纸库视觉记忆命中 */
  fromMemory?: boolean
}

export interface Thing {
  name: string
  category: Category
  traits?: ThingTraits
}

// ---------- 细粒度槽位词集（供开放词表与用户手输词典共享） ----------

const DRINK_VESSELS = new Set([
  '杯子',
  '水杯',
  '玻璃杯',
  '保温杯',
  '随行杯',
  '吸管杯',
  '水壶',
  '冷水壶',
  '热水壶',
  '茶壶',
  '茶杯',
  '茶具',
  '盖碗',
  '公道杯',
  '高脚杯',
  '酒杯',
  '调酒壶',
  '酒壶',
  '醒酒器',
  '牛奶罐',
])

const COFFEE_GEAR = new Set([
  '马克杯',
  '咖啡杯',
  '咖啡机',
  '意式咖啡机',
  '胶囊咖啡机',
  '咖啡壶',
  '摩卡壶',
  '手冲壶',
  '法压壶',
  '聪明杯',
  '磨豆机',
  '滤杯',
  '咖啡豆',
  '挂耳包',
  '挂耳咖啡',
  '咖啡胶囊',
])

const BLOOMING_FLOWERS = new Set([
  '小雏菊',
  '雏菊',
  '洋甘菊',
  '油菜花',
  '兰花',
  '蝴蝶兰',
  '玫瑰',
  '红玫瑰',
  '白玫瑰',
  '粉玫瑰',
  '黄玫瑰',
  '向日葵',
  '郁金香',
  '绣球',
  '绣球花',
  '樱花',
  '桂花',
  '康乃馨',
  '牡丹',
  '芍药',
  '百合',
  '荷花',
  '睡莲',
  '茉莉',
  '茉莉花',
  '栀子花',
  '满天星',
  '风信子',
  '水仙',
  '水仙花',
  '桃花',
  '梅花',
  '梨花',
  '海棠',
  '海棠花',
  '紫藤',
  '薰衣草',
  '非洲菊',
  '太阳花',
  '马蹄莲',
  '虞美人',
  '鸢尾花',
  '铃兰',
  '山茶花',
  '木棉花',
  '杜鹃花',
  '三角梅',
  '鸡蛋花',
  '桔梗',
  '洋桔梗',
  '腊梅',
  '菊花',
  '鲜花',
  '花束',
  '小花',
  '野花',
])

const NON_BLOOMING_PLANTS = new Set([
  '干花',
  '永生花',
  '假花',
  '仿真花',
  '吊兰',
  '虎皮兰',
  '龙舌兰',
  '花瓶',
  '花盆',
  '花洒',
  '花房',
  '花店',
  '花架',
  '西兰花',
  '花菜',
  '棉花',
])

const WRITABLE_STATIONERY = new Set([
  '圆珠笔',
  '钢笔',
  '中性笔',
  '水笔',
  '铅笔',
  '自动铅笔',
  '彩铅',
  '画笔',
  '水彩笔',
  '马克笔',
  '荧光笔',
  '秀丽笔',
  '毛笔',
  '羽毛笔',
  '手账',
  '手账本',
  '笔记本',
  '日记本',
  '活页本',
  '速写本',
  '素描本',
  '单词本',
  '计划本',
  '日程本',
  '方格本',
  '本子',
  '便签',
  '便利贴',
  '信封',
  '信纸',
  '明信片',
  '贺卡',
  '墨水',
])

const SCREEN_DEVICES = new Set([
  '手机',
  '智能手机',
  'iPhone',
  '笔记本电脑',
  '电脑',
  '台式机',
  'MacBook',
  '显示器',
  '带鱼屏',
  '屏幕',
  '电视',
  '平板',
  '平板电脑',
  'iPad',
  '电纸书',
  '电子书',
  'Kindle',
  '投影仪',
  '掌机',
  'Switch',
  'SteamDeck',
])

const GARMENT_PIECES = new Set([
  'T恤',
  '卫衣',
  '连帽卫衣',
  '开衫',
  '针织开衫',
  '风衣',
  '毛绒外套',
  '外套',
  '牛仔外套',
  '皮衣',
  '夹克',
  '棒球服',
  '冲锋衣',
  '防晒衣',
  '羽绒服',
  '棉服',
  '大衣',
  '毛呢大衣',
  '西装',
  '衬衫',
  '白衬衫',
  '格子衫',
  '毛衣',
  '针织衫',
  '马甲',
  '背心',
  '吊带',
  'POLO衫',
  '礼服',
  '晚礼服',
  '连衣裙',
  '长裙',
  '碎花裙',
  '背带裙',
  '旗袍',
  '汉服',
  '马面裙',
  '和服',
  '睡衣',
  '睡裙',
  '家居服',
  '泳衣',
  '斗篷',
  '毛衣外套',
  '新衣服',
  '衣服',
  '上衣',
])

const NON_WEARABLE_CLOTHING_ITEMS = new Set([
  '雨伞',
  '遮阳伞',
  '晴雨伞',
  '伞',
  '毛线',
  '毛线团',
  '钱包',
  '零钱包',
  '卡包',
  '包包',
  '手提包',
  '单肩包',
  '斜挎包',
  '双肩包',
  '书包',
  '背包',
  '邮差包',
  '托特包',
  '帆布包',
  '帆布袋',
  '痛包',
  '化妆包',
  '行李箱',
])

const NON_TAKE_HOME_TOYS = new Set([
  '气球',
  '氢气球',
  '旋转木马',
  '秋千',
  '滑梯',
  '跷跷板',
  '摩天轮',
  '过山车',
  '抓娃娃机',
  '娃娃机',
  '泡泡',
  '肥皂泡',
  '烟花',
  '仙女棒',
  '圣诞袜',
  '南瓜灯',
  '小风车',
])

const PLACE_NAMES = new Set([
  '温室',
  '花房',
  '植物园',
  '公园',
  '花园',
  '书店',
  '独立书店',
  '图书馆',
  '自习室',
  '书架',
  '超市',
  '便利店',
  '小卖部',
  '菜市场',
  '夜市',
  '集市',
  '市集',
  '餐厅',
  '饭店',
  '食堂',
  '居酒屋',
  '咖啡馆',
  '咖啡店',
  '奶茶店',
  '面包店',
  '甜品店',
  '蛋糕店',
  '花店',
  '文具店',
  '杂货铺',
  '精品店',
  '鞋店',
  '小店',
  '肉铺',
  '电影院',
  '剧场',
  '美术馆',
  '博物馆',
  '展览馆',
  '游乐园',
  '动物园',
  '水族馆',
  '理发店',
  '美甲店',
  '自动贩卖机',
  '健身房',
  '操场',
  '球场',
  '泳池',
])

const MEDICINE_NAMES = new Set([
  '感冒药',
  '退烧药',
  '止痛药',
  '布洛芬',
  '消炎药',
  '咳嗽药',
  '润喉糖',
  '肠胃药',
  '过敏药',
  '药片',
  '胶囊',
  '冲剂',
  '中药',
  '汤药',
])

/** 根据物品名与分类推断细粒度槽位特征，供词表、自定义输入与评语引擎统一调用 */
export function inferTraits(name: string, category: Category, extra?: Partial<ThingTraits>): ThingTraits {
  const n = name.trim()
  const isPlace = PLACE_NAMES.has(n)
  const traits: ThingTraits = {}

  if (isPlace) traits.isPlace = true

  switch (category) {
    case 'food':
      if (!isPlace && !n.includes('的')) traits.edible = true
      break
    case 'fruit':
      traits.edible = true
      traits.sweetTreat = true
      break
    case 'dessert':
      if (!isPlace) {
        traits.edible = true
        traits.sweetTreat = true
      }
      break
    case 'drink':
      if (
        !isPlace &&
        !DRINK_VESSELS.has(n) &&
        !n.endsWith('杯') &&
        !n.endsWith('壶') &&
        !n.endsWith('罐') &&
        !n.endsWith('桶')
      ) {
        traits.drinkable = true
      }
      break
    case 'coffee':
      if (
        !isPlace &&
        !COFFEE_GEAR.has(n) &&
        !n.endsWith('杯') &&
        !n.endsWith('机') &&
        !n.endsWith('壶') &&
        !n.endsWith('豆') &&
        !n.endsWith('包')
      ) {
        traits.drinkable = true
      }
      break
    case 'plant':
      if (
        !NON_BLOOMING_PLANTS.has(n) &&
        (BLOOMING_FLOWERS.has(n) ||
          ((n.endsWith('花') || n.endsWith('菊') || n.endsWith('兰') || n.endsWith('玫')) &&
            !n.includes('花瓶') &&
            !n.includes('花盆') &&
            !n.includes('花洒') &&
            !n.includes('花房') &&
            !n.includes('花店') &&
            !n.includes('西兰花') &&
            !n.includes('花菜') &&
            !n.includes('棉花') &&
            !n.includes('干花') &&
            !n.includes('永生花')))
      ) {
        traits.blooming = true
      }
      break
    case 'stationery':
      if (
        WRITABLE_STATIONERY.has(n) ||
        n.endsWith('笔') ||
        n.endsWith('本') ||
        n.endsWith('笺') ||
        n.endsWith('纸')
      ) {
        if (
          !n.includes('笔袋') &&
          !n.includes('笔筒') &&
          !n.includes('笔盒') &&
          !n.includes('卷笔刀') &&
          !n.includes('笔刀') &&
          !n.includes('贴纸') &&
          !n.includes('离型纸') &&
          !n.includes('折纸') &&
          !n.includes('剪纸') &&
          !n.includes('胶带')
        ) {
          traits.writable = true
        }
      }
      break
    case 'digital':
      if (
        SCREEN_DEVICES.has(n) ||
        ((n.endsWith('手机') ||
          n.endsWith('电脑') ||
          n.endsWith('平板') ||
          n.endsWith('显示器') ||
          n.endsWith('电纸书') ||
          n.endsWith('掌机')) &&
          !n.includes('壳') &&
          !n.includes('套') &&
          !n.includes('包') &&
          !n.includes('架'))
      ) {
        traits.screenDevice = true
      }
      break
    case 'clothing':
      if (GARMENT_PIECES.has(n) || n.endsWith('衫') || n.endsWith('衣') || n.endsWith('外套') || n.endsWith('服')) {
        traits.garmentPiece = true
        traits.wearable = true
      } else if (!NON_WEARABLE_CLOTHING_ITEMS.has(n) && !n.endsWith('包') && !n.endsWith('袋') && !n.endsWith('伞')) {
        traits.wearable = true
      }
      break
    case 'toy':
      if (!isPlace && !NON_TAKE_HOME_TOYS.has(n)) {
        traits.takeHome = true
      }
      break
    case 'health':
      if (MEDICINE_NAMES.has(n) || (n.endsWith('药') && n !== '眼药水' && n !== '膏药')) {
        traits.medicine = true
      }
      break
  }

  if (extra) Object.assign(traits, extra)
  return traits
}

export const CATEGORY_NAME: Record<Category, string> = {
  food: '美食',
  fruit: '蔬果',
  dessert: '甜点',
  drink: '饮品',
  coffee: '咖啡',
  cat: '猫咪',
  dog: '狗狗',
  animal: '小动物',
  plant: '花草',
  stationery: '文具',
  book: '阅读',
  digital: '数码',
  clothing: '穿搭',
  beauty: '美妆',
  home: '家居',
  kitchen: '厨房',
  toy: '玩具',
  sport: '运动',
  music: '音乐',
  travel: '出行',
  scenery: '风景',
  shop: '逛逛',
  health: '健康',
  generic: '日常',
}
