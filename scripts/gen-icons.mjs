// 由 SVG 生成 PWA / iOS / Android 图标
import sharp from 'sharp'
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public/icons')
mkdirSync(outDir, { recursive: true })

// pad: 图案四周留白比例（maskable 图标需要更大的安全区）
const svg = (pad, round) => {
  const s = 512
  const inner = s * (1 - pad * 2)
  const k = inner / 400
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  <rect width="${s}" height="${s}" rx="${round ? 112 : 0}" fill="#f6c9a8"/>
  <g transform="translate(${s * pad} ${s * pad}) scale(${k})">
    <g transform="rotate(-6 200 200)">
      <rect x="70" y="50" width="260" height="310" rx="22" fill="#fffaf2"/>
      <rect x="70" y="50" width="44" height="310" rx="22" fill="#e58f6b"/>
      <rect x="92" y="50" width="22" height="310" fill="#e58f6b"/>
      <g stroke="#ead9c4" stroke-width="6" stroke-linecap="round">
        <line x1="140" y1="250" x2="300" y2="250"/>
        <line x1="140" y1="285" x2="300" y2="285"/>
        <line x1="140" y1="320" x2="250" y2="320"/>
      </g>
      <g transform="translate(215 150) rotate(8)">
        <circle r="62" fill="#fff" stroke="#f0e2d0" stroke-width="4"/>
        <circle r="48" fill="#ffd66b"/>
        <circle cx="-17" cy="-8" r="6" fill="#6b4a3a"/>
        <circle cx="17" cy="-8" r="6" fill="#6b4a3a"/>
        <path d="M-20 12 Q0 32 20 12" fill="none" stroke="#6b4a3a" stroke-width="6" stroke-linecap="round"/>
        <circle cx="-30" cy="8" r="7" fill="#ff9d8a" opacity=".8"/>
        <circle cx="30" cy="8" r="7" fill="#ff9d8a" opacity=".8"/>
      </g>
      <rect x="235" y="36" width="92" height="30" rx="3" fill="#9fd3c7" opacity=".9" transform="rotate(14 281 51)"/>
    </g>
  </g>
</svg>`
}

const jobs = [
  ['icon-192.png', 192, svg(0.06, true)],
  ['icon-512.png', 512, svg(0.06, true)],
  ['icon-maskable-512.png', 512, svg(0.16, false)],
  ['apple-touch-icon.png', 180, svg(0.08, false)],
  ['favicon-64.png', 64, svg(0.04, true)],
]
for (const [name, size, src] of jobs) {
  await sharp(Buffer.from(src)).resize(size, size).png().toFile(join(outDir, name))
  console.log('[icons]', name)
}

// ---------- Android（Capacitor 工程存在时才生成） ----------
const res = join(outDir, '../../android/app/src/main/res')
if (existsSync(res)) {
  // 自适应图标的前景层：透明底，图案放在中间 2/3 的安全区内
  const foreground = svg(0.24, false).replace(/<rect width="512" height="512"[^>]*\/>/, '')
  const circle = (size) =>
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`)
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
  for (const [name, k] of Object.entries(densities)) {
    const dir = join(res, `mipmap-${name}`)
    const s = Math.round(48 * k)
    await sharp(Buffer.from(svg(0.06, true))).resize(s, s).png().toFile(join(dir, 'ic_launcher.png'))
    await sharp(Buffer.from(svg(0.1, false)))
      .resize(s, s)
      .composite([{ input: circle(s), blend: 'dest-in' }])
      .png()
      .toFile(join(dir, 'ic_launcher_round.png'))
    const f = Math.round(108 * k)
    await sharp(Buffer.from(foreground)).resize(f, f).png().toFile(join(dir, 'ic_launcher_foreground.png'))
  }
  writeFileSync(
    join(res, 'values/ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#F6C9A8</color>\n</resources>\n`,
  )

  // 启动图：纸张底色 + 居中的图标
  for (const d of readdirSync(res).filter((n) => n.startsWith('drawable'))) {
    const file = join(res, d, 'splash.png')
    if (!existsSync(file)) continue
    const { width, height } = await sharp(file).metadata()
    const logo = Math.round(Math.min(width, height) * 0.3)
    await sharp({ create: { width, height, channels: 3, background: '#fbf3e8' } })
      .composite([{ input: await sharp(Buffer.from(svg(0.06, true))).resize(logo, logo).png().toBuffer() }])
      .png()
      .toFile(file + '.tmp')
    renameSync(file + '.tmp', file)
  }
  console.log('[icons] android launcher icons + splash ✓')
}
