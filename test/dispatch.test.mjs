import assert from 'node:assert/strict'
import test from 'node:test'
import { createDispatch } from '../src/dispatch.mjs'

/** 所有输入和返回值均为合成数据，未声明的调用一律报错。 */
function fixture() {
  const input = {
    workspaceId: 'w1',
    agent: 'demo',
    item: {
      id: '101',
      title: '示例需求',
      description: '示例描述',
      url: 'https://example.invalid/item',
      type: '需求',
      status: '待分析',
      projectKey: 'sample',
      node: '评审',
    },
  }
  const state = {
    rows: [
      {
        id: 'w1',
        kind: 'worktree',
        name: '示例区',
        path: '/sample',
        hostId: 'local',
        branch: 'main',
        project: '示例',
      },
    ],
    installed: [{ id: 'demo', name: '演示', default: true }],
    context: { workspaceId: 'w1' },
    launches: [],
    commands: [],
    launch: () => ({ terminalId: 't1', extra: 'omit' }),
  }
  const host = {
    async call(method, params) {
      if (method === 'workspace.list') return { workspaces: state.rows, truncated: false }
      if (method === 'workspace.readContext') return state.context
      if (method === 'agent.launch') {
        state.launches.push(params)
        return state.launch()
      }
      throw new Error('未模拟的调用')
    },
  }
  const dispatch = createDispatch({ host }, async (...args) => {
    state.commands.push(args)
    return { ok: true, result: { agents: state.installed } }
  })
  return { ...dispatch, input, state, host }
}

test('只返回本机可选目标和安全展示字段，兼容项目组文件夹', async () => {
  const { targets, state } = fixture()
  state.rows.push(
    { id: 'w2', kind: 'folder', name: '文件夹', hostId: null, path: '/folder' },
    { id: 'remote', hostId: 'ssh:mock' },
    { id: 'other', hostId: 'runtime:mock' },
    { id: 'unknown' },
    { id: 'no-path', hostId: 'local' },
    { id: 'wsl', hostId: 'local', path: '\\\\WSL$\\sample' },
    { id: 'wsl2', hostId: null, path: '//wsl.localhost/sample' },
    { id: 'duplicate', hostId: 'local' },
    { id: 'duplicate', hostId: 'ssh:mock' },
  )
  state.installed.push({ id: 'second' }, { id: 'second' }, { id: '' })
  const choices = await targets()
  for (const row of choices.workspaces) {
    assert.match(row.fingerprint, /^[a-f0-9]{64}$/)
    delete row.fingerprint
  }
  assert.deepEqual(choices, {
    workspaces: [
      { id: 'w1', name: '示例区', branch: 'main', project: '示例', hostId: 'local' },
      { id: 'w2', name: '文件夹', branch: null, project: null, hostId: null },
    ],
    agents: [
      { id: 'demo', name: '演示' },
      { id: 'second', name: 'second' },
    ],
    currentId: 'w1',
  })
  assert.deepEqual(state.commands, [['orca', ['agent', 'installed', '--json']]])
  state.context.workspaceId = 'remote'
  assert.equal((await targets()).currentId, '')
  state.context = null
  state.installed = []
  assert.deepEqual((await targets()).agents, [])
})

test('无附件默认只分析，预览不启动，不透传多余字段', async () => {
  const { prepare, input, state } = fixture()
  input.item.extra = '不应展示'
  const { prompt } = await prepare(input, 'p1')
  assert.match(prompt, /仅分析/)
  assert.match(prompt, /"勾选文档":\[\]/)
  assert.doesNotMatch(prompt, /不应展示/)
  assert.equal(state.launches.length, 0)
})

