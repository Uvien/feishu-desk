import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { handlers } from '../../dist/plugin/src/worker.mjs'
import { createDispatch } from '../../dist/plugin/src/dispatch.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_BINARY || undefined })
after(() => browser.close())
const url = new URL('../../dist/plugin/ui/index.html', import.meta.url).href
const archived = { projectKey: 'demo', id: '90071992547409931', title: '已归档需求' }
const items = [
  { projectKey: 'demo', id: '101', title: '关联需求' },
  { projectKey: 'demo', id: '102', title: '另一需求' },
]

/** 面板共享 Worker 和存储，省略变更通知以覆盖旧详情仍可点击的时序。 */
async function fixture(t) {
  const context = await browser.newContext({ offline: true, viewport: { width: 1220, height: 960 } })
  context.setDefaultTimeout(5000)
  const errors = []
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
  })
  // 即使上层捕获调用异常，误用 CLI 或终端也必须让测试失败。
  function forbidden(method) {
    errors.push(method)
    throw new Error('意外调用 ' + method)
  }

  const target = { id: 'code', name: '研发区', kind: 'worktree', hostId: 'local', path: '/code', branch: 'main' }
  const other = { ...target, id: 'other', name: '另一区', path: '/other' }
  let currentId = other.id
  const opened = []
  const data = new Map()
  const orca = {
    storage: {
      keys: async () => [...data.keys()],
      get: async (key) => structuredClone(data.get(key)),
      set: async (key, value) => data.set(key, structuredClone(value)),
      delete: async (key) => data.delete(key),
    },
    host: {
      async call(method, input) {
        switch (method) {
          case 'workspace.list': return { workspaces: [{ ...target }, { ...other }], truncated: false }
          case 'workspace.readContext': return { workspaceId: currentId }
          case 'workspace.open':
            opened.push(input)
            currentId = input.workspaceId
            return { opened: true }
          default: return forbidden(method)
        }
      },
    },
  }
  const project = {
    list: async () => ({ items, total: items.length, hasMore: false }),
    async detail({ projectKey, id }) {
      const item = [...items, archived].find((row) => row.projectKey === projectKey && row.id === id)
      if (!item) throw new Error('工作项不存在')
      return { ...item, description: '' }
    },
  }
  const api = handlers(orca, { project }, createDispatch(orca, forbidden))

  async function panel(id) {
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.exposeFunction('requestPlugin', async (method, input) => {
      const name = method.replace(/^desk\./, '')
      if (name === 'diagnostics') return forbidden(name)
      try {
        return { ok: true, data: await api[name](input ?? {}, id) }
      } catch (error) {
        return { ok: false, error: error.message }
      }
    })
    await page.addInitScript(() => {
      window.orca = { plugin: { request: window.requestPlugin } }
    })
    await page.goto(url)
    await page.locator('[data-wb="page:inbox"]:visible').first().click()
    await page.locator('#detail h2').filter({ hasText: items[0].title }).waitFor()
    return page
  }
  return { panel, target, opened, data }
}

async function bind(page, workspaceId) {
  await page.click('[data-do="choose"]')
  await page.selectOption('#ws', workspaceId)
  await page.click('[data-do="bind"]')
  await page.locator('#drawer').waitFor({ state: 'hidden' })
  await page.locator('[data-do="openWorkspace"]:enabled').waitFor()
}

/** 等到页面显示核验结果，再检查宿主是否打开过工作区。 */
async function openWorkspace(page, expectedError) {
  await page.click('[data-do="openWorkspace"]')
  if (expectedError) await page.locator('#wsMessage').filter({ hasText: expectedError }).waitFor()
  else await page.locator('#toast').filter({ hasText: /已打开.*工作区/ }).waitFor()
}

test('无 Agent CLI 可关联，重开面板后打开原工作区并反查关联需求', async (t) => {
  const { panel, target, opened } = await fixture(t)
  const first = await panel('first')
  await bind(first, target.id)
  await first.close()
  const page = await panel('reopened')
  assert.equal(await page.textContent('#wslabel'), target.name)
  assert.deepEqual(opened, [])
  await openWorkspace(page)
  assert.deepEqual(opened, [{ workspaceId: target.id }])

  await page.locator('[data-do="row"]').filter({ hasText: items[1].title }).click()
  await page.locator('#detail h2').filter({ hasText: items[1].title }).waitFor()
  // 另一需求绑定到不同工作区，反查结果应只含当前工作区的需求。
  await bind(page, 'other')
  await page.click('#workspaceLookup')
  const result = page.locator('#drawer [data-workspace-item]')
  assert.ok((await result.innerText()).includes(items[0].title))
  await result.click()
  await page.locator('#detail h2').filter({ hasText: items[0].title }).waitFor()
  assert.deepEqual(opened, [{ workspaceId: target.id }])
})

test('关联后切换分支，旧详情不能打开工作区或沿用旧选择', async (t) => {
  const { panel, target, opened } = await fixture(t)
  const page = await panel('main')
  await bind(page, target.id)
  target.branch = 'feature'
  await openWorkspace(page, /重新选择|核对/)
  assert.deepEqual(opened, [])
  await page.click('[data-do="choose"]')
  assert.equal(await page.inputValue('#ws'), '')
  assert.ok(await page.isDisabled('[data-do="bind"]'))
})

for (const action of ['改绑', '解除关联']) {
  test('另一面板' + action + '后，旧面板不能打开原目标', async (t) => {
    const { panel, target, opened } = await fixture(t)
    const first = await panel('first')
    await bind(first, target.id)
    const second = await panel('second')
    if (action === '改绑') {
      await bind(second, 'other')
    } else {
      await second.click('[data-do="choose"]')
      await second.click('[data-do="unbind"]')
      await second.locator('#drawer').waitFor({ state: 'hidden' })
      assert.equal(await second.locator('[data-do="openWorkspace"]').count(), 0)
    }
    await openWorkspace(first, /关联已变化|刷新工作项/)
    assert.deepEqual(opened, [])
    if (action === '改绑') {
      await openWorkspace(second)
      assert.deepEqual(opened, [{ workspaceId: 'other' }])
    }
  })
}

test('通过长单号反查待办之外的旧关联，只进详情，不能误开工作区', async (t) => {
  const { panel, opened, data } = await fixture(t)
  data.set('binding:demo:' + archived.id, { name: '另一区', workspaceId: 'other' })
  data.set('binding:demo:101', { name: '另一区', workspaceId: 'other' })
  const page = await panel('prior')
  await page.setViewportSize({ width: 320, height: 740 })
  await page.click('#workspaceLookup')
  const search = page.getByRole('searchbox', { name: '搜索关联需求' })
  await search.fill('#' + archived.id)
  const result = page.locator('[data-workspace-item]')
  assert.equal(await result.count(), 1)
  assert.match(await result.innerText(), /需重新核对/)
  await search.press('Enter')
  await page.locator('#detail h2').filter({ hasText: archived.title }).waitFor()
  await openWorkspace(page, /重新选择|核对/)
  assert.deepEqual(opened, [])
})
