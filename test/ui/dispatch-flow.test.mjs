import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { handlers } from '../../dist/plugin/src/worker.mjs'
import { createServices } from '../../dist/plugin/src/services.mjs'
import { createDispatch } from '../../dist/plugin/src/dispatch.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_BINARY || undefined })
after(() => browser.close())
const url = new URL('../../dist/plugin/ui/index.html', import.meta.url).href

/** 使用安装包的页面、Worker 和数据转换逻辑，外部命令只返回合成数据。 */
async function cli(program, args) {
  if (program === 'orca') return { result: { agents: [{ id: 'demo' }] } }
  if (program === 'lark-cli') return { document: { content: '示例正文\n<sheet/>', revision_id: 2 } }
  const item = { work_item_id: 101, work_item_name: '示例工作项', work_item_type_key: 'story' }
  if (program === 'meegle' && args[0] === 'auth') return { authenticated: true }
  if (program === 'meegle' && args[0] === 'mywork') {
    return { total: 1, list: [{ project_key: 'demo', work_item_info: item }] }
  }
  if (program === 'meegle' && args[0] === 'workitem') {
    return {
      work_item_attribute: { ...item, owned_project: { key: 'demo' } },
      work_item_fields: [{ key: 'description', value: 'https://example.feishu.cn/docx/One' }],
    }
  }
  throw new Error('未模拟的命令')
}

