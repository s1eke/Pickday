// 生成 dist/ota-manifest.json：供 Android Capacitor APK 从 EdgeOne 做按文件 SHA-256 增量热更新。
// 仅依赖 Node.js 内置模块，随 `npm run build` 在本地与 EdgeOne Pages 构建环境自动执行，不产生任何 zip 大文件。
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveVersion } from './version.mjs'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkgPath = resolve(rootDir, 'package.json')

export const OTA_SCHEMA_VERSION = 1
export const OTA_MANIFEST_FILENAME = 'ota-manifest.json'
/** EdgeOne Pages 单文件上限（25 MiB = 26,214,400 bytes） */
export const EDGEONE_MAX_FILE_BYTES = 25 * 1024 * 1024

const DEFAULT_OTA_ORIGIN = 'https://updates.invalid'

export function readOtaConfig(packageJsonPath = pkgPath) {
  const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  const rawOta = pkg && typeof pkg.ota === 'object' && pkg.ota !== null ? pkg.ota : {}
  const envOrigin = typeof process.env.PICKDAY_OTA_ORIGIN === 'string' ? process.env.PICKDAY_OTA_ORIGIN.trim() : ''
  const rawOrigin = envOrigin || (typeof rawOta.origin === 'string' ? rawOta.origin.trim() : '') || DEFAULT_OTA_ORIGIN
  const origin = rawOrigin.replace(/\/+$/, '')

  const rawMinCode = Number(rawOta.minNativeVersionCode)
  const minNativeVersionCode =
    Number.isInteger(rawMinCode) && rawMinCode >= 1 ? rawMinCode : resolveVersion().versionCode

  return {
    origin,
    minNativeVersionCode,
  }
}

export function shouldIncludeOtaFile(relPath) {
  if (!relPath || typeof relPath !== 'string') return false
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!norm || norm.includes('..')) return false
  if (norm === OTA_MANIFEST_FILENAME) return false
  // Capacitor 原生壳内不注册 Service Worker，跳过 PWA 专用构建产物
  if (norm === 'sw.js' || norm === 'registerSW.js' || /^workbox-[^/]+\.js$/.test(norm)) return false
  if (norm.endsWith('.map')) return false
  if (norm.split('/').some((seg) => seg === '' || seg.startsWith('.'))) return false
  return true
}

function sha256File(filePath) {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

function collectFiles(baseDir, currentDir = baseDir, acc = []) {
  const entries = readdirSync(currentDir, { withFileTypes: true })
  for (const entry of entries) {
    const abs = resolve(currentDir, entry.name)
    if (entry.isDirectory()) {
      collectFiles(baseDir, abs, acc)
    } else if (entry.isFile()) {
      const rel = relative(baseDir, abs).split(sep).join(posix.sep)
      if (shouldIncludeOtaFile(rel)) {
        acc.push({ rel, abs })
      }
    }
  }
  return acc
}

export function sanitizeReleaseId(version, bundleHash) {
  const safeVer = String(version || '0.0.0').replace(/[^a-zA-Z0-9._-]/g, '_')
  const shortHash = String(bundleHash || '').slice(0, 8)
  return shortHash ? `${safeVer}-${shortHash}` : safeVer
}

export function buildOtaManifest({
  distDir = resolve(rootDir, 'dist'),
  versionInfo = resolveVersion(),
  minNativeVersionCode = readOtaConfig().minNativeVersionCode,
  builtAt = new Date().toISOString(),
} = {}) {
  if (!existsSync(distDir)) {
    throw new Error(`dist directory not found: ${distDir}`)
  }

  const collected = collectFiles(distDir).sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
  const files = {}
  const hashLines = []
  let totalBytes = 0
  let maxFile = { path: '', size: 0 }
  const oversizedFiles = []

  for (const { rel, abs } of collected) {
    const size = statSync(abs).size
    const sha256 = sha256File(abs)
    files[rel] = { sha256, size }
    hashLines.push(`${rel}\t${size}\t${sha256}`)
    totalBytes += size
    if (size > maxFile.size) {
      maxFile = { path: rel, size }
    }
    if (size > EDGEONE_MAX_FILE_BYTES) {
      oversizedFiles.push({ path: rel, size })
    }
  }

  if (!files['index.html']) {
    throw new Error(`dist/index.html is missing in ${distDir}; cannot generate OTA manifest`)
  }

  const bundleHash = createHash('sha256').update(hashLines.join('\n')).digest('hex')
  const releaseId = sanitizeReleaseId(versionInfo.fullVersion, bundleHash)

  const manifest = {
    schemaVersion: OTA_SCHEMA_VERSION,
    version: versionInfo.fullVersion,
    baseVersion: versionInfo.baseVersion,
    commitId: versionInfo.commitId,
    versionCode: versionInfo.versionCode,
    minNativeVersionCode,
    bundleHash,
    releaseId,
    builtAt,
    fileCount: collected.length,
    totalBytes,
    files,
  }

  return {
    manifest,
    stats: {
      fileCount: collected.length,
      totalBytes,
      maxFile,
      oversizedFiles,
    },
  }
}

export function writeOtaManifest(options = {}) {
  const distDir = options.distDir ?? resolve(rootDir, 'dist')
  const result = buildOtaManifest({ ...options, distDir })
  const outPath = resolve(distDir, OTA_MANIFEST_FILENAME)
  writeFileSync(outPath, `${JSON.stringify(result.manifest, null, 2)}\n`, 'utf8')
  return { ...result, outPath }
}

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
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
  const { manifest, stats, outPath } = writeOtaManifest()
  const manifestBytes = statSync(outPath).size
  console.log(
    `[ota] ✓ ${OTA_MANIFEST_FILENAME} (${(manifestBytes / 1024).toFixed(1)} KB) · releaseId=${manifest.releaseId} · ${stats.fileCount} files (${formatMb(stats.totalBytes)}) · minNativeVersionCode=${manifest.minNativeVersionCode}`,
  )
  console.log(
    `[ota]   max single file: ${stats.maxFile.path} (${formatMb(stats.maxFile.size)} / 25.00 MiB EdgeOne limit)`,
  )
  if (stats.oversizedFiles.length > 0) {
    for (const f of stats.oversizedFiles) {
      console.warn(
        `[ota] ⚠ ${f.path} (${formatMb(f.size)}) exceeds EdgeOne 25 MiB single-file limit!`,
      )
    }
  }
}
