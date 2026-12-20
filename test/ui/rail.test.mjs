import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const preview = new URL('../../dist/preview.html', import.meta.url).href
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_BINARY || undefined,
})
after(() => browser.close())

const pages = ['inbox', 'history', 'agents', 'weekly', 'overview']
const tabs = '#rail #desk-tabs [data-wb^="page:"]'
const columns = '#rail #customViews [data-view-act="select"]'

/** 在首屏请求前给演示数据加上私有标识，保留预览自身的筛选、保存和详情逻辑。 */
function watchDemo(marker) {
  const state = (window.__railTest = { marker, reads: 0 })
  let demo
  Object.defineProperty(window, 'deskDemo', {
    set(fn) {
      demo = fn
    },
    get() {
      return demo && invoke
    },
  })
  async function invoke(name, input) {
    if (name === 'document') state.reads++
    const reply = await demo(name, input)
    if (name === 'list') state.items = reply.items
    if (name === 'views') state.views = reply
    if (name === 'activity') {
      for (const row of reply) {
        row.workspaceId = marker + row.workspaceId
        row.terminalId = marker + row.terminalId
        row.path = marker
        row.prompt = marker
      }
    }
    return reply
  }
}

/** 校验滚动容器和隐私边界，失败时只报告控件和问题类型。 */
async function checkFrame(page, stage) {
  const problems = await page.evaluate(() => {
    const { marker } = window.__railTest
    const areas = document.querySelectorAll(
      'html,body,.appbar,#rail,#desk-tabs,#customViews,#overview,#history,#weekly,#inbox,' +
        '#collection,.collection-row,#rows,#detail,#drawer[open],#drawer[open] .scroll,.dv-form,#finder-results',
    )
    const issues = [...areas]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.id || el.className || el.tagName, el.clientWidth, el.scrollWidth])
    const rail = document.querySelector('#rail')
    if (!rail?.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      issues.push('左栏未常驻')
    if (document.documentElement.innerHTML.includes(marker)) issues.push('内部标识进入页面')
    if (location.href.includes(marker)) issues.push('内部标识进入地址')
    if ([localStorage, sessionStorage].some((s) => JSON.stringify(s).includes(marker)))
      issues.push('内部标识写入浏览器存储')
    return issues
  })
  assert.deepEqual(problems, [], stage + ' 布局或隐私异常')
}

