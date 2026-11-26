// 跨平台构建工具链探测与自检（JDK 21 + Android SDK）
// 统一遵循 .java-version 声明与多平台标准路径，不绑定任何项目私有目录名。
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const androidDir = join(rootDir, 'android')
const isWin = process.platform === 'win32'
const home = homedir()

const SDK_MARKERS = ['platforms', 'build-tools', 'cmdline-tools', 'platform-tools']

function readRequiredJavaMajor() {
  const pinFile = join(rootDir, '.java-version')
  if (!existsSync(pinFile)) return 21
  const raw = readFileSync(pinFile, 'utf8').trim()
  const match = /(\d+)/.exec(raw)
  return match ? Number(match[1]) : 21
}

function extractMajorVersion(versionToken) {
  if (!versionToken) return null
  const clean = versionToken.trim()
  const legacy = /^1\.(\d+)(?:\D|$)/.exec(clean)
  if (legacy) return Number(legacy[1])
  const modern = /^(\d+)(?:\D|$)/.exec(clean)
  if (modern) return Number(modern[1])
  return null
}

function detectJdkDirVersion(jdkDir) {
  const releaseFile = join(jdkDir, 'release')
  if (existsSync(releaseFile)) {
    try {
      const content = readFileSync(releaseFile, 'utf8')
      const m = /^JAVA_VERSION="([^"]+)"/m.exec(content)
      if (m) {
        const major = extractMajorVersion(m[1])
        if (major !== null) return { major, raw: m[1] }
      }
    } catch {
      // Fall back to java -version below
    }
  }

  const javaBin = join(jdkDir, 'bin', isWin ? 'java.exe' : 'java')
  try {
    const r = spawnSync(javaBin, ['-version'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    })
    const combined = `${r.stdout ?? ''}\n${r.stderr ?? ''}`
    const m = /(?:version\s+"([^"]+)"|(?:openjdk|java)\s+(\d[\w.+-]*))/i.exec(combined)
    const token = m?.[1] ?? m?.[2]
    const major = extractMajorVersion(token)
    if (major !== null) return { major, raw: token }
  } catch {
    // Ignore spawn errors
  }
  return null
}

// Validates candidate directory (or macOS <candidate>/Contents/Home) has BOTH java & javac
// and reports its detected major version.
function inspectJdkCandidate(candidateDir) {
  if (!candidateDir) return { valid: false, reason: 'empty path' }
  const trimmed = candidateDir.trim()
  if (!trimmed || !existsSync(trimmed)) {
    return { valid: false, reason: 'directory does not exist' }
  }

  const javaExe = isWin ? 'java.exe' : 'java'
  const javacExe = isWin ? 'javac.exe' : 'javac'
  const layouts = [trimmed, join(trimmed, 'Contents', 'Home')]

  let sawJavaWithoutJavac = false
  for (const dir of layouts) {
    const hasJava = existsSync(join(dir, 'bin', javaExe))
    const hasJavac = existsSync(join(dir, 'bin', javacExe))
    if (hasJava && hasJavac) {
      const ver = detectJdkDirVersion(dir)
      if (!ver) return { valid: false, dir, reason: 'unable to parse Java version' }
      return { valid: true, dir, major: ver.major, version: ver.raw }
    }
    if (hasJava && !hasJavac) sawJavaWithoutJavac = true
  }

  if (sawJavaWithoutJavac) {
    return { valid: false, reason: 'JRE only (missing bin/javac)' }
  }
  return { valid: false, reason: 'missing bin/java and bin/javac' }
}

function expandSubdirsDesc(parentDir) {
  if (!parentDir || !existsSync(parentDir)) return []
  try {
    const entries = readdirSync(parentDir, { withFileTypes: true })
    const dirs = []
    for (const entry of entries) {
      const full = join(parentDir, entry.name)
      try {
        if (entry.isDirectory() || (entry.isSymbolicLink() && statSync(full).isDirectory())) {
          dirs.push({ name: entry.name, path: full })
        }
      } catch {
        // Ignore broken symlinks
      }
    }
    dirs.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: 'base' }))
    return dirs.map((d) => d.path)
  } catch {
    return []
  }
}

