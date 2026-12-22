import assert from 'node:assert/strict'
import test from 'node:test'
import { createActivity } from '../src/activity.mjs'
import { localWorkspaces } from '../src/workspaces.mjs'

const dispatch = {
  item: {
    id: '90071992547409930',
    projectKey: 'sample',
    projectName: '示例项目',
    title: '示例需求',
    type: '需求',
    status: '开发中',
    node: '评审',
    description: '不保存工作项正文',
    url: '不保存原链接',
  },
  workspaceId: 'w1',
  terminalId: 't1',
  agent: 'demo',
  prompt: '不保存提示词',
  docs: [{ content: '不保存文档正文' }],
}

/** 模拟存储的 JSON 边界，记录所有主机调用以检查有无派发或终端写操作。 */
function fixture() {
  const data = new Map()
  const calls = []
  const workspaces = [
    { id: 'w1', kind: 'worktree', name: '示例区', hostId: 'local', path: '/sample', branch: 'main' },
    { id: 'w2', kind: 'folder', name: '文件夹', hostId: null, path: '/folder', branch: null },
  ]
  const agents = { w1: [], w2: [] }
  const methods = {
    'workspace.list': () => ({ workspaces, truncated: false }),
    'agents.list': ({ workspaceId }) => ({ agents: agents[workspaceId] }),
    'workspace.open': () => ({ opened: true }),
    'terminal.list': () => ({ terminals: [{ id: 't1' }], truncated: false }),
    'terminal.focus': () => ({ focused: true }),
  }
  const orca = {
    api: { major: 1, minor: 10 },
    storage: {
      get: async (key) => structuredClone(data.get(key) ?? null),
      set: async (key, value) => data.set(key, structuredClone(value)),
      delete: async (key) => data.delete(key),
    },
    host: {
      async call(method, params) {
        calls.push([method, params])
        return methods[method](params)
      },
    },
  }
  const activity = createActivity(orca)
  function record({ workspaceId, ...args }) {
    const workspace = localWorkspaces(workspaces).get(workspaceId) ?? { id: workspaceId }
    return activity.record({ workspace, ...args })
  }
  return { ...activity, record, orca, data, calls, methods, workspaces, agents }
}

function denied() {
  throw new Error('不应透传的宿主错误')
}

test('记录模板类型，旧派发和不认识的模板不补类型或存储任意文本', async () => {
  const { record, orca, data } = fixture()
  await record({ ...dispatch, mode: 'bug' })
  await record({ ...dispatch, terminalId: 't2', mode: '不保存指令正文' })
  await record({ ...dispatch, terminalId: 't3' })
  const rows = await createActivity(orca).list()
  assert.equal(rows.find(r => r.terminalId === 't1').mode, 'bug')
  assert.equal(rows.filter(r => Object.hasOwn(r, 'mode')).length, 1)
  assert.doesNotMatch(JSON.stringify(data.get('activity:v1')), /不保存/)
})

test('只持久化派发元数据，重建后按派发时间倒序，状态来自实时核验', async (t) => {
  const { orca, data, calls, agents, record, list } = fixture()
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  assert.deepEqual(await list(), [])
  assert.deepEqual(calls, [])
  await record(dispatch)
  now = 2000
  await record({ ...dispatch, workspaceId: 'w2', item: { ...dispatch.item, status: ' ' } })
  agents.w1.push({
    terminalId: 't1',
    agent: 'demo',
    state: 'working',
    stateStartedAt: 1500,
    task: { title: '不保存会话任务' },
    sessionId: '不保存会话标识',
  })
  const rows = await createActivity(orca).list()
  assert.equal(rows.length, 2)
  const [folder, worktree] = rows
  assert.notEqual(folder.uid, worktree.uid)
  assert.equal(typeof worktree.uid, 'string')
  assert.deepEqual(worktree, {
    uid: worktree.uid,
    id: dispatch.item.id,
    projectKey: 'sample',
    projectName: '示例项目',
    title: '示例需求',
    type: '需求',
    stage: '开发中',
    workspaceId: 'w1',
    workspaceName: '示例区',
    branch: 'main',
    terminalId: 't1',
    agent: 'demo',
    at: 1000,
    state: 'working',
    stateAt: 1500,
    available: true,
  })
  assert.equal(folder.at, 2000)
  assert.equal(folder.stage, '评审')
  assert.equal(folder.available, true)
  assert.equal(folder.branch, '')
  assert.equal(folder.state, 'unknown')
  assert.ok(!('stateAt' in folder))
  assert.doesNotMatch(JSON.stringify([...data.values()]), /不保存|\/sample|\/folder|working|stateAt/)
  assert.deepEqual(await list(), rows)
})