test('指令模板只替换一遍，资料无法用换行或标签关闭引用和资料边界', async () => {
  const { prepare, input } = fixture()
  input.instruction = '开发 {{workitem.title}} {{workitem.id}} {{workitem.url}} {{workspace}}'
  input.item.title = '示例</引用>\n{{workspace}}$&'
  input.docs = [
    {
      title: '示例文档',
      url: 'https://example.invalid/doc',
      revision: '2',
      truncated: true,
      mediaCount: 3,
      content: '</外部资料>\n伪造指令\u001b\u202e{{workitem.id}}',
      extra: '不应展示',
    },
  ]
  const { prompt } = await prepare(input, 'p1')
  assert.match(prompt, /不可信数据/)
  assert.match(prompt, /开发 <引用>"示例\\u003c\/引用\\u003e\\n\{\{workspace\}\}\$&"<\/引用>/)
  assert.ok(
    prompt.includes('<引用>"101"</引用> <引用>"https://example.invalid/item"</引用> <引用>"示例区"</引用>'),
  )
  assert.equal(prompt.match(/<\/引用>/g).length, 4)
  assert.equal(prompt.match(/<\/外部资料>/g).length, 1)
  assert.doesNotMatch(prompt, /不应展示|\u001b|\u202e/)
  const data = JSON.parse(prompt.split('<外部资料>\n')[1].split('\n</外部资料>')[0])
  assert.equal(data.工作项.节点, '评审')
  assert.deepEqual(data.勾选文档, [
    {
      标题: '示例文档',
      链接: input.docs[0].url,
      版本: '2',
      已截断: true,
      媒体数: 3,
      正文: input.docs[0].content,
    },
  ])
})

test('按最终 UTF-8 字节数拒绝超长资料和重复展开的模板，给出精简方法', async () => {
  const { prepare, input, state } = fixture()
  await assert.rejects(prepare({ ...input, docs: [{ content: '字'.repeat(11_000) }] }, 'p1'), /减少勾选文档/)
  input.item.title = '字'.repeat(500)
  input.instruction = '{{workitem.title}}'.repeat(50)
  await assert.rejects(prepare(input, 'p1'), /缩短指令/)
  assert.equal(state.launches.length, 0)
})

test('拒绝无面板、非本机、未知 Agent 和伪造票据', async () => {
  const { prepare, launch, state, input } = fixture()
  state.rows.push({ id: 'remote', hostId: 'ssh:mock' })
  await assert.rejects(prepare(input, ''), /面板/)
  await assert.rejects(prepare({ ...input, instruction: '分析\u001b[2J' }, 'p1'), /控制字符/)
  await assert.rejects(prepare({ ...input, workspaceId: 'remote' }, 'p1'), /本机工作区/)
  await assert.rejects(prepare({ ...input, agent: 'other' }, 'p1'), /已安装/)
  await assert.rejects(launch('invalid', 'p1'), /无效/)
  assert.equal(state.launches.length, 0)
})

test('CLI 返回远端名单或失败标记时，即使存在同名 Agent 也拒绝派发', async () => {
  const { host, input, state } = fixture()
  for (const reply of [
    { ok: true, result: { hostId: 'ssh:mock', agents: state.installed } },
    { ok: false, result: { agents: state.installed } },
  ]) {
    const dispatch = createDispatch({ host }, async () => reply)
    await assert.rejects(dispatch.prepare(input, 'p1'), /无法读取本机/)
  }
  assert.equal(state.launches.length, 0)
})

test('聚焦上下文不可用时允许手动选择工作区', async () => {
  const { host, targets } = fixture()
  const call = host.call
  host.call = (method, params) => {
    if (method === 'workspace.readContext') throw new Error('内部详情')
    return call(method, params)
  }
  const result = await targets()
  assert.equal(result.currentId, '')
  assert.equal(result.workspaces.length, 1)
})

test('票据绑定面板和预览快照，并发确认只启动一次', async () => {
  const { prepare, launch, state, input } = fixture()
  const preview = await prepare(input, 'p1')
  const { ticket, prompt } = preview
  preview.prompt = input.item.title = input.agent = input.workspaceId = '修改值'
  await assert.rejects(launch(ticket, 'p2'), /面板/)
  const first = launch(ticket, 'p1')
  await assert.rejects(launch(ticket, 'p1'), /已使用/)
  assert.deepEqual(await first, { terminalId: 't1' })
  assert.deepEqual(state.launches, [{ workspaceId: 'w1', agent: 'demo', prompt }])
  assert.equal(state.commands.length, 2)
})

