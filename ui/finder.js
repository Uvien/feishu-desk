;(() => {
  'use strict'

  const pages = [
    ['overview', '今日工作台', 'today', '首页', '概览', '快捷交接'],
    ['inbox', '我的待办', 'layers', '全部待办'],
    ['history', '最近开发', 'history', '历史记录', '活动记录'],
    ['agents', 'Agent 会话', 'agent', '智能体'],
    ['weekly', '每周总结', 'report', '周报'],
  ]

  // 单号仅供预览，空间和工作项身份仍由宿主用完整链接解析。
  const detailLink =
    /^https:\/\/((?:[a-z0-9-]+\.)*(?:feishu\.cn|meegle\.com|larksuite\.com|larkoffice\.com))\/(?:[^/?#\s\\<>"']+\/)+detail\/([1-9]\d*)\/?(?:[?#][^\s\\<>"']*)?$/i

  /** 只索引展示字段和别名，回调保留原对象或标识，DOM 里只放本轮结果的序号。 */
  function entry(glyph, title, details, run, aliases = [], handoff) {
    const fields = [title, ...details, ...aliases].filter(Boolean)
    return { glyph, title, details: details.filter(Boolean), run, handoff, fields, search: fields.join(' ').toLowerCase() }
  }

  /** 在原文上分段，逐段转义，避免匹配到 HTML 实体或标签。 */
  function highlighter(words, esc) {
    if (!words.length) return esc
    const literals = words.slice()
      .sort((a, b) => b.length - a.length)
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const pattern = new RegExp('(' + literals.join('|') + ')', 'giu')
    return (text) =>
      text.split(pattern).map((part, i) => (i % 2 ? '<mark>' + esc(part) + '</mark>' : esc(part))).join('')
  }

  /** 窄屏先展示命中的字段，避免项目名、分支或导航别名被截断。 */
  function subtitle(row, words) {
    const parts = new Set()
    for (const word of words) {
      const match = row.fields.find((value) => value.toLowerCase().includes(word))
      if (match && match !== row.title) parts.add(match)
    }
    for (const value of row.details) parts.add(value)
    return [...parts].join(' · ')
  }

  /** 首页和全局查找共用工作项可检索字段，禁止把文档正文加入索引。 */
  function workItem(item) {
    const bug = window.DeskPlanner?.isBug(item.type) ?? /bug|缺陷/i.test(item.type)
    return entry(
      bug ? 'bug' : 'task', item.title || '未命名工作项',
      ['#' + item.id, item.projectName || item.projectKey, item.node || item.status],
      undefined,
      [item.type, bug && '缺陷', bug && 'Bug', item.status],
    )
  }

  /** 精确单号排在部分匹配前，重号保留列表顺序，让用户按项目和节点选择。 */
  function matches(entries, words, number) {
    const hits = entries.filter(row => words.every(word => row.search.includes(word)))
    if (number) {
      const exact = row => row.details[0] === '#' + number
      hits.sort((a, b) => Number(exact(b)) - Number(exact(a)))
    }
    return hits
  }

  function findTasks(tasks, query) {
    const words = query.toLowerCase().split(/\s+/)
    const number = /^#?(\d+)$/.exec(query)?.[1]
    const entries = tasks.map(task => {
      const { search, details } = workItem(task.item)
      return { task, search, details }
    })
    return matches(entries, words, number).map(hit => hit.task)
  }

  function open({
    modal, esc, icon, items = [], records = [], views = [], navigate, openItem, openLink, openView, openRecord, quickHandoff,
  }) {
    const todos = items.map(item => ({
      ...workItem(item), run: () => openItem(item), handoff: () => quickHandoff(item),
    }))
    const activity = records.map((record) => entry(
      'route', record.title || '未命名工作项',
      [
        '#' + record.id, record.branch, record.agent, record.workspaceName,
        record.projectName || record.projectKey, record.stage,
      ],
      () => openRecord(record.uid),
    ))
    const columns = views.map((view) => entry('workspace', view.name, [], () => openView(view.id)))
    const shortcuts = pages.map(([id, name, glyph, ...aliases]) =>
      entry(glyph, name, [], () => navigate(id), [...aliases, id]),
    )

    modal(
      '全局查找',
      `<div class="finder-field">
        ${icon('search', 18)}
        <input type="text" data-finder="query" role="combobox" aria-label="全局查找" aria-controls="finder-results"
          aria-expanded="true" aria-autocomplete="list" placeholder="标题、分支、单号或飞书项目链接"
          autocomplete="off" spellcheck="false" autofocus>
        <button type="button" class="symbol" data-finder="clear" aria-label="清空查找" hidden>${icon('close', 14)}</button>
      </div>
      <div id="finder-results" role="listbox" aria-label="查找结果"></div>
      <div class="finder-empty" role="status" hidden></div>`,
      `<span class="grow hint" id="finder-status" role="status"></span>
       <span class="finder-keys"><kbd>↑</kbd><kbd>↓</kbd>选择 <kbd>↵</kbd>打开</span>
       <button type="button" id="finder-handoff" class="primary" hidden>${icon('flight', 15)}交给 Agent
         <kbd>${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} ↵</kbd></button>`,
      '',
      'finder',
    )
    const drawer = document.getElementById('drawer')
    const input = drawer.querySelector('[data-finder="query"]')
    const clear = drawer.querySelector('[data-finder="clear"]')
    const list = drawer.querySelector('#finder-results')
    const empty = drawer.querySelector('.finder-empty')
    const handoff = drawer.querySelector('#finder-handoff')
    const status = drawer.querySelector('#finder-status')
    let composing = false, active = -1, actions = [], options = []

    /** 键盘焦点始终留在输入框，方向键只移动列表的当前项。 */
    function select(index, scroll = false) {
      options[active]?.setAttribute('aria-selected', 'false')
      active = index
      const option = options[index]
      handoff.hidden = !actions[index]?.handoff
      if (!handoff.hidden) handoff.setAttribute('aria-label', '交给 Agent · ' + actions[index].title)
      if (!option) return input.removeAttribute('aria-activedescendant')
      option.setAttribute('aria-selected', 'true')
      input.setAttribute('aria-activedescendant', option.id)
      if (scroll) option.scrollIntoView({ block: 'nearest' })
    }

    function render() {
      const query = input.value.trim()
      const link = detailLink.exec(query)
      const address = /^https?:\/\//i.test(query)
      const number = /^#?(\d+)$/.exec(query)?.[1]
      const words = query && !address ? [...new Set(query.toLowerCase().split(/\s+/))] : []
      const mark = highlighter(words, esc)
      actions = []

      function group(name, entries, preview) {
        const hits = query ? matches(entries, words, number) : entries.slice(0, preview)
        if (!hits.length) return ''
        const count = hits.length + (!query && hits.length < entries.length ? ' / ' + entries.length : '')
        const rows = hits.map((row) => {
          const { glyph, title } = row
          const meta = subtitle(row, words)
          const i = actions.push(row) - 1
          return `<button type="button" role="option" aria-selected="false" tabindex="-1" class="finder-option"
            data-finder="${i}" id="finder-option-${i}" title="${esc(meta ? title + ' · ' + meta : title)}">
            <span class="finder-icon finder-${glyph}">${icon(glyph, 16)}</span>
            <span class="grow"><b class="ellipsis">${mark(title)}</b>
              ${meta ? '<small class="ellipsis">' + mark(meta) + '</small>' : ''}</span>
            ${icon('down', 15)}
          </button>`
        }).join('')
        return `<div role="group" aria-label="${name}">
          <div class="finder-heading" aria-hidden="true">${name} <span>${count}</span></div>${rows}</div>`
      }

      if (address) {
        list.innerHTML = link
          ? group('飞书项目', [entry('open', '打开工作项 #' + link[2], [link[1]], () => openLink(query), [], () => quickHandoff(null, query))])
          : ''
      } else {
        list.innerHTML = group('我的待办', todos, 3) + group('活动记录', activity, 2)
          + group('我的栏目', columns) + group('快速导航', shortcuts)
      }
      options = list.querySelectorAll('[role="option"]')
      list.scrollTop = 0
      list.hidden = !actions.length
      empty.hidden = !list.hidden
      clear.hidden = !input.value
      input.setAttribute('aria-expanded', String(!list.hidden))
      select(actions.length ? 0 : -1)
      if (!actions.length) {
        const title = address ? '无法识别这个链接' : '没有找到匹配项'
        const hint = address
          ? '请从飞书项目复制工作项详情页的 HTTPS 链接。'
          : '试试更短的标题、单号或分支名，也可以粘贴飞书项目详情链接。'
        empty.innerHTML = `${icon('search', 24)}<strong>${title}</strong><span>${hint}</span>`
      }
      status.textContent = query && actions.length
        ? '找到 ' + actions.length + ' 项'
        : '已加载 ' + items.length + ' 条待办'
    }

    function choose(index, quick = false) {
      const run = quick ? actions[index]?.handoff : actions[index]?.run
      if (composing || !run || !drawer.open || !input.isConnected) return
      drawer.close()
      // close 事件异步清空旧弹层并恢复焦点，等查找框移除再打开详情。
      function afterClose() {
        if (drawer.open) return
        if (input.isConnected) requestAnimationFrame(afterClose)
        else run()
      }
      afterClose()
    }

    input.oncompositionstart = () => { composing = true }
    input.oncompositionend = () => {
      composing = false
      render()
    }
    input.oninput = (event) => {
      if (!composing && !event.isComposing) render()
    }
    input.onkeydown = (event) => {
      // 部分输入法提交候选词时 isComposing 已复位，仍会发出 229。
      if (composing || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      if (event.altKey || event.shiftKey) return
      if (event.metaKey || event.ctrlKey) {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) choose(active, true)
        return
      }
      const key = event.key
      if (!['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(key)) return
      event.preventDefault()
      event.stopPropagation()
      if (key === 'Escape') return drawer.close()
      if (key === 'Enter') return choose(active)
      const n = actions.length
      if (n) select((active + (key === 'ArrowDown' ? 1 : -1) + n) % n, true)
    }
    handoff.onclick = () => choose(active, true)
    list.onclick = (event) => {
      const row = event.target.closest('[data-finder]')
      if (row) choose(Number(row.dataset.finder))
    }
    clear.onclick = () => {
      input.value = ''
      render()
      input.focus()
    }
    render()
    input.focus()
  }

  window.DeskFinder = { open, detailLink, findTasks }
})()