test('同区只查询一次，严格区分同工作区的不同终端与跨工作区同标识终端', async () => {
  const { record, list, agents, calls } = fixture()
  await Promise.all([
    record(dispatch),
    record({ ...dispatch, terminalId: 't2' }),
    record({ ...dispatch, workspaceId: 'w2' }),
  ])
  agents.w1.push(
    { terminalId: null, agent: 'demo', state: 'working' },
    { terminalId: 'other', agent: 'demo', state: 'working' },
    { terminalId: 't2', agent: 'demo', state: 'waiting', stateStartedAt: 100 },
  )
  agents.w2.push({ terminalId: 't1', agent: 'demo', state: 'blocked', stateStartedAt: 200 })
  calls.length = 0
  const rows = await list()
  assert.deepEqual(
    rows.map(({ workspaceId, terminalId, state, stateAt }) => [workspaceId, terminalId, state, stateAt]),
    [
      ['w2', 't1', 'blocked', 200],
      ['w1', 't2', 'waiting', 100],
      ['w1', 't1', 'unknown', undefined],
    ],
  )
  assert.deepEqual(calls, [
    ['workspace.list', undefined],
    ['agents.list', { workspaceId: 'w2' }],
    ['agents.list', { workspaceId: 'w1' }],
  ])
})

test('状态变化实时可见，权限缺失、类型冲突、重复终端和未知状态不沿用上次结果', async () => {
  const { record, list, agents, methods, orca } = fixture()
  await record(dispatch)
  const session = { terminalId: 't1', agent: 'demo', state: 'done', stateStartedAt: 100 }
  agents.w1 = [session]
  assert.equal((await list())[0].state, 'done')
  for (const invalid of [
    [],
    [session, session],
    [{ ...session, agent: 'other' }],
    [{ ...session, state: 'idle' }],
  ]) {
    agents.w1 = invalid
    const [row] = await list()
    assert.equal(row.state, 'unknown')
    assert.equal(row.available, true)
    assert.ok(!('stateAt' in row))
  }
  agents.w1 = [session]
  orca.api.minor = 9
  assert.equal((await list())[0].state, 'unknown')
  orca.api.minor = 10
  methods['agents.list'] = denied
  assert.equal((await list())[0].state, 'unknown')
  methods['workspace.list'] = denied
  const [row] = await list()
  assert.equal(row.available, false)
  assert.equal(row.state, 'unknown')
})

test('打开前复查原工作区和终端归属，未命中时不聚焦，绝不启动会话或发指令', async () => {
  const { record, list, open, calls, methods } = fixture()
  await record(dispatch)
  const [{ uid }] = await list()
  calls.length = 0
  await assert.rejects(open('w1'), /未找到/)
  await assert.rejects(open({ uid, terminalId: 't1' }), /未找到/)
  assert.deepEqual(calls, [])
  const expected = [
    ['workspace.list', undefined],
    ['workspace.open', { workspaceId: 'w1' }],
    ['terminal.list', { workspaceId: 'w1' }],
    ['workspace.list', undefined],
    ['terminal.focus', { terminalId: 't1' }],
  ]
  assert.deepEqual(await open(uid), { focused: true })
  assert.deepEqual(calls, expected)
  for (const focus of [() => ({ focused: false }), denied]) {
    calls.length = 0
    methods['terminal.focus'] = focus
    assert.deepEqual(await open(uid), { focused: false })
    assert.deepEqual(calls, expected)
  }
  for (const terminals of [() => ({ terminals: [{ id: 'other' }], truncated: false }), denied]) {
    calls.length = 0
    methods['terminal.list'] = terminals
    assert.deepEqual(await open(uid), { focused: false })
    assert.deepEqual(calls, expected.slice(0, 3))
  }
  for (const unavailable of [denied, () => ({ opened: false })]) {
    calls.length = 0
    methods['workspace.open'] = unavailable
    await assert.rejects(open(uid), /工作区写入权限/)
    assert.deepEqual(calls, expected.slice(0, 2))
  }
})

