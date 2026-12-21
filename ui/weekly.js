;(() => {
  'use strict'

  // 同一面板重新挂载可续写，不同面板不共享草稿。
  const panels = new WeakMap()
  const states = new Map([
    ['working', 'Agent 执行中'],
    ['waiting', 'Agent 等待中'],
    ['blocked', 'Agent 受阻'],
    ['done', 'Agent 本轮结束，结果待核对'],
  ])
  const pad = (n) => String(n).padStart(2, '0')
  const date = (d) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
  const clean = (s) =>
    String(s ?? '')
      .replace(/\s+/g, ' ')
      .trim()
  const key = (item) => JSON.stringify([item.projectKey, String(item.id)])

  /** 用本地日历推算半开区间，夏令时切换日不一定有 24 小时。 */
  function weekOf(now, from) {
    const start = new Date(from + 'T00:00:00')
    const day = (offset) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset)
    const end = day(7).getTime()
    return {
      from,
      to: date(day(6)),
      previous: end <= now,
      contains: (stamp) =>
        Number.isSafeInteger(stamp) && stamp >= start.getTime() && stamp < end && stamp <= now,
    }
  }

  function stamp(ms) {
    const d = new Date(ms)
    return (
      pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    )
  }

  /** 派发和状态开始可以分别属于两周。无时间的实时状态只能描述本周此刻。 */
  function eventFor(row, week) {
    if (!Number.isSafeInteger(row.at) || row.at <= 0) return
    const launch = week.contains(row.at)
    const state = row.available && states.get(row.state)
    const update = state && week.contains(row.stateAt) && row.stateAt >= row.at
    if (!launch && !update) return
    const current = !week.previous && row.stateAt == null && state
    const when = launch ? stamp(row.at) + ' 派发' : '此前派发'
    let status = '当周状态未知'
    if (update) {
      const sameDay = date(new Date(row.at)) === date(new Date(row.stateAt))
      const time = sameDay ? stamp(row.stateAt).slice(6) : stamp(row.stateAt)
      status = (row.stateAt === row.at ? '' : time + ' ') + state
    } else if (current) status = '当前 ' + state
    else if (!week.previous && row.available === false) status = '工作区不可用，状态未知'
    return {
      time: update ? row.stateAt : row.at,
      text: when + ' · ' + status,
      attention: Boolean((update || current) && ['waiting', 'blocked'].includes(row.state)),
    }
  }

  /** 选择区只保留周报字段，待办的当前节点仅供辨认，不写入历史进展。 */
  function choice(item, id, todo) {
    return {
      key: (todo ? 'todo' : 'activity') + id,
      title: clean(item.title) || '未命名工作项',
      project: clean(item.projectName) || clean(item.projectKey),
      number: clean(item.id),
      stage: todo ? clean(item.node || item.status) : '',
      events: [],
    }
  }

  /** 按项目和单号归并多次派发，待办仅补充未出现在当周记录中的工作项。 */
  function collect(week, records, rows) {
    const seen = new Set()
    const groups = new Map()
    const events = []
    for (const row of records) {
      if (!row?.projectKey || !row.id || (row.uid && seen.has(row.uid))) continue
      const event = eventFor(row, week)
      if (!event) continue
      seen.add(row.uid)
      events.push({ row, event })
    }
    events.sort((a, b) => b.event.time - a.event.time)
    for (const { row, event } of events) {
      const id = key(row)
      if (!groups.has(id)) groups.set(id, choice(row, id, false))
      groups.get(id).events.push(event)
    }
    const activity = [...groups.values()]
    const todos = []
    for (const item of rows) {
      if (!item?.projectKey || !item.id) continue
      const id = key(item)
      if (groups.has(id)) continue
      const entry = choice(item, id, true)
      groups.set(id, entry)
      todos.push(entry)
    }
    return { activity, todos }
  }

  /** 业务字段和进展按纯文本写入 Markdown，只有草稿编辑框接受原始 Markdown。 */
  function plain(text) {
    return clean(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/[\\`*_{}[\]()#+!|~]/g, '\\$&')
      .replace(/^-/, '\\-')
      .replace(/^(\d+)\.(?=\s)/, '$1\\.')
  }

  function report(week, chosen, notes) {
    const sections = ['# 研发周报 · ' + week.from + ' 至 ' + week.to]
    const progress = notes
      .split(/\r?\n/)
      .map(plain)
      .filter(Boolean)
      .map((s) => '- ' + s)
    const activity = [],
      attention = [],
      todos = []
    for (const row of chosen) {
      const title =
        '- **' + plain(row.title) + '**（' + plain(row.project) + ' · #' + plain(row.number) + '）'
      if (!row.events.length) {
        todos.push(title)
        continue
      }
      const group = row.events.some((e) => e.attention) ? attention : activity
      const details = row.events.map((e) => e.text)
      group.push(title + (details.length > 1 ? '\n  - ' + details.join('\n  - ') : ' · ' + details[0]))
    }
    for (const [name, lines] of [
      ['工作进展', progress],
      ['开发记录', activity],
      ['风险与待确认', attention],
      ['补充待办（当周未见派发记录）', todos],
    ]) {
      if (lines.length) sections.push('## ' + name + '\n\n' + lines.join('\n'))
    }
    return sections.length > 1 ? sections.join('\n\n') : ''
  }

  /** 仅由导出按钮触发。宿主取消或报错时不能再发起第二次下载。 */
  async function save(data, from) {
    const suggestedName = '研发周报-' + from + '.md'
    const mimeType = 'text/markdown'
    if (window.orca?.files?.saveAs) {
      const result = await window.orca.files.saveAs({ suggestedName, mimeType, data })
      if (result?.status === 'saved') return '周报已保存。'
      if (result?.status === 'cancelled') return '已取消导出。'
      throw new Error()
    }
    if (window.orca || window.top !== window) return '当前面板不支持导出，请复制周报。'
    const link = document.createElement('a')
    if (!('download' in link)) return '当前浏览器不支持下载，请复制周报。'
    const url = URL.createObjectURL(new Blob([data], { type: mimeType + ';charset=utf-8' }))
    try {
      link.href = url
      link.download = suggestedName
      document.body.append(link)
      link.click()
      return '已发起 Markdown 下载。'
    } finally {
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }

  function mount({ host, esc, icon, notice, rows, records }) {
    const panel = panels.get(host) ?? { drafts: new Map() }
    panels.set(host, panel)
    const { drafts } = panel
    host.classList.add('desk-weekly')
    host.innerHTML = `<div class="dw-page">
      <header class="dw-head">
        <h2>每周总结</h2>
        <span class="dw-range">${icon('calendar', 16)}<span data-weekly="range"></span></span>
        <div class="dw-period" role="group" aria-label="选择周报时间">
          <button type="button" data-weekly="current">本周</button>
          <button type="button" data-weekly="previous">上周</button>
        </div>
        <select data-weekly="older" aria-label="更早的草稿（按周一日期）" hidden></select>
      </header>
      <div class="dw-layout">
        <section class="dw-sources">
          <div class="dw-bar">
            <h3>开发记录</h3>
            <span class="hint" data-weekly="count"></span>
            <button type="button" class="smallbtn" data-weekly="toggle"></button>
          </div>
          <div class="dw-list" data-weekly="activity"></div>
          <details data-weekly="extras">
            <summary>从待办补充 <span class="hint" data-weekly="extra-count"></span>${icon('down', 15)}</summary>
            <p class="hint" data-weekly="scope">只列出已加载且当周未见派发记录的待办。</p>
            <input type="search" data-weekly="filter" aria-label="搜索补充待办" placeholder="搜索标题、项目或单号" autocomplete="off">
            <div class="dw-list" data-weekly="todos"></div>
          </details>
          <label class="dw-notes">手动填写进展
            <textarea rows="3" data-weekly="notes" autocomplete="off" placeholder="一行写一条，也可只用填写的进展生成周报。" spellcheck="false"></textarea>
          </label>
          <button type="button" class="primary" data-weekly="generate">${icon('edit', 16)}<span data-weekly="action"></span></button>
          <div class="dw-confirm" data-weekly="confirm" hidden>
            <p role="alert">重新生成会覆盖手动编辑的内容。仅保留最近一次替换前的草稿。</p>
            <button type="button" class="secondary" data-weekly="cancel">保留草稿</button>
            <button type="button" class="primary" data-weekly="replace">确认替换</button>
          </div>
        </section>
        <section class="dw-paper">
          <div class="dw-bar">
            <h3>周报草稿</h3>
            <button type="button" class="secondary" data-weekly="copy" aria-label="复制周报">${icon('copy', 15)}复制</button>
            <button type="button" class="secondary" data-weekly="export">${icon('file', 15)}导出 Markdown</button>
          </div>
          <div class="dw-status">
            <p class="hint" data-weekly="hint" role="status"></p>
            <button type="button" class="smallbtn" data-weekly="restore" hidden>撤销替换</button>
          </div>
          <textarea data-weekly="draft" autocomplete="off" spellcheck="false" aria-label="周报内容" placeholder="勾选记录或填写进展，生成周报草稿。&#10;也可以直接在此撰写 Markdown。"></textarea>
          <footer class="hint">仅在当前面板保留，关闭前请复制或导出。<span data-weekly="length"></span></footer>
        </section>
      </div>
    </div>`

    const el = (name) => host.querySelector('[data-weekly="' + name + '"]')
    let editor = el('draft')
    let notes = el('notes')
    let filter = el('filter')
    let week,
      draft,
      sources,
      rendered
    const selected = (row) => draft.picks.get(row.key) ?? Boolean(row.events.length)

    function option(row, index) {
      const details = row.events
        .map((e) => `<span class="dw-event${e.attention ? ' caution' : ''}">${esc(e.text)}</span>`)
        .join('')
      const stage = row.stage
      return `<label class="dw-option">
        <input type="checkbox" data-weekly-pick="${index}" ${selected(row) ? 'checked' : ''}>
        <span><strong>${esc(row.title)}</strong>
          <span class="hint">${esc(row.project)} · #${esc(row.number)}${stage ? ' · 当前节点 ' + esc(stage) : ''}</span>
          ${details}
        </span>
      </label>`
    }

    function renderTodos() {
      const query = filter.value.trim().toLowerCase()
      const items = sources.todos
        .map((row, i) =>
          !query || [row.project, row.title, '#' + row.number].join(' ').toLowerCase().includes(query)
            ? option(row, i)
            : '',
        )
        .join('')
      el('todos').innerHTML = items || '<p class="hint">没有匹配的待办。</p>'
    }

    /** 来源刷新只更新选择区和提示，避免打断输入法、光标和撤销记录。 */
    function sync() {
      const items = sources.activity.filter(selected)
      const extras = sources.todos.filter(selected)
      const total = sources.activity.length
      el('count').textContent = '已选 ' + items.length + ' / ' + total
      el('toggle').hidden = !total
      el('toggle').textContent = items.length === total ? '取消全选' : '全选'
      el('extra-count').textContent = '已选 ' + extras.length + ' / ' + sources.todos.length
      rendered = report(week, [...items, ...extras], draft.notes)
      el('generate').disabled = !rendered
      updateDraft()
    }

    const needsConfirmation = () => draft.text.trim() && draft.text !== draft.base && draft.text !== rendered

    function updateDraft() {
      el('action').textContent = draft.text.trim() ? '重新生成' : '生成周报草稿'
      el('copy').disabled = !draft.text.trim()
      el('export').disabled = Boolean(draft.saving) || !draft.text.trim()
      el('restore').hidden = !draft.backup
      el('restore').textContent = draft.restored ? '返回新版' : '撤销替换'
      el('length').textContent = draft.text.length + ' 字'
      const changed = draft.base && rendered !== draft.base && draft.text && draft.text !== rendered
      el('hint').classList.toggle('caution', Boolean(changed))
      let hint = '在本地按已选内容整理，导出前请核对实际交付情况。'
      if (needsConfirmation())
        hint = changed ? '记录或进展已变化，手动编辑的草稿已保留。' : '已手动编辑，重新生成前需确认替换。'
      else if (changed)
        hint = rendered
          ? '记录或进展已变化，重新生成可更新草稿。'
          : '没有选中的材料，原草稿仍保留。可重新勾选或填写进展。'
      if (el('hint').textContent !== hint) el('hint').textContent = hint
      el('confirm').hidden = true
      el('generate').hidden = false
    }

    /** 切周时替换输入框，避免系统撤销将另一周的内容带回来。 */
    function renew(field) {
      const next = field.cloneNode(false)
      next.oninput = field.oninput
      field.replaceWith(next)
      return next
    }

    function refresh(target = panel.monday) {
      const now = Date.now()
      const d = new Date(now)
      const monday = d.getDate() - ((d.getDay() + 6) % 7)
      const current = date(new Date(d.getFullYear(), d.getMonth(), monday))
      const last = date(new Date(d.getFullYear(), d.getMonth(), monday - 7))

      // 跨周只清理空白页，旧稿按原周一日期继续编辑。
      const older = []
      for (const [id, entry] of drafts) {
        if (id === current || id === last) continue
        if (entry.text || entry.notes || entry.backup || entry.picks.size) older.push(id)
        else drafts.delete(id)
      }
      const from = target === 'previous' ? last : drafts.has(target) ? target : current
      const picker = el('older')
      picker.hidden = !older.length
      picker.innerHTML =
        '<option value="" disabled>更早的草稿</option>' +
        older.sort().reverse().map((id) => `<option value="${id}">${id} 起</option>`).join('')
      picker.value = older.includes(from) ? from : ''
      week = weekOf(now, from)
      panel.monday = week.from
      if (!drafts.has(week.from)) drafts.set(week.from, { picks: new Map(), notes: '', text: '', base: '' })
      const switching = draft !== drafts.get(week.from)
      if (switching) {
        if (draft) {
          draft.expanded = el('extras').open
          draft.cursor = [editor.selectionStart, editor.selectionEnd]
          draft.scroll = editor.scrollTop
          editor = renew(editor)
          notes = renew(notes)
          filter = renew(filter)
        }
        draft = drafts.get(week.from)
        editor.value = draft.text
        if (draft.cursor) editor.setSelectionRange(...draft.cursor)
        editor.scrollTop = draft.scroll || 0
        notes.value = draft.notes
        filter.value = draft.filter || ''
        el('extras').open = Boolean(draft.expanded)
      }
      el('range').textContent = week.from + ' 至 ' + week.to
      el('current').setAttribute('aria-pressed', String(week.from === current))
      el('previous').setAttribute('aria-pressed', String(week.from === last))

      const history = records() ?? []
      const loaded = rows() ?? []
      sources = collect(week, history, loaded)
      const empty = !history.length ? '暂无已加载的开发记录' : '所选周暂无开发记录'
      el('activity').innerHTML =
        sources.activity.map(option).join('') ||
        `<p class="hint">${empty}。可从待办补充，或直接填写进展。</p>`
      el('scope').hidden = filter.hidden = !sources.todos.length
      if (sources.todos.length) renderTodos()
      else
        el('todos').innerHTML = loaded.length
          ? '<p class="hint">已加载的待办均有当周记录。</p>'
          : '<p class="hint">暂无已加载的待办，请先同步待办。</p>'
      sync()
    }

    /** 只交换正文与生成基准，勾选和进展仍用于下一次生成。 */
    function replace(next) {
      const restoring = next === draft.backup
      if (next.text !== draft.text) {
        if (draft.text.trim() || restoring) {
          draft.backup = { text: draft.text, base: draft.base }
          draft.restored = restoring && !draft.restored
        }
        editor.value = draft.text = next.text
      }
      draft.base = next.base
      editor.scrollTop = 0
      updateDraft()
      editor.focus({ preventScroll: true })
      editor.scrollIntoView({ block: 'nearest' })
    }

    el('current').onclick = () => refresh('current')
    el('previous').onclick = () => refresh('previous')
    el('older').onchange = () => refresh(el('older').value)
    for (const name of ['activity', 'todos']) {
      el(name).onchange = ({ target }) => {
        const row = sources[name][target.dataset.weeklyPick]
        if (!row) return
        draft.picks.set(row.key, target.checked)
        sync()
      }
    }
    el('toggle').onclick = () => {
      const checked = !sources.activity.every(selected)
      for (const row of sources.activity) draft.picks.set(row.key, checked)
      el('activity').innerHTML = sources.activity.map(option).join('')
      sync()
    }
    filter.oninput = () => {
      draft.filter = filter.value
      renderTodos()
    }
    notes.oninput = () => {
      draft.notes = notes.value
      sync()
    }
    editor.oninput = () => {
      draft.text = editor.value
      updateDraft()
    }
    el('generate').onclick = () => {
      if (!rendered) return
      if (!needsConfirmation()) return replace({ text: rendered, base: rendered })
      el('generate').hidden = true
      el('confirm').hidden = false
      el('cancel').focus()
    }
    el('cancel').onclick = () => {
      sync()
      el('generate').focus()
    }
    el('replace').onclick = () => {
      if (!el('confirm').hidden && rendered) replace({ text: rendered, base: rendered })
    }
    el('restore').onclick = () => {
      if (draft.backup) replace(draft.backup)
    }

    /** 延迟返回的复制或导出结果不能打断另一周、另一版或重新挂载后的编辑。 */
    const current = (target, text) =>
      target === draft && editor === el('draft') && !host.hidden && editor.value === text
    el('copy').onclick = async () => {
      const target = draft
      const { text } = target
      if (!text.trim()) return
      try {
        await navigator.clipboard.writeText(text)
        if (current(target, text)) notice('已复制周报。')
      } catch {
        if (!current(target, text)) return
        editor.focus()
        editor.select()
        notice('周报已选中，请按 ⌘C 或 Ctrl+C 复制。')
      }
    }
    el('export').onclick = async () => {
      if (draft.saving || !draft.text.trim()) return
      const target = draft
      const { text } = target
      target.saving = el('export').disabled = true
      try {
        const result = await save(text, week.from)
        if (current(target, text)) notice(result)
      } catch {
        if (current(target, text)) notice('导出未成功，草稿已保留。请重试或复制周报。')
      } finally {
        target.saving = false
        if (drafts.get(panel.monday) === target) el('export').disabled = !target.text.trim()
      }
    }
    refresh()
    return { refresh: () => refresh() }
  }

  window.DeskWeekly = { mount }
})()
