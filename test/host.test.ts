import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as service from '../src/worker.mjs'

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
