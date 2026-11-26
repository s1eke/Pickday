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

// ---------- 细粒度槽位词集（供 ImageNet 兜底、开放词表与用户手输词典共享） ----------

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

// "编号:名字" 的紧凑写法，编号是 ImageNet-1k 的类别序号（保留给旧模型兜底兼容，已清理误触发高危项）
// 已移除：438/647 量杯（误判冰咖啡/果茶）、720 药瓶 & 845 针管（误判酸奶/护肤品并触发吃药文案）、
//        922 菜单（触发「午饭是菜单」）、918 填字游戏（误判方格手账纸）、重复 962 肉饼、
//        622 镜头盖（误判杯盖/杯垫）、412 垃圾桶、999 卷纸、433/793 泳帽浴帽、480 取款机、704 停车计时器
// 已修正：286/288/290 猫科近邻归入 cat
const TABLE: Record<Exclude<Category, 'generic'>, string> = {
  food:
    '924:牛油果酱,925:热汤,926:火锅,930:法棍,931:贝果,932:碱水结,933:汉堡,934:热狗,935:土豆泥,936:卷心菜,937:西兰花,938:花菜,939:西葫芦,940:南瓜,941:南瓜,942:南瓜,943:黄瓜,944:洋蓟,945:彩椒,947:蘑菇,959:意面,961:面团,962:肉饼,963:披萨,964:派,965:卷饼,987:玉米,998:玉米,923:一盘好吃的,809:一碗好吃的,124:小龙虾,122:大龙虾,123:大龙虾,118:大螃蟹,119:螃蟹,121:帝王蟹,415:面包',
  fruit: '948:青苹果,949:草莓,950:橙子,951:柠檬,952:无花果,953:菠萝,954:香蕉,955:菠萝蜜,956:释迦果,957:石榴,990:栗子',
  dessert: '927:甜品杯,928:冰淇淋,929:冰棍,960:巧克力酱,509:糖果',
  coffee: '967:咖啡,504:马克杯,550:咖啡机,505:咖啡壶',
  drink:
    '968:杯子,969:奶饮,966:红酒,907:红酒,440:啤酒,441:啤酒,737:汽水,898:水杯,899:水壶,849:茶壶,572:高脚杯,503:调酒壶,725:水壶,901:酒壶,653:牛奶罐',
  cat: '281:狸花猫,282:虎斑猫,283:波斯猫,284:暹罗猫,285:猫咪,286:猫咪,287:猫咪,288:猫咪,290:猫咪',
  dog:
    '151:吉娃娃,153:马尔济斯,154:京巴,155:西施犬,162:比格,187:约克夏,196:雪纳瑞,203:西高地,207:金毛,208:拉布拉多,229:古牧,231:牧羊犬,232:边牧,235:德牧,245:法斗,248:哈士奇,249:阿拉斯加,250:哈士奇,251:斑点狗,254:巴哥,258:萨摩耶,259:博美,260:松狮,263:柯基,264:柯基,265:泰迪,266:贵宾,267:贵宾',
  animal:
    '1:金鱼,7:公鸡,8:母鸡,84:孔雀,87:鹦鹉,88:鹦鹉,89:鹦鹉,90:鹦鹉,94:蜂鸟,97:鸭子,99:大鹅,100:黑天鹅,130:火烈鸟,145:企鹅,35:乌龟,36:乌龟,37:乌龟,105:考拉,107:水母,113:蜗牛,125:寄居蟹,291:狮子,292:老虎,294:棕熊,296:北极熊,301:瓢虫,309:蜜蜂,319:蜻蜓,321:蝴蝶,322:蝴蝶,323:蝴蝶,324:蝴蝶,325:蝴蝶,326:蝴蝶,327:海星,330:兔子,331:兔子,332:兔子,333:仓鼠,335:松鼠,338:豚鼠,340:斑马,341:小猪,355:羊驼,385:大象,386:大象,387:小熊猫,388:大熊猫,393:小丑鱼,277:狐狸',
  plant: '985:小雏菊,984:油菜花,986:兰花,883:花瓶,738:盆栽,989:小红果,988:橡果,991:菌子,992:菌子,996:菌子,997:菌子,580:温室',
  stationery:
    '418:圆珠笔,563:钢笔,709:笔袋,710:卷笔刀,767:橡皮,769:尺子,446:活页夹,549:信封,696:画笔,749:羽毛笔,611:拼图,398:算盘,772:别针',
  book: '921:书,917:漫画,454:书店,624:图书馆,453:书架',
  digital:
    '487:手机,590:手机,620:笔记本电脑,681:笔记本电脑,527:电脑,508:键盘,878:键盘,673:鼠标,664:显示器,782:屏幕,851:电视,605:播放器,759:相机,732:拍立得,632:音箱,650:麦克风,761:遥控器,531:电子表,530:电子钟,742:打印机,613:游戏手柄,592:硬盘,754:收音机,848:随身听,482:磁带机,481:磁带,745:投影仪,872:三脚架',
  clothing:
    '610:T恤,608:牛仔裤,841:卫衣,474:开衫,869:风衣,568:毛绒外套,834:西装,655:短裙,578:礼服,614:和服,697:睡衣,770:跑鞋,630:乐福鞋,774:凉鞋,514:靴子,502:木屐,806:袜子,658:手套,824:围巾,515:帽子,808:草帽,836:墨镜,837:墨镜,457:领结,906:领带,679:项链,893:钱包,748:包包,414:双肩包,636:邮差包,879:雨伞,842:泳衣,601:裙子,689:裙子,735:斗篷,584:发夹,911:毛线,452:帽子',
  beauty: '629:口红,711:香水,631:乳液,551:粉饼,585:喷雾,838:防晒霜,804:洗手液,589:吹风机',
  home:
    '846:台灯,619:灯罩,470:蜡烛,721:枕头,750:被子,831:沙发,765:摇椅,559:折叠椅,423:椅子,526:书桌,532:餐桌,894:衣柜,409:时钟,892:挂钟,545:电风扇,760:冰箱,651:微波炉,859:烤面包机,897:洗衣机,882:吸尘器,435:浴缸,876:浴缸,434:浴巾,700:纸巾,462:扫把,840:拖把,463:水桶,588:收纳篮,790:购物篮,728:袋子,478:纸箱,519:箱子,868:托盘,539:门垫,606:熨斗,786:缝纫机,827:灶台,811:取暖器,644:火柴,626:打火机,695:小锁,507:密码锁,604:沙漏,719:存钱罐,520:小床,564:大床,905:窗帘,794:浴帘,492:收纳箱',
  kitchen:
    '567:平底锅,909:炒锅,544:铸铁锅,521:炖锅,469:大锅,813:锅铲,910:木勺,618:汤勺,499:菜刀,828:滤网,891:华夫饼机,773:调料瓶,729:碗架,512:开瓶器,473:开罐器,766:烤架,659:大碗,534:洗碗机',
  toy: '850:小熊玩偶,417:气球,496:圣诞袜,607:南瓜灯,723:小风车,476:旋转木马,843:秋千,971:泡泡,865:玩具,800:游戏机',
  sport:
    '429:棒球,430:篮球,805:足球,852:网球,890:排球,768:橄榄球,574:高尔夫球,722:乒乓球,752:球拍,543:哑铃,422:杠铃,747:沙袋,795:滑雪板,671:山地车,444:自行车,870:三轮车,880:独轮车,615:护膝,797:睡袋,672:帐篷',
  music:
    '402:吉他,546:电吉他,579:钢琴,881:钢琴,889:小提琴,486:大提琴,541:鼓,558:长笛,776:萨克斯,593:口琴,401:手风琴,594:竖琴,420:班卓琴,684:陶笛,683:双簧管,875:长号,513:小号',
  travel:
    '436:小汽车,511:敞篷车,627:小汽车,656:小汽车,705:车厢,717:皮卡,751:赛车,817:跑车,609:越野车,468:出租车,779:校车,874:公交车,654:小巴,829:电车,466:高铁,547:火车,820:蒸汽火车,404:飞机,665:小电驴,670:摩托车,472:小船,814:快艇,576:小船,757:房车,919:路牌,920:红绿灯',
  scenery:
    '970:雪山,972:悬崖,975:湖边,978:海边,979:山谷,980:火山,973:珊瑚礁,976:海岬,977:沙洲,483:城堡,497:教堂,698:宫殿,437:灯塔,562:喷泉,821:大桥,839:大桥,888:高架桥,718:码头,536:码头,449:船屋,703:长椅,716:小栅栏,858:屋顶,663:寺院,832:佛塔,873:凯旋门',
  shop: '582:超市,762:餐厅,788:鞋店,860:小店,467:肉铺,498:电影院,886:自动贩卖机,424:理发店,791:购物车',
  health: '419:创可贴,823:听诊器,648:药箱,778:体重秤',
}

