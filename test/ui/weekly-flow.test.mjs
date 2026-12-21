import assert from 'node:assert/strict'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_BINARY || undefined })
const url = new URL('../../dist/preview.html', import.meta.url).href

/** 使用预览中的合成数据，复制与保存均不触及系统接口。 */
async function run(width, dark) {
  const page = await browser.newPage({ viewport: { width, height: 740 }, offline: true })
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (r) => {
    if (r.url() !== url) errors.push('意外请求')
  })
  const field = (name) => page.locator('[data-weekly="' + name + '"]')
  const click = (name) => field(name).click()
  const draft = field('draft')
  const manual = '## 手动整理\n已核对筛选结果\n'
  const open = () => page.locator('[data-wb="page:weekly"]:visible').first().click()
  await page.goto(url)
  await page.waitForSelector('.wb-summary')
  if (dark) await page.click('#theme')
  await open()
  await page.click('.dw-sources summary')
  await field('filter').fill('30')
  await field('todos').locator('input').first().check()
  await field('notes').fill('整理开发记录')
  await draft.fill(manual)
  await click('generate')
  assert.ok(await field('confirm').isVisible())
  await click('cancel')
  assert.equal(await draft.inputValue(), manual)
  await click('generate')
  await click('replace')
  const generated = await draft.inputValue()
  assert.match(generated, /整理开发记录/)
  assert.ok(await field('restore').isVisible())
  await page.click('#sync')
  await page.waitForSelector('#sync:enabled')
  await draft.evaluate((e) => e.setSelectionRange(2, 6))
  await click('previous')
  await draft.press('ControlOrMeta+z')
  assert.equal(await draft.inputValue(), '')
  await draft.fill('上周草稿')
  await click('current')
  assert.deepEqual(await draft.evaluate((e) => [e.selectionStart, e.selectionEnd]), [2, 6])
  assert.equal(await field('filter').inputValue(), '30')
  assert.ok(await field('filter').isVisible())
  assert.ok(await field('todos').locator('input').first().isChecked())
  await click('restore')
  assert.equal(await draft.inputValue(), manual)
  await page.locator('[data-wb="page:overview"]:visible').first().click()
  await open()
  assert.equal(await draft.inputValue(), manual)
  await click('restore')
  assert.equal(await draft.inputValue(), generated)
  await click('restore')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
    window.orca = { files: { saveAs: async () => { throw new Error('模拟保存失败') } } }
  })
  await click('copy')
  assert.equal(await draft.evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd)), manual)
  await click('export')
  assert.match(await page.innerText('#toast'), /草稿已保留/)
  assert.equal(await draft.inputValue(), manual)
  assert.ok(await field('export').isEnabled())
  const overflow = await page.locator('#weekly, .dw-page, .dw-status, .dw-bar, .dw-paper').evaluateAll(
    (nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.className),
  )
  assert.deepEqual(overflow, [])
  await click('previous')
  assert.equal(await draft.inputValue(), '上周草稿')
  await click('current')
  assert.equal(await draft.inputValue(), manual)
  assert.deepEqual(errors, [])
  await page.close()
  console.log('周报草稿流程通过', width, dark ? '深色' : '浅色')
}

try {
  await run(1160, false)
  await run(320, true)
} finally {
  await browser.close()
}
