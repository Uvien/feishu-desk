import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { handlers } from '../../dist/plugin/src/worker.mjs'
import { createServices } from '../../dist/plugin/src/services.mjs'
import { createDispatch } from '../../dist/plugin/src/dispatch.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_BINARY || undefined })
after(() => browser.close())
const url = new URL('../../dist/plugin/ui/index.html', import.meta.url).href
const sections = [
  '## 需求范围\n仅校验已下架商品。',
  '## 后续计划\n大屏支持另行排期。',
  '## 验收条件\n空列表展示缺货提示。',
  // 每节约 6 KiB，全文超过 32 KiB，避免单节自动细分改变序号。
  ...Array.from({ length: 7 }, (_, i) => '## 历史数据 ' + (i + 4) + '\n' + '历史样本'.repeat(500)),
]
const instruction = '逐条列出需要补充的用例'

/** 只替换外部命令和宿主，选段、预览与派发都经过安装包的真实处理逻辑。 */
async function mount(t, nodes = [null], description = 'https://example.feishu.cn/docx/One') {
  const storage = new Map(), launches = [], errors = []
  const item = { work_item_id: 101, work_item_name: '库存检查', work_item_type_key: 'story', work_item_url: 'https://project.feishu.cn/demo/story/detail/101' }
  const ws = { id: 'w', name: '示例区', kind: 'worktree', hostId: 'local', path: '/sample', branch: 'main' }
  let revision = 0, downloads = 0
  async function run(program, args) {
    if (program === 'orca') return { result: { agents: [{ id: 'demo' }] } }
    if (program === 'lark-cli') {
      // 新版全文可直接通过大小校验，防止超限拦截掩盖刷新时的误选。
      const content = ++revision === 1 ? sections.join('\n\n') : '## 新范围\n新版独有内容\n\n## 新验收\n库存为零'
      return { document: { title: '库存说明', content, revision_id: revision } }
    }
    if (program === 'meegle' && args[0] === 'attachment') {
      downloads++
      await writeFile(args[args.indexOf('--output') + 1], await readFile(new URL('../../assets/overview.png', import.meta.url)))
      return { success: true }
    }
    if (program === 'meegle' && args[0] === 'auth') return { authenticated: true }
    if (program === 'meegle' && args[0] === 'mywork') {
      return { total: nodes.length, list: nodes.map(node_name => ({
        project_key: 'demo', work_item_info: item, node_info: { node_name },
      })) }
    }
    if (program === 'meegle' && args[0] === 'workitem') {
      return {
        work_item_attribute: { ...item, owned_project: { key: 'demo' } },
        work_item_current_node: nodes.map(name => ({ name })),
        work_item_fields: [{ key: 'description', value: description }],
      }
    }
    throw new Error('未模拟的命令')
  }
  const orca = {
    storage,
    host: {
      async call(method, input) {
        switch (method) {
          case 'workspace.list': return { workspaces: [ws], truncated: false }
          case 'workspace.readContext': return { workspaceId: ws.id }
          case 'agents.list': return { agents: [] }
          case 'agent.launch':
            launches.push({ ...input })
            return { terminalId: 't' }
          default: throw new Error('未模拟的宿主调用')
        }
      },
    },
  }
  const api = handlers(orca, createServices(run), createDispatch(orca, run))
  const page = await browser.newPage({ offline: true, viewport: { width: 1220, height: 960 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.exposeFunction('requestPlugin', async (method, input) => {
    const name = method.replace(/^desk\./, '')
    if (name === 'diagnostics') throw new Error('不执行本机命令')
    try {
      return { ok: true, data: await api[name](input, 'panel') }
    } catch (error) {
      return { ok: false, error: error.message }
    }
  })
  await page.addInitScript(() => { window.orca = { plugin: { request: window.requestPlugin } } })
  const click = name => page.locator('[data-do="' + name + '"]:visible').first().click()
  await page.goto(url)
  return { page, click, launches, storage, reads: () => revision, downloads: () => downloads }
}

async function selectFirst(t) {
  const fixture = await mount(t)
  const { page, click } = fixture
  await page.locator('[data-wb="page:inbox"]:visible').first().click()
  await click('doc')
  const reader = page.locator('#readerSections')
  await expand(reader)
  await reader.locator('[data-section-none]').click()
  assert.ok(await page.isDisabled('[data-do="include"]'))
  await reader.locator('[data-section-index="0"]').check()
  await click('include')
  await page.locator('#drawer').waitFor({ state: 'hidden' })
  assert.ok(await page.isChecked('#docrows [data-select="0"]'))
  return fixture
}

/** 返回修改时组件可能已经展开，避免再次点击把选项收起。 */
async function expand(picker) {
  await picker.waitFor()
  if (!(await picker.locator('[data-section-none]').isVisible())) {
    await picker.locator('[data-section-toggle]').click()
  }
}

function documents(prompt) {
  return JSON.parse(prompt.split('<外部资料>\n')[1].split('\n</外部资料>')[0]).勾选文档
}

test('长文选段拦截空选和超限，返回修改保留勾选与指令，启动只收到预览内容', async t => {
  const { page, click, launches, storage } = await selectFirst(t)
  await click('configure')
  await page.fill('#instruction', instruction)
  const picker = page.locator('[data-compose-sections="0"]')
  const selected = () => picker.locator('[data-section-index]:checked')
    .evaluateAll(boxes => boxes.map(box => box.dataset.sectionIndex))
  const review = page.locator('[data-do="review"]')
  await expand(picker)
  assert.deepEqual(await selected(), ['0'])
  assert.ok(await review.isEnabled())
  await picker.locator('[data-section-all]').click()
  assert.equal((await selected()).length, sections.length)
  assert.ok(await review.isDisabled())
  await picker.locator('[data-section-none]').click()
  assert.deepEqual(await selected(), [])
  assert.ok(await review.isDisabled())
  await picker.locator('[data-section-index="2"]').check()
  await picker.locator('[data-section-index="0"]').check()
  await click('review')
  const preview = page.locator('.prompt')
  await preview.waitFor()
  const prompt = await preview.textContent()
  assert.ok(prompt.includes(instruction))
  const docs = documents(prompt)
  assert.equal(docs.length, 1)
  assert.deepEqual(docs[0].正文.trim().split(/\n{2,}/), [sections[0], sections[2]])
  await click('edit')
  await expand(picker)
  assert.deepEqual(await selected(), ['0', '2'])
  assert.equal(await page.inputValue('#instruction'), instruction)
  await click('review')
  assert.equal(await preview.textContent(), prompt)
  assert.equal(launches.length, 0)
  await click('send')
  await page.locator('#drawer').waitFor({ state: 'hidden' })
  assert.deepEqual(launches, [{ workspaceId: 'w', agent: 'demo', prompt }])
  assert.equal(storage.get('activity:v1').length, 1)
  assert.doesNotMatch(JSON.stringify([...storage]), /已下架商品|历史样本|缺货提示|另行排期|逐条列出/)
})

test('刷新对比后清除旧版部分选择，未经重新勾选的新版正文不进入预览', async t => {
  const { page, click, launches } = await selectFirst(t)
  await click('doc')
  await click('compare')
  await page.locator('#drawer .copy').filter({ hasText: '新版独有内容' }).waitFor()
  await click('close')
  assert.equal(await page.isChecked('#docrows [data-select="0"]'), false)
  await click('configure')
  await click('review')
  const prompt = await page.textContent('.prompt')
  assert.deepEqual(documents(prompt), [])
  assert.doesNotMatch(prompt, /已下架商品|新版独有内容/)
  assert.equal(launches.length, 0)
})

test('首页直达交接，按需读取并选段，快捷键只生成预览', async t => {
  const { page, click, launches, reads } = await mount(t)
  await page.setViewportSize({ width: 320, height: 740 })
  await page.click('.td-row .quick-handoff')
  await page.fill('#instruction', instruction)
  await page.click('.compose-add summary')
  assert.equal(reads(), 0)
  await page.click('[data-add-doc="0"]')
  const picker = page.locator('[data-compose-sections="0"]')
  await expand(picker)
  assert.equal(reads(), 1)
  assert.ok(await page.isDisabled('[data-do="review"]'))
  await picker.locator('[data-section-none]').click()
  await picker.locator('[data-section-index="2"]').check()
  assert.equal(await page.inputValue('#instruction'), instruction)
  await page.keyboard.press('Meta+Enter')
  const prompt = await page.textContent('.prompt')
  assert.equal(documents(prompt)[0].正文.trim(), sections[2])
  await page.keyboard.press('Meta+Enter')
  await page.keyboard.press('Control+Enter')
  assert.equal(launches.length, 0)
  await click('send')
  await page.locator('#drawer').waitFor({ state: 'hidden' })
  assert.deepEqual(launches, [{ workspaceId: 'w', agent: 'demo', prompt }])
})

test('同一工作项的两个待办分别进入配置和预览，保留全部节点和所选节点', async t => {
  const nodes = ['客户端开发', '服务端开发']
  const { page, click, launches } = await mount(t, nodes)
  for (const node of nodes) {
    await page.click('#desk-tabs [data-wb="page:overview"]')
    await page.locator('#todayFocus,.td-row').filter({ hasText: node }).locator('[data-do="handoff"]').click()
    await page.locator('.compose-node').filter({ hasText: node }).waitFor()
    await click('review')
    const prompt = await page.textContent('.prompt')
    const item = JSON.parse(prompt.split('<外部资料>\n')[1].split('\n</外部资料>')[0]).工作项
    assert.equal(item.所选待办节点, node)
    assert.equal(item.节点, nodes.join('、'))
    assert.equal(await page.innerText('.compose-node'), '所选待办节点 · ' + node)
    await page.keyboard.press('Escape')
    await click('reload')
    await page.locator('#detail .properties').filter({ hasText: '所选待办节点' + node }).waitFor()
    assert.equal(await page.locator('.current .stage').innerText(), node)
  }
  assert.deepEqual(launches, [])
})

test('工作项详情保留链接和代码，按需读取、缩放和保存图片，跳过表格正文', async t => {
  const image = 'https://project.feishu.cn/goapi/v5/platform/file/stream/download/file'
  const site = 'https://example.invalid/path_(one)?q=1&x=2'
  const sheet = 'https://example.feishu.cn/sheets/Book?sheet=Tab'
  const command = 'curl "' + site + '" -H "Accept: */*"'
  const description = [
    `[访问说明](${site}) ![详情截图](${image}) <!-- description -->`,
    `[排期](${sheet}&from=share) [说明](https://example.feishu.cn/docx/One) https://example.feishu.cn/wiki/Two`,
    '`' + site + '`', '```sh', command, '```',
    '[无效](javascript:alert(1)) <img src=x onerror="alert(1)">',
  ].join('\n')
  const { page, click, downloads, reads } = await mount(t, [null], description)
  await page.evaluate(() => {
    window.opened = []
    window.orca.shell = { openExternal(url) { window.opened.push(url); return { opened: true } } }
    window.orca.files = { saveAs({ suggestedName, mimeType, data }) {
      window.saved = [suggestedName, mimeType, data.byteLength]
      return { status: 'saved' }
    } }
  })
  await page.click('[data-wb="page:inbox"]:visible')
  await page.waitForSelector('#desc .desc-image')
  if (await page.isVisible('#expand')) await click('expand')
  assert.equal(downloads(), 0)
  assert.equal(await page.locator('#desc img, #desc a, #desc code button').count(), 0)
  assert.deepEqual(await page.locator('#desc code').allTextContents(), [site, command])
  assert.equal(await page.locator('#desc .desc-link').count(), 5)
  await page.getByRole('button', { name: '访问说明', exact: true }).click()
  await page.locator('#docrows .docbody').filter({ hasText: '排期' }).click()
  assert.deepEqual(await page.evaluate(() => window.opened), [site, sheet])
  assert.equal(reads(), 0)
  assert.equal(await page.locator('#docrows .doc').count(), 3)
  assert.equal(await page.locator('#docrows input').count(), 2)
  await page.click('#desc .desc-image')
  const img = page.locator('.image-stage img')
  await img.waitFor()
  assert.equal(downloads(), 1)
  await page.setViewportSize({ width: 340, height: 720 })
  assert.ok(await img.evaluate(el => el.clientWidth <= el.closest('dialog').clientWidth))
  await img.click()
  assert.ok(await img.evaluate(el => el.clientWidth === el.naturalWidth))
  await page.click('#saveImage')
  const original = await readFile(new URL('../../assets/overview.png', import.meta.url))
  assert.deepEqual(await page.evaluate(() => window.saved), ['attachment-101-1.png', 'image/png', original.length])
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1220, height: 960 })
  await click('configure')
  assert.deepEqual(await page.locator('[data-add-doc]').evaluateAll(els => els.map(el => el.dataset.addDoc)), ['1', '2'])
  await page.keyboard.press('Escape')
  await click('select-all')
  await page.waitForSelector('#docrows [data-select="2"]:checked')
  assert.equal(reads(), 2)
  assert.equal(await page.locator('#docrows :checked').count(), 2)
  await click('select-all')
  assert.equal(await page.locator('#docrows :checked').count(), 0)
})

test('图片权限不足可回到原工作项，关闭弹层后丢弃迟到的图片', async t => {
  const { page, click } = await mount(t, [null], '![](https://project.feishu.cn/goapi/v5/platform/file/stream/download/example)')
  await page.evaluate(() => {
    const original = window.orca.plugin.request
    window.orca.plugin.request = (method, ...rest) => method === 'desk.image'
      ? new Promise(resolve => { window.finish = () => resolve({ ok: false, error: '附件权限不足' }) })
      : original(method, ...rest)
    window.orca.shell = { openExternal(url) { window.opened = url; return { opened: true } } }
  })
  await page.click('[data-wb="page:inbox"]:visible')
  await page.click('.desc-image')
  await page.keyboard.press('Escape')
  await click('configure')
  await page.evaluate(() => window.finish())
  await page.waitForSelector('#desc .desc-image:enabled')
  assert.equal(await page.locator('#drawer').getAttribute('data-kind'), 'config')
  assert.equal(await page.innerText('#msg'), '')
  await page.keyboard.press('Escape')
  await page.click('.desc-image')
  await page.evaluate(() => window.finish())
  await page.getByText('附件权限不足').waitFor()
  await page.locator('#drawer [data-do="source"]').click()
  assert.equal(await page.evaluate(() => window.opened), 'https://project.feishu.cn/demo/story/detail/101')
})
