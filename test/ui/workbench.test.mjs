import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_BINARY || undefined,
})
const url = new URL('../../dist/preview.html', import.meta.url).href

/** 首屏请求前模拟工具状态，分类读写仍走离线预览的存储。 */
function firstUse() {
  const state = window.setupTest = { mode: 'missing', loads: 0 }
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      async writeText(text) {
        if (state.denyCopy) throw new Error('禁止写入')
        state.copied = text
      },
    },
  })
  const item = { id: '101', projectKey: 'example', title: '示例工作项', type: 'Incident', node: 'In Progress' }
  let demo
  Object.defineProperty(window, 'deskDemo', {
    set(fn) { demo = fn },
    get() { return request },
  })
  async function request(name, input) {
    if (name === 'activity') return []
    if (name === 'list') {
      state.loads++
      if (state.mode !== 'ready') throw new Error('找不到 meegle，请检查 CLI 安装和 PATH。')
      return { items: [item], total: 1, hasMore: false }
    }
    // 详情只给显示名，缺陷分类仍要识别待办中的自定义标识。
    if (name === 'detail') {
      const ref = input.url ? { ...item, id: '102', typeKey: 'Incident' } : item
      return { item: { ...ref, type: '反馈' }, links: [] }
    }
    if (name === 'targets') {
      const targets = await demo(name, input)
      targets.agents.reverse()
      return targets
    }
    if (name === 'rules' && state.failRead && !input.developing) throw new Error('读取分类失败。')
    if (name === 'rules' && input.developing && state.failSave) throw new Error('保存失败，请重试。')
    if (name !== 'diagnostics') return demo(name, input)
    if (state.mode === 'error') throw new Error('检查服务暂不可用')
    if (state.mode === 'empty') return null
    if (state.mode === 'pending') await new Promise(resolve => { state.resume = resolve })
    const messages = {
      missing: '找不到 meegle，请检查安装路径并重启 Orca。',
      node: '找不到 Node.js，请检查安装路径并重启 Orca。',
      timeout: 'meegle 检查超时，请稍后重试。',
      status: '请在终端运行 meegle auth status --format json 检查项目登录。<b>示例</b>',
      login: '飞书项目未登录或已过期，请运行 meegle auth login。',
      ready: '飞书项目已登录。',
    }
    return {
      project: { ok: state.mode === 'ready', message: messages[state.mode] },
      docs: { ok: false, message: '找不到 lark-cli，请检查安装路径并重启 Orca。' },
      orca: { ok: false, message: '未找到可用的 Agent。' },
    }
  }
}

