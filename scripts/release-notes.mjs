import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolveVersion } from './version.mjs'

const tag = process.argv[2]
const { baseVersion, fullVersion, versionCode } = resolveVersion()
if (tag !== `v${baseVersion}`) {
  throw new Error(`Expected tag v${baseVersion} from package.json, got ${tag}`)
}

const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
}).trim()
const previous = git('tag', '--merged', 'HEAD', '--sort=-version:refname')
  .split('\n')
  .find((name) => name !== tag && /^v\d+\.\d+\.\d+$/.test(name))

function changes() {
  const path = `docs/releases/${tag}.md`
  const notes = existsSync(path) && readFileSync(path, 'utf8').trim()
  if (notes) return notes

  const range = previous ? `${previous}..HEAD` : 'HEAD'
  const log = git('log', '--no-merges', '-n', '30', '--format=%h %s', range)
  if (!log) return '本次构建没有新增的非合并提交。'
  return log.split('\n').map((line) => `- \`${line.replaceAll('`', "'")}\``).join('\n')
}

const repo = process.env.GITHUB_REPOSITORY
const compare = previous && repo
  ? `\n\n[查看自 ${previous} 以来的全部变更](https://github.com/${repo}/compare/${previous}...${tag})`
  : ''

const body = `## 本次更新

${changes()}${compare}

## 下载与升级

- **Android 13 及以上** 请下载 \`pickday-${tag}.apk\`。升级前建议在「我的 → 备份与存储」导出备份。
- **Web / PWA** 请解压 \`pickday-web-${tag}.zip\`，将 \`dist/\` 内的文件部署到 HTTPS 站点。
- 可使用 \`SHA256SUMS\` 核对这两个文件。

构建版本 \`${fullVersion}\` · Android versionCode \`${versionCode}\`
`
writeFileSync(1, body)
