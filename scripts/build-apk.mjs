// 一键构建 APK：打包网页 -> cap sync -> gradle assembleRelease / assembleDebug -> 复制到 release/
// 默认构建正式签名 Release 包；传入 --debug 可构建调试包。
// 通过 scripts/toolchain.mjs 按跨平台统一约定自动探测 JDK 21 与 Android SDK。
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  formatSdkDirForLocalProperties,
  printToolchainGuidance,
  resolveToolchain,
} from './toolchain.mjs'
import { resolveVersion } from './version.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const androidDir = join(root, 'android')
const isWin = process.platform === 'win32'

const args = new Set(process.argv.slice(2))
const isDebug = args.has('--debug')
const buildType = isDebug ? 'debug' : 'release'

function run(cmd, cmdArgs, cwd, env) {
  console.log(`\n>> ${cmd} ${cmdArgs.join(' ')}`)
  const r = spawnSync(cmd, cmdArgs, { cwd, env, stdio: 'inherit', shell: isWin })
  if (r.status !== 0) process.exit(r.status ?? 1)
}

function hasReleaseSigningConfig() {
  const propsFile = join(androidDir, 'keystore.properties')
  if (existsSync(propsFile)) return true
  return Boolean(
    process.env.PICKDAY_KEYSTORE_PATH &&
      process.env.PICKDAY_STORE_PASSWORD &&
      process.env.PICKDAY_KEY_ALIAS &&
      process.env.PICKDAY_KEY_PASSWORD,
  )
}

function findApksigner(sdkDir) {
  const btDir = join(sdkDir, 'build-tools')
  if (!existsSync(btDir)) return null
  const versions = readdirSync(btDir)
    .filter((name) => !name.startsWith('.'))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  for (const ver of versions) {
    const candidate = join(btDir, ver, isWin ? 'apksigner.bat' : 'apksigner')
    if (existsSync(candidate)) return candidate
  }
  return null
}

if (!isDebug && !hasReleaseSigningConfig()) {
  console.error('[FAIL] 未找到 Android Release 签名配置（android/keystore.properties 或 PICKDAY_* 环境变量）。')
  console.error('请先运行：npm run keystore:init  生成本地签名密钥；')
  console.error('或运行：  npm run apk:debug      构建调试包。')
  process.exit(1)
}

const ver = resolveVersion()
const tc = resolveToolchain()
if (!tc.javaHome || !tc.sdkDir) {
  printToolchainGuidance(tc, process.stderr)
  process.exit(1)
}

const env = {
  ...process.env,
  JAVA_HOME: tc.javaHome,
  ANDROID_HOME: tc.sdkDir,
  ANDROID_SDK_ROOT: tc.sdkDir,
  PATH: `${join(tc.javaHome, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
}

writeFileSync(
  join(androidDir, 'local.properties'),
  `sdk.dir=${formatSdkDirForLocalProperties(tc.sdkDir)}\n`,
)

console.log(
  [
    `BUILD_TYPE=${buildType}`,
    `VERSION=${ver.fullVersion} (versionCode=${ver.versionCode})`,
    `JAVA_HOME=${tc.javaHome} [${tc.javaSource}]`,
    `ANDROID_HOME=${tc.sdkDir} [${tc.sdkSource}]`,
  ].join('\n'),
)

const npm = isWin ? 'npm.cmd' : 'npm'
const npx = isWin ? 'npx.cmd' : 'npx'
const gradleTask = isDebug ? 'assembleDebug' : 'assembleRelease'

run(npm, ['run', 'build'], root, env)
run(npx, ['cap', 'sync', 'android'], root, env)
run(isWin ? 'gradlew.bat' : './gradlew', [gradleTask], androidDir, env)

const out = isDebug
  ? join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
  : join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')

if (!existsSync(out)) {
  console.error(`[FAIL] 未找到预期 APK 产物：${out}`)
  process.exit(1)
}

const dest = join(root, 'release', isDebug ? 'pickday-debug.apk' : 'pickday-release.apk')
mkdirSync(dirname(dest), { recursive: true })
copyFileSync(out, dest)

const sizeMb = (statSync(dest).size / (1024 * 1024)).toFixed(2)
console.log(`\n[OK] ${buildType.toUpperCase()} APK 已生成 (${ver.fullVersion}, ${sizeMb} MB)：${dest}`)

if (!isDebug) {
  const apksigner = findApksigner(tc.sdkDir)
  if (apksigner) {
    const verify = spawnSync(apksigner, ['verify', '--verbose', '--print-certs', dest], {
      cwd: root,
      env,
      encoding: 'utf8',
      shell: isWin,
    })
    if (verify.status !== 0) {
      console.error('[FAIL] APK 签名校验失败：')
      if (verify.stderr) console.error(verify.stderr.trim())
      process.exit(verify.status ?? 1)
    }
    const sha256Line = (verify.stdout || '')
      .split(/\r?\n/)
      .find((line) => line.includes('certificate SHA-256 digest:'))
    const schemes = (verify.stdout || '')
      .split(/\r?\n/)
      .filter((line) => /Verified using v\d+ scheme/.test(line))
      .map((line) => line.trim())
    console.log('[OK] 签名校验通过：')
    for (const s of schemes) console.log(`  ${s}`)
    if (sha256Line) console.log(`  ${sha256Line.trim()}`)
  }
}
