import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

const source = await readFile(new URL('../ui/weekly.js', import.meta.url), 'utf8')
const monday = new Date(2027, 0, 4).getTime()
const now = new Date(2027, 0, 6, 12).getTime()
const item = { id: '1', projectKey: 'a', projectName: '示例项目', title: '列表筛选' }
const launch = {
  ...item,
  uid: 'event',
  state: 'working',
  available: true,
  at: monday,
  terminalId: 'private-terminal',
  workspaceId: 'private-workspace',
  branch: 'private-branch',
}
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

/** 从公开挂载入口操作实际按钮和输入回调，不依赖 DOM 包、宿主或本机剪贴板。 */
function setup(data = {}, globals = {}) {
  class Clock extends Date {
    static now() {
      return data.now ?? now
    }
  }
  const window = { orca: data.orca }
  window.top = window
  runInNewContext(source, { window, Date: Clock, ...globals })
  const messages = []
  const controls = {}
  const host = {
    classList: { add() {} },
    set innerHTML(text) {
      assert.doesNotMatch(text, /data-do=/)
      for (const [, name] of text.matchAll(/data-weekly="([^"]+)"/g)) {
        controls[name] = {
          value: '',
          cloneNode() {
            return { ...this, value: '' }
          },
          replaceWith(next) {
            controls[name] = next
          },
          classList: { toggle() {} },
          setAttribute(k, v) {
            this[k] = v
          },
          select() {
            this.selected = true
          },
          setSelectionRange(start, end) {
            this.selectionStart = start
            this.selectionEnd = end
          },
          focus() {},
          scrollIntoView() {},
        }
      }
    },
    querySelector(selector) {
      return controls[selector.split('"')[1]]
    },
  }
  const mount = () =>
    window.DeskWeekly.mount({
      host,
      esc,
      icon: () => '',
      notice: (msg) => messages.push(msg),
      rows: () => data.rows,
      records: () => data.records,
      demo: false,
    })
  const { refresh } = mount()
  const input = (name, text) => {
    controls[name].value = text
    controls[name].oninput()
  }
  const pick = (name, index, checked) =>
    controls[name].onchange({ target: { dataset: { weeklyPick: String(index) }, checked } })
  const click = (name) => controls[name].onclick()
  const generate = () => {
    click('generate')
    return controls.draft.value
  }
  return { window, controls, messages, refresh, mount, input, pick, click, generate }
}

test('本地周一起算，跨年周按派发和状态时间分别归属，排除未来和无效记录', () => {
  const records = [
    { ...launch, at: monday - 1, state: 'blocked', stateAt: monday },
    { ...launch, id: '2', uid: 'b', title: '本周派发', state: 'done', stateAt: now },
    { ...launch, id: '3', uid: 'c', title: '上周开始', at: +new Date(2026, 11, 28), state: 'done' },
    ...[+new Date(2026, 11, 28) - 1, now + 1, NaN, 0, ''].map((at, i) => ({
      ...launch,
      id: String(4 + i),
      uid: 'x' + i,
      at,
      title: '排除项',
    })),
  ]
  const { controls, generate, click } = setup({ records })
  assert.equal(controls.range.textContent, '2027-01-04 至 2027-01-10')
  const current = generate()
  assert.match(current, /此前派发 · 01\/04 00:00 Agent 受阻/)
  assert.match(current, /本轮结束，结果待核对/)
  assert.doesNotMatch(current, /上周开始|已完成|排除项/)
  click('previous')
  const previous = generate()
  assert.match(previous, /2026-12-28 至 2027-01-03/)
  assert.match(previous, /01\/03 23:59 派发 · 当周状态未知/)
  assert.match(previous, /上周开始/)
  assert.doesNotMatch(previous, /受阻|本周派发|本轮结束|排除项/)
})

