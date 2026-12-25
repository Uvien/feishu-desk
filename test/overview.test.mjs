import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

const window = {}
for (const name of ['planner', 'overview']) {
  runInNewContext(await readFile(new URL('../ui/' + name + '.js', import.meta.url), 'utf8'), { window, Date })
}
const { dayNumber } = window.DeskPlanner
const day = dayNumber('2026-12-31')
const project = (list, options) => window.DeskOverview.project({
  list, records: [], day, pinned: () => false, latest: () => null, ...options,
})

test('同一单号的不同节点按各自排期匹配，跨年和纯开始日期与待办页一致', () => {
  const items = [
    { id: '101', node: '开发', start: '2026-12-30', due: '2027-01-05' },
    { id: '101', node: '验收', due: '2027-01-06' },
    { id: '102', start: '2026-12-31' },
    { id: '103', due: '2026-12-31' },
    { id: '104', type: 'bug' },
  ]
  const { calendar, counts } = project(items, { selectedDay: day })
  assert.equal(counts.today, 1)
  assert.equal(counts.bug, 1)
  assert.equal(calendar.selected.count, 3)
  assert.deepEqual(Array.from(calendar.daily, t => t.index), [3, 0, 2])
  for (const period of ['week', 'next']) {
    for (const { value, count } of project(items, { period }).calendar.days) {
      const { daily } = project(items, { period, selectedDay: value }).calendar
      const expected = window.DeskPlanner.plan(items, { period, today: day, day: value })
      assert.equal(daily.length, count)
      assert.deepEqual(Array.from(daily, t => t.item), Array.from(expected.items))
    }
  }
  assert.equal(project(items, { period: 'next', selectedDay: day }).calendar.daily, null)
})

test('本周没有排期时默认展示下周，手选空白日仍保留零结果', () => {
  const list = [{ due: '2027-01-04' }]
  assert.equal(project(list).calendar.period, 'next')
  const chosen = project(list, { period: 'week', selectedDay: day })
  assert.equal(chosen.calendar.period, 'week')
  assert.equal(chosen.calendar.daily.length, 0)
})

test('折叠为其他分组释放首屏空间，不影响总数、日期筛选和原始节点位置', () => {
  const list = [...Array.from({ length: 10 }, (_, id) => ({ id, due: '2026-12-31' })), { id: 'extra' }]
  const initial = project(list)
  assert.equal(initial.groups[0].visible.length, 8)
  assert.equal(initial.hasMore, true)
  const next = project(list, { collapsed: new Set(['today']), selectedDay: day })
  assert.equal(next.groups[0].count, 9)
  assert.equal(next.counts.today, 10)
  assert.equal(next.groups[0].visible.length, 0)
  assert.equal(next.groups[1].visible[0].index, 10)
  assert.equal(next.hasMore, false)
  assert.equal(next.calendar.daily.length, 10)
})

test('优先处理等待或受阻的会话，本轮结束不改变工作项排期', () => {
  const list = [{ id: '1', due: '2026-12-30' }]
  const records = [{ state: 'done' }, { state: 'blocked' }, { state: 'working' }]
  const result = project(list, { records })
  assert.equal(result.focus, records[1])
  assert.equal(result.activity.attention, 1)
  assert.equal(result.counts.late, 1)
  assert.equal(project(list, { records: [records[0]] }).focus, null)
  assert.equal(project([], { records: records.slice(2) }).focus, records[2])
})

test('总览置顶一个节点后，同单其他节点仍可操作，全部计数与选日不变', () => {
  const list = [
    { id: '9', node: '节点甲', due: '2027-01-01' },
    { id: '9', node: '节点乙', due: '2026-12-31' },
  ]
  const view = project(list, { selectedDay: day })
  assert.equal(view.featured.item, list[1])
  assert.equal(view.featured.index, 1)
  assert.equal(view.groups.length, 1)
  assert.equal(view.groups[0].visible[0].item, list[0])
  assert.equal(view.counts.all, 2)
  assert.equal(view.calendar.daily[0].item, list[1])
  assert.equal(view.tasks.length, 2)
  const attention = project(list, { records: [{ state: 'waiting' }] })
  assert.equal(attention.featured, null)
  assert.equal(attention.groups.length, 2)
})
