;(() => {
  'use strict'

  const { plan, dayNumber, isBug } = window.DeskPlanner
  const needs = (r) => ['waiting', 'blocked'].includes(r.state)
  /** 首页计数和待办筛选共用同一规则，待开发、研发验收等节点不计入。 */
  function developing(item) {
    if (item.agentState === 'working') return true
    return [item.node, item.status].some((name) => {
      const stage = String(name || '').trim()
      if (window.DeskPlanner.isDeveloping(stage)) return true
      if (/待|未开始|已完成|结束|验收|评审|回归|测试|取消|暂停|阻塞/.test(stage)) return false
      return /(?:开发|研发)(?:中|阶段)|实现中|(?:端|侧|程序)(?:开发|研发)$|^(?:研发|开发)$/.test(stage)
    })
  }
  /** 飞书既有纯日期也有秒、毫秒和带时区的时间。纯日期不补零点。 */
  function clock(value) {
    const text = String(value ?? '').trim()
    if (!text || /^\d{4}-\d\d-\d\d$/.test(text)) return ''
    const time = /^\d+$/.test(text)
      ? new Date(Number(text) * (text.length === 10 ? 1000 : 1))
      : new Date(text)
    if (!Number.isFinite(time.getTime())) return ''
    return String(time.getHours()).padStart(2, '0') + ':' + String(time.getMinutes()).padStart(2, '0')
  }

  /** 同一天按已知时刻升序排列，未标时间的排在当天最后。 */
  function byDate(a, b) {
    return a.date - b.date || (a.time || '24:00').localeCompare(b.time || '24:00')
  }

  /** 排序只作用于展示项，打开和星标仍指向同一条飞书节点。 */
  function prioritize({ list, day, pinned, latest }) {
    const tasks = list.map((item, index) => {
      const due = dayNumber(item.due)
      const start = dayNumber(item.start)
      const date = due ?? start
      const time = date == null ? '' : clock(due == null ? item.start : item.due)
      let group
      if (due === day) group = 'today'
      else if (due != null && due < day) group = 'late'
      else if (start === day || (start != null && start < day && due != null)) group = 'active'
      else if (due != null) group = 'due'
      else if (start != null) group = start > day ? 'upcoming' : 'started'
      else group = 'none'
      return {
        item, index, group, date, time, due,
        bug: isBug(item.type), star: pinned(item), doing: developing(item), record: latest(item),
      }
    })
    const order = ['today', 'late', 'active', 'due', 'upcoming', 'started', 'none']
    return tasks.sort((a, b) =>
      order.indexOf(a.group) - order.indexOf(b.group) ||
      byDate(a, b) ||
      Number(b.star) - Number(a.star) ||
      Number(b.doing) - Number(a.doing),
    )
  }

  /** 首屏只限制展示条数，分组总数、搜索和日期筛选基于全部已加载的节点。 */
  function groupTasks(tasks, collapsed, limit) {
    const groups = new Map()
    for (const task of tasks) {
      const key = ['today', 'late', 'none'].includes(task.group) ? task.group : 'scheduled'
      if (!groups.has(key)) groups.set(key, { key, count: 0, visible: [] })
      const group = groups.get(key)
      group.count++
      if (!collapsed.has(key) && limit > 0) {
        group.visible.push(task)
        limit--
      }
    }
    return [...groups.values()].filter(group => collapsed.has(group.key) || group.visible.length)
  }

  /** 只投影工作项与会话，不访问 DOM 或外部服务。周历和待办页共用排期区间。 */
  function project({ list, records, day, pinned, latest, period, selectedDay, collapsed = new Set() }) {
    const tasks = prioritize({ list, day, pinned, latest })
    const week = plan(list, { period: 'week', today: day })
    const counts = {
      ...week.counts,
      bug: tasks.filter(t => t.bug).length,
      doing: tasks.filter(t => t.doing).length,
      star: tasks.filter(t => t.star).length,
    }
    const activePeriod = period ?? (!counts.week && counts.next ? 'next' : 'week')
    const calendar = activePeriod === 'week' ? week : plan(list, { period: 'next', today: day })
    const selected = calendar.days.find(d => d.value === selectedDay)
    // 按节点本身匹配，避免同一工作项的不同节点被单号合并。
    let daily = null
    if (selected) {
      const matches = plan(list, { period: activePeriod, today: day, day: selected.value })
      const byItem = new Map(tasks.map(task => [task.item, task]))
      daily = matches.items.map(item => byItem.get(item))
    }
    const pending = records.filter(needs)
    const focus = pending[0] ?? (tasks.length ? null : records.find(r => r.state === 'working') ?? records[0])
    // 提到总览的节点只在常规分组里去重，保留同单其他节点、搜索结果和筛选总数。
    const featured = !focus && tasks.length > 1 ? tasks[0] : null
    const rest = featured ? tasks.slice(1) : tasks
    const groups = groupTasks(rest, collapsed, 8)
    const shown = new Set(groups.flatMap(group => group.visible))
    const soon = rest.filter(task => !shown.has(task) && task.due != null && task.due > day)
      .sort(byDate).slice(0, 3)
    const hasMore = groups.reduce((n, group) =>
      n + (collapsed.has(group.key) ? group.count : group.visible.length), 0) < rest.length
    return {
      tasks, focus, featured, counts, soon, groups, hasMore,
      calendar: { period: activePeriod, first: calendar.first, days: calendar.days, selected, daily },
      activity: {
        working: records.filter(r => r.state === 'working').length,
        attention: pending.length,
        done: records.filter(r => r.state === 'done').length,
      },
    }
  }

  window.DeskOverview = { project, needs, developing, clock }
})()
