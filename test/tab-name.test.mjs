import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { launcherCommand, launcherFile, openNamedTab } from '../src/launcher.mjs'
import { openDesk } from '../scripts/open-desk.mjs'

const { contributes } = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url)))
const editor = contributes.customEditors.find((item) => item.id === 'desk-tab')
const plugin = { pluginKey: 'example.feishu-desk', status: 'idle', customEditors: [editor] }
const other = { ...plugin, pluginKey: 'other-source.feishu-desk', status: 'running' }
const listCommand = ['plugin', 'list', '--environment', 'local', '--json']
const home = resolve('示例 目录')
const dir = join(home, '.feishu-desk-launcher')
const file = join(dir, '飞书需求台')

/** 所有文件操作和 CLI 调用都在内存中记录，测试不会打开用户的 Orca。 */
function fixture({ plugins = [plugin], existing, linkedDir = false } = {}) {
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
      ? { plugins }
      : { pluginKey: args[2], kind: 'editor', editorId: 'desk-tab', filePath: file }
    return { status: 0, stdout: JSON.stringify({ ok: true, result }) }
  }
  return { home, disk, spawn, calls, writes }
}

test('默认编辑器兼容精确文件名和 .feishu-desk 扩展名，不提供新建空文件入口', () => {
  assert.deepEqual(editor.filenames, ['飞书需求台'])
  assert.equal(editor.priority, 'default')
  assert.ok(editor.extensions.includes('.feishu-desk'))
  assert.equal(contributes.newFiles, undefined)
})

test('预览只返回路径，单独制备启动文件不调用 Orca，重复制备不覆盖', () => {
  const env = fixture()
  assert.equal(openDesk(['--dry-run'], { ...env, disk: {} }), file)
  assert.equal(openDesk(['--prepare-only'], env), file)
  assert.equal(openDesk(['--prepare-only'], env), file)
  assert.deepEqual(env.writes, [file])
  assert.deepEqual(env.calls, [])
})

test('自动选择唯一启用且支持精确文件名的来源，按本机完整路径重复打开', () => {
  const plugins = [
    { ...plugin, status: 'pending' },
    { ...plugin, pluginKey: 'example.other' },
    { ...plugin, pluginKey: 'old.feishu-desk', customEditors: [{ ...editor, filenames: [] }] },
    { ...plugin, pluginKey: 'near.feishu-desk', customEditors: [{ ...editor, filenames: ['飞书需求台.txt'] }] },
    { ...plugin, pluginKey: 'panel.feishu-desk', customEditors: [{ ...editor, id: 'another-tab' }] },
    other,
  ]
  const env = fixture({ plugins })
  assert.equal(openDesk([], env), file)
  assert.equal(openDesk([], env), file)
  const commands = [
    listCommand,
    ['plugin', 'open', other.pluginKey, '--editor', file, '--environment', 'local', '--json'],
  ]
  assert.deepEqual(env.calls, [...commands, ...commands])
  assert.deepEqual(env.writes, [file])
})

test('多个可用来源时只列出有效候选标识和选择指引，不建文件或打开编辑器', () => {
  const plugins = [
    { ...other, installPath: '/示例/安装路径' },
    { ...plugin, displayName: '示例显示名' },
    { ...plugin, pluginKey: 'disabled.feishu-desk', status: 'disabled' },
    { ...plugin, pluginKey: '/示例/invalid.feishu-desk' },
  ]
  const env = fixture({ plugins })
  assert.throws(() => openDesk([], { ...env, disk: {} }), ({ message }) => {
    assert.match(message, /多个/)
    assert.match(message, /example\.feishu-desk、other-source\.feishu-desk/)
    assert.match(message, /npm run open -- --plugin/)
    assert.doesNotMatch(message, /示例|disabled|invalid/)
    return true
  })
  assert.deepEqual(env.calls, [listCommand])
})

