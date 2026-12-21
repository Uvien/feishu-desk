import { strict as assert } from 'node:assert'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({
  headless: true,
  ...(process.env.BROWSER_BINARY ? { executablePath: process.env.BROWSER_BINARY } : {}),
})
try {
  for (const width of [1220, 760, 604, 360]) {
    const page = await browser.newPage({
      viewport: { width, height: width > 760 ? 965 : 899 },
      offline: true,
    })
    page.setDefaultTimeout(3200)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const click = (action) =>
      page
        .locator('[data-do="' + action + '"]')
        .first()
        .click()
    const frame = async () => {
      const sizes = await page.evaluate(() => [
        document.body.scrollWidth,
        document.body.clientWidth,
        ...[...document.querySelectorAll('dialog[open] .scroll,nav,#detail')].map(
          (n) => n.scrollWidth - n.clientWidth,
        ),
      ])
      assert.equal(sizes[0], sizes[1])
      assert.ok(
        sizes.slice(2).every((v) => v <= 2),
        JSON.stringify(sizes),
      )
    }
    await page.goto(pathToFileURL(resolve('dist/preview.html')).href)
    await page.click('[data-wb="page:inbox"]')
    await page.waitForSelector('.row')
    assert.equal(await page.locator('.row').count(), 8)
    await page.fill('#query', '1001')
    assert.equal(await page.locator('.row').count(), 1)
    await page.fill('#query', '')
    await click('row')
    await frame()
    await click('doc')
    await click('compare')
    await page.waitForSelector('.diff .add')
    await click('include')
    await page.waitForSelector('input:checked')
    if (width === 1220 || width === 360) await page.screenshot({ path: 'dist/preview-' + width + '.png' })
    await click('choose')
    await page.selectOption('#ws', 'w2')
    await click('bind')
    assert.equal(await page.textContent('#wslabel'), '示例工作区 B')
    await page.click('#settings')
    await page.fill('#mine', '分析 {{workitem.title}}')
    await click('store')
    await click('configure')
    await page.click('[data-mode="personal"]')
    await frame()
    await click('review')
    await page.waitForSelector('.prompt')
    assert.match(await page.textContent('.prompt'), /分析 任务列表支持按状态筛选/)
    assert.match(await page.textContent('.prompt'), /保留筛选条件/)
    await frame()
    await click('send')
    assert.match(await page.textContent('#toast'), /模拟派发/)
    if (width < 736) await click('back')
    await page.selectOption('#filter', 'sample-b')
    assert.equal(await page.locator('.row').count(), 2)
    assert.deepEqual(errors, [])
    console.log('passed', width)
    await page.close()
  }
} finally {
  await browser.close()
}
