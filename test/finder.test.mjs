import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

const source = await readFile(new URL('../ui/finder.js', import.meta.url), 'utf8')
const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

/** 只模拟查找控件。宿主关闭与清理分开执行，便于验证跨帧的回调顺序。 */
function mount(data = {}) {
  const window = {}, calls = [], frames = []
  const input = {
    isConnected: true,
    value: '',
    focus() { this.focused = true },
    setAttribute(key, value) { this[key] = value },
    removeAttribute(key) { delete this[key] },
  }
  const list = {
    querySelectorAll(selector) {
      assert.equal(selector, '[role="option"]')
      this.options = Array.from(this.innerHTML.matchAll(/data-finder="(\d+)" id="([^"]+)"/g), ([, index, id]) => ({
        id, dataset: { finder: index },
        setAttribute(key, value) { this[key] = value },
        scrollIntoView({ block }) { this.scroll = block },
      }))
      return this.options
    },
  }
  const clear = {}, empty = {}, status = {}
  const handoff = { setAttribute(key, value) { this[key] = value } }
  const controls = {
    '#finder-handoff': handoff,
    '[data-finder="query"]': input, '[data-finder="clear"]': clear,
    '#finder-results': list, '.finder-empty': empty, '#finder-status': status,
  }
  const drawer = {
    querySelector: (selector) => controls[selector],
    close() { this.open = false },
    onclose() { input.isConnected = false },
  }
  const document = { getElementById: (id) => id === 'drawer' && drawer }
  runInNewContext(source, { window, document, navigator: { platform: 'MacIntel' }, requestAnimationFrame: (fn) => frames.push(fn) })
  const action = (name) => (value) => {
    assert.equal(drawer.open, false)
    assert.equal(input.isConnected, false)
    calls.push([name, value])
  }
  window.DeskFinder.open({
    ...data, esc, icon: () => '',
    modal(title, body, commands, subtitle, kind) {
      assert.equal(kind, 'finder')
      assert.match(body, /role="combobox"/)
      assert.doesNotMatch(body + commands, /data-do=/)
      drawer.open = true
    },
    navigate: action('page'), openView: action('view'), openItem: action('item'),
    quickHandoff: (item, url) => action('handoff')(item ?? url),
    openRecord: action('record'), openLink: action('link'),
  })
  function search(text, event = {}) {
    input.value = text
    input.oninput(event)
    return list.innerHTML
  }
  function key(name, event = {}) {
    let handled = false
    input.onkeydown({
      key: name, preventDefault() { handled = true }, stopPropagation() {}, ...event,
    })
    return handled
  }
  function finish() {
    assert.equal(drawer.open, false)
    frames.shift()?.()
    assert.deepEqual(calls, [])
    drawer.onclose()
    frames.shift()?.()
    assert.equal(frames.length, 0)
    return calls
  }
  return { input, list, clear, empty, status, handoff, drawer, calls, search, key, finish }
}

