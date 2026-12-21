import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { win32 } from 'node:path'
import { cliDirectories, resolveCli } from '../src/platform.mjs'

const bin = 'C:\\Program Files\\工具'
const npm = 'C:\\Users\\示例\\AppData\\Roaming\\npm'

/** 虚拟目录模拟不同安装布局，跳过本机 PATH 和应用启动。 */
function fixtures(t, files) {
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  t.mock.method(fs, 'accessSync', (file) => {
    if (!files.includes(file)) throw new Error('未找到')
  })
  t.mock.method(fs, 'statSync', () => ({ isFile: () => true }))
  syncBuiltinESMExports()
}

test('Windows 排除相对路径、项目依赖和网络共享，识别 npm 个人目录', (t) => {
  fixtures(t, [])
  t.mock.method(fs, 'realpathSync', (file) => file)
  t.mock.method(fs, 'readdirSync', () => [])
  syncBuiltinESMExports()
  const dirs = cliDirectories('win32', {
    Path: '.;\\\\host\\bin;"C:\\app\\node_modules\\.bin";"' + bin + '"',
    APPDATA: win32.dirname(npm),
  }, 'C:\\Users\\示例')
  assert.ok(dirs.includes(bin) && dirs.includes(npm))
  assert.equal(dirs.some(d => d.startsWith('\\\\') || d.includes('node_modules') || d === '.'), false)
})

test('Windows 精简环境支持默认 npm、Volta、fnm 与大小写混写的系统目录', (t) => {
  fixtures(t, [])
  t.mock.method(fs, 'realpathSync', (file) => file)
  t.mock.method(fs, 'readdirSync', () => ['v22.2.1', 'v22.10.0', '..'])
  syncBuiltinESMExports()
  const dirs = cliDirectories('win32', {
    pAtH: ' "' + bin + '" ;C:\\bad"dir;C:\\bad\npath',
    PROGRAMFILES: 'D:\\应用',
  }, 'C:\\Users\\示例')
  assert.equal(dirs[0], bin)
  assert.ok(dirs.includes(npm))
  assert.ok(dirs.includes('D:\\应用\\nodejs'))
  assert.ok(dirs.includes('C:\\Users\\示例\\AppData\\Local\\Volta\\bin'))
  assert.ok(dirs.at(-2).endsWith('fnm\\node-versions\\v22.10.0\\installation'))
  assert.ok(!dirs.some((dir) => dir.includes('bad')))
})

test('排除指向项目依赖和当前目录的软链，补齐 Homebrew 和 Linux 桌面目录', (t) => {
  fixtures(t, [])
  t.mock.method(fs, 'realpathSync', (file) => {
    if (file === '/alias') return '/work/node_modules/.bin'
    if (file === '/here') return process.cwd()
    return file
  })
  t.mock.method(fs, 'readdirSync', () => [])
  syncBuiltinESMExports()
  const dirs = cliDirectories('darwin', { PATH: '/alias:/here:/safe' }, '/sample')
  assert.equal(dirs[0], '/safe')
  assert.ok(dirs.includes('/opt/homebrew/opt/node@24/bin'))
  assert.ok(cliDirectories('linux', {}, '/sample').includes('/snap/bin'))
})

test('Windows 的 npm 启动脚本由 Node 直接执行，用户参数不进入命令解释器', (t) => {
  const node = win32.join(bin, 'node.exe')
  const script = win32.join(npm, 'node_modules/@lark-project/meegle/bin/meegle.js')
  const lark = win32.join(npm, 'node_modules/@larksuite/cli/scripts/run.js')
  fixtures(t, [node, script, lark])
  const args = ['url', 'decode', '--url', '示例 & 文本']
  assert.deepEqual(resolveCli('meegle', args, [npm, bin], 'win32'), {file:node, args:[script, ...args]})
  assert.deepEqual(resolveCli('lark-cli', [], [npm, bin], 'win32'), {file:node, args:[lark]})
  assert.throws(() => resolveCli('meegle', [], [npm], 'win32'), { code: 'NO_NODE' })
})

test('Windows 缺少 Node 时继续查找独立 exe，忽略同名 npm 批处理', (t) => {
  const entry = win32.join(npm, 'node_modules/@larksuite/cli/scripts/run.js')
  const exe = win32.join(bin, 'lark-cli.exe')
  const args = ['docs', '+fetch', '--doc', '示例 & 文本']
  fixtures(t, [entry, win32.join(npm, 'lark-cli.cmd'), exe])
  assert.deepEqual(resolveCli('lark-cli', args, [npm, bin], 'win32'), { file: exe, args })
  assert.throws(() => resolveCli('lark-cli', args, [npm], 'win32'), { code: 'NO_NODE' })
})

test('Windows 支持独立程序，Orca 批处理只接收固定查询', (t) => {
  const exe = win32.join(bin, 'meegle.exe')
  const script = win32.join(bin, 'orca.cmd')
  fixtures(t, [exe, script, 'C:\\x%y\\orca.cmd'])
  const args = ['agent', 'installed', '--json']
  assert.equal(resolveCli('meegle', [], [bin], 'win32').file, exe)
  const cmd = resolveCli('orca', args, [bin], 'win32')
  assert.equal(win32.basename(cmd.file), 'cmd.exe')
  assert.equal(cmd.args[3], '""' + script + '" agent installed --json"')
  assert.throws(() => resolveCli('orca', ['agent', 'launch', '--json'], [bin], 'win32'))
  assert.throws(() => resolveCli('orca', args, ['C:\\x%y'], 'win32'))
})

test('Linux 只使用 orca-ide，跳过同名读屏器', (t) => {
  fixtures(t, ['/usr/bin/orca', '/opt/bin/orca-ide'])
  assert.equal(resolveCli('orca', [], ['/usr/bin','/opt/bin'], 'linux').file, '/opt/bin/orca-ide')
  assert.throws(() => resolveCli('orca', [], ['/usr/bin'], 'linux'), { code:'ENOENT' })
})