test('夏令时切换周的周日末尾和下周一零点不重叠', () => {
  const start = new Date(2026, 2, 9).getTime()
  const { generate, click } = setup({
    now: start + 1,
    records: [
      { ...launch, at: start - 1, title: '周日' },
      { ...launch, uid: 'next', at: start, title: '周一' },
    ],
  })
  assert.match(generate(), /周一/)
  assert.doesNotMatch(generate(), /周日/)
  click('previous')
  assert.match(generate(), /周日/)
  assert.doesNotMatch(generate(), /周一/)
})

test('相同项目与单号合并派发，不串项目，不把未知状态或历史终端当成交付结果', () => {
  const records = [
    launch,
    launch,
    { ...launch, uid: 'more', at: monday + 5000, state: 'waiting' },
    { ...launch, uid: 'bad', id: '2', title: '', state: 'done', available: false },
    { ...launch, uid: 'future', id: '3', title: '时间偏差', state: 'done', stateAt: now + 1 },
  ]
  const rows = [item, { ...item, projectKey: 'b', projectName: '其他项目', title: '补充项' }]
  const { controls, generate, pick, click } = setup({ records, rows })
  assert.equal(controls.count.textContent, '已选 3 / 3')
  assert.equal(controls['extra-count'].textContent, '已选 0 / 1')
  const text = generate()
  assert.equal(text.match(/列表筛选/g).length, 1)
  assert.equal(text.match(/派发/g).length, 4)
  assert.match(text, /风险与待确认[\s\S]*Agent 等待中/)
  assert.match(text, /未命名工作项.*状态未知/)
  assert.doesNotMatch(text, /private-|补充项|本轮结束|已完成/)
  click('toggle')
  assert.equal(controls.generate.disabled, true)
  pick('todos', 0, true)
  const extra = generate()
  assert.match(extra, /补充待办（当周未见派发记录）[\s\S]*其他项目/)
  assert.doesNotMatch(extra, /Agent|列表筛选/)
})

test('数据缺省时可单独填写进展，空草稿不可复制或导出', () => {
  const { controls, input, generate } = setup()
  assert.match(controls.activity.innerHTML, /暂无已加载/)
  assert.match(controls.todos.innerHTML, /请先同步待办/)
  for (const name of ['generate', 'copy', 'export']) assert.equal(controls[name].disabled, true)
  input('notes', '  梳理验收范围\n\n核对接口  ')
  assert.equal(controls.generate.disabled, false)
  assert.equal(
    generate(),
    '# 研发周报 · 2027-01-04 至 2027-01-10\n\n## 工作进展\n\n- 梳理验收范围\n- 核对接口',
  )
  input('draft', ' \n')
  assert.equal(controls.copy.disabled, true)
  assert.equal(controls.export.disabled, true)
})

