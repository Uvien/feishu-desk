;(() => {
  'use strict'

  const weekdays = '一二三四五六日'
  const needsAction = (r) => r.state === 'waiting' || r.state === 'blocked'
  const titleOf = (item) => item.title || '未命名工作项'

  // 切页后首页仍在 DOM 中，复用待办页唯一的重试按钮，避免隐藏的入口截走操作。
  document.getElementById('overview').addEventListener('click', (event) => {
    if (!event.target.closest('.td-refresh')) return
    const refresh = document.querySelector('#rows [data-do="retry"]') || document.getElementById('sync')
    refresh.click()
  })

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
  function prioritize({ list, day, pinned, developing, latest }) {
    const { dayNumber, isBug } = window.DeskPlanner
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

  function render(ctx) {
    const {
      list, total, sync, error, records, problem, loading, day,
      icon, esc, button, badge, openButton, stage,
    } = ctx
    const { plan, dayNumber, dayParts } = window.DeskPlanner
    const today = dayParts(day)
    const tasks = prioritize(ctx)
    const week = plan(list, { period: 'week', today: day })
    const counts = {
      ...week.counts,
      // 周历的分类数只覆盖本周，首页快捷入口统计全部已加载待办。
      bug: tasks.filter((t) => t.bug).length,
      doing: tasks.filter((t) => t.doing).length,
      star: tasks.filter((t) => t.star).length,
    }
    const pending = records.filter(needsAction)
    const focus = pending[0] || (!tasks.length && (records.find((r) => r.state === 'working') || records[0]))
    const partial = Number.isSafeInteger(total) && total > list.length
    const loaded = partial ? '已加载 ' + list.length + ' / ' + total + ' 条' : ''
    const dateLabel = (n) => {
      const { year, month, date } = dayParts(n)
      return (year === today.year ? '' : year + '/') + month + '/' + date
    }
    const activityTime = (r) => {
      const stamp = Math.max(r.at, r.stateAt || 0)
      const d = dayNumber(new Date(stamp))
      if (d == null) return ''
      return (d === day ? '今天' : d === day - 1 ? '昨天' : dateLabel(d)) + ' ' + clock(stamp)
    }
    const info = (r, label, cls) => button('info:' + esc(r.uid), label, cls)
    const pin = (t, full = false) => {
      const label = t.star ? '取消星标' : '添加星标'
      return button(
        'pin:' + t.index,
        icon('star', 16) + (full ? label : ''),
        full ? 'td-link td-pin' : 'td-pin',
        `aria-pressed="${t.star}" title="${label}" aria-label="${label}，${esc(titleOf(t.item))}"`,
      )
    }

    /** 只有截止日期参与逾期判断，单独的开始日期始终标为开始。 */
    function schedule(t, full = false) {
      if (t.date == null) return '未排期'
      const { year, month, date, weekday } = dayParts(t.date)
      const at = t.time ? ' ' + t.time : ''
      const suffix = t.due == null ? '开始' : '到期'
      if (full)
        return (year === today.year ? '' : year + ' 年 ') +
          `${month} 月 ${date} 日 周${weekdays[weekday]}${at} ${suffix}`
      if (t.group === 'late') return '逾期 ' + (day - t.due) + ' 天'
      const label = t.date === day ? '今天' : t.date === day + 1 ? '明天' : dateLabel(t.date)
      return label + at + ' ' + suffix
    }

    /** 纸卡按待办页的周区间统计，跨日排期在每天留点，点击打开对应整周。 */
    function paper() {
      if (!counts.week && !counts.next) {
        const offset = focus ? 0 : 1
        const items = tasks.slice(offset, offset + 2).map((t) =>
          button('item:' + t.index,
            icon(t.bug ? 'bug' : 'task', 15) +
            `<span class="ellipsis">${esc(titleOf(t.item))}</span><small>${schedule(t)}</small>`,
            'td-slip'),
        ).join('')
        if (!items) return ''
        return `<div class="td-paper"><div class="td-paper-head">${icon('layers', 16)}${focus ? '待办清单' : '其他待办'}
          ${button('group:all', '查看全部 ' + icon('arrow', 14), 'td-link')}</div>${items}</div>`
      }
      const next = !counts.week
      const period = next ? 'next' : 'week'
      const { first, days } = next ? plan(list, { period, today: day }) : week
      const name = next ? '下周排期' : '本周排期'
      const calendar = days.map(({ value, count }, index) =>
        `<span class="td-day" ${value === day ? 'aria-current="date"' : ''}
          title="${dateLabel(value)} 周${weekdays[index]}，${count} 项排期">
          <span>${value === day ? '今' : weekdays[index]}</span><b>${dayParts(value).date}</b>
          <span class="td-dots">${'<i></i>'.repeat(Math.min(count, 3))}</span></span>`,
      ).join('')
      return button('group:' + period,
        `<span class="td-paper-head">${icon('week', 16)}${name} · ${counts[period]} 项
          <small>${dateLabel(first)} – ${dateLabel(first + 6)}</small>${icon('arrow', 15)}</span>
          <span class="td-days">${calendar}</span>`,
        'td-paper td-calendar', `aria-label="查看${name}，共 ${counts[period]} 项"`)
    }

    /** 只根据会话实况提示处理动作，不从执行结束推断需求已完成。 */
    function hero() {
      const task = tasks[0]
      if (!focus && !task) return ''
      let flag, detail, actions
      if (focus) {
        flag = `${badge(focus)} <span class="ellipsis">${esc(focus.agent)}</span>`
        const parts = [activityTime(focus), focus.workspaceName || '原工作区']
        if (!focus.available) parts.push('工作区不可用')
        else if (focus.state === 'waiting') parts.push('请核对 Agent 的请求')
        else if (focus.state === 'blocked') parts.push('请查看受阻原因')
        detail = esc(parts.filter(Boolean).join(' · '))
        actions = focus.available
          ? openButton({ ...focus, uid: esc(focus.uid) }) + info(focus, '查看会话 ' + icon('arrow', 15), 'td-link')
          : info(focus, '查看会话 ' + icon('arrow', 15), 'primary')
      } else {
        const labels = {
          today: '今日到期', late: schedule(task), active: '今日排期', due: '下一项到期',
          upcoming: '即将开始', started: '已开始', none: '未排期',
        }
        flag = icon(task.group === 'late' ? 'late' : 'today', 16) + labels[task.group]
        const project = esc(task.item.projectName || '飞书项目')
        detail = [task.date != null && schedule(task, true), project, stage(task.item.node || task.item.status)]
          .filter(Boolean).join(' · ')
        const type = task.bug ? 'bug' : 'task'
        actions = button('item:' + task.index, icon(type, 16) + '查看工作项', 'primary') +
          (task.record ? info(task.record, badge(task.record) + '查看会话 ' + icon('arrow', 15), 'td-link') : pin(task, true))
      }
      const item = focus || task.item
      const sheet = paper()
      return `<article class="td-hero">
        <div class="td-story">
          <div class="td-flag">${flag}<span class="td-id">#${esc(item.id)}</span></div>
          <h2 title="${esc(titleOf(item))}">${esc(titleOf(item))}</h2>
          <p>${detail}</p>
          <div class="td-actions">${actions}</div>
        </div>${sheet ? `<div class="td-art">${sheet}</div>` : ''}
      </article>`
    }

    /** 前三项固定，另外三个位置按优先级显示有结果的筛选。 */
    function filters() {
      const fixed = [['all', '全部待办'], ['bug', 'Bug'], ['today', '今日到期']]
      const extra = [
        ['late', '已逾期'], ['doing', '开发中'], ['star', '星标'],
        ['week', '本周排期'], ['next', '下周排期'], ['none', '未排期'],
      ].filter(([k]) => counts[k]).slice(0, 3)
      return [...fixed, ...extra].map(([k, label]) => {
        const count = counts[k] || (!error && !sync && list.length ? 0 : '')
        const glyph = k === 'bug' ? icon('bug', 15) : ''
        return button('group:' + k, glyph + label + (count === '' ? '' : `<b>${count}</b>`), 'td-filter')
      }).join('')
    }

    function row(t) {
      const { item, record, bug } = t
      const project = item.projectName || '飞书项目'
      const main = `<span class="td-type${bug ? ' td-bug' : ''}">${icon(bug ? 'bug' : 'task', 17)}</span>
        <span class="grow"><strong>${esc(titleOf(item))}</strong>
          <span class="td-meta"><span class="td-id">#${esc(item.id)}</span>
            <span class="ellipsis">${esc(project)}</span>${stage(item.node || item.status)}</span>
        </span>`
      return `<div class="td-row">
        ${button('item:' + t.index, main, 'td-main', `title="${esc(titleOf(item))} · ${esc(project)} · ${schedule(t, true)}"`)}
        ${record ? info(record, badge(record), 'td-session') : ''}
        <span class="td-date td-${t.group}" title="${schedule(t, true)}">${schedule(t)}</span>
        ${pin(t)}
      </div>`
    }

    function recent() {
      if (!records.length) {
        // 跨日工作可能优先于更早到期的需求，这里单独按截止时间列出。
        const soon = tasks.filter((t) => t.due != null && t.due > day).sort(byDate).slice(0, 3)
        if (!soon.length || (soon.length === 1 && soon[0] === tasks[0])) return ''
        return `<section class="td-panel">
          <div class="td-heading"><h3>近期到期</h3>${icon('calendar', 17)}</div>
          ${soon.map((t) => button('item:' + t.index,
            `<span class="td-type">${icon(t.bug ? 'bug' : 'task', 16)}</span>
            <span class="grow"><strong class="ellipsis">${esc(titleOf(t.item))}</strong>
              <span class="td-meta">${schedule(t)}<span class="td-id">#${esc(t.item.id)}</span></span>
            </span>${icon('arrow', 14)}`, 'td-recent')).join('')}
        </section>`
      }
      return `<section class="td-panel">
        <div class="td-heading"><h3>最近开发</h3>
          ${button('page:history', '全部 ' + icon('arrow', 14), 'td-link')}</div>
        ${records.slice(0, 3).map((r) => info(r,
          `<span class="td-type">${icon('agent', 17)}</span>
          <span class="grow"><strong class="ellipsis">${esc(titleOf(r))}</strong>
            <span class="td-meta"><span class="ellipsis">${esc(r.agent)}</span>${activityTime(r)}</span>
          </span>${icon('open', 14)}`, 'td-recent')).join('')}
      </section>`
    }

    /** 会话统计与 Agent 页范围相同；无派发时用实际排期提供入口。 */
    function activity() {
      if (!records.length && !tasks.length) return ''
      const groups = records.length ? [
        ['state:working', '执行中', records.filter((r) => r.state === 'working').length],
        ['state:attention', '待处理', pending.length],
        ['state:done', '本轮结束', records.filter((r) => r.state === 'done').length],
      ] : [
        ['group:week', '本周排期', counts.week],
        ['group:next', '下周排期', counts.next],
        ['group:none', '未排期', counts.none],
      ]
      const summary = groups.filter(([, , count]) => count).map(([cmd, label, count]) =>
        button(cmd, `<b>${count}</b><span>${label}</span>`, 'td-stat'),
      ).join('')
      return `<section class="td-panel td-activity">
        <div class="td-heading"><h3>${records.length ? 'Agent 动态' : '排期概览'}</h3>
          ${records.length ? button('page:agents', '全部 ' + icon('arrow', 14), 'td-link') : icon('pulse', 18)}</div>
        <div class="td-stats">${summary || (records.length
          ? button('page:agents', '查看 ' + records.length + ' 条状态未知的会话', 'td-link')
          : button('group:all', '查看 ' + list.length + ' 条待办', 'td-link'))}</div>
        ${button('page:weekly', icon('report', 16) + '整理本周总结' + icon('arrow', 15), 'td-weekly')}
      </section>`
    }

    /** 仅在同步结束且没有待办时引导；已有会话仍由主卡和侧栏展示。 */
    function guide() {
      const missing = /找不到\s*meegle|未安装\s*meegle|meegle\s*未安装/i.test(error)
      const login = /未登录|登录已?过期|meegle auth login/i.test(error)
      const setup = missing || login
      let title = '暂无待办'
      let hint = '在「我的待办」搜索框粘贴工作项链接，按回车即可打开。'
      if (missing) {
        title = '未找到 Meegle'
        hint = '打开环境检查，查看安装命令。在终端安装并登录后，刷新待办。'
      } else if (login) {
        title = '请登录飞书项目'
        hint = '在终端运行 meegle auth login，选择团队站点并登录，再刷新待办。'
      } else if (error) {
        title = /网络(?:连接)?(?:超时|异常|失败|中断|不可用)/.test(error) ? '网络连接异常' : '待办同步失败'
        hint = error
      }
      const retryFirst = error && !setup
      const refresh = `<button type="button" class="td-refresh ${retryFirst ? 'primary' : 'td-link'}">
        ${icon('sync', 15)}刷新待办</button>`
      const next = error
        ? button('diagnostics', icon('pulse', 16) + '环境检查', setup ? 'primary' : 'td-link')
        : button('group:all', icon('layers', 16) + '我的待办', 'primary')
      const tools = `<div class="td-art"><div class="td-paper">
        <div class="td-paper-head">${icon('workspace', 16)}<span>本机工具</span></div>
        ${button('page:weekly', icon('report', 16) + '写周报草稿' + icon('arrow', 14), 'td-slip')}
        ${button('manageViews', icon('filter', 16) + '管理栏目' + icon('arrow', 14), 'td-slip')}
      </div></div>`
      return `<section class="td-guide ${focus ? 'td-panel' : 'td-hero'}">
        <div class="td-story${error ? ' td-notice' : ''}">
          <div role="${error ? 'alert' : 'status'}">
            <div class="td-flag">${icon(error ? 'late' : 'check', 16)}飞书项目 · ${error ? '未同步' : '已同步'}</div>
            <h2>${title}</h2><p>${esc(hint)}</p>
          </div>
          <div class="td-actions">${retryFirst ? refresh + next : next + refresh}</div>
        </div>${focus ? '' : tools}
      </section>`
    }

    const showGuide = !list.length && !partial && !sync
    const status = showGuide ? '' : error ? '同步失败' : sync ? '正在同步…' : loaded
    const alert = error && !showGuide ? `<div class="td-notice" role="alert">${icon('late', 16)}
      <span>${esc(error)}</span>${button('diagnostics', '环境检查', 'secondary')}</div>` : ''
    const notice = problem || loading
      ? `<div class="td-message" role="status">${problem ? esc(problem) : '正在读取派发记录…'}
          ${problem ? button('page:agents', '查看会话 ' + icon('arrow', 14), 'td-link') : ''}</div>` : ''
    const side = recent() + notice + activity()
    return `<div class="td-home"><div class="td-page">
      <div class="td-head">
        <div><h1>今日工作台</h1>
          <p>${today.month} 月 ${today.date} 日，星期${weekdays[today.weekday]}${status ? ' · ' + status : ''}</p></div>
        ${button('new', icon('plus', 15) + '新建栏目', 'secondary')}
      </div>
      ${alert}${hero()}
      <div class="td-layout">
        ${showGuide ? guide() : `<section class="td-panel td-board" aria-label="优先待办">
          <div class="wb-summary td-filters" role="group" aria-label="筛选已加载的待办">${filters()}</div>
          ${tasks.slice(0, 8).map(row).join('')}
          ${!list.length && sync ? '<p class="td-message" role="status">正在读取飞书待办…</p>' : ''}
          ${tasks.length > 8 || partial ? button('group:all', '查看全部待办 ' + icon('arrow', 15), 'td-more') : ''}
        </section>`}
        ${side ? `<aside class="td-side">${side}</aside>` : ''}
      </div>
    </div></div>`
  }

  window.DeskToday = { render }
})()