test('空查找给出分组预览，输入时查全部待办，保留原对象和长单号', () => {
  const item = { id: '90071992547409931', title: '新增筛选', projectName: '示例空间', node: '开发中' }
  const items = [...[1, 2, 3].map((id) => ({ id, title: '其他' })), item]
  const ui = mount({ items, records: [{ uid: 'a', id: '1' }], views: [{ name: '本周', id: 'b' }] })
  assert.ok(ui.input.focused)
  assert.match(ui.list.innerHTML, /我的待办[\s\S]+活动记录[\s\S]+我的栏目[\s\S]+快速导航/)
  assert.doesNotMatch(ui.list.innerHTML, /新增筛选/)
  assert.match(ui.search(' 示例  筛选 开发 '), /<mark>筛选<\/mark>/)
  assert.match(ui.search('#' + item.id), /<mark>#90071992547409931<\/mark>/)
  assert.equal(ui.list.options.length, 1)
  ui.key('Enter')
  assert.equal(ui.finish()[0][1], item)
})

test('单号优先精确匹配，不改变宿主传入的待办顺序', () => {
  const items = [{ id: '120', title: '部分匹配' }, { id: '12', title: '精确匹配' }]
  const ui = mount({ items })
  ui.search('12')
  assert.equal(ui.list.options.length, 2)
  ui.key('Enter')
  assert.equal(ui.finish()[0][1], items[1])
  assert.equal(items[0].id, '120')
})

test('同一工作项保留多条活动，按分支、工作区和 Agent 查找，点击只交付对应 uid', () => {
  const record = { id: 3, title: '调整布局', branch: 'fix/Table', workspaceName: '示例', agent: 'Agent A' }
  const ui = mount({ records: [{ ...record, uid: 'first' }, { ...record, uid: 'next' }] })
  assert.match(ui.search('示例'), /<small class="ellipsis"><mark>示例<\/mark> · #3/)
  assert.match(ui.search('FIX/tab 示例 Agent'), /<mark>fix\/Tab<\/mark>le/)
  assert.equal(ui.list.options.length, 2)
  ui.list.onclick({ target: { closest: () => ui.list.options[1] } })
  ui.key('Enter')
  assert.deepEqual(ui.finish(), [['record', 'next']])
})

test('关闭清理期间宿主复用弹窗，旧选择不会覆盖新内容', () => {
  const ui = mount()
  ui.key('Enter')
  ui.drawer.onclose = () => {
    ui.input.isConnected = false
    ui.drawer.open = true
  }
  assert.deepEqual(ui.finish(), [])
  assert.ok(ui.drawer.open)
})

test('跨组循环选择，输入后重置当前项，清空恢复导航和输入焦点', () => {
  const ui = mount({ views: [{ id: 'v', name: '自选栏目' }] })
  const active = () => ui.input['aria-activedescendant']
  assert.equal(ui.list.options.length, 6)
  ui.key('ArrowUp')
  assert.equal(active(), ui.list.options.at(-1).id)
  assert.equal(ui.list.options.at(-1).scroll, 'nearest')
  ui.key('ArrowDown')
  assert.equal(active(), ui.list.options[0].id)
  ui.key('ArrowDown')
  assert.equal(ui.list.options[0]['aria-selected'], 'false')
  assert.equal(ui.list.options[1]['aria-selected'], 'true')
  ui.search('不存在的词')
  assert.equal(active(), undefined)
  assert.match(ui.empty.innerHTML, /粘贴飞书项目详情链接/)
  ui.key('Enter')
  assert.ok(ui.drawer.open)
  ui.clear.onclick()
  assert.ok(ui.input.focused && ui.clear.hidden && ui.empty.hidden)
  assert.equal(active(), ui.list.options[0].id)
  ui.key('Enter')
  assert.deepEqual(ui.finish(), [['view', 'v']])
})

test('没有待办时五个导航入口仍能直接跳转', () => {
  for (const [name, page] of [
    ['今日', 'overview'], ['待办', 'inbox'], ['最近开发', 'history'], ['agent', 'agents'], ['周报', 'weekly'],
  ]) {
    const ui = mount()
    ui.search(name)
    ui.key('Enter')
    assert.deepEqual(ui.finish(), [['page', page]])
  }
})

test('输入法选字期间保留原列表，不拦截候选键，Esc 关闭时不调用业务回调', () => {
  const ui = mount()
  const before = ui.list.innerHTML
  ui.input.oncompositionstart()
  ui.search('zhou')
  assert.equal(ui.list.innerHTML, before)
  for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape']) assert.equal(ui.key(key), false)
  ui.input.value = '周报'
  ui.input.oncompositionend()
  assert.equal(ui.list.options.length, 1)
  assert.equal(ui.key('Enter', { keyCode: 229 }), false)
  assert.equal(ui.key('Escape', { isComposing: true }), false)
  assert.ok(ui.drawer.open)
  assert.equal(ui.key('Escape'), true)
  assert.deepEqual(ui.finish(), [])
})

test('分段高亮按字面匹配，文本和属性均转义，不渲染正文或内部标识', () => {
  const unsafe = '<img src=x>"&[a+b]*'
  const ui = mount({
    items: [{ title: unsafe, id: '1', projectName: unsafe, description: '隐藏正文' }],
    records: [{ uid: '隐藏标识', id: '1', branch: unsafe }],
    views: [{ id: '隐藏标识', name: unsafe }],
  })
  const html = ui.search('<img [a+b]*')
  assert.doesNotMatch(html, /<img|隐藏正文|隐藏标识/)
  assert.match(html, /<mark>&lt;img<\/mark> src=x&gt;&quot;&amp;<mark>\[a\+b\]\*<\/mark>/)
  assert.equal(ui.list.options.length, 3)
  assert.equal(ui.search('amp'), '')
})

test('详情链接只在确认后完整交付，拒绝伪造域名、凭据、视图和文档链接', () => {
  const ui = mount()
  const host = 'project.feishu.cn'
  const path = '/sample/story/detail/123'
  const url = 'https://' + host + path + '?from=test#section'
  for (const invalid of [
    'http://' + host + path, 'https://' + host + '.example.test' + path,
    'https://name@' + host + path, 'https://' + host + '/sample/story?next=' + path,
    'https://' + host + '/docx/sample', 'https://' + host + path + 'x',
  ]) {
    assert.equal(ui.search(invalid), '')
    assert.match(ui.empty.innerHTML, /详情页/)
    ui.key('Enter')
    assert.ok(ui.drawer.open)
  }
  assert.doesNotMatch(ui.search(' ' + url + ' '), /from=test|section/)
  assert.match(ui.list.innerHTML, /打开工作项 #123/)
  assert.deepEqual(ui.calls, [])
  ui.key('Enter')
  assert.deepEqual(ui.finish(), [['link', url]])
})

test('交接只对工作项和详情链接生效，忽略输入法和长按事件', () => {
  const item = { id: '1', title: '查找示例' }
  const ui = mount({ items: [item], records: [{ id: '1', title: '同一条会话' }] })
  assert.equal(ui.handoff.hidden, false)
  ui.key('ArrowDown')
  assert.equal(ui.handoff.hidden, true)
  ui.key('Enter', { ctrlKey: true })
  assert.ok(ui.drawer.open)
  ui.key('ArrowUp')
  ui.key('Enter', { metaKey: true, isComposing: true })
  ui.key('Enter', { metaKey: true, repeat: true })
  assert.ok(ui.drawer.open)
  ui.key('Enter', { metaKey: true })
  assert.deepEqual(ui.finish(), [['handoff', item]])

  const link = 'https://example.feishu.cn/example/story/detail/101'
  const active = mount()
  active.search(link)
  active.handoff.onclick()
  assert.deepEqual(active.finish(), [['handoff', link]])
})
