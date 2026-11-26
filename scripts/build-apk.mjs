// 一键构建 APK：打包网页 → cap sync → gradle assembleDebug → 复制到 release/
// 自动查找 JDK 和 Android SDK，无需手动设置环境变量。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const androidDir = join(root, 'android')
const isWin = process.platform === 'win32'
const toolchains = ['pickday-toolchain', 'xiaorizi-toolchain'].map((n) =>
  join(homedir(), '.local', 'share', n),
)

function findJavaHome() {
  const javaBin = isWin ? 'java.exe' : 'java'
  const candidates = [process.env.JAVA_HOME, ...toolchains.map((t) => join(t, 'jdk'))]
  for (const c of candidates) if (c && existsSync(join(c, 'bin', javaBin))) return c
  return null // 退回 PATH 里的 java
}

function findAndroidSdk() {
  const lp = join(androidDir, 'local.properties')
  const fromLocal = existsSync(lp)
    ? readFileSync(lp, 'utf8').match(/^sdk\.dir=(.+)$/m)?.[1]?.trim()
    : undefined
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    fromLocal,
    ...toolchains.map((t) => join(t, 'android-sdk')),
    join(homedir(), 'Android', 'Sdk'),
  ]
  return candidates.find((c) => c && existsSync(c)) ?? null
}

function run(cmd, args, cwd, env) {
  console.log(`\n▶ ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit', shell: isWin })
  if (r.status !== 0) process.exit(r.status ?? 1)
}

const env = { ...process.env }
const javaHome = findJavaHome()
if (javaHome) {
  env.JAVA_HOME = javaHome
  env.PATH = `${join(javaHome, 'bin')}${isWin ? ';' : ':'}${env.PATH}`
} else if (spawnSync('java', ['-version']).status !== 0) {
  console.error('✗ 找不到 JDK 21：请设置 JAVA_HOME，或把 JDK 放到 ~/.local/share/pickday-toolchain/jdk')
  process.exit(1)
}
const sdk = findAndroidSdk()
if (!sdk) {
  console.error('✗ 找不到 Android SDK：请设置 ANDROID_HOME，或放到 ~/.local/share/pickday-toolchain/android-sdk')
  process.exit(1)
}
env.ANDROID_HOME = sdk
writeFileSync(join(androidDir, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\')}\n`)
console.log(`JAVA_HOME=${javaHome ?? '(PATH)'}\nANDROID_HOME=${sdk}`)

const npm = isWin ? 'npm.cmd' : 'npm'
const npx = isWin ? 'npx.cmd' : 'npx'
run(npm, ['run', 'build'], root, env)
run(npx, ['cap', 'sync', 'android'], root, env)
run(isWin ? 'gradlew.bat' : './gradlew', ['assembleDebug'], androidDir, env)

const out = join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const dest = join(root, 'release', 'pickday-debug.apk')
mkdirSync(dirname(dest), { recursive: true })
copyFileSync(out, dest)
console.log(`\n✓ APK 已生成：${dest}`)
