// 版本号唯一数据源（SSOT）解析器：
// 从 package.json 读取 x.x.x 基础版本，拼接 7 位 Git 提交短哈希 -> 0.0.1.<short_commit_id>
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkgPath = resolve(rootDir, 'package.json')

export function resolveVersion() {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const rawVersion = typeof pkg.version === 'string' ? pkg.version.trim() : ''
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(rawVersion)
  if (!match) {
    throw new Error(
      `Invalid version "${rawVersion}" in package.json: expected major.minor.patch (e.g. 0.0.1)`,
    )
  }

  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  const baseVersion = `${major}.${minor}.${patch}`

  let commitId = 'dev'
  try {
    const sha = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (sha) commitId = sha
  } catch {
    commitId = 'dev'
  }

  const fullVersion = `${baseVersion}.${commitId}`
  const versionCode = Math.max(1, major * 1000000 + minor * 1000 + patch)

  return {
    baseVersion,
    commitId,
    fullVersion,
    versionCode,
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
  const info = resolveVersion()
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(info)}\n`)
  } else {
    process.stdout.write(`${info.fullVersion}\n`)
  }
}
