;(() => {
  'use strict'

  const key = ({ projectKey, id }) => projectKey + ':' + id

  /** 已加载待办只补充展示信息，关联状态和详情入口以本次反查为准。 */
  function entries(items, rows) {
    const loaded = new Map(rows.map(row => [key(row), row]))
    return items.map(item => {
      const row = loaded.get(key(item))
      const title = row?.title || item.title
      const project = row?.projectName || item.projectName || item.projectKey
      const search = [key(item), '#' + item.id, title, project].join(' ').toLowerCase()
      return { ...item, title, project, search }
    })
  }

  function mount({ rpc, modal, icon, esc, notice, rows, open }) {
    const trigger = document.getElementById('workspaceLookup')
    const drawer = document.getElementById('drawer')
    trigger.innerHTML = icon('route', 17)
    trigger.onclick = () => {
      modal(
        '当前工作区关联需求',
        `<div class="lookup-head line">
          <span class="lookup-icon">${icon('workspace', 19)}</span>
          <div class="lookup-context grow" role="status"></div>
          <button type="button" class="secondary" data-workspace-refresh>${icon('sync', 15)}<span>刷新</span></button>
        </div>
        <div class="lookup-filter line" hidden>
          ${icon('search', 16)}
          <input type="search" class="grow" aria-label="搜索关联需求" placeholder="单号、标题或项目"
            autocomplete="off" spellcheck="false" aria-controls="lookup-results">
          <span class="hint" role="status"></span>
        </div>
        <p class="lookup-partial hint caution" hidden>仅读取了部分本机关联，结果可能不完整。</p>
        <div id="lookup-results"></div>`,
        '', '', 'lookup',
      )
      const context = drawer.querySelector('.lookup-context')
      const refresh = drawer.querySelector('[data-workspace-refresh]')
      const filter = drawer.querySelector('.lookup-filter')
      const input = filter.querySelector('input')
      const count = filter.querySelector('.hint')
      const partial = drawer.querySelector('.lookup-partial')
      const list = drawer.querySelector('#lookup-results')
      let request = 0, workspace, items = [], matches = []

      function render() {
        const query = input.value.trim().toLowerCase()
        const number = /^#?(\d+)$/.exec(query)?.[1]
        // 单号按字符串比较，长单号不能转成可能丢失精度的数值。
        const exact = number ? items.filter(item => String(item.id) === number) : []
        matches = exact.length ? exact : items.filter(item => item.search.includes(query))
        count.textContent = matches.length + ' 项'
        list.innerHTML = matches.map((item, index) => `
          <button type="button" data-workspace-item="${index}" title="查看需求详情">
            <span class="grow">
              <strong>${esc(item.title || '工作项 #' + item.id)}</strong>
              <small>${item.title ? `<span class="lookup-id">#${esc(item.id)}</span> · ` : ''}${esc(item.project)}</small>
              ${item.verified ? '' : `<small class="caution">${icon('late', 13)}旧版关联或分支已变化，需重新核对</small>`}
            </span>
            ${icon('arrow', 16)}
          </button>`).join('') || '<p class="lookup-empty hint">没有匹配的需求，试试其他单号或标题。</p>'
      }

      /** 刷新期间撤下上一工作区的入口，关闭或替换弹框后丢弃迟到的回包。 */
      async function load() {
        const version = ++request
        const current = () => version === request && drawer.open && list.isConnected
        items = matches = []
        list.replaceChildren()
        filter.hidden = partial.hidden = true
        context.textContent = '正在读取当前工作区…'
        refresh.querySelector('span').textContent = '刷新'
        try {
          const result = await rpc('workspaceItems')
          if (!current()) return
          const next = result.workspace
          if (!next || ['name', 'project', 'branch'].some(field => workspace?.[field] !== next[field])) {
            input.value = ''
          }
          workspace = next
          if (!workspace) {
            context.innerHTML = '<strong>未选中本机工作区</strong><p class="hint">在 Orca 中切换到本机工作区后刷新。</p>'
            return
          }
          const { name, project, branch } = workspace
          context.innerHTML = `<strong>${esc(name)}</strong>
            <div class="hint">${esc(project)}${branch ? `<span>${icon('route', 13)}${esc(branch)}</span>` : ''}</div>`
          partial.hidden = !result.truncated
          if (!result.items.length) {
            const title = result.truncated ? '已读取的记录中未找到关联需求' : '暂无关联需求'
            list.innerHTML = `<div class="lookup-empty hint"><strong>${title}</strong>
              打开工作项，在「开发工作区」中关联当前工作区。</div>`
            return
          }
          items = entries(result.items, rows())
          filter.hidden = false
          render()
          if (request === 1 && document.activeElement === drawer.querySelector('[data-do="close"]')) input.focus()
        } catch (error) {
          if (!current()) return
          context.innerHTML = `<strong>读取关联需求失败</strong><p class="hint err" role="alert">${esc(error.message)}</p>`
          refresh.querySelector('span').textContent = '重试'
        }
      }

      input.oninput = render
      input.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && matches.length === 1) {
          // 关闭弹框会恢复顶栏焦点，避免同一次回车再次触发入口。
          event.preventDefault()
          event.stopPropagation()
          list.querySelector('[data-workspace-item]').click()
        }
      }
      list.onclick = event => {
        const button = event.target.closest('[data-workspace-item]')
        if (!button || !drawer.open) return
        const { id, projectKey } = matches[button.dataset.workspaceItem]
        // 页面在 close 事件里清理上一弹框的请求，等清理后再加载详情。
        drawer.addEventListener('close', async () => {
          if (drawer.open) return
          try {
            await open({ id, projectKey })
          } catch (error) {
            if (!drawer.open) notice(error.message || '无法打开需求详情，请重试。')
          }
        }, { once: true })
        drawer.close()
      }
      refresh.onclick = load
      void load()
    }
  }

  window.DeskLookup = { mount }
})()