test('显式来源优先，拒绝空标识、无关插件和拼错的选项', () => {
  const env = fixture({ plugins: [other, plugin] })
  assert.throws(() => openDesk(['--plugin', ''], env), /插件标识/)
  assert.throws(() => openDesk(['--plugin', 'example.other'], env), /插件标识/)
  assert.throws(() => openDesk(['--dryrun'], env), { code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION' })
  assert.deepEqual(env.calls, [])
  assert.equal(openDesk(['--plugin', plugin.pluginKey], env), file)
  assert.equal(env.calls[1][2], plugin.pluginKey)
})

test('没有可用来源时区分安装启用和更新提示，指定来源不可用时不回退', () => {
  for (const [plugins, expected] of [
    [[], /安装并启用/],
    [[{ ...plugin, status: 'pending' }], /安装并启用/],
    [[{ ...plugin, customEditors: [{ ...editor, filenames: [] }] }], /更新插件/],
    [[{ ...plugin, customEditors: [{ ...editor, filenames: '飞书需求台.txt' }] }], /更新插件/],
  ]) {
    const env = fixture({ plugins })
    assert.throws(() => openDesk([], { ...env, disk: {} }), expected)
    assert.deepEqual(env.calls, [listCommand])

    const explicit = fixture({ plugins: [other, ...plugins] })
    assert.throws(() => openDesk(['--plugin', plugin.pluginKey], { ...explicit, disk: {} }), expected)
    assert.deepEqual(explicit.calls, [listCommand])
  }
})

test('本机插件列表格式异常时中止，避免误报未安装', () => {
  const env = fixture({ plugins: null })
  assert.throws(() => openDesk([], { ...env, disk: {} }), /无法读取本机 Orca 插件列表/)
  assert.deepEqual(env.calls, [listCommand])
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

test('宿主拒绝、返回侧栏或确认了其他插件时不会误报成功', () => {
  const env = fixture()
  for (const [response, expected] of [
    [{ ok: false, error: { code: 'invalid_argument' } }, /invalid_argument/],
    [{ ok: true, result: { kind: 'panel' } }, /未确认/],
    [{ ok: true, result: { kind: 'editor', editorId: 'desk-tab', filePath: file, pluginKey: other.pluginKey } }, /未确认/],
  ]) {
    const spawn = (cli, args, options) => args[1] === 'list'
      ? env.spawn(cli, args, options)
      : { status: response.ok ? 0 : 1, stdout: JSON.stringify(response) }
    assert.throws(() => openDesk([], { ...env, spawn }), expected)
  }
})

test('侧栏只调用本机插件列表和固定启动文件，不接受其他路径或额外参数', async () => {
  const target = launcherFile()
  const calls = []
  const disk = { mkdirSync() {}, lstatSync: () => ({ isDirectory: () => true }), writeFileSync(path) {
    assert.equal(path, target)
  } }
  const run = async (program, args) => {
    assert.equal(program, 'orca')
    assert.ok(launcherCommand(args))
    calls.push(args)
    const result = args[1] === 'list'
      ? { plugins: [plugin] }
      : { pluginKey: plugin.pluginKey, kind: 'editor', editorId: 'desk-tab', filePath: target }
    return { ok: true, result }
  }
  assert.deepEqual(await openNamedTab(run, disk), { opened: true })
  const open = ['plugin', 'open', plugin.pluginKey, '--editor', target, '--environment', 'local', '--json']
  assert.deepEqual(calls, [listCommand, open])
  for (const invalid of [
    [...open, '--extra'], open.with(4, 'other'), open.with(2, 'example.other'),
    open.with(6, 'remote'), open.with(1, 'install'), listCommand.with(3, 'remote'),
  ]) assert.equal(launcherCommand(invalid), false)
  await assert.rejects(openNamedTab(async () => { throw new Error('内部细节') }, disk),
    error => /Orca CLI/.test(error.message) && !error.message.includes('内部细节'))
})
