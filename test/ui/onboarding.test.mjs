import assert from 'node:assert/strict'
import { after, test } from 'node:test'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_BINARY || undefined })
const preview = new URL('../../dist/preview.html', import.meta.url).href
after(() => browser.close())

/** 仅替换首屏数据，保留离线预览的页面切换、弹窗和刷新流程。 */
function simulate({ error, history }) {
  const state = window.onboarding = { loads: 0 }
  let demo
  Object.defineProperty(window, 'deskDemo', {
    set(fn) { demo = fn },
    get() { return request },
  })
  async function request(name, input) {
    if (name === 'activity' && !history) return []
    if (name === 'list' && ++state.loads === 1) {
      if (error) throw new Error(error)
      return { items: [], total: 0, hasMore: false }
    }
    return demo(name, input)
  }
}

const cases = [
  ['未找到 Meegle', '找不到 meegle，请检查 CLI 安装和 PATH。', '环境检查'],
  ['请登录飞书项目', '飞书项目未登录或登录已过期，请在终端执行 meegle auth login。', '环境检查'],
  ['网络连接异常', '网络超时 <b>请重试</b>', '刷新待办'],
  ['待办同步失败', '飞书项目待办查询失败，请检查 CLI 登录状态、权限和网络。', '刷新待办'],
  ['暂无待办', '', '我的待办'],
]
for (const [title, error, action] of cases) {
  test('今日工作台 · ' + title, async t => {
    const page = await browser.newPage({ offline: true, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => { if (r.url() !== preview) errors.push('意外请求') })
    t.after(async () => {
      await page.close()
      assert.deepEqual(errors, [])
    })
    page.setDefaultTimeout(4000)
    const history = title === '网络连接异常'
    await page.addInitScript(simulate, { error, history })
    await page.goto(preview)
    const guide = page.locator('.td-guide')
    assert.equal(await guide.locator('h2').innerText(), title)
    assert.equal(await guide.locator('.primary').innerText(), action)
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 540 })
      if (width === 320) await page.click('#theme')
      const overflow = await page.locator('#overview, .td-page, .td-guide, .td-guide *').evaluateAll(nodes =>
        nodes.filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 2).map(n => n.tagName),
      )
      assert.deepEqual(overflow, [], width + 'px 横向溢出')
    }
    if (history) {
      assert.equal(await guide.locator('p').innerText(), error)
      assert.ok(await page.locator('.td-activity').isVisible())
      await page.locator('.td-recent').first().click()
      await page.waitForSelector('#drawer .wb-info')
      await page.keyboard.press('Escape')
    } else {
      await guide.locator('[data-wb="manageViews"]').click()
      await page.waitForSelector('#drawer[open]')
      await page.keyboard.press('Escape')
      await guide.locator('[data-wb="page:weekly"]').click()
      await page.fill('[data-weekly="notes"]', '核对本周排期')
      await page.click('#desk-tabs [data-wb="page:overview"]')
    }
    if (error) {
      assert.equal(await page.locator('[data-do="retry"]').count(), 1)
      await page.click('.td-notice [data-wb="diagnostics"]')
      await page.waitForSelector('.wb-probe')
      await page.keyboard.press('Escape')
    } else {
      await guide.locator('.primary').click()
      await page.waitForSelector('#query')
      await page.click('#desk-tabs [data-wb="page:overview"]')
    }
    assert.equal(await page.evaluate(() => window.onboarding.loads), 1)
    await guide.locator('.td-refresh').click()
    await page.waitForSelector('.td-row .td-main')
    assert.equal(await guide.count(), 0)
    assert.equal(await page.evaluate(() => window.onboarding.loads), 2)
  })
}
