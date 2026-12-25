import assert from 'node:assert/strict'
import { after, test } from 'node:test'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const previewURL = new URL('../../dist/preview.html', import.meta.url).href
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_BINARY || undefined,
})
after(() => browser.close())

const longTitle = '跨端联调与验收 ' + 'ReleaseCandidate'.repeat(12) + ' 标题末尾'
const marker = '<script data-ui-probe>window.__uiProbeRan = true</script>'
const template = '核对 {{workitem.id}} </textarea>' + marker

/** 在首屏请求之前接管演示函数，每个页面独立记录调用和控制一次响应。 */
function installDemo({ title, probe, fail, bridge, empty, largeDoc, expired, paged }) {
  const state = (window.__cases = { calls: [], fail })
  let demo
  async function invoke(name, input = {}) {
    state.calls.push({ name, input: structuredClone(input) })
    const paused = state.pause === name
    if (paused) state.pause = null
    if (state.fail === name) {
      state.fail = null
      throw new Error('模拟失败 ' + name)
    }
    // 挂起已准备好的响应，释放后无需猜测演示函数的执行时长。
    const result = await demo(name, input)
    if (paused) {
      const error = await new Promise((resolve) => (state.resume = resolve))
      if (error) throw new Error(error)
    }
    if (name === 'list') {
      if (empty) return { items: [], total: 0, hasMore: false }
      if (paged) {
        const [target, next] = result.items
        // 同一工作项在两页各有一个节点，刷新时不能提前选中第一页的节点。
        if (input.page === 2) return { items: structuredClone([target, next]), total: 52, hasMore: false }
        const items = Array.from({ length: 50 }, (_, i) => i
          ? { ...next, id: String(70000 + i) }
          : { ...target, node: '另一节点' })
        return { items, total: 52, hasMore: true }
      }
      if (title) result.items[0].title = title
      state.items = result.items
    }
    if (name === 'detail') {
      if (title) {
        result.item.title = title
        result.links[0].title = '关联文档 ' + 'Specification'.repeat(12)
      }
      if (probe) result.item.description = '描述' + probe
      if (bridge) result.links[0].url = 'https://example.feishu.cn/docx/synthetic'
    }
    if (name === 'prepare' && expired) result.expires = Date.now() - 1
    if (name === 'document' && largeDoc) {
      result.content = '测'.repeat(9800)
      result.truncated = true
      result.mediaCount = 2
    }
    if (name === 'document' && probe) {
      result.title = '标题' + probe
      result.content = '正文' + probe
      if (result.diff) {
        result.diff.added = ['新增' + probe]
        result.diff.removed = ['移除' + probe]
      }
    }
    return result
  }
  Object.defineProperty(window, 'deskDemo', {
    set(fn) {
      demo = fn
    },
    get() {
      return demo && !bridge ? invoke : undefined
    },
  })
  // 仅在隔离页面内模拟宿主拒绝请求，所有数据仍取自演示函数。
  if (bridge) {
    window.orca = {
      plugin: {
        async request(method, input) {
          return { ok: true, data: await invoke(method.replace(/^desk\./, ''), input) }
        },
      },
      shell: {
        async openExternal(url) {
          state.calls.push({ name: 'openExternal', input: url })
          throw new Error('模拟打开失败')
        },
      },
    }
  }
}

/** 挂起下一次指定调用，返回用于放行或拒绝该响应的函数。 */
async function pauseRequest(page, name, trigger) {
  await page.evaluate((name) => (window.__cases.pause = name), name)
  await trigger()
  await page.waitForFunction(() => Boolean(window.__cases.resume))
  return (error = '') =>
    page.evaluate(async (error) => {
      window.__cases.resume(error)
      delete window.__cases.resume
      await new Promise(requestAnimationFrame)
    }, error)
}

