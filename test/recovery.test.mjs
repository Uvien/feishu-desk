import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecovery } from '../src/recovery.mjs'
import { localWorkspaces } from '../src/workspaces.mjs'

const key = 'recovery:v1'
const item = { id: '90071992547409930', projectKey: 'sample', title: '示例需求', description: '正文' }

function denied() {
  throw new Error('宿主内部信息')
}

/** 存储和工作区都返回快照，宿主只模拟列表与打开工作区。 */
function fixture() {
  const data = new Map()
  const calls = []
  const rows = [
    { id: 'a', kind: 'worktree', hostId: 'local', path: '/sample', name: '示例区', branch: 'main' },
    { id: 'b', kind: 'folder', hostId: null, path: '/folder', name: '文件夹' },
  ]
  const methods = {
    'workspace.list': () => ({ workspaces: structuredClone(rows) }),
    'workspace.open': () => ({ opened: true, extra: '忽略' }),
  }
  const storage = {
    get: async (name) => structuredClone(data.get(name)),
    set: async (name, value) => data.set(name, structuredClone(value)),
  }
  const orca = {
    storage,
    host: {
      async call(method, params) {
        calls.push([method, params])
        return methods[method](params)
      },
    },
  }
  const input = { item, workspace: localWorkspaces(rows).get('a'), agent: 'demo' }
  return { ...createRecovery(orca), orca, storage, input, data, rows, methods, calls }
}

test('持久化成功才返回标识，重建后只显示必要字段，独立于最近开发历史', async (t) => {
  const { begin, orca, storage, input, data, calls } = fixture()
  t.mock.method(Date, 'now', () => 1000)
  data.set('activity:v1', [{ uid: 'history' }])
  const started = Promise.withResolvers()
  const gate = Promise.withResolvers()
  const save = storage.set
  storage.set = async (...args) => {
    started.resolve()
    await gate.promise
    await save(...args)
  }
  let returned = false
  const pending = begin({
    ...input,
    workspace: { ...input.workspace, path: '/private' },
    prompt: '提示词',
    token: '凭据',
  }).then((uid) => {
    returned = true
    return uid
  })
  await started.promise
  await new Promise(setImmediate)
  assert.equal(returned, false)
  gate.resolve()
  const uid = await pending
  assert.match(uid, /^[0-9a-f-]{36}$/)
  assert.deepEqual(calls, [])
  const entry = {
    uid, id: item.id, projectKey: 'sample', title: '示例需求',
    workspaceId: 'a', workspaceName: '示例区', branch: 'main', agent: 'demo', at: 1000,
  }
  assert.deepEqual(data.get(key), [{ ...entry, fingerprint: input.workspace.fingerprint }])
  assert.deepEqual([...data.keys()], ['activity:v1', key])
  const restored = createRecovery(orca)
  assert.deepEqual(await restored.list(), [{ ...entry, available: true }])
  await assert.rejects(restored.begin(input), /最近开发/)
  assert.deepEqual(await restored.resolve(uid), { resolved: true })
  assert.deepEqual(await restored.list(), [])
  assert.deepEqual(data.get('activity:v1'), [{ uid: 'history' }])
})

test('并发按项目、单号、工作区查重，换分支或 Agent 仍需先核对', async () => {
  const { begin, input, rows, orca, list } = fixture()
  const other = createRecovery(orca)
  const first = begin(input)
  rows[0].branch = 'feature'
  const targets = localWorkspaces(rows)
  const duplicate = other.begin({ ...input, agent: 'other', workspace: targets.get('a') })
  await assert.rejects(duplicate, /最近开发/)
  const ids = await Promise.all([
    first,
    begin({ ...input, item: { ...item, projectKey: 'other' } }),
    other.begin({ ...input, item: { ...item, id: 1 } }),
    begin({ ...input, workspace: targets.get('b') }),
  ])
  const entries = await list()
  assert.deepEqual(entries.map((row) => row.uid), ids.toReversed())
  assert.equal(new Set(entries.map((row) => row.uid)).size, 4)
  assert.equal(entries[0].branch, '')
  assert.equal(entries.at(-1).branch, 'main')
  assert.equal(entries.at(-1).available, false)
  await assert.rejects(begin({ ...input, item: { ...item, id: '1' } }), /最近开发/)
})

