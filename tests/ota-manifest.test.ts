import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-ignore -- ESM build script (.mjs)
import {
  buildOtaManifest,
  EDGEONE_MAX_FILE_BYTES,
  OTA_MANIFEST_FILENAME,
  OTA_SCHEMA_VERSION,
  readOtaConfig,
  shouldIncludeOtaFile,
  writeOtaManifest,
} from '../scripts/gen-ota-manifest.mjs'

const tempDirs: string[] = []

function makeTempDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pickday-ota-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('scripts/gen-ota-manifest', () => {
  it('reads EdgeOne origin and minNativeVersionCode from package.json', () => {
    const cfg = readOtaConfig()
    expect(cfg.origin).toBe('https://updates.invalid')
    expect(cfg.minNativeVersionCode).toBeGreaterThanOrEqual(2000)
  })

  it('filters out PWA SW files, source maps, manifest itself, and unsafe paths', () => {
    expect(shouldIncludeOtaFile('index.html')).toBe(true)
    expect(shouldIncludeOtaFile('assets/index-abc123.js')).toBe(true)
    expect(shouldIncludeOtaFile('models/vision-encoder.onnx')).toBe(true)

    expect(shouldIncludeOtaFile(OTA_MANIFEST_FILENAME)).toBe(false)
    expect(shouldIncludeOtaFile('sw.js')).toBe(false)
    expect(shouldIncludeOtaFile('registerSW.js')).toBe(false)
    expect(shouldIncludeOtaFile('workbox-835c8c05.js')).toBe(false)
    expect(shouldIncludeOtaFile('assets/app.js.map')).toBe(false)
    expect(shouldIncludeOtaFile('.DS_Store')).toBe(false)
    expect(shouldIncludeOtaFile('../secret.txt')).toBe(false)
  })

  it('generates deterministic manifest with exact sha256 and detects content edits even without git sha', () => {
    const dist = makeTempDist()
    mkdirSync(join(dist, 'assets'), { recursive: true })
    mkdirSync(join(dist, 'models'), { recursive: true })

    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>v1</title>')
    writeFileSync(join(dist, 'assets/app.js'), 'console.log("v1")')
    writeFileSync(join(dist, 'models/zh-vocab.json'), '{"concepts":["咖啡"]}')
    writeFileSync(join(dist, 'sw.js'), '// excluded sw')
    writeFileSync(join(dist, 'workbox-1234abcd.js'), '// excluded workbox')

    const ver = { baseVersion: '0.2.0', commitId: 'dev', fullVersion: '0.2.0.dev', versionCode: 2000 }
    const first = writeOtaManifest({
      distDir: dist,
      versionInfo: ver,
      minNativeVersionCode: 2000,
      builtAt: '2026-12-02T12:00:00.000Z',
    })

    expect(first.manifest.schemaVersion).toBe(OTA_SCHEMA_VERSION)
    expect(first.manifest.version).toBe('0.2.0.dev')
    expect(first.manifest.minNativeVersionCode).toBe(2000)
    expect(Object.keys(first.manifest.files).sort()).toEqual([
      'assets/app.js',
      'index.html',
      'models/zh-vocab.json',
    ])
    expect(first.stats.oversizedFiles).toEqual([])
    expect(first.manifest.files['assets/app.js'].sha256).toBe(
      createHash('sha256').update('console.log("v1")').digest('hex'),
    )

    const persisted = JSON.parse(readFileSync(first.outPath, 'utf8'))
    expect(persisted.bundleHash).toBe(first.manifest.bundleHash)
    expect(persisted.releaseId).toBe(first.manifest.releaseId)

    // Re-running with identical contents (even after ota-manifest.json exists on disk) yields identical bundleHash
    const second = buildOtaManifest({
      distDir: dist,
      versionInfo: ver,
      minNativeVersionCode: 2000,
      builtAt: '2026-12-02T12:00:00.000Z',
    })
    expect(second.manifest.bundleHash).toBe(first.manifest.bundleHash)

    // Modifying a file changes bundleHash & releaseId even when version stays 0.2.0.dev
    writeFileSync(join(dist, 'assets/app.js'), 'console.log("v2")')
    const third = buildOtaManifest({
      distDir: dist,
      versionInfo: ver,
      minNativeVersionCode: 2000,
      builtAt: '2026-12-02T12:05:00.000Z',
    })
    expect(third.manifest.bundleHash).not.toBe(first.manifest.bundleHash)
    expect(third.manifest.releaseId).not.toBe(first.manifest.releaseId)
    expect(third.manifest.files['models/zh-vocab.json'].sha256).toBe(
      first.manifest.files['models/zh-vocab.json'].sha256,
    )
  })

  it('throws when dist/index.html is missing', () => {
    const dist = makeTempDist()
    writeFileSync(join(dist, 'other.txt'), 'hello')
    expect(() => buildOtaManifest({ distDir: dist })).toThrow(/index\.html/)
  })

  it('uses 25 MiB (26,214,400 bytes) as EdgeOne single-file threshold', () => {
    expect(EDGEONE_MAX_FILE_BYTES).toBe(25 * 1024 * 1024)
  })
})
