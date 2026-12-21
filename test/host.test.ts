import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as service from '../src/worker.mjs'
import { createDispatch } from '../src/dispatch.mjs'

test('个人模板可在面板和主标签页共用，未生成的预览不能派发', async () => {
  const host = mockHost({ storage: {} })
  const worker = await mountWorker(service, { host })
  assert.deepEqual(await worker.request('desk.template', { value: '只做需求分析' }), {
    ok: true,
    data: '只做需求分析',
  })
  assert.deepEqual(await worker.request('desk.template', {}), { ok: true, data: '只做需求分析' })
  const result = await worker.request('desk.launch', { ticket: 'invalid' })
  assert.equal(result.ok, false)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('宿主按用户操作导出、预览并跳过已存储数据', async () => {
  const host = mockHost({ storage: { custom: '个人模板', stars: ['sample:1'] } })
  const worker = await mountWorker(service, { host })
  const result = await worker.request('desk.transfer', {op:'export'})
  assert.equal(result.ok,true)
  const preview = await worker.request('desk.transfer', {op:'preview',text:result.data.text})
  assert.equal(preview.data.skipped,2)
  assert.equal(preview.data.count,0)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('仅用插件存储权限跨实例迁移，同名工作区按项目和工作项保留关联', async () => {
  const capabilities = ['storage:own'] as const
  const sourceHost = mockHost({
    capabilities: [...capabilities],
    storage: {
      stars: ['demo:1', 'other:1'], custom: '来源模板',
      'binding:demo:1': { workspaceId: 'a', name: '同名' },
      'binding:other:1': { workspaceId: 'b', name: '同名', path: '排除' },
      'activity:v1': [{ uid: 'u', id: '1', projectKey: 'demo', workspaceId: 'a', terminalId: 't', agent: 'a', at: 1, prompt: '排除' }],
      rules: { developing: ['排除'] }, 'binding:unknown': '排除',
    },
  })
  const local = { custom: '目标模板', 'binding:demo:1': { workspaceId: 'local', name: '同名' } }
  const targetHost = mockHost({ capabilities: [...capabilities], storage: local })
  const source = await mountWorker(service, { host: sourceHost })
  const target = await mountWorker(service, { host: targetHost })
  try {
    const file = await source.request('desk.transfer', { op: 'export' })
    assert.equal(file.ok, true)
    assert.equal(file.data.text.includes('排除'), false)
    assert.deepEqual(sourceHost.callsOf('storage.get').map(({ key }) => key).sort(),
      ['activity:v1', 'binding:demo:1', 'binding:other:1', 'custom', 'stars'])
    const request = { op: 'preview', text: file.data.text }
    const plan = await target.request('desk.transfer', request)
    assert.equal(plan.data.skipped, 2)
    assert.equal(plan.data.count, 3)
    assert.deepEqual(targetHost.callsOf('storage.set'), [])
    const confirm = { op: 'apply', token: plan.data.token }
    assert.equal((await source.request('desk.transfer', confirm)).ok, false)
    assert.equal((await target.request('desk.transfer', confirm)).ok, true)
    assert.equal((await target.request('desk.transfer', confirm)).ok, false)
    const saved = targetHost.data().storage
    assert.equal(saved.custom, '目标模板')
    assert.deepEqual(saved.stars, ['demo:1', 'other:1'])
    assert.deepEqual(saved['binding:demo:1'], local['binding:demo:1'])
    assert.deepEqual(saved['binding:other:1'], { workspaceId: 'b', name: '同名' })
    assert.equal(saved['activity:v1'][0].uid, 'u')
    assert.equal((await target.request('desk.transfer', request)).data.count, 0)
    assert.deepEqual(sourceHost.callsOf('storage.set'), [])
    for (const host of [sourceHost, targetHost]) {
      assert.deepEqual(host.refusals, [])
      assert.ok(host.calls.every(({ method }) => ['storage.keys', 'storage.get', 'storage.set'].includes(method)))
    }
  } finally {
    await source.deactivate()
    await target.deactivate()
  }
})

test('缺少插件存储权限时拒绝导出和预览，不能读取或写入记录', async () => {
  const host = mockHost({ capabilities: [], storage: { custom: '保留' } })
  const worker = await mountWorker(service, { host })
  try {
    const text = JSON.stringify({ format: 'feishu-desk/1', data: { stars: ['demo:1'] } })
    for (const op of ['export', 'preview']) {
      const result = await worker.request('desk.transfer', { op, text })
      assert.equal(result.ok, false)
      assert.match(result.error, /存储权限/)
    }
    assert.deepEqual(host.calls.map(({ method }) => method), ['storage.keys', 'storage.keys'])
    assert.deepEqual(host.refusals.map(({ code }) => code), ['capability_denied', 'capability_denied'])
  } finally {
    await worker.deactivate()
  }
})

test('仅工作区和私有存储权限也能绑定、重开和反查，不调用 Agent', async () => {
  const ws = { id: 'local', name: '示例', path: '/example', kind: 'worktree', branch: 'main', hostId: 'local' }
  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write', 'storage:own'],
    results: {
      'workspace.list': { workspaces: [ws], truncated: false },
      'workspace.readContext': { workspaceId: ws.id, displayName: ws.name, branch: ws.branch, terminals: [] },
      'workspace.open': { opened: true },
    },
  })
  const ref = { projectKey: 'demo', id: '1' }
  const plugin = {
    default(orca) {
      const project = { detail: async () => ({ ...ref, title: '合成示例', description: '' }) }
      const api = service.handlers(orca, { project }, {})
      for (const name of ['detail', 'workspaceChoices', 'bind', 'openWorkspace', 'workspaceItems']) {
        orca.panels.handle('desk.' + name, (input, ctx) => api[name](input, ctx.panel.id))
      }
    },
  }
  const first = await mountWorker(plugin, { host })
  try {
    const { token } = await first.request('desk.detail', { ref })
    const { targetVersion } = await first.request('desk.workspaceChoices', { token })
    await first.request('desk.bind', { token, workspaceId: ws.id, targetVersion })
  } finally {
    await first.deactivate()
  }
  const next = await mountWorker(plugin, { host })
  try {
    const { token, saved } = await next.request('desk.detail', { ref })
    assert.equal(saved.branch, 'main')
    assert.deepEqual(await next.request('desk.openWorkspace', { token }), { opened: true })
    const { items } = await next.request('desk.workspaceItems', {})
    assert.equal(items.length, 1)
    assert.equal(items[0].id, ref.id)
    assert.equal(items[0].verified, true)
    assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: ws.id }])
    assert.ok(host.calls.every(({ method }) => /^(workspace|storage)\./.test(method)))
    assert.deepEqual(host.refusals, [])
  } finally {
    await next.deactivate()
  }
})