test('业务字段和补充进展作为纯文本，换行、HTML 和 Markdown 不产生额外结构', () => {
  const records = [{ ...launch, title: '</strong><img>\n# 标题', projectName: '<script>' }]
  const rows = [{ ...item, id: '2<svg>', title: '![图](地址)', node: '<b>' }]
  const { controls, input, pick, generate } = setup({ records, rows })
  assert.doesNotMatch(controls.activity.innerHTML + controls.todos.innerHTML, /<(img|script|svg|b)>/)
  assert.match(controls.activity.innerHTML, /&lt;img&gt;/)
  pick('todos', 0, true)
  input('notes', '# 新章节\n</textarea>\n1. [文本](链接)')
  const draft = generate()
  assert.doesNotMatch(draft, /<|\n# 标题|\[图\]\(|\[文本\]\(/)
  assert.ok(draft.includes('\\# 新章节'))
  assert.ok(draft.includes('1\\. \\[文本\\]\\(链接\\)'))
  assert.match(draft, /&lt;\/textarea&gt;/)
})

test('筛选、换序、刷新和切页都保留勾选与草稿，重新生成需确认覆盖手改', () => {
  const data = { rows: [item, { ...item, id: '2', title: '保留项' }], records: [] }
  const { controls, refresh, input, pick, mount, generate, click } = setup(data)
  input('filter', '保留')
  assert.match(controls.todos.innerHTML, /data-weekly-pick="1"/)
  assert.doesNotMatch(controls.todos.innerHTML, /列表筛选/)
  pick('todos', 1, true)
  input('notes', '本周进展')
  assert.match(generate(), /保留项/)
  const edited = '# 手改\n</textarea>'
  input('draft', edited)
  data.rows.reverse()
  data.records.push(launch)
  refresh()
  assert.equal(controls.draft.value, edited)
  assert.match(controls.hint.textContent, /变化/)
  click('previous')
  assert.equal(controls.notes.value, '')
  assert.equal(controls.draft.value, '')
  input('draft', '上周内容')
  mount()
  assert.equal(controls.draft.value, '上周内容')
  click('current')
  assert.equal(controls.notes.value, '本周进展')
  assert.equal(controls['extra-count'].textContent, '已选 1 / 1')
  assert.equal(generate(), edited)
  assert.equal(controls.confirm.hidden, false)
  click('cancel')
  assert.equal(controls.draft.value, edited)
  click('generate')
  click('replace')
  assert.match(controls.draft.value, /列表筛选[\s\S]*保留项/)
  assert.doesNotMatch(controls.draft.value, /手改/)
})

test('跨周刷新后旧稿仍属于原日期，新周草稿独立', () => {
  const data = { now: monday - 1 }
  const { controls, input, refresh, click } = setup(data)
  input('draft', '周日写的内容')
  data.now = monday
  refresh()
  assert.equal(controls.previous['aria-pressed'], 'true')
  assert.equal(controls.draft.value, '周日写的内容')
  click('current')
  assert.equal(controls.draft.value, '')
})

test('周日编辑上周草稿，跨周后可继续编辑，切回旧稿不覆盖另两周', () => {
  const data = { now: monday - 1 }
  const { controls, input, click, refresh } = setup(data)
  input('draft', '周日稿')
  click('previous')
  input('notes', '旧进展')
  input('draft', '旧正文')
  assert.equal(controls.older.hidden, true)

  data.now = monday
  refresh()
  assert.equal(controls.range.textContent, '2026-12-21 至 2026-12-27')
  assert.equal(controls.older.hidden, false)
  assert.equal(controls.older.value, '2026-12-21')
  assert.equal(controls.current['aria-pressed'], 'false')
  assert.equal(controls.previous['aria-pressed'], 'false')
  assert.equal(controls.draft.value, '旧正文')
  input('draft', '续写旧正文')

  click('current')
  assert.equal(controls.draft.value, '')
  input('draft', '周一稿')
  click('previous')
  assert.equal(controls.draft.value, '周日稿')
  assert.match(controls.older.innerHTML, /value="2026-12-21"/)
  controls.older.value = '2026-12-21'
  controls.older.onchange()
  assert.equal(controls.notes.value, '旧进展')
  assert.equal(controls.draft.value, '续写旧正文')
  click('current')
  assert.equal(controls.draft.value, '周一稿')
})

test('跨周直接切换后可找回仅填写进展的旧稿，生成沿用原日期', () => {
  const data = { now: monday - 1 }
  const { controls, input, click, generate } = setup(data)
  click('previous')
  input('notes', '尚未生成')
  data.now = monday
  click('current')
  assert.equal(controls.notes.value, '')
  controls.older.value = '2026-12-21'
  controls.older.onchange()
  assert.match(generate(), /2026-12-21 至 2026-12-27[\s\S]*尚未生成/)
})

test('手写稿替换后可按周撤销，恢复原生成基准且不回滚进展，来回切换保留新版手改', () => {
  const { controls, input, click, generate, refresh, mount } = setup()
  const manual = '# 手写稿\n尾行\n'
  input('draft', manual)
  input('notes', '生成素材')
  assert.equal(generate(), manual)
  input('notes', '核对交付')
  click('replace')
  assert.equal(controls.draft.value, manual)
  click('generate')
  click('replace')
  assert.match(controls.draft.value, /核对交付/)
  const revised = controls.draft.value + '\n新版手改'
  input('draft', revised)
  click('previous')
  assert.equal(controls.restore.hidden, true)
  input('notes', '上周进展')
  generate()
  click('current')
  refresh()
  mount()
  assert.equal(controls.restore.hidden, false)
  click('restore')
  assert.equal(controls.draft.value, manual)
  assert.equal(controls.notes.value, '核对交付')
  assert.equal(generate(), manual)
  click('cancel')
  click('restore')
  assert.equal(controls.draft.value, revised)
  click('previous')
  assert.match(controls.draft.value, /上周进展/)
})

test('复制或导出尚未返回时切到同文的另一周，不选中或提示错误的草稿', async () => {
  const copy = Promise.withResolvers()
  const save = Promise.withResolvers()
  const { controls, input, click, messages } = setup(
    { orca: { files: { saveAs: () => save.promise } } },
    { navigator: { clipboard: { writeText: () => copy.promise } } },
  )
  input('draft', '待确认')
  const pending = [click('copy'), click('export')]
  click('previous')
  input('draft', '待确认')
  assert.equal(controls.export.disabled, false)
  copy.reject()
  save.reject()
  await Promise.all(pending)
  assert.deepEqual(messages, [])
  assert.ok(!controls.draft.selected)
  click('current')
  assert.equal(controls.draft.value, '待确认')
  assert.equal(controls.export.disabled, false)
})

test('复制使用最新手改文本，剪贴板受限时选中原文供手动复制', async () => {
  let copied
  const navigator = {
    clipboard: {
      writeText: (text) => {
        copied = text
      },
    },
  }
  const { controls, input, click, messages } = setup({}, { navigator })
  input('draft', '## 草稿\n&\n')
  await click('copy')
  assert.equal(copied, controls.draft.value)
  navigator.clipboard = null
  await click('copy')
  assert.equal(controls.draft.selected, true)
  assert.match(messages.at(-1), /Ctrl\+C/)
})

test('仅点击时调用 Orca 保存一次，取消和异常均不触发下载或泄露异常详情', async () => {
  const calls = []
  const files = {
    saveAs: (args) => {
      calls.push(args)
      return { status: 'saved' }
    },
  }
  const { controls, input, click, messages, refresh } = setup({ orca: { files } })
  input('draft', '# 手改\n尾行\n')
  refresh()
  assert.equal(calls.length, 0)
  await Promise.all([click('export'), click('export')])
  assert.equal(calls.length, 1)
  assert.deepEqual(
    { ...calls[0] },
    {
      suggestedName: '研发周报-2027-01-04.md',
      mimeType: 'text/markdown',
      data: controls.draft.value,
    },
  )
  assert.match(messages.at(-1), /已保存/)
  files.saveAs = () => ({ status: 'cancelled' })
  await click('export')
  assert.match(messages.at(-1), /取消/)
  files.saveAs = () => {
    throw new Error('private-path')
  }
  await click('export')
  assert.match(messages.at(-1), /未成功/)
  assert.doesNotMatch(messages.at(-1), /private-path/)
  assert.equal(controls.export.disabled, false)
})

test('仅顶层浏览器提供 Blob 下载，用完释放地址，面板缺少接口时引导复制', async () => {
  const actions = []
  let blob
  const link = {
    download: '',
    click() {
      actions.push('click')
    },
    remove() {
      actions.push('remove')
    },
  }
  const document = { createElement: () => link, body: { append: () => actions.push('append') } }
  const URL = {
    createObjectURL(value) {
      blob = value
      return 'blob:synthetic'
    },
    revokeObjectURL(value) {
      actions.push(value)
    },
  }
  const { input, click, window, messages } = setup({}, { Blob, document, URL, setTimeout: (fn) => fn() })
  input('draft', '手动填写')
  assert.deepEqual(actions, [])
  await click('export')
  assert.equal(await blob.text(), '手动填写')
  assert.equal(link.download, '研发周报-2027-01-04.md')
  assert.deepEqual(actions, ['append', 'click', 'remove', 'blob:synthetic'])
  window.top = {}
  await click('export')
  window.top = window
  window.orca = {}
  await click('export')
  assert.equal(actions.length, 4)
  assert.match(messages.at(-1), /请复制/)
})
