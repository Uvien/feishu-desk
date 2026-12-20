import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createViews } from '../src/views.mjs'

const save = (name, fields) => ({ op: 'save', view: { name, ...fields } })
const names = (list) => list.map((v) => v.name)

test('只保存栏目字段，空项目可以新建，编辑保持标识和位置，重启后可恢复', async () => {
  const storage = new Map()
  const views = createViews({ storage })
  assert.deepEqual(await views(), [])
  assert.equal(storage.size, 0)
  const [first] = await views(save('  甲  ', { title: '不保存', projectName: '不保存', items: [{}] }))
  assert.deepEqual(first, {
    id: first.id, name: '甲', projectKey: '', node: '', type: '', star: false, period: '', agent: '',
  })
  assert.deepEqual(storage.get('views'), [first])
  const [, second] = await views(save('乙'))
  const edited = {
    id: first.id, name: '新名称', projectKey: 'space_a', node: '已排期', type: 'bug',
    star: true, period: 'week', agent: 'working',
  }
  assert.deepEqual(await views({ op: 'save', view: edited }), [edited, second])
  const restored = createViews({ storage })
  assert.deepEqual(await restored({}), [edited, second])
  assert.deepEqual(await restored({ op: 'delete', id: first.id }), [second])
  await assert.rejects(views({ op: 'save', view: edited }), /不存在/)
  assert.deepEqual(await views(), [second])
})

test('并发修改按顺序处理，重排定位到目标原下标，失败不阻塞之后的操作', async () => {
  const views = createViews({ storage: new Map() })
  const results = await Promise.all([views(save('甲')), views(save('乙')), views(save('丙')), views()])
  const [a, b, c] = results.at(-1)
  assert.deepEqual(names([a, b, c]), ['甲', '乙', '丙'])
  const move = (id, targetId) => views({ op: 'move', id, targetId })
  assert.deepEqual(await move(a.id, c.id), [b, c, a])
  assert.deepEqual(await move(c.id, b.id), [c, b, a])
  assert.deepEqual(await move(b.id, b.id), [c, b, a])
  await assert.rejects(move(c.id, 'missing'), /不存在/)
  await assert.rejects(views(save('  乙 ', { id: a.id })), /已存在/)
  const writes = await Promise.allSettled([views(save('丁')), views(save('丁')), views(save('戊'))])
  assert.deepEqual(writes.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled'])
  assert.deepEqual(names(await views()), ['丙', '乙', '甲', '丁', '戊'])
})

test('拒绝非法操作、伪造标识、跨字段类型和超长条件，不改动已有记录', async () => {
  const views = createViews({ storage: new Map() })
  const before = await views(save('保留'))
  for (const request of [
    [], null, { op: 'replace' }, { op: 'delete' }, { op: 'save' }, { op: 'save', view: null },
    save(''), save(' \u200b '), save('a\nb'), save('\uD800'), save('字'.repeat(33)), save({}),
    save('甲', { id: 'fake' }), save('甲', { projectKey: '../' }), save('甲', { projectKey: [] }),
    save('甲', { node: '字'.repeat(129) }), save('甲', { type: 'a'.repeat(65) }),
    save('甲', { agent: 'invalid' }), save('甲', { period: 'constructor' }), save('甲', { star: 1 }),
  ]) await assert.rejects(views(request))
  assert.deepEqual(await views(), before)
})

test('达到数量上限仍能编辑、删除和重排，最坏情况下的记录体积受限', async () => {
  const views = createViews({ storage: new Map() })
  const fields = { projectKey: '项'.repeat(256), node: '节'.repeat(128), type: '类'.repeat(64) }
  for (let i = 0; i < 32; i++) await views(save(String(i).padStart(32, '字'), fields))
  const list = await views()
  assert.ok(Buffer.byteLength(JSON.stringify(list)) < 64 * 1024)
  await assert.rejects(views(save('满额')), /最多/)
  const { id } = list[0]
  await views(save('已更新', { id }))
  assert.equal((await views({ op: 'move', id, targetId: list[1].id }))[1].name, '已更新')
  await views({ op: 'delete', id })
  assert.equal((await views(save('新增'))).length, 32)
})

test('损坏的记录不会被保存覆盖，存储层的异常内容不会带到前端', async () => {
  const record = { id: 'a', name: '保留', raw: '不回传' }
  const storage = new Map([['views', [record]]])
  const views = createViews({ storage })
  assert.equal(Object.hasOwn((await views())[0], 'raw'), false)
  for (const value of [{}, [null], [record, record], [{ ...record, id: 'x" ' }], [{ ...record, name: '' }]]) {
    storage.set('views', value)
    await assert.rejects(views(save('新建')), /原记录已保留/)
    assert.equal(storage.get('views'), value)
  }
  const fail = () => {
    throw new Error('底层异常')
  }
  storage.set('views', [record])
  storage.set = fail
  await assert.rejects(views(save('失败')), { message: '本机栏目保存失败，请检查存储权限或剩余空间。' })
  assert.deepEqual(names(await views()), ['保留'])
  storage.get = fail
  await assert.rejects(views(), { message: '无法读取本机栏目，请检查插件存储权限。' })
})

const window = {}
const document = {}
let date = new Date(2030, 0, 2, 12)
class LocalDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [date.getTime()]))
  }
}
for (const source of ['planner', 'views']) {
  const code = await readFile(new URL('../ui/' + source + '.js', import.meta.url), 'utf8')
  runInNewContext(code, { window, document, Date: LocalDate }, { filename: source + '.js' })
}
const { matches } = window.DeskViews