/** 每例使用独立的离线浏览器上下文，只允许读取本地预览。 */
function scenario(name, width, run, options = {}) {
  test(`${width}px · ${name}`, async (t) => {
    const page = await browser.newPage({
      viewport: { width, height: width <= 390 ? 700 : 900 },
      offline: true,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(3500)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.context().route('**/*', (route) => {
      if (route.request().url() === previewURL) return route.continue()
      errors.push('意外请求 ' + route.request().url())
      return route.abort()
    })
    t.after(async () => {
      if (await page.evaluate(() => window.__uiProbeRan)) errors.push('脚本文本被执行')
      await page.close()
      assert.deepEqual(errors, [], '页面异常或越界请求 ' + errors.join(' / '))
    })
    await page.addInitScript(installDemo, options)
    await page.goto(previewURL)
    await page.click('[data-wb="page:inbox"]')
    const action = (name, index = 0) => page.locator(`[data-do="${name}"]`).nth(index)
    const click = (name, index) => action(name, index).click()
    const calls = (name) =>
      page.evaluate((name) => window.__cases.calls.filter((c) => c.name === name).map((c) => c.input), name)
    const open = async (index = 0) => {
      await click('row', index)
      await action('configure').waitFor()
    }
    if (options.empty) await page.locator('#rows .blank').waitFor()
    else await action(options.fail === 'list' ? 'retry' : 'row').waitFor()
    await run({ page, action, click, calls, open })
  })
}

/** 只检查可见区域和滚动容器，允许标题等局部文字使用省略号。 */
async function checkWidth(page, stage) {
  const overflow = await page.evaluate(() => {
    const areas = document.querySelectorAll(
      'html,body,body > header,main,nav,#find,#rows,#right,#detail,#docrows,#bottom,#drawer',
    )
    const scroll = [...document.querySelectorAll('#drawer *')].filter(
      (el) => !el.matches('textarea,select,input') && /auto|scroll/.test(getComputedStyle(el).overflowY),
    )
    return [...areas, ...scroll]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.id || el.tagName, el.clientWidth, el.scrollWidth])
  })
  assert.deepEqual(overflow, [], stage + '横向溢出（容器、可用宽度、内容宽度）')
}

for (const width of [320, 390, 735, 736, 1220]) {
  scenario(
    '长标题下的列表、详情、配置和确认',
    width,
    async ({ page, open, click, action }) => {
      if (width === 390) {
        if (await page.locator('#theme').isVisible()) await page.click('#theme')
        else await page.evaluate(() => document.documentElement.classList.add('dark'))
      }
      const rows = page.locator('#rows')
      const drawer = page.locator('#drawer')
      await checkWidth(page, '列表')
      await open()
      assert.equal(await rows.isVisible(), width > 735, '列表和详情的分栏断点')
      assert.ok((await page.locator('#detail').textContent()).includes(longTitle))
      await checkWidth(page, '详情')
      await click('configure')
      await action('review').waitFor()
      await checkWidth(page, '配置')
      await click('review')
      await action('send').waitFor()
      await checkWidth(page, '确认')
      await page.keyboard.press('Escape')
      await drawer.waitFor({ state: 'hidden' })
      if (width <= 735) await click('back')
      await rows.waitFor()
    },
    { title: longTitle },
  )
}

scenario(
  '描述、文档和版本差异只渲染文本',
  320,
  async ({ page, open, click, action }) => {
    await open()
    assert.ok((await page.locator('#detail').textContent()).includes('描述' + marker))
    await click('doc')
    await action('compare').waitFor()
    const drawer = page.locator('#drawer')
    for (const field of ['标题', '正文']) {
      assert.ok((await drawer.textContent()).includes(field + marker), field + '应按原文显示')
    }
    await click('compare')
    await drawer.filter({ hasText: '新增' + marker }).waitFor()
    assert.ok((await drawer.textContent()).includes('移除' + marker))
    assert.equal(await page.locator('[data-ui-probe]').count(), 0)
    await checkWidth(page, '文档预览')
    await click('include')
    await click('configure')
    await click('review')
    await action('send').waitFor()
    assert.ok((await drawer.textContent()).includes('正文' + marker))
  },
  { probe: marker },
)

scenario(
  '未勾选正文仍提示原始描述，核对本机目标后才派发',
  320,
  async ({ page, open, click, calls }) => {
    await open()
    await click('configure')
    const warning = page.locator('.compose-risk').first()
    assert.match(await warning.textContent(), /不勾选文档正文.*工作项原始描述.*链接/)
    await page.selectOption('#ws', 'w2')
    await page.selectOption('#agent', 'claude')
    await click('review')
    assert.match(await warning.textContent(), /原始描述/)
    assert.match(await page.textContent('.compose-route'), /示例工作区 B.*main.*w2.*Claude Code.*claude/s)
    const prompt = await page.textContent('.prompt')
    assert.ok(prompt.includes('描述' + marker))
    assert.ok((await page.textContent('.compose-count')).includes(Buffer.byteLength(prompt) + ' B'))
    assert.deepEqual((await calls('prepare'))[0].indices, [])
    assert.deepEqual(await calls('document'), [])
    assert.deepEqual(await calls('launch'), [])
    await checkWidth(page, '无正文确认')
    await click('send')
    assert.equal((await calls('launch')).length, 1)
  },
  { probe: marker },
)