function resolveJavaHome(javaMajor, { logNotes = true } = {}) {
  const jdkEnvName = `JDK${javaMajor}_HOME`

  // Tier 1: Explicit environment variables (JDK21_HOME, JAVA_HOME)
  for (const envName of [jdkEnvName, 'JAVA_HOME']) {
    const val = process.env[envName]?.trim()
    if (!val) continue
    const info = inspectJdkCandidate(val)
    if (info.valid && info.major === javaMajor) {
      return { javaHome: info.dir, javaSource: `env:${envName}` }
    }
    if (logNotes) {
      const detail = info.valid
        ? `Java ${info.version} (major ${info.major})`
        : info.reason
      process.stderr.write(
        `[toolchain] Note: ${envName} (${val}) is ${detail}, not JDK ${javaMajor}; continuing search...\n`,
      )
    }
  }

  // Tier 2: Version managers & project-agnostic user shared directories
  const tier2 = []
  const pushAll = (paths, label) => {
    for (const p of paths) if (p) tier2.push({ path: p, source: label })
  }

  // mise
  if (process.env.XDG_DATA_HOME) {
    pushAll(
      expandSubdirsDesc(join(process.env.XDG_DATA_HOME, 'mise', 'installs', 'java')),
      '$XDG_DATA_HOME/mise/installs/java/*',
    )
  }
  pushAll(
    expandSubdirsDesc(join(home, '.local', 'share', 'mise', 'installs', 'java')),
    '~/.local/share/mise/installs/java/*',
  )
  if (process.env.LOCALAPPDATA) {
    pushAll(
      expandSubdirsDesc(join(process.env.LOCALAPPDATA, 'mise', 'installs', 'java')),
      '%LOCALAPPDATA%\\mise\\installs\\java\\*',
    )
  }

  // sdkman
  if (process.env.SDKMAN_DIR) {
    pushAll(
      expandSubdirsDesc(join(process.env.SDKMAN_DIR, 'candidates', 'java')),
      '$SDKMAN_DIR/candidates/java/*',
    )
  }
  pushAll(
    expandSubdirsDesc(join(home, '.sdkman', 'candidates', 'java')),
    '~/.sdkman/candidates/java/*',
  )

  // asdf
  if (process.env.ASDF_DATA_DIR) {
    pushAll(
      expandSubdirsDesc(join(process.env.ASDF_DATA_DIR, 'installs', 'java')),
      '$ASDF_DATA_DIR/installs/java/*',
    )
  }
  pushAll(
    expandSubdirsDesc(join(home, '.asdf', 'installs', 'java')),
    '~/.asdf/installs/java/*',
  )

  // Shared IDE / Gradle JDKs
  pushAll(expandSubdirsDesc(join(home, '.jdks')), '~/.jdks/*')
  pushAll(expandSubdirsDesc(join(home, '.gradle', 'jdks')), '~/.gradle/jdks/*')

  // User-level shared JDK paths
  tier2.push({ path: join(home, '.local', `jdk-${javaMajor}`), source: `~/.local/jdk-${javaMajor}` })
  tier2.push({
    path: join(home, '.local', 'share', 'jdk', String(javaMajor)),
    source: `~/.local/share/jdk/${javaMajor}`,
  })
  pushAll(expandSubdirsDesc(join(home, '.local', 'jdk')), '~/.local/jdk/*')
  pushAll(expandSubdirsDesc(join(home, '.local', 'share', 'jdk')), '~/.local/share/jdk/*')

  for (const cand of tier2) {
    const info = inspectJdkCandidate(cand.path)
    if (info.valid && info.major === javaMajor) {
      return { javaHome: info.dir, javaSource: cand.source }
    }
  }

  // Tier 3: OS & IDE standard locations
  if (process.platform === 'darwin' && existsSync('/usr/libexec/java_home')) {
    try {
      const r = spawnSync('/usr/libexec/java_home', ['-v', String(javaMajor)], {
        encoding: 'utf8',
        timeout: 3000,
      })
      if (r.status === 0 && r.stdout?.trim()) {
        const info = inspectJdkCandidate(r.stdout.trim())
        if (info.valid && info.major === javaMajor) {
          return { javaHome: info.dir, javaSource: `/usr/libexec/java_home -v ${javaMajor}` }
        }
      }
    } catch {
      // Ignore and continue
    }
  }

  const tier3 = []
  const pushTier3 = (paths, label) => {
    for (const p of paths) if (p) tier3.push({ path: p, source: label })
  }

  // macOS standard locations
  tier3.push({
    path: `/opt/homebrew/opt/openjdk@${javaMajor}/libexec/openjdk.jdk/Contents/Home`,
    source: `/opt/homebrew/opt/openjdk@${javaMajor}`,
  })
  tier3.push({
    path: `/usr/local/opt/openjdk@${javaMajor}/libexec/openjdk.jdk/Contents/Home`,
    source: `/usr/local/opt/openjdk@${javaMajor}`,
  })
  pushTier3(expandSubdirsDesc('/Library/Java/JavaVirtualMachines'), '/Library/Java/JavaVirtualMachines/*')
  tier3.push({
    path: '/Applications/Android Studio.app/Contents/jbr',
    source: '/Applications/Android Studio.app/Contents/jbr',
  })
  tier3.push({
    path: join(home, 'Applications', 'Android Studio.app', 'Contents', 'jbr'),
    source: '~/Applications/Android Studio.app/Contents/jbr',
  })

  // Linux / WSL standard locations
  pushTier3(expandSubdirsDesc('/usr/lib/jvm'), '/usr/lib/jvm/*')
  pushTier3(expandSubdirsDesc('/usr/java'), '/usr/java/*')
  pushTier3(expandSubdirsDesc('/opt/java'), '/opt/java/*')
  pushTier3(expandSubdirsDesc('/opt/jdk'), '/opt/jdk/*')
  tier3.push({ path: '/opt/android-studio/jbr', source: '/opt/android-studio/jbr' })
  tier3.push({
    path: join(home, '.local', 'share', 'JetBrains', 'Toolbox', 'apps', 'android-studio', 'jbr'),
    source: '~/.local/share/JetBrains/Toolbox/apps/android-studio/jbr',
  })

  // Windows standard locations
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
  for (const vendor of ['Eclipse Adoptium', 'Java', 'Microsoft', 'BellSoft', 'Amazon Corretto']) {
    pushTier3(expandSubdirsDesc(join(programFiles, vendor)), `%ProgramFiles%\\${vendor}\\*`)
  }
  if (process.env.LOCALAPPDATA) {
    tier3.push({
      path: join(process.env.LOCALAPPDATA, 'Programs', 'Android Studio', 'jbr'),
      source: '%LOCALAPPDATA%\\Programs\\Android Studio\\jbr',
    })
  }
  tier3.push({
    path: join(programFiles, 'Android', 'Android Studio', 'jbr'),
    source: '%ProgramFiles%\\Android\\Android Studio\\jbr',
  })

  for (const cand of tier3) {
    const info = inspectJdkCandidate(cand.path)
    if (info.valid && info.major === javaMajor) {
      return { javaHome: info.dir, javaSource: cand.source }
    }
  }

  // Tier 4: PATH fallback via `java -XshowSettings:properties -version`
  try {
    const r = spawnSync(isWin ? 'java.exe' : 'java', ['-XshowSettings:properties', '-version'], {
      encoding: 'utf8',
      timeout: 5000,
      shell: isWin,
      windowsHide: true,
    })
    const combined = `${r.stdout ?? ''}\n${r.stderr ?? ''}`
    const m = /^\s*java\.home\s*=\s*(.+)$/m.exec(combined)
    if (m?.[1]) {
      const propHome = m[1].trim()
      for (const p of [propHome, dirname(propHome)]) {
        const info = inspectJdkCandidate(p)
        if (info.valid && info.major === javaMajor) {
          return { javaHome: info.dir, javaSource: 'PATH (java -XshowSettings:properties)' }
        }
      }
    }
  } catch {
    // Ignore PATH lookup errors
  }

  return { javaHome: null, javaSource: null }
}

