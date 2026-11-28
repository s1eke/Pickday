// 由品牌母版图 (src/assets/brand-logo.png) 生成 Web / PWA / Favicon / iOS / Android 全套图标与启动图
import sharp from 'sharp'
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const masterPath = join(rootDir, 'src/assets/brand-logo.png')
const assetsDir = join(rootDir, 'src/assets')
const outDir = join(rootDir, 'public/icons')
mkdirSync(outDir, { recursive: true })

// 与 #18 油画棒奶油水彩纸底色精确匹配的背景色
const PAPER_BG_HEX = '#FCEEC7'
const PAPER_BG_RGB = { r: 252, g: 238, b: 199 }

function roundedMaskSvg(size, rx) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${rx}" fill="#ffffff"/></svg>`,
  )
}

function circleMaskSvg(size) {
  const half = size / 2
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${half}" cy="${half}" r="${half}" fill="#ffffff"/></svg>`,
  )
}

function innerRimSvg(size, rx) {
  const sw = Math.max(1.5, size * 0.006)
  const inset = sw / 2
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" fill="none"><rect x="${inset}" y="${inset}" width="${size - sw}" height="${size - sw}" rx="${Math.max(0, rx - inset)}" stroke="#d9c49e" stroke-opacity="0.45" stroke-width="${sw}"/></svg>`,
  )
}

/**
 * 从四边 BFS 泛洪剥离奶油纸底色，保留油画棒笔触与内部亮黄花瓣完整无损，并做柔和羽化
 */
async function extractForegroundPng() {
  const { data, info } = await sharp(masterPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h } = info
  const total = w * h
  const out = Buffer.from(data)

  const bgDist = (idx) => {
    const o = idx * 4
    const dr = data[o] - PAPER_BG_RGB.r
    const dg = data[o + 1] - PAPER_BG_RGB.g
    const db = data[o + 2] - PAPER_BG_RGB.b
    return Math.sqrt(dr * dr + dg * dg + db * db)
  }

  // 泛洪条件：接近奶油纸色且蓝色通道高（油画棒亮黄花瓣 B 通道显著更低，绝不被误伤）
  const isPaperPixel = (idx) => {
    const o = idx * 4
    const b = data[o + 2]
    const dist = bgDist(idx)
    return dist < 44 && b > 170
  }

  const bgMask = new Uint8Array(total)
  const queue = new Int32Array(total)
  let head = 0
  let tail = 0

  const seed = (x, y) => {
    const idx = y * w + x
    if (bgMask[idx] || !isPaperPixel(idx)) return
    bgMask[idx] = 1
    queue[tail++] = idx
  }

  for (let x = 0; x < w; x++) {
    seed(x, 0)
    seed(x, h - 1)
  }
  for (let y = 1; y < h - 1; y++) {
    seed(0, y)
    seed(w - 1, y)
  }

  while (head < tail) {
    const cur = queue[head++]
    const x = cur % w
    const y = (cur - x) / w
    if (x > 0) seed(x - 1, y)
    if (x + 1 < w) seed(x + 1, y)
    if (y > 0) seed(x, y - 1)
    if (y + 1 < h) seed(x, y + 1)
  }

  // 清除背景 alpha，并对紧邻背景的 2px 边缘做色差平滑羽化
  for (let i = 0; i < total; i++) {
    if (bgMask[i]) {
      out[i * 4 + 3] = 0
    }
  }

  // 1-2px 柔和抗锯齿羽化：如果某前景像素邻域有背景像素，按色距线性平滑 alpha
  for (let pass = 0; pass < 2; pass++) {
    const snapshot = Buffer.from(out)
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x
        if (bgMask[idx]) continue
        const nearBg =
          snapshot[(idx - 1) * 4 + 3] === 0 ||
          snapshot[(idx + 1) * 4 + 3] === 0 ||
          snapshot[(idx - w) * 4 + 3] === 0 ||
          snapshot[(idx + w) * 4 + 3] === 0
        if (!nearBg) continue
        const d = bgDist(idx)
        const alpha = Math.max(0, Math.min(255, Math.round(((d - 22) / 48) * 255)))
        out[idx * 4 + 3] = Math.min(out[idx * 4 + 3], alpha)
      }
    }
  }

  // 自动裁剪紧致边界并居中留白回 1024x1024 正方形，保证视觉重心精准居中
  const trimmed = await sharp(out, { raw: { width: w, height: h, channels: 4 } })
    .trim({ threshold: 10 })
    .png()
    .toBuffer({ resolveWithObject: true })

  const maxSide = Math.max(trimmed.info.width, trimmed.info.height)
  const targetInner = 860
  const scale = targetInner / maxSide
  const rw = Math.round(trimmed.info.width * scale)
  const rh = Math.round(trimmed.info.height * scale)

  const resizedFg = await sharp(trimmed.data).resize(rw, rh, { kernel: 'lanczos3' }).png().toBuffer()
  return sharp({
    create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: resizedFg, gravity: 'center' }])
    .png()
    .toBuffer()
}

/**
 * 渲染满画幅（可带边距缩放与圆角裁切）的品牌图标
 */
