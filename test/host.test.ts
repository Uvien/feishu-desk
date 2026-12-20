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
