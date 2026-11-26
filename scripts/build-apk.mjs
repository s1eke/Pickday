// 一键构建 APK：打包网页 -> cap sync -> gradle assembleDebug -> 复制到 release/
// 通过 scripts/toolchain.mjs 按跨平台统一约定自动探测 JDK 21 与 Android SDK。
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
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

function run(cmd, args, cwd, env) {
  console.log(`\n>> ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit', shell: isWin })
  if (r.status !== 0) process.exit(r.status ?? 1)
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
    `VERSION=${ver.fullVersion} (versionCode=${ver.versionCode})`,
    `JAVA_HOME=${tc.javaHome} [${tc.javaSource}]`,
    `ANDROID_HOME=${tc.sdkDir} [${tc.sdkSource}]`,
  ].join('\n'),
)

const npm = isWin ? 'npm.cmd' : 'npm'
const npx = isWin ? 'npx.cmd' : 'npx'
run(npm, ['run', 'build'], root, env)
run(npx, ['cap', 'sync', 'android'], root, env)
run(isWin ? 'gradlew.bat' : './gradlew', ['assembleDebug'], androidDir, env)

const out = join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const dest = join(root, 'release', 'pickday-debug.apk')
mkdirSync(dirname(dest), { recursive: true })
copyFileSync(out, dest)
console.log(`\n[OK] APK 已生成 (${ver.fullVersion})：${dest}`)
