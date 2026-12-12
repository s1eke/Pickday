// 保留增量更新的清单算法供测试。常规构建不生成或发布未签名的更新清单。
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveVersion } from './version.mjs'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const OTA_SCHEMA_VERSION = 1
export const OTA_MANIFEST_FILENAME = 'ota-manifest.json'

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
  minNativeVersionCode = versionInfo.versionCode,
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

  for (const { rel, abs } of collected) {
    const size = statSync(abs).size
    const sha256 = sha256File(abs)
    files[rel] = { sha256, size }
    hashLines.push(`${rel}\t${size}\t${sha256}`)
    totalBytes += size
    if (size > maxFile.size) {
      maxFile = { path: rel, size }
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
