;(() => {
  'use strict'

  // 飞书日历字段按本地日期解释；转为连续日序数，跨时区、夏令时都按日历日比较。
  const dayMs = 86400000
  function dayNumber(value) {
    if (value instanceof Date) {
      if (!Number.isFinite(value.getTime())) return null
      return Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()) / dayMs
    }
    const text = String(value ?? '').trim()
    const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text)
    if (match) {
      const millis = Date.UTC(+match[1], +match[2] - 1, +match[3])
      return new Date(millis).toISOString().slice(0, 10) === text ? millis / dayMs : null
    }
    if (/^\d{10}$|^\d{13}$/.test(text) && Number(text) > 0) {
      return dayNumber(new Date(Number(text) * (text.length === 10 ? 1000 : 1)))
    }
    if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(text) && dayNumber(text.slice(0, 10)) != null) {
      const stamp = Date.parse(text)
      if (Number.isFinite(stamp)) return dayNumber(new Date(stamp))
    }
    return null
  }
  function dayParts(day) {
    const d = new Date(day * dayMs)
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      date: d.getUTCDate(),
      weekday: (d.getUTCDay() + 6) % 7,
    }
  }
  let stages = new Set(), bugTypes = new Set()
  const normalized = value => String(value ?? '').trim().toLowerCase()
  function configure({ developing = [], bugs = [] } = {}) {
    stages = new Set(developing.map(normalized))
    bugTypes = new Set(bugs.map(normalized))
  }
  function isDeveloping(value) {
    return stages.has(normalized(value))
  }
  function isBug(type) {
    if (bugTypes.has(normalized(type))) return true
    return /^(?:bug|issue|defect|故障)(?:$|[_\s-])|缺陷/i.test(String(type ?? '').trim())
  }
  function span(item) {
    const end = dayNumber(item.due),
      start = dayNumber(item.start)
    return { start: start == null || (end != null && start > end) ? end : start, end: end ?? start, due: end }
  }
  function inRange(dates, from, to = from) {
    return dates.start != null && dates.start <= to && dates.end >= from
  }

  /** 两组快捷数量分别应用对方的条件。点另一个日期时直接切换，不产生“今天且逾期”。 */
  function plan(
    rows,
    {
      scope = 'all',
      period = '',
      day = null,
      sort = 'default',
      pinned = () => false,
      today = dayNumber(new Date()),
    } = {},
  ) {
    const monday = today - dayParts(today).weekday
    const first = monday + (period === 'next' ? 7 : 0)
    const days = Array.from({ length: 7 }, (_, n) => ({ value: n + first, count: 0 }))
    const counts = { all: rows.length, bug: 0, star: 0, today: 0, late: 0, week: 0, next: 0, due: 0, none: 0 }
    const filtered = []
    for (const item of rows) {
      const bug = isBug(item.type),
        star = pinned(item),
        dates = span(item)
      const scopeMatch = scope === 'bug' ? bug : scope === 'star' ? star : true
      const time = {
        today: dates.due === today,
        late: dates.due != null && dates.due < today,
        week: inRange(dates, monday, monday + 6),
        next: inRange(dates, monday + 7, monday + 13),
        due: dates.start != null,
        none: dates.start == null,
      }
      const byDay = period === 'week' || period === 'next'
      const timeMatch = (!period || time[period]) && (!byDay || day == null || inRange(dates, day))
      if (timeMatch) {
        if (bug) counts.bug++
        if (star) counts.star++
      }
      if (!scopeMatch) continue
      for (const k of Object.keys(time)) if (time[k]) counts[k]++
      if (byDay && time[period]) {
        for (const d of days) if (inRange(dates, d.value)) d.count++
      }
      if (timeMatch) filtered.push({ item, due: dates.due, star })
    }
    const order = sort === 'default' && ['week', 'next', 'late'].includes(period) ? 'soon' : sort
    if (order === 'star') filtered.sort((a, b) => Number(b.star) - Number(a.star))
    if (order === 'soon' || order === 'later')
      filtered.sort((a, b) => {
        if (a.due == null || b.due == null) return Number(a.due == null) - Number(b.due == null)
        return order === 'soon' ? a.due - b.due : b.due - a.due
      })
    return { items: filtered.map((x) => x.item), counts, days, today, first }
  }
  window.DeskPlanner = { configure, isDeveloping, dayNumber, dayParts, isBug, plan }
})()