scenario(
  '中文正文接近上限时预警，超限可取消并恢复正文和草稿',
  320,
  async ({ page, open, click, action, calls }) => {
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await open()
    await page.locator('[data-select="0"]').check()
    await click('configure')
    assert.match(await page.textContent('.compose-budget'), /接近 32 KiB/)
    await click('review')
    assert.match(await page.textContent('.compose-files'), /已截断.*2 处素材未展开/)
    await checkWidth(page, '截断提示')
    await click('edit')
    const draft = '保留'.repeat(900)
    await page.fill('#instruction', draft)
    assert.ok(await action('review').isDisabled())
    // 草稿按工作区独立计量，切回原目标仍应拦截超限的指令。
    await page.selectOption('#ws', 'w2')
    assert.notEqual(await page.inputValue('#instruction'), draft)
    assert.ok(await action('review').isEnabled())
    await page.selectOption('#ws', 'w1')
    assert.equal(await page.inputValue('#instruction'), draft)
    assert.ok(await action('review').isDisabled())
    assert.match(await page.textContent('.compose-budget'), /超出 32 KiB/)
    await checkWidth(page, '超限')
    const checkbox = page.locator('.compose-files input')
    await checkbox.uncheck()
    await click('review')
    assert.deepEqual((await calls('prepare')).map((p) => p.indices), [[0], []])
    assert.doesNotMatch(await page.textContent('.prompt'), /测测/)
    await click('edit')
    assert.equal(await page.inputValue('#instruction'), draft)
    await checkbox.check()
    assert.ok(await action('review').isDisabled())
    await page.fill('#instruction', '只分析')
    assert.ok(await action('review').isEnabled())
    assert.equal((await calls('document')).length, 1)
    assert.deepEqual(await calls('launch'), [])
  },
  { largeDoc: true },
)

scenario(
  '过期预览禁止启动，返回修改仍保留指令',
  390,
  async ({ page, open, click, action, calls }) => {
    await open()
    await click('configure')
    await page.fill('#instruction', '只核对变更')
    await click('review')
    assert.ok(await action('send').isDisabled())
    assert.match(await page.textContent('.compose-expiry'), /已过期/)
    await click('edit')
    assert.equal(await page.inputValue('#instruction'), '只核对变更')
    assert.deepEqual(await calls('launch'), [])
  },
  { expired: true },
)

scenario(
  '模板变量展开后超限，必须返回精简后再预览',
  320,
  async ({ page, open, click, action, calls }) => {
    await open()
    await click('configure')
    await page.fill('#instruction', '{{workitem.title}}'.repeat(120))
    await click('review')
    assert.ok(await action('send').isDisabled())
    assert.match(await page.textContent('.compose-expiry'), /超过 32 KiB/)
    await click('edit')
    await page.fill('#instruction', '只分析')
    await click('review')
    assert.ok(await action('send').isEnabled())
    assert.deepEqual(await calls('launch'), [])
  },
  { title: '联调'.repeat(50) },
)

scenario('模板编辑、回填和确认保留脚本文本', 1220, async ({ page, open, click, action }) => {
  await open()
  const drawer = page.locator('#drawer')
  await page.click('#settings')
  await page.fill('#mine', template)
  await click('store')
  await drawer.waitFor({ state: 'hidden' })
  await page.click('#settings')
  assert.equal(await page.inputValue('#mine'), template)
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await click('configure')
  await page.click('[data-mode="personal"]')
  assert.equal(await page.inputValue('#instruction'), template)
  await click('review')
  await action('send').waitFor()
  assert.ok((await drawer.textContent()).includes('</textarea>' + marker))
  assert.equal(await page.locator('[data-ui-probe]').count(), 0)
  await click('edit')
  assert.equal(await page.inputValue('#instruction'), template)
})

