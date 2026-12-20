import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { openDesk } from '../scripts/open-desk.mjs'

const { contributes } = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url)))
const editor = contributes.customEditors.find((item) => item.id === 'desk-tab')
const key = 'zhongfenguai.feishu-desk'
const home = resolve('示例 目录')
const dir = join(home, '.feishu-desk-launcher')
const file = join(dir, '飞书需求台')

/** 所有文件操作和 CLI 调用都在内存中记录，测试不会打开用户的 Orca。 */
function fixture({ status = 'idle', pluginKey = key, customEditors = [editor], existing, linkedDir = false } = {}) {
  const calls = []
  const writes = []
  const disk = {
    mkdirSync(path, options) {
      assert.equal(path, dir)
      assert.equal(options.mode, 0o700)
    },
    lstatSync(path) {
      if (path === dir) return { isDirectory: () => !linkedDir }
      assert.equal(path, file)
      return existing
    },
    writeFileSync(path, data, options) {
      assert.equal(path, file)
      assert.equal(data, '')
      assert.deepEqual(options, { flag: 'wx', mode: 0o600 })
      if (existing) throw Object.assign(new Error(), { code: 'EEXIST' })
      writes.push(path)
      existing = { isFile: () => true, size: 0 }
    },
  }
  function spawn(_cli, args, options) {
    assert.ok(!options.shell)
    calls.push(args)
    const result = args[1] === 'list'
      ? { plugins: [{ pluginKey, status, customEditors }] }
      : { pluginKey, kind: 'editor', editorId: 'desk-tab', filePath: file }
    return { status: 0, stdout: JSON.stringify({ ok: true, result }) }
  }
  return { home, disk, spawn, calls, writes }
}

test('无后缀启动文件和原有新建入口都由同一默认编辑器打开', () => {
  assert.deepEqual(editor.filenames, ['飞书需求台'])
  assert.equal(editor.priority, 'default')
  assert.ok(editor.extensions.includes('.feishu-desk'))
  assert.equal(contributes.newFiles.find((item) => item.id === 'open-desk').extension, '.feishu-desk')
})

test('预览只返回路径，单独制备启动文件不调用 Orca，重复制备不覆盖', () => {
  const env = fixture()
  assert.equal(openDesk(['--dry-run'], { ...env, disk: {} }), file)
  assert.equal(openDesk(['--prepare-only'], env), file)
  assert.equal(openDesk(['--prepare-only'], env), file)
  assert.deepEqual(env.writes, [file])
  assert.deepEqual(env.calls, [])
})

test('检查已安装的编辑器后按完整路径打开，同一文件可重复使用', () => {
  const env = fixture()
  assert.equal(openDesk([], env), file)
  assert.equal(openDesk([], env), file)
  const commands = [
    ['plugin', 'list', '--environment', 'local', '--json'],
    ['plugin', 'open', key, '--editor', file, '--environment', 'local', '--json'],
  ]
  assert.deepEqual(env.calls, [...commands, ...commands])
  assert.deepEqual(env.writes, [file])
})

test('允许显式指定安装来源，拒绝无关插件和拼错的选项', () => {
  const pluginKey = 'example.feishu-desk'
  const env = fixture({ status: 'running', pluginKey })
  assert.throws(() => openDesk(['--plugin', 'example.other'], env), /插件标识/)
  assert.throws(() => openDesk(['--dryrun'], env), { code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION' })
  assert.deepEqual(env.calls, [])
  assert.equal(openDesk(['--plugin', pluginKey], env), file)
  assert.equal(env.calls[1][2], pluginKey)
})

test('旧版、未启用或来源不符时不建文件，不打开编辑器', () => {
  for (const options of [
    { customEditors: [{ ...editor, filenames: [] }] },
    { status: 'pending' },
    { pluginKey: 'example.feishu-desk' },
  ]) {
    const env = fixture(options)
    assert.throws(() => openDesk([], { ...env, disk: {} }), /更新插件|安装并启用/)
    assert.deepEqual(env.calls.map((args) => args[1]), ['list'])
  }
})

test('软链、目录和非空文件均不复用', () => {
  for (const options of [
    { linkedDir: true },
    { existing: { isFile: () => false, size: 0 } },
    { existing: { isFile: () => true, size: 1 } },
  ]) {
    const env = fixture(options)
    assert.throws(() => openDesk([], env), /软链|占用/)
    assert.deepEqual(env.writes, [])
    assert.equal(env.calls.length, 1)
  }
})

test('宿主拒绝或返回了侧栏时不会误报成功', () => {
  const env = fixture()
  for (const [response, expected] of [
    [{ ok: false, error: { code: 'invalid_argument' } }, /invalid_argument/],
    [{ ok: true, result: { kind: 'panel' } }, /未确认/],
  ]) {
    const spawn = (cli, args, options) => args[1] === 'list'
      ? env.spawn(cli, args, options)
      : { status: response.ok ? 0 : 1, stdout: JSON.stringify(response) }
    assert.throws(() => openDesk([], { ...env, spawn }), expected)
  }
})