/** 同时检查按钮的实际位置和命中区域，避免被遮挡、移出视口或退回顶部横排。 */
async function readRail(page) {
  const { width, height } = page.viewportSize()
  const rail = await page.locator('#rail').boundingBox()
  assert.ok(rail && rail.x >= -1 && rail.x < width * 0.1 && rail.width < width, '左栏应贴近窗口左侧')
  const buttons = await page.locator(tabs).evaluateAll((buttons) =>
    buttons.map((button) => {
      const { x, y, width, height } = button.getBoundingClientRect()
      const hit = document.elementFromPoint(x + width / 2, y + height / 2)
      const label = button.innerText.replace(/[^\p{L}]/gu, '')
      const clipped = [button, ...button.querySelectorAll('*')].some(
        (el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1,
      )
      return {
        id: button.dataset.wb.split(':')[1],
        x, y, width, height, label, clipped,
        icon: !!button.querySelector('svg')?.getBoundingClientRect().width,
        clickable: button.contains(hit) && !button.disabled && button.checkVisibility({ opacityProperty: true }),
      }
    }),
  )
  assert.deepEqual(buttons.map((b) => b.id).sort(), pages.toSorted(), '工作台入口应各有一个')
  const center = buttons[0].x + buttons[0].width / 2
  let bottom = 0
  for (const b of buttons.toSorted((a, b) => a.y - b.y)) {
    assert.ok(b.clickable && b.y >= bottom - 1 && b.y + b.height <= height + 1, b.id + ' 纵排且可点击')
    assert.ok(b.x <= center && center <= b.x + b.width, b.id + ' 应与其他入口同列')
    assert.ok(b.x >= rail.x - 1 && b.x + b.width <= rail.x + rail.width + 1, b.id + ' 超出左栏')
    bottom = b.y + b.height
  }
  const collapsed = buttons.every((b) => !b.label)
  if (collapsed) assert.ok(buttons.every((b) => b.icon), '折叠后每个入口都应显示图标')
  else {
    for (const b of buttons) {
      assert.ok(b.label && (b.id === 'agents' || /\p{Script=Han}/u.test(b.label)), b.id + ' 缺少导航文字')
      if (width === 1440)
        assert.ok(b.label.length >= 4 && /\p{Script=Han}/u.test(b.label) && !b.clipped, b.id + ' 宽屏名称不完整')
    }
    assert.ok((await page.locator('#rail').innerText()).includes('我的栏目'), '左栏缺少栏目分组')
    await page.locator(columns).first().waitFor()
  }
  return { width: rail.width, collapsed }
}

/** 用初始布局逐项切页，再切换折叠状态，最后留在展开的栏目列表。 */
async function navigate(page, width) {
  const initial = await readRail(page)
  assert.ok(initial.width < width / 2, '默认导航应位于窗口左半侧')
  if (width >= 604) assert.ok(!initial.collapsed, '默认应显示中文左栏')
  if (width === 320) assert.ok(initial.collapsed, '最窄屏默认应为图标轨')
  await checkFrame(page, '首屏')
  for (const id of pages) {
    const button = page.locator('#rail #desk-tabs [data-wb="page:' + id + '"]')
    await button.click()
    await page.locator(id === 'agents' ? '#history .wb-pills, #agents' : '#' + id).waitFor()
    await checkFrame(page, id)
  }
  const toggle = page.locator('#railToggle')
  await toggle.click()
  const next = await readRail(page)
  assert.notEqual(next.collapsed, initial.collapsed, '折叠按钮应切换名称显示')
  assert.ok(next.collapsed ? next.width < initial.width : next.width > initial.width, '左栏宽度应随折叠变化')
  if (next.collapsed) {
    await toggle.click()
    assert.deepEqual(await readRail(page), initial, '展开后应恢复左栏')
  }
}

/** 从演示列表独立计算项目成员，验证栏目改名和筛选确实作用于卡片与详情。 */
async function exerciseCollection(page) {
  const { items, views } = await page.evaluate(() => {
    const { items, views } = window.__railTest
    return { items, views }
  })
  const groups = Map.groupBy(items, (item) => item.projectKey)
  const projectView = views.find((v) => groups.get(v.projectKey)?.length > 1)
  const view = projectView || views[0]
  const group = projectView ? groups.get(view.projectKey) : [...groups.values()].find((g) => g.length > 1)
  assert.ok(group, '预览需有包含多条工作项的项目')
  const { projectKey } = group[0]
  const collection = page.locator('#collection')
  const cards = collection.locator('.collection-row')
  const drawer = page.locator('#drawer')
  await page.locator(columns).filter({ hasText: view.name }).click()
  await collection.getByRole('heading').filter({ hasText: view.name }).first().waitFor()
  await cards.first().waitFor()
  const otherPages = page.locator(':is(#overview,#history,#weekly,#inbox):visible')
  assert.equal(await otherPages.count(), 0, '栏目应有独立内容区')
  await checkFrame(page, '栏目')

  await collection.locator('[data-view-edit]').click()
  const form = drawer.locator('#dv-form')
  const title = form.locator('[name=name]')
  assert.equal(await title.inputValue(), view.name, '应编辑当前栏目')
  const renamed = '项目核对'
  await title.fill(renamed)
  await form.locator('[name=projectKey]').selectOption(projectKey)
  for (const field of ['type', 'period', 'agent', 'node']) {
    if (view[field]) await form.locator('[name=' + field + ']').selectOption('')
  }
  if (view.star) await form.locator('[name=star]').uncheck()
  await checkFrame(page, '编辑栏目')
  await drawer.locator('[data-view-act=save]').click()
  await collection.getByRole('heading').filter({ hasText: renamed }).first().waitFor()
  await page.locator(columns + '[aria-pressed=true]').filter({ hasText: renamed }).waitFor()
  assert.equal(await cards.count(), group.length, '栏目条数应与项目匹配')
  for (const item of group)
    assert.equal(await cards.filter({ hasText: item.title }).count(), 1, '项目工作项应各出现一次')
  await collection.locator('[data-view-manage]').click()
  const entry = drawer.locator('.dv-entry').filter({ hasText: renamed })
  await entry.waitFor()
  await checkFrame(page, '管理栏目')
  if (views.length > 1) {
    const index = views.findIndex((v) => v.id === view.id)
    const direction = index ? 'up' : 'down'
    await entry.locator('[data-view-act=' + direction + ']').click()
    await page.locator(columns).nth(index ? index - 1 : 1).filter({ hasText: renamed }).waitFor()
  }
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })

  // 避开桌面待办默认打开的首条，防止点击失效时旧详情误通过。
  const target = group.at(-1)
  await cards.filter({ hasText: target.title }).click()
  await page.locator('#detail h2').filter({ hasText: target.title }).waitFor()
  await collection.waitFor({ state: 'hidden' })
  await checkFrame(page, '栏目详情')

  await page.locator('#rail #desk-tabs [data-wb="page:overview"]').click()
  await page.locator('#overview').waitFor()
  const other = items.find((item) => item.projectKey !== projectKey)
  assert.ok(other, '查找用例需要另一项目的工作项')
  return other
}