async function renderBadgePng(size, { pad = 0, round = true, rim = true } = {}) {
  const inner = Math.round(size * (1 - pad * 2))
  let pipeline
  if (pad > 0) {
    // 使用提取好的透明花朵居中叠放在与母版完全一致的奶油纸底色上，杜绝缩放方框接缝
    const fgBuf = await sharp(foregroundMaster).resize(inner, inner, { kernel: 'lanczos3' }).png().toBuffer()
    pipeline = sharp({
      create: { width: size, height: size, channels: 4, background: PAPER_BG_HEX },
    }).composite([{ input: fgBuf, gravity: 'center' }])
  } else {
    pipeline = sharp(masterPath).resize(size, size, { fit: 'cover', kernel: 'lanczos3' }).ensureAlpha()
  }

  if (round) {
    const rx = Math.round(size * 0.226)
    const layers = [{ input: roundedMaskSvg(size, rx), blend: 'dest-in' }]
    if (rim) layers.push({ input: innerRimSvg(size, rx), blend: 'over' })
    const base = await pipeline.png().toBuffer()
    return sharp(base).composite(layers).png()
  }

  return pipeline.png()
}

const foregroundMaster = await extractForegroundPng()

// 1. 生成前端 AppLogo 使用的轻量高质 WebP（内联打包进应用，离线零请求）
const badge256 = await (await renderBadgePng(256, { pad: 0, round: true, rim: true })).toBuffer()
await sharp(badge256).webp({ quality: 92 }).toFile(join(assetsDir, 'logo-badge.webp'))
await sharp(foregroundMaster).resize(256, 256, { kernel: 'lanczos3' }).webp({ quality: 92 }).toFile(join(assetsDir, 'logo-mark.webp'))
console.log('[icons] src/assets/logo-badge.webp & logo-mark.webp')

// 2. 写入矢量外壳包裹高清圆角图的 favicon.svg（保证浏览器标签页与新品牌完全一致）
const fav128B64 = (await (await renderBadgePng(128, { pad: 0, round: true, rim: true })).toBuffer()).toString('base64')
const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <image href="data:image/png;base64,${fav128B64}" width="128" height="128"/>
</svg>\n`
writeFileSync(join(outDir, 'favicon.svg'), faviconSvg)
console.log('[icons] favicon.svg')

// 3. 生成 PWA / iOS / Favicon PNG
const jobs = [
  ['icon-192.png', 192, { pad: 0, round: true, rim: true }],
  ['icon-512.png', 512, { pad: 0, round: true, rim: true }],
  ['icon-maskable-512.png', 512, { pad: 0.14, round: false, rim: false }],
  ['apple-touch-icon.png', 180, { pad: 0.03, round: false, rim: false }],
  ['favicon-64.png', 64, { pad: 0, round: true, rim: true }],
]
for (const [name, size, opts] of jobs) {
  await (await renderBadgePng(size, opts)).toFile(join(outDir, name))
  console.log('[icons]', name)
}

// 4. Android（Capacitor 工程存在时生成全密度 Launcher 与 Splash 启动图）
const res = join(rootDir, 'android/app/src/main/res')
if (existsSync(res)) {
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
  for (const [name, k] of Object.entries(densities)) {
    const dir = join(res, `mipmap-${name}`)
    const s = Math.round(48 * k)
    await (await renderBadgePng(s, { pad: 0, round: true, rim: true })).toFile(join(dir, 'ic_launcher.png'))

    const roundBase = await (await renderBadgePng(s, { pad: 0.06, round: false, rim: false })).toBuffer()
    await sharp(roundBase)
      .composite([{ input: circleMaskSvg(s), blend: 'dest-in' }])
      .png()
      .toFile(join(dir, 'ic_launcher_round.png'))

    // Adaptive Icon 前景层：108dp 画布，图案置于中心 ~66% 安全区内
    const f = Math.round(108 * k)
    const fgInner = Math.round(f * 0.66)
    const fgResized = await sharp(foregroundMaster).resize(fgInner, fgInner, { kernel: 'lanczos3' }).png().toBuffer()
    await sharp({
      create: { width: f, height: f, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([{ input: fgResized, gravity: 'center' }])
      .png()
      .toFile(join(dir, 'ic_launcher_foreground.png'))
  }

  writeFileSync(
    join(res, 'values/ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${PAPER_BG_HEX}</color>\n</resources>\n`,
  )

  // 启动图：暖白纸张底色 + 居中带微阴影的圆角品牌图标
  for (const d of readdirSync(res).filter((n) => n.startsWith('drawable'))) {
    const file = join(res, d, 'splash.png')
    if (!existsSync(file)) continue
    const { width, height } = await sharp(file).metadata()
    const logoSize = Math.round(Math.min(width, height) * 0.28)
    const logoBuf = await (await renderBadgePng(logoSize, { pad: 0, round: true, rim: true })).toBuffer()
    const shPad = Math.round(logoSize * 0.14)
    const shW = logoSize + shPad * 2
    const shadowSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${shW}" height="${shW}">
      <defs><filter id="s" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${Math.max(4, Math.round(logoSize * 0.045))}"/></filter></defs>
      <rect x="${shPad}" y="${shPad + Math.round(logoSize * 0.03)}" width="${logoSize}" height="${logoSize}" rx="${Math.round(logoSize * 0.226)}" fill="rgba(110,72,38,0.16)" filter="url(#s)"/>
    </svg>`)

    await sharp({ create: { width, height, channels: 4, background: '#fbf3e8' } })
      .composite([{ input: shadowSvg }, { input: logoBuf }])
      .flatten({ background: '#fbf3e8' })
      .png()
      .toFile(file + '.tmp')
    renameSync(file + '.tmp', file)
  }
  console.log('[icons] android launcher icons + splash done')
}
