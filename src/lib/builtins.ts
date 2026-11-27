// 内置手账拼贴装饰贴纸包：12 款纯矢量分层 SVG（厚奶油白边模切效果，零 <filter>、零 <text>，100% 兼容 <img> 与 <canvas> 导出）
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
  label: string
  category: Category
  decoGroup: DecoGroup
  decoHint: string
  defaultSize: number
  defs?: string
  sil: string
  art: string
}

const BASE_CREATED_AT = 1700000000000

/**
 * 生成带厚奶油白边（#fffdf8）与浅暖纸边（#e6d7c3）的模切装饰贴纸 SVG：
 * 底层剪影组通过圆角粗描边形成连贯刀版轮廓，零 <filter>、零 <text> 字体依赖
 */
function buildStickerSvg(sil: string, art: string, defs = ''): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240" fill="none">' +
    (defs ? `<defs>${defs}</defs>` : '') +
    `<g fill="#e6d7c3" stroke="#e6d7c3" stroke-width="24" stroke-linecap="round" stroke-linejoin="round">${sil}</g>` +
    `<g fill="#fffdf8" stroke="#fffdf8" stroke-width="21" stroke-linecap="round" stroke-linejoin="round">${sil}</g>` +
    art +
    '</svg>'
  )
}

/** 灵动微凹四芒星路径 */
function sparklePath(cx: number, cy: number, rx: number, ry = rx, waist = 0.25): string {
  const wx = +(rx * waist).toFixed(1)
  const wy = +(ry * waist).toFixed(1)
  return (
    `M${cx} ${cy - ry}` +
    `Q${cx + wx} ${cy - wy} ${cx + rx} ${cy}` +
    `Q${cx + wx} ${cy + wy} ${cx} ${cy + ry}` +
    `Q${cx - wx} ${cy + wy} ${cx - rx} ${cy}` +
    `Q${cx - wx} ${cy - wy} ${cx} ${cy - ry}Z`
  )
}

/** 标准五角星路径 */
function fiveStarPath(cx: number, cy: number, rOut: number, rIn: number, rotDeg = -90): string {
  const pts: string[] = []
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? rOut : rIn
    const a = ((rotDeg + i * 36) * Math.PI) / 180
    const x = +(cx + Math.cos(a) * r).toFixed(1)
    const y = +(cy + Math.sin(a) * r).toFixed(1)
    pts.push(`${i === 0 ? 'M' : 'L'}${x} ${y}`)
  }
  return pts.join('') + 'Z'
}

/** 和纸胶带锯齿撕边路径（左右两端带真实胶带切割器/手撕锯齿） */
function washiTapePath(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  teeth: number,
  amp: number,
  arch = 1.5,
  handJitter = false,
): string {
  const xm = +((x0 + x1) / 2).toFixed(1)
  const steps = teeth * 2
  const dy = (y1 - y0) / steps
  const j = [0, 1.3, -0.9, 1.6, -1.2, 0.8, -1.4, 1.1, -0.7, 1.5, -1.0, 0.6, -0.8, 1.2]
  let d = `M${x0} ${y0}Q${xm} ${+(y0 - arch).toFixed(1)} ${x1} ${y0}`
  for (let i = 1; i < steps; i++) {
    const y = +(y0 + dy * i).toFixed(1)
    const delta = handJitter ? j[i % j.length] : 0
    const x = +(i % 2 === 1 ? x1 + amp + delta : x1 - amp * 0.45 + delta * 0.5).toFixed(1)
    d += `L${x} ${y}`
  }
  d += `L${x1} ${y1}Q${xm} ${+(y1 + arch).toFixed(1)} ${x0} ${y1}`
  for (let i = 1; i < steps; i++) {
    const y = +(y1 - dy * i).toFixed(1)
    const delta = handJitter ? j[(i + 3) % j.length] : 0
    const x = +(i % 2 === 1 ? x0 - amp - delta : x0 + amp * 0.45 - delta * 0.5).toFixed(1)
    d += `L${x} ${y}`
  }
  return d + 'Z'
}

/** 复古齿孔票根路径（四角内凹圆弧 + 左右检票半圆缺口 + 副券撕线上下齿孔） */
function retroTicketPath(x0: number, y0: number, x1: number, y1: number, stubX: number): string {
  const cr = 10
  const sr = 6.5
  const tr = 10.5
  const ym = +((y0 + y1) / 2).toFixed(1)
  return (
    `M${x0 + cr} ${y0}` +
    `H${stubX - sr}A${sr} ${sr} 0 0 0 ${stubX + sr} ${y0}` +
    `H${x1 - cr}A${cr} ${cr} 0 0 0 ${x1} ${y0 + cr}` +
    `V${ym - tr}A${tr} ${tr} 0 0 0 ${x1} ${ym + tr}` +
    `V${y1 - cr}A${cr} ${cr} 0 0 0 ${x1 - cr} ${y1}` +
    `H${stubX + sr}A${sr} ${sr} 0 0 0 ${stubX - sr} ${y1}` +
    `H${x0 + cr}A${cr} ${cr} 0 0 0 ${x0} ${y1 - cr}` +
    `V${ym + tr}A${tr} ${tr} 0 0 0 ${x0} ${ym - tr}` +
    `V${y0 + cr}A${cr} ${cr} 0 0 0 ${x0 + cr} ${y0}Z`
  )
}

/** 花边纪念章外框路径（四边均匀圆润外凸蕾丝花边） */
function scallopedSealPath(cx: number, cy: number, half: number, count: number): string {
  const x0 = cx - half
  const y0 = cy - half
  const x1 = cx + half
  const y1 = cy + half
  const step = (half * 2) / count
  const r = +(step * 0.54).toFixed(1)
  let d = `M${x0} ${y0}`
  for (let i = 1; i <= count; i++) d += `A${r} ${r} 0 0 1 ${+(x0 + step * i).toFixed(1)} ${y0}`
  for (let i = 1; i <= count; i++) d += `A${r} ${r} 0 0 1 ${x1} ${+(y0 + step * i).toFixed(1)}`
  for (let i = 1; i <= count; i++) d += `A${r} ${r} 0 0 1 ${+(x1 - step * i).toFixed(1)} ${y1}`
  for (let i = 1; i <= count; i++) d += `A${r} ${r} 0 0 1 ${x0} ${+(y1 - step * i).toFixed(1)}`
  return d + 'Z'
}

const PLAID_TAPE_D = washiTapePath(35, 84, 205, 156, 6, 5.5, 1.5, false)
const POLKA_TAPE_D = washiTapePath(35, 86, 205, 154, 5, 5.8, 1.2, true)
const TICKET_D = retroTicketPath(30, 68, 210, 172, 158)
const SUNNY_SEAL_D = scallopedSealPath(120, 120, 66, 6)