/** 每次查询返回值快照，允许在配置、确认和回执三个时点独立切换分支。 */
async function configure(t, saved) {
  const ws = { id: 'w', name: '示例区', kind: 'worktree', hostId: 'local', path: '/sample', branch: 'main' }
  const other = { ...ws, id: 'other', name: '另一区', path: '/other' }
  const state = { ws, currentId: ws.id, storage: new Map(), launches: [], navigation: [], exported: null }
  if (saved) state.storage.set('binding:demo:101', saved)
  const orca = {
    storage: state.storage,
    host: {
      async call(method, input) {
        switch (method) {
          case 'workspace.list': return { workspaces: [{ ...ws }, { ...other }], truncated: false }
          case 'workspace.readContext': return { workspaceId: state.currentId }
          case 'agent.launch':
            state.launches.push({ ...input, branch: ws.branch })
            state.onLaunch?.()
            return { terminalId: 't' }
          case 'agents.list':
            return { agents: [{ terminalId: 't', agent: 'demo', state: 'done', stateStartedAt: Date.now() }] }
          case 'workspace.open':
            state.navigation.push([method, input.workspaceId])
            return { opened: input.workspaceId === ws.id }
          case 'terminal.list': return { terminals: state.closed ? [] : [{ id: 't' }] }
          case 'terminal.focus':
            state.navigation.push([method, input.terminalId])
            return { focused: input.terminalId === 't' }
          default: throw new Error('未模拟的宿主调用')
        }
      },
    },
  }
  const createWorker = (host) => handlers(host, createServices(cli), createDispatch(host, cli))
  const api = createWorker(orca)
  /** 重启只继承持久化数据，隔离旧 Worker 按存储对象缓存的状态。 */
  function restart() {
    state.storage = structuredClone(state.storage)
    return createWorker({ ...orca, storage: state.storage })
  }
  const launchReplies = []
  const page = await browser.newPage({ offline: true, viewport: { width: 1220, height: 960 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  page.setDefaultTimeout(5000)
  await page.exposeFunction('requestPlugin', async (method, input) => {
    const name = method.replace(/^desk\./, '')
    if (name === 'diagnostics') throw new Error('不执行本机命令')
    let reply
    try {
      const data = await api[name](input, 'panel')
      if (name === 'targets' && state.loseTargets) {
        state.loseTargets = false
        throw new Error('列表返回失败')
      }
      reply = { ok: true, data }
    } catch (error) {
      reply = { ok: false, error: error.message }
    }
    if (name === 'launch') launchReplies.push(reply)
    return reply
  })
  await page.exposeFunction('saveAs', (data) => {
    state.exported = data
    return { status: 'saved' }
  })
  await page.addInitScript(() => {
    window.orca = { plugin: { request: window.requestPlugin }, files: { saveAs: window.saveAs } }
  })
  const click = (name) => page.locator('[data-do="' + name + '"]:visible').first().click()
  const tab = (name) => page.locator('[data-wb="page:' + name + '"]:visible').first().click()
  /** 从实际确认页提交，按 Worker 回执区分启动前和启动后的错误。 */
  async function sendOnce() {
    await click('review')
    await click('send')
    await page.locator('[data-do="send"]').waitFor({ state: 'hidden' })
    assert.equal(launchReplies.length, 1)
    return launchReplies[0]
  }
  await page.goto(url)
  await tab('inbox')
  await click('doc')
  await click('include')
  await click('configure')
  await page.fill('#instruction', '核对验收条件')
  return { page, click, tab, state, api, restart, sendOnce }
}

/** 从另一面板重新预览同一工作项，排除旧票据失效造成的误判。 */
async function dispatchAgain(api) {
  const panel = 'retry'
  const { token } = await api.detail({ ref: { projectKey: 'demo', id: '101' } }, panel)
  const { targetVersion } = await api.targets({ token }, panel)
  const { ticket } = await api.prepare({
    token, targetVersion, indices: [], workspaceId: 'w', agent: 'demo', instruction: '再次核对验收条件',
  }, panel)
  assert.ok(ticket)
  return api.launch({ ticket }, panel)
}

/** 仅让指定类别写入失败，其他类别仍按真实顺序保存。 */
function failWrite(storage, target) {
  const set = storage.set.bind(storage)
  storage.set = (key, value) => {
    if (key === target) throw new Error('写入失败')
    return set(key, value)
  }
}

test('预览前切分支必须重选，保留指令与正文，确认后可定位会话并导出周报', async (t) => {
  const { page, click, tab, state, api } = await configure(t)
  state.ws.branch = 'feature'
  await click('review')
  await page.locator('#msg').filter({ hasText: '重新选择工作区' }).waitFor()
  assert.equal(await page.inputValue('#ws'), '')
  assert.ok(await page.isDisabled('[data-do="review"]'))
  assert.equal(await page.inputValue('#instruction'), '核对验收条件')
  assert.equal(await page.locator('[data-do="send"]').count(), 0)
  await page.selectOption('#ws', 'w')
  await click('review')
  const prompt = await page.textContent('.prompt')
  assert.match(prompt, /示例正文/)
  assert.match(await page.textContent('.compose-files'), /嵌入表格未展开/)
  assert.match(await page.textContent('.compose-route'), /分支 feature/)
  assert.equal(state.launches.length, 0)
  await click('send')
  await page.waitForSelector('#drawer', { state: 'hidden' })
  assert.deepEqual(state.launches, [{ workspaceId: 'w', agent: 'demo', branch: 'feature', prompt }])
  assert.doesNotMatch(JSON.stringify([...state.storage]), /示例正文|核对验收条件/)
  await tab('agents')
  await page.waitForSelector('#history [data-state="done"]')
  await page.click('#history [data-wb^="open:"]')
  await page.locator('#toast').filter({ hasText: '已定位原终端' }).waitFor()
  await tab('weekly')
  await page.click('[data-weekly="generate"]')
  const draft = await page.inputValue('[data-weekly="draft"]')
  await page.click('[data-weekly="export"]')
  await page.locator('#toast').filter({ hasText: '周报已保存' }).waitFor()
  assert.equal(state.exported.data, draft)
  assert.match(draft, /示例工作项/)
  assert.match(draft, /结果待核对/)
  assert.doesNotMatch(draft, /示例正文/)
  assert.deepEqual(await api.recovery(), [])
})

test('预览后切分支时拒绝启动，旧确认按钮不可再用', async (t) => {
  const { page, click, state, api } = await configure(t)
  await click('review')
  await page.waitForSelector('.prompt')
  state.ws.branch = 'other'
  await click('send')
  await page.locator('#msg').filter({ hasText: '工作区已变化' }).waitFor()
  assert.ok(await page.isHidden('[data-do="send"]'))
  assert.equal(state.launches.length, 0)
  assert.deepEqual(await api.activity(), [])
  assert.deepEqual(await api.recovery(), [])
})

test('回执前切分支时历史保留原目标，无法误定位到新分支', async (t) => {
  const { page, click, state, api } = await configure(t)
  state.onLaunch = () => { state.ws.branch = 'other' }
  await click('review')
  await click('send')
  await page.waitForSelector('#drawer', { state: 'hidden' })
  const [row] = await api.activity()
  assert.equal(row.branch, 'main')
  assert.equal(row.available, false)
  assert.equal(row.state, 'unknown')
  await assert.rejects(api.openActivity({ uid: row.uid }), /工作区已变化/)
  state.ws.branch = 'main'
  assert.equal((await api.activity())[0].available, true)
})

test('启动超时只请求一次，打开原工作区后仍须人工核对才能再次派发', async (t) => {
  const { state, api, sendOnce } = await configure(t)
  state.onLaunch = () => { throw Object.assign(new Error(), { code: 'timeout' }) }
  const reply = await sendOnce()
  assert.equal(reply.ok, false)
  assert.match(reply.error, /超时|结果未知/)
  assert.match(reply.error, /核对|检查/)
  assert.equal(state.launches.length, 1)
  assert.deepEqual(await api.activity(), [])
  assert.ok(state.storage.has('recovery:v1'))
  assert.doesNotMatch(JSON.stringify([...state.storage]), /示例正文|核对验收条件/)
  const pending = await api.recovery()
  assert.equal(pending.length, 1)
  const { uid } = pending[0]
  assert.ok(uid)

  state.onLaunch = undefined
  state.currentId = 'other'
  state.ws.branch = 'other'
  await assert.rejects(api.openRecovery({ uid }), /工作区|分支/)
  assert.deepEqual(state.navigation, [])
  state.ws.branch = 'main'
  await api.openRecovery({ uid })
  assert.deepEqual(state.navigation, [['workspace.open', 'w']])
  assert.equal(state.launches.length, 1)
  await assert.rejects(async () => api.resolveRecovery({ uid, confirmed: false }))
  await assert.rejects(dispatchAgain(api), /核对|待确认/)
  assert.deepEqual((await api.recovery()).map(row => row.uid), [uid])
  assert.equal(state.launches.length, 1)

  await api.resolveRecovery({ uid, confirmed: true })
  assert.deepEqual(await api.recovery(), [])
  assert.equal(state.launches.length, 1)
  await dispatchAgain(api)
  assert.equal(state.launches.length, 2)
  assert.equal(state.launches[1].workspaceId, 'w')
  assert.equal((await api.activity()).length, 1)
  assert.deepEqual(await api.recovery(), [])
})

test('启动前无法保存待核对记录时禁止调用宿主启动', async (t) => {
  const { state, api, sendOnce } = await configure(t)
  failWrite(state.storage, 'recovery:v1')
  const reply = await sendOnce()
  assert.equal(state.launches.length, 0)
  assert.equal(reply.ok, false)
  assert.match(reply.error, /保存|写入|存储/)
  assert.deepEqual(await api.activity(), [])
  assert.deepEqual(await api.recovery(), [])
})

test('启动成功但派发历史保存失败时保留待核对记录，不重试启动', async (t) => {
  const { state, api, sendOnce } = await configure(t)
  failWrite(state.storage, 'activity:v1')
  let savedUid
  state.onLaunch = () => { savedUid = state.storage.get('recovery:v1')?.[0]?.uid }
  const reply = await sendOnce()
  assert.ok(savedUid)
  assert.equal(reply.ok, true)
  assert.match(reply.data.warning, /已启动/)
  assert.match(reply.data.warning, /核对|检查/)
  assert.deepEqual(await api.activity(), [])
  assert.deepEqual((await api.recovery()).map(row => row.uid), [savedUid])
  await assert.rejects(dispatchAgain(api), /核对|待确认/)
  assert.equal(state.launches.length, 1)
})

test('重启后清空派发历史不影响待核对记录和重复启动拦截', async (t) => {
  const { state, api, restart, sendOnce } = await configure(t)
  // 用另一面板生成一条历史，避免在空历史上验证清空。
  await dispatchAgain(api)
  assert.equal((await api.activity()).length, 1)
  state.onLaunch = () => { throw Object.assign(new Error(), { code: 'timeout' }) }
  const reply = await sendOnce()
  assert.equal(reply.ok, false)
  assert.equal(state.launches.length, 2)
  const pending = await api.recovery()
  assert.equal(pending.length, 1)
  const { uid } = pending[0]

  state.onLaunch = undefined
  const restarted = restart()
  assert.equal((await restarted.activity()).length, 1)
  assert.deepEqual((await restarted.recovery()).map(row => row.uid), [uid])
  await restarted.clearActivity({ confirmed: true })
  assert.deepEqual(await restarted.activity(), [])
  assert.deepEqual((await restarted.recovery()).map(row => row.uid), [uid])
  await assert.rejects(dispatchAgain(restarted), /核对|待确认/)
  assert.equal(state.launches.length, 2)
  await restarted.resolveRecovery({ uid, confirmed: true })
  assert.deepEqual(await restart().recovery(), [])
  assert.equal(state.launches.length, 2)
})

test('旧关联需要重选，同名换路径后丢失刷新回包也不会静默派发', async (t) => {
  const { page, click, state } = await configure(t, { workspaceId: 'w', name: '示例区' })
  assert.equal(await page.inputValue('#ws'), '')
  assert.ok(await page.isDisabled('[data-do="review"]'))
  await page.selectOption('#ws', 'w')
  state.ws.path = '/changed'
  state.loseTargets = true
  await click('review')
  await page.locator('#msg').filter({ hasText: '列表返回失败' }).waitFor()
  await click('review')
  await page.locator('#msg').filter({ hasText: '重新选择工作区' }).waitFor()
  assert.equal(await page.inputValue('#ws'), '')
  assert.equal(await page.inputValue('#instruction'), '核对验收条件')
  assert.equal(state.launches.length, 0)
  await page.selectOption('#ws', 'w')
  await click('review')
  await page.waitForSelector('.prompt')
  assert.equal(state.launches.length, 0)
})

test('最近开发可打开原工作区，取消核对保留提醒，确认仅移除提醒', async (t) => {
  const { page, tab, state, api, sendOnce } = await configure(t)
  state.onLaunch = () => { throw Object.assign(new Error(), { code: 'timeout' }) }
  await sendOnce()
  await page.keyboard.press('Escape')
  await tab('history')
  const pending = page.locator('#wb-recovery')
  await pending.getByText('结果未知').waitFor()
  assert.match(await pending.innerText(), /示例工作项/)
  assert.equal(await page.locator('#history .wb-run').count(), 0)
  await pending.getByRole('button', { name: '打开原工作区' }).click()
  await page.locator('#toast').filter({ hasText: '已打开原工作区' }).waitFor()
  assert.deepEqual(state.navigation, [['workspace.open', 'w']])
  await page.setViewportSize({ width: 320, height: 740 })
  assert.ok(await pending.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  const resolve = pending.getByRole('button', { name: '已核对' })
  await resolve.click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await api.recovery()).length, 1)
  await resolve.click()
  await page.getByRole('button', { name: '确认已核对' }).click()
  await pending.waitFor({ state: 'hidden' })
  assert.deepEqual(await api.recovery(), [])
  assert.deepEqual(await api.activity(), [])
  assert.equal(state.launches.length, 1)
})

test('详情返回最近会话，终端关闭时只打开工作区，不再派发', async (t) => {
  const { page, state, sendOnce } = await configure(t)
  assert.ok((await sendOnce()).ok)
  const back = page.locator('[data-do="returnSession"]')
  await back.click()
  await page.locator('#toast').filter({ hasText: '已定位原终端' }).waitFor()
  assert.deepEqual(state.navigation, [['workspace.open', 'w'], ['terminal.focus', 't']])
  state.closed = true
  await back.click()
  await page.locator('#toast').filter({ hasText: /工作区.*原终端/ }).waitFor()
  assert.deepEqual(state.navigation.slice(2), [['workspace.open', 'w']])
  assert.equal(state.launches.length, 1)
  assert.ok(await page.locator('[data-select="0"]').isChecked())
})

for (const [mode, name] of [['analysis', '需求分析'], ['bug', 'Bug 定位']]) {
  test(name + '结束后可以新建开发任务，预览前不启动、不复制旧指令', async t => {
    const { page, state, api, click, sendOnce } = await configure(t)
    await page.click(`[data-mode="${mode}"]`)
    await page.fill('#instruction', '这是上一轮的指令')
    assert.ok((await sendOnce()).ok)
    const [record] = await api.activity()
    assert.equal(record.mode, mode)
    const start = page.locator('[data-do="startBuild"]')
    await start.waitFor()
    assert.ok((await page.innerText('.workspace-session-title')).includes(name))
    // 没有关联时切到其他工作区，不得把新任务默认发往刚获得焦点的目标。
    if (mode === 'bug') state.currentId = 'other'
    await start.click()
    assert.equal(await page.getAttribute('#instruction', 'data-mode'), 'build')
    assert.ok(await page.isVisible('#build-note'))
    assert.equal(await page.inputValue('#ws'), mode === 'bug' ? '' : 'w')
    if (mode === 'bug') await page.selectOption('#ws', 'w')
    await click('review')
    const prompt = await page.textContent('.prompt')
    assert.match(prompt, /完成开发/)
    assert.match(prompt, /示例正文/)
    assert.doesNotMatch(prompt, /这是上一轮的指令/)
    assert.equal(state.launches.length, 1)
    assert.deepEqual(state.navigation, [])
    await click('send')
    await page.locator('#drawer').waitFor({ state: 'hidden' })
    assert.equal(state.launches.length, 2)
    assert.equal((await api.activity())[0].mode, 'build')
    await start.waitFor({ state: 'hidden' })
  })
}