test('自动清理可重复，人工核对必须命中，迟到的清理不影响新启动', async () => {
  const { begin, finish, resolve, list, input } = fixture()
  const old = await begin(input)
  const [, current] = await Promise.all([finish(old), begin(input)])
  await finish(old)
  await assert.rejects(resolve(old), /未找到/)
  assert.deepEqual((await list()).map((row) => row.uid), [current])
  const first = resolve(current)
  await assert.rejects(resolve(current), /未找到/)
  assert.deepEqual(await first, { resolved: true })
  assert.deepEqual(await list(), [])
})

test('并发写满 50 条拒绝新增，核对一条后释放名额，不淘汰旧记录', async () => {
  const { begin, input, list, resolve } = fixture()
  const start = (id) => begin({ ...input, item: { ...item, id } })
  const ids = await Promise.all(Array.from({ length: 50 }, (_, i) => start(i + 1)))
  await assert.rejects(start(51), /50.*最近开发.*核对/)
  assert.deepEqual((await list()).map((row) => row.uid), ids.toReversed())
  const resolved = ids[25]
  await resolve(resolved)
  const next = await start(51)
  const remaining = ids.filter((id) => id !== resolved).reverse()
  assert.deepEqual((await list()).map((row) => row.uid), [next, ...remaining])
})

test('打开时复核原工作区，仅打开工作区且保留待核对记录', async () => {
  const { begin, open, input, calls, rows, list, methods } = fixture()
  const uid = await begin(input)
  await assert.rejects(open('missing'), /未找到/)
  assert.deepEqual(calls, [])
  assert.deepEqual(await open(uid), { opened: true })
  assert.deepEqual(calls, [['workspace.list', undefined], ['workspace.open', { workspaceId: 'a' }]])
  const original = rows[0]
  for (const change of [{ branch: 'other' }, { path: '/other' }, { hostId: 'remote' }, { id: 'b' }]) {
    rows[0] = { ...original, ...change }
    assert.equal((await list())[0].available, false)
    await assert.rejects(open(uid), /工作区已变化/)
  }
  rows[0] = original
  assert.equal((await list())[0].available, true)
  methods['workspace.list'] = denied
  await assert.rejects(open(uid), /工作区已变化/)
  assert.equal((await list())[0].available, false)
  assert.ok(calls.slice(2).every(([method]) => method === 'workspace.list'))
})

test('打开失败不泄漏宿主错误，也不解除重复启动限制', async () => {
  const { begin, open, input, methods } = fixture()
  const uid = await begin(input)
  for (const failure of [denied, () => ({ opened: false })]) {
    methods['workspace.open'] = failure
    await assert.rejects(open(uid), /^Error: 无法打开工作区[^。]*。$/)
    await assert.rejects(begin(input), /最近开发/)
  }
})

test('缺少存储接口时拒绝启动，不能将无法读取的记录视为空列表', async () => {
  const { input } = fixture()
  const recovery = createRecovery({})
  await assert.rejects(recovery.begin(input), /无法读取待核对记录/)
  await assert.rejects(recovery.list(), /无法读取待核对记录/)
})

test('读写失败拒绝启动或清理，保留原记录，存储恢复后可重试', async () => {
  const { begin, finish, resolve, input, list, storage } = fixture()
  const { get, set } = storage
  storage.get = denied
  await assert.rejects(begin(input), /^Error: 无法读取待核对记录[^。]*。$/)
  storage.get = get
  storage.set = denied
  await assert.rejects(begin(input), /^Error: 无法保存待核对记录[^。]*。$/)
  storage.set = set
  const uid = await begin(input)
  storage.set = denied
  await assert.rejects(finish(uid), /无法保存/)
  await assert.rejects(resolve(uid), /无法保存/)
  storage.set = set
  assert.equal((await list())[0].uid, uid)
  await assert.rejects(begin(input), /最近开发/)
  await finish(uid)
  assert.deepEqual(await list(), [])
})

test('缺少有效目标或存储损坏时拒绝新增，不覆盖原记录', async () => {
  const { begin, input, data } = fixture()
  await assert.rejects(begin({ ...input, workspace: { id: 'a' } }), /信息不完整/)
  await assert.rejects(begin({ ...input, item: { ...item, id: 2 ** 53 } }), /信息不完整/)
  assert.equal(data.size, 0)
  await begin(input)
  const [row] = data.get(key)
  for (const invalid of [{}, [null], [row, row]]) {
    data.set(key, invalid)
    await assert.rejects(begin({ ...input, item: { ...item, id: 2 } }), /无法读取/)
    assert.deepEqual(data.get(key), invalid)
  }
})
