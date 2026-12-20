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
  // 草稿随编辑框和预览节点传递，关闭弹窗后不保留到下一次派发。
  const drafts = new WeakMap()

  function workspaceField(icon) {
    return `<div>
      <div class="compose-heading">
        <label for="ws">${icon('workspace', 16)}目标工作区</label>
        <div class="compose-filter">${icon('search', 14)}
          <input type="search" autocomplete="off" placeholder="筛选名称或分支" aria-label="按项目、工作区或分支筛选" aria-controls="ws">
        </div>
      </div>
      <select id="ws"></select>
    </div>`
  }

  /** 筛选只缩小候选范围，清空关键词时恢复上次明确选中的工作区。 */
  function setupWorkspace({ targets, option, data }, selected) {
    const search = $('.compose-filter input')
    const select = $('#ws')
    const agent = $('#agent')
    const submit = $('.foot .primary')
    const choices = targets.workspaces.map(({ id, name, project, branch }) => {
      const label = [...new Set([project, name, branch].filter(Boolean))].join(' / ') || id
      const tag = id === data.saved?.workspaceId ? ' · 已关联' : id === targets.currentId ? ' · 当前' : ''
      return { id, label: label + tag, key: (label + ' ' + id).toLowerCase() }
    })

    function updateTarget() {
      select.title = select.selectedOptions[0].textContent
      // 预览或保存期间由宿主锁定按钮，改动筛选条件不能提前解锁。
      if (!submit.hasAttribute('aria-busy'))
        submit.disabled = !select.value || (agent !== null && !agent.value)
    }

    function filter() {
      const query = search.value.trim().toLowerCase()
      const words = query.split(/\s+/)
      const matches = query ? choices.filter(({ key }) => words.every((word) => key.includes(word))) : choices
      let hint = '请选择工作区'
      if (!choices.length) hint = '暂无本机工作区'
      else if (!matches.length) hint = '没有匹配的工作区'
      else if (query) hint = `找到 ${matches.length} 个工作区，请选择`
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
  }

  function choose(ctx) {
    const { modal, icon, data, targets } = ctx
    modal(
      '关联工作区',
      `<div class="compose">
        ${workspaceField(icon)}
        <p class="hint">下次派发此工作项时默认选用该工作区。关联仅保存在本机，不会切换分支或修改代码。</p>
      </div>`,
      (data.saved ? '<button type="button" class="compose-unbind" data-do="unbind">解除关联</button>' : '') +
        `<div class="grow"></div>${cancel}<button type="button" class="primary" data-do="bind">保存关联</button>`,
      data.item.title,
      'choose',
    )
    setupWorkspace(ctx, data.saved?.workspaceId || targets.currentId)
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
      count.textContent = `${field.value.length} / ${field.maxLength}`
      count.classList.toggle('at-limit', field.value.length >= field.maxLength)
    }
    field.addEventListener('input', update)
    update()
    return update
  }

  function config(ctx) {
    const { modal, esc, icon, option, templates, mode, draft, custom, targets, chosen, data, docs } = ctx
    const { agents } = targets
    const agent = chosen.agent || agents.find((a) => a.id === 'codex')?.id || agents[0]?.id
    const count = docs.filter((d) => d.checked).length
    const values = drafts.get($('.prompt')) || new Map()
    const modes = Object.entries(templates).map(
      ([key, [title]]) =>
        `<button type="button" data-mode="${esc(key)}">${icon('check', 14)}${esc(title)}</button>`,
    )

    modal(
      '交给 Agent',
      `<div class="compose">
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
        <div>
          <div class="compose-heading">操作模板<span class="hint">切换时保留各自草稿</span></div>
          <div class="compose-modes" role="group" aria-label="操作模板">${modes.join('')}</div>
        </div>
        ${editor('instruction', '本次指令')}
        <div class="compose-note hint">${icon('file', 15)}
          <span>将附上工作项${count ? `和 ${count} 篇文档正文` : '，未勾选文档正文'}。下一步可核对完整提示词。</span>
        </div>
      </div>`,
      `${cancel}<button type="button" class="primary" data-do="review">预览派发 ${icon('arrow', 15)}</button>`,
      data.item.title,
      'config',
    )
    setupWorkspace(ctx, chosen.workspaceId || data.saved?.workspaceId || targets.currentId)
    const field = $('#instruction')
    const buttons = $('.compose-modes').querySelectorAll('[data-mode]')
    const update = trackLength(field)
    drafts.set(field, values)
    if (draft != null) values.set(mode, draft)

    function switchMode(key) {
      const previous = field.dataset.mode
      if (previous === key) return
      if (previous) values.set(previous, field.value)
      field.dataset.mode = key
      field.value = values.get(key) ?? (key === 'personal' ? custom : templates[key][1])
      field.placeholder =
        key === 'personal'
          ? '可在这里填写本次指令。如需长期使用，请在「个人模板」中保存。'
          : '填写本次交给 Agent 的任务和限制条件'
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.mode === key))
      update()
    }
    for (const b of buttons) b.onclick = () => switchMode(b.dataset.mode)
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

  /** 列出实际勾选的正文，保持与工作项中的文档顺序及缺省标题一致。 */
  function materials({ data, docs, icon, esc }) {
    const { item } = data
    const rows = []
    docs.forEach(({ checked, doc, link }, index) => {
      if (!checked) return
      const name = doc?.title || link?.title || '关联文档 ' + (index + 1)
      const missing = [
        doc?.truncated && '内容已截断',
        doc?.mediaCount && `${doc.mediaCount} 处素材未展开`,
      ].filter(Boolean)
      rows.push(`<li>${icon('file', 16)}
        <span class="grow">${esc(name)}${missing.length ? `<span class="compose-missing">${esc(missing.join(' · '))}</span>` : ''}</span>
        ${doc?.revision ? `<span class="hint">版本 ${esc(doc.revision)}</span>` : ''}
      </li>`)
    })
    return `<div>
      <div class="compose-heading">随附资料<span class="hint">工作项 · ${rows.length} 篇文档正文</span></div>
      <ul class="compose-files">
        <li>${icon('task', 16)}<span class="grow"><code>#${esc(item.id)}</code> ${esc(item.title || '未命名工作项')}</span></li>
        ${rows.join('')}
      </ul>
    </div>`
  }

  function review(ctx) {
    const { modal, icon, esc, targets, chosen, demo, prompt, expires } = ctx
    const ws = targets.workspaces.find((w) => w.id === chosen.workspaceId)
    const agent = targets.agents.find((a) => a.id === chosen.agent)
    const values = drafts.get($('#instruction'))
    modal(
      '确认派发',
      `<div class="compose">
        <div class="compose-route">
          <div>
            <div>${icon('workspace', 16)}目标工作区</div>
            <strong>${ws?.project && ws.project !== ws.name ? esc(ws.project) + ' / ' : ''}${esc(ws?.name || chosen.workspaceId)}</strong>
            ${ws?.branch ? `<code>${esc(ws.branch)}</code>` : ''}
          </div>
          ${icon('arrow', 18)}
          <div>
            <div>${icon('agent', 16)}本机 Agent</div>
            <strong>${esc(agent?.name || chosen.agent)}</strong>
          </div>
        </div>
        ${materials(ctx)}
        <div class="compose-risk">请确认资料和链接可共享，且不含密钥。Agent 可能执行命令或修改工作区文件。</div>
        <details class="compose-preview" open>
          <summary>完整提示词<span class="compose-count">${prompt.length} 字符</span>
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
    if (values) drafts.set(preview, values)
    trackExpiry(expires ?? (demo ? Date.now() + 120_000 : 0))
  }

  window.DeskCompose = { choose, config, preferences, review }
})()