test('清单授权覆盖派发、状态核验、返回原工作区和终端', async () => {
  const ws = { id: 'w', name: '示例', path: '/sample', kind: 'worktree', hostId: 'local', branch: 'main' }
  const target = { workspaceId: ws.id, agent: 'codex' }
  const host = mockHost({ results: {
    'workspace.list': { workspaces: [ws], truncated: false },
    'workspace.readContext': { workspaceId: ws.id, displayName: ws.name, branch: ws.branch, terminals: [] },
    'agent.launch': { terminalId: 't' },
    'agents.list': { agents: [
      { terminalId: 't', agent: target.agent, state: 'working', stateStartedAt: Date.now(), title: null },
    ] },
    'workspace.open': { opened: true },
    'terminal.list': { terminals: [{ id: 't' }], truncated: false },
    'terminal.focus': { focused: true },
  } })
  // 使用 Orca 的权限和参数检查，只替换需要本机账号的命令。
  const worker = await mountWorker({
    default(orca) {
      const project = { detail: async () => ({
        id: '1', projectKey: 'demo', title: '示例', description: 'https://example.feishu.cn/docx/One',
      }) }
      const documents = { fetch: async url => ({ url, content: '## 选中章节\n正文\n## 未选部分\n不传出' }) }
      const dispatch = createDispatch(orca, async () => ({ agents: [{ id: target.agent }] }))
      const api = service.handlers(orca, { project, documents }, dispatch)
      for (const name of ['detail', 'document', 'targets', 'prepare', 'launch', 'activity', 'openActivity']) {
        orca.panels.handle('desk.' + name, (input, ctx) => api[name](input, ctx.panel.id))
      }
    },
  }, { host })
  try {
    const { token } = await worker.request('desk.detail', { ref: { id: '1', projectKey: 'demo' } })
    const { targetVersion } = await worker.request('desk.targets', { token })
    const { snapshot } = await worker.request('desk.document', { token, index: 0 })
    const indices = [{ index: 0, snapshot, sections: [0] }]
    const { ticket, prompt } = await worker.request('desk.prepare', { token, targetVersion, indices, ...target })
    assert.equal(prompt.includes('选中章节'), true)
    assert.equal(prompt.includes('未选部分'), false)
    const receipt = await worker.request('desk.launch', { ticket })
    assert.equal(receipt.terminalId, 't')
    const [row] = await worker.request('desk.activity', {})
    assert.equal(row.state, 'working')
    const result = await worker.request('desk.openActivity', { uid: row.uid })
    assert.equal(result.focused, true)
    assert.deepEqual(host.callsOf('agent.launch'), [{ ...target, prompt }])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})
