import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTransfer } from '../src/transfer.mjs'

function fixture(values = {}) {
  const data = new Map(Object.entries(values))
  const storage = {
    keys: async () => [...data.keys()],
    get: async key => data.get(key),
    set: async (key, value) => data.set(key, value),
  }
  const transfer = createTransfer(storage)
  return {
    data, storage, transfer,
    preview: value => transfer({ op: 'preview', text: JSON.stringify({ format: 'feishu-desk/1', data: value }) }, 'p'),
    apply: ({ token }) => transfer({ op: 'apply', token }, 'p'),
  }
}

test('自定义模板、栏目、星标、工作区和记录迁移时排除未知字段且不覆盖已有值', async () => {
  const source = fixture({
    hidden: '排除', custom:'分析', stars:['test:10'],
    'binding:test:10':{workspaceId:'w',name:'本机',extra:'排除'},
    'activity:v1':[{ uid:'a',id:'10',projectKey:'test',workspaceId:'w',terminalId:'t',agent:'a',at:1,prompt:'排除' }],
    views:[{id:'x',name:'收藏',star:true}],
  })
  const {text} = await source.transfer({op:'export'},'from')
  assert.ok(!text.includes('排除'))
  const {transfer,data} = fixture({custom:'保留'})
  const r = await transfer({op:'preview', text},'to')
  assert.equal(r.skipped,1)
  assert.deepEqual(r.summary,{views:1, stars:1, templates:0, bindings:1, records:1})
  assert.equal(data.size,1)
  const action={op:'apply',token:r.token}
  await assert.rejects(transfer(action,'other'))
  await transfer(action,'to')
  assert.equal(data.size,5)
  assert.equal(data.get('custom'),'保留')
  await assert.rejects(transfer(action,'to'))
})

test('拒绝非法迁移内容和无效工作区关联', async () => {
  const { preview, data } = fixture()
  for (const value of [
    { unexpected: true }, { views: [{}] }, { stars: ['bad'] }, { custom: 'x'.repeat(3001) },
    { 'activity:v1': [{}] }, { 'binding:demo:0': { workspaceId: 'w', name: '本机' } },
    { 'binding:demo:1': { workspaceId: ' ', name: '本机' } },
  ]) {
    await assert.rejects(preview(value))
  }
  assert.equal(data.size, 0)
})

test('空存储和旧文件中的空类别不占用目标键，后续可导入有内容的文件', async () => {
  const empty = { stars: [], custom: '', views: [], 'activity:v1': [] }
  const { preview, apply, data } = fixture()
  for (const source of [{}, empty]) {
    const exported = await fixture(source).transfer({ op: 'export' }, 'p')
    assert.deepEqual(JSON.parse(exported.text).data, {})
    const plan = await preview(source)
    assert.deepEqual(plan.summary, { stars: 0, templates: 0, views: 0, records: 0, bindings: 0 })
    assert.equal(plan.count, 0)
    await apply(plan)
    assert.equal(data.size, 0)
  }
  const plan = await preview({ stars: ['demo:1'], custom: '个人模板' })
  assert.equal(plan.count, 2)
  await apply(plan)
  assert.equal(data.size, 2)
})

test('预览两分钟到期，更换文件或预览失败也会使旧确认失效', async t => {
  const { preview, apply, data } = fixture()
  const now = t.mock.method(Date, 'now', () => 1000)
  const first = await preview({ custom: '旧' })
  now.mock.mockImplementation(() => 121000)
  await assert.rejects(apply(first), /重新选择/)
  const next = await preview({ custom: '新' })
  await assert.rejects(preview({ rules: {} }))
  await assert.rejects(apply(next), /重新选择/)
  assert.equal(data.size, 0)
})

test('同面板旧预览较晚返回时，只能确认最后选择的文件', async () => {
  const { preview, apply, storage, data } = fixture()
  const delayed = Promise.withResolvers()
  const keys = storage.keys
  storage.keys = () => delayed.promise
  const old = preview({ custom: '旧' })
  storage.keys = keys
  const current = await preview({ custom: '新' })
  delayed.resolve([])
  await assert.rejects(old, /重新选择/)
  await apply(current)
  assert.equal(data.get('custom'), '新')
})

test('确认前出现同名键时整批停止，重试保留目标值并补齐缺项', async () => {
  const { preview, apply, data } = fixture()
  const source = { custom: '模板', stars: ['test:12'] }
  const plan = await preview(source)
  data.set('stars', ['test:23'])
  await assert.rejects(apply(plan), /记录已变化/)
  assert.equal(data.has('custom'), false)
  await assert.rejects(apply(plan), /重新选择/)
  const retry = await preview(source)
  assert.equal(retry.skipped, 1)
  await apply(retry)
  assert.deepEqual(Object.fromEntries(data), { stars: ['test:23'], custom: '模板' })
})

test('写入中断或中途出现同名键时保留已完成项，重试仅写剩余项', async () => {
  const source = { custom: '模板', stars: ['demo:1'], 'binding:demo:1': { workspaceId: 'w', name: '本机' } }
  for (const conflict of [false, true]) {
    const { preview, apply, storage, data } = fixture()
    const set = storage.set
    storage.set = async (key, value) => {
      if (!conflict && key === 'stars') throw new Error('合成存储错误')
      await set(key, value)
      if (conflict && key === 'custom') data.set('stars', ['local:2'])
    }
    const plan = await preview(source)
    await assert.rejects(apply(plan), /部分记录/)
    await assert.rejects(apply(plan), /重新选择/)
    assert.equal(data.get('custom'), '模板')
    assert.equal(data.has('binding:demo:1'), false)
    storage.set = set
    const retry = await preview(source)
    assert.equal(retry.skipped, conflict ? 2 : 1)
    await apply(retry)
    assert.deepEqual(Object.fromEntries(data), { ...source, stars: conflict ? ['local:2'] : source.stars })
  }
})

test('读取失败时不暴露宿主错误，恢复权限后必须重新预览', async () => {
  const { storage, transfer, preview, apply, data } = fixture({ custom: '保留' })
  const plan = await preview({ stars: ['demo:1'] })
  const denied = async () => { throw new Error('合成路径及内部错误') }
  storage.get = denied
  await assert.rejects(transfer({ op: 'export' }, 'p'), { message: '无法读取本机记录，请检查插件存储权限。' })
  const keys = storage.keys
  storage.keys = denied
  await assert.rejects(apply(plan), /存储权限/)
  storage.keys = keys
  await assert.rejects(apply(plan), /重新选择/)
  assert.equal((await preview({ custom: '新值' })).skipped, 1)
  assert.deepEqual(Object.fromEntries(data), { custom: '保留' })
})