test('查询终端期间切换分支，工作区已打开但不聚焦原终端', async () => {
  const { record, list, open, calls, methods, workspaces } = fixture()
  await record(dispatch)
  const [{ uid }] = await list()
  methods['terminal.list'] = () => {
    workspaces[0].branch = 'other'
    return { terminals: [{ id: 't1' }], truncated: false }
  }
  calls.length = 0
  assert.deepEqual(await open(uid), { focused: false })
  assert.deepEqual(
    calls.map(([name]) => name),
    ['workspace.list', 'workspace.open', 'terminal.list', 'workspace.list'],
  )
})

test('补查命中原终端后无法复核工作区时不聚焦', async () => {
  const { record, list, open, calls, methods } = fixture()
  await record(dispatch)
  const [{ uid }] = await list()
  methods['terminal.list'] = () => ({ terminals: [], truncated: true })
  methods['workspace.readContext'] = () => {
    methods['workspace.list'] = denied
    return { workspaceId: 'w1', terminals: [{ id: 't1' }] }
  }
  calls.length = 0
  assert.deepEqual(await open(uid), { focused: false })
  assert.deepEqual(
    calls.map(([name]) => name),
    ['workspace.list', 'workspace.open', 'terminal.list', 'workspace.readContext', 'workspace.list'],
  )
})

test('终端列表截断时，只接受同一工作区聚焦上下文中的原终端', async () => {
  const { record, list, open, calls, methods } = fixture()
  await record(dispatch)
  const [{ uid }] = await list()
  methods['terminal.list'] = () => ({ terminals: [{ id: 'other' }], truncated: true })
  for (const workspaceId of ['w2', undefined, 'w1']) {
    calls.length = 0
    methods['workspace.readContext'] = () => ({ workspaceId, terminals: [{ id: 't1' }] })
    const focused = workspaceId === 'w1'
    assert.deepEqual(await open(uid), { focused })
    assert.equal(
      calls.some(([name]) => name === 'terminal.focus'),
      focused,
    )
  }
})

test('标识复用、分支变化、远端、WSL、标识冲突和工作区缺失均保留历史且禁止打开', async () => {
  const { record, list, open, workspaces, calls } = fixture()
  await record(dispatch)
  const [{ uid }] = await list()
  const original = workspaces[0]
  for (const rows of [
    [{ ...original, name: '改名' }],
    [{ ...original, path: '/new' }],
    [{ ...original, branch: 'other' }],
    [{ ...original, projectId: 'other' }],
    [{ ...original, hostId: 'ssh:sample' }],
    [{ ...original, hostId: 'runtime:sample' }],
    [{ ...original, hostId: undefined }],
    [{ ...original, path: '\\\\WSL$\\sample' }],
    [{ ...original, path: '//wsl.localhost/sample' }],
    [original, { ...original, hostId: 'ssh:sample' }],
    [],
  ]) {
    workspaces.splice(0, workspaces.length, ...rows)
    calls.length = 0
    await assert.rejects(open(uid), /本机工作区/)
    const [row] = await list()
    assert.equal(row.uid, uid)
    assert.equal(row.available, false)
    assert.equal(row.state, 'unknown')
    assert.deepEqual(
      calls.map(([method]) => method),
      ['workspace.list', 'workspace.list'],
    )
  }
  workspaces.push(original)
  assert.equal((await list())[0].available, true)
})