scenario('无结果时 Enter 不跳转，清除后按单号打开', 390, async ({ page, action, calls }) => {
  const query = page.locator('#query')
  const rows = page.locator('[data-do="row"]')
  const items = await page.evaluate(() => window.__cases.items)
  const before = (await calls('detail')).length
  await query.fill('   ')
  assert.equal(await rows.count(), items.length)
  await query.fill('不存在的待办_8174')
  await rows.first().waitFor({ state: 'hidden' })
  await query.press('Enter')
  assert.equal((await calls('detail')).length, before)
  if (await action('clear').count()) {
    await action('clear').click()
    assert.equal(await query.inputValue(), '')
    await query.fill('按 Esc 清除')
    await query.press('Escape')
  } else {
    await query.clear()
  }
  assert.equal(await query.inputValue(), '')
  await rows.first().waitFor()
  assert.equal(await rows.count(), items.length)
  const target = items[1]
  await query.fill('#' + target.id)
  await query.press('Enter')
  await action('configure').waitFor()
  assert.equal((await calls('detail')).at(-1).ref.id, target.id)
  assert.ok((await page.locator('#detail').textContent()).includes(target.title))
})

scenario('桌面连续切换时只保留最后打开的详情', 1220, async ({ page, click, open }) => {
  await open()
  const release = await pauseRequest(page, 'detail', () => click('row', 1))
  await open(2)
  const title = await page.evaluate(() => window.__cases.items[2].title)
  await page.locator('#detail').filter({ hasText: title }).waitFor()
  await release()
  assert.ok((await page.locator('#detail').textContent()).includes(title), '慢响应覆盖了当前详情')
})

scenario('窄屏详情加载中返回再切换，旧响应不能覆盖新详情', 320, async ({ page, click, open }) => {
  const release = await pauseRequest(page, 'detail', () => click('row'))
  await click('back')
  await open(1)
  await release()
  const target = await page.evaluate(() => window.__cases.items[1].title)
  assert.ok((await page.locator('#detail').textContent()).includes(target))
  await click('back')
  await page.locator('#query').waitFor()
})

scenario('窄屏返回列表后，晚到的文档不能打开预览', 390, async ({ page, open, click }) => {
  await open()
  const release = await pauseRequest(page, 'document', () => click('doc'))
  await click('back')
  await page.locator('#query').waitFor()
  await release()
  assert.equal(await page.locator('#drawer').isVisible(), false, '已返回列表，旧文档仍弹出')
})

scenario('桌面切换工作项后忽略旧文档的错误', 1220, async ({ page, open, click }) => {
  await open()
  const release = await pauseRequest(page, 'document', () => click('doc'))
  await open(1)
  await release('旧文档读取失败')
  assert.equal(await page.getByText('旧文档读取失败').first().isVisible(), false, '新详情出现旧文档错误')
  await click('doc')
  await page.locator('#drawer').waitFor()
})

scenario(
  '首屏加载失败可重试，连续刷新只请求一次',
  390,
  async ({ page, action, click, calls }) => {
    assert.equal(await action('row').count(), 0)
    await click('retry')
    await action('row').waitFor()
    const before = (await calls('list')).length
    const release = await pauseRequest(page, 'list', () => page.locator('#sync').dblclick())
    await release()
    await action('row').waitFor()
    assert.equal((await calls('list')).length, before + 1)
  },
  { fail: 'list' },
)

scenario('刷新后加载第二页，恢复原节点、导航和文档勾选', 1220, async ({ page, open, click, calls }) => {
  await click('more')
  await open(50)
  const doc = page.locator('[data-select="0"]')
  await doc.check()
  await page.waitForSelector('.doc.included')
  const count = (await calls('detail')).length
  await page.click('#sync')
  await page.waitForSelector('#sync:enabled')
  assert.equal(await page.locator('#rows .current').count(), 0)
  await click('more')
  await page.waitForSelector('#rows .entry:nth-child(51).current')
  assert.ok(await page.isEnabled('#prev'))
  assert.ok(await page.isEnabled('#next'))
  await click('row', 50)
  assert.ok(await doc.isChecked())
  assert.equal((await calls('detail')).length, count)
}, { paged: true })

scenario('详情加载失败后刷新可恢复', 390, async ({ page, open, click, action }) => {
  await open()
  const release = await pauseRequest(page, 'detail', () => click('reload'))
  await release('模拟详情读取失败')
  await page.getByText('模拟详情读取失败').first().waitFor()
  const retry = page.locator('#detail button:visible:not([data-do="back"])')
  if (await retry.count()) await retry.click()
  else await page.click('#sync')
  await action('configure').waitFor()
  const title = await page.evaluate(() => window.__cases.items[0].title)
  assert.ok((await page.locator('#detail').textContent()).includes(title))
})

