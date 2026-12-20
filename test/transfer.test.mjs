import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTransfer } from '../src/transfer.mjs'

function fixture(values = {}) {
  const data = new Map(Object.entries(values))
  return { data, transfer: createTransfer({
    keys: async () => [...data.keys()],
    get: async key => data.get(key),
    set: async (key, value) => data.set(key, value),
  }) }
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

test('拒绝非法迁移内容、重复确认和预览后存在的同名记录', async () => {
  const {transfer,data} = fixture()
  const preview = value => transfer({op:'preview',text:JSON.stringify({format:'feishu-desk/1',data:value})},'p')
  for (const value of [{unexpected:true},{views:[{}]},{stars:['bad']},{custom:'x'.repeat(3001)},{'activity:v1':[{}]}]) {
    await assert.rejects(preview(value))
  }
  assert.equal(data.size,0)
  const {token}=await preview({stars:['test:12']})
  data.set('stars',['test:23'])
  await assert.rejects(transfer({op:'apply',token},'p'))
  assert.deepEqual(data.get('stars'),['test:23'])
})
