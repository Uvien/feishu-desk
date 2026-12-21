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