scenario('文档读取失败不误选，重试后可以带入正文', 390, async ({ page, action, click, calls, open }) => {
  await open()
  const checkbox = page.locator('[data-select="0"]')
  const release = await pauseRequest(page, 'document', () => checkbox.press('Space'))
  await release('模拟文档读取失败')
  assert.equal(await checkbox.isChecked(), false)
  assert.equal(await checkbox.isEnabled(), true)
  await checkbox.press('Space')
  await page.locator('[data-select="0"]:checked:enabled').waitFor({ state: 'attached' })
  await action('configure').press('Enter')
  await click('review')
  await action('send').waitFor()
  assert.deepEqual((await calls('prepare')).at(-1).indices, [0])
})

scenario('选用正文后立即打开配置，旧关闭事件不能清空新窗口', 390, async ({ page, open, click, action }) => {
  await open()
  await click('doc')
  await action('include').waitFor()
  // 同一帧连续激活两个按钮，避免自动等待错过浏览器异步派发的 close 事件。
  await page.evaluate(async () => {
    document.querySelector('[data-do="include"]').click()
    document.querySelector('[data-do="configure"]').click()
    await new Promise(requestAnimationFrame)
  })
  assert.ok(await action('review').isVisible(), '快速打开配置后缺少预览操作')
})

scenario('预览中按 Esc 关闭，晚到的确认页不能覆盖新窗口', 320, async ({ page, open, click, calls }) => {
  await open()
  await click('configure')
  const release = await pauseRequest(page, 'prepare', () => click('review'))
  await page.keyboard.press('Escape')
  await page.locator('#drawer').waitFor({ state: 'hidden' })
  await click('configure')
  await page.fill('#instruction', '保留本次编辑')
  await release()
  assert.equal(await page.inputValue('#instruction'), '保留本次编辑')
  assert.deepEqual(await calls('launch'), [])
})

scenario(
  '外部链接打开失败后仍可预览文档',
  1220,
  async ({ page, click, open, calls }) => {
    await open()
    await click('external')
    await page.locator('#toast').filter({ hasText: /\S/ }).waitFor()
    assert.equal((await calls('openExternal')).length, 1)
    await click('doc')
    await page.locator('#drawer').waitFor()
  },
  { bridge: true },
)

scenario(
  '预览 RPC 失败保留指令，恢复后可再次预览',
  390,
  async ({ page, click, open, action, calls }) => {
    await open()
    await click('configure')
    await page.fill('#instruction', '本地测试指令')
    await click('review')
    await page.locator('#msg').filter({ hasText: /\S/ }).waitFor()
    assert.equal(await page.inputValue('#instruction'), '本地测试指令')
    assert.deepEqual(await calls('launch'), [])
    await click('review')
    await action('send').waitFor()
    assert.equal((await calls('prepare')).length, 2)
  },
  { bridge: true, fail: 'prepare' },
)

scenario(
  '连续确认只发一次 RPC，启动结果未知时禁止复用旧凭证',
  1220,
  async ({ page, open, click, action, calls }) => {
    await open()
    await click('configure')
    const release = await pauseRequest(page, 'prepare', () => action('review').dblclick())
    await release()
    const send = action('send')
    const finish = await pauseRequest(page, 'launch', () => send.dblclick())
    await page.keyboard.press('Escape')
    assert.ok(await page.locator('#drawer').isVisible())
    await finish('模拟连接中断')
    await page.locator('#msg').filter({ hasText: /\S/ }).waitFor()
    assert.equal((await calls('prepare')).length, 1)
    assert.equal((await calls('launch')).length, 1)
    assert.ok(!(await send.isVisible()) || (await send.isDisabled()), '旧凭证仍可提交')
  },
  { bridge: true },
)

scenario('星标、节点筛选和截止日期排序可叠加，重置后恢复完整列表', 390, async ({ page, action, click }) => {
  const list = page.locator('.row')
  await page.locator('[data-value="star"]').click()
  assert.equal(await list.count(), 2)
  await click('star')
  assert.equal(await list.count(), 1)
  await page.click('[data-value="all"]')
  await page.click('#tools')
  await page.click('[data-value="due"]')
  await page.selectOption('#sort', 'soon')
  assert.match(await list.first().textContent(), /切换分页/)
  await page.selectOption('#node', '服务端开发')
  assert.equal(await list.count(), 1)
  await page.click('#filters [data-do="reset"]')
  assert.equal(await list.count(), 8)
  await checkWidth(page, '多重筛选')
})