/** 被显式屏蔽的高误触发 ImageNet 序号（不落入任何通配范围） */
const BLOCKED_IMAGENET = new Set([438, 647, 720, 845, 922, 918, 622, 412, 999, 433, 793, 480, 704, 289])

const things = new Map<number, Thing>()
for (const [category, list] of Object.entries(TABLE) as [Category, string][]) {
  for (const pair of list.split(',')) {
    const [idx, name] = pair.split(':')
    things.set(Number(idx), { name, category, traits: inferTraits(name, category) })
  }
}

const inRange = (i: number, ...ranges: [number, number][]) => ranges.some(([a, b]) => i >= a && i <= b)

/** ImageNet-1k 类别序号 → 日常叫法（开放词表加载失败或旧路径调用时安全兜底） */
export function thingOf(index: number): Thing | null {
  if (BLOCKED_IMAGENET.has(index)) return null
  const hit = things.get(index)
  if (hit) return hit
  if (inRange(index, [151, 268])) return { name: '狗狗', category: 'dog', traits: {} }
  if (inRange(index, [7, 24], [80, 100], [127, 146])) return { name: '小鸟', category: 'animal', traits: {} }
  if (inRange(index, [0, 6], [389, 397])) return { name: '小鱼', category: 'animal', traits: {} }
  if (inRange(index, [300, 326])) return { name: '小虫子', category: 'animal', traits: {} }
  if (inRange(index, [365, 384])) return { name: '小猴子', category: 'animal', traits: {} }
  if (inRange(index, [0, 397])) return { name: '小动物', category: 'animal', traits: {} }
  return null
}

/** 列出旧表里所有已注册的 Thing（供语法槽位全量回归测试遍历） */
export function listLegacyThings(): Thing[] {
  const seen = new Set<string>()
  const out: Thing[] = []
  for (const t of things.values()) {
    const k = `${t.category}/${t.name}`
    if (!seen.has(k)) {
      seen.add(k)
      out.push(t)
    }
  }
  return out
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
