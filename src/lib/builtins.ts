// 内置精选模切手账贴纸包：24 张纯矢量分层 SVG（厚白边模切效果，零 SVG 滤镜，100% 兼容 <img> 与 <canvas> 导出）
import type { Category } from '../ai/taxonomy'
import type { StickerMeta } from './types'

export const BUILTIN_PREFIX = 'builtin:'

export function isBuiltinId(imgId: string): boolean {
  return imgId.startsWith(BUILTIN_PREFIX)
}

interface BuiltinSpec {
  slug: string
  label: string
  category: Category
  defaultComment: string
  sil: string
  art: string
}

const BASE_CREATED_AT = 1700000000000

/**
 * 生成带厚奶油白边（#fffdf8）与浅暖纸边（#e6d7c3）的模切贴纸 SVG：
 * 底层剪影组通过圆角粗描边形成自然连贯的刀版轮廓，绝不使用易在 Canvas 失效的 <filter>
 */
function buildStickerSvg(sil: string, art: string): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240" fill="none">' +
    `<g fill="#e6d7c3" stroke="#e6d7c3" stroke-width="26" stroke-linecap="round" stroke-linejoin="round">${sil}</g>` +
    `<g fill="#fffdf8" stroke="#fffdf8" stroke-width="23" stroke-linecap="round" stroke-linejoin="round">${sil}</g>` +
    art +
    '</svg>'
  )
}

/** 四芒星小点缀（同时可放入剪影组与画面组） */
function starPath(cx: number, cy: number, r: number): string {
  const k = +(r * 0.34).toFixed(1)
  return `M${cx} ${cy - r}L${cx + k} ${cy - k}L${cx + r} ${cy}L${cx + k} ${cy + k}L${cx} ${cy + r}L${cx - k} ${cy + k}L${cx - r} ${cy}L${cx - k} ${cy - k}Z`
}