scenario('键盘选单、批量选文档和刷新已选正文', 1220, async ({ page, action, click, calls }) => {
  await page.keyboard.press('/')
  assert.ok(await page.locator('#query').evaluate((node) => document.activeElement === node))
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await action('configure').waitFor()
  await page.keyboard.press('j')
  await page.locator('#detail h2').filter({ hasText: '切换分页' }).waitFor()
  await page.keyboard.press('k')
  await page.locator('#detail h2').filter({ hasText: '任务列表支持按状态筛选' }).waitFor()
  await click('select-all')
  assert.equal(await page.locator('[data-select]:checked').count(), 3)
  await page.click('#sync')
  assert.equal(await page.locator('[data-select]:checked').count(), 3)
  await click('select-all')
  assert.equal(await page.locator('[data-select]:checked').count(), 0)
  assert.equal((await calls('document')).length, 3)
})

for (const width of [320, 1220]) {
  scenario('缺陷默认定位，切换常用任务和返回修改时保留各自草稿', width, async ({ page, open, click, calls }) => {
    await open(5)
    await click('configure')
    const primary = page.locator('.compose-main button')
    const active = page.locator('[data-mode][aria-pressed="true"]')
    assert.deepEqual(await primary.evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label'))),
      ['需求分析', 'Bug 定位', '开发实现'])
    assert.equal(await primary.evaluateAll(buttons => new Set(buttons.map(b => b.offsetTop)).size), 1)
    assert.equal(await active.getAttribute('data-mode'), 'bug')
    const bug = await page.inputValue('#instruction')
    assert.match(bug, /不修改文件.*复现.*证据.*验证/)
    await page.fill('#instruction', bug + '优先排查日期格式。')
    await page.click('[data-mode="build"]')
    assert.match(await page.inputValue('#instruction'), /开发.*测试/)
    await page.fill('#instruction', '实现已确认的修复')
    await page.click('[data-mode="analysis"]')
    assert.match(await page.inputValue('#instruction'), /不修改文件.*验收条件/)
    await page.click('[data-mode="bug"]')
    await click('review')
    assert.match(await page.innerText('#modalLabel'), /Bug 定位/)
    assert.equal((await calls('prepare'))[0].instruction, bug + '优先排查日期格式。')
    await click('edit')
    assert.equal(await active.getAttribute('data-mode'), 'bug')
    assert.equal(await page.inputValue('#instruction'), bug + '优先排查日期格式。')
    await page.click('[data-mode="build"]')
    assert.equal(await page.inputValue('#instruction'), '实现已确认的修复')
    await checkWidth(page, '常用任务')
    await page.keyboard.press('Escape')
    await click('configure')
    assert.equal(await active.getAttribute('data-mode'), 'bug')
    assert.equal(await page.inputValue('#instruction'), bug)
    assert.deepEqual(await calls('launch'), [])
  })
}

scenario('在正文检索跳转，切换派发模板后恢复编辑中内容', 604, async ({ page, open, click }) => {
  await open()
  await click('doc')
  const search = page.locator('.reader-search input')
  await search.fill('筛选')
  const first = await page.locator('.reader-status').textContent()
  await search.press('Enter')
  assert.notEqual(await page.locator('.reader-status').textContent(), first)
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  await click('include')
  await click('configure')
  assert.equal(await page.getAttribute('#instruction', 'data-mode'), 'analysis')
  await page.fill('#instruction', '仅检查验收条款')
  await page.click('[data-mode="test"]')
  await page.click('[data-mode="analysis"]')
  assert.equal(await page.inputValue('#instruction'), '仅检查验收条款')
  await page.fill('.compose-filter input', '没有符合条件的工作区')
  assert.equal(await page.locator('#ws').isDisabled(), true)
  await page.fill('.compose-filter input', '')
  assert.equal(await page.locator('#ws').inputValue(), 'w1')
})

scenario(
  '零待办显示可操作的空列表，不保留加载占位',
  390,
  async ({ page }) => {
    assert.equal(await page.locator('#rows .skeleton').count(), 0)
    assert.equal(await page.locator('#count').textContent(), '0')
    assert.equal(await page.locator('#query').isEnabled(), true)
  },
  { empty: true },
)

