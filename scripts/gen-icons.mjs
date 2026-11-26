// 由品牌 SVG 生成 PWA / Favicon / iOS / Android 启动图标与启动图
import sharp from 'sharp'
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public/icons')
mkdirSync(outDir, { recursive: true })

/**
 * 生成「拾光 (Pickday)」品牌图标 SVG
 * @param {object} opts
 * @param {number} opts.pad 图案四周留白比例（maskable 与 adaptive foreground 需要更大安全区）
 * @param {boolean} opts.round 是否裁成圆角方标（badge）
 * @param {boolean} opts.transparent 是否透明背景（用于 Android 自适应图标前景层）
 */
const buildLogoSvg = ({ pad = 0.055, round = true, transparent = false } = {}) => {
  const s = 512
  const scale = ((s * (1 - pad * 2)) / 400).toFixed(5)
  const offsetX = (s * pad + s * 0.008).toFixed(3)
  const offsetY = (s * pad).toFixed(3)
  const rx = round ? 116 : 0

  const bgDefs = transparent
    ? ''
    : `
    <linearGradient id="pd-bg" x1="36" y1="24" x2="476" y2="488" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#f9d6b8"/>
      <stop offset="48%" stop-color="#f0b189"/>
      <stop offset="100%" stop-color="#e58f6b"/>
    </linearGradient>
    <radialGradient id="pd-glow" cx="148" cy="108" r="310" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fff7eb" stop-opacity="0.52"/>
      <stop offset="55%" stop-color="#fde2c6" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#e58f6b" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="pd-rim" x1="32" y1="24" x2="480" y2="488" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fffaf2" stop-opacity="0.7"/>
      <stop offset="45%" stop-color="#fff3e4" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#b85635" stop-opacity="0.24"/>
    </linearGradient>`

  const bgLayer = transparent
    ? ''
    : `
  <rect width="512" height="512" rx="${rx}" fill="url(#pd-bg)"/>
  <rect width="512" height="512" rx="${rx}" fill="url(#pd-glow)"/>${
    round ? '\n  <rect x="3" y="3" width="506" height="506" rx="113" stroke="url(#pd-rim)" stroke-width="6"/>' : ''
  }`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" fill="none">
  <defs>${bgDefs}
    <linearGradient id="pd-page" x1="60" y1="46" x2="318" y2="362" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fffdf9"/>
      <stop offset="65%" stop-color="#fffaf2"/>
      <stop offset="100%" stop-color="#f8ecdc"/>
    </linearGradient>
    <linearGradient id="pd-spine" x1="58" y1="46" x2="108" y2="362" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#df7e59"/>
      <stop offset="55%" stop-color="#d4724e"/>
      <stop offset="100%" stop-color="#bf5e3b"/>
    </linearGradient>
    <linearGradient id="pd-sky" x1="222" y1="84" x2="222" y2="220" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffca70"/>
      <stop offset="55%" stop-color="#ffe19c"/>
      <stop offset="100%" stop-color="#fff3d1"/>
    </linearGradient>
    <radialGradient id="pd-halo" cx="222" cy="133" r="56" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fffdf2" stop-opacity="0.92"/>
      <stop offset="42%" stop-color="#ffe58f" stop-opacity="0.5"/>
      <stop offset="100%" stop-color="#ffb84d" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="pd-glint" cx="348" cy="118" r="24" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fff9e3" stop-opacity="0.65"/>
      <stop offset="55%" stop-color="#ffe79e" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#ffca63" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="pd-star" x1="200" y1="92" x2="244" y2="174" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fffef7"/>
      <stop offset="45%" stop-color="#ffe484"/>
      <stop offset="100%" stop-color="#f5a52e"/>
    </linearGradient>
    <linearGradient id="pd-mint" x1="185" y1="172" x2="195" y2="226" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#a6dccf"/>
      <stop offset="100%" stop-color="#74b8a6"/>
    </linearGradient>
    <linearGradient id="pd-terra" x1="250" y1="176" x2="250" y2="228" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ee9a74"/>
      <stop offset="100%" stop-color="#cf6844"/>
    </linearGradient>
    <clipPath id="pd-photo">
      <rect x="148" y="85" width="148" height="138" rx="14"/>
    </clipPath>
  </defs>${bgLayer}
  <g transform="translate(${offsetX} ${offsetY}) scale(${scale})">
    <g transform="rotate(-5 189 204)">
      <rect x="64" y="56" width="262" height="316" rx="27" fill="#6b2e15" fill-opacity="0.16"/>
      <rect x="61" y="51" width="262" height="316" rx="26" fill="#6b2e15" fill-opacity="0.1"/>
      <rect x="63" y="50" width="262" height="316" rx="26" fill="#efe0cc" stroke="#dfc9b0" stroke-width="1.5"/>
      <rect x="58" y="46" width="262" height="316" rx="26" fill="url(#pd-page)" stroke="#e7d4be" stroke-width="2"/>
      <path d="M 84 46 H 106 V 362 H 84 A 26 26 0 0 1 58 336 V 72 A 26 26 0 0 1 84 46 Z" fill="url(#pd-spine)"/>
      <line x1="106" y1="47" x2="106" y2="361" stroke="#b95835" stroke-opacity="0.38" stroke-width="2.5"/>
      <path d="M 84 49 A 23 23 0 0 0 61 72 V 336 A 23 23 0 0 0 84 359" stroke="#f7b394" stroke-opacity="0.35" stroke-width="2"/>
      <g>
        <circle cx="82" cy="88" r="3.8" fill="#9e4324" fill-opacity="0.55"/>
        <circle cx="82" cy="120" r="3.8" fill="#9e4324" fill-opacity="0.55"/>
        <line x1="82" y1="88" x2="82" y2="120" stroke="#fff4e6" stroke-width="5.5" stroke-linecap="round"/>
        <circle cx="82" cy="154" r="3.8" fill="#9e4324" fill-opacity="0.55"/>
        <circle cx="82" cy="186" r="3.8" fill="#9e4324" fill-opacity="0.55"/>
        <line x1="82" y1="154" x2="82" y2="186" stroke="#fff4e6" stroke-width="5.5" stroke-linecap="round"/>
        <circle cx="82" cy="220" r="3.8" fill="#9e4324" fill-opacity="0.55"/>
        <circle cx="82" cy="252" r="3.8" fill="#9e4324" fill-opacity="0.55"/>
        <line x1="82" y1="220" x2="82" y2="252" stroke="#fff4e6" stroke-width="5.5" stroke-linecap="round"/>
        <circle cx="82" cy="286" r="3.8" fill="#9e4324" fill-opacity="0.55"/>
        <circle cx="82" cy="318" r="3.8" fill="#9e4324" fill-opacity="0.55"/>
        <line x1="82" y1="286" x2="82" y2="318" stroke="#fff4e6" stroke-width="5.5" stroke-linecap="round"/>
      </g>
      <g stroke="#e8d6c0" stroke-width="7" stroke-linecap="round">
        <line x1="130" y1="286" x2="292" y2="286"/>
        <line x1="130" y1="313" x2="292" y2="313"/>
        <line x1="130" y1="340" x2="232" y2="340"/>
      </g>
      <circle cx="250" cy="340" r="4.2" fill="#e58f6b" fill-opacity="0.72"/>
    </g>
    <g transform="rotate(7 222 162)">
      <rect x="134" y="75" width="184" height="190" rx="25" fill="#6b2e15" fill-opacity="0.14"/>
      <path d="M 152 246 Q 230 250 308 238 Q 308 263 284 265 Q 220 266 152 255 Z" fill="#5a230e" fill-opacity="0.15"/>
      <rect x="130" y="67" width="184" height="190" rx="24" fill="#ffffff" stroke="#ede0cf" stroke-width="1.5"/>
      <g clip-path="url(#pd-photo)">
        <rect x="144" y="82" width="156" height="146" fill="url(#pd-sky)"/>
        <circle cx="222" cy="133" r="56" fill="url(#pd-halo)"/>
        <circle cx="222" cy="133" r="25" fill="#fff3bd" fill-opacity="0.55"/>
        <g stroke="#fff8d9" stroke-width="4.2" stroke-linecap="round" stroke-opacity="0.85">
          <line x1="203" y1="114" x2="241" y2="152"/>
          <line x1="241" y1="114" x2="203" y2="152"/>
        </g>
        <path d="M 142 196 Q 188 166 248 202 L 302 214 V 230 H 142 Z" fill="url(#pd-mint)"/>
        <path d="M 144 196 Q 188 166 248 202" stroke="#d9f5ec" stroke-opacity="0.6" stroke-width="2.5" stroke-linecap="round"/>
        <path d="M 142 216 Q 196 208 232 190 Q 268 172 302 192 V 230 H 142 Z" fill="url(#pd-terra)"/>
        <path d="M 192 210 Q 214 199 232 190 Q 268 172 300 191" stroke="#ffe1a6" stroke-opacity="0.65" stroke-width="2.5" stroke-linecap="round"/>
        <path d="M 222 92 Q 231 124 263 133 Q 231 142 222 174 Q 213 142 181 133 Q 213 124 222 92 Z" fill="url(#pd-star)" stroke="#f09b24" stroke-opacity="0.45" stroke-width="1.5" stroke-linejoin="round"/>
        <path d="M 222 112 Q 226.5 128.5 243 133 Q 226.5 137.5 222 154 Q 217.5 137.5 201 133 Q 217.5 128.5 222 112 Z" fill="#ffffff" fill-opacity="0.95"/>
      </g>
      <rect x="148" y="85" width="148" height="138" rx="14" stroke="#e6d2bc" stroke-opacity="0.55" stroke-width="1.5"/>
      <line x1="200" y1="241" x2="234" y2="241" stroke="#ead6c0" stroke-width="5" stroke-linecap="round"/>
      <circle cx="246" cy="241" r="2.8" fill="#e58f6b" fill-opacity="0.8"/>
    </g>
    <g transform="translate(290 68) rotate(26)">
      <path d="M -46 -11.5 L 46 -11.5 L 43 -4.5 L 48 2.5 L 43 9.5 L 46 16.5 L -46 16.5 L -43 9.5 L -48 2.5 L -43 -4.5 Z" fill="#5c3828" fill-opacity="0.12"/>
      <path d="M -46 -14 L 46 -14 L 43 -7 L 48 0 L 43 7 L 46 14 L -46 14 L -43 7 L -48 0 L -43 -7 Z" fill="#9fd3c7" fill-opacity="0.88" stroke="#7abbb0" stroke-opacity="0.55" stroke-width="1.5" stroke-linejoin="round"/>
      <line x1="-34" y1="-6" x2="34" y2="-6" stroke="#ffffff" stroke-opacity="0.38" stroke-width="2.5" stroke-linecap="round"/>
    </g>
    <g>
      <circle cx="348" cy="118" r="24" fill="url(#pd-glint)"/>
      <path d="M 348 101 Q 351 115 363 118 Q 351 121 348 135 Q 345 121 333 118 Q 345 115 348 101 Z" fill="#fff6d6" stroke="#f2ab3c" stroke-width="1.8" stroke-linejoin="round"/>
      <circle cx="362" cy="97" r="3.8" fill="#ffe8a3" stroke="#f2ab3c" stroke-width="1.2"/>
    </g>
  </g>
</svg>
`
}

const renderPng = (svgSrc, size) =>
  sharp(Buffer.from(svgSrc), { density: 144 }).resize(size, size, { kernel: 'lanczos3' }).png()

// 1. 写入矢量 favicon.svg
const badgeSvg = buildLogoSvg({ pad: 0.055, round: true })
writeFileSync(join(outDir, 'favicon.svg'), badgeSvg)
console.log('[icons] favicon.svg')

// 2. 生成 PWA / iOS / Favicon PNG
const jobs = [
  ['icon-192.png', 192, badgeSvg],
  ['icon-512.png', 512, badgeSvg],
  ['icon-maskable-512.png', 512, buildLogoSvg({ pad: 0.17, round: false })],
  ['apple-touch-icon.png', 180, buildLogoSvg({ pad: 0.065, round: false })],
  ['favicon-64.png', 64, buildLogoSvg({ pad: 0.045, round: true })],
]
for (const [name, size, src] of jobs) {
  await renderPng(src, size).toFile(join(outDir, name))
  console.log('[icons]', name)
}

// 3. Android（Capacitor 工程存在时才生成）
const res = join(outDir, '../../android/app/src/main/res')
if (existsSync(res)) {
  // 自适应图标前景层：透明底，图案置于中间安全区内
  const foregroundSvg = buildLogoSvg({ pad: 0.24, round: false, transparent: true })
  const roundBaseSvg = buildLogoSvg({ pad: 0.095, round: false })
  const circleMask = (size) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#ffffff"/></svg>`,
    )

  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
  for (const [name, k] of Object.entries(densities)) {
    const dir = join(res, `mipmap-${name}`)
    const s = Math.round(48 * k)
    await renderPng(badgeSvg, s).toFile(join(dir, 'ic_launcher.png'))
    await renderPng(roundBaseSvg, s)
      .composite([{ input: circleMask(s), blend: 'dest-in' }])
      .png()
      .toFile(join(dir, 'ic_launcher_round.png'))
    const f = Math.round(108 * k)
    await renderPng(foregroundSvg, f).toFile(join(dir, 'ic_launcher_foreground.png'))
  }

  writeFileSync(
    join(res, 'values/ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#F3C4A0</color>\n</resources>\n`,
  )

  // 启动图：暖白纸张底色 + 居中的圆角图标
  for (const d of readdirSync(res).filter((n) => n.startsWith('drawable'))) {
    const file = join(res, d, 'splash.png')
    if (!existsSync(file)) continue
    const { width, height } = await sharp(file).metadata()
    const logoSize = Math.round(Math.min(width, height) * 0.28)
    const logoBuf = await renderPng(badgeSvg, logoSize).toBuffer()
    await sharp({ create: { width, height, channels: 4, background: '#fbf3e8' } })
      .composite([{ input: logoBuf }])
      .flatten({ background: '#fbf3e8' })
      .png()
      .toFile(file + '.tmp')
    renameSync(file + '.tmp', file)
  }
  console.log('[icons] android launcher icons + splash done')
}
