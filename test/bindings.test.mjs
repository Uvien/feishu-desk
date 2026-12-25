import assert from 'node:assert/strict'
import test from 'node:test'
import { handlers } from '../src/worker.mjs'
import { createActivity } from '../src/activity.mjs'
import { localWorkspaces } from '../src/workspaces.mjs'

const ref = { projectKey: 'example', id: '101' }

/** 没有派发服务，工作区能力仅由宿主提供。 */
function fixture() {
  const first = { id: 'w1', name: '同名', kind: 'worktree', path: '/one', hostId: 'local', branch: 'main' }
  const second = { ...first, id: 'w2', path: '/two' }
  const state = { rows: [first, second], focus: 'w1', calls: [] }
  const storage = new Map()
  const host = {
    async call(method, input) {
      state.calls.push([method, input])
      switch (method) {
        case 'workspace.list': return { workspaces: structuredClone(state.rows) }
        case 'workspace.readContext': return { workspaceId: state.focus }
        case 'workspace.open': return { opened: true }
        case 'agents.list': return { agents: [{ terminalId: 't', agent: 'example', state: 'working' }] }
        case 'terminal.list': return { terminals: state.closed ? [] : [{ id: 't' }] }
        case 'terminal.focus': return { focused: true }
        default: throw new Error('未模拟的宿主调用')
      }
    },
  }
  const orca = { storage, host }
  const project = { detail: async item => ({ ...item, title: '标题', projectName: '示例', description: '不保存的正文' }) }
  const api = handlers(orca, { project }, {})
  async function select(panel, item = ref) {
    const { token } = await api.detail({ ref: item }, panel)
    const choices = await api.workspaceChoices({ token }, panel)
    assert.equal('agents' in choices, false)
    return { token, workspaceId: first.id, targetVersion: choices.targetVersion }
  }
  return { first, second, state, storage, orca, api, select }
}

test('反查按空间与单号区分工作项，忽略同名工作区及无关存储', async () => {
  const { api, select, storage } = fixture()
  await api.bind(await select('a'), 'a')
  await api.bind(await select('b', { ...ref, projectKey: 'other' }), 'b')
  storage.set('binding:other:102', { workspaceId: 'w2', name: '同名' })
  storage.set('binding:old:103', { workspaceId: 'w1', name: '同名' })
  storage.set('binding:invalid', { workspaceId: 'w1' })
  storage.set('custom', '不保存的正文')
  const result = await api.workspaceItems()
  assert.equal(result.workspace.branch, 'main')
  assert.equal(result.truncated, false)
  assert.deepEqual(result.items.map(r => [r.projectKey, r.id, r.verified]), [
    ['example', '101', true], ['other', '101', true], ['old', '103', false],
  ])
  assert.equal(result.items[0].title, '标题')
  assert.doesNotMatch(JSON.stringify(result), /不保存的正文|fingerprint|\/one/)
  const exported = (await api.transfer({ op: 'export' }, 'a')).text
  assert.deepEqual(JSON.parse(exported).data['binding:example:101'], { workspaceId: 'w1', name: '同名' })
})

test('反查时切换工作区不返回旧列表，无焦点或非本机时不给出猜测', async () => {
  const { api, select, state, storage } = fixture()
  await api.bind(await select('a'), 'a')
  const get = storage.get.bind(storage)
  storage.get = key => {
    state.focus = 'w2'
    return get(key)
  }
  await assert.rejects(api.workspaceItems(), /已切换/)
  state.focus = null
  assert.equal((await api.workspaceItems()).workspace, null)
  state.focus = 'w1'
  state.rows[0].hostId = 'remote'
  assert.equal((await api.workspaceItems()).workspace, null)
})

test('重新绑定、解除和打开均检查面板所见的关联，旧面板不得覆盖新选择', async () => {
  const { api, select, storage, second } = fixture()
  const first = await select('a')
  const other = await select('b')
  await api.bind({ ...other, workspaceId: second.id }, 'b')
  await assert.rejects(api.bind(first, 'a'), /关联已变化/)
  await assert.rejects(api.bind({ ...first, workspaceId: '' }, 'a'), /关联已变化/)
  await assert.rejects(api.openWorkspace(first, 'a'), /关联已变化/)
  assert.equal(storage.get('binding:example:101').workspaceId, 'w2')
})