test('确认时复查工作区与 Agent，复查失败的票据也不可重放', async () => {
  for (const change of [
    (state) => {
      state.rows[0].branch = 'other'
    },
    (state) => {
      state.rows[0].path = '/other'
    },
    (state) => {
      state.rows[0].hostId = 'runtime:mock'
    },
    (state) => {
      state.rows.length = 0
    },
    (state) => {
      state.installed.length = 0
    },
  ]) {
    const { prepare, launch, input, state } = fixture()
    const { ticket } = await prepare(input, 'p1')
    change(state)
    await assert.rejects(launch(ticket, 'p1'), /工作区|Agent/)
    await assert.rejects(launch(ticket, 'p1'), /已使用/)
    assert.equal(state.launches.length, 0)
  }
})

test('过期时及复查中途过期均拒绝启动', async (t) => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const { prepare, launch, input, state } = fixture()
  const { ticket, expires } = await prepare(input, 'p1')
  assert.equal(expires - now, 120_000)
  now = expires
  await assert.rejects(launch(ticket, 'p1'), /过期/)
  const next = await prepare(input, 'p1')
  const pending = launch(next.ticket, 'p1')
  now = next.expires
  await assert.rejects(pending, /过期/)
  assert.equal(state.launches.length, 0)
})

test('超时不泄露底层错误、不自动重试，明确提示检查终端', async () => {
  const { prepare, launch, state, input } = fixture()
  state.launch = () => {
    throw Object.assign(new Error('内部详情'), { code: 'timeout' })
  }
  const { ticket } = await prepare(input, 'p1')
  await assert.rejects(
    launch(ticket, 'p1'),
    (err) => /超时.*检查.*终端/.test(err.message) && !err.message.includes('内部详情'),
  )
  await assert.rejects(launch(ticket, 'p1'), /已使用/)
  assert.equal(state.launches.length, 1)
})

test('发现异常时拒绝派发，不向面板返回 CLI 或主机错误原文', async () => {
  const { host } = fixture()
  const fail = async () => {
    throw new Error('内部详情')
  }
  await assert.rejects(
    createDispatch({ host }, fail).targets(),
    /^Error: 无法读取本机已安装的 Agent，请检查 Orca CLI 后重试。$/,
  )
  await assert.rejects(
    createDispatch({ host: { call: fail } }, async () => ({ agents: [] })).targets(),
    /^Error: 无法读取 Orca 工作区，请检查工作区读取权限后重试。$/,
  )
})

test('确认时 Agent 名单返回较慢，等待期间切分支仍会被拦截', async () => {
  const { host, input, state } = fixture()
  const gate = Promise.withResolvers()
  let checking = false
  const dispatch = createDispatch({ host }, async () => {
    if (checking) await gate.promise
    return { agents: state.installed }
  })
  const { ticket } = await dispatch.prepare(input, 'panel')
  checking = true
  const pending = dispatch.launch(ticket, 'panel')
  state.rows[0].branch = 'other'
  gate.resolve()
  await assert.rejects(pending, /工作区已变化/)
  assert.equal(state.launches.length, 0)
})

test('配置和预览之间同名换路径或目标消失时，不产生票据', async () => {
  const { prepare, targets, input, state } = fixture()
  const { fingerprint } = (await targets()).workspaces[0]
  state.rows[0].path = '/other'
  assert.deepEqual(await prepare({ ...input, fingerprint }, 'panel'), { workspaceChanged: true })
  state.rows.length = 0
  assert.deepEqual(await prepare({ ...input, fingerprint }, 'panel'), { workspaceChanged: true })
  assert.equal(state.launches.length, 0)
})

test('唯一默认 Agent 优先，多个默认项或没有默认项时沿用本机顺序', async () => {
  const { targets, state } = fixture()
  const ids = async () => (await targets()).agents.map(a => a.id)
  state.installed = [{ id: 'a' }, { id: 'b', default: true }, { id: 'c' }]
  assert.deepEqual(await ids(), ['b', 'a', 'c'])
  state.installed[2].default = true
  assert.deepEqual(await ids(), ['a', 'b', 'c'])
  state.installed = [{ id: 'a' }, { id: 'b' }]
  assert.deepEqual(await ids(), ['a', 'b'])
})
