;(() => {
  'use strict'
  const $ = (id) => document.getElementById(id)
  const drawer = $('drawer')
  const demo = document.documentElement.dataset.preview === 'true'
  const mobile = matchMedia('(max-width:735px)')
  const icons = {
    flight: 'm21 3-7 18-4-8-8-4 19-6ZM10 13 21 3',
    clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
    panel:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm5 0v16',
    list:'M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2',
    week: 'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h.1m3.9 0h.1m3.9 0h.1M8 17h.1m3.9 0h.1',
    today:
      'M5 4.5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-12a2 2 0 0 1 2-2ZM3 9h18M8 2v5m8-5v5M9 15l2 2 4-4',
    late: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 7v6m0 3v.2',
    filter: 'M3 5h18M6 12h12m-9 7h6',
    history: 'M3 4v5h5M3.5 9a9 9 0 1 1 1 8M12 7v6l4 2',
    plus: 'M5 12h14M12 5v14',
    pause: 'M9 6v12m6-12v12',
    report: 'M5 3h10l4 4v14H5zM8 10h5m-5 4h8m-8 4h5',
    help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 5 2l-2 2v1m0 3v.2',
    pulse: 'M2 12h5l3-8 4 16 3-8h5',
    keyboard: 'M2 5h20v14H2z M5 9h.3m3 0h.3m3 0h.3m3 0h.3m3 0h.3M5 12h.3m3 0h.3m3 0h.3m3 0h.3m3 0h.3M8 15h8',
    star: 'm12 3 2.9 5.9 6.6 1-4.8 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5-4.8-4.6 6.6-1z',
    down: 'm6 9 6 6 6-6',
    up: 'm6 15 6-6 6 6',
    calendar: 'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h3',
    route:
      'M6 8v8m0-8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5zm0 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5zm0-5q12-1 12-8m0 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5z',
    edit: 'M14 6l4 4m-15 11 1-5L17 3l4 4L8 20z',
    layers: 'm12 3 10 5-10 5-10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
    sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
    moon: 'M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10z',
    copy: 'M8 8h12v13H8zM4 16H3V3h12v1',
    send: 'm3 4 18 8-18 8 3-8zM6 12h15',
    sync: 'M20 10A8 8 0 0 0 6 6L3 9m0-6v6h6M4 14a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
    settings: 'M4 7h10m4 0h2M4 17h2m4 0h10M14 5v4h4V5zM6 15v4h4v-4z',
    search: 'M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 5 5',
    close: 'm6 6 12 12M6 18 18 6',
    back: 'm14 6-6 6 6 6',
    task: 'm12 3 9 9-9 9-9-9zM9 12l2 2 4-4',
    bug: 'M8 7h8l2 3v6a6 6 0 0 1-12 0v-6zM8 7l-2-3m10 3 2-3M3 10h3m12 0h3M3 15h3m12 0h3m-9-2v8',
    code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
    file: 'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h5',
    workspace: 'M3 6h7l2 2h9v12H3zM3 11h18',
    open: 'M14 4h6v6M20 4 10 14m0-9H4v15h15v-6',
    arrow: 'M4 12h15m-5-5 5 5-5 5',
    check: 'm4 12 5 5L20 6',
    agent:
      'M6 8h12a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3ZM12 8V4m-2 0h4M9 12v3m6-3v3',
  }
  const icon = (id, size = 17) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[id]}"/></svg>`
  // 描述、文档、模板和项目名称都作为不可信纯文本显示。
  const esc = (v) =>
    String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  const option = (v, s, active = false) =>
    `<option value="${esc(v)}" ${active ? 'selected' : ''}>${esc(s)}</option>`
  const blank = (title, note = '', retry = false) =>
    `<div class="blank">${icon('workspace', 30)}<strong>${esc(title)}</strong>${esc(note)}${retry ? '<div><button class="secondary" data-do="retry">重新加载</button></div>' : ''}</div>`
  const compose = window.DeskCompose,
    reader = window.DeskReader
  let scope = 'all',
    stars = new Set(),
    visible = [],
    listError = '',
    syncAt = '',
    activeRequest = 0,
    restoring = null
  let rows = [],
    page = 0,
    more = false,
    total = 0,
    selected = null,
    data = null,
    docs = [],
    clock = 0,
    loading = false
  let timer, handoff, bindingVersion, openingLink = false
  async function rpc(name, input = {}) {
    if (demo) return window.offlineDesk.request(name, input)
    let reply
    try {
      reply = await window.orca.plugin.request('desk.' + name, input, { timeoutMs: 90000 })
    } catch {
      throw new Error(
        name === 'launch'
            ? '启动结果未知，请先到「最近开发」核对目标工作区，避免重复派发。'
          : '无法连接插件服务，请检查 Orca 插件状态或重新打开面板。',
      )
    }
    if (name === 'rules' && reply?.surface) $('openDeskTab').hidden = reply.surface === 'editor'
    if (!reply?.ok) throw new Error(reply?.error || '请求未完成。')
    return reply.data
  }
  function notice(msg) {
    if (drawer.open && $('msg')) {
      $('msg').textContent = msg
      $('msg').scrollIntoView({ block: 'nearest' })
      return
    }
    clearTimeout(timer)
    $('toast').textContent = msg
    $('toast').hidden = false
    timer = setTimeout(() => ($('toast').hidden = true), 4200)
  }
  function modal(title, body, commands = '', subtitle = '', kind = '') {
    activeRequest++
    if (!drawer.open) restoring = document.activeElement
    drawer.dataset.kind = kind
    drawer.innerHTML = `<div class="dialogtop"><div class="grow"><h3 id="modalLabel">${esc(title)}</h3>${subtitle ? '<div title="' + esc(subtitle) + '" class="hint ellipsis">' + esc(subtitle) + '</div>' : ''}</div>
    <button class="symbol" data-do="close" aria-label="关闭" title="关闭 (Esc)">${icon('close')}</button></div>
    <div class="scroll">${body}<div id="msg" role="alert" class="hint err"></div></div>${commands ? '<div class="foot">' + commands + '</div>' : ''}`
    if (!drawer.open) drawer.showModal()
  }
  function help() {
    const rows = [
      ['⌘ / Ctrl + K', '查找工作项、分支、栏目和页面'],
      ['/', '搜索标题、单号或粘贴工作项链接'],
      ['↑  ↓', '在列表中移动焦点'],
      ['Enter', '打开当前待办或输入的链接'],
      ['⌘ / Ctrl + Enter', '从工作项进入 Agent 配置，再按一次预览任务。启动需单独确认'],
      ['J  K', '下一项、上一项'],
      ['S', '切换所选工作项的星标'],
      ['Esc', '关闭弹窗、清除搜索或返回列表'],
    ]
    modal(
      '快捷键与帮助',
      `<div class="keys">${rows.map(([k, v]) => `<div><kbd>${k}</kbd>${v}</div>`).join('')}</div>
 <p class="hint">快捷键在需求台有焦点时生效。窄侧栏可用左上角返回，宽屏可同时查看待办和需求。</p><p class="hint">在右侧栏点击「打开主标签」可使用宽屏视图。首次打开时 Orca 可能显示单独的启动文件夹。星标仅保存在本机。</p><p class="hint">Bug 与星标可以叠加时间筛选。今日到期看截止日期，本周任务包含周一到周日间有排期的待办，选中日期可进一步查看。点击已选条件取消，点击全部清除快捷筛选。</p>`,
      '',
      '飞书需求台   /   ' + $('deskVersion').textContent + '   ·   Uvien',
      'help',
    )
  }
  async function external(url, fromDescription = false) {
    if (demo) return notice('演示数据没有外部链接。')
    const parsed = URL.parse(url)
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password ||
        (!fromDescription && !/(^|\.)(feishu\.cn|meegle\.com|larksuite\.com|larkoffice\.com)$/i.test(parsed.host)))
      return notice('不支持这个地址。')
    if (!window.orca.shell?.openExternal) return notice('请在 Orca 桌面端打开链接。')
    try {
      const result = await window.orca.shell.openExternal(url)
      if (!result?.opened && result?.reason !== 'cancelled') notice('链接未打开，可稍后重试。')
    } catch {
      notice('未能打开链接，请重试。')
    }
  }
  const key = (i) => i.projectKey + ':' + i.id
  const pinned = (i) => stars.has(key(i))
  const isLink = () => /^https:\/\//i.test($('query').value.trim())
  let workbench,
    views,
    doing = false
  const currentlyReading = () =>
    workbench?.active() === 'inbox' && (!mobile.matches || document.body.classList.contains('reading'))

  const { dayNumber, dayParts, isBug, plan } = window.DeskPlanner
  const periods = {
    today: '今日到期',
    week: '本周任务',
    late: '已逾期',
    next: '下周任务',
    due: '有排期',
    none: '未排期',
  }
  const scopes = { all: '全部', star: '星标', bug: 'Bug' }
  const names = '一二三四五六日'
  let period = '',
    day = null,
    today = dayNumber(new Date())

  function typeLabel(t) {
    if (isBug(t)) return '缺陷'
    if (/story|需求/i.test(t)) return '需求'
    if (/task/i.test(t)) return '任务'
    return !t || /^[a-z\d_-]{8,}$/i.test(t) ? '工作项' : t
  }
  function typeBadge(type, size) {
    const label = typeLabel(type)
    const bug = label === '缺陷'
    return `<span class="kind ${bug ? 'issue' : ''}">${icon(bug ? 'bug' : 'task', size)}${esc(label)}</span>`
  }
  /** 按团队配置匹配类型标识，同时兼容只有显示名的详情。 */
  function detailType() {
    const { type, typeKey } = data.item
    return [typeKey, selected?.type, type].find(isBug) || type || typeKey || selected?.type
  }
  function dayLabel(n, full = false) {
    const { year, month, date } = dayParts(n)
    return full ? year + '年' + month + '月' + date + '日' : month + '/' + date
  }
  function deadline(v, compact = false) {
    const n = dayNumber(v)
    if (n == null) return ''
    const offset = n - today
    const label =
      offset < 0 && compact
        ? '逾期 ' + -offset + ' 天'
        : offset === 0
          ? '今天到期'
          : offset === 1
            ? '明天到期'
            : dayLabel(n, !compact)
    return `<span class="when ${offset < 0 ? 'late' : offset === 0 ? 'today' : ''}" title="${dayLabel(n, true)} · 周${names[dayParts(n).weekday]}">${icon('calendar', 13)}${label}${!compact && offset < 0 ? ' · 已逾期' : ''}</span>`
  }
  function stage(s) {
    if (!s) return ''
    const tone = /待|未|排期|阻塞/.test(s)
      ? 'wait'
      : /测|验|回归/.test(s)
        ? 'testing'
        : /评审|设计/.test(s)
          ? 'plan'
          : 'active'
    return `<span class="stage ${tone}" title="${esc(s)}"><i></i><span class="ellipsis">${esc(s)}</span></span>`
  }
  function starButton(i, index = 'detail') {
    const active = pinned(i)
    const label = active ? '取消星标' : '添加星标'
    return `<button type="button" class="symbol star" data-do="star" data-index="${index}" aria-pressed="${active}" title="${label}" aria-label="${label}">${icon('star', 17)}</button>`
  }
  async function toggleStar(i) {
    if (!i) return
    const value = !pinned(i)
    stars = new Set(await rpc('stars', { key: key(i), value }))
    renderList()
    if (data) $('pin').innerHTML = starButton(data.item)
    if (['overview','collection'].includes(workbench?.active())) workbench.render()
  }

  function matched() {
    const q = isLink() ? '' : $('query').value.trim().toLowerCase().replace(/^#/, '')
    const base = rows.filter(
      (i) =>
        (!doing || window.DeskOverview.developing(i)) &&
        (!$('filter').value || i.projectKey === $('filter').value) &&
        (!$('node').value || (i.node || i.status) === $('node').value) &&
        [i.title, i.id, i.node, i.status, i.projectName, typeLabel(i.type), isBug(i.type) ? 'bug' : '']
          .join(' ')
          .toLowerCase()
          .includes(q),
    )
    return plan(base, { scope, period, day, sort: $('sort').value, pinned, today })
  }

  function renderWeek({ first, days, counts }) {
    const calendar = $('calendar')
    calendar.hidden = !['week', 'next'].includes(period)
    if (calendar.hidden) {
      calendar.replaceChildren()
      return
    }
    const next = period === 'next'
    const focused = calendar.contains(document.activeElement) ? document.activeElement.dataset.value : null
    calendar.innerHTML = `<div class="week-top">
        <span>${next ? '下周' : '本周'} · ${dayLabel(first)} – ${dayLabel(first + 6)}</span>
        <div class="line"><button class="week-switch" data-do="switch-week" data-value="switch">${next ? '‹ 本周 ' + counts.week : '下周 ' + counts.next + ' ›'}</button>
        <button class="symbol" data-do="remove" data-value="period" aria-label="关闭周视图" title="关闭周视图">${icon('close', 14)}</button></div>
      </div><div class="weekdays" role="group" aria-label="按排期日期查看">
      ${days
        .map(
          (
            { value, count },
            idx,
          ) => `<button class="weekday" aria-pressed="${day === value}" data-do="day" data-value="${value}"
       ${value === today ? 'aria-current="date"' : ''} title="${dayLabel(value)}，${count} 条任务" aria-label="${dayLabel(value)} 周${names[idx]}，${count} 条任务">
       <span>${value === today ? '今' : names[idx]}</span><b>${dayParts(value).date}</b>
       <span class="dots" aria-hidden="true">${'<i></i>'.repeat(Math.min(count, 3))}</span></button>`,
        )
        .join('')}</div>`
    if (focused) calendar.querySelector('[data-value="' + focused + '"]')?.focus({ preventScroll: true })
  }
  /** 数量与列表在同一次筛选中计算，键盘焦点留在原按钮。 */
  function renderFilters(view) {
    const extra = ['next', 'due', 'none'].includes(period)
    const disabled = !syncAt && (!rows.length || listError)
    for (const b of document.querySelectorAll('[data-do="scope"],[data-do="period"]')) {
      const k = b.dataset.value
      const isScope = b.dataset.do === 'scope'
      const active = isScope ? scope === k : period === k
      b.setAttribute('aria-pressed', String(active))
      const counter = b.querySelector('.qty,b')
      const n = view.counts[k]
      b.setAttribute('aria-label', (scopes[k] || periods[k]) + (disabled ? '' : '，' + n + ' 条'))
      b.classList.toggle('zero', n === 0)
      if (counter) counter.textContent = disabled ? '–' : n
    }
    renderWeek(view)
    const chips = [
      ...(doing ? [['doing', '开发中']] : []),
      ...(extra && period !== 'next' ? [['period', periods[period]]] : []),
      ...(day != null ? [['day', dayLabel(day) + ' 排期']] : []),
      ...($('node').value ? [['node', $('node').value]] : []),
      ...($('sort').value !== 'default' ? [['sort', $('sort').selectedOptions[0].textContent]] : []),
    ]
    $('tools').classList.toggle('applied', extra || !!$('node').value || $('sort').value !== 'default')
    $('applied').hidden = !chips.length
    $('applied').innerHTML = chips
      .map(
        ([key, title]) =>
          `<button data-do="remove" data-value="${key}" aria-label="移除${esc(title)}"><span class="ellipsis">${esc(title)}</span>${icon('close', 12)}</button>`,
      )
      .join('')
    $('partial').hidden = !more
    $('partial').textContent = more ? '已加载 ' + rows.length + ' / ' + total + '，统计仅含已加载待办' : ''
  }
  function applyFilters() {
    renderList()
    $('rows').scrollTop = 0
  }
  function noMatch() {
    if (!rows.length) return blank('暂无待办', '可以粘贴飞书项目详情链接，打开列表外的工作项。')
    const label = [
      day != null ? dayLabel(day) + ' 排期' : periods[period],
      scope !== 'all' ? scopes[scope] : '',
      doing ? '开发中' : '',
    ]
      .filter(Boolean)
      .join(' · ')
    const title = label ? '没有符合「' + label + '」的待办' : '没有匹配的待办'
    const note = more
      ? '可加载更多待办后再查看。'
      : scope === 'star'
        ? '点击待办右侧的星标，方便下次查找。'
        : scope === 'bug'
          ? '按工作项类型识别缺陷。团队使用其他类型时，可在「环境检查 → 流程分类」中补充。'
          : period === 'week' || period === 'next'
            ? '本周或下周有交集的排期会显示在对应日期。'
            : '可以更换日期、关键词或清除筛选。'
    return `<div class="blank">${icon(scope === 'star' ? 'star' : scope === 'bug' ? 'bug' : period ? 'calendar' : 'search', 28)}<strong>${esc(title)}</strong><div>${note}</div><button class="secondary" data-do="reset">清除筛选</button></div>`
  }

  function renderList() {
    workbench?.syncRows()
    views?.refresh()
    const q = $('query').value
    const view = matched()
    visible = view.items
    const shown = visible
    $('go').hidden = !isLink()
    $('clear').hidden = !q
    $('searchKey').hidden = !!q
    renderFilters(view)
    $('count').textContent = shown.length === total ? total : shown.length + ' / ' + total
    if (!rows.length && loading && !listError && !syncAt) return
    $('rows').innerHTML = listError
      ? blank('待办未同步', listError, true)
      : shown
          .map((i) => {
            const n = rows.indexOf(i)
            return `<div class="entry ${selected === i ? 'current' : ''}">
   <button class="row" aria-current="${selected === i}" data-do="row" data-index="${n}" title="${esc(i.title)}">
   <span class="row-meta">${typeBadge(i.type, 15)}
   <span class="id">#${esc(i.id)}</span><span class="grow"></span>${deadline(i.due, true)}</span>
   <span class="row-title">${esc(i.title || '未命名工作项')}</span>
   <span class="row-meta bottom-meta">${stage(i.node || i.status)}${workbench?.badge(workbench.latest(i)) || ''}<span class="ellipsis project">${esc(i.projectName || '飞书项目')}</span></span>
   </button>${starButton(i, n)}
   <button class="quick-handoff" data-do="handoff" data-index="${n}" aria-label="交给 Agent · #${esc(i.id)}"
     title="交给 Agent">${icon('flight', 15)}交给 Agent</button></div>`
          })
          .join('') || noMatch()
    $('page').innerHTML = more
      ? '<button class="smallbtn" data-do="more">加载更多 · 已加载 ' +
        rows.length +
        ' / ' +
        total +
        '</button>'
      : ''
    updateArrows()
  }
  function updateArrows() {
    const n = visible.indexOf(selected)
    if ($('outside')) $('outside').hidden = !(selected && n < 0)
    if ($('prev')) $('prev').disabled = n <= 0
    if ($('next')) $('next').disabled = n < 0 || n + 1 >= visible.length
  }
  function reset(keepView = false) {
    if (!keepView) views?.reset()
    doing = false
    $('filter').value = ''
    $('sort').value = 'default'
    $('node').value = ''
    $('query').value = ''
    scope = 'all'
    period = ''
    day = null
    applyFilters()
  }
  function refreshSelect(name, values, label) {
    const old = $(name).value
    $(name).innerHTML = option('', label) + [...values].map(([k, v]) => option(k, v, k === old)).join('')
  }
  function skeleton(detail = false) {
    return `<div class="skeleton" role="status" aria-label="正在加载${detail ? '详情' : '待办'}">${Array.from({ length: detail ? 3 : 7 }, () => '<div><i></i><i></i><i></i></div>').join('')}</div>`
  }
  async function load(append = false) {
    if (loading) return
    loading = true
    $('sync').classList.add('busy')
    $('sync').disabled = true
    $('syncTime').textContent = '同步中…'
    if (!append && !rows.length) {
      listError = ''
      $('rows').innerHTML = skeleton()
      workbench.render()
    }
    try {
      const [resp, saved] = await Promise.all([
        rpc('list', { page: append ? page + 1 : 1 }),
        rpc('stars').catch(() => null),
      ])
      if (Array.isArray(saved)) stars = new Set(saved)
      listError = ''
      page = append ? page + 1 : 1
      rows = append ? [...rows, ...resp.items] : resp.items
      total = resp.total
      more = resp.hasMore
      syncAt =
        new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) +
        ' 已同步'
      refreshSelect(
        'filter',
        new Map(rows.map((i) => [i.projectKey, i.projectName || '未命名空间'])),
        '全部项目',
      )
      refreshSelect(
        'node',
        new Map(
          rows
            .map((i) => i.node || i.status)
            .filter(Boolean)
            .map((v) => [v, v]),
        ),
        '全部节点',
      )
      // 同一工作项的不同节点可能分散在多页。尚未加载完时保留原选择，避免认错节点。
      const reference = selected ?? data?.item
      if (reference) {
        const sameItem = (i) => key(i) === key(reference)
        const node = reference.selectedNode ?? reference.node
        selected = rows.find(i => sameItem(i) && i.node === node) ?? (more ? reference : null)
      }
      renderList()
      if (
        workbench.active() === 'inbox' &&
        !append &&
        !drawer.open &&
        !data &&
        selected &&
        $('detail').querySelector('.blank')
      )
        openRow(selected, false)
      else if (
        workbench.active() === 'inbox' &&
        !append &&
        !data &&
        !openingLink && !selected &&
        !mobile.matches &&
        visible[0] &&
        !drawer.open
      )
        openRow(visible[0], false)
    } catch (e) {
      if (rows.length) notice(e.message)
      else {
        listError = e.message
        renderList()
      }
    } finally {
      loading = false
      $('sync').disabled = false
      $('sync').classList.remove('busy')
      $('syncTime').textContent = syncAt
      workbench.render()
    }
  }
  function empty() {
    ++clock
    openingLink = false
    data = null
    selected = null
    docs = []
    $('detail').innerHTML = blank('选择一个工作项', '从左侧查看需求、关联文档和工作区。')
    $('bottom').innerHTML = ''
    document.body.classList.remove('reading')
  }
  const backButton = `<button class="smallbtn" id="back" data-do="back">${icon('back', 15)}待办</button>`
  /** 回到当前详情时复用文档勾选和对比基线，选择其他节点仍按行打开。 */
  function showRow(ref) {
    if (!ref) return
    if (data && (ref === data.item || (ref === selected && (ref.node || '') === (data.item.selectedNode || '')))) {
      document.body.classList.add('reading')
      requestAnimationFrame(measureDescription)
      return
    }
    return openRow(ref)
  }

  async function openRow(ref, explicit = true, url = '') {
    if (explicit && document.activeElement === $('query')) $('query').blur()
    const seq = ++clock
    activeRequest++
    data = null
    selected = ref?.selectedNode ? rows.find(row => key(row) === key(ref) && row.node === ref.selectedNode) ?? ref : ref
    docs = []
    openingLink = !!url
    if (explicit) document.body.classList.add('reading')
    renderList()
    $('detail').innerHTML = backButton + skeleton(true)
    $('bottom').innerHTML = ''
    try {
      // 只有明确选中的待办才带入节点。链接和历史记录只定位工作项。
      const node = ref?.selectedNode ?? (rows.includes(ref) ? ref.node : undefined)
      const result = await rpc('detail', url ? { url } : { ref: { projectKey: ref.projectKey, id: ref.id }, node })
      if (seq !== clock) return
      data = result
      if (url) {
        const matches = rows.filter(r => key(r) === key(data.item))
        selected = matches.length === 1 ? matches[0] : null
        $('query').value = ''
        renderList()
      }
      docs = data.links.map((link) => ({ link }))
      detail()
      $('detail').scrollTop = 0
    } catch (e) {
      if (seq !== clock) return
      $('detail').innerHTML = backButton + blank('暂时无法打开', e.message)
      const retry = document.createElement('button')
      retry.className = 'secondary'
      retry.textContent = '重新读取'
      retry.onclick = () => openRow(ref, true, url)
      $('detail').querySelector('.blank').append(retry)
    } finally {
      if (seq === clock) openingLink = false
    }
  }
  function fileIcon(kind) {
    if (kind === 'sheets') return `<svg class="file-icon" width="29" height="32" viewBox="0 0 30 34" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="24" height="28" rx="4" fill="#15986c"/><path d="M8 10h14v14H8zM8 15h14M8 20h14M14 10v14" stroke="white" stroke-width="1.6"/></svg>`
    const book = kind === 'wiki'
    return `<svg class="file-icon" width="29" height="32" viewBox="0 0 30 34" fill="none" aria-hidden="true">${
      book
        ? '<rect x="3" y="3" width="24" height="28" rx="4.6" fill="#8366de"/><path d="M8 3v25M6 28h18" stroke="#d9cbff" stroke-width="1.8"/><path d="M13 10h9m-9 5h6" stroke="#fff" stroke-width="2" stroke-linecap="round"/>'
        : '<path d="M4 6q0-4 4-4h10l8 8v18q0 4-4 4H8q-4 0-4-4z" fill="#4586ec"/><path d="M17 2v6q0 3 3 3h6" fill="#bbd8ff"/><path d="M10 16h10m-10 5h10m-10 5h6" stroke="white" stroke-width="1.7" stroke-linecap="round"/>'
    } </svg>`
  }
  /** 先显示可关闭的弹层。换单或关闭后不再请求后续分块，也不覆盖新弹层。 */
  async function viewImage(session, index) {
    modal('工作项图片', '<div class="image-stage hint" role="status">正在读取图片…</div>',
      '<button class="secondary" id="saveImage" disabled>另存为</button>', '', 'image')
    const stage = drawer.querySelector('.image-stage')
    const save = $('saveImage')
    const active = () => drawer.open && stage.isConnected && data === session
    try {
      let cursor, type
      const chunks = []
      do {
        const part = await rpc('image', { token: session.token, index, ...(cursor && { cursor }) })
        if (!active()) return
        chunks.push(part.chunk)
        cursor = part.cursor
        type = part.type
      } while (cursor)
      const base64 = chunks.join('')
      const mimeType = 'image/' + type
      const img = new Image()
      img.alt = '工作项图片 ' + (index + 1)
      if (!['png', 'jpeg', 'gif', 'webp'].includes(type)) throw new Error('图片格式不支持。')
      const source = `data:${mimeType};base64,${base64}`
      img.src = source
      await img.decode()
      if (!active()) return
      stage.removeAttribute('role')
      const zoom = document.createElement('button')
      zoom.title = '查看原始尺寸'
      zoom.setAttribute('aria-pressed', 'false')
      zoom.onclick = () => {
        const enlarged = stage.classList.toggle('original')
        zoom.title = enlarged ? '适应窗口' : '查看原始尺寸'
        zoom.setAttribute('aria-pressed', String(enlarged))
      }
      zoom.append(img)
      stage.replaceChildren(zoom)
      $('modalLabel').textContent = `工作项图片 · ${img.naturalWidth} × ${img.naturalHeight}`
      save.disabled = false
      save.onclick = async () => {
        if (!window.orca.files?.saveAs) return notice('请在 Orca 桌面端保存图片。')
        save.disabled = true
        try {
          const binary = atob(base64)
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
          const suggestedName = `attachment-${session.item.id}-${index + 1}.${type}`
          const result = await window.orca.files.saveAs({ suggestedName, mimeType, data: bytes.buffer })
          if (active() && result?.status === 'saved') save.textContent = '已保存'
        } catch {
          if (active()) notice('图片保存失败，请重试。')
        } finally {
          save.disabled = false
        }
      }
    } catch (err) {
      if (!active()) return
      stage.textContent = err.name === 'EncodingError' ? '图片无法解码，请在飞书项目中查看。' : err.message
      const footer = drawer.querySelector('.foot')
      if (session.item.url) footer.innerHTML = '<button class="secondary" data-do="source">在飞书项目中打开</button>'
      else footer.hidden = true
    }
  }
  function detail() {
    const item = data.item
    const i = {
      ...item,
      due: selected?.due || item.due,
      projectName: item.projectName || selected?.projectName,
      node: item.node || selected?.node,
    }
    const description = String(i.description || '').trim()
    data.descriptionTargets = []
    const links = { targets: data.descriptionTargets, images: new Set(data.images) }
    const next = `<button id="prev" data-do="prev" aria-label="上一项" title="上一项 (K)" class="symbol">${icon('up')}</button><button id="next" data-do="next" aria-label="下一项" title="下一项 (J)" class="symbol">${icon('down')}</button>`
    $('detail').innerHTML = `<div class="content">
 <div class="trail line">${backButton}<div class="trailpath line grow"><span class="ellipsis">${esc(i.projectName || '飞书项目')}</span><span class="sep">/</span>
 <button class="copy-id" data-do="copy-id" aria-label="复制单号" title="复制单号"><span class="id">#${esc(i.id)}</span>${icon('copy', 13)}</button></div>
 <span id="pin">${starButton(i)}</span>
 ${i.url ? '<button class="symbol" data-do="source" aria-label="在飞书项目中打开" title="在飞书项目中打开">' + icon('open') + '</button>' : ''}
 <button class="symbol" data-do="reload" title="刷新详情，重新选择文档" aria-label="刷新详情">${icon('sync', 15)}</button>
 <div class="vr"></div>${next}</div>
 <div class="outside line" id="outside" hidden>当前工作项不在筛选结果中<div class="grow"></div><button class="smallbtn" data-do="reset">清除筛选</button></div>
 <div class="subject">
  <div class="line subject-meta">${typeBadge(detailType(), 16)}${stage(i.status || i.node)}</div>
  <h2>${esc(i.title || '未命名工作项')}</h2>
  <div class="properties">
  ${i.selectedNode ? '<div><small>所选待办节点</small><span>' + esc(i.selectedNode) + '</span></div>' : ''}
  ${i.node && i.node !== i.status && i.node !== i.selectedNode ? '<div><small>当前节点</small><span>' + esc(i.node) + '</span></div>' : ''}
  ${i.priority ? '<div><small>优先级</small><span class="priority">' + esc(i.priority) + '</span></div>' : ''}
  ${dayNumber(i.due) != null ? '<div><small>截止日期</small>' + deadline(i.due) + '</div>' : ''}
  </div>
 </div>
 <div class="block intro"><div class="line"><h3>工作项描述</h3></div>
 <div id="desc" class="desc">${description ? reader.markup(description, { links }) : '<p class="hint">此工作项未填写描述</p>'}</div>
 <button class="smallbtn" data-do="expand" hidden aria-expanded="false" id="expand">展开全文 ${icon('down', 14)}</button></div>
 <div class="block docs-block"><div class="line group-title"><h3>关联文档 <small>${docs.length}</small></h3><div class="grow"></div><button class="smallbtn" id="selection" data-do="select-all"></button></div>
 <div id="docrows"></div></div>
 <div class="block workspace-block" id="workspace"></div>
 </div>`
    renderWorkspace()
    updateArrows()
    renderDocs()
    requestAnimationFrame(measureDescription)
  }

  /** 首项与附加项在界面中平级，操作始终按工作区 ID 定位。 */
  function boundWorkspaces() {
    const saved = data?.saved
    return saved ? [saved, ...(saved.additional || [])] : []
  }

  /** 关联变更只更新工作区，保留已展开的描述和文档阅读状态。 */
  function renderWorkspace() {
    const bindings = boundWorkspaces()
    const count = bindings.length
    const panels = (count ? bindings : [null]).map((saved, index) => {
      const label = saved ? saved.name || saved.workspaceId : '尚未关联'
      const info = saved
        ? [saved.project !== label && saved.project, saved.branch ? '分支 ' + saved.branch : '未记录分支',
            count > 1 && 'ID ' + saved.workspaceId].filter(Boolean).join(' · ')
        : '关联后可直接打开本机工作区。'
      return `<div class="workspace-panel" ${saved ? `data-bound-workspace="${esc(saved.workspaceId)}"` : ''}>
        <div class="workspace-line">
          <span class="workspace-glyph">${icon('workspace', 18)}</span>
          <div class="grow"><strong ${index ? '' : 'id="wslabel"'}>${esc(label)}</strong>
            <div class="hint">${esc(info)}</div></div>
          ${saved ? `<div class="workspace-actions">
            <button class="smallbtn" data-do="choose">更改关联</button>
            <button class="secondary" data-do="openWorkspace">${icon('open', 14)}打开工作区</button>
          </div>` : '<button class="secondary" data-do="choose">选择工作区</button>'}
        </div>
        <div ${index ? '' : 'id="wsSession"'} class="workspace-line workspace-session" hidden></div>
        <p ${index ? '' : 'id="wsMessage"'} class="ws-message hint caution" role="status"></p>
      </div>`
    })
    $('workspace').innerHTML = `<div class="line group-title">
      <h3 class="grow">开发工作区${count > 1 ? ` <small>${count}/12</small>` : ''}</h3>
      ${count ? `<button class="smallbtn" data-do="addWorkspace" ${count >= 12 ? 'disabled' : ''}>
        ${count >= 12 ? '已达上限' : icon('plus', 14) + '新增关联'}</button>` : ''}
    </div>${panels.join('')}`
    renderSession()
  }

  /** 优先展示可返回的会话，无法核验时仅展示同一工作项和目标的记录。 */
  function latestSession(binding) {
    const records = workbench.records().filter(
      (r) =>
        key(r) === key(data.item) &&
        (!data.saved || (binding && r.workspaceId === binding.workspaceId &&
          (r.branch || '') === (binding.branch || ''))),
    )
    return records.find(canReturn) ?? records[0]
  }

  const canReturn = (row) => row.available === true && row.uid && row.state && row.state !== 'unknown'
  const canStartBuild = (row) => row.state === 'done' && ['analysis', 'bug'].includes(row.mode)

  function renderSession() {
    if (!data) return
    const bindings = boundWorkspaces()
    for (const panel of $('workspace').querySelectorAll('.workspace-panel')) {
      const binding = bindings.find((item) => item.workspaceId === panel.dataset.boundWorkspace)
      renderWorkspaceSession(panel.querySelector('.workspace-session'), latestSession(binding))
    }
  }

  /** 只更新会话状态时保留按钮焦点和请求中的禁用状态。 */
  function renderWorkspaceSession(host, row) {
    host.hidden = !row
    if (!row) {
      delete host.dataset.session
      return host.replaceChildren()
    }
    const where = [row.workspaceName || row.workspaceId, row.branch].filter(Boolean).join(' / ')
    const title = [compose.taskName(row.mode) || '最近会话', row.agent].join(' · ')
    const session = JSON.stringify([row.uid, canReturn(row), canStartBuild(row)])
    if (host.dataset.session !== session) {
      host.dataset.session = session
      host.innerHTML = `<span class="workspace-glyph">${icon('agent', 18)}</span>
        <div class="grow"></div>
        ${canReturn(row) ? `<div class="workspace-actions">
          <button class="secondary" data-do="returnSession" data-uid="${esc(row.uid)}">${icon('back', 14)}返回会话</button>
          ${canStartBuild(row) ? `<button class="smallbtn" data-do="startBuild" data-uid="${esc(row.uid)}">${icon('code', 15)}新建开发任务</button>` : ''}
        </div>` : ''}`
    }
    host.querySelector('.grow').innerHTML = `
      <div class="workspace-session-title"><strong>${esc(title)}</strong>${workbench.badge(row)}</div>
      <div class="hint">${esc(where)}${canReturn(row) ? '' : ' · 无法核验原会话，请到「最近开发」查看。'}</div>`
    const start = host.querySelector('[data-do="startBuild"]')
    if (start && !start.hasAttribute('aria-busy')) start.disabled = docs.some((d) => d.loading)
  }

  function measureDescription() {
    const el = $('desc')
    if (el && !el.classList.contains('expanded')) $('expand').hidden = el.scrollHeight - el.clientHeight < 3
  }
  const canRead = d => d.link.kind !== 'sheets'
  function renderDocs() {
    const included = docs.filter((d) => d.checked).length
    const waiting = docs.some((d) => d.loading)
    renderSession()
    const bytes = new TextEncoder().encode(
      docs
        .filter((d) => d.checked)
        .map((d) => window.DeskSections.text(d.doc, d.selected ?? null))
        .join('') + data.item.description,
    ).length
    const tooLarge = bytes > 32 * 1024
    const selectable = docs.filter(canRead).length
    $('selection').textContent = included === selectable ? '取消全选' : '全选正文'
    $('selection').hidden = selectable < 2
    $('selection').disabled = waiting
    $('docrows').innerHTML = !docs.length
      ? '<div class="note line">' + icon('file', 17) + '描述中没有识别到云文档、知识库或电子表格链接。</div>'
      : '<div class="docset">' +
        docs
          .map((d, i) => {
            if (!canRead(d)) {
              const title = d.link.title || '电子表格 ' + (i + 1)
              return `<div class="doc"><span class="sheet-spacer"></span>
                <button class="docbody grow" data-do="external" data-index="${i}" title="在飞书打开 ${esc(title)}">
                ${fileIcon('sheets')}<div class="grow"><div class="doclabel ellipsis">${esc(title)}</div>
                <div class="hint">电子表格 · 在飞书打开</div></div><span class="symbol">${icon('open', 16)}</span></button></div>`
            }
            const label = d.doc?.title || d.link.title || '关联文档 ' + (i + 1)
            const info = [d.link.kind === 'wiki' ? '知识库' : '云文档']
            if (d.loading) info.push('读取中…')
            else if (d.error) info.push(d.error)
            else if (d.doc) {
              if (d.doc.revision) info.push('版本 ' + d.doc.revision)
              if (d.selected) info.push(window.DeskSections.summary(d.doc, d.selected))
              if (d.doc.mediaCount) info.push(d.doc.mediaCount + ' 处素材未展开')
              if (d.doc.truncated) info.push('已截断')
              if (d.doc.diff?.added.length || d.doc.diff?.removed.length) info.push('正文有更新')
            } else info.push('预览')
            return `<div class="doc ${d.checked ? 'included' : ''}">
  <label class="tick"><input type="checkbox" aria-label="带入${esc(label)}" data-select="${i}" ${d.checked ? 'checked' : ''} ${d.loading ? 'disabled' : ''}><span>${icon('check', 13)}</span></label>
  <button class="docbody grow" data-do="doc" data-index="${i}" title="预览 ${esc(label)}" ${d.loading ? 'disabled' : ''}>
  ${fileIcon(d.link.kind)}<div class="grow"><div class="doclabel ellipsis">${esc(label)}</div>
  <div class="hint ${d.error ? 'err' : ''}">${esc(info.join('  ·  '))}</div></div></button>
  <button class="symbol" data-do="external" data-index="${i}" title="在飞书打开" aria-label="在飞书打开 ${esc(label)}">${icon('open', 16)}</button></div>`
          })
          .join('') +
        '</div>'
    $('bottom').innerHTML = `<div class="line footin">
 <div class="grow line manifest" aria-live="polite">${icon('layers', 19)}<div><strong>工作项${included ? ' + ' + included + ' 篇文档' : '描述'}</strong><div class="hint ${tooLarge ? 'err' : ''}">${waiting ? '正在读取正文…' : tooLarge ? '超过 32 KiB，可在派发时按章节选取' : included ? '已带入勾选的正文' : '勾选文档可带入正文'}</div></div></div>
 <button class="primary" data-do="configure" ${waiting ? 'disabled' : ''}>${icon('flight', 17)} 交给 Agent</button>
 </div>`
  }
  /** 阅读器、详情和交接窗口共用文档缓存。弹窗关闭后只缓存已请求的正文，不加入交接。 */
  async function readDoc(index, { show = false, force = false, accept } = {}) {
    const d = docs[index]
    if (!d || !canRead(d) || d.loading) return
    const action = show ? ++activeRequest : activeRequest
    d.loading = true
    d.error = ''
    renderDocs()
    try {
      const reset = force && !!d.selected
      if (!d.doc || force) d.doc = await rpc('document', { token: data.token, index })
      if (d !== docs[index]) return
      // 序号只对应当次快照，刷新后不能将旧选段替换为新全文。
      if (reset) {
        d.checked = false
        d.selected = null
      }
      if (!show) d.checked = !accept || accept()
      else if (activeRequest === action && currentlyReading()) {
        d.draftSections = undefined
        reader.render({
          doc: d.doc, label: d.link.title, index, checked: !!d.checked, modal, icon, esc,
          selected: d.selected ?? null, reset, onSelection: ids => { d.draftSections = ids },
        })
      }
    } catch (e) {
      if (d !== docs[index]) return
      d.error = e.message
      d.checked = false
      d.doc = null
      d.selected = null
      if (currentlyReading() && activeRequest === action) {
        if (force && drawer.open) {
          drawer.close()
        }
        notice(e.message)
      }
    } finally {
      d.loading = false
      if (d === docs[index]) renderDocs()
    }
  }
  // 全选只在用户发起后读取原文，以两个并发限制 CLI 进程数。
  async function selectAll() {
    if (docs.filter(canRead).length > 20) return notice('单次最多选 20 篇，请分批勾选。')
    if (docs.every((d) => !canRead(d) || d.checked)) {
      docs.forEach((d) => (d.checked = false))
      renderDocs()
      return
    }
    const source = docs
    let next = 0
    async function fetchNext() {
      while (docs === source && next < source.length) {
        const i = next++
        if (canRead(source[i]) && !source[i].checked) await readDoc(i)
      }
    }
    await Promise.all([fetchNext(), fetchNext()])
  }
  /** 复用已打开工作项的选段。换单、退回列表或打开其他弹窗后，迟到的详情只用于展示。 */
  async function quickHandoff(ref, url = '') {
    if ((!ref && !url) || drawer.open) return
    if (workbench.active() !== 'inbox') workbench.navigate('inbox')
    const ready = url ? openRow(null, true, url) : showRow(ref)
    const request = activeRequest
    await ready
    if (request !== activeRequest || !data || !currentlyReading() || drawer.open) return
    if (docs.some(d => d.loading)) return notice('文档还在读取，请稍后再试。')
    $('bottom').querySelector('[data-do="configure"]')?.click()
  }

  async function configureAgent(button, previous) {
    const session = data
    const request = ++activeRequest
    const [targets, custom] = await Promise.all([rpc('targets', { token: session.token }), rpc('template')])
    if (request !== activeRequest || data !== session || drawer.open || !button.isConnected) return
    if (docs.some((d) => d.loading)) return notice('文档还在读取，请稍后再试。')
    handoff = window.DeskHandoff.start({
      data, docs, targets, custom, demo, rpc, drawer, notice, modal, esc, icon, option, renderDocs, readDoc,
      bindings: boundWorkspaces(), bug: isBug(detailType()), isCurrent: () => data === session,
      sync: () => workbench.sync(),
    }, previous)
  }

  function goBack() {
    activeRequest++
    document.body.classList.remove('reading')
    const el = $('rows').querySelector('.current .row')
    if (el) el.focus({ preventScroll: true })
  }
  function step(offset) {
    const n = visible.indexOf(selected)
    const row = visible[n + offset]
    if (!row) return
    openRow(row)
    $('rows').querySelector('.current')?.scrollIntoView({ block: 'nearest' })
  }
  async function handle(b) {
    const action = b.dataset.do,
      index = Number(b.dataset.index),
      session = data
    switch (action) {
      case 'openTab': {
        const result = await rpc('openTab')
        if (!result?.opened) return notice('打开失败，仍可在侧栏使用需求台。')
        return notice('已打开「飞书需求台」主标签。')
      }
      case 'close':
        drawer.close()
        return
      case 'retry':
      case 'more':
        return load(action === 'more')
      case 'scope': {
        const k = b.dataset.value
        scope = scope === k ? 'all' : k
        if (k === 'all') {
          doing = false
          period = ''
          day = null
        }
        applyFilters()
        return
      }
      case 'period':
        period = period === b.dataset.value ? '' : b.dataset.value
        day = null
        applyFilters()
        return
      case 'switch-week':
        period = period === 'week' ? 'next' : 'week'
        day = null
        applyFilters()
        return
      case 'day':
        day = day === Number(b.dataset.value) ? null : Number(b.dataset.value)
        applyFilters()
        return
      case 'remove': {
        const which = b.dataset.value
        if (which === 'doing') doing = false
        if (which === 'period') {
          period = ''
          day = null
        }
        if (which === 'day') day = null
        if (which === 'node') $('node').value = ''
        if (which === 'sort') $('sort').value = 'default'
        applyFilters()
        return
      }
      case 'star':
        return toggleStar(b.dataset.index === 'detail' ? data?.item : rows[index])
      case 'todayLink':
      case 'todayAgent': {
        const url = $('todayQuery').value.trim()
        if (!window.DeskFinder.detailLink.test(url)) return
        if (action === 'todayAgent') return quickHandoff(null, url)
        workbench.navigate('inbox')
        return openRow(null, true, url)
      }
      case 'handoff':
        return quickHandoff(rows[index])
      case 'row':
        return showRow(rows[index])
      case 'back':
        return goBack()
      case 'clear':
        $('query').value = ''
        renderList()
        $('query').focus()
        return
      case 'reset':
        reset()
        return
      case 'store': {
        await rpc('template', { value: $('mine').value })
        if (!b.isConnected) return
        drawer.close()
        notice('已保存个人模板')
        return
      }
    }
    if (!data) return
    switch (action) {
      case 'prev':
      case 'next':
        return step(action === 'prev' ? -1 : 1)
      case 'reload':
        return openRow(data.item)
      case 'source':
        return external(data.item.url)
      case 'description-link': {
        const url = session.descriptionTargets[index]
        const image = session.images?.indexOf(url) ?? -1
        return image < 0 ? external(url, true) : viewImage(session, image)
      }
      case 'copy-id': {
        try {
          await navigator.clipboard.writeText(data.item.id)
          notice('单号已复制')
        } catch {
          const range = document.createRange()
          range.selectNodeContents(b.querySelector('.id'))
          const sel = window.getSelection()
          sel.removeAllRanges()
          sel.addRange(range)
          notice('已选中单号，请按 ⌘C 或 Ctrl+C 复制。')
        }
        return
      }
      case 'expand': {
        const expanded = $('desc').classList.toggle('expanded')
        b.setAttribute('aria-expanded', String(expanded))
        b.innerHTML = expanded ? '收起 ' + icon('up', 14) : '展开全文 ' + icon('down', 14)
        if (!expanded) $('desc').scrollIntoView({ block: 'nearest' })
        return
      }
      case 'select-all':
        return selectAll()
      case 'external':
        return external(docs[index].link.url)
      case 'doc':
      case 'compare':
        return readDoc(index, { show: true, force: action === 'compare' })
      case 'include': {
        const d = docs[index]
        if (d.draftSections === undefined) d.checked = !d.checked
        else {
          if (d.draftSections?.length === 0) return notice('请至少选一节。')
          d.selected = d.draftSections
          d.checked = true
        }
        drawer.close()
        renderDocs()
        return
      }
      case 'openWorkspace': {
        const panel = b.closest('[data-bound-workspace]')
        if (!panel) return
        const { boundWorkspace: workspaceId } = panel.dataset
        const message = panel.querySelector('.ws-message')
        const change = panel.querySelector('[data-do="choose"]')
        try {
          const result = await rpc('openWorkspace', { token: data.token, workspaceId })
          if (result?.opened !== true) throw new Error('工作区未打开。')
          if (!panel.isConnected) return
          message.textContent = ''
          change.textContent = '更改关联'
          notice(demo ? '离线预览，不会切换真实工作区。' : '已打开关联工作区。')
        } catch (err) {
          if (!panel.isConnected) return
          message.textContent = err.message
          change.textContent = '重新关联'
          notice(err.message)
        }
        return
      }
      case 'startBuild':
      case 'returnSession': {
        const id = b.closest('.workspace-panel').dataset.boundWorkspace
        const record = latestSession(boundWorkspaces().find((w) => w.workspaceId === id))
        if (!record || record.uid !== b.dataset.uid || !canReturn(record))
          return notice('会话已变化，请重新核对。')
        if (action === 'startBuild') {
          if (!canStartBuild(record)) return notice('任务状态已变化，请刷新后再试。')
          return configureAgent(b, record)
        }
        const result = await rpc('openSession', { token: data.token, uid: record.uid })
        if (data !== session) return
        if (typeof result?.focused !== 'boolean') return notice('无法确认会话是否已聚焦，请在工作区内核对。')
        if (!result.focused)
          return notice(demo ? '离线预览，无法聚焦原终端。' : '已打开工作区，无法聚焦原终端，请在工作区内核对。')
        notice(demo ? '离线预览，不会切换真实会话。' : '已定位原终端。')
        return
      }
      case 'choose':
      case 'addWorkspace': {
        const adding = action === 'addWorkspace'
        const id = b.closest('[data-bound-workspace]')?.dataset.boundWorkspace
        const bindings = boundWorkspaces()
        const previous = bindings.find((w) => w.workspaceId === id)
        if (adding && bindings.length >= 12) return notice('最多关联 12 个工作区。')
        if (!adding && data.saved && !previous) return notice('关联已变化，请刷新工作项详情。')
        const request = ++activeRequest
        const choices = await rpc('workspaceChoices', { token: data.token })
        if (request !== activeRequest || data !== session || drawer.open || !b.isConnected) return
        bindingVersion = choices.targetVersion
        return compose.choose({ modal, icon, esc, option, data, targets: choices, bindings, adding, previous })
      }
      case 'configure':
        return configureAgent(b)
      case 'bind':
      case 'unbind': {
        const select = $('ws')
        const { previousId } = select.dataset
        const operation = action === 'unbind' ? 'remove' : select.dataset.operation
        const workspaceId = operation === 'remove' ? '' : select.value
        if (!workspaceId && operation !== 'remove') return notice('请选择工作区。')
        if (operation === 'remove' && !previousId) return notice('请重新选择要解除的关联。')
        const foot = b.closest('.foot')
        foot.inert = true
        let saved
        try {
          saved = await rpc('bind', { token: data.token, workspaceId, targetVersion: bindingVersion,
            operation, previousId })
        } finally {
          foot.inert = false
        }
        if (data !== session) return
        data.saved = saved
        if (b.isConnected) drawer.close()
        renderWorkspace()
        notice(operation === 'remove' ? '已解除该工作区的关联' : '已关联工作区')
        return
      }
      case 'edit':
      case 'review':
      case 'send':
        return handoff?.[action](b)
    }
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-do]')
    if (!b || b.disabled || handoff?.issuing()) return
    b.disabled = true
    b.setAttribute('aria-busy', 'true')
    const wait = setTimeout(() => {
      if (b.isConnected) b.classList.add('waiting')
    }, 240)
    try {
      await handle(b)
    } catch (err) {
      if (b.isConnected) notice(err.message)
    } finally {
      clearTimeout(wait)
      b.classList.remove('waiting')
      b.removeAttribute('aria-busy')
      b.disabled = false
    }
  })
  drawer.oncancel = (e) => {
    if (handoff?.issuing()) e.preventDefault()
  }
  drawer.onclose = () => {
    if (drawer.open) return
    activeRequest++
    handoff = null
    drawer.replaceChildren()
    if (restoring?.isConnected) restoring.focus({ preventScroll: true })
  }
  $('detail').onchange = (e) => {
    const n = e.target.dataset.select
    if (n === undefined) return
    if (e.target.checked) readDoc(Number(n))
    else {
      docs[n].checked = false
      renderDocs()
    }
  }
  $('sync').innerHTML = icon('sync', 16)
  $('keyboard').innerHTML = icon('keyboard', 18)
  $('settings').innerHTML = icon('settings', 16) + '<span>个人模板</span>'
  for (const b of document.querySelectorAll('[data-do="scope"],#quick button')) {
    const glyph = { all: 'layers', star: 'star', bug: 'bug', today: 'today', week: 'week', late: 'late' }[
      b.dataset.value
    ]
    b.insertAdjacentHTML('afterbegin', icon(glyph, 16))
  }
  $('tools').innerHTML = icon('filter', 16)
  $('lens').innerHTML = icon('search', 16)
  $('clear').innerHTML = icon('close', 14)
  $('sync').onclick = () => {
    void workbench.sync()
    void load()
  }
  $('diagnose').innerHTML = icon('pulse', 17)
  $('diagnose').dataset.wb = 'diagnostics'
  $('saveFilters').onclick = () =>
    views.create({ projectKey: $('filter').value, node: $('node').value, period, scope })
  $('settings').onclick = async () => {
    const request = ++activeRequest
    try {
      const custom = await rpc('template')
      if (request === activeRequest && !drawer.open) compose.preferences({ modal, custom })
    } catch (e) {
      notice(e.message)
    }
  }
  const openTab = $('openDeskTab')
  if (!demo && window.orca?.plugin) {
    openTab.innerHTML = icon('open', 16) + '<span>打开主标签</span>'
    openTab.hidden = false
  }
  $('keyboard').onclick = help
  $('tools').onclick = () => {
    $('filters').hidden = !$('filters').hidden
    $('tools').setAttribute('aria-expanded', String(!$('filters').hidden))
  }
  $('badge').textContent = demo ? '离线演示' : ''
  if (demo) {
    $('theme').hidden = false
    $('theme').innerHTML = icon('moon', 16)
    $('theme').onclick = () => {
      const dark = document.documentElement.classList.toggle('dark')
      $('theme').innerHTML = icon(dark ? 'sun' : 'moon', 16)
    }
  }
  $('query').oninput = applyFilters
  for (const s of ['filter', 'node', 'sort']) $(s).onchange = applyFilters
  $('find').onsubmit = (e) => {
    e.preventDefault()
    if (isLink()) openRow(null, true, $('query').value.trim())
    else if (visible.length) openRow(visible[0])
  }
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229 || e.altKey || e.defaultPrevented) return
    if (e.metaKey || e.ctrlKey) {
      if (e.key !== 'Enter' || e.shiftKey) return
      if (drawer.open) {
        // 预览页不绑定启动快捷键，长按或重复按键均不能确认。
        if (drawer.dataset.kind !== 'config' && drawer.dataset.kind !== 'review') return
        e.preventDefault()
        if (!e.repeat && drawer.dataset.kind === 'config') drawer.querySelector('[data-do="review"]')?.click()
      } else if (workbench.active() === 'inbox') {
        const row = e.target.closest('.row')
        const search = e.target === $('query')
        if (!row && !search && !currentlyReading()) return
        e.preventDefault()
        if (e.repeat) return
        if (search && isLink()) void quickHandoff(null, $('query').value.trim())
        else if (search || row) void quickHandoff(row ? rows[Number(row.dataset.index)] : visible[0])
        else $('bottom').querySelector('[data-do="configure"]')?.click()
      }
      return
    }
    if (drawer.open) return
    if (workbench.active() !== 'inbox') {
      if (e.key === '/' && !e.target.closest('input,textarea,select,[contenteditable]')) {
        e.preventDefault()
        if (workbench.active() === 'overview') {
          $('todayQuery').focus()
          $('todayQuery').select()
          return
        }
        workbench.navigate('inbox')
        goBack()
        $('query').focus()
      }
      return
    }
    const q = $('query')
    if (e.key === 'Escape') {
      activeRequest++
      if (document.activeElement === q && q.value) {
        q.value = ''
        renderList()
      } else if (!$('filters').hidden) $('tools').click()
      else if (mobile.matches && currentlyReading()) goBack()
      return
    }
    const row = e.target.closest('.row')
    if (['ArrowUp', 'ArrowDown'].includes(e.key) && (row || e.target === q)) {
      const entries = [...document.querySelectorAll('.row')]
      const target = entries[entries.indexOf(row) + (e.key === 'ArrowUp' ? -1 : 1)]
      if (target) {
        e.preventDefault()
        target.focus()
      } else if (row && e.key === 'ArrowUp') {
        e.preventDefault()
        q.focus()
      }
      return
    }
    if (e.target.closest('input,textarea,select,[contenteditable]')) return
    if (e.key === '/') {
      e.preventDefault()
      if (mobile.matches) goBack()
      q.focus()
      q.select()
    }
    if (e.key === 'j' || e.key === 'k') {
      e.preventDefault()
      step(e.key === 'j' ? 1 : -1)
    }
    if (e.key === 's' && !e.repeat)
      toggleStar(row ? rows[Number(row.dataset.index)] : currentlyReading() ? data?.item : null).catch(
        (err) => notice(err.message),
      )
  })
  // 用 Orca 存储通知刷新另一面板，不必重新拉取飞书待办或丢弃阅读进度。
  if (!demo)
    window.orca?.storage?.onDidChange?.(async ({ key }) => {
      if (key !== 'stars') return
      try {
        const latest = await rpc('stars')
        stars = new Set(latest)
        renderList()
        if (data) $('pin').innerHTML = starButton(data.item)
        if (['overview','collection'].includes(workbench?.active())) workbench.render()
      } catch {
        notice('星标未能同步，请刷新待办。')
      }
    })
  window.addEventListener('resize', measureDescription)
  mobile.addEventListener('change', () => {
    if (workbench.active() === 'inbox' && !mobile.matches && !openingLink && !data && !selected && visible[0] && !drawer.open)
      openRow(visible[0], false)
  })
  // 跨午夜时重新计算日期，面板休眠恢复时也检查当天。
  function alignToday() {
    const now = dayNumber(new Date())
    if (today === now) return
    today = now
    if (day != null) day = null
    renderList()
    if (data) detail()
    workbench.render()
  }
  function scheduleMidnight() {
    const next = new Date()
    next.setHours(24, 0, 0, 50)
    setTimeout(
      () => {
        alignToday()
        scheduleMidnight()
      },
      Math.max(1000, next - Date.now()),
    )
  }
  window.addEventListener('focus', alignToday)
  scheduleMidnight()
  views = window.DeskViews.mount({
    host: $('customViews'),
    modal,
    esc,
    icon,
    rpc,
    notice,
    rows: () => rows,
    pinned,
    counts: () => ({ total }),
    change: (view, chosenHere) => {
      reset(true)
      if(view&&chosenHere)workbench.navigate('collection')
      else if(workbench.active()==='collection')workbench.navigate(view?'collection':'overview')
    },
  })
  workbench = window.DeskBench.mount({
    esc,
    icon,
    modal,
    notice,
    rpc,
    demo,
    pinned,
    rows: () => rows,
    meta: () => ({ total, loading: loading || (!syncAt && !listError), error: listError }),
    views,stage,deadline,pin:toggleStar,loadMore:()=>load(true),
    reloadTasks: () => load(),
    loadRules: async ({ currentTarget: button }) => {
      button.disabled = true
      button.textContent = '读取中…'
      try {
        const settings = await rpc('rules')
        if (!button.isConnected || !drawer.open) return
        modal('流程分类',
          '<p class="hint">每行填写一个名称，补充默认分类。每类最多 32 行，每行最多 128 字。忽略大小写，清空后恢复默认。</p>' +
          '<label>开发中的节点或状态<textarea rows="4" id="stage-names" class="setup-rule" placeholder="In Progress"></textarea></label>' +
          '<label>缺陷类型标识<textarea rows="3" id="bug-names" class="setup-rule" placeholder="Incident"></textarea></label>',
          '<button class="primary" id="save-rules">保存分类</button>', '', 'rules')
        const stages = $('stage-names'), bugs = $('bug-names')
        stages.value = settings.developing.join('\n')
        bugs.value = settings.bugs.join('\n')
        stages.focus()
        const save = $('save-rules')
        save.onclick = async () => {
          save.disabled = stages.readOnly = bugs.readOnly = true
          const lines = field => field.value.split('\n').map(s => s.trim()).filter(Boolean)
          try {
            const rules = await rpc('rules',{ developing: lines(stages), bugs: lines(bugs) })
            window.DeskPlanner.configure(rules)
            if (save.isConnected) drawer.close()
            renderList()
            // 只更新类型，保留已展开的描述、文档勾选和阅读位置。
            const badge = $('detail').querySelector('.subject-meta .kind')
            if (data && badge) badge.outerHTML = typeBadge(detailType(), 16)
            workbench.render()
          } catch (err) {
            if (save.isConnected && drawer.open) notice(err.message)
          } finally {
            save.disabled = stages.readOnly = bugs.readOnly = false
          }
        }
      } catch (err) {
        if (button.isConnected && drawer.open) notice(err.message)
      } finally {
        button.disabled = false
        button.textContent = '流程分类'
      }
    },
    open: showRow,
    filter: (k) => {
      reset()
      if (k === 'doing') doing = true
      else if (Object.hasOwn(scopes, k)) scope = k
      else if (Object.hasOwn(periods, k)) period = k
      applyFilters()
      goBack()
    },
    onPage: (next) => {
      if (next === 'update') {
        renderList()
        renderSession()
        return
      }
      activeRequest++
      if (next === 'inbox') {
        if (mobile.matches) document.body.classList.remove('reading')
        requestAnimationFrame(() => {
          if (workbench.active() !== 'inbox') return
          if (!openingLink && !data && !selected && !mobile.matches && visible.length) void openRow(visible[0], false)
          measureDescription()
        })
      }
    },
  })
  window.DeskRail.mount({
    modal, esc, icon, workbench, views, items: () => rows, quickHandoff,
    openItem(ref) {
      workbench.navigate('inbox')
      return showRow(ref)
    },
    openLink(url) {
      workbench.navigate('inbox')
      void openRow(null, true, url)
    },
  })
  window.DeskLookup.mount({
    rpc, modal, icon, esc, notice, rows: () => rows,
    open(ref) {
      workbench.navigate('inbox')
      // 反查只返回项目和单号，优先沿用当前节点，列表外的工作项也允许打开。
      if (data && key(data.item) === key(ref)) return showRow(data.item)
      return showRow(ref)
    },
  })
  empty()
  void views.init()
  void workbench.sync()
  void rpc('rules').then((rules) => window.DeskPlanner.configure(rules)).catch(() => {}).finally(() => load())
})()
