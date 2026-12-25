;(() => {
  'use strict'

  const weekdays = '一二三四五六日'
  const { clock } = window.DeskOverview
  const titleOf = (item) => item.title || '未命名工作项'

  function render(ctx) {
    const {
      list, total, sync, error, records, problem, loading, day, query,
      icon, esc, button, badge, openButton, stage,
      tasks, counts, focus, featured, activity: stats, calendar, groups, soon, collapsed, hasMore,
    } = ctx
    const { dayNumber, dayParts } = window.DeskPlanner
    const today = dayParts(day)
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
    const info = (r, label, cls) => button('info:' + r.uid, label, cls)
    const pin = (t) => {
      const label = t.star ? '取消星标' : '添加星标'
      return button(
        'pin:' + t.index,
        icon('star', 16),
        'td-pin',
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

    /** 周期与日期各自可选，整周入口沿用待办页筛选。 */
    function calendarPanel() {
      if (!list.length) return ''
      const { first, days, period, selected } = calendar
      const name = period === 'week' ? '本周' : '下周'
      const switches = [['week', '本周'], ['next', '下周']].map(([key, label]) =>
        `<button data-overview="period" data-overview-value="${key}" aria-pressed="${period === key}">${label}</button>`).join('')
      const cells = days.map(({ value, count }, index) => {
        const label = dateLabel(value) + ' 周' + weekdays[index] + '，' + count + ' 项排期'
        return `<button class="td-day" data-overview="day" data-overview-value="${value}" data-period="${period}"
          ${value === day ? 'aria-current="date"' : ''} aria-pressed="${selected?.value === value}"
          title="${label}" aria-label="${label}">
          <span>${value === day ? '今' : weekdays[index]}</span><b>${dayParts(value).date}</b>
          <span class="td-dots" aria-hidden="true">${'<i></i>'.repeat(Math.min(count, 3))}</span>
        </button>`
      }).join('')
      return `<div class="td-week-head">
        <div class="td-switch" role="group" aria-label="切换排期周">${switches}</div>
        ${button('group:' + period, `<span>${dateLabel(first)} – ${dateLabel(first + 6)}</span>${counts[period]} 项 ${icon('arrow', 14)}`,
          'td-week-link', `aria-label="查看${name}全部排期，共 ${counts[period]} 项"`)}
      </div><div class="td-days" role="group" aria-label="${name}排期">${cells}</div>`
    }

    /** 优先展示等待用户处理的会话，其余情况下直接提供当前重点任务的入口。 */
    function spotlight() {
      if (calendar.selected) {
        const { value, count } = calendar.selected
        return `<div class="td-flag">${icon('calendar', 16)}按排期查看</div>
          <h2>${dateLabel(value)} 周${weekdays[dayParts(value).weekday]} · ${count} 项</h2>
          <p>包含跨天任务，按截止日期排序</p>
          <div class="td-actions"><button class="td-reset" data-overview="reset">${icon('back', 14)}返回今日总览</button></div>`
      }
      if (focus) {
        const parts = [activityTime(focus), focus.workspaceName || '原工作区']
        if (!focus.available) parts.push('工作区不可用')
        return `<div class="td-flag">${badge(focus)}<span class="ellipsis">${esc(focus.agent)}</span>
            <span class="td-id" title="#${esc(focus.id)}">#${esc(focus.id)}</span></div>
          <h2 title="${esc(titleOf(focus))}">${esc(titleOf(focus))}</h2>
          <p>${esc(parts.filter(Boolean).join(' · '))}</p>
          <div class="td-actions">${focus.available ? openButton(focus) : ''}
            ${info(focus, '查看会话 ' + icon('arrow', 14), focus.available ? 'td-link' : 'primary')}</div>`
      }
      if (!featured) {
        if (!tasks.length) return ''
        return `<div class="td-flag">${icon('week', 16)}排期概览</div>
          <h2>${counts.week} 项本周排期</h2>
          <p>下周排期 ${counts.next} 项 · 未排期 ${counts.none} 项</p>`
      }
      const task = featured
      const { item, index, group } = task
      const label = { today: '今日到期', late: '已逾期', active: '今日排期', due: '下一项到期',
        upcoming: '即将开始', started: '已开始', none: '未排期' }[group]
      const details = [item.projectName, item.node || item.status,
        group === 'today' ? task.time : task.date != null && schedule(task)]
      return `<div class="td-flag">${icon(task.bug ? 'bug' : 'today', 16)}${label}
          <span class="td-id" title="#${esc(item.id)}">#${esc(item.id)}</span></div>
        <h2 title="${esc(titleOf(item))}">${esc(titleOf(item))}</h2>
        <p>${esc(details.filter(Boolean).join(' · '))}</p>
        <div class="td-actions">
          <button class="primary" data-do="handoff" data-index="${index}">${icon('flight', 16)}交给 Agent</button>
          ${button('item:' + index, '查看详情 ' + icon('arrow', 14), 'td-link')}
          ${pin(task)}
        </div>`
    }

    /** 前三项固定，另外三个位置按优先级显示有结果的筛选。 */
    function filters() {
      const fixed = [['all', '全部'], ['bug', 'Bug'], ['today', '今日到期']]
      const extra = [
        ['late', '已逾期'], ['doing', '开发中'], ['star', '星标'],
        ['week', '本周排期'], ['next', '下周排期'], ['none', '未排期'],
      ].filter(([k]) => counts[k]).slice(0, 3)
      function filter([k, label]) {
        const count = counts[k] || (!error && !sync && list.length ? 0 : '')
        const glyph = k === 'bug' ? icon('bug', 14) : ''
        return button('group:' + k, glyph + label + (count === '' ? '' : `<b>${count}</b>`), 'td-filter')
      }
      const more = extra.length ? `<button id="moreFilters" type="button" aria-label="更多筛选" title="更多筛选"
        aria-controls="extraFilters" aria-expanded="false">${icon('filter', 16)}</button>
        <div id="extraFilters">${extra.map(filter).join('')}</div>` : ''
      return fixed.map(filter).join('') + more
    }

    /** 窄栏仅压缩时间的展示，完整日期仍可通过提示文字核对。 */
    function dateText(t) {
      const label = schedule(t)
      if (t.date == null || t.group === 'late') return label
      let short = dateLabel(t.date) + (t.due == null ? ' 开始' : ' 到期')
      if (t.group === 'today') short = t.time ? (query || calendar.selected ? '今天 ' : '') + t.time : '今日到期'
      return `<span class="td-long-date">${label}</span><span class="td-short-date">${short}</span>`
    }

    function row(t) {
      const { item, record, bug } = t
      const project = item.projectName || '飞书项目'
      const main = `<span class="td-type${bug ? ' td-bug' : ''}">${icon(bug ? 'bug' : 'task', 17)}</span>
        <span class="grow"><strong>${esc(titleOf(item))}</strong>
          <span class="td-meta"><span class="td-id">#${esc(item.id)}</span>
            <span class="ellipsis td-project">${esc(project)}</span>${stage(item.node || item.status)}</span>
        </span>`
      return `<div class="td-row">
        ${button('item:' + t.index, main, 'td-main', `title="${esc(titleOf(item))} · ${esc(project)} · ${schedule(t, true)}"`)}
        ${record ? info(record, badge(record), 'td-session') : ''}
        <span class="td-date td-${t.group}" title="${schedule(t, true)}">${t.date == null ? '' : icon('clock', 13)}${dateText(t)}</span>
        ${pin(t)}
        <button class="quick-handoff" data-do="handoff" data-index="${t.index}"
          aria-label="交给 Agent · #${esc(item.id)}" title="交给 Agent">${icon('flight', 15)}交给 Agent</button>
      </div>`
    }

    function recent() {
      if (!records.length) {
        // 跨日工作可能优先于更早到期的需求，这里单独按截止时间列出。
        if (!soon.length) return ''
        return `<section class="td-panel">
          <div class="td-heading"><h3>近期到期</h3>${icon('calendar', 17)}</div>
          ${soon.map((t) => button('item:' + t.index,
            `<span class="td-type">${icon(t.bug ? 'bug' : 'task', 16)}</span>
            <span class="grow"><strong class="ellipsis">${esc(titleOf(t.item))}</strong>
              <span class="td-meta">${schedule(t)}<span class="td-id">#${esc(t.item.id)}</span></span>
            </span>${icon('arrow', 14)}`, 'td-recent')).join('')}
        </section>`
      }
      const recentRecords = records.length > 1 ? records.filter(r => r !== focus) : records
      return `<section class="td-panel">
        <div class="td-heading"><h3>最近开发</h3>
          ${button('page:history', '全部 ' + icon('arrow', 14), 'td-link')}</div>
        ${recentRecords.slice(0, 3).map((r) => info(r,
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
        ['state:working', '执行中', stats.working],
        ['state:attention', '待处理', stats.attention],
        ['state:done', '本轮结束', stats.done],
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
      let hint = '在上方粘贴工作项链接，按回车即可打开。'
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
    function searchResults() {
      const { detailLink, findTasks } = window.DeskFinder
      const link = detailLink.exec(query)
      if (link) return `<section class="td-panel td-board">
        <div class="td-row td-url">
          <button class="td-main" data-do="todayLink">
            ${icon('open', 16)}<span class="grow"><strong>打开工作项 #${esc(link[2])}</strong>
            <small class="ellipsis">${esc(link[1])}</small></span>
          </button>
          <button class="quick-handoff" data-do="todayAgent">${icon('flight', 15)}交给 Agent</button>
        </div></section>`
      if (/^https?:\/\//i.test(query))
        return '<p class="td-message" role="status">请粘贴飞书项目工作项的 HTTPS 详情链接。</p>'
      const hits = findTasks(tasks, query)
      const label = hits.length ? `找到 ${hits.length} 条待办` : '已加载的待办中没有匹配项'
      return `${alert}<section class="td-panel td-board">
        <div class="td-results" role="status">${label}<span>Enter 查看 · ${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} ↵ 交给 Agent</span></div>
        ${hits.map(row).join('')}
        ${partial ? button('loadMore', '加载更多待办', 'td-more') : ''}
      </section>`
    }

    const date = `${today.month} 月 ${today.date} 日  星期${weekdays[today.weekday]}${status ? ' · ' + status : ''}`
    if (query) return { date, spotlight: '', calendar: '', body: searchResults() }

    const labels = { today: '今日到期', late: '已逾期', none: '未排期', scheduled: '其他排期' }
    const board = groups.map(({ key, count, visible }) => {
      const glyph = { today: 'today', late: 'late', scheduled: 'calendar', none: 'layers' }[key]
      const folded = collapsed.has(key)
      return `<section class="td-group" data-period="${key}">
        <h2><button data-overview="collapse" data-overview-value="${key}" aria-expanded="${!folded}" aria-controls="tasks-${key}">
          ${icon(glyph, 16)}${labels[key]} <small>${count}</small>${icon('down', 14)}</button></h2>
        <div id="tasks-${key}" ${folded ? 'hidden' : ''}>${visible.map(row).join('')}</div>
      </section>`
    }).join('')
    const side = (calendar.daily ? '' : recent()) + notice + activity()
    const daily = calendar.daily
    const tasksBody = daily ? daily.map(row).join('') ||
      '<p class="td-message" role="status">已加载的待办中，这天没有排期。</p>' :
      `<div class="wb-summary td-filters" role="group" aria-label="筛选已加载的待办">${filters()}</div>
        ${board}
        ${!list.length && sync ? '<p class="td-message" role="status">正在读取飞书待办…</p>' : ''}
        ${hasMore || partial ? button('group:all', '查看全部待办 ' + icon('arrow', 15), 'td-more') : ''}`
    const body = `${alert}<div class="td-layout">
      ${showGuide ? guide() : `<section class="td-board${daily ? ' td-panel' : ''}" aria-label="${daily ? '当日排期' : '优先待办'}">
        ${tasksBody}${daily && partial ? button('loadMore', '加载更多待办', 'td-more') : ''}
      </section>`}
      ${side ? `<aside class="td-side">${side}</aside>` : ''}
    </div>`
    return { date, spotlight: spotlight(), calendar: calendarPanel(), body }
  }

  window.DeskToday = { render }
})()