/** 只模拟栏目挂载需要的 DOM 边界，读写走内存中的栏目服务。 */
function mountViews(views, items = [], drawer = {}) {
  const tabs = { contains: () => false }
  const events = {}
  const dialogs = []
  const requests = []
  const changes = []
  document.getElementById = () => ({ addEventListener() {}, ...drawer })
  const host = {
    classList: { add() {} },
    querySelector: (selector) => selector === '.dv-tabs' ? tabs : {},
    querySelectorAll: () => [],
    addEventListener(event, handler) {
      events[event] = handler
    },
  }
  const api = window.DeskViews.mount({
    host,
    esc: (value) => String(value).replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    icon: (key) => `<svg data-icon="${key}"></svg>`,
    rows: () => items,
    change: (view, chosenHere) => changes.push([view, chosenHere]),
    modal: (...args) => dialogs.push(args),
    rpc: (name, input) => {
      assert.equal(name, 'views')
      requests.push(input)
      return views(input)
    },
  })
  function click(viewAct, viewId) {
    const tab = { dataset: { viewId } }
    const button = {
      dataset: { viewAct },
      closest(selector) {
        if (selector === '[data-view-act]') return button
        if (selector === '.dv-row') return { querySelector: () => tab }
        return viewAct === 'edit' ? null : tab
      },
    }
    events.click({ target: button })
  }
  return { api, host, tabs, dialogs, changes, requests, click }
}