scenario('返回侧栏再次打开同一项保留文档勾选，切换后清空', 390, async ({ page, open, click }) => {
  await open()
  await page.locator('[data-select="0"]').check()
  await click('back')
  await open()
  assert.equal(await page.locator('[data-select="0"]').isChecked(), true)
  await click('back')
  await open(1)
  assert.equal(await page.locator('[data-select="0"]').isChecked(), false)
})

for (const width of [320, 604, 1220]) {
  scenario('Bug 和时间可叠加、徽标随筛选变化、清除后恢复待办', width, async ({ page }) => {
    const n = async (value) =>
      Number(
        await page
          .locator('[data-value="' + value + '"] :is(b,.qty)')
          .first()
          .textContent(),
      )
    const choose = async (value) =>
      page
        .locator('[data-value="' + value + '"]')
        .first()
        .click()
    assert.equal(await n('bug'), 2)
    assert.equal(await n('today'), 2)
    await choose('bug')
    assert.equal(await n('today'), 1)
    assert.equal(await n('late'), 1)
    await choose('today')
    assert.equal(await page.locator('.row').count(), 1)
    assert.match(await page.locator('.row').first().textContent(), /导出文件/)
    await checkWidth(page, 'Bug 今日到期')
    await choose('late')
    assert.match(await page.locator('.row').first().textContent(), /切换分页/)
    await choose('late')
    assert.equal(await page.locator('.row').count(), 2)
    await choose('all')
    assert.equal(await page.locator('.row').count(), 8)
    await choose('today')
    await choose('bug')
    assert.equal(await page.locator('.row').count(), 1)
    await choose('all')
    await choose('week')
    const days = page.locator('.weekday')
    assert.equal(await days.count(), 7)
    await days.filter({ hasText: '今' }).click()
    assert.equal(await page.locator('.weekday[aria-pressed="true"]').count(), 1)
    assert.ok((await page.locator('.row').count()) >= 2)
    await checkWidth(page, '本周排期')
    await page.click('.week-switch')
    assert.equal(await page.locator('.weekday[aria-pressed="true"]').count(), 0)
    await page.click('[aria-label="关闭周视图"]')
    assert.equal(await page.locator('.row').count(), 8)
    await page.click('#tools')
    await choose('none')
    assert.equal(await page.locator('.row').count(), 1)
    await checkWidth(page, '排期筛选')
  })
}

scenario('查找直接交接缺陷，普通回车仍然打开详情', 390, async ({ page, calls }) => {
  await page.keyboard.press('Control+k')
  const input = page.locator('[data-finder="query"]')
  await input.fill('#1006')
  await input.press('Control+Enter')
  await page.waitForSelector('#instruction[data-mode="bug"]')
  assert.match(await page.innerText('#drawer .dialogtop'), /1006/)
  assert.deepEqual(await calls('document'), [])
  assert.deepEqual(await calls('prepare'), [])
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await input.fill('#1001')
  await input.press('Enter')
  await page.locator('#detail h2').filter({ hasText: '任务列表' }).waitFor()
  assert.equal(await page.isVisible('#drawer'), false)
  assert.equal((await calls('targets')).length, 1)
})

scenario('换单后较慢的快捷交接不能覆盖新详情', 1220, async ({ page, calls, open }) => {
  await open()
  const release = await pauseRequest(page, 'detail', () => page.locator('#rows .quick-handoff').nth(1).click())
  await open(2)
  await release()
  assert.match(await page.innerText('#detail h2'), /搜索结果/)
  assert.equal(await page.isVisible('#drawer'), false)
  assert.deepEqual(await calls('targets'), [])
})

scenario('读取正文时不能预览，取消后不勾选迟到的文档', 320, async ({ page, calls }) => {
  await page.locator('#rows .quick-handoff').first().click()
  await page.click('.compose-add summary')
  const release = await pauseRequest(page, 'document', () => page.click('[data-add-doc="0"]'))
  assert.ok(await page.isDisabled('[data-do="review"]'))
  await page.keyboard.press('Meta+Enter')
  assert.deepEqual(await calls('prepare'), [])
  await page.keyboard.press('Escape')
  await release()
  assert.equal(await page.locator('#docrows input:checked').count(), 0)
  assert.equal(await page.isVisible('#drawer'), false)
})

scenario('从待办交接保留同一工作项已选的正文', 1220, async ({ page, calls, open, click }) => {
  await open()
  await click('doc')
  await click('include')
  await page.locator('#rows .row').first().press('Control+Enter')
  await click('review')
  assert.deepEqual((await calls('prepare'))[0].indices, [0])
  assert.equal((await calls('document')).length, 1)
  assert.deepEqual(await calls('launch'), [])
})

