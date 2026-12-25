import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTransfer } from '../src/transfer.mjs'

function fixture(values = {}) {
  const data = new Map(Object.entries(values))
  const storage = {
    keys: async () => [...data.keys()],
    get: async key => data.get(key),
    delete: async key => data.delete(key),
    set: async (key, value) => data.set(key, value),
  }
  const transfer = createTransfer(storage)
  return {
    data, storage, transfer,
    preview: (value, format = 'feishu-desk/1') =>
      transfer({ op: 'preview', text: JSON.stringify({ format, data: value }) }, 'p'),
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

test('多个工作项各自只有一项关联时仍导出旧格式，空附加列表不落盘', async () => {
  const row = { workspaceId: 'w', name: '本机' }
  const source = { 'binding:demo:1': row, 'binding:demo:2': { ...row, additional: [] } }
  const { text, summary } = await fixture(source).transfer({ op: 'export' }, 'p')
  const clean = { 'binding:demo:1': row, 'binding:demo:2': row }
  assert.deepEqual(JSON.parse(text), { format: 'feishu-desk/1', data: clean })
  assert.equal(summary.bindings, 2)
  for (const format of ['feishu-desk/1', 'feishu-desk/2']) {
    const target = fixture()
    await target.apply(await target.preview(clean, format))
    assert.deepEqual(Object.fromEntries(target.data), clean)
  }
})

test('含 12 项关联时导出新版，逐项过滤本机信息，保留顺序和跨工作项的同一工作区', async () => {
  const [first, ...additional] = Array.from({ length: 12 }, (_, i) => ({ workspaceId: 'w' + i, name: '同名' }))
  const extra = { fingerprint: 'a'.repeat(64), path: '/private', title: '标题', project: '项目', branch: 'main' }
  const source = {
    stars: ['demo:1'], custom: '模板',
    'binding:demo:1': { ...first, ...extra, additional: additional.map((row) => ({ ...row, ...extra })) },
    'binding:other:1': { ...first, ...extra },
  }
  const clean = {
    stars: ['demo:1'], custom: '模板',
    'binding:demo:1': { ...first, additional },
    'binding:other:1': first,
  }
  const { text, summary } = await fixture(source).transfer({ op: 'export' }, 'p')
  assert.deepEqual(JSON.parse(text), { format: 'feishu-desk/2', data: clean })
  assert.deepEqual(summary, { bindings: 13, stars: 1, templates: 1, views: 0, records: 0 })
  // 同时验证导出的文件和直接携带额外字段的文件，导入也必须独立过滤。
  for (const value of [JSON.parse(text).data, source]) {
    const { preview, apply, data } = fixture()
    const plan = await preview(value, 'feishu-desk/2')
    assert.equal(plan.count, 4)
    assert.deepEqual(plan.summary, summary)
    assert.deepEqual(await apply(plan), summary)
    assert.deepEqual(data.get('binding:demo:1'), first)
    assert.deepEqual(data.get('extras:demo:1'), additional)
    assert.deepEqual(JSON.parse((await fixture(Object.fromEntries(data)).transfer({ op: 'export' }, 'p')).text).data, clean)
  }
})

test('拒绝重复、超限、嵌套和结构异常的关联，旧版本标记不能携带多关联', async () => {
  const first = { workspaceId: 'a', name: '甲' }
  const other = { workspaceId: 'b', name: '乙' }
  const { preview, data } = fixture()
  const multiple = { 'binding:demo:1': { ...first, additional: [other] } }
  await assert.rejects(preview(multiple), /格式/)
  await assert.rejects(preview(multiple, 'feishu-desk/3'), /格式/)
  for (const additional of [
    null, {}, 'b', [null], [[]], [{ name: '缺少标识' }], [{ workspaceId: 'b' }],
    [{ ...other, workspaceId: ' ' }], [{ ...other, name: '长'.repeat(513) }],
    [{ ...other, additional: [] }], [{ ...other, additional: [first] }],
    [{ ...first, name: '改名' }], [other, { ...other, name: '改名' }],
    Array.from({ length: 12 }, (_, i) => ({ workspaceId: 'w' + i, name: '本机' })),
  ]) {
    const invalid = { 'binding:demo:1': { ...first, additional } }
    await assert.rejects(preview(invalid, 'feishu-desk/2'), /格式/)
    await assert.rejects(fixture(invalid).transfer({ op: 'export' }, 'p'), /格式/)
  }
  assert.equal(data.size, 0)
})

test('新版备份逐个补齐缺失关联，主项与已核验信息留在本机', async () => {
  const local = { workspaceId: 'local', name: '本机关联', fingerprint: '保留' }
  const a = { workspaceId: 'a', name: '甲' }
  const b = { workspaceId: 'b', name: '乙' }
  const multiple = { ...a, additional: [b] }
  const source = { 'binding:demo:1': multiple, 'binding:demo:2': a, 'binding:other:1': multiple }
  const existing = { 'binding:demo:1': local, 'binding:demo:2': { ...local, additional: [b] } }
  const { preview, apply, data } = fixture(existing)
  const plan = await preview(source, 'feishu-desk/2')
  assert.equal(plan.skipped, 0)
  assert.equal(plan.count, 3)
  assert.equal(plan.summary.bindings, 5)
  assert.deepEqual(await apply(plan), plan.summary)
  assert.deepEqual(Object.fromEntries(data), {
    'binding:demo:1': local, 'extras:demo:1': [a, b],
    'binding:demo:2': local, 'extras:demo:2': [b, a],
    'binding:other:1': a, 'extras:other:1': [b],
  })
  assert.equal((await preview(source, 'feishu-desk/2')).count, 0)

  const fresh = fixture()
  const pending = await fresh.preview(source, 'feishu-desk/2')
  fresh.data.set('binding:other:1', local)
  await assert.rejects(fresh.apply(pending), /记录已变化/)
  assert.deepEqual(Object.fromEntries(fresh.data), { 'binding:other:1': local })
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

test('目标端四类空值与未设置时的预览和写入结果一致', async () => {
  const source = {
    stars: ['demo:1'], custom: '模板', views: [{ id: 'x', name: '收藏', star: true }],
    'activity:v1': [{ uid: 'a', id: '1', projectKey: 'demo', workspaceId: 'w', terminalId: 't', agent: 'a', at: 1 }],
  }
  const empty = { stars: [], custom: '', views: [], 'activity:v1': [] }
  const { preview, apply, data } = fixture(empty)
  const plan = await preview(source)
  assert.deepEqual(Object.fromEntries(data), empty)
  assert.equal(plan.skipped, 0)
  assert.equal(plan.count, 4)
  assert.deepEqual(plan.summary, { stars: 1, templates: 1, views: 1, records: 1, bindings: 0 })
  assert.deepEqual(await apply(plan), plan.summary)
  const fresh = fixture()
  await fresh.apply(await fresh.preview(source))
  assert.deepEqual(data, fresh.data)
  assert.equal((await preview(source)).skipped, 4)
})

test('损坏值、空白模板和工作区关联均保留', async () => {
  const source = {
    stars: ['demo:1'], custom: '模板', views: [{ id: 'x', name: '收藏' }],
    'activity:v1': [{ uid: 'a', id: '1', projectKey: 'demo', workspaceId: 'w', terminalId: 't', agent: 'a', at: 1 }],
    'binding:demo:1': { workspaceId: 'w', name: '本机' },
  }
  for (const custom of [[], ' ']) {
    const target = { stars: '', custom, views: { length: 0 }, 'activity:v1': null, 'binding:demo:1': [] }
    const { preview, apply, data } = fixture(target)
    const plan = await preview(source)
    assert.equal(plan.skipped, 5)
    assert.equal(plan.count, 0)
    await apply(plan)
    assert.deepEqual(Object.fromEntries(data), target)
  }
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

test('读取空类别期间新预览生效，旧预览不能覆盖新票据', async () => {
  const { preview, apply, storage, data } = fixture({ custom: '' })
  const delayed = Promise.withResolvers()
  const started = Promise.withResolvers()
  storage.get = () => {
    started.resolve()
    return delayed.promise
  }
  const old = preview({ custom: '旧' })
  await started.promise
  storage.get = async key => data.get(key)
  const current = await preview({ custom: '新' })
  delayed.resolve('')
  await assert.rejects(old, /重新选择/)
  await apply(current)
  assert.equal(data.get('custom'), '新')
})

test('确认前空类别被填入、损坏或出现新键时整批停止', async () => {
  for (const [initial, value] of [[{ stars: [] }, ['local:2']], [{ stars: [] }, null], [{}, []]]) {
    const { preview, apply, data } = fixture(initial)
    const plan = await preview({ custom: '模板', stars: ['demo:1'] })
    data.set('stars', value)
    await assert.rejects(apply(plan), /记录已变化/)
    assert.deepEqual(Object.fromEntries(data), { stars: value })
  }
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
  for (const [initial, conflict] of [[{}, false], [{}, true], [{ stars: [] }, false], [{ stars: [] }, true]]) {
    const { preview, apply, storage, data } = fixture(initial)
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

test('宿主用 null 表示缺失时，仍保留写入中途新增的 null', async () => {
  const { preview, apply, storage, data } = fixture()
  storage.get = async key => data.get(key) ?? null
  storage.set = async (key, value) => {
    data.set(key, value)
    if (key === 'custom') data.set('stars', null)
  }
  const plan = await preview({ custom: '模板', stars: ['demo:1'] })
  await assert.rejects(apply(plan), /部分记录/)
  assert.deepEqual(Object.fromEntries(data), { custom: '模板', stars: null })
})

test('读取失败时不暴露宿主错误，恢复权限后必须重新预览', async () => {
  const { storage, transfer, preview, apply, data } = fixture({ custom: '保留' })
  const plan = await preview({ stars: ['demo:1'] })
  const denied = async () => { throw new Error('合成路径及内部错误') }
  const get = storage.get
  storage.get = denied
  await assert.rejects(transfer({ op: 'export' }, 'p'), { message: '无法读取本机记录，请检查插件存储权限。' })
  const keys = storage.keys
  storage.keys = denied
  await assert.rejects(apply(plan), /存储权限/)
  storage.keys = keys
  await assert.rejects(apply(plan), /重新选择/)
  await assert.rejects(preview({ custom: '新值' }), { message: '无法读取本机记录，请检查插件存储权限。' })
  storage.get = get
  assert.equal((await preview({ custom: '新值' })).skipped, 1)
  assert.deepEqual(Object.fromEntries(data), { custom: '保留' })
})

test('旧版重存后从二版备份补回附加项，预览后主项或附加项变化均阻止合并', async () => {
  const key = 'binding:demo:1', extra = 'extras:demo:1'
  const local = { workspaceId: 'a', name: '当前', fingerprint: '保留' }
  const missing = { workspaceId: 'b', name: '附加项' }
  const source = { custom: '新模板', [key]: { workspaceId: 'a', name: '旧名', additional: [missing] } }
  for (const changed of [null, key, extra]) {
    const { data, preview, apply } = fixture({ [key]: local })
    const plan = await preview(source, 'feishu-desk/2')
    assert.equal(plan.summary.bindings, 1)
    if (changed) {
      data.set(changed, changed === key ? { ...local, fingerprint: '其他' } : [missing])
      await assert.rejects(apply(plan), /记录已变化/)
      assert.ok(!data.has('custom'))
    } else {
      await apply(plan)
      assert.deepEqual(data.get(key), local)
      assert.deepEqual(data.get(extra), [missing])
      assert.equal((await preview(source, 'feishu-desk/2')).count, 0)
    }
  }
})

test('合并超限时拒绝整批预览，写入中断后仅补写剩余关联', async () => {
  const key = 'binding:demo:2', extra = 'extras:demo:2'
  const [first, ...additional] = Array.from({ length: 12 }, (_, i) => ({ workspaceId: String(i), name: '示例区' }))
  const source = { [key]: { ...first, additional } }
  const full = fixture({ [key]: { workspaceId: 'another', name: '保留' } })
  await assert.rejects(full.preview(source, 'feishu-desk/2'), /12/)
  const { storage, data, preview, apply } = fixture()
  const write = storage.set
  storage.set = (k, value) => {
    if (k === extra) throw new Error('模拟写入失败')
    return write(k, value)
  }
  await assert.rejects(apply(await preview(source, 'feishu-desk/2')), /部分记录/)
  assert.deepEqual(data.get(key), first)
  storage.set = write
  const retry = await preview(source, 'feishu-desk/2')
  assert.equal(retry.summary.bindings, 11)
  await apply(retry)
  assert.deepEqual(data.get(extra), additional)
})