/** 查找只能命中展示字段。切换项目后，文档正文仍须用户主动读取。 */
async function exerciseFinder(page, other, marker) {
  const drawer = page.locator('#drawer')
  await page.locator('#finderButton').click()
  const query = drawer.locator('input:visible')
  await query.fill(marker)
  assert.equal(await drawer.getByRole('option').count(), 0, '内部标识不可被搜索')
  await query.fill(String(other.id))
  const options = drawer.getByRole('option')
  const result = options.filter({ hasText: other.title }).first()
  await result.waitFor()
  assert.equal(await options.filter({ hasNotText: other.title }).count(), 0, '查找应过滤无关条目')
  await checkFrame(page, '全局查找')
  await result.click()
  await drawer.waitFor({ state: 'hidden' })
  await page.locator('#detail h2').filter({ hasText: other.title }).waitFor()
  const reads = () => page.evaluate(() => window.__railTest.reads)
  assert.equal(await reads(), 0, '导航、栏目和查找不得自动读取文档')
  await page.locator('#docrows [data-do=doc]').first().click()
  await drawer.locator('.reader-paper').waitFor()
  assert.equal(await reads(), 1, '手动预览只读取所选文档一次')
  await checkFrame(page, '手动预览')
}

for (const width of [1440, 1024, 768, 604, 390, 320]) {
  for (const dark of [false, true]) {
    test(width + 'px · ' + (dark ? '深色' : '浅色') + '左栏与栏目', async (t) => {
      const page = await browser.newPage({
        viewport: { width, height: width <= 390 ? 740 : 900 },
        offline: true,
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
      })
      page.setDefaultTimeout(4300)
      const marker = randomUUID()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.name))
      page.on('console', (msg) => {
        if (msg.text().includes(marker)) errors.push('控制台泄露内部标识')
      })
      t.after(async () => {
        await page.close()
        assert.deepEqual(errors, [], '页面异常或越界访问')
      })
      await page.context().route('**/*', (route) => {
        if (route.request().url() === preview) return route.continue()
        errors.push('意外请求')
        return route.abort()
      })
      await page.addInitScript(watchDemo, marker)
      await page.goto(preview)
      await page.locator(tabs).first().waitFor()
      const rail = page.locator('#rail')
      if (dark) {
        const before = await rail.evaluate((el) => getComputedStyle(el).color)
        if (await page.locator('#theme').isVisible()) await page.locator('#theme').click()
        else await page.evaluate(() => document.documentElement.classList.add('dark'))
        assert.notEqual(await rail.evaluate((el) => getComputedStyle(el).color), before, '左栏文字应随主题变化')
      }
      assert.equal(await rail.evaluate((el) => getComputedStyle(el).colorScheme), dark ? 'dark' : 'light')
      await navigate(page, width)
      const other = await exerciseCollection(page)
      await exerciseFinder(page, other, marker)
    })
  }
}
