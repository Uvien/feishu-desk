import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker, isMainThread, workerData } from 'node:worker_threads'
import test from 'node:test'
import { handlers } from '../src/worker.mjs'
import { createDispatch } from '../src/dispatch.mjs'

/** 单独线程在指定边界直接退出。新实例只能从临时目录读回状态。 */
function fixture(dir, stop) {
  const file = (key) => join(dir, key.replace(':', '-') + '.json')
  const storage = {
    get(key) {
      return existsSync(file(key)) ? JSON.parse(readFileSync(file(key), 'utf8')) : null
    },
    set(key, data) {
      if (key === 'activity:v1' && stop === 'receipt') process.exit(17)
      writeFileSync(file(key), JSON.stringify(data))
      if (key === 'recovery:v1' && stop === 'pending') process.exit(17)
    },
  }
  const workspace = { id: 'w', path: '/sample', name: '示例', branch: 'main', hostId: 'local' }
  const orca = {
    storage,
    host: {
      async call(method) {
        if (method === 'workspace.list') return { workspaces: [workspace] }
        if (method === 'workspace.readContext') return { workspaceId: 'w' }
        if (method === 'agent.launch') {
          writeFileSync(join(dir, 'calls'), '1', { flag: 'a' })
          if (stop === 'sent') process.exit(17)
          return { terminalId: 't' }
        }
        throw new Error('未模拟的宿主方法')
      },
    },
  }
  const dispatch = createDispatch(orca, async () => ({ agents: [{ id: 'demo' }] }))
  const project = { detail: async () => ({ id: '101', projectKey: 'sample', title: '示例需求', description: '正文' }) }
  const api = handlers(orca, { project }, dispatch)
  async function launch() {
    const { token } = await api.detail({}, 'p')
    const { targetVersion } = await api.targets({ token }, 'p')
    const request = { token, targetVersion, indices: [], workspaceId: 'w', agent: 'demo' }
    const { ticket } = await api.prepare(request, 'p')
    return api.launch({ ticket }, 'p')
  }
  return { api, launch }
}

if (!isMainThread) {
  await fixture(workerData.dir, workerData.stop).launch()
} else {
  for (const [stop, stage] of [['pending', '启动前已写入'], ['sent', '已发出无回执'], ['receipt', '已回执未写历史']]) {
    test('强制退出后恢复待核对记录 · ' + stage, async (t) => {
      const dir = mkdtempSync(join(tmpdir(), 'desk-restart-'))
      t.after(() => rmSync(dir, { recursive: true, force: true }))
      const worker = new Worker(new URL(import.meta.url), { workerData: { dir, stop } })
      assert.deepEqual(await once(worker, 'exit'), [17])
      const { api, launch } = fixture(dir)
      const [row] = await api.recovery()
      assert.equal(row.launching, false)
      assert.equal(row.available, true)
      assert.deepEqual(await api.activity(), [])
      await assert.rejects(launch(), /最近开发/)
      const calls = join(dir, 'calls')
      assert.equal(existsSync(calls) ? readFileSync(calls, 'utf8') : '', stop === 'pending' ? '' : '1')
      await api.resolveRecovery({ uid: row.uid, confirmed: true })
      assert.deepEqual(await fixture(dir).api.recovery(), [])
    })
  }
}