const SPECS: BuiltinDecoSpec[] = [
  // ==================== 1. tape (胶带纸条) ====================
  // 1. 暖橘格纹胶带
  {
    slug: 'plaid-tape',
    label: '暖橘格纹胶带',
    category: 'stationery',
    decoGroup: 'tape',
    decoHint: '斜贴在实拍贴纸的边角，像和纸胶带一样把照片稳稳压住',
    defaultSize: 126,
    defs: `<clipPath id="cp-plaid"><path d="${PLAID_TAPE_D}"/></clipPath>`,
    sil: `<g transform="rotate(-12 120 120)"><path d="${PLAID_TAPE_D}"/></g>`,
    art:
      '<g transform="rotate(-12 120 120)">' +
      // 半透暖奶白和纸底色
      `<path d="${PLAID_TAPE_D}" fill="#fff6e8"/>` +
      '<g clip-path="url(#cp-plaid)">' +
      // 横向杏桃编织宽条纹
      '<rect x="24" y="89" width="192" height="15" fill="#ffd8b8"/>' +
      '<rect x="24" y="113" width="192" height="15" fill="#ffd8b8"/>' +
      '<rect x="24" y="137" width="192" height="15" fill="#ffd8b8"/>' +
      // 纵向暖橘和纸宽条纹
      '<rect x="44" y="76" width="16" height="88" fill="#f2ad85" fill-opacity="0.72"/>' +
      '<rect x="76" y="76" width="16" height="88" fill="#f2ad85" fill-opacity="0.72"/>' +
      '<rect x="108" y="76" width="16" height="88" fill="#f2ad85" fill-opacity="0.72"/>' +
      '<rect x="140" y="76" width="16" height="88" fill="#f2ad85" fill-opacity="0.72"/>' +
      '<rect x="172" y="76" width="16" height="88" fill="#f2ad85" fill-opacity="0.72"/>' +
      // 格纹交叠深暖陶土色方块（真实梭织正片叠底感）
      '<g fill="#e58f6b">' +
      '<rect x="44" y="89" width="16" height="15"/><rect x="76" y="89" width="16" height="15"/><rect x="108" y="89" width="16" height="15"/><rect x="140" y="89" width="16" height="15"/><rect x="172" y="89" width="16" height="15"/>' +
      '<rect x="44" y="113" width="16" height="15"/><rect x="76" y="113" width="16" height="15"/><rect x="108" y="113" width="16" height="15"/><rect x="140" y="113" width="16" height="15"/><rect x="172" y="113" width="16" height="15"/>' +
      '<rect x="44" y="137" width="16" height="15"/><rect x="76" y="137" width="16" height="15"/><rect x="108" y="137" width="16" height="15"/><rect x="140" y="137" width="16" height="15"/><rect x="172" y="137" width="16" height="15"/>' +
      '</g>' +
      // 细腻织物经纬虚线纹理
      '<path d="M28 96.5H212M28 120.5H212M28 144.5H212M68 80V160M100 80V160M132 80V160M164 80V160M196 80V160" stroke="#c96e4b" stroke-width="1.3" stroke-dasharray="3 3" stroke-opacity="0.55"/>' +
      // 和纸半透明柔光斜带 + 撕边浅纤维边
      '<path d="M74 78L102 78L76 162L48 162Z" fill="#ffffff" fill-opacity="0.34"/>' +
      '<path d="M150 78L164 78L138 162L124 162Z" fill="#ffffff" fill-opacity="0.22"/>' +
      '<rect x="26" y="80" width="11" height="80" fill="#fffdf8" fill-opacity="0.38"/>' +
      '<rect x="203" y="80" width="11" height="80" fill="#fffdf8" fill-opacity="0.38"/>' +
      '</g>' +
      // 模切胶带墨线外框
      `<path d="${PLAID_TAPE_D}" stroke="#4a382c" stroke-width="3.8" stroke-linejoin="round"/>` +
      '</g>',
  },

  // 2. 薄荷波点胶带
  {
    slug: 'polka-tape',
    label: '薄荷波点胶带',
    category: 'stationery',
    decoGroup: 'tape',
    decoHint: '贴在照片上方或手账页留白处，添一抹清爽薄荷手账感',
    defaultSize: 124,
    defs: `<clipPath id="cp-polka"><path d="${POLKA_TAPE_D}"/></clipPath>`,
    sil: `<g transform="rotate(10 120 120)"><path d="${POLKA_TAPE_D}"/></g>`,
    art:
      '<g transform="rotate(10 120 120)">' +
      `<path d="${POLKA_TAPE_D}" fill="#8ecfc0"/>` +
      '<g clip-path="url(#cp-polka)">' +
      // 柔和海盐薄荷渐变底色层次
      '<path d="M26 128C78 122 158 134 214 124V162H26Z" fill="#71b8a7" fill-opacity="0.45"/>' +
      // 上下精致缝线压边
      '<path d="M30 92H210M30 148H210" stroke="#fffdf8" stroke-width="1.8" stroke-dasharray="4.5 4" stroke-opacity="0.72"/>' +
      // 错落奶油白与浅金波点（含边缘自然裁切半圆波点）
      '<g fill="#fffdf8">' +
      '<circle cx="52" cy="102" r="6.8"/><circle cx="88" cy="100" r="6.5"/><circle cx="124" cy="103" r="6.8"/><circle cx="160" cy="100" r="6.5"/><circle cx="194" cy="103" r="6.5"/>' +
      '<circle cx="38" cy="121" r="6.2"/><circle cx="106" cy="120" r="7"/><circle cx="177" cy="121" r="6.8"/>' +
      '<circle cx="55" cy="139" r="6.6"/><circle cx="91" cy="141" r="6.4"/><circle cx="127" cy="138" r="6.8"/><circle cx="162" cy="141" r="6.5"/><circle cx="196" cy="138" r="6.2"/>' +
      '<circle cx="70" cy="85" r="5.5"/><circle cx="142" cy="85" r="5.5"/><circle cx="72" cy="155" r="5.5"/><circle cx="145" cy="155" r="5.5"/>' +
      '</g>' +
      // 点缀两颗暖奶油黄波点提亮呼吸感
      '<circle cx="71" cy="120" r="6.8" fill="#ffe9ad"/>' +
      '<circle cx="142" cy="120" r="6.8" fill="#ffe9ad"/>' +
      // 和纸斜向光泽带与微翘折痕高光
      '<path d="M84 80L114 80L90 160L60 160Z" fill="#ffffff" fill-opacity="0.28"/>' +
      '<path d="M168 84L154 156" stroke="#ffffff" stroke-width="3" stroke-opacity="0.35"/>' +
      '<rect x="26" y="80" width="10" height="80" fill="#fffdf8" fill-opacity="0.32"/>' +
      '<rect x="204" y="80" width="10" height="80" fill="#fffdf8" fill-opacity="0.32"/>' +
      '</g>' +
      `<path d="${POLKA_TAPE_D}" stroke="#4a382c" stroke-width="3.8" stroke-linejoin="round"/>` +
      '</g>',
  },

  // 3. 撕边牛皮纸条
  {
    slug: 'kraft-scrap',
    label: '撕边牛皮纸条',
    category: 'stationery',
    decoGroup: 'tape',
    decoHint: '垫在主角贴纸或文字底下打底，轻松叠出复古纸张层次',
    defaultSize: 132,
    sil:
      '<g transform="rotate(4 120 120)"><rect x="44" y="56" width="154" height="110" rx="6"/></g>' +
      '<g transform="rotate(-4 120 122)">' +
      '<path d="M36 68H198C201 68 203 70 203 73L201 154L192 159L181 155L169 163L156 158L143 166L128 161L114 169L99 163L84 171L70 165L55 172L42 166L34 160Z"/>' +
      '</g>',
    art:
      // 底层叠放的燕麦奶油方格便签纸
      '<g transform="rotate(4 120 120)">' +
      '<rect x="44" y="56" width="154" height="110" rx="6" fill="#f5ead9" stroke="#4a382c" stroke-width="3.6"/>' +
      '<path d="M56 74H188M56 92H188M56 110H188M56 128H188M56 146H188M74 64V158M98 64V158M122 64V158M146 64V158M170 64V158" stroke="#dccab2" stroke-width="1.4"/>' +
      '</g>' +
      // 上层手撕毛边牛皮纸条
      '<g transform="rotate(-4 120 122)">' +
      // 纸张撕裂处露出的浅色原木纸浆毛边层（底边真实手撕白芯层次）
      '<path d="M34 152L201 146L202 157L191 163L180 159L168 168L155 162L142 171L127 165L113 174L98 168L83 176L69 169L54 177L40 170L33 162Z" fill="#f7efe2" stroke="#4a382c" stroke-width="3.5" stroke-linejoin="round"/>' +
      // 温暖牛皮纸主体
      '<path d="M36 68H198C201 68 203 70 203 73L201 150L190 155L179 151L167 159L154 154L141 162L126 157L112 164L97 159L82 166L68 160L54 167L41 161L34 155L34 70C34 69 35 68 36 68Z" fill="#dcc3a1"/>' +
      // 牛皮纸右下暖棕暗部肌理与细小纤维斑点
      '<path d="M138 70H201L201 150L190 155L179 151L167 159L154 154L141 162L126 157C144 134 152 104 138 70Z" fill="#cfb089" fill-opacity="0.45"/>' +
      '<circle cx="62" cy="142" r="1.4" fill="#9e7b56" fill-opacity="0.5"/><circle cx="176" cy="96" r="1.5" fill="#9e7b56" fill-opacity="0.5"/><circle cx="152" cy="138" r="1.3" fill="#9e7b56" fill-opacity="0.5"/>' +
      // 复古账本竖向红棕边线 + 横向点阵书写线
      '<line x1="60" y1="74" x2="60" y2="156" stroke="#d97559" stroke-width="2" stroke-opacity="0.62"/>' +
      '<line x1="70" y1="96" x2="186" y2="96" stroke="#8c6d4e" stroke-width="1.8" stroke-dasharray="2.5 5.5" stroke-linecap="round" stroke-opacity="0.58"/>' +
      '<line x1="70" y1="116" x2="186" y2="116" stroke="#8c6d4e" stroke-width="1.8" stroke-dasharray="2.5 5.5" stroke-linecap="round" stroke-opacity="0.58"/>' +
      '<line x1="70" y1="136" x2="174" y2="136" stroke="#8c6d4e" stroke-width="1.8" stroke-dasharray="2.5 5.5" stroke-linecap="round" stroke-opacity="0.58"/>' +
      // 顶部精致缝纫机车线（奶油棉线针脚 + 暖橘十字手缝结）
      '<line x1="46" y1="79" x2="156" y2="79" stroke="#4a382c" stroke-width="4.2" stroke-dasharray="7 6" stroke-linecap="round"/>' +
      '<line x1="46" y1="79" x2="156" y2="79" stroke="#fffdf8" stroke-width="2.2" stroke-dasharray="7 6" stroke-linecap="round"/>' +
      '<path d="M168 74L178 84M178 74L168 84" stroke="#d96b59" stroke-width="3.2" stroke-linecap="round"/>' +
      // 牛皮纸主轮廓墨线
      '<path d="M36 68H198C201 68 203 70 203 73L201 150L190 155L179 151L167 159L154 154L141 162L126 157L112 164L97 159L82 166L68 160L54 167L41 161L34 155L34 70C34 69 35 68 36 68Z" stroke="#4a382c" stroke-width="3.8" stroke-linejoin="round"/>' +
      '</g>',
  },

  // ==================== 2. clip (夹子票根) ====================
  // 4. 黄铜回形针
  {
    slug: 'brass-clip',
    label: '黄铜回形针',
    category: 'stationery',
    decoGroup: 'clip',
    decoHint: '别在拍立得照片或便签纸上沿，像把今日记忆轻轻夹进本子',
    defaultSize: 92,
    sil:
      '<g transform="rotate(-18 120 120)">' +
      '<rect x="78" y="38" width="84" height="164" rx="42"/>' +
      '</g>' +
      `<path d="${sparklePath(165, 64, 10, 12)}"/>`,
    art:
      '<g transform="rotate(-18 120 120)">' +
      // 模切奶油纸底微阴影衬底，让双环黄铜金属丝立体浮起
      '<rect x="82" y="42" width="76" height="156" rx="38" fill="#f9f0e1"/>' +
      // 柔和纸面投影线
      '<path d="M136 150V90C136 77 129 69 120 69C111 69 104 77 104 90V166C104 182 113 192 126 192C140 192 152 181 152 164V86C152 60 138 44 118 44C98 44 86 60 86 86V154" stroke="#e4d3bc" stroke-width="12.5" stroke-linecap="round" stroke-linejoin="round" transform="translate(3 3.5)"/>' +
      // 经典双环复古黄铜回形针：1) 浓咖墨线外包边
      '<path d="M136 150V90C136 77 129 69 120 69C111 69 104 77 104 90V166C104 182 113 192 126 192C140 192 152 181 152 164V86C152 60 138 44 118 44C98 44 86 60 86 86V154" stroke="#4a382c" stroke-width="14.2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 2) 古铜暗金立体底色
      '<path d="M136 150V90C136 77 129 69 120 69C111 69 104 77 104 90V166C104 182 113 192 126 192C140 192 152 181 152 164V86C152 60 138 44 118 44C98 44 86 60 86 86V154" stroke="#d9932e" stroke-width="7.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 3) 暖亮黄铜主体色 (#f5b855)
      '<path d="M136 150V90C136 77 129 69 120 69C111 69 104 77 104 90V166C104 182 113 192 126 192C140 192 152 181 152 164V86C152 60 138 44 118 44C98 44 86 60 86 86V154" stroke="#f5b855" stroke-width="5.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 4) 金属高光反射丝 (#ffd88a / #ffe7a3)
      '<path d="M98 52C106 45 118 43 130 47M86 92V136M104 94V148M113 71C118 68 125 69 129 73M152 92V138" stroke="#ffe7a3" stroke-width="2.2" stroke-linecap="round"/>' +
      '</g>' +
      // 右上连体模切金属光泽小星芒
      `<path d="${sparklePath(165, 64, 10, 12)}" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8" stroke-linejoin="round"/>`,
  },

  // 5. 迷你原木夹
  {
    slug: 'wood-peg',
    label: '迷你原木夹',
    category: 'stationery',
    decoGroup: 'clip',
    decoHint: '夹在实拍小物贴纸顶端，营造像照片绳一样的温暖收纳感',
    defaultSize: 96,
    sil:
      '<g transform="rotate(14 120 120)">' +
      '<path d="M88 38H146L154 198H96Z"/>' +
      '<circle cx="116" cy="118" r="22"/>' +
      '</g>',
    art:
      '<g transform="rotate(14 120 120)">' +
      // 后侧夹腿（深暖胡桃原木色 #c89662，展现双腿张合夹口与立体厚度）
      '<path d="M114 42H142C145 42 147 44 147 47L151 192C151 195 149 197 146 197H126L121 178L125 166L120 156V46Z" fill="#c89662" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      // 后侧夹腿内侧暗面
      '<path d="M120 118L136 118L134 166L121 178Z" fill="#ab7846"/>' +
      // 前侧主夹腿（温暖自然榉木色 #e3b786 + 斜切按压尾端 + 半圆弹簧槽 + 咬合齿口）
      '<path d="M90 40H122C125 40 127 42 127 45V105C120 106 115 111 115 118C115 125 120 130 127 131V162L121 169L126 177L123 197H100C97 197 95 195 95 192L88 45C88 42 89 40 90 40Z" fill="#e3b786"/>' +
      // 木夹左侧受光亮边斜面与顶部倒角面
      '<path d="M90 42H101L106 195H97L90 45Z" fill="#f3d2a8"/>' +
      '<path d="M90 40H125V54H89Z" fill="#edd0a6" fill-opacity="0.65"/>' +
      // 自然流畅木纹肌理线
      '<path d="M104 56C107 82 103 106 106 136M114 62C117 78 114 92 116 102M112 142C115 158 113 174 115 188" stroke="#be8a54" stroke-width="2.2" stroke-linecap="round" stroke-opacity="0.72"/>' +
      '<ellipse cx="109" cy="156" rx="3" ry="6.5" stroke="#be8a54" stroke-width="1.8" stroke-opacity="0.6"/>' +
      // 前侧主夹腿墨线轮廓
      '<path d="M90 40H122C125 40 127 42 127 45V105C120 106 115 111 115 118C115 125 120 130 127 131V162L121 169L126 177L123 197H100C97 197 95 195 95 192L88 45C88 42 89 40 90 40Z" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      // 金属扭簧上下扣臂（卡进木夹凹槽）
      '<path d="M118 112L91 88H102M118 124L93 148H104" stroke="#4a382c" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M118 112L91 88H102M118 124L93 148H104" stroke="#d9e0e6" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 中央双圈金属弹簧线圈（银白高光 + 冷灰立体层次）
      '<circle cx="121" cy="118" r="13.5" fill="#fffdf8" stroke="#4a382c" stroke-width="4"/>' +
      '<circle cx="121" cy="118" r="9.2" fill="#c9d3dc" stroke="#4a382c" stroke-width="3.2"/>' +
      '<circle cx="121" cy="118" r="4.8" fill="#ab7846" stroke="#4a382c" stroke-width="2.6"/>' +
      '<path d="M113 111A10.5 10.5 0 0 1 128 110" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>' +
      '</g>',
  },

  // 6. 复古齿孔票根
  {
    slug: 'retro-ticket',
    label: '复古齿孔票根',
    category: 'stationery',
    decoGroup: 'clip',
    decoHint: '叠放在咖啡甜点或出游照片旁，替今天留下一张纪念票根',
    defaultSize: 124,
    defs: `<clipPath id="cp-ticket"><path d="${TICKET_D}"/></clipPath>`,
    sil: `<g transform="rotate(-8 120 120)"><path d="${TICKET_D}"/></g>`,
    art:
      '<g transform="rotate(-8 120 120)">' +
      // 杏粉底色票身 + 副券双拼暖珊瑚底色
      `<path d="${TICKET_D}" fill="#ffe5d4"/>` +
      '<g clip-path="url(#cp-ticket)">' +
      '<rect x="158" y="64" width="58" height="112" fill="#fbd0ba"/>' +
      // 票面左侧奶白内芯卡框
      '<rect x="44" y="80" width="102" height="80" rx="5" fill="#fffaf2"/>' +
      '</g>' +
      // 复古双层内框线（外粗暖赤陶 + 内细柔粉棕）
      '<rect x="44" y="80" width="102" height="80" rx="5" stroke="#d97559" stroke-width="2.4"/>' +
      '<rect x="49" y="85" width="92" height="70" rx="3" stroke="#e5a58d" stroke-width="1.3"/>' +
      // 副券竖向齿孔撕断虚线
      '<line x1="158" y1="76" x2="158" y2="164" stroke="#4a382c" stroke-width="2.4" stroke-dasharray="4.5 4.5" stroke-linecap="round"/>' +
      // 主券顶部复古装饰短横与菱形星点
      '<line x1="60" y1="95" x2="84" y2="95" stroke="#d97559" stroke-width="2.2" stroke-linecap="round"/>' +
      '<path d="M95 91L99 95L95 99L91 95Z" fill="#e58f6b"/>' +
      '<line x1="106" y1="95" x2="130" y2="95" stroke="#d97559" stroke-width="2.2" stroke-linecap="round"/>' +
      // 纯矢量几何数字 "0527"（零 <text> 字体标签，导出 100% 稳定清晰！）
      '<g stroke="#4a382c" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round">' +
      // 0
      '<rect x="58" y="106" width="13" height="24" rx="6.5"/>' +
      // 5
      '<path d="M92 106H80V116.5H87.5C91.5 116.5 93.5 119 93.5 123.2C93.5 127.5 90.5 130 86 130H79.5"/>' +
      // 2
      '<path d="M101.5 111.5C101.5 106.5 114 105.5 114 112C114 117.5 101.5 122.5 101.5 130H114.5"/>' +
      // 7
      '<path d="M122 106H135L126.5 130"/>' +
      '</g>' +
      // 主券底部几何条码序列装饰线
      '<path d="M60 142H78M84 142H92M98 142H118M124 142H132" stroke="#c96f58" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M66 148H124" stroke="#e5a58d" stroke-width="1.6" stroke-linecap="round"/>' +
      // 右侧副券：检票五角星打孔章 + 几何竖条纹码
      `<path d="${fiveStarPath(182, 102, 13.5, 6)}" fill="#fffdf8" stroke="#4a382c" stroke-width="2.8" stroke-linejoin="round"/>` +
      '<path d="M170 128V148M175 128V144M180 128V148M186 128V148M191 128V142M195 128V148" stroke="#4a382c" stroke-width="2.2" stroke-linecap="round"/>' +
      // 票根整体外轮廓墨线
      `<path d="${TICKET_D}" stroke="#4a382c" stroke-width="3.9" stroke-linejoin="round"/>` +
      '</g>',
  },

  // ==================== 3. stamp (印章火漆) ====================
  // 7. 火漆蜡封章
  {
    slug: 'wax-seal',
    label: '火漆蜡封章',
    category: 'stationery',
    decoGroup: 'stamp',
    decoHint: '盖在纸条交界处或照片右下角，给这一页盖上郑重的火漆印',
    defaultSize: 102,
    sil:
      '<path d="M120 42C139 40 156 50 171 61C186 72 199 91 198 113C197 134 191 153 178 170C165 187 144 199 121 198C98 197 79 189 63 173C47 157 40 137 42 115C44 93 53 74 69 60C85 46 101 44 120 42Z"/>',
    art:
      // 熔融玫瑰赤陶火漆外缘不规则蜡池底座 (#d96b59)
      '<path d="M120 42C139 40 156 50 171 61C186 72 199 91 198 113C197 134 191 153 178 170C165 187 144 199 121 198C98 197 79 189 63 173C47 157 40 137 42 115C44 93 53 74 69 60C85 46 101 44 120 42Z" fill="#d96b59"/>' +
      // 右下蜡池厚边体积暗部
      '<path d="M175 66C191 80 199 98 198 116C197 137 190 155 177 171C164 187 143 198 120 198C101 198 85 192 71 180C94 190 124 188 148 173C173 157 186 128 183 96C182 84 179 74 175 66Z" fill="#b84b3b" fill-opacity="0.62"/>' +
      // 左上熔蜡饱满圆润高光弧 (#f09383 / #ffd7cd)
      '<path d="M56 104C59 83 72 67 90 57C104 50 118 49 133 51" stroke="#f09383" stroke-width="7.5" stroke-linecap="round"/>' +
      '<path d="M64 94C69 78 81 65 97 58" stroke="#ffd7cd" stroke-width="3.5" stroke-linecap="round"/>' +
      '<circle cx="55" cy="118" r="3.5" fill="#f09383"/>' +
      // 火漆外轮廓墨线
      '<path d="M120 42C139 40 156 50 171 61C186 72 199 91 198 113C197 134 191 153 178 170C165 187 144 199 121 198C98 197 79 189 63 173C47 157 40 137 42 115C44 93 53 74 69 60C85 46 101 44 120 42Z" stroke="#4a382c" stroke-width="4.3" stroke-linejoin="round"/>' +
      // 压印凸起内环脊与下凹章心底盘
      '<circle cx="120" cy="120" r="56" fill="#f09383" stroke="#4a382c" stroke-width="3.6"/>' +
      '<circle cx="120" cy="120" r="48" fill="#c25444" stroke="#9e3d2f" stroke-width="2.4"/>' +
      '<path d="M154 86A48 48 0 0 1 86 154" stroke="#f09383" stroke-width="2.6" stroke-linecap="round" stroke-opacity="0.7"/>' +
      // 浮雕章心图案：底部双侧橄榄枝叶片 + 中央饱满爱心 + 顶部小星芒（带暗红立体投影与珊瑚粉高光）
      '<g transform="translate(2 2.5)" opacity="0.55">' +
      '<path d="M120 152C95 148 83 130 85 108M120 152C145 148 157 130 155 108" stroke="#7d291e" stroke-width="3.6" stroke-linecap="round"/>' +
      '<path d="M120 107C114 97 99 98 99 110C99 122 120 134 120 134C120 134 141 122 141 110C141 98 126 97 120 107Z" fill="#7d291e"/>' +
      '</g>' +
      // 浮雕草木枝叶
      '<path d="M120 151C97 147 85 131 87 110M120 151C143 147 155 131 153 110" stroke="#ffd2c6" stroke-width="3.2" stroke-linecap="round"/>' +
      '<ellipse cx="89" cy="128" rx="7.5" ry="4" transform="rotate(32 89 128)" fill="#f09383" stroke="#ffd2c6" stroke-width="1.5"/>' +
      '<ellipse cx="97" cy="141" rx="7.5" ry="4" transform="rotate(20 97 141)" fill="#f09383" stroke="#ffd2c6" stroke-width="1.5"/>' +
      '<ellipse cx="151" cy="128" rx="7.5" ry="4" transform="rotate(-32 151 128)" fill="#f09383" stroke="#ffd2c6" stroke-width="1.5"/>' +
      '<ellipse cx="143" cy="141" rx="7.5" ry="4" transform="rotate(-20 143 141)" fill="#f09383" stroke="#ffd2c6" stroke-width="1.5"/>' +
      // 浮雕饱满爱心与四芒星
      '<path d="M120 106C114 96 99 97 99 109C99 121 120 133 120 133C120 133 141 121 141 109C141 97 126 96 120 106Z" fill="#f5a394" stroke="#4a382c" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M106 105C108 102 112 102 114 105" stroke="#fff2ee" stroke-width="2.4" stroke-linecap="round"/>' +
      `<path d="${sparklePath(120, 86, 8, 9)}" fill="#ffd7cd" stroke="#4a382c" stroke-width="2.2" stroke-linejoin="round"/>`,
  },

  // 8. 波浪邮戳贴
  {
    slug: 'postmark',
    label: '波浪邮戳贴',
    category: 'stationery',
    decoGroup: 'stamp',
    decoHint: '轻轻压在照片边缘与空白处之间，像寄给未来自己的一封信',
    defaultSize: 122,
    sil:
      '<g transform="rotate(-7 120 120)">' +
      '<circle cx="84" cy="120" r="49"/>' +
      '<rect x="114" y="86" width="94" height="68" rx="22"/>' +
      '</g>',
    art:
      '<g transform="rotate(-7 120 120)">' +
      // 温润米白邮戳底纸衬底（使邮戳在深色/牛皮纸与照片上都清晰通透）
      '<path d="M84 73A47 47 0 1 0 123 146H192C200 146 206 140 206 132V108C206 100 200 94 192 94H123A47 47 0 0 0 84 73Z" fill="#fffaf0" stroke="#ead8c2" stroke-width="2"/>' +
      // 左侧复古双环圆形邮戳（朱砂红 #d9644a 与浓咖墨色 #4a382c 双色印泥质感）
      // 外圈带一处轻微复古印泥断墨呼吸口
      '<path d="M123 96A45.5 45.5 0 1 1 116 88" stroke="#d9644a" stroke-width="4" stroke-linecap="round"/>' +
      '<circle cx="84" cy="120" r="31.5" stroke="#d9644a" stroke-width="2.4"/>' +
      // 内外圈之间的复古放射刻度短线 + 左右小五角星（零 <text>！）
      '<g stroke="#4a382c" stroke-width="2.4" stroke-linecap="round">' +
      '<line x1="84" y1="79" x2="84" y2="84"/><line x1="69" y1="82" x2="71" y2="86.5"/><line x1="99" y1="82" x2="97" y2="86.5"/><line x1="56" y1="90" x2="59.5" y2="93.5"/><line x1="112" y1="90" x2="108.5" y2="93.5"/>' +
      '<line x1="84" y1="161" x2="84" y2="156"/><line x1="69" y1="158" x2="71" y2="153.5"/><line x1="99" y1="158" x2="97" y2="153.5"/><line x1="56" y1="150" x2="59.5" y2="146.5"/><line x1="112" y1="150" x2="108.5" y2="146.5"/>' +
      '</g>' +
      `<path d="${fiveStarPath(45.5, 120, 5.2, 2.4)}" fill="#d9644a"/>` +
      `<path d="${fiveStarPath(122.5, 120, 5.2, 2.4)}" fill="#d9644a"/>` +
      // 内圈中央日期横栏与纯矢量几何刻字 "11 · 27" + 迷你信封徽标
      '<line x1="54" y1="111" x2="114" y2="111" stroke="#4a382c" stroke-width="2.4" stroke-linecap="round"/>' +
      '<line x1="54" y1="129" x2="114" y2="129" stroke="#4a382c" stroke-width="2.4" stroke-linecap="round"/>' +
      // 上半圆迷你信封图标
      '<rect x="76" y="95" width="16" height="11" rx="2" fill="#ffe5d9" stroke="#d9644a" stroke-width="2"/>' +
      '<path d="M77 96.5L84 102L91 96.5" stroke="#d9644a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      // 中栏矢量数字 11 · 27
      '<g stroke="#4a382c" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M65 116V124"/><path d="M72 116V124"/>' +
      '<path d="M87 117.5C87 115 93.5 115 93.5 118C93.5 120.5 87 122 87 124.5H94"/>' +
      '<path d="M98.5 116H105L100.5 124.5"/>' +
      '</g>' +
      '<circle cx="79.5" cy="120" r="1.7" fill="#d9644a"/>' +
      // 下半圆迷你小爱心
      '<path d="M84 136C82 133 77.5 133.5 77.5 137C77.5 140.5 84 144 84 144C84 144 90.5 140.5 90.5 137C90.5 133.5 86 133 84 136Z" fill="#d9644a"/>' +
      // 右侧 3 条经典波浪销票邮戳线（朱砂红与浓咖错落呼应）
      '<path d="M132 101C140 94 148 108 156 101C164 94 172 108 180 101C188 94 196 108 202 101" stroke="#4a382c" stroke-width="3.6" stroke-linecap="round"/>' +
      '<path d="M134 120C142 113 150 127 158 120C166 113 174 127 182 120C190 113 198 127 204 120" stroke="#d9644a" stroke-width="3.8" stroke-linecap="round"/>' +
      '<path d="M132 139C140 132 148 146 156 139C164 132 172 146 180 139C188 132 196 146 202 139" stroke="#4a382c" stroke-width="3.6" stroke-linecap="round"/>' +
      '</g>',
  },

  // 9. 晴日花边章
  {
    slug: 'sunny-seal',
    label: '晴日花边章',
    category: 'stationery',
    decoGroup: 'stamp',
    decoHint: '贴在标题旁或今日主角侧边，像一枚记录好心情的纪念邮票',
    defaultSize: 106,
    defs: '<clipPath id="cp-sunny-win"><rect x="68" y="68" width="104" height="104" rx="14"/></clipPath>',
    sil: `<g transform="rotate(5 120 120)"><path d="${SUNNY_SEAL_D}"/></g>`,
    art:
      '<g transform="rotate(5 120 120)">' +
      // 蜂蜜暖金蕾丝花边外框 (#ffe8ad)
      `<path d="${SUNNY_SEAL_D}" fill="#ffe8ad" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>` +
      // 花边内圈精细虚线缝边
      '<rect x="60" y="60" width="120" height="120" rx="18" stroke="#d9973b" stroke-width="2" stroke-dasharray="5 4"/>' +
      // 晴空蓝内窗 (#8fbce6)
      '<rect x="68" y="68" width="104" height="104" rx="14" fill="#8fbce6"/>' +
      '<g clip-path="url(#cp-sunny-win)">' +
      // 天空柔光拱层
      '<circle cx="114" cy="106" r="46" fill="#a8cef0"/>' +
      // 太阳外圈暖金光芒三角簇
      '<g fill="#f5b855" stroke="#4a382c" stroke-width="2.6" stroke-linejoin="round">' +
      '<path d="M114 68L119 79H109Z"/><path d="M144 80L138 90L132 83Z"/><path d="M156 108L145 113V103Z"/>' +
      '<path d="M84 80L96 83L90 90Z"/><path d="M72 108L83 103V113Z"/><path d="M84 136L90 126L96 133Z"/>' +
      '</g>' +
      // 微笑暖阳圆脸
      '<circle cx="114" cy="108" r="24" fill="#ffd88a" stroke="#4a382c" stroke-width="3.6"/>' +
      '<path d="M104 106C106 103 109 103 111 106M117 106C119 103 122 103 124 106" stroke="#4a382c" stroke-width="2.8" stroke-linecap="round"/>' +
      '<ellipse cx="102" cy="112" rx="3.8" ry="2.3" fill="#f6988e"/><ellipse cx="126" cy="112" rx="3.8" ry="2.3" fill="#f6988e"/>' +
      '<path d="M110 113C112 116 116 116 118 113" stroke="#4a382c" stroke-width="2.6" stroke-linecap="round"/>' +
      // 右下蓬松奶油白晴日云朵
      '<path d="M84 156C76 156 71 150 72 143C73 136 80 132 87 134C91 124 104 120 114 126C122 119 137 121 142 132C151 131 159 138 158 146C157 153 151 156 143 156Z" fill="#fffdf8" stroke="#4a382c" stroke-width="3.5" stroke-linejoin="round"/>' +
      '<path d="M84 152H144" stroke="#dcebf9" stroke-width="4" stroke-linecap="round"/>' +
      // 左上角无字体几何邮资小横杠点缀
      '<path d="M77 78H91M77 84H86" stroke="#fffdf8" stroke-width="2.6" stroke-linecap="round" stroke-opacity="0.9"/>' +
      `<path d="${sparklePath(152, 84, 6.5, 7.5)}" fill="#fffdf8"/>` +
      '</g>' +
      '<rect x="68" y="68" width="104" height="104" rx="14" stroke="#4a382c" stroke-width="3.6"/>' +
      '</g>',
  },

  // ==================== 4. accent (压花星芒) ====================
  // 10. 小雏菊压花
  {
    slug: 'pressed-daisy',
    label: '小雏菊压花',
    category: 'stationery',
    decoGroup: 'accent',
    decoHint: '点缀在手账角落或茶杯甜点旁，把干花标本的温柔收进纸页',
    defaultSize: 116,
    sil:
      // 花茎与尤加利圆叶 + 主花盘 + 斜贴珊瑚胶带剪影融合为连贯厚白边标本贴纸
      '<path fill="none" d="M88 195C98 165 112 132 126 88M107 144L75 138M112 134L152 136M100 124L68 102"/>' +
      '<ellipse cx="75" cy="138" rx="21" ry="14" transform="rotate(-24 75 138)"/>' +
      '<ellipse cx="152" cy="136" rx="21" ry="14" transform="rotate(22 152 136)"/>' +
      '<ellipse cx="68" cy="102" rx="17" ry="12" transform="rotate(22 68 102)"/>' +
      '<circle cx="128" cy="84" r="44"/>' +
      '<g transform="rotate(-24 106 168)"><rect x="72" y="155" width="68" height="26" rx="4"/></g>',
    art:
      // 标本底茎与尤加利叶枝条
      '<path d="M88 195C98 165 112 132 127 86" stroke="#5e7a52" stroke-width="4.6" stroke-linecap="round"/>' +
      '<path d="M107 144C95 142 86 140 76 138M112 134C126 134 139 135 151 136M100 124C87 117 77 110 68 102" stroke="#5e7a52" stroke-width="3.6" stroke-linecap="round"/>' +
      // 鼠尾草薄荷绿尤加利圆叶（含叶脉）
      '<g stroke="#4a382c" stroke-width="3.4" stroke-linejoin="round">' +
      '<ellipse cx="75" cy="138" rx="20" ry="13" transform="rotate(-24 75 138)" fill="#8ecfc0"/>' +
      '<path d="M90 132L63 143" stroke-width="2.2" stroke-linecap="round"/>' +
      '<ellipse cx="152" cy="136" rx="20" ry="13" transform="rotate(22 152 136)" fill="#77b9a4"/>' +
      '<path d="M136 130L164 141" stroke-width="2.2" stroke-linecap="round"/>' +
      '<ellipse cx="68" cy="102" rx="16" ry="11" transform="rotate(22 68 102)" fill="#8ecfc0"/>' +
      '<path d="M80 107L58 98" stroke-width="2.2" stroke-linecap="round"/>' +
      '</g>' +
      // 扁平干花压花小雏菊（12 枚饱满奶白花瓣 + 暖琥珀花蕊）
      '<g transform="translate(128 84)">' +
      Array.from({ length: 12 }, (_, i) => {
        const deg = i * 30
        const fill = i % 2 === 0 ? '#fffdf8' : '#fff5e4'
        return `<g transform="rotate(${deg})"><ellipse cx="0" cy="-26" rx="8.2" ry="17" fill="${fill}" stroke="#4a382c" stroke-width="3"/></g>`
      }).join('') +
      // 压花琥珀金花心 + 花粉颗粒细节
      '<circle cx="0" cy="0" r="15.5" fill="#f5b855" stroke="#4a382c" stroke-width="3.5"/>' +
      '<circle cx="-2" cy="-2" r="10.5" fill="#ffd88a"/>' +
      '<circle cx="-5" cy="-4" r="1.7" fill="#c4782b"/><circle cx="3" cy="-6" r="1.7" fill="#c4782b"/><circle cx="6" cy="2" r="1.7" fill="#c4782b"/><circle cx="-2" cy="6" r="1.7" fill="#c4782b"/><circle cx="-7" cy="3" r="1.6" fill="#c4782b"/>' +
      '</g>' +
      // 花茎下端斜贴固定标本的一小段珊瑚粉和纸胶带（带真实锯齿边与斜纹！）
      '<g transform="rotate(-24 106 168)">' +
      '<path d="M74 156H138L141 161L137 166L141 171L137 176L139 180H74L71 175L75 170L71 165L75 160Z" fill="#f6b8ae" fill-opacity="0.92" stroke="#4a382c" stroke-width="3.3" stroke-linejoin="round"/>' +
      '<path d="M86 156L78 180M104 156L96 180M122 156L114 180" stroke="#e58f6b" stroke-width="3" stroke-opacity="0.55"/>' +
      '<path d="M78 161H133" stroke="#fffdf8" stroke-width="2" stroke-opacity="0.6" stroke-linecap="round"/>' +
      '</g>',
  },

  // 11. 丝带蝴蝶结
  {
    slug: 'ribbon-bow',
    label: '丝带蝴蝶结',
    category: 'stationery',
    decoGroup: 'accent',
    decoHint: '系在礼物感小物旁或照片边角，让整页排版多一点俏皮温柔',
    defaultSize: 102,
    sil:
      '<g transform="rotate(-4 120 120)">' +
      '<path d="M108 114L56 186L80 181L93 197L120 132Z"/>' +
      '<path d="M132 114L184 186L160 181L147 197L120 132Z"/>' +
      '<path d="M116 102C88 52 36 58 36 104C36 144 86 146 116 118Z"/>' +
      '<path d="M124 102C152 52 204 58 204 104C204 144 154 146 124 118Z"/>' +
      '<rect x="102" y="88" width="36" height="36" rx="14"/>' +
      '</g>',
    art:
      '<g transform="rotate(-4 120 120)">' +
      // 飘逸燕尾剪口下垂双飘带（珊瑚粉 #f6b8ae + 暖橘暗面层次 #e58f6b）
      '<path d="M110 115C93 139 74 163 56 186L80 180L93 197C106 174 115 150 121 126Z" fill="#f6b8ae" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M110 115C100 130 91 145 83 158L108 143L119 126Z" fill="#e58f6b" fill-opacity="0.6"/>' +
      '<path d="M130 115C147 139 166 163 184 186L160 180L147 197C134 174 125 150 119 126Z" fill="#f6b8ae" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M130 115C140 130 149 145 157 158L132 143L121 126Z" fill="#e58f6b" fill-opacity="0.6"/>' +
      // 蝴蝶结上沿丝带内窝阴影孔（营造立体缎带回折体积感）
      '<path d="M112 98C92 66 54 66 48 88C68 98 92 102 112 102Z" fill="#d9785c" stroke="#4a382c" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<path d="M128 98C148 66 186 66 192 88C172 98 148 102 128 102Z" fill="#d9785c" stroke="#4a382c" stroke-width="3.6" stroke-linejoin="round"/>' +
      // 左右饱满蓬松蝴蝶耳环
      '<path d="M114 100C86 56 36 64 36 106C36 144 86 146 115 116Z" fill="#f6b8ae" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<path d="M126 100C154 56 204 64 204 106C204 144 154 146 125 116Z" fill="#f6b8ae" stroke="#4a382c" stroke-width="4.2" stroke-linejoin="round"/>' +
      // 丝带柔滑光泽高光弧 + 手绘褶皱线
      '<path d="M50 96C56 80 78 78 96 90" stroke="#ffe4de" stroke-width="5.5" stroke-linecap="round"/>' +
      '<path d="M190 96C184 80 162 78 144 90" stroke="#ffe4de" stroke-width="5.5" stroke-linecap="round"/>' +
      '<path d="M104 107C88 103 74 107 64 114M136 107C152 103 166 107 176 114" stroke="#4a382c" stroke-width="2.8" stroke-linecap="round"/>' +
      // 中央圆润缎带结扣
      '<rect x="104" y="90" width="32" height="33" rx="12" fill="#f09a8b" stroke="#4a382c" stroke-width="4.2"/>' +
      '<path d="M111 97C116 94 124 94 129 97" stroke="#ffe4de" stroke-width="3.5" stroke-linecap="round"/>' +
      '<path d="M112 113C117 116 123 116 128 113" stroke="#d9785c" stroke-width="2.8" stroke-linecap="round"/>' +
      '</g>',
  },

  // 12. 闪烁星芒簇
  {
    slug: 'sparkle-stars',
    label: '闪烁星芒簇',
    category: 'stationery',
    decoGroup: 'accent',
    decoHint: '撒在主角贴纸四周的细碎空白里，瞬间点亮整页手账的呼吸感',
    defaultSize: 96,
    sil:
      // 紧凑聚合的云朵星簇模切底板，保证所有星芒与光点连成一整张完整圆润模切贴纸
      '<circle cx="116" cy="116" r="46"/>' +
      '<circle cx="90" cy="134" r="30"/><circle cx="146" cy="100" r="32"/><circle cx="88" cy="80" r="24"/><circle cx="152" cy="138" r="28"/>' +
      `<path d="${sparklePath(98, 102, 46, 52)}"/>` +
      `<path d="${sparklePath(154, 148, 30, 34)}"/>` +
      `<path d="${fiveStarPath(156, 78, 23, 11, -78)}"/>` +
      `<path d="${sparklePath(68, 152, 20, 22)}"/>` +
      '<circle cx="118" cy="166" r="10"/><circle cx="72" cy="64" r="9"/><circle cx="182" cy="114" r="9"/>',
    art:
      // 柔和微暖衬底光晕圆点让星簇更有整体感
      '<circle cx="116" cy="116" r="34" fill="#fff7e2" fill-opacity="0.7"/>' +
      // 主角大号暖金四芒星 (#ffd88a + #f5b855 立体切面)
      `<path d="${sparklePath(98, 102, 45, 51)}" fill="#ffd88a" stroke="#4a382c" stroke-width="4" stroke-linejoin="round"/>` +
      `<path d="M98 51Q109 89 143 102Q109 115 98 153Z" fill="#f5b855" fill-opacity="0.55"/>` +
      '<circle cx="98" cy="102" r="6.5" fill="#fffdf8"/>' +
      // 右下中号琥珀金四芒星
      `<path d="${sparklePath(154, 148, 29, 33)}" fill="#f5b855" stroke="#4a382c" stroke-width="3.6" stroke-linejoin="round"/>` +
      `<path d="${sparklePath(154, 148, 13, 15)}" fill="#fff6d6"/>` +
      // 右上梦幻粉紫圆润五角星 (#c3aee8)
      `<path d="${fiveStarPath(156, 78, 22, 11.5, -78)}" fill="#c3aee8" stroke="#4a382c" stroke-width="3.5" stroke-linejoin="round"/>` +
      '<circle cx="152" cy="74" r="3.2" fill="#fffdf8" fill-opacity="0.85"/>' +
      // 左下清新薄荷小四芒星 (#8ecfc0)
      `<path d="${sparklePath(68, 152, 19, 21)}" fill="#8ecfc0" stroke="#4a382c" stroke-width="3.3" stroke-linejoin="round"/>` +
      // 漂浮闪烁糖果圆点与迷你十字星光
      '<circle cx="72" cy="64" r="7.5" fill="#f6b8ae" stroke="#4a382c" stroke-width="3"/>' +
      '<circle cx="182" cy="114" r="6.8" fill="#ffd88a" stroke="#4a382c" stroke-width="2.8"/>' +
      '<circle cx="118" cy="166" r="6.2" fill="#f6b8ae" stroke="#4a382c" stroke-width="2.8"/>' +
      '<path d="M126 60V70M121 65H131" stroke="#4a382c" stroke-width="2.8" stroke-linecap="round"/>',
  },
]

const svgDataUrlById = new Map<string, string>()

export const BUILTIN_STICKERS: StickerMeta[] = SPECS.map((spec, index) => {
  const imgId = `${BUILTIN_PREFIX}${spec.slug}`
  const svg = buildStickerSvg(spec.sil, spec.art, spec.defs)
  svgDataUrlById.set(imgId, `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`)
  return {
    imgId,
    w: 240,
    h: 240,
    label: spec.label,
    category: spec.category,
    builtin: true,
    decorative: true,
    decoGroup: spec.decoGroup,
    decoHint: spec.decoHint,
    defaultSize: spec.defaultSize,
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
