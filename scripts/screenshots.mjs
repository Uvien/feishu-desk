import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const preview = new URL('../dist/preview.html', import.meta.url)
const browser = await chromium.launch({ executablePath: process.env.BROWSER_BINARY || undefined })
try {
  // 在独立的离线页面生成市场图片，只允许加载构建出的单文件预览。
  const page = await browser.newPage({
    offline: true, reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    viewport: { width: 1600, height: 1000 },
  })
  page.setDefaultTimeout(6000)
  const errors = []
  const shots = new Map()
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.url() !== preview.href) errors.push('检测到预览以外的请求')
  })
  await page.clock.setFixedTime(new Date('2030-05-15T14:30:00+08:00'))
  await page.goto(preview.href)
  await page.waitForSelector('.td-row')
  assert.equal(await page.locator('#badge').innerText(), '离线演示')
  const list = await page.evaluate(() => window.deskDemo('list'))
  assert.equal(list.items.length, 8)
  for (const item of list.items) {
    assert.match(item.projectName, /^示例项目 [A-C]$/)
    assert.match(item.id, /^100[1-8]$/)
  }

  /** 等页面内容就绪再截屏，避免光标悬停遮挡导航。 */
  async function capture(name, target) {
    await page.waitForSelector(target)
    await page.mouse.move(0, 0)
    shots.set(name, await page.screenshot({ animations: 'disabled' }))
  }

  await capture('overview', '.wb-summary')
  await page.locator('#customViews [data-view-act="select"]').first().click()
  await capture('column', '.collection-row')
  await page.click('#desk-tabs [data-wb="page:agents"]')
  await capture('agents', '.wb-run')
  await page.click('#desk-tabs [data-wb="page:weekly"]')
  await page.fill('[data-weekly="notes"]', '已核对列表筛选与分页选择。下周继续验证表单在窄屏下的布局。')
  await page.click('[data-weekly="generate"]')
  await page.waitForFunction(() => document.querySelector('[data-weekly="draft"]').value.includes('已核对列表'))
  await capture('weekly', '[data-weekly="draft"]')
  await page.click('#desk-tabs [data-wb="page:overview"]')
  await page.click('.td-filter[data-wb="group:bug"]')
  await page.locator('.row').filter({ hasText: '导出文件' }).click()
  await page.click('[data-do="configure"]')
  await page.setViewportSize({ width: 1280, height: 800 })
  await capture('dispatch', '[data-mode="bug"][aria-pressed="true"]')
  assert.deepEqual(errors, [])
  for (const [name, png] of shots) {
    await writeFile(new URL('../assets/' + name + '.png', import.meta.url), png)
  }
} finally {
  await browser.close()
}
