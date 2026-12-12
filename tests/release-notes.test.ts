import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

let cwd: string
function run(command: string, ...args: string[]) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GITHUB_REPOSITORY: 'example/Pickday', GIT_CONFIG_GLOBAL: devNull },
  })
}
const notes = (tag = 'v1.2.3') => run(process.execPath, 'scripts/release-notes.mjs', tag)

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'pickday-notes-'))
  mkdirSync(join(cwd, 'scripts'))
  for (const file of ['version.mjs', 'release-notes.mjs']) {
    copyFileSync(`scripts/${file}`, join(cwd, 'scripts', file))
  }
  writeFileSync(join(cwd, 'package.json'), '{"version":"1.2.3"}')
  run('git', 'init', '-q')
  run('git', 'config', 'user.name', 'Test')
  run('git', 'config', 'user.email', 'test@example.com')
  run('git', 'commit', '--allow-empty', '-m', 'First change')
})

afterEach(() => rmSync(cwd, { recursive: true, force: true }))

it('rejects mismatched versions and non-release tags', () => {
  for (const tag of ['v1.2.4', 'v1.2.3-rc.1', 'v1.2.3/extra']) {
    expect(() => notes(tag)).toThrow('Expected tag v1.2.3')
  }
})

it('prefers written notes for the first release and lists the correct downloads', () => {
  expect(notes()).toContain('First change')
  mkdirSync(join(cwd, 'docs/releases'), { recursive: true })
  writeFileSync(join(cwd, 'docs/releases/v1.2.3.md'), '支持继续编辑草稿')
  const body = notes()
  expect(body).toContain('支持继续编辑草稿')
  expect(body).not.toContain('First change')
  expect(body).toContain('pickday-v1.2.3.apk')
  expect(body).toContain('pickday-web-v1.2.3.zip')
})

it('limits automatic notes to changes since the previous reachable release', () => {
  run('git', 'tag', '-a', 'v1.2.2', '-m', 'Previous release')
  run('git', 'commit', '--allow-empty', '-m', 'New change')
  run('git', 'tag', 'v1.2.3-rc.1')
  run('git', 'tag', 'v1.2.3')
  const body = notes()
  expect(body).toContain('New change')
  expect(body).not.toContain('First change')
  expect(body).toContain('https://github.com/example/Pickday/compare/v1.2.2...v1.2.3')
})