test('串行合并并发记录，按工作区和终端去重，保留最新 50 条，清空不影响其他键', async () => {
  const { record, list, clear, open, data } = fixture()
  data.set('stars', ['sample:1'])
  const entry = (i) => ({ ...dispatch, terminalId: 't' + i })
  await Promise.all(Array.from({ length: 55 }, (_, i) => record(entry(i))))
  await record(entry(5))
  const rows = await list()
  assert.equal(rows.length, 50)
  assert.equal(rows[0].terminalId, 't5')
  assert.equal(rows[1].terminalId, 't54')
  assert.equal(rows.at(-1).terminalId, 't6')
  await Promise.all([record(entry(55)), clear(), record(entry(56))])
  assert.deepEqual(
    (await list()).map((row) => row.terminalId),
    ['t56'],
  )
  await clear()
  assert.deepEqual(await list(), [])
  await assert.rejects(open(rows[0].uid), /未找到/)
  assert.deepEqual([...data], [['stars', ['sample:1']]])
})

test('记录时不接受远端、WSL 或重复标识作为可打开目标，核验失败不影响其他工作区', async () => {
  const { record, list, workspaces, methods, calls } = fixture()
  workspaces.push(
    { id: 'remote', hostId: 'ssh:sample', path: '/remote' },
    { id: 'wsl', hostId: 'local', path: '//wsl.localhost/sample' },
    { ...workspaces[0], id: 'duplicate' },
    { ...workspaces[1], id: 'duplicate' },
  )
  for (const workspaceId of ['remote', 'wsl', 'duplicate', 'w1', 'w2']) {
    await record({ ...dispatch, workspaceId, item: { ...dispatch.item, id: 1 } })
  }
  methods['agents.list'] = ({ workspaceId }) => {
    if (workspaceId === 'w1') return denied()
    return { agents: [{ terminalId: 't1', agent: null, state: 'done', stateStartedAt: 0 }] }
  }
  calls.length = 0
  const [second, first, ...unavailable] = await list()
  assert.equal(second.state, 'done')
  assert.equal(second.stateAt, 0)
  assert.equal(first.state, 'unknown')
  assert.equal(first.available, true)
  assert.equal(unavailable.length, 3)
  assert.ok(unavailable.every((row) => !row.available && row.state === 'unknown'))
  assert.deepEqual(
    calls.map(([, params]) => params?.workspaceId),
    [undefined, 'w2', 'w1'],
  )
})

test('写入失败不会卡住后续请求，错误不泄漏原始信息，无法核验的记录不能事后绑定其他工作区', async () => {
  const { record, list, clear, open, orca } = fixture()
  const storage = { ...orca.storage }
  await assert.rejects(record({ ...dispatch, terminalId: '' }), /派发信息/)
  orca.storage.set = denied
  await assert.rejects(record(dispatch), /无法保存最近开发记录/)
  orca.storage = { ...storage }
  await record({ ...dispatch, workspace: { id: dispatch.workspaceId } })
  const [row] = await list()
  assert.equal(row.available, false)
  assert.equal(row.state, 'unknown')
  await assert.rejects(open(row.uid), /本机工作区/)
  orca.storage.get = denied
  await assert.rejects(list(), /无法读取最近开发记录/)
  orca.storage.delete = denied
  await assert.rejects(clear(), /无法清空最近开发记录/)
  orca.storage = storage
  await clear()
  assert.deepEqual(await list(), [])
})

test('多字节字段超限只淘汰旧条目，忽略存储中损坏的行和多余字段', async () => {
  const { record, list, data } = fixture()
  const title = '示'.repeat(511) + '🌳'
  const item = { ...dispatch.item, title, projectName: title, type: title, status: title }
  for (let i = 0; i < 30; i++) await record({ ...dispatch, item, terminalId: 't' + i })
  const [stored] = data.values()
  assert.ok(Buffer.byteLength(JSON.stringify(stored)) <= 128 * 1024)
  assert.ok(stored.length > 0 && stored.length < 30)
  stored[0].prompt = '不保存'
  stored[0].state = 'working'
  stored.unshift(null, {}, { uid: '伪造' })
  const rows = await list()
  assert.equal(rows.length, stored.length - 3)
  assert.equal(rows[0].terminalId, 't29')
  assert.equal(rows[0].title.isWellFormed(), true)
  assert.equal(rows[0].state, 'unknown')
  assert.ok(!('prompt' in rows[0]))
})