test('旧版无指纹关联、路径复用、重复标识和非本机工作区均不允许打开', async () => {
  const { api, select, storage, state, first } = fixture()
  storage.set('binding:example:101', { workspaceId: 'w1', name: '同名' })
  const input = await select('a')
  await assert.rejects(api.openWorkspace(input, 'a'), /重新选择/)
  await api.bind(input, 'a')
  for (const rows of [[{ ...first, path: '/new' }], [first, first], [{ ...first, hostId: 'remote' }], []]) {
    state.rows = rows
    await assert.rejects(api.openWorkspace(input, 'a'), /重新选择/)
  }
  assert.equal(state.calls.some(([name]) => name === 'workspace.open'), false)
})

test('详情返回会话必须属于相同工作项和工作区，终端已关闭时只打开原工作区', async () => {
  const { api, select, state, orca } = fixture()
  const target = await select('a')
  await api.bind(target, 'a')
  const { record } = createActivity(orca)
  const workspace = localWorkspaces(state.rows).get('w1')
  await record({ item: ref, workspace, agent: 'example', terminalId: 't' })
  const [{ uid }] = await api.activity()
  const different = await select('b', { ...ref, id: '102' })
  await assert.rejects(api.openSession({ ...different, uid }, 'b'), /会话不可用/)
  assert.deepEqual(await api.openSession({ ...target, uid }, 'a'), { focused: true })
  state.closed = true
  assert.deepEqual(await api.openSession({ ...target, uid }, 'a'), { focused: false })
  assert.equal(state.calls.filter(([method]) => method === 'terminal.focus').length, 1)
  assert.equal(state.calls.filter(([method]) => method === 'workspace.open').length, 2)
  const rebind = await select('a')
  await api.bind({ ...rebind, workspaceId: 'w2' }, 'a')
  await assert.rejects(api.openSession({ ...rebind, uid }, 'a'), /会话不可用/)
})

test('反查只按当前工作区命中数截断，其他工作区的关联不挤占名额', async () => {
  const { storage, api } = fixture()
  for (let i = 1; i <= 501; i++) storage.set('binding:other:' + i, { workspaceId: 'w2' })
  storage.set('binding:match:1', { workspaceId: 'w1' })
  const single = await api.workspaceItems()
  assert.equal(single.items.length, 1)
  assert.equal(single.truncated, false)
  for (let i = 2; i <= 501; i++) storage.set('binding:match:' + i, { workspaceId: 'w1' })
  const many = await api.workspaceItems()
  assert.equal(many.items.length, 500)
  assert.equal(many.truncated, true)
})

test('在同名新分支启动的会话不能替代旧工作区关联', async () => {
  const { api, select, first, state, orca } = fixture()
  const target = await select('a')
  await api.bind(target, 'a')
  first.branch = 'next'
  const workspace = localWorkspaces(state.rows).get('w1')
  await createActivity(orca).record({ item: ref, workspace, agent: 'example', terminalId: 't' })
  const [{ uid }] = await api.activity()
  await assert.rejects(api.openSession({ ...target, uid }, 'a'), /不一致/)
  assert.equal(state.calls.some(([method]) => method === 'workspace.open'), false)
})

test('同一需求可关联两个同名工作区，逐个反查、打开，删除首项后保留其余关联', async () => {
  const { api, select, state, storage } = fixture()
  await api.bind(await select('main'), 'main')
  const input = await select('main')
  const saved = await api.bind({ ...input, workspaceId: 'w2', operation: 'add' }, 'main')
  assert.equal(saved.workspaceId, 'w1')
  assert.equal(saved.additional[0].workspaceId, 'w2')
  assert.doesNotMatch(JSON.stringify(saved), /fingerprint|\/one|\/two/)
  await assert.rejects(api.openWorkspace({ token: input.token }, 'main'), /选择/)
  await assert.rejects(api.openWorkspace({ ...input, workspaceId: 'other' }, 'main'), /选择/)
  for (const workspaceId of ['w1', 'w2']) {
    state.focus = workspaceId
    assert.deepEqual((await api.workspaceItems()).items.map(row => row.id), ['101'])
    assert.deepEqual(await api.openWorkspace({ ...input, workspaceId }, 'main'), { opened: true })
  }
  assert.deepEqual(state.calls.filter(([method]) => method === 'workspace.open').map(([, p]) => p.workspaceId), ['w1', 'w2'])
  await assert.rejects(api.bind({ ...input, workspaceId: '' }, 'main'), /变化/)
  const remaining = await api.bind({ ...input, operation: 'remove', previousId: 'w1', workspaceId: '' }, 'main')
  assert.equal(remaining.workspaceId, 'w2')
  assert.ok(!('additional' in storage.get('binding:example:101')))
  assert.deepEqual(await api.openWorkspace({ token: input.token }, 'main'), { opened: true })
  state.focus = 'w1'
  assert.deepEqual((await api.workspaceItems()).items, [])
})