scenario('首页按单号筛选，刷新保持输入，组合回车直达 Agent 配置', 390, async ({ page, calls }) => {
  await page.click('#desk-tabs [data-wb="page:overview"]')
  await page.keyboard.press('/')
  const input = page.locator('#todayQuery')
  assert.ok(await input.evaluate(el => el === document.activeElement))
  await input.fill('#1006')
  const result = page.locator('#todayContent .td-row')
  assert.equal(await result.count(), 1)
  assert.match(await result.innerText(), /导出文件/)
  assert.equal(await result.locator('.quick-handoff').innerText(), '交给 Agent')
  await page.click('#sync')
  await page.waitForSelector('#sync:enabled')
  assert.equal(await input.inputValue(), '#1006')
  await input.press('Control+Enter')
  await page.waitForSelector('#instruction[data-mode="bug"]')
  assert.equal((await calls('targets')).length, 1)
  assert.deepEqual(await calls('document'), [])
  assert.deepEqual(await calls('launch'), [])
})

scenario('首页链接需主动打开，错误链接不请求详情，清空恢复排期分组', 320, async ({ page, calls }) => {
  await page.click('#desk-tabs [data-wb="page:overview"]')
  const input = page.locator('#todayQuery')
  const url = 'https://example.feishu.cn/sample/story/detail/1001'
  const previous = (await calls('detail')).length
  await input.fill(url.replace('.cn/', '.cn.invalid/'))
  await input.press('Enter')
  assert.equal(await page.locator('#todayContent .td-row').count(), 0)
  await input.fill(url)
  await page.waitForSelector('[data-do="todayAgent"]')
  assert.equal((await calls('detail')).length, previous)
  await input.press('Escape')
  await page.waitForSelector('.td-group[data-period="today"]')
  await input.fill(url)
  await input.press('Enter')
  await page.waitForSelector('#detail .blank')
  assert.deepEqual((await calls('detail')).at(-1), { url })
  assert.deepEqual(await calls('launch'), [])
})

scenario('顶部总览切换排期日，重置后保留折叠状态，搜索不受选日限制', 390, async ({ page, calls }) => {
  await page.click('#desk-tabs [data-wb="page:overview"]')
  const toggle = page.locator('[data-overview="collapse"][data-overview-value="today"]')
  const week = page.locator('#todayWeek')
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.isVisible('#tasks-today'), false)
  const date = week.locator('[aria-current="date"]')
  const count = Number((await date.getAttribute('aria-label')).match(/，(\d+) 项/)[1])
  await date.click()
  assert.equal(await date.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('#todayContent .td-row').count(), count)
  assert.ok(await date.evaluate(el => document.activeElement === el))
  const dayColor = await date.evaluate(el => getComputedStyle(el).backgroundColor)
  await page.mouse.move(0, 0)
  assert.equal(await date.evaluate(el => getComputedStyle(el).backgroundColor), dayColor)
  await page.fill('#todayQuery', '#1007')
  assert.ok(await page.isHidden('#todayOverview'))
  assert.match(await page.innerText('#todayContent'), /保存常用搜索条件/)
  await page.click('#todayClear')
  assert.equal(await date.getAttribute('aria-pressed'), 'true')
  await page.click('.td-reset')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await toggle.press('Enter')
  assert.equal(await page.isVisible('#tasks-today'), true)
  await week.getByRole('button', { name: '下周', exact: true }).click()
  assert.equal(await week.locator('.td-day[aria-pressed=true]').count(), 0)
  const empty = week.locator('.td-day[aria-label*="，0 项"]').first()
  await empty.click()
  assert.match(await page.innerText('#todayContent .td-board'), /这天没有排期/)
  await empty.click()
  assert.ok(await toggle.isVisible())
  assert.deepEqual(await calls('launch'), [])
})

scenario('按日期筛选后派发目标仍指向原始节点', 1220, async ({ page, calls }) => {
  await page.click('#desk-tabs [data-wb="page:overview"]')
  await page.click('#todayWeek [aria-current="date"]')
  const result = page.locator('#todayContent .td-row').filter({ hasText: '#1006' })
  await result.locator('.quick-handoff').click()
  await page.waitForSelector('#instruction[data-mode="bug"]')
  assert.match(await page.innerText('#drawer .dialogtop'), /1006/)
  assert.deepEqual(await calls('launch'), [])
})
