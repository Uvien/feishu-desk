;(() => {
  'use strict'

  const periods = new Map([
    ['today', '今日到期'],
    ['late', '已逾期'],
    ['week', '本周任务'],
    ['next', '下周任务'],
    ['due', '有排期'],
    ['none', '未排期'],
  ])
  const agents = new Map([
    ['working', '执行中'],
    ['waiting', '等待中'],
    ['blocked', '受阻'],
    ['done', '本轮结束'],
    ['unknown', '状态未知'],
    ['none', '无记录'],
  ])
  const types = new Map([
    ['story', '需求'],
    ['bug', '缺陷（Bug）'],
    ['task', '任务'],
  ])
  const dates = new WeakMap()

  /** 与待办列表使用相同的类型分组，项目自定义类型保留原标识。 */
  function typeOf(value) {
    if (window.DeskPlanner.isBug(value)) return 'bug'
    if (/story|需求/i.test(value)) return 'story'
    if (/task|任务/i.test(value)) return 'task'
    return value || ''
  }

  /** 按筛选条件选取图标，拖动排序或重命名不影响收起时的辨识。 */
  function viewIcon(view) {
    const type = typeOf(view.type)
    if (type === 'bug') return 'bug'
    if (view.agent) return 'agent'
    if (view.star) return 'star'
    if (view.period) return ['today', 'week', 'late'].includes(view.period) ? view.period : 'calendar'
    if (view.node) return 'route'
    if (type === 'story') return 'file'
    if (type === 'task') return 'task'
    if (view.projectKey) return 'workspace'
    return type ? 'filter' : 'layers'
  }

  function matches(item, view, pinned) {
    if (!view) return true
    if (view.projectKey && item.projectKey !== view.projectKey) return false
    if (view.node && (item.node || item.status) !== view.node) return false
    if (view.type && typeOf(item.type) !== typeOf(view.type)) return false
    if (view.agent && (item.agentState || 'none') !== view.agent) return false
    if (view.star && !pinned?.(item)) return false
    if (!view.period) return true

    // 同一条待办的全部时间条件只计算一次，跨午夜或排期更新后重新计算。
    const { dayNumber, plan } = window.DeskPlanner
    const today = dayNumber(new Date())
    let memo = dates.get(item)
    if (!memo || memo.today !== today || memo.start !== item.start || memo.due !== item.due) {
      memo = { today, start: item.start, due: item.due, counts: plan([item], { today }).counts }
      dates.set(item, memo)
    }
    return memo.counts[view.period] === 1
  }

  const plus = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
  const trash = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>'
  const cancel = '<button type="button" class="secondary" data-do="close">取消</button>'

  function mount({ host, modal, esc, icon, rpc, notice, rows, pinned, change, counts }) {
    const drawer = document.getElementById('drawer')
    let views = []
    let selected = null
    let busy = false
    let reload = false
    let failed = false
    let request = 0
    let rendered = ''
    const active = () => views.find((v) => v.id === selected) || null
    const tab = (id) => [...host.querySelectorAll('[data-view-id]')].find((b) => b.dataset.viewId === id)

    host.classList.add('desk-views')
    host.innerHTML = `<div class="dv-head">
      <h3 class="grow">我的栏目</h3>
      <button type="button" class="symbol" data-view-act="manage" aria-label="管理栏目" title="管理栏目">${icon('settings', 16)}</button>
      <button type="button" class="symbol" data-view-act="new" aria-label="新建栏目" title="新建栏目">${plus}<span hidden>新建栏目</span></button>
    </div><div class="dv-tabs" role="group" aria-label="我的栏目"></div>`
    const tabs = host.querySelector('.dv-tabs')
    const newLabel = host.querySelector('[data-view-act="new"] span')

    /** 每行只在选择按钮上标记栏目，编辑与拖放共用这个定位点。 */
    function viewItem(target) {
      return target.closest('[data-view-id]') || target.closest('.dv-row')?.querySelector('.dv-tab')
    }

    /** 刷新计数时，焦点留在原栏目的选择或编辑按钮上。 */
    function refresh() {
      newLabel.hidden = views.length > 0
      if (!views.length) {
        rendered = ''
        tabs.innerHTML = failed
          ? `<button type="button" class="smallbtn" data-view-act="retry" title="重新读取栏目"
              aria-label="重新读取栏目">${icon('history', 16)}<span>重新读取栏目</span></button>`
          : ''
        return
      }
      const items = rows()
      const html = views.map((v) => {
        const n = items.reduce((sum, item) => sum + Number(matches(item, v, pinned)), 0)
        const name = esc(v.name)
        const label = `${name} · 已加载 ${n} 条`
        return `<div class="dv-row">
          <button type="button" class="dv-tab" draggable="true" data-view-id="${esc(v.id)}"
            data-view-act="select" aria-pressed="${v.id === selected}" title="${label}" aria-label="${label}">
            ${icon(viewIcon(v), 16)}<span class="ellipsis">${name}</span><span class="dv-count">${n}</span>
          </button>
          <button type="button" class="symbol dv-edit" data-view-act="edit"
            title="编辑栏目" aria-label="编辑栏目「${name}」">${icon('edit', 15)}</button>
        </div>`
      }).join('')
      // 主栏刷新可能发生在拖动中，内容不变时保留原节点。
      if (rendered === html) return
      const focus = tabs.contains(document.activeElement) && document.activeElement
      const focusId = focus && viewItem(focus)?.dataset.viewId
      rendered = html
      tabs.innerHTML = html
      if (focusId) {
        const button = tab(focusId)
        const next = focus.dataset.viewAct === 'edit' ? button?.parentElement.querySelector('.dv-edit') : button
        next?.focus({ preventScroll: true })
      }
    }

    function reset() {
      selected = null
      refresh()
    }

    /** 主动进入栏目时通知主栏切页，失效的标识不改变当前选择。 */
    function selectView(id) {
      const view = views.find((v) => v.id === id)
      if (!view) return false
      selected = id
      refresh()
      change(view, true)
      tab(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      return true
    }

    /** 其他面板的修改只在影响当前筛选时通知主程序。 */
    function sync(list, selectId) {
      const previous = active()
      failed = false
      views = list
      if (selectId && selectView(selectId)) return
      const current = active()
      if (!current) selected = null
      refresh()
      if (JSON.stringify(previous) !== JSON.stringify(current)) change(current, false)
    }

    async function init() {
      if (busy) {
        reload = true
        return
      }
      const token = ++request
      try {
        const list = await rpc('views', {})
        if (token === request) sync(list)
      } catch (error) {
        if (token !== request) return
        failed = true
        refresh()
        notice(error.message)
      }
    }

    /** 同名项目用空间标识区分，显示名称仅在面板内使用。 */
    function projectOptions(items) {
      const projects = new Map()
      for (const { projectKey, projectName } of items) {
        if (projectKey) projects.set(projectKey, projectName || projectKey)
      }
      const groups = Map.groupBy(projects, ([, name]) => name)
      for (const [key, name] of projects) {
        if (groups.get(name).length > 1) projects.set(key, name + ' · ' + key)
      }
      return projects
    }

    /** 编辑时补回未加载的条件，防止保存后扩大筛选范围。 */
    function editor(seed, id) {
      const items = rows()
      const projects = projectOptions(items)
      const nodes = new Map()
      const kinds = new Map(types)
      for (const item of items) {
        const node = item.node || item.status
        const type = typeOf(item.type)
        if (node) nodes.set(node, node)
        if (type && !kinds.has(type)) kinds.set(type, type)
      }
      function select(key, label, choices, value = '') {
        const options = new Map(choices)
        if (value && !options.has(value)) options.set(value, value)
        const html = [...options].map(([k, text]) =>
          `<option value="${esc(k)}"${k === value ? ' selected' : ''}>${esc(text)}</option>`,
        ).join('')
        return `<label>${label}<select name="${key}"${options.size ? '' : ' disabled'}>
          <option value="">不限</option>${html}</select></label>`
      }
      const type = seed.scope === 'bug' ? 'bug' : typeOf(seed.type)
      const star = seed.star || seed.scope === 'star'
      modal(
        id ? '编辑栏目' : '新建栏目',
        `<form class="dv-form" id="dv-form" autocomplete="off">
          <label class="dv-wide">栏目名称<input name="name" maxlength="32" placeholder="给栏目起个名字" value="${esc(seed.name)}"></label>
          ${select('projectKey', '项目', projects, seed.projectKey)}
          ${select('node', '流程节点', nodes, seed.node)}
          ${select('type', '工作项类型', kinds, type)}
          ${select('period', '排期', periods, seed.period)}
          ${select('agent', 'Agent 状态', agents, seed.agent)}
          <label class="dv-star"><input type="checkbox" name="star" ${star ? 'checked' : ''}>仅看星标</label>
          <div class="dv-wide dv-preview" role="status" aria-live="polite"></div>
        </form>`,
        cancel + '<button type="submit" form="dv-form" class="primary" data-view-act="save">保存栏目</button>',
        '同时满足所选条件，栏目仅保存在本机。',
        'views',
      )
      const form = drawer.querySelector('.dv-form')
      const fields = form.elements
      const name = fields.namedItem('name')
      const draft = () => ({
        ...(id ? { id } : {}),
        name: name.value.trim(),
        projectKey: fields.projectKey.value,
        node: fields.node.value,
        type: fields.type.value,
        period: fields.period.value,
        agent: fields.agent.value,
        star: fields.star.checked,
      })
      function preview() {
        const view = draft()
        const items = rows()
        const hits = items.filter((item) => matches(item, view, pinned))
        const total = typeof counts === 'function' ? counts()?.total : counts?.total
        const loaded = total > items.length ? items.length + ' / ' + total : items.length
        const examples = hits.slice(0, 2).map((item) =>
          `<div class="ellipsis">${esc(item.title || '未命名工作项')}</div>`,
        ).join('')
        form.querySelector('.dv-preview').innerHTML =
          `<div class="line">${icon('filter', 15)}匹配 ${hits.length} 条<small>已加载 ${esc(loaded)} 条</small></div>
           ${examples || '<div>暂无匹配待办，可以先保存筛选条件。</div>'}`
      }
      form.onchange = preview
      form.onsubmit = (event) => {
        event.preventDefault()
        const view = draft()
        if (!view.name || views.some((v) => v.name === view.name && v.id !== id)) {
          name.focus()
          notice(view.name ? '栏目名称已存在，请换个名称。' : '请填写栏目名称。')
          return
        }
        write({ op: 'save', view }, form)
      }
      preview()
      name.focus()
    }

    function create(seed = {}) {
      editor(seed)
    }

    function editActive() {
      const view = active()
      if (view) editor(view, view.id)
      else manage()
    }

    function manage() {
      const projects = projectOptions(rows())
      const list = views.map((v, i) => {
        const summary = [
          v.projectKey && (projects.get(v.projectKey) || v.projectKey),
          v.node,
          types.get(v.type) || v.type,
          periods.get(v.period),
          agents.get(v.agent),
          v.star && '仅星标',
        ].filter(Boolean).join(' · ') || '全部待办'
        const action = (key, label, glyph, disabled = false) =>
          `<button type="button" class="symbol" data-view-act="${key}" title="${label}"
            aria-label="${label}「${esc(v.name)}」"${disabled ? ' disabled' : ''}>${glyph}</button>`
        return `<div class="dv-entry" draggable="true" data-view-id="${esc(v.id)}">
          <div class="grow"><strong>${esc(v.name)}</strong><small title="${esc(summary)}">${esc(summary)}</small></div>
          ${action('up', '上移', icon('up'), !i)}
          ${action('down', '下移', icon('down'), i === views.length - 1)}
          ${action('edit', '编辑栏目', icon('edit', 15))}
          ${action('delete', '删除栏目', trash)}</div>`
      }).join('')
      modal(
        '管理栏目',
        list || '<p class="hint">还没有栏目。新建栏目，保存常用的筛选条件。</p>',
        `<button type="button" class="secondary" data-view-act="new">${plus}新建栏目</button>
         <button type="button" class="primary" data-do="close">完成</button>`,
        list ? '拖动栏目或使用上下箭头调整顺序。' : '',
        'views',
      )
    }

    function confirmDelete(view) {
      modal(
        '删除栏目？',
        `<p>删除「${esc(view.name)}」后，原工作项和星标都会保留。</p>`,
        `<button type="button" class="secondary" data-view-act="manage">取消</button>
         <button type="button" class="secondary dv-danger" data-view-act="confirm"
           data-view-id="${esc(view.id)}">删除栏目</button>`,
        '',
        'views',
      )
    }

    /** 等写入成功后再更新选择。请求期间关闭或切换弹层，不抢回焦点。 */
    async function write(input, source) {
      if (busy) return notice('正在保存栏目，请稍后重试。')
      busy = true
      request++
      const inDrawer = drawer.contains(source)
      const scroll = drawer.querySelector('.scroll')?.scrollTop
      source.setAttribute('aria-busy', 'true')
      const submit = input.op === 'save' && drawer.querySelector('[data-view-act="save"]')
      if (submit) {
        submit.disabled = true
        source.inert = true
      }
      try {
        const list = await rpc('views', input)
        const here = inDrawer && drawer.open && source.isConnected
        if (here && input.op === 'save') {
          const saved = list.find((v) => v.name === input.view.name)
          drawer.close()
          sync(list, saved?.id)
          notice('栏目已保存')
          return
        }
        sync(list)
        if (here) {
          manage()
          drawer.querySelector('.scroll').scrollTop = scroll
          const row = [...drawer.querySelectorAll('.dv-entry')].find((el) => el.dataset.viewId === input.id)
          if (row) {
            const buttons = [...row.querySelectorAll('button:enabled')]
            const next = buttons.find((button) => button.dataset.viewAct === source.dataset.viewAct)
            ;(next || buttons[0]).focus()
          }
        } else if (input.op === 'move' && !inDrawer) {
          tab(input.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      } catch (error) {
        if (!inDrawer || source.isConnected) notice(error.message)
      } finally {
        source.removeAttribute('aria-busy')
        if (submit) {
          submit.disabled = false
          source.inert = false
        }
        busy = false
        if (reload) {
          reload = false
          init()
        }
      }
    }

    function click(event) {
      const button = event.target.closest('[data-view-act]')
      if (!button || button.disabled) return
      const action = button.dataset.viewAct
      if (action === 'retry') return init()
      if (action === 'manage') return manage()
      if (action === 'new') return create()
      if (action === 'save') return
      const id = viewItem(button)?.dataset.viewId
      const index = views.findIndex((v) => v.id === id)
      if (index < 0) {
        manage()
        return notice('该栏目已在其他面板删除。')
      }
      const view = views[index]
      switch (action) {
        case 'select':
          if (selected === id) {
            reset()
            change(null, true)
          } else selectView(id)
          break
        case 'edit':
          editor(view, id)
          break
        case 'delete':
          confirmDelete(view)
          break
        case 'confirm':
          write({ op: 'delete', id }, button)
          break
        case 'up':
        case 'down': {
          const target = views[index + (action === 'up' ? -1 : 1)]
          if (target) write({ op: 'move', id, targetId: target.id }, button)
          break
        }
      }
    }

    /** 只接受当前列表内部的拖动，不向系统拖放区传入业务内容。 */
    function sortable(root) {
      let source, target
      const row = (event) => viewItem(event.target)?.closest('[draggable="true"][data-view-id]')
      function clear() {
        if (target) delete target.dataset.viewDrop
        source = target = null
      }
      root.addEventListener('click', click)
      root.addEventListener('dragstart', (event) => {
        source = row(event)
        if (!source) return
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('application/x-desk-view', 'move')
      })
      root.addEventListener('dragover', (event) => {
        if (!source?.isConnected) return
        event.preventDefault()
        if (target) delete target.dataset.viewDrop
        target = row(event)
        if (target && target !== source)
          target.dataset.viewDrop = source.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING
            ? 'after' : 'before'
      })
      root.addEventListener('drop', (event) => {
        if (!source?.isConnected) return
        event.preventDefault()
        const dest = row(event)
        if (dest && dest !== source)
          write({ op: 'move', id: source.dataset.viewId, targetId: dest.dataset.viewId }, source)
        clear()
      })
      root.addEventListener('dragend', clear)
    }

    sortable(host)
    sortable(drawer)
    if (window.orca?.storage)
      window.orca?.storage?.onDidChange?.(({ key }) => {
        if (key === 'views') init()
      })

    return {
      init, refresh, reset, manage, create, active, editActive,
      select: selectView,
      list: () => views.map((v) => ({ ...v })),
    }
  }

  window.DeskViews = { mount, matches }
})()