test('变更第二项会让另一面板的旧视图失效，关联与指纹均按工作区独立检查', async () => {
  const { api, select, state, second } = fixture()
  await api.bind(await select('a'), 'a')
  const stale = await select('b')
  const input = await select('a')
  await api.bind({ ...input, operation: 'add', workspaceId: second.id }, 'a')
  await assert.rejects(api.openWorkspace(stale, 'b'), /关联已变化/)
  await assert.rejects(api.bind({ ...stale, workspaceId: '' }, 'b'), /关联已变化/)
  second.branch = 'other'
  state.focus = second.id
  assert.equal((await api.workspaceItems()).items[0].verified, false)
  await assert.rejects(api.openWorkspace({ ...input, workspaceId: second.id }, 'a'), /重新选择/)
  assert.deepEqual(await api.openWorkspace(input, 'a'), { opened: true })
  const choices = await api.workspaceChoices(input, 'a')
  assert.deepEqual(choices.verifyIds, [second.id])
  const update = { ...input, targetVersion: choices.targetVersion, previousId: second.id }
  await assert.rejects(api.bind(update, 'a'), /已关联/)
  const next = await api.bind({ ...update, workspaceId: second.id }, 'a')
  assert.equal(next.additional[0].branch, 'other')
  assert.deepEqual((await api.workspaceChoices(input, 'a')).verifyIds, [])
})

test('附加工作区可返回本需求会话，不会聚焦首项的终端', async () => {
  const { api, select, orca, state } = fixture()
  await api.bind(await select('a'), 'a')
  const input = await select('a')
  await api.bind({ ...input, workspaceId: 'w2', operation: 'add' }, 'a')
  const workspace = localWorkspaces(state.rows).get('w2')
  await createActivity(orca).record({ item: ref, workspace, agent: 'example', terminalId: 't' })
  const [{ uid }] = await api.activity()
  assert.deepEqual(await api.openSession({ token: input.token, uid }, 'a'), { focused: true })
  assert.deepEqual(state.calls.filter(([name]) => name === 'workspace.open'), [['workspace.open', { workspaceId: 'w2' }]])
})

test('重复、超过上限或未指定要替换的工作区时，不修改原关联', async () => {
  const { api, select, state, first, storage } = fixture()
  state.rows = Array.from({ length: 13 }, (_, index) => ({ ...first, id: 'id' + index, path: '/repo/' + index }))
  for (const row of state.rows.slice(0, 12)) {
    const input = await select('a')
    await api.bind({ ...input, operation: 'add', workspaceId: row.id }, 'a')
  }
  const input = await select('a')
  const before = structuredClone([...storage])
  await assert.rejects(api.bind({ ...input, operation: 'add', workspaceId: 'id12' }, 'a'), /12/)
  await assert.rejects(api.bind({ ...input, workspaceId: 'id12' }, 'a'), /关联已变化/)
  await assert.rejects(api.bind({ ...input, previousId: 'id1', workspaceId: 'id2' }, 'a'), /已关联/)
  assert.deepEqual([...storage], before)
})

test('回退单关联版本后重存或删除主项，重新升级仍能反查、打开和导出附加项', async () => {
  const { api, select, storage, state, orca } = fixture()
  await api.bind(await select('a'), 'a')
  await api.bind({ ...await select('a'), operation: 'add', workspaceId: 'w2' }, 'a')
  const key = 'binding:example:101'
  const primary = storage.get(key)
  assert.ok(!Object.hasOwn(primary, 'additional'))
  const restored = handlers(orca, { project: { detail: async () => ({ ...ref, description: '' }) } }, {})
  storage.set(key, { ...primary, name: '旧版已重存' })
  const reopened = await restored.detail({ ref }, 'b')
  assert.equal(reopened.saved.name, '旧版已重存')
  assert.equal(reopened.saved.additional[0].workspaceId, 'w2')
  storage.delete(key)
  state.focus = 'w2'
  assert.equal((await restored.workspaceItems()).items[0].verified, true)
  const { token, saved } = await restored.detail({ ref }, 'c')
  assert.equal(saved.workspaceId, 'w2')
  assert.equal((await restored.openWorkspace({ token }, 'c')).opened, true)
  const file = await restored.transfer({ op: 'export' }, 'c')
  assert.equal(JSON.parse(file.text).data[key].workspaceId, 'w2')
  await restored.bind({ token, operation: 'remove', previousId: 'w2', workspaceId: '' }, 'c')
  assert.equal(storage.size, 0)
})