test('栏目导航和管理弹层转义业务字段，刷新与重置不回调也不发请求', async () => {
  const unsafe = '"><img src=x>'
  const views = createViews({ storage: new Map() })
  const [saved] = await views(save(unsafe, { node: unsafe, projectKey: 'a' }))
  const items = [{ projectKey: 'a', projectName: unsafe, node: unsafe }]
  const { api, tabs, dialogs, changes, requests, click } = mountViews(views, items)
  await api.init()
  assert.match(tabs.innerHTML, /dv-count">1</)
  api.manage()
  for (const html of [tabs.innerHTML, dialogs[0].join('')]) {
    assert.ok(!html.includes(unsafe))
    assert.match(html, /&lt;img/)
  }
  click('select', saved.id)
  assert.deepEqual(api.active(), saved)
  items.length = 0
  api.refresh()
  assert.match(tabs.innerHTML, /dv-count">0</)
  api.reset()
  assert.equal(api.active(), null)
  assert.deepEqual(changes, [[saved, true]])
  assert.equal(requests.length, 1)
})

test('左栏按钮有独立的选择、编辑入口，收起后仍可按图标与辅助名称识别', async () => {
  const views = createViews({ storage: new Map() })
  await views(save('甲', { type: 'issue', period: 'week' }))
  await views(save('乙', { agent: 'waiting' }))
  await views(save('丙', { projectKey: 'a' }))
  const { api, host, tabs, click, changes } = mountViews(views, [{ type: 'bug', due: '2030-01-02' }])
  await api.init()
  assert.match(host.innerHTML, /我的栏目[\s\S]*data-view-act="manage"[\s\S]*data-view-act="new"/)
  const rows = tabs.innerHTML.split('<div class="dv-row">').slice(1)
  const list = api.list()
  assert.equal(rows.length, 3)
  for (const [i, glyph] of ['bug', 'agent', 'workspace'].entries()) {
    const label = `${list[i].name} · 已加载 ${i === 0 ? 1 : 0} 条`
    assert.deepEqual(rows[i].match(/data-view-id="[^"]+"/g), [`data-view-id="${list[i].id}"`])
    assert.ok(rows[i].includes(`title="${label}"`))
    assert.ok(rows[i].includes(`aria-label="${label}"`))
    assert.ok(rows[i].includes(`data-icon="${glyph}"`))
    assert.match(rows[i], /draggable="true"[^>]*data-view-act="select"/)
    assert.match(rows[i], /class="dv-count">\d+<\/span>\s*<\/button>\s*<button[^>]*data-view-act="edit"/)
  }
  click('select', list[0].id)
  click('select', list[0].id)
  assert.equal(api.active(), null)
  assert.deepEqual(changes.at(-1), [null, true])
})

test('详情页可反复点选和编辑，栏目列表快照独立，其他面板修改或删除不触发主动切页', async () => {
  const views = createViews({ storage: new Map() })
  await views(save('甲'))
  const [first, second] = await views(save('乙', { node: '评审' }))
  const empty = { value: '' }
  const form = {
    elements: {
      namedItem: () => ({ value: second.name, focus() {} }),
      projectKey: empty, node: empty, type: empty, period: empty, agent: empty, star: { checked: false },
    },
    querySelector: () => ({}),
  }
  const { api, dialogs, changes, click } = mountViews(views, [], { querySelector: () => form })
  await api.init()
  const snapshot = api.list()
  snapshot.pop()
  snapshot[0].name = '临时'
  assert.deepEqual(names(api.list()), ['甲', '乙'])
  api.editActive()
  assert.equal(dialogs.at(-1)[0], '管理栏目')
  api.select(second.id)
  api.select(second.id)
  api.select('missing')
  assert.deepEqual(api.active(), second)
  api.editActive()
  assert.equal(dialogs.at(-1)[0], '编辑栏目')
  assert.match(dialogs.at(-1)[1], /value="乙"/)
  assert.match(dialogs.at(-1)[1], /value="评审" selected/)
  click('edit', first.id)
  assert.match(dialogs.at(-1)[1], /value="甲"/)
  assert.deepEqual(api.active(), second)
  const [, edited] = await views(save('新名称', { id: second.id }))
  await api.init()
  await views({ op: 'delete', id: second.id })
  await api.init()
  assert.equal(api.active(), null)
  assert.deepEqual(changes, [[second, true], [second, true], [edited, false], [null, false]])
})

test('项目按标识、空节点按状态、缺陷按类型识别，星标和 Agent 条件同时生效', () => {
  const item = {
    projectKey: 'a', projectName: '同名', status: '评审', type: 'issue', agentState: 'waiting', due: '2030-01-02',
  }
  const view = { projectKey: 'a', node: '评审', type: 'bug', star: true, agent: 'waiting', period: 'today' }
  const pinned = (row) => row === item
  assert.equal(matches(item, null), true)
  assert.equal(matches(item, view, pinned), true)
  assert.equal(matches(item, view, () => false), false)
  for (const other of [
    { projectKey: 'b' }, { node: '开发' }, { type: 'story', title: 'Bug' },
    { agentState: 'blocked' }, { due: '2030-01-03' },
  ]) assert.equal(matches({ ...item, ...other }, view, () => true), false)
  assert.equal(matches({ type: '需求' }, { type: 'story' }), true)
  assert.equal(matches({ type: '自定义' }, { type: '自定义' }), true)
  assert.equal(matches({}, { agent: 'none' }), true)
  assert.equal(matches({ agentState: 'unknown' }, { agent: 'none' }), false)
})

test('所有排期与 DeskPlanner 一致，跨周、排期变动和本地跨日均重新判断', () => {
  const items = [
    { start: '2029-12-30', due: '2030-01-10' }, { start: '2030-01-07' }, { due: '2030-01-01' },
    { due: '2030-01-02' }, { due: '2030-01-01', start: '2030-01-08' }, { due: '无效' }, {},
  ]
  for (const period of ['today', 'week', 'next', 'late', 'due', 'none']) {
    const expected = window.DeskPlanner.plan(items, { period }).items
    for (const item of items) assert.equal(matches(item, { period }), expected.includes(item))
  }
  const item = items[0]
  item.due = '2030-01-02'
  assert.equal(matches(item, { period: 'next' }), false)
  assert.equal(matches(item, { period: 'today' }), true)
  date = new Date(2030, 0, 3)
  assert.equal(matches(item, { period: 'late' }), true)
  assert.equal(matches(item, { period: 'today' }), false)
})
