import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { handlers } from '../../dist/plugin/src/worker.mjs'
import { createDispatch } from '../../dist/plugin/src/dispatch.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_BINARY || undefined })
after(() => browser.close())
const url = new URL('../../dist/plugin/ui/index.html', import.meta.url).href
const item = { projectKey: 'demo', id: '101', title: '订单联调' }
const key = 'binding:demo:101'
const row = (page, id) => page.locator('[data-bound-workspace="' + id + '"]')

/** 从单项关联开始，用安装包页面新增第二项。重开面板时从内存存储恢复关联。 */
async function fixture(t, currentId = 'temp') {
  const context = await browser.newContext({ offline: true, viewport: { width: 1220, height: 960 } })
  context.setDefaultTimeout(5000)
  const errors = [], opened = [], launches = []
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
  })
  const data = new Map()
  const workspaces = ['client', 'server', 'temp'].map(id => ({
    id, name: id + ' 工作区', hostId: 'local', kind: 'worktree', path: '/' + id, branch: 'main',
  }))
  function forbidden(method) {
    errors.push(method)
    throw new Error('意外调用 ' + method)
  }
  const orca = {
    storage: {
      keys: async () => [...data.keys()],
      get: async key => structuredClone(data.get(key)),
      set: async (key, value) => data.set(key, structuredClone(value)),
      delete: async key => data.delete(key),
    },
    host: {
      async call(method, input) {
        switch (method) {
          case 'workspace.list': return { workspaces: structuredClone(workspaces), truncated: false }
          case 'workspace.readContext': return { workspaceId: currentId }
          case 'workspace.open':
            currentId = input.workspaceId
            opened.push(currentId)
            return { opened: true }
          case 'agents.list': return { agents: [] }
          case 'agent.launch':
            launches.push({ ...input })
            return { terminalId: 't' }
          default: return forbidden(method)
        }
      },
    },
  }
  const project = {
    list: async () => ({ items: [item], total: 1, hasMore: false }),
    detail: async () => ({ ...item, description: '' }),
  }
  const run = async (program, args) => program === 'orca' && args[0] === 'agent' && args[1] === 'installed'
    ? { result: { agents: [{ id: 'demo' }] } }
    : forbidden(program)

  async function panel() {
    const api = handlers(orca, { project }, createDispatch(orca, run))
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await page.exposeFunction('requestPlugin', async (method, input) => {
      const name = method.replace(/^desk\./, '')
      if (name === 'diagnostics') return forbidden(name)
      try {
        return { ok: true, data: await api[name](input ?? {}, 'panel') }
      } catch (error) {
        return { ok: false, error: error.message }
      }
    })
    await page.addInitScript(() => { window.orca = { plugin: { request: window.requestPlugin } } })
    await page.goto(url)
    await page.locator('[data-wb="page:inbox"]:visible').first().click()
    await page.locator('#detail h2').filter({ hasText: item.title }).waitFor()
    return page
  }

  const page = await panel()
  for (const [action, id] of [['choose', 'client'], ['addWorkspace', 'server']]) {
    await page.click('[data-do="' + action + '"]')
    await page.selectOption('#ws', id)
    await page.click('[data-do="bind"]')
    await page.locator('#drawer').waitFor({ state: 'hidden' })
    assert.equal(data.get(key).workspaceId, 'client')
    if (action === 'choose') assert.ok(!Object.hasOwn(data.get(key), 'additional'))
  }
  assert.ok(!Object.hasOwn(data.get(key), 'additional'))
  const additional = data.get('extras:demo:101')
  assert.deepEqual(additional.map(entry => entry.workspaceId), ['server'])
  assert.ok(!Object.hasOwn(additional[0], 'additional'))
  assert.deepEqual(opened, [])
  assert.deepEqual(launches, [])
  return { page, panel, data, opened, launches }
}

/** 等待页面处理完宿主回执，再检查打开目标。 */
async function openWorkspace(scope) {
  await scope.locator('[data-do="openWorkspace"]').click()
  await scope.locator('[data-do="openWorkspace"]:enabled').waitFor()
}

test('重开后两个关联都能独立打开，并从各自工作区反查到同一需求', async t => {
  const { page, panel, opened, launches } = await fixture(t)
  await page.close()
  const restored = await panel()
  await restored.click('#workspaceLookup')
  await restored.getByText('暂无关联需求').waitFor()
  await restored.click('#drawer [data-do="close"]')
  for (const id of ['client', 'server']) {
    await openWorkspace(row(restored, id))
    assert.equal(opened.at(-1), id)
    await restored.click('#workspaceLookup')
    const result = restored.locator('#drawer [data-workspace-item]')
    assert.ok((await result.innerText()).includes(item.title))
    assert.ok((await restored.innerText('#drawer')).includes(id + ' 工作区'))
    await restored.click('#drawer [data-do="close"]')
  }
  assert.deepEqual(opened, ['client', 'server'])
  assert.deepEqual(launches, [])
})

for (const [remove, keep] of [['client', 'server'], ['server', 'client']]) {
  test('解除 ' + remove + ' 后保留 ' + keep + '，恢复单项格式', async t => {
    const { page, data, opened } = await fixture(t)
    await row(page, remove).locator('[data-do="choose"]').click()
    await page.click('[data-do="unbind"]')
    await page.locator('#drawer').waitFor({ state: 'hidden' })
    assert.equal(data.get(key).workspaceId, keep)
    assert.ok(!data.has('extras:demo:101'))
    assert.ok(!Object.hasOwn(data.get(key), 'additional'))
    await openWorkspace(page)
    assert.deepEqual(opened, [keep])
  })
}

for (const [currentId, workspaceId] of [['temp', 'server'], ['client', 'temp']]) {
  test('多关联派发不预选，明确选择后仅在 ' + workspaceId + ' 启动一次', async t => {
    const { page, data, launches } = await fixture(t, currentId)
    const saved = structuredClone([data.get(key), data.get('extras:demo:101')])
    await page.click('[data-do="configure"]')
    assert.equal(await page.inputValue('#ws'), '')
    assert.ok(await page.isDisabled('[data-do="review"]'))
    await page.selectOption('#ws', workspaceId)
    await page.click('[data-do="review"]')
    const prompt = await page.textContent('.prompt')
    assert.ok((await page.innerText('.compose-route')).includes(workspaceId + ' 工作区'))
    assert.deepEqual(launches, [])
    await page.click('[data-do="send"]')
    await page.locator('#drawer').waitFor({ state: 'hidden' })
    assert.deepEqual(launches, [{ workspaceId, agent: 'demo', prompt }])
    assert.deepEqual([data.get(key), data.get('extras:demo:101')], saved)
  })
}
