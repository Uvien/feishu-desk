;(() => {
  'use strict'

  const $ = (selector) => document.querySelector('#drawer ' + selector)
  const cancel = '<button type="button" class="secondary" data-do="close">取消</button>'
  const variables = [
    ['工作项标题', '{{workitem.title}}'],
    ['工作项编号', '{{workitem.id}}'],
    ['工作项链接', '{{workitem.url}}'],
    ['工作区名称', '{{workspace}}'],
  ]
  const templates = {
    analysis: {
      title: '需求分析', glyph: 'file', summary: '梳理范围和验收条件',
      instruction: '只做分析，不修改文件。结合工作项、已选资料和项目现状，梳理目标、影响范围和边界条件，列出可验证的验收条件和待确认问题。',
    },
    bug: {
      title: 'Bug 定位', glyph: 'bug', summary: '查找触发条件和根因',
      instruction: '只做定位，不修改文件。对比预期和实际表现，梳理复现条件，排查相关代码、配置或数据。列出证据，区分已确认的原因与推测，给出验证方法和修复建议。',
    },
    build: {
      title: '开发实现', glyph: 'code', summary: '修改代码并运行测试',
      instruction: '遵循项目规范，按已确认的需求或修复方案完成开发。补充并运行相关测试，说明改动、验证结果和剩余风险。缺少关键信息时先提问，不要自行提交或推送。',
    },
    test: {
      title: '测试用例',
      instruction: '按正常流程、边界条件和回归风险整理可执行的测试用例，列出前置条件与预期结果。不要改动文件。',
    },
    personal: { title: '个人模板' },
  }
  // 草稿随编辑框和预览节点传递，关闭弹窗后不保留到下一次派发。
  const drafts = new WeakMap()
  const byteLimit = 32 * 1024
  const scopeWarning = '<div class="compose-risk">不勾选文档正文也会传出工作项原始描述及其中的链接。</div>'
  const encoder = new TextEncoder()
  const bytes = (text) => encoder.encode(text ?? '').length
  const size = (n) => (n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KiB')

  function workspaceField(icon) {
    return `<div>
      <div class="compose-heading">
        <label for="ws">${icon('workspace', 16)}本机工作区</label>
        <div class="compose-filter">${icon('search', 14)}
          <input type="search" autocomplete="off" placeholder="筛选名称或分支" aria-label="按项目、工作区或分支筛选" aria-controls="ws">
        </div>
      </div>
      <select id="ws"></select>
    </div>`
  }

  /** 逐项核验，兼容只提供首项核验标志的工作区列表。 */
  function needsCheck({ targets, data }, id) {
    return !!id && (targets.verifyIds?.includes(id) || (targets.verifyBinding && id === data.saved?.workspaceId))
  }

  /** 筛选只缩小候选范围，清空关键词时恢复上次明确选中的工作区。 */
  function setupWorkspace(ctx, selected, overLimit) {
    const { targets, option, bindings, previous } = ctx
    const search = $('.compose-filter input')
    const select = $('#ws')
    const summary = $('#ws-summary')
    const agent = $('#agent')
    const submit = $('.foot .primary')
    const bound = new Set(bindings.map((w) => w.workspaceId))
    // 更改时允许原地重核，新增和替换均排除其他已关联项。派发可临时选任一本机目标。
    const candidates = targets.workspaces.filter((w) => agent || !bound.has(w.id) || w.id === previous?.workspaceId)
    const choices = candidates.map(({ id, name, project, branch }) => {
      const label = [...new Set([project, name, branch].filter(Boolean))].join(' / ') || id
      const tag = bound.has(id)
        ? needsCheck(ctx, id) ? ' · 需复核' : ' · 已关联'
        : agent && bound.size > 1 ? ' · 临时' : id === targets.currentId ? ' · 当前' : ''
      return { id, label: label + tag, key: (label + ' ' + id).toLowerCase() }
    })

    function updateTarget() {
      select.title = select.selectedOptions[0].textContent
      // 窄窗下选项会被截断，保存前允许核对完整名称、分支和同名工作区的 ID。
      if (summary) {
        summary.hidden = !select.value
        summary.textContent = select.value ? select.title + ' · ID ' + select.value : ''
        summary.classList.toggle('verify', !!needsCheck(ctx, select.value))
      }
      const blocked = overLimit?.()
      // 预览或保存期间由宿主锁定按钮，改动筛选条件不能提前解锁。
      if (!submit.hasAttribute('aria-busy'))
        submit.disabled = !select.value || (agent !== null && !agent.value) || !!blocked
    }

    function filter() {
      const query = search.value.trim().toLowerCase()
      const words = query.split(/\s+/)
      const matches = query ? choices.filter(({ key }) => words.every((word) => key.includes(word))) : choices
      let hint = '请选择工作区'
      if (!choices.length) hint = targets.workspaces.length ? '没有其他可关联的工作区' : '暂无本机工作区'
      else if (!matches.length) hint = '没有匹配的工作区'
      else if (query) hint = `找到 ${matches.length} 个工作区，请选择`
      else if (agent && bound.size > 1) hint = '请选择本次派发的工作区'
      else if (needsCheck(ctx, agent ? ctx.data.saved?.workspaceId : previous?.workspaceId))
        hint = '请核对关联工作区并重新选择'
      else if (selected && !choices.some((w) => w.id === selected)) hint = '工作区已不可用，请重新选择'

      select.innerHTML =
        option('', hint) + matches.map((w) => option(w.id, w.label, w.id === selected)).join('')
      select.disabled = !matches.length
      updateTarget()
    }
    search.disabled = !choices.length
    search.oninput = filter
    select.onchange = () => {
      selected = select.value
      updateTarget()
    }
    if (agent) agent.onchange = updateTarget
    filter()
    return updateTarget
  }

  function choose(ctx) {
    const { modal, esc, icon, data, targets, previous, adding, bindings } = ctx
    const check = needsCheck(ctx, previous?.workspaceId)
    const original = previous && [previous.project, previous.name, previous.branch, 'ID ' + previous.workspaceId]
      .filter(Boolean).join(' / ')
    modal(
      adding ? '新增关联工作区' : previous ? '更改关联工作区' : '关联工作区',
      `<div class="compose">
        ${previous ? `<div class="compose-bound"><span>原关联</span>${esc(original)}</div>` : ''}
        ${workspaceField(icon)}
        <p id="ws-summary" class="hint" role="status" hidden></p>
        ${check ? '<p class="hint caution">原关联需复核，请重新选择工作区并确认分支。</p>' : ''}
        <p class="hint">${adding ? '最多关联 12 个本机工作区。新增后，派发时需手动选择一个目标。'
          : bindings.length > 1 ? '更改或解除只影响上方的原关联，其他工作区保持不变。'
            : '关联仅保存在本机。只有一个关联时，派发会默认选中已核验的工作区。'}</p>
      </div>`,
      (previous ? '<button type="button" class="compose-unbind" data-do="unbind">解除关联</button>' : '') +
        `<div class="grow"></div>${cancel}<button type="button" class="primary" data-do="bind">保存关联</button>`,
      data.item.title,
      'choose',
    )
    const select = $('#ws')
    select.dataset.operation = adding ? 'add' : 'replace'
    if (previous) select.dataset.previousId = previous.workspaceId
    setupWorkspace(ctx, adding || check ? '' : previous?.workspaceId || targets.currentId)
  }

  function editor(id, title, placeholder = '') {
    return `<div class="compose-editor">
      <div class="compose-heading">
        <label for="${id}">${title}</label>
        <span class="compose-count"></span>
      </div>
      <textarea id="${id}" rows="6" maxlength="3000" placeholder="${placeholder}"></textarea>
    </div>`
  }

  function trackLength(field) {
    const count = $('.compose-count')
    const update = () => {
      const left = field.maxLength - field.value.length
      count.textContent = left <= 200 ? `还可输入 ${left} 字符` : `${field.value.length} / ${field.maxLength}`
      count.classList.toggle('at-limit', left <= 200)
    }
    field.addEventListener('input', update)
    update()
    return update
  }

  /** 常用任务并排显示，辅助模板共用同一组选中状态与草稿。 */
  function taskPicker(icon) {
    const main = [], other = []
    for (const [key, { title, glyph, summary }] of Object.entries(templates)) {
      const start = `<button type="button" data-mode="${key}" aria-label="${title}">`
      if (glyph) {
        main.push(`${start}<span>${icon(glyph, 17)}${title}${icon('check', 15)}</span>
          <small>${summary}</small></button>`)
      } else {
        other.push(`${start}${icon('check', 14)}${title}</button>`)
      }
    }
    return `<div class="compose-modes" role="group" aria-label="本次任务">
      <div class="compose-heading">本次任务<div class="compose-other">${other.join('')}</div></div>
      <div class="compose-main">${main.join('')}</div>
    </div>`
  }

  function config(ctx) {
    const { modal, esc, icon, option, mode, draft, custom, targets, chosen, data, docs } = ctx
    const { agents } = targets
    const agent = chosen.agent || agents[0]?.id
    const multiple = ctx.bindings.length > 1
    const manual = multiple || needsCheck(ctx, data.saved?.workspaceId)
    const workspaceId = chosen.workspaceId ?? (manual ? '' : data.saved?.workspaceId ?? targets.currentId)
    // 仅预览返回和目标刷新延续本次编辑。重新打开配置时从模板开始。
    const resume = chosen.workspaceId !== undefined && drafts.get($('#instruction') || $('.prompt'))
    const state = resume || {
      workspaceId,
      byWorkspace: new Map(),
      values: new Map(),
      // 当前弹窗维护选材列表，取消勾选后仍可恢复。
      files: docs.flatMap((entry, index) =>
        entry.checked ? [{ index, entry, length: bytes(window.DeskSections.text(entry.doc, entry.selected ?? null)) }] : [],
      ),
    }
    const { files } = state
    let reading = false
    modal(
      '交给 Agent',
      `<div class="compose">
        ${taskPicker(icon)}
        <div class="compose-targets">
          ${workspaceField(icon)}
          <div>
            <div class="compose-heading"><label for="agent">${icon('agent', 16)}本机 Agent</label></div>
            <select id="agent" ${agents.length ? '' : 'disabled'}>
              ${agents.some((a) => a.id === agent) ? '' : option('', agents.length ? '请选择 Agent' : '暂无可用 Agent')}
              ${agents.map((a) => option(a.id, a.name, a.id === agent)).join('')}
            </select>
          </div>
        </div>
        ${multiple ? '<p class="compose-pick-note hint">本次只派发到一个工作区。可临时选择其他工作区，切换目标时指令分别保留。</p>' : ''}
        ${manual ? '<p id="ws-summary" class="hint" role="status" hidden></p>' : ''}
        <div>
          ${editor('instruction', '本次指令<span class="hint">切换任务保留草稿</span>')}
          <p class="compose-fields hint" id="build-note" hidden>将新建会话。请在指令中补充已确认的结论和验收条件，旧对话不会自动带入。</p>
        </div>
        <div id="handoff-materials">${materials(ctx, files, true)}</div>
      </div>`,
      `<span class="compose-budget hint" role="status" title="预览时另计变量展开、转义和附加字段"></span>
       ${cancel}<button type="button" class="primary" data-do="review">预览任务 <kbd>${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} ↵</kbd></button>`,
      `#${data.item.id} · ${data.item.title || '未命名工作项'}`,
      'config',
    )
    const field = $('#instruction')
    const buttons = $('.compose-modes').querySelectorAll('[data-mode]')
    const update = trackLength(field)
    drafts.set(field, state)
    if (draft != null) state.values.set(mode, draft)

    const description = bytes(data.item.description)
    const budget = $('.compose-budget')
    /** 仅按已知原文拦截必然超限的请求，变量展开和转义由宿主在预览时复核。 */
    function overLimit() {
      const selected = files.filter(({ entry }) => entry.checked)
      const total = selected.reduce((sum, file) => sum + file.length, description + bytes(field.value.trim()))
      const empty = selected.some(({ entry }) => entry.selected?.length === 0)
      const near = total >= 28 * 1024
      let message = '上限 32 KiB，以预览为准'
      if (selected.length > 20) message = '最多带入 20 篇，请取消部分正文'
      else if (empty) message = '每篇已勾选文档请至少选择一节，或取消带入该文档'
      else if (description > byteLimit) message = '原始描述超出 32 KiB，请在飞书精简后刷新'
      else if (total > byteLimit)
        message = selected.length
          ? '超出 32 KiB，请按章节选取或取消部分正文'
          : '超出 32 KiB，请缩短指令或精简原始描述'
      else if (near) message = '接近 32 KiB，请为变量和附加字段预留空间'
      const blocked = reading || empty || total > byteLimit || selected.length > 20
      $('.compose-included').textContent = `${selected.length} 篇文档正文`
      budget.textContent = reading ? '正在读取文档…' : `原文与指令 ${size(total)} · ${message}`
      budget.classList.toggle('caution', near && !blocked)
      budget.classList.toggle('err', blocked)
      return blocked
    }
    const refresh = setupWorkspace(ctx, workspaceId, overLimit)
    field.addEventListener('input', refresh)
    function mountMaterials() {
      for (const file of files) {
        const { entry, index } = file
        const picker = $('[data-compose-sections="' + index + '"]')
        if (!picker) continue
        window.DeskSections.mount(picker, {
          doc: entry.doc, selected: entry.selected ?? null,
          onChange(ids) {
            entry.selected = ids
            file.length = bytes(window.DeskSections.text(entry.doc, ids))
            $('[data-file-size="' + index + '"]').textContent = size(file.length)
            ctx.renderDocs()
            refresh()
          },
        })
      }
      for (const box of $('.compose-files').querySelectorAll('input')) {
        box.onchange = () => {
          docs[box.value].checked = box.checked
          ctx.renderDocs()
          const group = $('[data-section-group="' + box.value + '"]')
          if (group) group.hidden = !box.checked
          refresh()
        }
      }
      const picker = $('.compose-add')
      if (!picker) return
      picker.onclick = async (event) => {
        const button = event.target.closest('[data-add-doc]')
        if (!button || reading) return
        const index = Number(button.dataset.addDoc)
        const entry = docs[index]
        reading = true
        picker.inert = true
        refresh()
        const current = () => button.isConnected && ctx.drawer.open && ctx.isCurrent()
        try {
          await ctx.readDoc(index, { accept: current })
          if (!current() || !entry.checked) return
          const content = window.DeskSections.text(entry.doc, entry.selected ?? null)
          files.push({ index, entry, length: bytes(content) })
          files.sort((a, b) => a.index - b.index)
          $('#msg').textContent = ''
          $('#handoff-materials').innerHTML = materials(ctx, files, true)
          mountMaterials()
          $('.compose-files input[value="' + index + '"]').focus()
        } finally {
          reading = false
          picker.inert = false
          if (field.isConnected && ctx.drawer.open) refresh()
        }
      }
    }
    mountMaterials()

    /** 首次选目标时保留预先填写的指令，此后按工作区和模板分别恢复草稿。 */
    function switchMode(key, target = state.workspaceId) {
      const previous = field.dataset.mode
      if (previous === key && target === state.workspaceId) return
      if (previous) state.values.set(previous, field.value)
      if (target !== state.workspaceId) {
        if (state.workspaceId) {
          state.byWorkspace.set(state.workspaceId, state.values)
          state.values = state.byWorkspace.get(target) ?? new Map()
        }
        state.workspaceId = target
      }
      field.dataset.mode = key
      $('#build-note').hidden = key !== 'build'
      field.value = state.values.get(key) ?? templates[key].instruction ?? custom
      field.placeholder =
        key === 'personal'
          ? '可在这里填写本次指令。如需长期使用，请在「个人模板」中保存。'
          : '填写本次交给 Agent 的任务和限制条件'
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.mode === key))
      update()
      refresh()
    }
    for (const b of buttons) b.onclick = () => switchMode(b.dataset.mode)
    $('#ws').addEventListener('change', ({ target }) => {
      if (target.value) switchMode(field.dataset.mode, target.value)
    })
    switchMode(mode)
  }

  function preferences({ modal, custom }) {
    const buttons = variables.map(
      ([name, token]) =>
        `<button type="button" data-variable="${token}">${name}<code>${token}</code></button>`,
    )
    modal(
      '个人模板',
      `<div class="compose">
        ${editor('mine', '自定义指令', '写下常用的处理步骤、输出格式或个人 Skill。')}
        <div>
          <div class="compose-heading">插入变量<span class="hint">预览时自动替换</span></div>
          <div class="compose-vars" role="group" aria-label="插入变量">${buttons.join('')}</div>
          <div class="compose-feedback hint err" role="status"></div>
        </div>
        <div class="hint">工作项和勾选的文档正文会自动附上。模板以明文保存在本机，请勿填写密钥。</div>
      </div>`,
      `${cancel}<button type="button" class="primary" data-do="store">保存模板</button>`,
      '保存常用指令，派发前仍可编辑。',
      'preferences',
    )
    const field = $('#mine')
    const feedback = $('.compose-feedback')
    field.value = custom
    trackLength(field)
    field.oninput = () => (feedback.textContent = '')
    for (const b of $('.compose-vars').querySelectorAll('button')) {
      b.onclick = () => {
        const { selectionStart: start, selectionEnd: end } = field
        const token = b.dataset.variable
        const excess = field.value.length - (end - start) + token.length - field.maxLength
        field.focus()
        // setRangeText 不受 maxlength 限制，超长时保留选区和原文。
        if (excess > 0) {
          feedback.textContent = `请再删减 ${excess} 个字符后插入变量。`
          return
        }
        field.setRangeText(token, start, end, 'end')
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
    }
  }

  /** 仅阻止过期点击。是否消耗票据、启动 Agent 由宿主的 send 委托决定。 */
  function trackExpiry(deadline) {
    const send = $('[data-do="send"]')
    const status = $('.compose-expiry')
    function tick() {
      if (!send.isConnected || send.hidden) return
      const ms = deadline - Date.now()
      if (!(ms > 0)) {
        send.disabled = true
        status.classList.add('err')
        status.setAttribute('role', 'status')
        status.textContent = '预览已过期，请返回修改后重新预览'
        return
      }
      const seconds = Math.ceil(ms / 1000)
      status.classList.toggle('ending', seconds <= 20)
      status.textContent = `预览剩余 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
      setTimeout(tick, Math.min(1000, ms))
    }
    // 后台面板可能暂停计时，点击时再按绝对时间复核。
    send.addEventListener('click', (event) => {
      if (deadline > Date.now()) return
      event.stopPropagation()
      tick()
    })
    tick()
  }

  /** 两步共用传出清单，确认页只展示最终勾选的正文。 */
  function materials({ data, docs, icon, esc }, files, editable = false) {
    const { item } = data
    const rows = []
    const groups = []
    for (const { entry: { checked, doc, link, selected }, index, length } of files) {
      if (!editable && !checked) continue
      const name = doc?.title || link?.title || '关联文档 ' + (index + 1)
      if (editable && doc?.sections?.length > 1) {
        groups.push(`<div data-section-group="${index}" ${checked ? '' : 'hidden'}>
          ${files.length > 1 ? '<strong>' + esc(name) + '</strong>' : ''}
          <div data-compose-sections="${index}"></div>
        </div>`)
      }
      const excerpt = !editable && selected
        ? '<span class="compose-excerpt">' + esc(window.DeskSections.summary(doc, selected)) + ' · ' +
          selected.map(id => esc((id + 1) + '. ' + doc.sections[id].title)).join('、') + '</span>'
        : ''
      const missing = [
        doc?.truncated && '内容已截断',
        doc?.mediaCount && `${doc.mediaCount} 处素材未展开`,
        doc?.unexpanded?.['嵌入表格'] && `${doc.unexpanded['嵌入表格']} 处嵌入表格未展开`,
      ].filter(Boolean)
      const control = editable
        ? `<input type="checkbox" value="${index}" aria-label="带入正文 ${esc(name)}" ${checked ? 'checked' : ''}>`
        : icon('file', 16)
      rows.push(`<li>${control}
        <span class="grow">${esc(name)}${excerpt}${missing.length ? `<span class="compose-missing">${esc(missing.join(' · '))}</span>` : ''}</span>
        <span class="hint">${doc?.revision ? '版本 ' + esc(doc.revision) + ' · ' : ''}<span data-file-size="${index}">${size(length)}</span></span>
      </li>`)
    }
    const listed = new Set(files.map(f => f.index))
    const remaining = editable ? docs.flatMap(({ link, doc }, index) => {
      if (listed.has(index) || link.kind === 'sheets') return []
      const name = doc?.title || link.title || '关联文档 ' + (index + 1)
      return [`<button type="button" data-add-doc="${index}">${icon('plus', 14)}
        <span>${esc(name)}</span></button>`]
    }) : []
    return `<div>
      <div class="compose-heading">传出范围<span class="compose-included hint">${rows.length} 篇文档正文</span></div>
      ${item.selectedNode ? `<p class="compose-node">所选待办节点 · ${esc(item.selectedNode)}</p>` : ''}
      ${scopeWarning}
      <p class="compose-fields hint">包含本次指令、工作项编号、标题、链接、项目、类型、状态和节点。${rows.length ? '勾选的文档会附上标题、链接、版本和正文。' : ''}</p>
      <ul class="compose-files">
        ${editable ? '' : `<li>${icon('task', 16)}<span class="grow"><code>#${esc(item.id)}</code> ${esc(item.title || '未命名工作项')}</span></li>`}
        ${rows.join('')}
      </ul>
      ${groups.join('')}
      ${remaining.length ? `<details class="compose-add">
        <summary>选取关联文档 · ${remaining.length}</summary>
        <p class="hint">点击文档读取并带入正文，可再选择章节。</p>
        ${remaining.join('')}</details>` : ''}
    </div>`
  }

  function review(ctx) {
    const { modal, icon, esc, targets, chosen, demo, prompt, expires, workspace: ws } = ctx
    const agent = targets.agents.find((a) => a.id === chosen.agent)
    const state = drafts.get($('#instruction'))
    const length = bytes(prompt)
    modal(
      '确认任务 · ' + templates[ctx.mode].title,
      `<div class="compose">
        <div class="compose-route">
          <div>
            <div>${icon('workspace', 16)}本机工作区</div>
            <strong>${ws.project && ws.project !== ws.name ? esc(ws.project) + ' / ' : ''}${esc(ws.name || ws.id)}</strong>
            <code>${ws.branch ? '分支 ' + esc(ws.branch) : '未提供分支'} · ID ${esc(ws.id)}</code>
          </div>
          ${icon('arrow', 18)}
          <div>
            <div>${icon('agent', 16)}本机 Agent</div>
            <strong>${esc(agent?.name || chosen.agent)}</strong>
            <code>ID ${esc(chosen.agent)}</code>
          </div>
        </div>
        ${materials(ctx, state.files)}
        <div class="compose-risk">请核对工作区和 Agent，确认资料及链接可共享、不含密钥。启动前请勿切换分支。Agent 可能执行命令或修改文件。</div>
        <details class="compose-preview" open>
          <summary>完整提示词<span class="compose-count">${length} B / 32 KiB</span>
            <span class="grow"></span><span class="compose-expand">展开</span><span class="compose-collapse">收起</span>${icon('back', 14)}
          </summary>
          <pre class="prompt" tabindex="0" aria-label="完整提示词"></pre>
        </details>
      </div>`,
      `<span class="compose-expiry" role="timer"></span>
       <button type="button" class="secondary" data-do="edit">${icon('back', 15)}返回修改</button>
       <button type="button" class="primary" data-do="send">${demo ? '模拟启动' : '确认启动'}</button>`,
      demo ? '离线演示，不会启动真实 Agent。' : '',
      'review',
    )
    const preview = $('.prompt')
    preview.textContent = prompt
    drafts.set(preview, state)
    if (length > byteLimit) {
      $('[data-do="send"]').disabled = true
      $('.compose-expiry').classList.add('err')
      $('.compose-expiry').textContent = '超过 32 KiB，请返回减少正文或缩短指令'
      return
    }
    trackExpiry(expires ?? (demo ? Date.now() + 120_000 : 0))
  }

  const taskName = (mode) => Object.hasOwn(templates, mode) ? templates[mode].title : ''
  window.DeskCompose = { choose, config, preferences, review, taskName }
})()
