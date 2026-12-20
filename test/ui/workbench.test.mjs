import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_BINARY || undefined,
})
const url = new URL('../../dist/preview.html', import.meta.url).href

try {
  for (const width of [1440, 980, 604, 390, 320]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 1440 ? 900 : 840 },
      offline: true,
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(4300)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (r.url() !== url) errors.push('意外请求')
    })
    const click = async (k) =>
      p
        .locator('[data-wb="' + k + '"]:visible')
        .first()
        .click()
    const show = async (name) => {
      await p.mouse.move(0, 0)
      const bad = await p.evaluate(() =>
        [
          ...document.querySelectorAll(
            'body,main,header,.wb-screen,.wb-grid,.wb-row,#desk-tabs,.wb-panel,.wb-summary,.wb-page,.dw-page,.dw-layout,.dw-bar,.dv-form,.appbar,.wb-heading,#customViews,dialog[open],dialog[open] .scroll',
          ),
        ]
          .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.id || el.className, el.scrollWidth, el.clientWidth]),
      )
      assert.deepEqual(bad, [], name + ' 横向溢出 ' + width)
      if (width === 1440 || width === 390)
        await p.screenshot({ path: 'dist/preview-' + name + '-' + width + '.png' })
    }
    await p.goto(url)
    await p.waitForSelector('.wb-summary')
    await show('overview')
    await click('group:today')
    assert.equal(await p.locator('.row').count(), 2)
    await p.click('[data-value="all"]')
    await show('todo')
    await p.click('#customViews [data-view-act=new]')
    await p.fill('#dv-form [name=name]', '本周需求')
    await p.selectOption('#dv-form [name=type]', 'story')
    await p.selectOption('#dv-form [name=period]', 'week')
    await show('column')
    await p.click('[data-view-act=save]')
    await p.waitForSelector('[data-view-act=select][aria-pressed=true]')
    assert.ok((await p.locator('.row').count()) >= 1)
    await p.click('[data-view-act=manage]')
    await p.locator('[data-view-act=up]').last().click()
    await p.keyboard.press('Escape')
    await click('page:agents')
    await show('agents')
    await click('state:attention')
    assert.equal(await p.locator('.wb-run').count(), 1)
    await click('page:history')
    await show('recent')
    await click('open:sample-0')
    assert.match(await p.innerText('#toast'), /演示|预览/)
    await click('task:sample-0')
    await p.waitForSelector('#detail .content')
    assert.match(await p.innerText('#detail h2'), /活动日历/)
    await click('page:weekly')
    await p.fill('[data-weekly=notes]', '核对活动日历的跨日筛选')
    await p.click('[data-weekly=generate]')
    await show('weekly')
    const editor = p.locator('[data-weekly=draft]')
    const content = await editor.inputValue()
    assert.match(content, /核对活动日历/)
    await editor.fill(content + '\n补充记录')
    await click('page:overview')
    await click('page:weekly')
    assert.match(await editor.inputValue(), /补充记录/)
    const save = p.waitForEvent('download')
    await p.click('[data-weekly=export]')
    assert.equal(await readFile(await (await save).path(), 'utf8'), await editor.inputValue())
    await click('diagnostics')
    await p.waitForSelector('.wb-probe')
    assert.equal(await p.locator('.wb-probe').count(), 3)
    await p.keyboard.press('Escape')
    await click('page:history')
    await click('clear')
    await click('confirmClear')
    await p.waitForSelector('.wb-runs .blank')
    assert.equal(await p.locator('.wb-run').count(), 0)
    await click('page:overview')
    if (width === 390) {
      await p.click('#theme')
      await show('dark-home')
    }
    assert.deepEqual(errors, [])
    console.log('工作台交互通过', width)
    await p.close()
  }
} finally {
  await browser.close()
}