async function checkSetup(p, show) {
  await p.setViewportSize({ width: 320, height: 480 })
  await p.addInitScript(firstUse)
  await p.reload()
  await p.click('.td-notice [data-wb="diagnostics"]')
  const project = p.locator('.wb-probe').first()
  const retry = async mode => {
    await p.evaluate(value => { window.setupTest.mode = value }, mode)
    await p.click('#setup-retry')
  }
  assert.match(await p.innerText('#drawer'), /查看待办只需连接飞书项目/)
  assert.equal(await p.locator('.wb-probe summary', { hasText: '可选' }).count(), 2)
  assert.equal(await p.locator('.wb-probe[open]').count(), 0)
  const install = 'npm install -g @lark-project/meegle@1.0.1'
  assert.deepEqual(await project.locator('code').allTextContents(), [install, 'meegle auth login'])
  await project.getByRole('button', { name: '复制「安装 Meegle」命令' }).click()
  assert.equal(await p.evaluate(() => window.setupTest.copied), install)
  assert.match(await project.innerText(), /已复制/)
  const docs = p.locator('.wb-probe', { hasText: '飞书云文档' })
  await docs.locator('summary').click()
  const authorize = 'lark-cli auth login --scope "docx:document:readonly wiki:node:retrieve"'
  assert.deepEqual(await docs.locator('code').allTextContents(), [
    'npm install -g @larksuite/cli@1.0.60', 'lark-cli config init', authorize,
  ])
  await docs.getByRole('button', { name: '复制「授权只读访问」命令' }).click()
  assert.equal(await p.evaluate(() => window.setupTest.copied), authorize)
  await p.evaluate(() => { window.setupTest.denyCopy = true })
  await project.getByRole('button', { name: '复制「登录飞书项目」命令' }).click()
  assert.equal(await p.evaluate(() => window.getSelection().toString()), 'meegle auth login')
  assert.match(await project.innerText(), /Ctrl\+C/)
  await show('missing')
  await retry('node')
  assert.match(await project.innerText(), /Node\.js/)
  assert.equal(await project.locator('code').count(), 0)
  await retry('timeout')
  assert.match(await project.innerText(), /检查超时/)
  assert.equal(await project.locator('code').count(), 0)
  await retry('status')
  assert.match(await project.innerText(), /检查项目登录/)
  assert.equal(await project.locator('b').count(), 0)
  assert.deepEqual(await project.locator('code').allTextContents(), [
    'meegle auth status --format json', 'meegle auth login',
  ])
  assert.equal(await p.innerText('#setup-finish'), '稍后连接')
  await retry('login')
  assert.deepEqual(await project.locator('code').allTextContents(), ['meegle auth login'])
  await p.click('#setup-finish')
  assert.equal(await p.evaluate(() => window.setupTest.loads), 1)

  await p.evaluate(() => { window.setupTest.mode = 'pending' })
  await p.click('#diagnose')
  assert.equal(await p.isDisabled('#setup-retry'), true)
  assert.match(await p.innerText('#setup-results'), /正在检查/)
  await show('checking')
  await p.keyboard.press('Escape')
  await p.evaluate(() => { window.setupTest.mode = 'error' })
  await p.click('#diagnose')
  assert.match(await p.innerText('#drawer'), /检查服务暂不可用/)
  assert.doesNotMatch(await p.innerText('#drawer'), /正在检查/)
  await retry('empty')
  assert.match(await p.innerText('#setup-results'), /未收到/)
  assert.equal(await p.isEnabled('#setup-retry'), true)
  await retry('ready')
  assert.equal(await p.locator('.wb-probe [data-state="done"]').count(), 1)
  assert.equal(await p.innerText('#setup-finish'), '刷新待办')
  await show('ready')
  await p.click('#setup-finish')
  const bugs = p.locator('[data-wb="group:bug"]')
  await p.waitForSelector('.td-row')
  assert.equal(await bugs.locator('b').textContent(), '0')
  await bugs.click()
  assert.ok(await p.isVisible('#rows .blank'))
  assert.equal(await p.getAttribute('[data-value="bug"]', 'aria-pressed'), 'true')
  await p.click('[data-wb="page:overview"]')
  await p.click('.td-row .td-main')
  await p.waitForSelector('#detail .subject-meta')
  assert.equal(await p.evaluate(() => window.setupTest.loads), 2)

  await p.click('#diagnose')
  await p.evaluate(() => { window.setupTest.failRead = true })
  await p.click('#desk-rules')
  assert.match(await p.innerText('#msg'), /读取分类失败/)
  await p.evaluate(() => { window.setupTest.failRead = false })
  await p.click('#desk-rules')
  await p.evaluate(() => {
    window.setupTest.resume()
    window.setupTest.failSave = true
  })
  await p.fill('#stage-names', '  in progress  \n\n')
  await p.fill('#bug-names', 'INCIDENT')
  await show('rules')
  await p.click('#save-rules')
  assert.match(await p.innerText('#msg'), /保存失败/)
  assert.equal(await p.inputValue('#bug-names'), 'INCIDENT')
  await p.evaluate(() => { window.setupTest.failSave = false })
  await p.click('#save-rules')
  assert.equal(await p.innerText('#detail .subject-meta .kind'), '缺陷')
  await p.click('[data-wb="page:overview"]')
  assert.equal(await bugs.locator('b').textContent(), '1')
  await bugs.click()
  await p.click('.row')
  await p.click('[data-do="configure"]')
  assert.equal(await p.getAttribute('#instruction', 'data-mode'), 'bug')
  assert.equal(await p.inputValue('#agent'), 'claude')
  await p.keyboard.press('Escape')
  await p.click('[data-do="back"]')
  await p.fill('#query', 'https://project.example.test/sample/detail/102')
  await p.press('#query', 'Enter')
  await p.locator('#detail .copy-id', { hasText: '#102' }).waitFor()
  assert.equal(await p.innerText('#detail .subject-meta .kind'), '缺陷')
  await p.click('[data-do="configure"]')
  assert.equal(await p.getAttribute('#instruction', 'data-mode'), 'bug')
  await p.keyboard.press('Escape')
  await p.click('[data-wb="page:overview"]')
  await p.click('#moreFilters')
  await p.waitForSelector('#extraFilters')
  await p.keyboard.press('Escape')
  assert.equal(await p.getAttribute('#moreFilters', 'aria-expanded'), 'false')
  await p.click('#moreFilters')
  await p.click('[data-wb="group:doing"]')
  assert.equal(await p.innerText('.row .kind'), '缺陷')
  await p.click('#diagnose')
  await p.click('#desk-rules')
  assert.equal(await p.inputValue('#stage-names'), 'in progress')
  await p.fill('#stage-names', '')
  await p.fill('#bug-names', '')
  await p.click('#save-rules')
  assert.equal(await p.locator('.row').count(), 0)
  await p.click('[data-value="all"]')
  assert.equal(await p.locator('.row .kind.issue').count(), 0)
  assert.equal(await p.locator('.row').count(), 1)
}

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
            'body,main,header,.wb-screen,.wb-grid,.wb-row,#desk-tabs,.wb-panel,.wb-summary,.wb-page,.dw-page,.dw-layout,.dw-bar,.dv-form,.appbar,.wb-heading,#customViews,dialog[open],dialog[open] .scroll,.wb-probe,.setup-command,.setup-command code,.setup-rule,.foot',
          ),
        ]
          .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.id || el.className, el.scrollWidth, el.clientWidth]),
      )
      assert.deepEqual(bad, [], name + ' 横向溢出 ' + width)
      const covered = await p.locator('#drawer[open] .foot button').evaluateAll(buttons =>
        buttons.filter(button => {
          const { x, y, width, height } = button.getBoundingClientRect()
          return !button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
        }).map(button => button.innerText),
      )
      assert.deepEqual(covered, [], name + ' 底部按钮被遮挡 ' + width)
      if (width === 1440 || width === 390)
        await p.screenshot({ path: 'dist/preview-' + name + '-' + width + '.png' })
    }
    await p.goto(url)
    await p.waitForSelector('.wb-summary')
    await show('overview')
    // 折叠筛选不能挤出工作项操作，宽屏也应保留同一组筛选。
    assert.equal(await p.isVisible('#moreFilters'), width <= 604)
    const badRows = await p.locator('.td-row,.td-launch,.td-search,.td-group,.td-filters').evaluateAll(nodes =>
      nodes.filter(node => node.scrollWidth > node.clientWidth + 2).map(node => node.className))
    assert.deepEqual(badRows, [], width + 'px 首页有内容被裁切')
    const bug = p.locator('.td-filter[data-wb="group:bug"]')
    assert.equal(await bug.locator('b').textContent(), '2')
    await bug.click()
    assert.equal(await p.getAttribute('[data-value="bug"]', 'aria-pressed'), 'true')
    assert.deepEqual(await p.locator('.row .kind').allTextContents(), ['缺陷', '缺陷'])
    await click('page:overview')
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
    assert.match(await p.innerText('#detail h2'), /任务列表/)
    await click('page:weekly')
    await p.fill('[data-weekly=notes]', '核对任务列表的状态筛选')
    await p.click('[data-weekly=generate]')
    await show('weekly')
    const editor = p.locator('[data-weekly=draft]')
    const content = await editor.inputValue()
    assert.match(content, /核对任务列表/)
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
    await show('setup')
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
      await p.click('#diagnose')
      await p.waitForSelector('.wb-probe')
      await show('dark-setup')
      await p.keyboard.press('Escape')
    }
    if (width === 320) await checkSetup(p, show)
    assert.deepEqual(errors, [])
    console.log('工作台交互通过', width)
    await p.close()
  }
} finally {
  await browser.close()
}