function parseLocalPropertiesSdkDir(lpPath) {
  if (!existsSync(lpPath)) return null
  try {
    const content = readFileSync(lpPath, 'utf8')
    const match = /^\s*sdk\.dir\s*=\s*(.+)$/m.exec(content)
    if (!match) return null
    return match[1].trim().replace(/\\([:\\= #!])/g, '$1')
  } catch {
    return null
  }
}

export function formatSdkDirForLocalProperties(sdkDir) {
  return sdkDir.replace(/\\/g, '\\\\').replace(/:/g, '\\:')
}

function isValidAndroidSdk(dir) {
  if (!dir) return false
  const trimmed = dir.trim()
  if (!trimmed || !existsSync(trimmed)) return false
  return SDK_MARKERS.some((marker) => existsSync(join(trimmed, marker)))
}

function resolveAndroidSdk() {
  const candidates = [
    { path: process.env.ANDROID_HOME, source: 'env:ANDROID_HOME' },
    { path: process.env.ANDROID_SDK_ROOT, source: 'env:ANDROID_SDK_ROOT' },
    {
      path: parseLocalPropertiesSdkDir(join(androidDir, 'local.properties')),
      source: 'android/local.properties',
    },
    { path: join(home, 'Android', 'Sdk'), source: '~/Android/Sdk' },
    { path: join(home, '.local', 'share', 'android-sdk'), source: '~/.local/share/android-sdk' },
    { path: join(home, 'Library', 'Android', 'sdk'), source: '~/Library/Android/sdk' },
    process.env.LOCALAPPDATA
      ? {
          path: join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
          source: '%LOCALAPPDATA%\\Android\\Sdk',
        }
      : null,
    { path: '/opt/android-sdk', source: '/opt/android-sdk' },
    { path: '/usr/lib/android-sdk', source: '/usr/lib/android-sdk' },
  ]

  for (const cand of candidates) {
    if (cand?.path && isValidAndroidSdk(cand.path)) {
      return { sdkDir: cand.path.trim(), sdkSource: cand.source }
    }
  }
  return { sdkDir: null, sdkSource: null }
}

export function resolveToolchain(options = {}) {
  const javaMajor = readRequiredJavaMajor()
  const { javaHome, javaSource } = resolveJavaHome(javaMajor, options)
  const { sdkDir, sdkSource } = resolveAndroidSdk()
  return {
    javaMajor,
    javaHome,
    javaSource,
    sdkDir,
    sdkSource,
  }
}

export function printToolchainGuidance(tc, stream = process.stderr) {
  const lines = []
  if (!tc.javaHome) {
    lines.push(
      `[ERR] Missing JDK ${tc.javaMajor} (full JDK with bin/java and bin/javac required):`,
      `  - Env override : export JDK${tc.javaMajor}_HOME=/path/to/jdk-${tc.javaMajor}  (or JAVA_HOME)`,
      `  - mise / sdkman: mise use -g java@${tc.javaMajor}   |   sdk install java ${tc.javaMajor}-tem`,
      `  - macOS / Win  : brew install openjdk@${tc.javaMajor}   |   winget install EclipseAdoptium.Temurin.${tc.javaMajor}.JDK`,
      `  - Shared path  : place JDK at ~/.local/jdk-${tc.javaMajor} or ~/.jdks/<jdk-${tc.javaMajor}>`,
    )
  }
  if (!tc.sdkDir) {
    lines.push(
      `[ERR] Missing Android SDK (needs platforms, build-tools, cmdline-tools, or platform-tools):`,
      `  - Env override : export ANDROID_HOME=/path/to/android-sdk`,
      `  - Android Studio: install SDK via SDK Manager (defaults to ~/Android/Sdk, ~/Library/Android/sdk, or %LOCALAPPDATA%\\Android\\Sdk)`,
      `  - Shared path  : ~/Android/Sdk or ~/.local/share/android-sdk`,
    )
  }
  if (lines.length) {
    stream.write(`${lines.join('\n')}\n`)
  }
}

function isDirectCliRun() {
  const entry = process.argv[1]
  if (!entry) return false
  const selfPath = fileURLToPath(import.meta.url)
  const entryPath = resolve(entry)
  if (selfPath === entryPath) return true
  try {
    return realpathSync(selfPath) === realpathSync(entryPath)
  } catch {
    return false
  }
}

if (isDirectCliRun()) {
  const tc = resolveToolchain()
  const ok = Boolean(tc.javaHome && tc.sdkDir)

  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(tc, null, 2)}\n`)
    if (!ok) {
      printToolchainGuidance(tc, process.stderr)
      process.exit(1)
    }
  } else {
    process.stdout.write(`Android Toolchain Check (.java-version = ${tc.javaMajor})\n`)
    process.stdout.write(
      tc.javaHome
        ? `[OK] JDK ${tc.javaMajor}      : ${tc.javaHome} (${tc.javaSource})\n`
        : `[MISSING] JDK ${tc.javaMajor} : not found\n`,
    )
    process.stdout.write(
      tc.sdkDir
        ? `[OK] Android SDK : ${tc.sdkDir} (${tc.sdkSource})\n`
        : `[MISSING] Android SDK : not found\n`,
    )
    if (!ok) {
      process.stderr.write('\n')
      printToolchainGuidance(tc, process.stderr)
      process.exit(1)
    }
  }
}
