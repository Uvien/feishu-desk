import assert from 'node:assert/strict'
import test from 'node:test'
import childProcess, { execFile } from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import os, { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { createServices, diagnostics, runCli } from '../src/services.mjs'

// 在测试进程内模拟从 Finder 启动的精简环境，不继承本机账号或配对信息。
test.beforeEach((t) => {
  const { env, platform } = process
  t.after(() => {
    process.env = env
    Object.defineProperty(process, 'platform', { value: platform })
  })
  process.env = {
    HOME: '/sample/home',
    PATH: ['', '.', 'relative', process.cwd(), '/sample/node_modules/.bin', '/usr/bin', '/bin'].join(posix.delimiter),
    BASH_ENV: '/sample/script',
    ENV: '/sample/script',
    ORCA_CLI_COMMAND: '/sample/program',
    ORCA_ENVIRONMENT: 'local',
    NODE_PATH: '/sample/modules',
    NODE_OPTIONS: '示例',
    FEISHU_BOT_APP_SECRET: '示例',
  }
  Object.defineProperty(process, 'platform', { value: 'darwin' })
})

/** 同步 ESM 命名导入，并在每个用例结束时恢复。只记录合成参数和安全检查结果。 */
function mockCli(t) {
  const { basename, delimiter, isAbsolute } = process.platform === 'win32' ? win32 : posix
  const state = { calls: [], files: [], available: true, error: null, stdout: '{"ok":true}', stderr: '' }
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  t.mock.method(os, 'homedir', () => process.env.HOME)
  t.mock.method(fs, 'realpathSync', (file) => {
    if (file === '/sample/home/.local/bin/node') return '/sample/node/bin/node'
    throw new Error('未安装')
  })
  t.mock.method(fs, 'readdirSync', (path) => {
    if (path.endsWith('/.nvm/versions/node')) return state.versions ?? ['v22.9.0', 'v22.10.0', '../bin', 'v23.0.0:relative']
    if (path.endsWith('/Application Support/fnm/node-versions')) return ['v22.12.0']
    throw new Error('未安装')
  })
  t.mock.method(fs, 'statSync', (file) => ({ isFile: () => file !== state.directory }))
  t.mock.method(fs, 'accessSync', (file, mode) => {
    if (file === state.denied) throw Object.assign(new Error('不可执行'), { code: 'EACCES' })
    const expected = /\.(js|cmd)$/.test(file) ? fs.constants.R_OK : fs.constants.X_OK
    if (!state.available || (state.installed && !state.installed.includes(file)) || mode !== expected)
      throw new Error('未安装')
  })
  const stub = t.mock.method(childProcess, 'execFile', (file, args, options, done) => {
    const { shell, cwd, env, timeout, maxBuffer } = options
    state.files.push(file)
    state.env = env
    state.dirs = env.PATH.split(delimiter)
    state.calls.push({
      program: basename(file),
      args,
      shell,
      timeout,
      maxBuffer,
      absolute: isAbsolute(file) && env.PATH.split(delimiter).every(isAbsolute),
      home: cwd === homedir(),
      sanitized: [
        'BASH_ENV', 'ENV', 'ORCA_CLI_COMMAND', 'ORCA_ENVIRONMENT', 'ORCA_PAIRING_CODE', 'ORCA_REMOTE_PAIRING',
        'NODE_PATH', 'NODE_OPTIONS', 'FEISHU_BOT_APP_SECRET',
      ].every((name) => !Object.keys(env).some((key) => key.toUpperCase() === name)),
    })
    const response = state.replies
      ? JSON.stringify(state.replies[args.slice(0, 2).join(' ')] ?? state.replies[basename(file)])
      : state.stdout
    done(state.error, response, state.stderr)
  })
  syncBuiltinESMExports()
  assert.ok(execFile === stub, '子进程拦截未生效，停止测试')
  return state
}

test('拒绝非白名单程序、路径和非字符串参数，执行次数为零', async (t) => {
  const cli = mockCli(t)
  for (const program of ['unknown', './orca', '/sample/meegle', 'lark-cli ', '']) {
    await assert.rejects(runCli(program, []), /命令无效/)
  }
  await assert.rejects(runCli('meegle', ['workitem', 'update']), /命令无效/)
  await assert.rejects(runCli('lark-cli', ['docs', '+update']), /命令无效/)
  for (const args of ['--json', null, [1], ['--json', {}], [false]]) {
    await assert.rejects(runCli('orca', args), /命令无效/)
  }
  for (const [program, ...args] of [
    ['/sample/lark-cli', 'auth', 'status', '--json'],
    ['lark-cli', 'auth', 'login', '--json'],
    ['lark-cli', 'auth', 'status', '--json', '--profile', 'other'],
    ['lark-cli', 'docs', '+fetch', '--doc', '--output'],
    ['lark-cli', 'docs', '+fetch', '--doc', '@file'],
    ['lark-cli', 'docs', '+fetch', '--doc', ' @file'],
    ['lark-cli', 'docs', '+fetch', '--doc', 'a\nb'],
    ['lark-cli', 'docs', '+fetch', '--doc', 'a\0b'],
    ['meegle', 'auth', 'status', '--format', 'json', '--refresh'],
    ['meegle', 'user', 'me', '--select', 'user_key', '--format', 'json'],
    ['orca', 'agent', 'installed', '--json', '--environment', 'other'],
    ['orca', 'agent', 'launch', '--json'],
    ['sh', '-c', 'orca agent installed --json'],
  ]) {
    await assert.rejects(runCli(program, args), /命令无效/)
  }
  assert.equal(cli.calls.length, 0)
})

test('白名单程序使用绝对路径、受限环境和独立参数，解析 JSON 返回值', async (t) => {
  const cli = mockCli(t)
  const commands = [
    ['meegle', ['auth', 'status', '--format', 'json']],
    ['lark-cli', ['docs', '+fetch', '--doc', '示例 参数 & 符号']],
    ['orca', ['agent', 'installed', '--json']],
  ]
  for (const [program, args] of commands) {
    assert.deepEqual(await runCli(program, [...args]), { ok: true })
  }
  assert.deepEqual(
    cli.calls,
    commands.map(([program, args]) => ({
      program,
      args,
      shell: false,
      timeout: 25_000,
      maxBuffer: 8 * 1024 * 1024,
      absolute: true,
      home: true,
      sanitized: true,
    })),
  )
})

test('隔离宿主凭据与动态库注入，保留桌面会话和系统代理', async (t) => {
  const cli = mockCli(t)
  const keys = ['DYLD_INSERT_LIBRARIES', 'LD_PRELOAD', 'GITHUB_TOKEN', 'LARK_APP_SECRET', 'ELECTRON_RUN_AS_NODE']
  for (const key of keys) process.env[key] = '示例'
  process.env.https_proxy = '示例代理'
  process.env.XDG_RUNTIME_DIR = '/sample/runtime'
  await runCli('orca', ['agent', 'installed', '--json'])
  for (const key of keys) assert.ok(!Object.hasOwn(cli.env, key))
  assert.equal(cli.env.https_proxy, '示例代理')
  assert.equal(cli.env.XDG_RUNTIME_DIR, '/sample/runtime')
  assert.equal(cli.env.HOME, process.env.HOME)
})

test('切换 PATH 后直接使用新目录，不重复执行也不沿用旧路径', async (t) => {
  const cli = mockCli(t)
  for (const path of ['/first', '/second']) {
    process.env.PATH = path
    await runCli('meegle', ['auth', 'status'])
  }
  assert.deepEqual(cli.files, ['/first/meegle', '/second/meegle'])
})

test('自检接受带 BOM 的 JSON，异常输出、权限与脚本缺 Node 分别提示', async (t) => {
  const cli = mockCli(t)
  cli.stdout = '\uFEFF{"authenticated":true}'
  assert.ok((await diagnostics()).project.ok)
  cli.stdout = '内部示例'
  assert.match((await diagnostics()).project.message, /有效 JSON/)
  cli.error = { code: 'EPERM' }
  assert.match((await diagnostics()).docs.message, /执行权限/)
  cli.error = { code: 127 }
  cli.stderr = 'sh: node: not found'
  assert.match((await diagnostics()).project.message, /找不到 Node\.js/)
})

test('未安装时返回可识别的错误码且不尝试执行', async (t) => {
  const cli = mockCli(t)
  cli.available = false
  await assert.rejects(runCli('meegle', ['auth', 'status']), { code: 'ENOENT', message: '找不到 meegle' })
  assert.equal(cli.calls.length, 0)
})

test('失败只保留错误分类和退出码，丢弃命令、标准输出和错误详情', async (t) => {
  const cli = mockCli(t)
  cli.error = Object.assign(new Error('内部示例命令'), { code: 1, cmd: '内部示例参数' })
  cli.stdout = '内部示例响应'
  for (const [reason, message] of [
    ['401', 'unauthorized'],
    ['登录过期', 'unauthorized'],
    ['403', 'permission denied'],
    ['无权限', 'permission denied'],
    ['未知原因', 'CLI 未能完成请求'],
  ]) {
    cli.stderr = reason + ' 内部示例详情'
    await assert.rejects(runCli('meegle', ['auth', 'status']), (error) => {
      assert.equal(error.message, message)
      assert.equal(error.code, 1)
      assert.doesNotMatch(error.stack + JSON.stringify(error), /内部示例/)
      assert.equal(error.cause, undefined)
      return true
    })
  }
  cli.error = null
  await assert.rejects(runCli('meegle', ['auth', 'status']), { message: 'CLI 输出格式无法识别' })
})

test('项目和文档服务只经注入的执行器读取，参数来自校验后的页码和文档地址', async (t) => {
  const cli = mockCli(t)
  const url = 'https://example.feishu.cn/docx/Sample'
  const calls = []
  const responses = [
    { data: { authenticated: true } },
    { data: { total: 0, list: [] } },
    { data: { document: { content: '示例正文' } } },
  ]
  const { project, documents } = createServices(async (program, args) => {
    calls.push([program, ...args])
    return responses.shift()
  })
  await assert.rejects(project.list({ page: '2' }))
  await assert.rejects(documents.fetch('https://example.invalid/docx/Sample'))
  assert.equal(calls.length, 0)
  assert.deepEqual((await project.list({ page: 2 })).items, [])
  assert.equal((await documents.fetch(url + '?source=example')).content, '示例正文')
  assert.deepEqual(calls, [
    ['meegle', 'auth', 'status', '--format', 'json'],
    ['meegle', 'mywork', 'todo', '--action', 'todo', '--page-num', '2', '--format', 'json'],
    [
      'lark-cli',
      'docs',
      '+fetch',
      '--as',
      'user',
      '--doc',
      url,
      '--doc-format',
      'markdown',
      '--format',
      'json',
    ],
  ])
  assert.equal(cli.calls.length, 0)
})

test('默认服务把 CLI 失败转换为安全的用户提示', async (t) => {
  const cli = mockCli(t)
  const { project, documents } = createServices()
  cli.error = Object.assign(new Error('内部示例命令'), { code: 1 })
  for (const [code, hint] of [
    ['401', /登录/],
    ['403', /权限/],
  ]) {
    cli.stderr = code + ' 内部示例详情'
    await assert.rejects(
      project.list(),
      (error) => hint.test(error.message) && !error.message.includes('内部示例'),
    )
  }
  await assert.rejects(
    documents.fetch('https://example.feishu.cn/wiki/Sample'),
    (error) => /文档读取失败/.test(error.message) && !error.message.includes('内部示例'),
  )
  assert.equal(cli.calls.length, 3)
})

const ready = {
  meegle: { code: 0, data: { authenticated: true, host: '内部示例' } },
  'lark-cli': {
    identity: 'user',
    identities: { user: { status: 'ready', tokenStatus: 'valid', userName: '内部示例', openId: '内部示例' } },
  },
  orca: { ok: true, result: { agents: [{ id: 'demo', name: '内部示例' }] } },
}

test('默认服务的待办、链接解析、工作项和文档读取均通过命令校验', async (t) => {
  const cli = mockCli(t)
  cli.replies = {
    'auth status': { authenticated: true, host: 'project.example.test' },
    'mywork todo': { total: 0, list: [] },
    'url decode': { url_kind: 'workitem_detail', simple_name: 'sample', work_item_id: '12' },
    'project search': { projects: [{ simple_name: 'sample', project_key: 'demo' }] },
    'workitem get': { work_item_attribute: { work_item_id: '12', owned_project: { key: 'demo' } } },
    'docs +fetch': { document: { content: '示例正文' } },
  }
  const { project, documents } = createServices()
  assert.equal((await project.list()).total, 0)
  const ref = await project.resolve('https://project.example.test/sample/story/detail/12')
  assert.equal((await project.detail(ref)).id, '12')
  assert.equal((await documents.fetch('https://example.feishu.cn/docx/Sample')).content, '示例正文')
  assert.equal(cli.calls.length, 8)
  assert.ok(cli.calls.every((call) => !call.shell && call.sanitized))
})

test('默认自检只调用三条只读命令，既不回显身份也不输出 Agent 详情', async (t) => {
  const cli = mockCli(t)
  cli.replies = ready
  const report = await diagnostics()
  assert.deepEqual(cli.calls.map(({ program, args }) => [program, ...args]), [
    ['meegle', 'auth', 'status', '--format', 'json'],
    ['lark-cli', 'auth', 'status', '--json'],
    ['orca', 'agent', 'installed', '--json'],
  ])
  assert.deepEqual(Object.keys(report), ['project', 'docs', 'orca'])
  for (const row of Object.values(report)) {
    assert.deepEqual(Object.keys(row), ['ok', 'message'])
    assert.equal(row.ok, true)
    assert.match(row.message, /[\u3400-\u9fff]/u)
  }
  assert.doesNotMatch(JSON.stringify(report), /内部示例|demo/)
})

test('Mac 图形环境补齐 Node 链接目标、版本目录、用户安装路径与 Orca 应用包', async (t) => {
  const cli = mockCli(t)
  cli.replies = ready
  cli.directory = '/usr/bin/meegle'
  cli.installed = [
    cli.directory,
    '/sample/home/.nvm/versions/node/v22.9.0/bin/meegle',
    '/sample/home/.nvm/versions/node/v22.10.0/bin/meegle',
    '/sample/node/bin/lark-cli',
    '/Applications/Orca.app/Contents/Resources/bin/orca',
  ]
  await diagnostics()
  assert.deepEqual(cli.files, cli.installed.slice(2))
  assert.ok(cli.dirs.every(posix.isAbsolute))
  assert.ok(!cli.dirs.includes(process.cwd()))
  assert.ok(!cli.dirs.some((dir) => dir.includes('/node_modules/.bin')))
  assert.ok(!cli.dirs.some((dir) => dir.includes('v23.0.0')))
  cli.installed = [
    '/sample/home/.npm-global/bin/meegle',
    '/sample/home/Library/Application Support/fnm/node-versions/v22.12.0/installation/bin/lark-cli',
    '/sample/home/Applications/Orca.app/Contents/Resources/bin/orca',
  ]
  await diagnostics()
  assert.deepEqual(cli.files.slice(3), cli.installed)
})

test('项目、文档与 Agent 自检独立失败，任何原始报错都不得透传', async () => {
  for (const [program, field] of [['meegle', 'project'], ['lark-cli', 'docs'], ['orca', 'orca']]) {
    const report = await diagnostics((name) => {
      if (name === program) throw Object.assign(new Error('内部示例'), { code: 'ENOENT', stderr: '内部示例' })
      return ready[name]
    })
    assert.match(report[field].message, /找不到/)
    assert.doesNotMatch(JSON.stringify(report), /内部示例/)
    for (const [key, row] of Object.entries(report)) assert.equal(row.ok, key !== field)
  }
  const failed = await diagnostics(async () => {
    throw new Error('内部示例')
  })
  assert.ok(Object.values(failed).every(({ ok }) => ok === false))
  assert.doesNotMatch(JSON.stringify(failed), /内部示例/)
})

test('只认明确成功的项目登录和用户身份，拒绝过期登录、应用身份和异常响应', async () => {
  const reportFor = (replies) => diagnostics((program) => replies[program] ?? ready[program])
  for (const meegle of [
    { authenticated: false },
    { authenticated: 'true' },
    { err_code: '1', data: { authenticated: true } },
    { success: false, data: { authenticated: true } },
    { error: '内部示例', authenticated: true },
  ]) {
    assert.equal((await reportFor({ meegle })).project.ok, false)
  }
  for (const docs of [
    { identity: 'bot', identities: { bot: { status: 'ready' } } },
    { identity: 'user', verified: true },
    { identities: { user: { status: 'missing' } } },
    { identities: { user: { status: 'ready', tokenStatus: 'expired' } } },
    { identities: { user: { status: 'needs_refresh', tokenStatus: 'expired' } } },
    { identities: { user: { status: 'verify_failed' } } },
    { ok: false, data: ready['lark-cli'] },
  ]) {
    assert.equal((await reportFor({ 'lark-cli': docs })).docs.ok, false)
  }
  const report = await reportFor({
    meegle: { authenticated: true },
    'lark-cli': { data: { identities: { user: { status: 'needs_refresh' } } } },
    orca: { hostId: 'local', agents: [{ id: 'demo' }] },
  })
  assert.ok(Object.values(report).every(({ ok }) => ok))
  assert.match(report.docs.message, /续期/)
})

test('首次连接分别提示项目登录、文档应用配置和用户授权', async () => {
  for (const [status, hint] of [['not_configured', /config init/], ['missing', /auth login/]]) {
    const report = await diagnostics((program) => ({
      meegle: { authenticated: false },
      'lark-cli': { identities: { user: { status } } },
      orca: ready.orca,
    })[program])
    assert.match(report.project.message, /meegle auth login/)
    assert.match(report.docs.message, hint)
    assert.ok(report.orca.ok)
  }
})

test('禁止连接配对环境，拒绝远端、空名单和缺少有效编号的 Agent', async (t) => {
  const cli = mockCli(t)
  for (const orca of [
    { ok: false, result: ready.orca.result },
    { ...ready.orca, hostId: 'remote' },
    { result: { ...ready.orca.result, hostId: 'remote' } },
    { agents: [] },
    { agents: [null, {}, { id: '  ' }, { id: 1 }] },
    { agents: '内部示例' },
    {},
  ]) {
    const report = await diagnostics((program) => (program === 'orca' ? orca : ready[program]))
    assert.equal(report.orca.ok, false)
  }
  for (const name of ['ORCA_ENVIRONMENT', 'ORCA_PAIRING_CODE', 'ORCA_REMOTE_PAIRING', 'Orca_Pairing_Code']) {
    process.env[name] = '内部示例'
    const calls = []
    const report = await diagnostics((program) => {
      calls.push(program)
      return ready[program]
    })
    assert.deepEqual(calls, ['meegle', 'lark-cli'])
    assert.equal(report.orca.ok, false)
    assert.match(report.orca.message, /本机/)
    await assert.rejects(runCli('orca', ['agent', 'installed', '--json']), /本机/)
    delete process.env[name]
  }
  assert.equal(cli.calls.length, 0)
})

test('安装不完整、Node 缺失和超时分别给出处理建议', async (t) => {
  const cli = mockCli(t)
  cli.installed = []
  cli.denied = '/usr/bin/meegle'
  const missing = await diagnostics()
  assert.match(missing.project.message, /执行权限/)
  assert.match(missing.docs.message, /找不到 lark-cli/)
  assert.equal(cli.calls.length, 0)
  cli.installed = null
  cli.error = { code: 127 }
  cli.stderr = 'env: node: No such file or directory'
  assert.match((await diagnostics()).docs.message, /Node\.js/)
  cli.error = { killed: true }
  assert.match((await diagnostics()).orca.message, /超时/)
})

test('macOS 未找到工具后直接重试可发现新安装的 Node 版本目录', async (t) => {
  const cli = mockCli(t)
  cli.versions = []
  cli.installed = ['/usr/bin/orca', '/usr/bin/lark-cli']
  cli.replies = ready
  assert.match((await diagnostics()).project.message, /找不到 meegle/)
  assert.deepEqual(cli.files, ['/usr/bin/lark-cli', '/usr/bin/orca'])
  cli.versions.push('v22.15.0')
  cli.installed.push('/sample/home/.nvm/versions/node/v22.15.0/bin/meegle')
  assert.deepEqual(await runCli('meegle', ['auth', 'status']), ready.meegle)
  assert.equal(cli.files.at(-1), cli.installed.at(-1))
  assert.equal(cli.calls.length, 3)
})

test('脚本缺少 Node 时不自动重放命令，重试时刷新子进程 PATH', async (t) => {
  const cli = mockCli(t)
  cli.versions = []
  cli.error = { code: 127 }
  cli.stderr = '/usr/bin/env: ‘node’: No such file or directory'
  await assert.rejects(runCli('meegle', ['auth', 'status']), { code: 'NO_NODE' })
  assert.equal(cli.calls.length, 1)
  cli.error = null
  cli.versions.push('v22.16.0')
  await runCli('meegle', ['auth', 'status'])
  assert.ok(cli.dirs.includes('/sample/home/.nvm/versions/node/v22.16.0/bin'))
})

test('Linux 自检和故障提示都使用 orca-ide', async (t) => {
  Object.defineProperty(process, 'platform', { value: 'linux' })
  const cli = mockCli(t)
  cli.installed = ['/usr/bin/orca']
  assert.match((await diagnostics()).orca.message, /找不到 orca-ide/)
  assert.deepEqual(cli.files, [])
  cli.installed.push('/usr/bin/orca-ide')
  cli.error = { code: 1 }
  assert.match((await diagnostics()).orca.message, /orca-ide agent installed --json/)
  assert.deepEqual(cli.files, ['/usr/bin/orca-ide'])
})

test('Windows 自检隔离混写环境变量，独立程序、npm 和 Orca 启动器均使用独立参数', async (t) => {
  Object.defineProperty(process, 'platform', { value: 'win32' })
  process.env = {
    HOME: 'C:\\用户', Path: 'C:\\工具;C:\\Program Files\\nodejs', APPDATA: 'C:\\用户\\Roaming',
    LOCALAPPDATA: 'C:\\用户\\Local', Node_Options: '示例', Orca_Cli_Command: '示例', Feishu_Bot_App_Secret: '示例',
  }
  const cli = mockCli(t)
  const entry = 'C:\\用户\\Roaming\\npm\\node_modules\\@larksuite\\cli\\scripts\\run.js'
  const launcher = 'C:\\用户\\Local\\Programs\\Orca\\resources\\bin\\orca.cmd'
  cli.installed = ['C:\\工具\\meegle.exe', entry, launcher]
  assert.match((await diagnostics()).docs.message, /Node\.js/)
  cli.installed.push('C:\\Program Files\\nodejs\\node.exe')
  await diagnostics()
  assert.deepEqual(cli.files.slice(-3), [cli.installed[0], cli.installed[3], 'C:\\Windows\\System32\\cmd.exe'])
  assert.deepEqual(cli.calls.at(-2).args, [entry, 'auth', 'status', '--json'])
  assert.deepEqual(cli.calls.at(-1).args, ['/d', '/s', '/c', '""' + launcher + '" agent installed --json"'])
  assert.ok(cli.dirs.includes('C:\\Program Files\\nodejs'))
  assert.ok(cli.calls.every((call) => call.shell === false && call.absolute && call.sanitized))
})