const SPECS: BuiltinSpec[] = [
  // 1. 冰拿铁 (coffee)
  {
    slug: 'iced-latte',
    label: '冰拿铁',
    category: 'coffee',
    defaultComment: '冰块轻轻碰撞着牛奶与浓缩，一口下去午后的困意全散了。',
    sil:
      '<path d="M134 38L146 41L127 110L115 107Z"/>' +
      '<path d="M74 78C74 53 95 44 120 44C145 44 166 53 166 78Z"/>' +
      '<rect x="68" y="74" width="104" height="12" rx="6"/>' +
      '<path d="M74 84H166L154 192C153 198 148 202 142 202H98C92 202 87 198 86 192Z"/>' +
      `<path d="${starPath(55, 64, 9)}"/>`,
    art:
      // 吸管（杯盖上方段）
      '<path d="M133 38L145 41L133 82L121 79Z" fill="#e58f6b" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<path d="M130 49L142 52M126 62L138 65" stroke="#fffaf2" stroke-width="3" stroke-linecap="round"/>' +
      // 圆顶杯盖
      '<path d="M75 76C76 53 95 45 120 45C145 45 164 53 165 76Z" fill="#eef6f9" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M90 63C96 54 108 50 120 50" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round"/>' +
      // 杯身牛奶基底与分层咖啡
      '<path d="M75 84H165L154 191C153.2 197 148 201 142 201H98C92 201 86.8 197 86 191Z" fill="#fff7ea"/>' +
      // 下层燕麦奶阴影
      '<path d="M82 148C98 142 114 154 130 148C144 143 153 147 158 149L154 191C153.2 197 148 201 142 201H98C92 201 86.8 197 86 191Z" fill="#f6ead7"/>' +
      // 中层焦糖拿铁晕染
      '<path d="M77 104H163L159 152C146 158 134 146 118 153C104 159 91 150 81 154Z" fill="#d9975b"/>' +
      // 上层浓缩咖啡液
      '<path d="M76 92H164L161 124C149 131 136 121 122 128C108 135 92 124 79 129Z" fill="#7c4e32"/>' +
      // 杯内吸管段
      '<path d="M124 84L134 86L117 156L107 153Z" fill="#e58f6b" fill-opacity="0.55"/>' +
      // 圆润冰块
      '<rect x="88" y="96" width="24" height="22" rx="6" transform="rotate(-10 88 96)" fill="#fffdf8" fill-opacity="0.86" stroke="#4a382c" stroke-width="3"/>' +
      '<rect x="125" y="99" width="25" height="22" rx="6" transform="rotate(12 125 99)" fill="#fffdf8" fill-opacity="0.84" stroke="#4a382c" stroke-width="3"/>' +
      '<rect x="104" y="124" width="24" height="21" rx="6" transform="rotate(-5 104 124)" fill="#fffdf8" fill-opacity="0.78" stroke="#4a382c" stroke-width="2.8"/>' +
      // 牛皮纸隔热杯套 + 咖啡豆徽章
      '<path d="M80 132H160L156 168H84Z" fill="#f3c57c" stroke="#4a382c" stroke-width="4"/>' +
      '<circle cx="120" cy="150" r="12" fill="#fffaf2" stroke="#4a382c" stroke-width="3.2"/>' +
      '<ellipse cx="120" cy="150" rx="5.5" ry="7.2" transform="rotate(-22 120 150)" fill="#7c4e32"/>' +
      '<path d="M118 144C121 148 119 152 122 156" stroke="#fffaf2" stroke-width="2" stroke-linecap="round"/>' +
      // 杯身高光与外框
      '<path d="M85 92L92 186" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-opacity="0.72"/>' +
      '<path d="M75 84H165L154 191C153.2 197 148 201 142 201H98C92 201 86.8 197 86 191Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 杯盖卡扣边
      '<rect x="69" y="75" width="102" height="11" rx="5.5" fill="#fffdf8" stroke="#4a382c" stroke-width="4.3"/>' +
      // 小星星
      `<path d="${starPath(55, 64, 9)}" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8" stroke-linejoin="round"/>`,
  },

  // 2. 手冲咖啡 (coffee)
  {
    slug: 'pour-over',
    label: '手冲咖啡',
    category: 'coffee',
    defaultComment: '热水绕着圈慢慢注下，满屋子都是让人安心的烘焙香气。',
    sil:
      '<path fill="none" d="M104 42C99 50 106 56 102 64M126 38C121 47 128 53 124 62"/>' +
      '<path d="M74 68H156L134 120H96Z"/>' +
      '<path d="M148 76H168C176 76 180 83 177 91C174 99 165 104 142 106"/>' +
      '<rect x="86" y="116" width="58" height="10" rx="5"/>' +
      '<path d="M88 126H142L162 174C166 186 157 198 144 198H86C73 198 64 186 68 174Z"/>' +
      '<path d="M142 134H168C178 134 184 142 182 154L178 176C176 184 168 186 160 182"/>',
    art:
      // 热气弧线
      '<path d="M104 42C99 50 106 56 102 64M126 38C121 47 128 53 124 62" stroke="#e58f6b" stroke-width="4" stroke-linecap="round"/>' +
      // 滤纸与咖啡粉闷蒸鼓包
      '<path d="M84 68C94 56 136 56 146 68Z" fill="#fffaf2" stroke="#4a382c" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<path d="M92 69C102 61 128 61 138 69Z" fill="#8b5839"/>' +
      // 滤杯右耳把手
      '<path d="M146 78H166C174 78 178 85 174 92C171 98 162 103 139 104" stroke="#4a382c" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M146 78H166C174 78 178 85 174 92C171 98 162 103 139 104" stroke="#e58f6b" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 分享壶右侧手柄
      '<path d="M142 135H167C176 135 181 142 179 152L175 173C173 180 166 182 158 179" stroke="#4a382c" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M142 135H167C176 135 181 142 179 152L175 173C173 180 166 182 158 179" stroke="#8a5a3c" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 玻璃分享壶壶身
      '<path d="M89 125H141L161 173C165 185 156 198 143 198H87C74 198 65 185 69 173Z" fill="#eef6f8"/>' +
      // 琥珀色咖啡液
      '<path d="M75 157C92 152 108 160 124 155C137 151 147 154 155 157L161 173C165 185 156 198 143 198H87C74 198 65 185 69 173Z" fill="#7a472a"/>' +
      '<ellipse cx="115" cy="157" rx="39" ry="6" fill="#b97241"/>' +
      // 滴落的咖啡水珠
      '<path d="M115 128C115 128 110 136 110 140C110 143 112.2 145 115 145C117.8 145 120 143 120 140C120 136 115 128 115 128Z" fill="#8b5230"/>' +
      // 刻度与玻璃高光
      '<path d="M83 142L76 180" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-opacity="0.78"/>' +
      '<path d="M128 166H138M131 178H141" stroke="#fffaf2" stroke-width="2.8" stroke-linecap="round" stroke-opacity="0.75"/>' +
      '<path d="M89 125H141L161 173C165 185 156 198 143 198H87C74 198 65 185 69 173Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 陶瓷条纹 V60 滤杯
      '<path d="M74 68H156L134 119H96Z" fill="#e58f6b" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<path d="M92 74L104 114M115 74V114M138 74L126 114" stroke="#f6b899" stroke-width="3.2" stroke-linecap="round"/>' +
      '<rect x="86" y="116" width="58" height="10" rx="5" fill="#f5b855" stroke="#4a382c" stroke-width="4"/>',
  },

  // 3. 珍珠奶茶 (drink)
  {
    slug: 'boba-tea',
    label: '珍珠奶茶',
    category: 'drink',
    defaultComment: '嚼着软糯黑糖珍珠喝一大口奶茶，快乐来得直接又实在。',
    sil:
      '<path d="M126 36L142 40L128 96L112 92Z"/>' +
      '<ellipse cx="120" cy="72" rx="52" ry="12"/>' +
      '<path d="M72 72H168L155 191C154 197 149 201 142 201H98C91 201 86 197 85 191Z"/>' +
      `<path d="${starPath(182, 58, 9)}"/>`,
    art:
      // 薄荷宽吸管
      '<path d="M126 37L141 41L129 88L114 84Z" fill="#8ecfc0" stroke="#4a382c" stroke-width="4.3" stroke-linejoin="round"/>' +
      '<ellipse cx="133.5" cy="39" rx="7.8" ry="3.2" transform="rotate(14 133.5 39)" fill="#6ab5a4" stroke="#4a382c" stroke-width="3.2"/>' +
      // 奶茶杯身
      '<path d="M73 74H167L155 190C154 196.5 148.5 201 142 201H98C91.5 201 86 196.5 85 190Z" fill="#efc79e"/>' +
      // 顶部奶盖分层
      '<path d="M74 74H166L163 103C149 109 135 100 120 106C105 112 90 102 77 106Z" fill="#fffaf0"/>' +
      // 黑糖虎纹挂壁
      '<path d="M82 142C94 136 98 152 108 146M158 138C146 132 140 149 131 144" stroke="#9e5d34" stroke-width="5.5" stroke-linecap="round" stroke-opacity="0.55"/>' +
      // 吸管杯内剪影
      '<path d="M116 84L129 87L115 148L102 145Z" fill="#8ecfc0" fill-opacity="0.45"/>' +
      // 软糯黑糖珍珠群 + 高光点
      '<circle cx="98" cy="184" r="9.5" fill="#4a382c"/><circle cx="95" cy="181" r="2.5" fill="#fffaf2"/>' +
      '<circle cx="119" cy="187" r="10" fill="#4a382c"/><circle cx="116" cy="184" r="2.6" fill="#fffaf2"/>' +
      '<circle cx="141" cy="184" r="9.5" fill="#4a382c"/><circle cx="138" cy="181" r="2.5" fill="#fffaf2"/>' +
      '<circle cx="93" cy="164" r="9" fill="#5c3e2b"/><circle cx="90" cy="161" r="2.3" fill="#fffaf2"/>' +
      '<circle cx="111" cy="168" r="9.2" fill="#4a382c"/><circle cx="108" cy="165" r="2.4" fill="#fffaf2"/>' +
      '<circle cx="131" cy="166" r="9.2" fill="#5c3e2b"/><circle cx="128" cy="163" r="2.4" fill="#fffaf2"/>' +
      '<circle cx="148" cy="163" r="8.5" fill="#4a382c"/><circle cx="145" cy="160" r="2.2" fill="#fffaf2"/>' +
      // 呆萌笑脸贴标
      '<ellipse cx="120" cy="128" rx="22" ry="16" fill="#fffdf8" stroke="#4a382c" stroke-width="3.4"/>' +
      '<circle cx="112" cy="126" r="2.5" fill="#4a382c"/><circle cx="128" cy="126" r="2.5" fill="#4a382c"/>' +
      '<ellipse cx="107" cy="131" rx="3.8" ry="2.2" fill="#f6a69e"/><ellipse cx="133" cy="131" rx="3.8" ry="2.2" fill="#f6a69e"/>' +
      '<path d="M116 131C118 134 122 134 124 131" stroke="#4a382c" stroke-width="2.6" stroke-linecap="round"/>' +
      // 高光与杯轮廓
      '<path d="M84 90L91 182" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-opacity="0.68"/>' +
      '<path d="M73 74H167L155 190C154 196.5 148.5 201 142 201H98C91.5 201 86 196.5 85 190Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 封口膜顶盖
      '<ellipse cx="120" cy="73" rx="51" ry="11" fill="#f6b8ae" stroke="#4a382c" stroke-width="4.4"/>' +
      '<ellipse cx="120" cy="73" rx="38" ry="6.5" fill="#ffe6df"/>' +
      `<path d="${starPath(182, 58, 9)}" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8" stroke-linejoin="round"/>`,
  },

  // 4. 柠檬气泡水 (drink)
  {
    slug: 'lemon-soda',
    label: '柠檬气泡水',
    category: 'drink',
    defaultComment: '咕嘟咕嘟冒着气泡的清爽酸甜，把一整天的闷热都吹散了。',
    sil:
      '<path d="M88 40L100 43L110 92L98 94Z"/>' +
      '<circle cx="162" cy="72" r="25"/>' +
      '<path d="M72 72H158L152 192C151.5 198 146.5 202 140 202H90C83.5 202 78.5 198 78 192Z"/>' +
      '<path d="M118 68C121 52 136 46 144 58C136 68 124 72 118 68Z"/>',
    art:
      // 杯沿整片黄柠檬
      '<circle cx="162" cy="72" r="24" fill="#f5b855" stroke="#4a382c" stroke-width="4.3"/>' +
      '<circle cx="162" cy="72" r="19" fill="#fffaf0"/>' +
      '<circle cx="162" cy="72" r="15.5" fill="#ffd88a"/>' +
      '<path d="M162 56V88M146 72H178M151 61L173 83M173 61L151 83" stroke="#fffaf0" stroke-width="2.4"/>' +
      // 吸管与薄荷叶
      '<path d="M88 41L99 44L108 86L97 88Z" fill="#f69a8e" stroke="#4a382c" stroke-width="4.1" stroke-linejoin="round"/>' +
      '<path d="M118 70C119 52 135 45 144 57C137 68 126 73 118 70Z" fill="#6ab596" stroke="#4a382c" stroke-width="3.8" stroke-linejoin="round"/>' +
      '<path d="M121 67L137 56" stroke="#4a382c" stroke-width="2.4" stroke-linecap="round"/>' +
      // 玻璃杯与沁凉苏打水
      '<path d="M73 74H157L151 191C150.5 197 146 201 140 201H90C84 201 79.5 197 79 191Z" fill="#eef9f6"/>' +
      '<path d="M75 98C92 93 108 103 124 97C137 92 147 96 155 99L151 191C150.5 197 146 201 140 201H90C84 201 79.5 197 79 191Z" fill="#bcebe0"/>' +
      '<path d="M77 144C95 138 113 150 131 143C141 139 148 142 153 145L151 191C150.5 197 146 201 140 201H90C84 201 79.5 197 79 191Z" fill="#8ecfc0"/>' +
      // 杯内半片柠檬与冰块
      '<path d="M92 152A22 22 0 0 1 134 142Z" fill="#ffd88a" stroke="#f5b855" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M95 150A18 18 0 0 1 130 142Z" fill="#ffe79e"/>' +
      '<rect x="90" y="108" width="24" height="22" rx="6" transform="rotate(-12 90 108)" fill="#fffdf8" fill-opacity="0.82" stroke="#4a382c" stroke-width="2.8"/>' +
      // 咕嘟气泡
      '<circle cx="134" cy="118" r="4.5" fill="#fffdf8"/><circle cx="124" cy="132" r="3.2" fill="#fffdf8"/>' +
      '<circle cx="102" cy="174" r="4" fill="#fffdf8"/><circle cx="132" cy="170" r="5" fill="#fffdf8"/>' +
      '<circle cx="118" cy="183" r="3.2" fill="#fffdf8"/>' +
      // 杯壁高光与描边
      '<path d="M84 86L88 184" stroke="#ffffff" stroke-width="4.6" stroke-linecap="round" stroke-opacity="0.8"/>' +
      '<path d="M73 74H157L151 191C150.5 197 146 201 140 201H90C84 201 79.5 197 79 191Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>',
  },

  // 5. 草莓奶油蛋糕 (dessert)
  {
    slug: 'strawberry-cake',
    label: '草莓奶油蛋糕',
    category: 'dessert',
    defaultComment: '蓬松海绵蛋糕夹着鲜甜草莓，挖下一勺就是温柔的小奖励。',
    sil:
      '<ellipse cx="120" cy="179" rx="76" ry="20"/>' +
      '<path d="M62 118L134 74L178 104V174L62 174Z"/>' +
      '<circle cx="130" cy="76" r="18"/>' +
      '<path d="M130 50C120 50 114 62 120 74C125 82 135 82 140 74C146 62 140 50 130 50Z"/>',
    art:
      // 天空蓝花边甜品盘
      '<ellipse cx="120" cy="180" rx="75" ry="19" fill="#8fbce6" stroke="#4a382c" stroke-width="4.4"/>' +
      '<ellipse cx="120" cy="178" rx="61" ry="13" fill="#dcebf9" stroke="#fffdf8" stroke-width="2.5"/>' +
      // 蛋糕侧面（海绵层 + 奶油夹心层）
      '<path d="M64 118H176V172C176 175 173 177 170 177H70C67 177 64 175 64 172Z" fill="#ffd88a"/>' +
      '<rect x="64" y="138" width="112" height="17" fill="#fffdf8"/>' +
      // 夹心草莓切面
      '<ellipse cx="86" cy="146.5" rx="10" ry="6.5" fill="#ea6a63"/><ellipse cx="86" cy="146.5" rx="4" ry="2.5" fill="#ffd88a"/>' +
      '<ellipse cx="120" cy="146.5" rx="10" ry="6.5" fill="#ea6a63"/><ellipse cx="120" cy="146.5" rx="4" ry="2.5" fill="#ffd88a"/>' +
      '<ellipse cx="154" cy="146.5" rx="10" ry="6.5" fill="#ea6a63"/><ellipse cx="154" cy="146.5" rx="4" ry="2.5" fill="#ffd88a"/>' +
      // 蛋糕顶层奶油抹面与垂挂波浪
      '<path d="M62 118L134 74L178 104L178 122C168 128 159 119 150 125C140 131 130 120 120 126C110 132 100 120 90 126C80 131 71 122 62 126Z" fill="#fffdf8"/>' +
      // 蛋糕主体墨线
      '<path d="M64 118V172C64 175 67 177 70 177H170C173 177 176 175 176 172V104" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M62 118L134 74L178 104L178 122C168 128 159 119 150 125C140 131 130 120 120 126C110 132 100 120 90 126C80 131 71 122 62 126Z" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      // 裱花奶油球
      '<path d="M111 87C111 78 119 72 130 72C141 72 149 78 149 87C149 93 141 97 130 97C119 97 111 93 111 87Z" fill="#fffdf8" stroke="#4a382c" stroke-width="3.8"/>' +
      // 顶部整颗红颜草莓
      '<path d="M130 48C117 48 111 61 116 74C120 83 126 87 130 87C134 87 140 83 144 74C149 61 143 48 130 48Z" fill="#ea6a63" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<path d="M119 52C124 56 127 56 130 52C133 56 136 56 141 52L135 46L130 50L125 46Z" fill="#6ab596" stroke="#4a382c" stroke-width="3.2" stroke-linejoin="round"/>' +
      '<circle cx="125" cy="64" r="1.8" fill="#ffd88a"/><circle cx="135" cy="64" r="1.8" fill="#ffd88a"/><circle cx="130" cy="73" r="1.8" fill="#ffd88a"/>',
  },

  // 6. 焦糖布丁 (dessert)
  {
    slug: 'caramel-pudding',
    label: '焦糖布丁',
    category: 'dessert',
    defaultComment: '微苦焦糖顺着嫩滑布丁淌下来，晃一晃心都跟着软乎乎的。',
    sil:
      '<ellipse cx="120" cy="176" rx="76" ry="22"/>' +
      '<path d="M66 172L82 96C84 88 98 84 120 84C142 84 156 88 158 96L174 172Z"/>' +
      '<circle cx="120" cy="78" r="18"/>' +
      '<circle cx="122" cy="60" r="12"/>' +
      '<path fill="none" d="M124 50C130 40 140 38 146 42"/>',
    art:
      // 暖白复古高脚甜品碟
      '<path d="M98 184L92 198H148L142 184Z" fill="#ead8c2" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '<ellipse cx="120" cy="175" rx="75" ry="21" fill="#fffaf2" stroke="#4a382c" stroke-width="4.4"/>' +
      '<ellipse cx="120" cy="175" rx="63" ry="15" fill="none" stroke="#e58f6b" stroke-width="2.8" stroke-dasharray="6 5"/>' +
      // 碟底焦糖酱池
      '<ellipse cx="120" cy="173" rx="54" ry="12" fill="#9c5528"/>' +
      // Q弹蛋奶布丁主体
      '<path d="M68 170L83 98C85 90 99 86 120 86C141 86 155 90 157 98L172 170C160 179 80 179 68 170Z" fill="#ffd88a"/>' +
      '<path d="M134 92L157 98L172 170C162 176 146 178 130 178L138 110Z" fill="#f5b855" fill-opacity="0.55"/>' +
      // 焦糖淋面（流淌水滴边）
      '<path d="M83 98C85 90 99 86 120 86C141 86 155 90 157 98L161 117C155 121 151 113 146 118C141 124 137 132 131 132C125 132 124 117 117 117C110 117 108 129 101 129C94 129 93 116 87 117L79 116Z" fill="#7c4120"/>' +
      '<ellipse cx="114" cy="96" rx="22" ry="5" fill="#b46835"/>' +
      // 布丁高光与轮廓
      '<path d="M80 130L75 160" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-opacity="0.75"/>' +
      '<path d="M68 170L83 98C85 90 99 86 120 86C141 86 155 90 157 98L172 170C160 179 80 179 68 170Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 奶油花 + 红樱桃
      '<path d="M102 84C102 74 110 68 120 68C130 68 138 74 138 84C138 90 130 94 120 94C110 94 102 90 102 84Z" fill="#fffdf8" stroke="#4a382c" stroke-width="3.8"/>' +
      '<path d="M124 52C129 41 139 38 146 42" stroke="#4a382c" stroke-width="3.6" stroke-linecap="round"/>' +
      '<circle cx="121" cy="61" r="11.5" fill="#ea6a63" stroke="#4a382c" stroke-width="3.8"/>' +
      '<circle cx="117" cy="57" r="3" fill="#ffffff" fill-opacity="0.8"/>',
  },

  // 7. 黄油可颂 (dessert)
  {
    slug: 'croissant',
    label: '黄油可颂',
    category: 'dessert',
    defaultComment: '刚出炉的酥皮掉着细碎金黄，空气里满是浓郁的黄油香气。',
    sil:
      '<g transform="rotate(-14 120 124)">' +
      '<ellipse cx="52" cy="152" rx="21" ry="16" transform="rotate(30 52 152)"/>' +
      '<ellipse cx="188" cy="152" rx="21" ry="16" transform="rotate(-30 188 152)"/>' +
      '<ellipse cx="76" cy="126" rx="28" ry="24" transform="rotate(18 76 126)"/>' +
      '<ellipse cx="164" cy="126" rx="28" ry="24" transform="rotate(-18 164 126)"/>' +
      '<ellipse cx="120" cy="108" rx="40" ry="32"/>' +
      '</g>' +
      `<path d="${starPath(60, 68, 9.5)}"/>` +
      `<path d="${starPath(180, 78, 7.5)}"/>`,
    art:
      '<g transform="rotate(-14 120 124)">' +
      // 两端酥脆羊角尖
      '<path d="M36 158C31 145 43 130 62 134C73 137 75 154 64 163C53 172 40 168 36 158Z" fill="#d97c43" stroke="#4a382c" stroke-width="4.3" stroke-linejoin="round"/>' +
      '<path d="M204 158C209 145 197 130 178 134C167 137 165 154 176 163C187 172 200 168 204 158Z" fill="#d97c43" stroke="#4a382c" stroke-width="4.3" stroke-linejoin="round"/>' +
      // 第二层酥皮卷
      '<path d="M53 134C51 111 72 96 95 102C108 106 106 138 89 149C72 159 55 151 53 134Z" fill="#eb9b4f" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M187 134C189 111 168 96 145 102C132 106 134 138 151 149C168 159 185 151 187 134Z" fill="#eb9b4f" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M66 113C74 107 84 107 90 113M174 113C166 107 156 107 150 113" stroke="#ffd88a" stroke-width="4" stroke-linecap="round"/>' +
      // 中央最饱满的金黄开酥层
      '<path d="M82 108C82 81 99 70 120 70C141 70 158 81 158 108C158 131 141 144 120 144C99 144 82 131 82 108Z" fill="#f5b855" stroke="#4a382c" stroke-width="4.5"/>' +
      '<path d="M90 98C101 80 139 80 150 98C138 91 102 91 90 98Z" fill="#ffd88a"/>' +
      '<path d="M103 85C114 81 126 81 137 85" stroke="#fffdf8" stroke-width="4.5" stroke-linecap="round" stroke-opacity="0.84"/>' +
      '<path d="M95 112C110 105 130 105 145 112M97 127C111 135 129 135 143 127" stroke="#d4783e" stroke-width="3.8" stroke-linecap="round"/>' +
      '</g>' +
      `<path d="${starPath(60, 68, 9.5)}" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8" stroke-linejoin="round"/>` +
      `<path d="${starPath(180, 78, 7.5)}" fill="#ffd88a" stroke="#4a382c" stroke-width="2.6" stroke-linejoin="round"/>`,
  },

  // 8. 溏心蛋吐司 (food)
  {
    slug: 'egg-toast',
    label: '溏心蛋吐司',
    category: 'food',
    defaultComment: '吐司烤得金黄酥脆，戳破流心蛋黄的那一刻幸福感拉满了。',
    sil:
      '<path d="M56 98C46 84 56 54 88 54C104 54 114 60 120 66C126 60 136 54 152 54C184 54 194 84 184 98L180 182C179 191 172 198 162 198H78C68 198 61 191 60 182Z"/>',
    art:
      // 厚切焦糖吐司外皮阴影层（立体厚度）
      '<path d="M60 104L184 104L180 184C179 193 172 199 162 199H78C68 199 61 193 60 184Z" fill="#c9743c"/>' +
      // 吐司烤边主形
      '<path d="M57 96C47 82 57 54 88 54C104 54 114 60 120 66C126 60 136 54 152 54C183 54 193 82 183 96L179 178C178 187 171 194 161 194H79C69 194 62 187 61 178Z" fill="#df8b4e" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 奶香吐司内芯 + 微烤浅黄圈
      '<path d="M68 97C61 86 68 65 90 65C104 65 114 71 120 76C126 71 136 65 150 65C172 65 179 86 172 97L168 173C167.5 179 163 183 157 183H83C77 183 72.5 179 72 173Z" fill="#fff5de"/>' +
      '<rect x="82" y="88" width="76" height="80" rx="22" fill="#f7dfa8" fill-opacity="0.65"/>' +
      // 云朵状煎蛋白
      '<path d="M84 114C82 96 98 85 116 89C128 84 148 90 152 106C162 116 160 136 148 146C152 160 138 172 122 168C108 174 90 166 88 152C76 144 74 126 84 114Z" fill="#fffdf8" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      // 橙黄流心蛋黄
      '<circle cx="121" cy="129" r="22" fill="#f59b3d" stroke="#4a382c" stroke-width="3.8"/>' +
      '<circle cx="120" cy="128" r="16" fill="#ffb84d"/>' +
      '<ellipse cx="113" cy="121" rx="6" ry="3.8" transform="rotate(-28 113 121)" fill="#ffffff" fill-opacity="0.88"/>' +
      '<circle cx="127" cy="136" r="2.5" fill="#ffffff" fill-opacity="0.65"/>' +
      // 欧芹与黑胡椒碎点缀
      '<circle cx="96" cy="108" r="2.6" fill="#6ab596"/><circle cx="144" cy="112" r="2.6" fill="#6ab596"/>' +
      '<circle cx="98" cy="150" r="2.8" fill="#6ab596"/><circle cx="141" cy="151" r="2.4" fill="#6ab596"/>',
  },

  // 9. 日式拉面 (food)
  {
    slug: 'ramen-bowl',
    label: '日式拉面',
    category: 'food',
    defaultComment: '热气腾腾的浓汤裹着劲道面条，一口热汤下肚整个人都暖了。',
    sil:
      '<path d="M58 76L190 62L192 78L60 92Z"/>' +
      '<path d="M84 82H164V112H84Z"/>' +
      '<path d="M138 74L170 63L180 112L144 118Z"/>' +
      '<ellipse cx="120" cy="120" rx="74" ry="26"/>' +
      '<path d="M46 120H194C192 166 164 195 120 195C76 195 48 166 46 120Z"/>' +
      '<rect x="88" y="189" width="64" height="12" rx="5"/>',
    art:
      // 碗后方海苔片
      '<path d="M138 74L169 63L180 114L145 120Z" fill="#4f664b" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M148 77L164 71M151 89L167 83" stroke="#738f6d" stroke-width="2.5" stroke-linecap="round"/>' +
      // 筷子（稳稳搭在碗沿与海苔前，挑起一缕热面）
      '<path d="M92 78V108M102 77V108M112 76V106" stroke="#ffe59e" stroke-width="4.5" stroke-linecap="round"/>' +
      '<path d="M58 74L190 60M60 85L191 71" stroke="#4a382c" stroke-width="7.8" stroke-linecap="round"/>' +
      '<path d="M58 74L190 60M60 85L191 71" stroke="#d88c51" stroke-width="3.5" stroke-linecap="round"/>' +
      // 碗口浓汤与配料区
      '<ellipse cx="120" cy="120" rx="73" ry="26" fill="#fffaf2" stroke="#4a382c" stroke-width="4.4"/>' +
      '<ellipse cx="120" cy="122" rx="65" ry="21" fill="#f3ae49"/>' +
      // 劲道波浪面条
      '<path d="M72 120C80 112 88 128 96 120C104 112 112 128 120 120M78 130C86 122 94 136 102 128C110 120 118 136 126 128" stroke="#ffe59e" stroke-width="5" stroke-linecap="round"/>' +
      // 叉烧肉片
      '<ellipse cx="88" cy="112" rx="22" ry="15" transform="rotate(-12 88 112)" fill="#f2baa1" stroke="#4a382c" stroke-width="3.6"/>' +
      '<path d="M78 110C84 104 95 106 97 113C99 119 89 122 84 117" stroke="#c8754e" stroke-width="3.2" stroke-linecap="round"/>' +
      // 溏心卤蛋半颗
      '<ellipse cx="126" cy="109" rx="16" ry="12" transform="rotate(10 126 109)" fill="#fffdf8" stroke="#4a382c" stroke-width="3.5"/>' +
      '<ellipse cx="126" cy="110" rx="8.5" ry="6.5" fill="#ee8838"/>' +
      // 鸣门卷鱼板 + 葱花
      '<ellipse cx="154" cy="122" rx="13" ry="10" fill="#fffdf8" stroke="#4a382c" stroke-width="3.2"/>' +
      '<path d="M150 122C150 118 156 117 158 121C160 125 153 127 151 124" stroke="#f07e88" stroke-width="2.8" stroke-linecap="round"/>' +
      '<circle cx="108" cy="127" r="4" fill="#6ab596"/><circle cx="116" cy="131" r="3.5" fill="#6ab596"/><circle cx="136" cy="128" r="3.8" fill="#6ab596"/>' +
      // 碗足与陶土色拉面碗身
      '<rect x="89" y="188" width="62" height="12" rx="5" fill="#c96f4d" stroke="#4a382c" stroke-width="4.2"/>' +
      '<path d="M47 122C68 138 172 138 193 122C189 166 162 192 120 192C78 192 51 166 47 122Z" fill="#e58f6b" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 碗腹米白装饰带与波纹
      '<path d="M55 146C82 158 158 158 185 146L180 160C155 171 85 171 60 160Z" fill="#fffaf2"/>' +
      '<path d="M74 154H88M102 157H116M130 157H144M156 154H168" stroke="#4a382c" stroke-width="3" stroke-linecap="round"/>',
  },

  // 10. 红颜草莓 (fruit)
  {
    slug: 'strawberry',
    label: '红颜草莓',
    category: 'fruit',
    defaultComment: '红扑扑的草莓还带着水珠，一口咬下去满嘴都是清甜果香。',
    sil:
      '<g transform="rotate(8 120 126)">' +
      '<path fill="none" d="M120 44C122 54 120 62 120 68"/>' +
      '<path d="M74 68C92 56 148 56 166 68C154 84 86 84 74 68Z"/>' +
      '<path d="M120 62C74 62 58 100 68 138C78 172 104 198 120 198C136 198 162 172 172 138C182 100 166 62 120 62Z"/>' +
      '</g>' +
      '<circle cx="172" cy="76" r="18"/>',
    art:
      '<g transform="rotate(8 120 126)">' +
      // 饱满草莓果实 + 暗部层次
      '<path d="M120 64C75 64 60 100 70 137C79 171 104 197 120 197C136 197 161 171 170 137C180 100 165 64 120 64Z" fill="#ea6a63"/>' +
      '<path d="M136 70C166 78 178 108 169 138C160 171 135 196 120 197C132 184 146 156 149 126C151 102 145 82 136 70Z" fill="#d3504b" fill-opacity="0.55"/>' +
      // 水灵高光弧
      '<path d="M84 96C80 112 82 128 88 142" stroke="#ffb5ae" stroke-width="7" stroke-linecap="round"/>' +
      '<circle cx="88" cy="86" r="4" fill="#ffffff" fill-opacity="0.8"/>' +
      // 草莓籽（水滴金黄点）
      '<ellipse cx="102" cy="106" rx="2.6" ry="3.8" fill="#ffd88a"/><ellipse cx="124" cy="104" rx="2.6" ry="3.8" fill="#ffd88a"/><ellipse cx="145" cy="108" rx="2.6" ry="3.8" fill="#ffd88a"/>' +
      '<ellipse cx="92" cy="128" rx="2.6" ry="3.8" fill="#ffd88a"/><ellipse cx="113" cy="127" rx="2.6" ry="3.8" fill="#ffd88a"/><ellipse cx="135" cy="128" rx="2.6" ry="3.8" fill="#ffd88a"/><ellipse cx="154" cy="128" rx="2.4" ry="3.6" fill="#ffd88a"/>' +
      '<ellipse cx="102" cy="151" rx="2.6" ry="3.8" fill="#ffd88a"/><ellipse cx="123" cy="152" rx="2.6" ry="3.8" fill="#ffd88a"/><ellipse cx="143" cy="150" rx="2.6" ry="3.8" fill="#ffd88a"/>' +
      '<ellipse cx="113" cy="173" rx="2.5" ry="3.6" fill="#ffd88a"/><ellipse cx="130" cy="173" rx="2.5" ry="3.6" fill="#ffd88a"/>' +
      // 果实外轮廓
      '<path d="M120 64C75 64 60 100 70 137C79 171 104 197 120 197C136 197 161 171 170 137C180 100 165 64 120 64Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 五瓣绿萼叶与果蒂
      '<path d="M120 42C122 52 120 60 120 66" stroke="#4a382c" stroke-width="5" stroke-linecap="round"/>' +
      '<path d="M120 62L96 54L104 72L72 68L98 84L120 74L142 84L168 68L136 72L144 54Z" fill="#6ab596" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '</g>' +
      // 旁边一朵小白草莓花
      '<g transform="translate(172 76)">' +
      '<circle cx="0" cy="-10" r="7.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3"/>' +
      '<circle cx="9.5" cy="-3" r="7.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3"/>' +
      '<circle cx="6" cy="8" r="7.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3"/>' +
      '<circle cx="-6" cy="8" r="7.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3"/>' +
      '<circle cx="-9.5" cy="-3" r="7.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3"/>' +
      '<circle cx="0" cy="0" r="6" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8"/>' +
      '</g>',
  },

  // 11. 阳光水蜜桃 (fruit)
  {
    slug: 'peach',
    label: '阳光水蜜桃',
    category: 'fruit',
    defaultComment: '粉白渐变的蜜桃闻着就甜丝丝的，把夏天的温柔捧在手心。',
    sil:
      '<path d="M120 48C110 66 84 74 68 96C50 120 56 160 82 182C98 195 112 198 120 194C128 198 142 195 158 182C184 160 190 120 172 96C156 74 130 66 120 48Z"/>' +
      '<path d="M122 186C146 196 178 186 184 166C166 156 140 166 122 186Z"/>' +
      '<path d="M118 186C96 196 66 186 60 168C76 158 100 166 118 186Z"/>',
    art:
      // 蜜桃尖朝上的经典饱满水蜜桃造型 + 底部双绿叶承托
      '<path d="M118 188C96 198 66 188 60 169C77 159 101 167 118 188Z" fill="#8ecfc0" stroke="#4a382c" stroke-width="4.1" stroke-linejoin="round"/>' +
      '<path d="M122 188C146 198 178 188 184 167C166 157 140 167 122 188Z" fill="#6ab596" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<path d="M130 182C146 177 160 174 172 171" stroke="#4a382c" stroke-width="2.6" stroke-linecap="round"/>' +
      // 奶油蜜桃柔粉底色
      '<path d="M120 48C108 67 82 75 66 98C49 123 56 161 83 182C99 194 112 196 120 191C128 196 141 194 157 182C184 161 191 123 174 98C158 75 132 67 120 48Z" fill="#ffd9cc"/>' +
      // 自然圆润蜜桃红晕（桃尖与两颊柔粉过渡）
      '<ellipse cx="120" cy="116" rx="54" ry="48" fill="#f7aba0"/>' +
      '<path d="M120 48C109 66 86 74 71 95C88 118 106 126 120 126C134 126 152 118 169 95C154 74 131 66 120 48Z" fill="#ef8383"/>' +
      '<circle cx="92" cy="134" r="18" fill="#f59892" fill-opacity="0.55"/>' +
      '<circle cx="148" cy="134" r="18" fill="#f59892" fill-opacity="0.55"/>' +
      // 绒毛柔光与水珠
      '<path d="M75 112C69 128 72 146 82 160" stroke="#fffaf4" stroke-width="6.5" stroke-linecap="round" stroke-opacity="0.76"/>' +
      '<circle cx="154" cy="120" r="4.5" fill="#fffdf8" fill-opacity="0.85"/>' +
      '<circle cx="160" cy="133" r="2.6" fill="#fffdf8" fill-opacity="0.85"/>' +
      // 蜜桃轮廓与微弧桃缝线
      '<path d="M120 48C108 67 82 75 66 98C49 123 56 161 83 182C99 194 112 196 120 191C128 196 141 194 157 182C184 161 191 123 174 98C158 75 132 67 120 48Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<path d="M120 96C132 122 132 158 120 190" stroke="#4a382c" stroke-width="3.6" stroke-linecap="round"/>',
  },

  // 12. 揣手橘猫 (cat)
  {
    slug: 'orange-cat',
    label: '揣手橘猫',
    category: 'cat',
    defaultComment: '圆滚滚的橘猫揣着小手眯眼打盹，连晒太阳都格外认真。',
    sil:
      '<path d="M72 88L64 52L98 68Z"/>' +
      '<path d="M168 88L176 52L142 68Z"/>' +
      '<ellipse cx="120" cy="102" rx="48" ry="40"/>' +
      '<path d="M54 156C54 116 80 96 120 96C160 96 186 116 186 156C186 182 164 194 120 194C76 194 54 182 54 156Z"/>' +
      '<path d="M170 166C194 164 202 142 190 128C182 120 172 128 176 140"/>',
    art:
      // 弯弯虎斑尾巴
      '<path d="M170 174C196 170 204 144 190 130C183 123 173 129 177 140C180 148 176 156 166 158" fill="#f5b855" stroke="#4a382c" stroke-width="4.3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M188 138L196 135M189 151L197 152" stroke="#d97b43" stroke-width="4" stroke-linecap="round"/>' +
      // 农民揣圆滚滚身体
      '<path d="M55 156C55 118 82 98 120 98C158 98 185 118 185 156C185 182 164 193 120 193C76 193 55 182 55 156Z" fill="#f5b855" stroke="#4a382c" stroke-width="4.5"/>' +
      // 背部橘色虎斑纹
      '<path d="M62 140C72 138 78 142 82 146M60 156C70 155 76 158 80 162M178 140C168 138 162 142 158 146M180 156C170 155 164 158 160 162" stroke="#de7e46" stroke-width="5" stroke-linecap="round"/>' +
      // 奶油胸毛围脖
      '<path d="M90 132C90 120 150 120 150 132C150 154 136 168 120 168C104 168 90 154 90 132Z" fill="#fffaf0"/>' +
      // 双耳
      '<path d="M74 88L66 52L100 68Z" fill="#f5b855" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M77 83L72 60L93 70Z" fill="#f6b8ae"/>' +
      '<path d="M166 88L174 52L140 68Z" fill="#f5b855" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M163 83L168 60L147 70Z" fill="#f6b8ae"/>' +
      // 圆脑袋
      '<ellipse cx="120" cy="100" rx="46" ry="38" fill="#f5b855" stroke="#4a382c" stroke-width="4.5"/>' +
      // 额头王字橘纹
      '<path d="M120 65V80M109 68L113 80M131 68L127 80M111 74H129" stroke="#d97b43" stroke-width="4" stroke-linecap="round"/>' +
      // 眯眼微笑与腮红胡须
      '<path d="M94 99C98 93 105 93 109 99M131 99C135 93 142 93 146 99" stroke="#4a382c" stroke-width="3.8" stroke-linecap="round"/>' +
      '<ellipse cx="90" cy="108" rx="6.5" ry="4" fill="#f69e94"/><ellipse cx="150" cy="108" rx="6.5" ry="4" fill="#f69e94"/>' +
      '<path d="M117 105H123L120 109Z" fill="#e57d75"/>' +
      '<path d="M112 112C115 116 120 115 120 110C120 115 125 116 128 112" stroke="#4a382c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M68 102L80 104M67 111L80 111M172 102L160 104M173 111L160 111" stroke="#4a382c" stroke-width="2.8" stroke-linecap="round"/>' +
      // 揣在胸前的两只白手套小爪
      '<path d="M88 184C88 170 100 165 116 168C122 170 122 186 114 189C102 192 88 190 88 184Z" fill="#fffdf8" stroke="#4a382c" stroke-width="3.8"/>' +
      '<path d="M152 184C152 170 140 165 124 168C118 170 118 186 126 189C138 192 152 190 152 184Z" fill="#fffdf8" stroke="#4a382c" stroke-width="3.8"/>',
  },

  // 13. 三花小猫 (cat)
  {
    slug: 'calico-cat',
    label: '三花小猫',
    category: 'cat',
    defaultComment: '顶着橘色和焦糖色花斑的小三花，歪头看人时心都要化了。',
    sil:
      '<path d="M74 84L66 48L100 64Z"/>' +
      '<path d="M166 84L174 48L140 64Z"/>' +
      '<ellipse cx="120" cy="96" rx="45" ry="38"/>' +
      '<path d="M82 128H158L166 184C167 192 158 198 148 198H92C82 198 73 192 74 184Z"/>' +
      '<path d="M158 178C186 174 194 140 184 114C180 104 168 108 170 120C172 138 168 156 154 162"/>',
    art:
      // 竖起的双色花尾巴
      '<path d="M156 180C186 175 194 140 184 114C180 105 168 109 170 121C173 139 167 156 152 162Z" fill="#6b4e3d" stroke="#4a382c" stroke-width="4.3" stroke-linejoin="round"/>' +
      '<circle cx="180" cy="126" r="9" fill="#e58f6b"/>' +
      // 端坐奶油白身体 + 三花斑块
      '<path d="M88 128H152C160 146 165 168 164 184C163 193 155 197 145 197H95C85 197 77 193 76 184C75 168 80 146 88 128Z" fill="#fffaf2"/>' +
      '<path d="M136 138C150 140 160 152 162 168C150 172 138 164 136 150Z" fill="#e58f6b"/>' +
      '<path d="M78 158C88 152 98 158 98 170C98 180 86 184 76 178Z" fill="#6b4e3d"/>' +
      '<path d="M88 128H152C160 146 165 168 164 184C163 193 155 197 145 197H95C85 197 77 193 76 184C75 168 80 146 88 128Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 前腿与小肉球分割线
      '<path d="M106 158V196M134 158V196M120 176V196" stroke="#4a382c" stroke-width="3.6" stroke-linecap="round"/>' +
      // 薄荷项圈与金色小铃铛
      '<path d="M90 131C106 138 134 138 150 131" stroke="#8ecfc0" stroke-width="8" stroke-linecap="round"/>' +
      '<path d="M90 131C106 138 134 138 150 131" stroke="#4a382c" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="120" cy="140" r="8.5" fill="#ffd88a" stroke="#4a382c" stroke-width="3.4"/>' +
      '<circle cx="120" cy="142" r="2" fill="#4a382c"/>' +
      // 左橘耳 + 右咖耳
      '<path d="M75 84L67 48L101 64Z" fill="#e58f6b" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M78 80L73 57L94 66Z" fill="#ffd8cb"/>' +
      '<path d="M165 84L173 48L139 64Z" fill="#6b4e3d" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M162 80L167 57L146 66Z" fill="#f6b8ae"/>' +
      // 脑袋与额头三花刘海斑
      '<ellipse cx="120" cy="95" rx="44" ry="37" fill="#fffaf2"/>' +
      '<path d="M78 86C80 68 96 58 114 59C112 75 98 88 78 86Z" fill="#e58f6b"/>' +
      '<path d="M162 88C160 68 145 59 128 59C130 76 144 89 162 88Z" fill="#6b4e3d"/>' +
      '<ellipse cx="120" cy="95" rx="44" ry="37" stroke="#4a382c" stroke-width="4.5"/>' +
      // 灵动圆眼睛与表情
      '<circle cx="102" cy="96" r="5.8" fill="#4a382c"/><circle cx="100" cy="94" r="2" fill="#ffffff"/>' +
      '<circle cx="138" cy="96" r="5.8" fill="#4a382c"/><circle cx="136" cy="94" r="2" fill="#ffffff"/>' +
      '<ellipse cx="90" cy="105" rx="6" ry="3.6" fill="#f6a096"/><ellipse cx="150" cy="105" rx="6" ry="3.6" fill="#f6a096"/>' +
      '<path d="M117 101H123L120 105Z" fill="#f0827c"/>' +
      '<path d="M113 108C116 112 120 111 120 106C120 111 124 112 127 108" stroke="#4a382c" stroke-width="2.9" stroke-linecap="round"/>',
  },

  // 14. 笑脸柴犬 (dog)
  {
    slug: 'shiba-dog',
    label: '笑脸柴犬',
    category: 'dog',
    defaultComment: '飞机耳配着弯弯的豆豆眉，柴柴一笑好像所有烦恼都飞走了。',
    sil:
      '<path d="M68 92L52 50L98 66Z"/>' +
      '<path d="M172 92L188 50L142 66Z"/>' +
      '<ellipse cx="120" cy="112" rx="56" ry="48"/>' +
      '<path d="M74 150H166L160 190C158 197 144 200 120 200C96 200 82 197 80 190Z"/>' +
      '<ellipse cx="94" cy="193" rx="14" ry="8"/><ellipse cx="146" cy="193" rx="14" ry="8"/>',
    art:
      // 胸前绒毛身体 + 红色小领巾 + 两只圆爪子
      '<path d="M78 152H162L156 189C154 196 140 199 120 199C100 199 86 196 84 189Z" fill="#efa554" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<ellipse cx="120" cy="182" rx="28" ry="16" fill="#fffaf0"/>' +
      '<path d="M76 150C98 162 142 162 164 150L154 167C134 176 106 176 86 167Z" fill="#e56f5e" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '<circle cx="120" cy="171" r="8" fill="#ffd88a" stroke="#4a382c" stroke-width="3.4"/>' +
      '<ellipse cx="95" cy="193" rx="14" ry="8" fill="#fffdf8" stroke="#4a382c" stroke-width="3.8"/>' +
      '<ellipse cx="145" cy="193" rx="14" ry="8" fill="#fffdf8" stroke="#4a382c" stroke-width="3.8"/>' +
      // 元气三角柴犬耳
      '<path d="M70 92L54 50L99 67Z" fill="#eb9f4e" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<path d="M74 86L63 59L91 70Z" fill="#fff5e4"/>' +
      '<path d="M170 92L186 50L141 67Z" fill="#eb9f4e" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<path d="M166 86L177 59L149 70Z" fill="#fff5e4"/>' +
      // 饱满赤柴大脸盘
      '<path d="M64 114C64 80 88 62 120 62C152 62 176 80 176 114C176 144 154 160 120 160C86 160 64 144 64 114Z" fill="#efa554"/>' +
      // 柴犬标志性白脸颊（里白 urajiro）与豆豆眉
      '<path d="M68 122C68 106 84 102 98 112C106 98 134 98 142 112C156 102 172 106 172 122C170 146 150 159 120 159C90 159 70 146 68 122Z" fill="#fffaf2"/>' +
      '<ellipse cx="101" cy="84" rx="7" ry="4.5" transform="rotate(-10 101 84)" fill="#fffaf2"/>' +
      '<ellipse cx="139" cy="84" rx="7" ry="4.5" transform="rotate(10 139 84)" fill="#fffaf2"/>' +
      '<path d="M64 114C64 80 88 62 120 62C152 62 176 80 176 114C176 144 154 160 120 160C86 160 64 144 64 114Z" stroke="#4a382c" stroke-width="4.5"/>' +
      // 弯弯笑眼、黑鼻头与吐舌大笑
      '<path d="M91 101C96 94 104 94 109 101M131 101C136 94 144 94 149 101" stroke="#4a382c" stroke-width="4" stroke-linecap="round"/>' +
      '<ellipse cx="83" cy="115" rx="7" ry="4.2" fill="#f6a298"/><ellipse cx="157" cy="115" rx="7" ry="4.2" fill="#f6a298"/>' +
      '<ellipse cx="120" cy="112" rx="7.5" ry="5.5" fill="#4a382c"/>' +
      '<path d="M111 124C111 138 129 138 129 124Z" fill="#f28482" stroke="#4a382c" stroke-width="3.2" stroke-linejoin="round"/>' +
      '<path d="M104 121C110 127 118 126 120 119C122 126 130 127 136 121" stroke="#4a382c" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>',
  },

  // 15. 垂耳小兔 (animal)
  {
    slug: 'lop-bunny',
    label: '垂耳小兔',
    category: 'animal',
    defaultComment: '软乎乎的长耳朵垂在脸颊两边，安安静静待着就足够治愈。',
    sil:
      '<circle cx="120" cy="52" r="10"/>' +
      '<ellipse cx="66" cy="122" rx="18" ry="44" transform="rotate(14 66 122)"/>' +
      '<ellipse cx="174" cy="122" rx="18" ry="44" transform="rotate(-14 174 122)"/>' +
      '<ellipse cx="120" cy="98" rx="44" ry="38"/>' +
      '<ellipse cx="120" cy="158" rx="44" ry="38"/>',
    art:
      // 两侧软垂长兔耳（奶茶色耳尖渐变）
      '<ellipse cx="67" cy="122" rx="17" ry="43" transform="rotate(14 67 122)" fill="#fff8ee" stroke="#4a382c" stroke-width="4.4"/>' +
      '<ellipse cx="62" cy="142" rx="11" ry="20" transform="rotate(14 62 142)" fill="#f3cbbd"/>' +
      '<ellipse cx="173" cy="122" rx="17" ry="43" transform="rotate(-14 173 122)" fill="#fff8ee" stroke="#4a382c" stroke-width="4.4"/>' +
      '<ellipse cx="178" cy="142" rx="11" ry="20" transform="rotate(-14 178 142)" fill="#f3cbbd"/>' +
      // 圆团子兔身
      '<ellipse cx="120" cy="158" rx="43" ry="37" fill="#fffaf2" stroke="#4a382c" stroke-width="4.5"/>' +
      '<ellipse cx="96" cy="188" rx="13" ry="7.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3.6"/>' +
      '<ellipse cx="144" cy="188" rx="13" ry="7.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3.6"/>' +
      // 圆润兔脑袋 + 头顶呆毛绒球
      '<path d="M112 62C110 48 130 48 128 62" fill="#fffaf2" stroke="#4a382c" stroke-width="3.8" stroke-linecap="round"/>' +
      '<ellipse cx="120" cy="98" rx="44" ry="37" fill="#fffaf2" stroke="#4a382c" stroke-width="4.5"/>' +
      // 豆豆眼、粉鼻子与腮红
      '<circle cx="102" cy="98" r="5.2" fill="#4a382c"/><circle cx="100.3" cy="96.2" r="1.8" fill="#ffffff"/>' +
      '<circle cx="138" cy="98" r="5.2" fill="#4a382c"/><circle cx="136.3" cy="96.2" r="1.8" fill="#ffffff"/>' +
      '<ellipse cx="90" cy="107" rx="6.8" ry="4" fill="#f6a89e"/><ellipse cx="150" cy="107" rx="6.8" ry="4" fill="#f6a89e"/>' +
      '<path d="M116 104L120 108L124 104M120 108V114" stroke="#e57d78" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 怀里抱着的迷你胡萝卜
      '<g transform="rotate(-24 122 158)">' +
      '<path d="M136 144C144 134 152 138 144 148M138 146C148 142 152 148 142 152" stroke="#6ab596" stroke-width="4.2" stroke-linecap="round"/>' +
      '<path d="M100 160C100 151 138 144 140 154C142 164 102 169 100 160Z" fill="#e58f6b" stroke="#4a382c" stroke-width="3.6" stroke-linejoin="round"/>' +
      '</g>' +
      // 捧着胡萝卜的小爪子
      '<circle cx="104" cy="156" r="8.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3.6"/>' +
      '<circle cx="136" cy="152" r="8.5" fill="#fffdf8" stroke="#4a382c" stroke-width="3.6"/>',
  },

  // 16. 小黄鸭 (animal)
  {
    slug: 'little-duck',
    label: '小黄鸭',
    category: 'animal',
    defaultComment: '摇摇晃晃的小黄鸭顶着呆毛出门，今天也要快快乐乐玩水。',
    sil:
      '<path d="M112 52C108 38 128 38 128 54C136 42 148 48 138 60"/>' +
      '<circle cx="116" cy="88" r="36"/>' +
      '<ellipse cx="80" cy="96" rx="18" ry="10"/>' +
      '<path d="M72 142C72 114 96 106 126 110C156 114 176 112 182 128C188 156 164 184 124 184C88 184 72 166 72 142Z"/>' +
      '<ellipse cx="104" cy="192" rx="14" ry="7"/><ellipse cx="138" cy="192" rx="14" ry="7"/>',
    art:
      // 橙色小鸭蹼
      '<path d="M106 180V191M94 193C98 187 114 187 118 193Z" fill="#e58f6b" stroke="#4a382c" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M138 180V191M126 193C130 187 146 187 150 193Z" fill="#e58f6b" stroke="#4a382c" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 圆鼓鼓小鸭身与翘尾巴
      '<path d="M74 144C74 118 98 108 128 112C152 115 168 110 180 120C186 148 164 182 124 182C90 182 74 166 74 144Z" fill="#ffd88a"/>' +
      '<path d="M84 162C104 176 154 174 174 144C168 168 148 182 124 182C98 182 82 172 84 162Z" fill="#f5b855" fill-opacity="0.55"/>' +
      '<path d="M74 144C74 118 98 108 128 112C152 115 168 110 180 120C186 148 164 182 124 182C90 182 74 166 74 144Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 天空蓝小领巾
      '<path d="M88 116C106 124 130 124 144 115L132 134C116 138 100 134 88 116Z" fill="#8fbce6" stroke="#4a382c" stroke-width="3.8" stroke-linejoin="round"/>' +
      '<circle cx="114" cy="126" r="2.2" fill="#fffdf8"/><circle cx="126" cy="124" r="2.2" fill="#fffdf8"/>' +
      // 小翅膀
      '<path d="M112 136C128 130 152 136 154 150C156 162 132 166 114 156" fill="#f5c05e" stroke="#4a382c" stroke-width="4" stroke-linecap="round"/>' +
      // 呆毛 + 鸭脑袋 + 扁扁橘嘴巴
      '<path d="M114 55C110 40 127 40 126 54C134 43 145 49 135 59" fill="#ffd88a" stroke="#4a382c" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="116" cy="88" r="35" fill="#ffd88a" stroke="#4a382c" stroke-width="4.5"/>' +
      '<path d="M86 88C70 86 62 92 64 99C66 106 78 107 90 102Z" fill="#e58f6b" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<circle cx="103" cy="84" r="5" fill="#4a382c"/><circle cx="101.5" cy="82.2" r="1.8" fill="#ffffff"/>' +
      '<ellipse cx="116" cy="96" rx="6.5" ry="3.8" fill="#f69f95"/>',
  },

  // 17. 向日葵 (plant)
  {
    slug: 'sunflower',
    label: '向日葵',
    category: 'plant',
    defaultComment: '永远朝着阳光舒展金黄花瓣，看一眼就觉得心里亮堂堂的。',
    sil:
      '<circle cx="120" cy="98" r="56"/>' +
      '<path fill="none" d="M120 144C120 166 118 184 116 198"/>' +
      '<path d="M118 168C98 152 72 156 68 174C82 188 104 184 118 168Z"/>' +
      '<path d="M120 164C140 148 168 152 172 170C158 184 134 180 120 164Z"/>',
    art:
      // 花茎与对称心形绿叶
      '<path d="M120 140C120 164 118 182 116 198" stroke="#5da382" stroke-width="9" stroke-linecap="round"/>' +
      '<path d="M120 140C120 164 118 182 116 198" stroke="#4a382c" stroke-width="4.2" stroke-linecap="round"/>' +
      '<path d="M118 170C98 152 72 156 68 174C82 188 104 184 118 170Z" fill="#6ab596" stroke="#4a382c" stroke-width="4.1" stroke-linejoin="round"/>' +
      '<path d="M120 166C140 148 168 152 172 170C158 184 134 180 120 166Z" fill="#8ecfc0" stroke="#4a382c" stroke-width="4.1" stroke-linejoin="round"/>' +
      // 后层琥珀金花瓣（8瓣旋转）
      '<g transform="translate(120 98)">' +
      [22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5]
        .map(
          (deg) =>
            `<ellipse cx="0" cy="-40" rx="12" ry="20" transform="rotate(${deg})" fill="#eb9d42" stroke="#4a382c" stroke-width="3.8"/>`,
        )
        .join('') +
      // 前层明黄花瓣（8瓣旋转）
      [0, 45, 90, 135, 180, 225, 270, 315]
        .map(
          (deg) =>
            `<ellipse cx="0" cy="-41" rx="12.5" ry="21" transform="rotate(${deg})" fill="#ffd88a" stroke="#4a382c" stroke-width="4"/>`,
        )
        .join('') +
      // 圆盘花蕊与网格葵花籽点
      '<circle cx="0" cy="0" r="26" fill="#78492c" stroke="#4a382c" stroke-width="4.4"/>' +
      '<circle cx="0" cy="0" r="20" fill="#5e3720"/>' +
      '<circle cx="-8" cy="-8" r="2.3" fill="#eb9d42"/><circle cx="0" cy="-10" r="2.3" fill="#ffd88a"/><circle cx="8" cy="-8" r="2.3" fill="#eb9d42"/>' +
      '<circle cx="-11" cy="0" r="2.3" fill="#ffd88a"/><circle cx="0" cy="0" r="2.5" fill="#eb9d42"/><circle cx="11" cy="0" r="2.3" fill="#ffd88a"/>' +
      '<circle cx="-8" cy="8" r="2.3" fill="#eb9d42"/><circle cx="0" cy="10" r="2.3" fill="#ffd88a"/><circle cx="8" cy="8" r="2.3" fill="#eb9d42"/>' +
      '</g>' +
      // 珊瑚粉小蝴蝶结系带
      '<path d="M118 184L102 177V191ZM118 184L134 177V191Z" fill="#f69e96" stroke="#4a382c" stroke-width="3.2" stroke-linejoin="round"/>' +
      '<circle cx="118" cy="184" r="4.5" fill="#ffd88a" stroke="#4a382c" stroke-width="3"/>',
  },

  // 18. 粉色郁金香 (plant)
  {
    slug: 'tulip',
    label: '粉色郁金香',
    category: 'plant',
    defaultComment: '含苞微绽的粉郁金香裹着春意，摆在桌角连空气都温柔起来。',
    sil:
      '<path d="M78 82C74 52 94 42 110 56C118 42 136 46 138 72C142 104 124 120 106 120C88 120 80 104 78 82Z"/>' +
      '<path d="M138 100C138 76 154 68 166 78C176 70 186 80 182 102C178 122 164 130 152 128C140 126 138 114 138 100Z"/>' +
      '<path d="M108 118L116 196M154 126L122 196"/>' +
      '<path d="M114 190C84 174 68 136 74 114C92 126 106 154 116 184Z"/>' +
      '<path d="M122 190C152 178 172 148 168 128C150 138 134 160 122 184Z"/>' +
      '<ellipse cx="118" cy="186" rx="22" ry="11"/>',
    art:
      // 双花茎与修长抱茎绿叶
      '<path d="M106 116C110 146 114 172 116 196M154 124C144 150 132 174 122 196" stroke="#5da382" stroke-width="6.5" stroke-linecap="round"/>' +
      '<path d="M115 190C84 174 68 136 74 114C93 126 107 155 117 184Z" fill="#6ab596" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<path d="M121 190C152 178 172 148 168 128C150 138 134 160 121 184Z" fill="#8ecfc0" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      // 右侧小花苞
      '<g transform="rotate(14 158 102)">' +
      '<path d="M140 100C140 78 152 70 160 80C168 70 180 78 180 100C180 118 170 128 160 128C150 128 140 118 140 100Z" fill="#f7b6b0" stroke="#4a382c" stroke-width="4.1" stroke-linejoin="round"/>' +
      '<path d="M160 76C168 86 170 108 160 128C150 108 152 86 160 76Z" fill="#ef8688" stroke="#4a382c" stroke-width="3.6" stroke-linejoin="round"/>' +
      '</g>' +
      // 左侧盛放主花朵（三层郁金香杯状花瓣）
      '<g transform="rotate(-8 108 84)">' +
      '<path d="M96 62C102 44 114 44 120 62Z" fill="#e56f76" stroke="#4a382c" stroke-width="3.8" stroke-linejoin="round"/>' +
      '<path d="M78 82C76 54 92 46 108 62C124 46 140 54 138 82C136 108 124 120 108 120C92 120 80 108 78 82Z" fill="#f6a6a4" stroke="#4a382c" stroke-width="4.4" stroke-linejoin="round"/>' +
      '<path d="M108 56C122 70 124 98 108 120C92 98 94 70 108 56Z" fill="#ee7f84" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M88 70C86 84 88 98 94 108" stroke="#fff5f2" stroke-width="4" stroke-linecap="round" stroke-opacity="0.72"/>' +
      '</g>' +
      // 薰衣草紫蝴蝶结扎带
      '<path d="M118 184L98 175L100 194ZM118 184L138 175L136 194Z" fill="#c3aee8" stroke="#4a382c" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<circle cx="118" cy="184" r="5.5" fill="#ffd88a" stroke="#4a382c" stroke-width="3.4"/>',
  },

  // 19. 圆叶多肉 (plant)
  {
    slug: 'succulent',
    label: '圆叶多肉',
    category: 'plant',
    defaultComment: '肉嘟嘟的叶片挤在小陶盆里，不声不响就把日子养得饱满。',
    sil:
      '<circle cx="120" cy="96" r="52"/>' +
      '<rect x="66" y="128" width="108" height="18" rx="9"/>' +
      '<path d="M74 144H166L154 192C153 197 148 200 142 200H98C92 200 87 197 86 192Z"/>',
    art:
      // 外圈饱满桃蛋/莲座多肉叶片（粉尖薄荷绿）
      '<g transform="translate(120 98)">' +
      [-140, -105, -70, -35, 0, 35, 70, 105, 140]
        .map(
          (deg) =>
            `<g transform="rotate(${deg})"><ellipse cx="0" cy="-32" rx="16" ry="22" fill="#8ecfc0" stroke="#4a382c" stroke-width="4"/><circle cx="0" cy="-48" r="5.5" fill="#f49390"/></g>`,
        )
        .join('') +
      // 内圈叶片
      [-115, -65, -15, 35, 85, 135]
        .map(
          (deg) =>
            `<g transform="rotate(${deg})"><ellipse cx="0" cy="-18" rx="12.5" ry="16" fill="#a8e2d4" stroke="#4a382c" stroke-width="3.6"/><circle cx="0" cy="-30" r="4" fill="#f49390"/></g>`,
        )
        .join('') +
      '<circle cx="0" cy="-2" r="10" fill="#c9f0e5" stroke="#4a382c" stroke-width="3.4"/>' +
      '<circle cx="0" cy="-4" r="3.5" fill="#f49390"/>' +
      '</g>' +
      // 陶土红小花盆与微笑表情
      '<path d="M76 144H164L153 191C152 196.5 147.5 200 142 200H98C92.5 200 88 196.5 87 191Z" fill="#dd815b" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<rect x="67" y="128" width="106" height="18" rx="9" fill="#eb9b78" stroke="#4a382c" stroke-width="4.5"/>' +
      '<path d="M78 134H114" stroke="#ffd8c4" stroke-width="3.5" stroke-linecap="round"/>' +
      '<circle cx="107" cy="168" r="3" fill="#4a382c"/><circle cx="133" cy="168" r="3" fill="#4a382c"/>' +
      '<ellipse cx="100" cy="173" rx="4.5" ry="2.6" fill="#f6b8ae"/><ellipse cx="140" cy="173" rx="4.5" ry="2.6" fill="#f6b8ae"/>' +
      '<path d="M115 172C118 176 122 176 125 172" stroke="#4a382c" stroke-width="3" stroke-linecap="round"/>',
  },

  // 20. 复古钢笔 (stationery)
  {
    slug: 'fountain-pen',
    label: '复古钢笔',
    category: 'stationery',
    defaultComment: '笔尖划过纸面沙沙作响，那些认真写下的字会替你留住时光。',
    sil:
      '<g transform="rotate(42 124 116)">' +
      '<rect x="104" y="34" width="32" height="118" rx="16"/>' +
      '<path d="M126 50H146V94"/>' +
      '<path d="M108 150H132L120 192Z"/>' +
      '</g>' +
      '<path fill="none" d="M68 176C48 184 52 198 78 194C102 190 112 178 134 186"/>' +
      `<path d="${starPath(68, 72, 10)}"/>`,
    art:
      // 墨水书写曲线
      '<path d="M74 172C50 180 52 198 80 194C104 190 114 178 136 186" stroke="#4a382c" stroke-width="4.2" stroke-linecap="round"/>' +
      // 斜置复古薄荷金夹钢笔
      '<g transform="rotate(42 124 116)">' +
      // 金色笔夹
      '<path d="M134 48H146C149 48 151 50 151 53V92" stroke="#4a382c" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M134 48H146C149 48 151 50 151 53V92" stroke="#f5b855" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="151" cy="93" r="4.5" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8"/>' +
      // 金属雕花笔尖
      '<path d="M109 150H131L135 168L120 194L105 168Z" fill="#ffd88a" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<path d="M120 168V192" stroke="#4a382c" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="120" cy="166" r="3.6" fill="#4a382c"/>' +
      // 深咖握笔处
      '<path d="M107 128H133L130 152H110Z" fill="#6b4d3b" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      // 薄荷绿复古笔杆 + 金色中环
      '<rect x="104" y="34" width="32" height="96" rx="16" fill="#8ecfc0" stroke="#4a382c" stroke-width="4.4"/>' +
      '<path d="M112 46V118" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-opacity="0.65"/>' +
      '<rect x="103" y="88" width="34" height="11" rx="3" fill="#f5b855" stroke="#4a382c" stroke-width="3.8"/>' +
      '<circle cx="120" cy="40" r="6" fill="#ffd88a" stroke="#4a382c" stroke-width="3"/>' +
      '</g>' +
      `<path d="${starPath(68, 72, 10)}" fill="#ffd88a" stroke="#4a382c" stroke-width="3" stroke-linejoin="round"/>`,
  },

  // 21. 星星胶带卷 (stationery)
  {
    slug: 'washi-tape',
    label: '星星胶带卷',
    category: 'stationery',
    defaultComment: '撕下一小段印着星星的和纸胶带，把喜欢的小碎片妥帖贴好。',
    sil:
      '<g transform="translate(-6 4)">' +
      '<g transform="rotate(-12 104 82)"><rect x="66" y="60" width="76" height="42" rx="12"/></g>' +
      '<ellipse cx="114" cy="120" rx="56" ry="25"/>' +
      '<path d="M58 120H170V158C170 174 145 186 114 186C83 186 58 174 58 158Z"/>' +
      '<path d="M134 148L190 157L184 192L122 182Z"/>' +
      '</g>',
    art:
      '<g transform="translate(-6 4)">' +
      // 上方叠放的薄荷波点迷你和纸胶带卷
      '<g transform="rotate(-12 104 82)">' +
      '<rect x="68" y="62" width="72" height="38" rx="11" fill="#8ecfc0" stroke="#4a382c" stroke-width="4.2"/>' +
      '<ellipse cx="104" cy="68" rx="22" ry="6" fill="#d9b384" stroke="#4a382c" stroke-width="3.2"/>' +
      '<circle cx="84" cy="86" r="3.2" fill="#fffdf8"/><circle cx="104" cy="88" r="3.2" fill="#ffd88a"/><circle cx="124" cy="85" r="3.2" fill="#fffdf8"/>' +
      '</g>' +
      // 拉出的一截锯齿边和纸胶带
      '<path d="M132 148L190 157L184 166L189 175L183 183L187 192L122 182Z" fill="#c3aee8" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      `<path d="${starPath(162, 171, 6.8)}" fill="#ffd88a"/>` +
      '<circle cx="145" cy="167" r="3" fill="#fffdf8"/><circle cx="175" cy="181" r="2.6" fill="#ffd88a"/>' +
      // 主卷薰衣草紫星空胶带柱体
      '<path d="M58 120H170V157C170 173 145 185 114 185C83 185 58 173 58 157Z" fill="#b49be0" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      `<path d="${starPath(84, 157, 8)}" fill="#ffd88a"/>` +
      `<path d="${starPath(122, 163, 7)}" fill="#fffdf8"/>` +
      '<circle cx="103" cy="167" r="3" fill="#ffd88a"/><circle cx="147" cy="155" r="3.2" fill="#ffd88a"/>' +
      // 胶带顶面与牛皮纸卷芯
      '<ellipse cx="114" cy="120" rx="56" ry="24" fill="#f7efe2" stroke="#4a382c" stroke-width="4.5"/>' +
      '<ellipse cx="114" cy="120" rx="46" ry="18.5" fill="none" stroke="#dccab2" stroke-width="2.4"/>' +
      '<ellipse cx="114" cy="120" rx="29" ry="11.5" fill="#d9b384" stroke="#4a382c" stroke-width="4"/>' +
      '<path d="M91 122C99 116 129 116 137 122" stroke="#b98e5c" stroke-width="3" stroke-linecap="round"/>' +
      '</g>',
  },

  // 22. 复古拍立得 (digital)
  {
    slug: 'retro-camera',
    label: '复古拍立得',
    category: 'digital',
    defaultComment: '咔嚓按下快门等画面慢慢显影，把今天闪光的瞬间存成底片。',
    sil:
      '<rect x="64" y="42" width="28" height="14" rx="5"/>' +
      '<rect x="48" y="50" width="144" height="114" rx="24"/>' +
      '<rect x="76" y="148" width="88" height="52" rx="6"/>',
    art:
      // 顶部快门小按钮
      '<rect x="66" y="41" width="24" height="14" rx="5" fill="#e56f5e" stroke="#4a382c" stroke-width="4"/>' +
      // 奶油白相机机身 + 底部深咖吐片底座
      '<rect x="48" y="50" width="144" height="114" rx="24" fill="#fff8ec" stroke="#4a382c" stroke-width="4.5"/>' +
      '<path d="M48 134H192V140C192 153.2 181.2 164 168 164H72C58.8 164 48 153.2 48 140Z" fill="#6b5142" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      // 复古三色彩虹条纹
      '<rect x="114" y="52" width="8" height="80" fill="#e58f6b"/>' +
      '<rect x="122" y="52" width="8" height="80" fill="#f5b855"/>' +
      '<rect x="130" y="52" width="8" height="80" fill="#8ecfc0"/>' +
      // 取景窗与闪光灯
      '<rect x="64" y="64" width="24" height="18" rx="5" fill="#8fbce6" stroke="#4a382c" stroke-width="3.6"/>' +
      '<circle cx="166" cy="73" r="8" fill="#ffd88a" stroke="#4a382c" stroke-width="3.5"/>' +
      // 中央大圆镜头
      '<circle cx="120" cy="100" r="30" fill="#e58f6b" stroke="#4a382c" stroke-width="4.4"/>' +
      '<circle cx="120" cy="100" r="21" fill="#4a382c"/>' +
      '<circle cx="120" cy="100" r="13" fill="#6789a8"/>' +
      '<circle cx="114" cy="94" r="5" fill="#ffffff" fill-opacity="0.85"/>' +
      '<circle cx="126" cy="106" r="2.5" fill="#ffffff" fill-opacity="0.6"/>' +
      // 吐片槽与正在吐出的白边相纸
      '<path d="M68 148H172" stroke="#36261d" stroke-width="6" stroke-linecap="round"/>' +
      '<rect x="78" y="149" width="84" height="51" rx="5" fill="#fffdf8" stroke="#4a382c" stroke-width="4.2"/>' +
      '<rect x="86" y="154" width="68" height="32" rx="3" fill="#dceef2"/>' +
      '<circle cx="138" cy="164" r="5.5" fill="#ffd88a"/>' +
      '<path d="M86 186L106 168L124 182L138 172L154 186Z" fill="#8ecfc0"/>',
  },

  // 23. 摊开的手账本 (book)
  {
    slug: 'open-journal',
    label: '摊开的手账本',
    category: 'book',
    defaultComment: '摊开手账本贴满今日小确幸，每一页都是独属于自己的宇宙。',
    sil:
      '<rect x="38" y="64" width="164" height="114" rx="14"/>' +
      '<path d="M114 174H130L134 202L122 194L110 202Z"/>' +
      '<g transform="rotate(24 186 68)"><rect x="178" y="42" width="14" height="56" rx="6"/></g>',
    art:
      // 珊瑚色书签丝带
      '<path d="M115 172H129L133 201L122 193L111 201Z" fill="#e56f64" stroke="#4a382c" stroke-width="3.8" stroke-linejoin="round"/>' +
      // 陶土棕硬壳封皮底板
      '<rect x="38" y="66" width="164" height="112" rx="13" fill="#e58f6b" stroke="#4a382c" stroke-width="4.5"/>' +
      // 左右微拱的奶油内页
      '<path d="M46 70C70 65 98 67 120 74V169C98 162 70 160 46 165Z" fill="#fffdf8" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M194 70C170 65 142 67 120 74V169C142 162 170 160 194 165Z" fill="#fffaf0" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      // 左页：小拍立得照片 + 薄荷胶带 + 字迹
      '<g transform="rotate(-6 82 108)">' +
      '<rect x="62" y="86" width="40" height="44" rx="4" fill="#ffe8d6" stroke="#4a382c" stroke-width="3"/>' +
      '<circle cx="82" cy="104" r="9" fill="#f5b855"/>' +
      '<rect x="72" y="80" width="20" height="8" rx="2" fill="#8ecfc0"/>' +
      '</g>' +
      '<path d="M60 144H104M60 153H92" stroke="#9a8674" stroke-width="3.2" stroke-linecap="round"/>' +
      // 右页：手写横线、心情贴纸与小星星
      '<circle cx="142" cy="92" r="8" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8"/>' +
      '<path d="M156 92H180M134 112H180M134 126H176M134 140H164" stroke="#8a7462" stroke-width="3.2" stroke-linecap="round"/>' +
      '<rect x="158" y="144" width="24" height="10" rx="3" transform="rotate(-8 158 144)" fill="#f6b8ae"/>' +
      // 右上角搭着的小铅笔
      '<g transform="rotate(24 186 68)">' +
      '<rect x="179" y="44" width="12" height="44" rx="3" fill="#ffd88a" stroke="#4a382c" stroke-width="3.6"/>' +
      '<rect x="179" y="40" width="12" height="9" rx="3" fill="#f69e96" stroke="#4a382c" stroke-width="3.4"/>' +
      '<path d="M179 88H191L185 100Z" fill="#f5cfa0" stroke="#4a382c" stroke-width="3.4" stroke-linejoin="round"/>' +
      '</g>',
  },

  // 24. 香薰蜡烛 (home)
  {
    slug: 'scented-candle',
    label: '香薰蜡烛',
    category: 'home',
    defaultComment: '点亮一盏暖融融的香薰蜡烛，卸下疲惫把夜晚调成柔和模式。',
    sil:
      '<path d="M120 38C104 58 104 78 120 86C136 78 136 58 120 38Z"/>' +
      '<ellipse cx="120" cy="96" rx="48" ry="14"/>' +
      '<path d="M72 96H168V180C168 192 156 200 120 200C84 200 72 192 72 180Z"/>' +
      `<path d="${starPath(64, 62, 9)}"/>` +
      `<path d="${starPath(176, 56, 8)}"/>`,
    art:
      // 柔和烛光光晕与温暖双层火苗
      '<circle cx="120" cy="64" r="24" fill="#ffe9ad" fill-opacity="0.65"/>' +
      '<path d="M120 38C105 57 106 77 120 84C134 77 135 57 120 38Z" fill="#ffd88a" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M120 52C113 63 114 75 120 80C126 75 127 63 120 52Z" fill="#e58f6b"/>' +
      // 琥珀磨砂香薰玻璃杯身
      '<path d="M72 96H168V179C168 191 155 199 120 199C85 199 72 191 72 179Z" fill="#f3c585"/>' +
      // 杯内奶白大豆蜡层
      '<path d="M76 112H164V177C164 186 152 192 120 192C88 192 76 186 76 177Z" fill="#fff6e6"/>' +
      '<ellipse cx="120" cy="112" rx="44" ry="10" fill="#ffecce" stroke="#e5c89e" stroke-width="2.5"/>' +
      // 棉烛芯
      '<path d="M120 84V111" stroke="#4a382c" stroke-width="4.2" stroke-linecap="round"/>' +
      // 复古植物标本贴标
      '<rect x="88" y="130" width="64" height="44" rx="6" fill="#fffdf8" stroke="#4a382c" stroke-width="3.6"/>' +
      '<rect x="93" y="135" width="54" height="34" rx="3" fill="none" stroke="#e58f6b" stroke-width="2"/>' +
      '<path d="M120 162V143M120 155L111 148M120 151L129 144" stroke="#6ab596" stroke-width="3.2" stroke-linecap="round"/>' +
      // 玻璃杯口与高光
      '<path d="M83 108V180" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-opacity="0.72"/>' +
      '<path d="M72 96H168V179C168 191 155 199 120 199C85 199 72 191 72 179Z" stroke="#4a382c" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<ellipse cx="120" cy="96" rx="48" ry="12" fill="#fffaf0" fill-opacity="0.78" stroke="#4a382c" stroke-width="4.4"/>' +
      `<path d="${starPath(64, 62, 9)}" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8" stroke-linejoin="round"/>` +
      `<path d="${starPath(176, 56, 8)}" fill="#ffd88a" stroke="#4a382c" stroke-width="2.6" stroke-linejoin="round"/>`,
  },
]

const svgDataUrlById = new Map<string, string>()

export const BUILTIN_STICKERS: StickerMeta[] = SPECS.map((spec, index) => {
  const imgId = `${BUILTIN_PREFIX}${spec.slug}`
  const svg = buildStickerSvg(spec.sil, spec.art)
  svgDataUrlById.set(imgId, `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`)
  return {
    imgId,
    w: 240,
    h: 240,
    label: spec.label,
    category: spec.category,
    builtin: true,
    defaultComment: spec.defaultComment,
    createdAt: BASE_CREATED_AT - index * 1000,
  }
})

export function getBuiltinSvgDataUrl(imgId: string): string | null {
  if (!isBuiltinId(imgId)) return null
  return svgDataUrlById.get(imgId) ?? null
}

export async function renderBuiltinPngBlob(imgId: string, size = 512): Promise<Blob | null> {
  const dataUrl = getBuiltinSvgDataUrl(imgId)
  if (!dataUrl || typeof document === 'undefined') return null
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image()
    el.decoding = 'async'
    el.onload = () => resolve(el)
    el.onerror = () => resolve(null)
    el.src = dataUrl
  })
  if (!img) return null
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.clearRect(0, 0, size, size)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, size, size)
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png')
  })
}
