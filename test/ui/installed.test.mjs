import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handlers } from '../../dist/plugin/src/worker.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL('../../dist/plugin/ui/index.html', import.meta.url).href
const allowed = new Set([
  'rules', 'views', 'list', 'stars', 'activity', 'transfer',
  'recovery', 'openRecovery', 'resolveRecovery',
])

/** 加载完整安装包。模拟宿主只提供内存存储和文件对话框，不读本机身份或启动工具。 */
async function mount(browser, storage, width) {
  const page = await browser.newPage({ viewport: { width, height: 780 }, offline: true })
  page.setDefaultTimeout(6000)
  const errors = []
  const worker = handlers({
    storage: {
      get: async key => storage.get(key),
      set: async (key, value) => storage.set(key, value),
      keys: async () => [...storage.keys()],
    },
  }, { project: { list: async () => ({ items: [], total: 0, hasMore: false }) } }, {})
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (!request.url().startsWith(new URL('./', url).href)) errors.push('发现外部资源请求')
  })
  await page.exposeFunction('requestPlugin', async (method, input) => {
    const name = method.replace(/^desk\./, '')
    if (name === 'diagnostics') {
      const item = { ok: true, message: '测试环境' }
      return { ok: true, data: { project: item, docs: item, orca: item } }
    }
    if (!allowed.has(name)) {
      errors.push('意外请求 ' + name)
      return { ok: false }
    }
    try {
      return { ok: true, data: await worker[name](input || {}, 'panel') }
    } catch (error) {
      return { ok: false, error: error.message }
    }
  })
  await page.addInitScript(() => {
    window.orca = {
      plugin: { request: window.requestPlugin },
      files: {
        async saveAs({ data }) {
          window.saved = data
          return { status: 'saved' }
        },
      },
    }
  })
  await page.goto(url)
  await page.click('#diagnose')
  await page.click('#desk-transfer')
  return { page, errors }
}

test('已打包插件可在两个独立存储间迁移，预览不写入且保留已有模板', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_BINARY || undefined })
  t.after(() => browser.close())
  const original = new Map([['stars', ['project:101']], ['custom','旧模板'], ['unknown', '不可导出']])
  const target = new Map([['custom', '保留']])
  const old = await mount(browser, original, 1024)
  await old.page.click('#prepare-export')
  await old.page.click('#transfer-confirm')
  await old.page.waitForFunction(() => typeof window.saved === 'string')
  const text = await old.page.evaluate(() => window.saved)
  assert.ok(!text.includes('不可导出'))
  assert.deepEqual(old.errors, [])
  await old.page.close()

  const next = await mount(browser, target, 320)
  await next.page.setInputFiles('#transfer-input', {
    name: 'desk.json', mimeType: 'application/json', buffer: Buffer.from(text),
  })
  await next.page.waitForFunction(() => document.querySelector('#transfer-text').value.length > 0)
  await next.page.click('#preview-data')
  await next.page.waitForSelector('#transfer-confirm:enabled')
  assert.equal(target.size, 1)
  assert.ok(await next.page.locator('#drawer .scroll').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await next.page.click('#transfer-confirm')
  await next.page.getByText('导入完成').waitFor()
  assert.deepEqual(target.get('stars'), original.get('stars'))
  assert.equal(target.get('custom'), '保留')
  assert.equal(original.get('custom'), '旧模板')
  assert.deepEqual(next.errors, [])
})

test('只在侧栏显示打开主标签按钮，点击只发送一次无参数请求', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_BINARY || undefined })
  t.after(() => browser.close())
  for (const surface of ['panel', 'editor']) {
    const page = await browser.newPage({ viewport: { width: 320, height: 740 }, offline: true })
    page.setDefaultTimeout(4500)
    const requests = []
    await page.exposeFunction('requestPlugin', (method, input) => {
      if (method === 'desk.openTab') {
        requests.push(input)
        return { ok: true, data: { opened: true } }
      }
      const data = method === 'desk.rules' ? { developing: [], bugs: [] }
        : method === 'desk.list' ? { items: [], total: 0, hasMore: false } : []
      return { ok: true, data, surface }
    })
    // 两种界面都暴露 document 时也应按宿主传回的类型显示。
    await page.addInitScript(() => {
      window.orca = { document: {}, plugin: { request: window.requestPlugin } }
    })
    await page.goto(url)
    await page.waitForSelector('#sync:enabled')
    const open = page.locator('#openDeskTab')
    if (surface === 'panel') {
      await open.click()
      await page.locator('#toast').filter({ hasText: '已打开' }).waitFor()
      assert.deepEqual(requests, [{}])
    } else {
      await open.waitFor({ state: 'hidden' })
      assert.deepEqual(requests, [])
    }
    await page.close()
  }
})
