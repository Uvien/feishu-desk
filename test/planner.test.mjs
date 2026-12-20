import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

const window = {}
runInNewContext(await readFile(new URL('../ui/planner.js', import.meta.url), 'utf8'), { window, Date })
const { dayNumber, dayParts, isBug, plan } = window.DeskPlanner
const today = dayNumber('2026-12-31')
const rows = [
  { id: 1, type: 'story', start: '2026-12-29', due: '2027-01-06' },
  { id: 2, type: 'issue', due: '2026-12-31' },
  { id: 3, type: 'bug', due: '2026-12-30' },
  { id: 4, type: 'story', due: '2027-01-03' },
  { id: 5, type: 'task', start: '2027-01-04' },
  { id: 6, type: 'story', title: '修复 Bug' },
  { id: 7, type: 'story', due: '2026-12-27' },
]
const view = (opts) => plan(rows, { today, pinned: (r) => r.id === 2, ...opts })
const ids = (opts) => Array.from(view(opts).items, (r) => r.id)

test('日期字符串、秒、毫秒和本地日历都落在正确日期', () => {
  const ts = new Date(2026, 11, 31, 23, 59, 59).getTime()
  for (const input of [ts, String(ts), ts / 1000, new Date(ts), new Date(ts).toISOString()])
    assert.equal(dayNumber(input), today)
  for (const input of [undefined, null, '2026-02-29', '2027-13-20', 'invalid', 0, ''])
    assert.equal(dayNumber(input), null)
  assert.equal(dayNumber('2028-02-29') + 1, dayNumber('2028-03-01'))
})
test('只按类型识别缺陷，标题中的 Bug 不改变分类', () => {
  for (const type of ['Bug', 'issue', 'bug_fix', '缺陷', 'defect']) assert.equal(isBug(type), true)
  for (const type of ['debug', 'story', 'task', '问题分析']) assert.equal(isBug(type), false)
  assert.deepEqual(ids({ scope: 'bug' }), [2, 3])
})
test('今日到期只看截止日，已逾期从昨天开始，未排期单独统计', () => {
  assert.deepEqual(ids({ period: 'today' }), [2])
  assert.deepEqual(ids({ period: 'late' }), [7, 3])
  assert.deepEqual(ids({ period: 'none' }), [6])
  assert.deepEqual(ids({ period: 'due' }), [1, 2, 3, 4, 5, 7])
})
test('跨年周以周一开始，重叠排期只计一次，跨周任务两周均可见', () => {
  const week = view({ period: 'week' })
  assert.equal(week.first, dayNumber('2026-12-28'))
  assert.equal(week.days.length, 7)
  assert.equal(dayParts(week.first + 6).weekday, 6)
  assert.deepEqual(ids({ period: 'week' }), [3, 2, 4, 1])
  assert.deepEqual(ids({ period: 'next' }), [1, 5])
  assert.deepEqual(ids({ period: 'week', day: today }), [2, 1])
  assert.equal(week.days[3].count, 2)
})
test('周日、周一、夏令时切换仍可稳定划分周范围', () => {
  const sun = dayNumber('2026-03-08')
  assert.equal(view({ today: sun }).first, sun - 6)
  assert.equal(view({ today: sun + 1 }).first, sun + 1)
  assert.equal(view({ today: dayNumber('2026-11-01') }).days[6].value, dayNumber('2026-11-01'))
})
test('时间与分类相互约束，可切换其他条件，分组数不受当前组内选项遮蔽', () => {
  const result = view({ period: 'today', scope: 'bug' })
  assert.deepEqual(ids({ period: 'today', scope: 'bug' }), [2])
  assert.equal(result.counts.bug, 1)
  assert.equal(result.counts.star, 1)
  assert.equal(result.counts.late, 1)
  assert.equal(result.counts.week, 2)
  assert.equal(result.counts.all, rows.length)
  assert.equal(view({ scope: 'star', period: 'week' }).counts.week, 1)
})
test('无排期和缺失截止日不排在有日期的任务前，也不计入今日', () => {
  assert.deepEqual(ids({ sort: 'soon' }), [7, 3, 2, 4, 1, 5, 6])
  assert.deepEqual(ids({ sort: 'later' }), [1, 4, 2, 3, 7, 5, 6])
  assert.equal(view({ today: dayNumber('2027-01-04') }).counts.today, 0)
})

test('自定义分类按完整名称匹配，支持重置并保留默认类型', () => {
  const { configure, isDeveloping } = window.DeskPlanner
  configure({ developing:['In Progress'], bugs:['Incident'] })
  assert.equal(isDeveloping(' IN PROGRESS '),true)
  assert.equal(isDeveloping('Not In Progress'),false)
  assert.equal(isBug('incident'),true)
  assert.equal(isBug('bug'),true)
  configure()
  assert.equal(isBug('incident'),false)
})
