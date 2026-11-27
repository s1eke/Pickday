// 生成本地 Android Release 签名密钥（PKCS12 .jks）与 android/keystore.properties
// 两个文件均已被 .gitignore 忽略，绝不会提交到 Git 仓库。
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { printToolchainGuidance, resolveToolchain } from './toolchain.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const androidDir = join(root, 'android')
const keystoreFile = join(androidDir, 'pickday-release.jks')
const propsFile = join(androidDir, 'keystore.properties')
const isWin = process.platform === 'win32'
const force = process.argv.includes('--force')

if ((existsSync(keystoreFile) || existsSync(propsFile)) && !force) {
  console.log('[SKIP] 已检测到本地签名配置：')
  if (existsSync(keystoreFile)) console.log(`  - ${keystoreFile}`)
  if (existsSync(propsFile)) console.log(`  - ${propsFile}`)
  console.log('为防止覆盖已有发布证书（会导致无法覆盖安装旧版），已中止生成。')
  console.log('如确需重新生成，请显式传入 --force。')
  process.exit(0)
}

const tc = resolveToolchain()
if (!tc.javaHome) {
  printToolchainGuidance(tc, process.stderr)
  process.exit(1)
}

const keytool = join(tc.javaHome, 'bin', isWin ? 'keytool.exe' : 'keytool')
if (!existsSync(keytool)) {
  console.error(`[FAIL] 未找到 keytool：${keytool}`)
  process.exit(1)
}

const alias = process.env.PICKDAY_KEY_ALIAS?.trim() || 'pickday'
const password = process.env.PICKDAY_STORE_PASSWORD?.trim() || randomBytes(24).toString('base64url')
const dname =
  process.env.PICKDAY_KEY_DNAME?.trim() ||
  'CN=Pickday, OU=Pickday, O=Pickday, L=Shanghai, ST=Shanghai, C=CN'

const genArgs = [
  '-genkeypair',
  '-v',
  '-storetype', 'PKCS12',
  '-keystore', keystoreFile,
  '-alias', alias,
  '-keyalg', 'RSA',
  '-keysize', '4096',
  '-sigalg', 'SHA256withRSA',
  '-validity', '10000',
  '-storepass', password,
  '-keypass', password,
  '-dname', dname,
]

const gen = spawnSync(keytool, genArgs, {
  cwd: androidDir,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
})

if (gen.status !== 0) {
  console.error('[FAIL] keytool 生成签名证书失败：')
  if (gen.stderr) console.error(gen.stderr.trim())
  if (gen.stdout) console.error(gen.stdout.trim())
  process.exit(gen.status ?? 1)
}

const propsContent = [
  '# Android Release 签名配置（已加入 .gitignore，切勿提交到 Git）',
  '# storeFile 相对 android/ 目录解析，也可填写绝对路径',
  'storeFile=pickday-release.jks',
  `storePassword=${password}`,
  `keyAlias=${alias}`,
  `keyPassword=${password}`,
  '',
].join('\n')

writeFileSync(propsFile, propsContent, { encoding: 'utf8', mode: 0o600 })
if (!isWin) {
  chmodSync(keystoreFile, 0o600)
  chmodSync(propsFile, 0o600)
}

const list = spawnSync(
  keytool,
  ['-list', '-v', '-keystore', keystoreFile, '-storepass', password, '-alias', alias],
  { cwd: androidDir, encoding: 'utf8' },
)
const sha256Match = (list.stdout || '').match(/SHA256:\s*([0-9A-F:]+)/i)

console.log('[OK] 已生成 Android Release 签名配置：')
console.log(`  Keystore   : ${keystoreFile}`)
console.log(`  Properties : ${propsFile}`)
console.log(`  Alias      : ${alias}`)
if (sha256Match) {
  console.log(`  SHA-256    : ${sha256Match[1]}`)
}
console.log('')
console.log('⚠️  请务必离线妥善备份这两个文件；不要提交到 Git，也不要丢失（换证书将无法原地升级已安装的应用）。')
