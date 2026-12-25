;(() => {
  'use strict'

  /** 首页只维护临时视图状态，搜索、选日和折叠均不写入工作项或插件存储。 */
  function mount({ snapshot, ...view }) {
    const { icon } = view
    const { dayNumber } = window.DeskPlanner
    const home = document.getElementById('overview')
    const input = document.getElementById('todayQuery')
    const clear = document.getElementById('todayClear')
    const content = document.getElementById('todayContent')
    const summary = document.getElementById('todayOverview')
    let period, selectedDay, lastDay
    const collapsed = new Set()

    function refresh() {
      const active = home.contains(document.activeElement) ? document.activeElement.dataset : null
      const day = dayNumber(new Date())
      if (lastDay !== day) {
        period = selectedDay = undefined
        lastDay = day
        collapsed.clear()
      }
      const data = snapshot()
      const model = window.DeskOverview.project({ ...data, day, period, selectedDay, collapsed })
      const query = input.value.trim()
      const { date, spotlight, calendar, body } = window.DeskToday.render({
        ...view, ...model, day, query, collapsed,
        list: data.list, records: data.records, total: data.total, error: data.error, sync: data.loading,
        problem: data.activityError, loading: data.activityLoading,
      })
      document.getElementById('todayDate').textContent = date
      summary.hidden = !spotlight && !calendar
      document.getElementById('todayFocus').innerHTML = spotlight
      document.getElementById('todayWeek').innerHTML = calendar
      content.innerHTML = body
      // 宿主推送的刷新也会重绘控件，焦点只在首页内恢复。
      if (active?.overview) {
        const target = active.overview === 'reset' ? summary.querySelector('[aria-pressed=true]') :
          [...home.querySelectorAll('[data-overview]')].find(b =>
            b.dataset.overview === active.overview && b.dataset.overviewValue === active.overviewValue)
        target?.focus({ preventScroll: true })
      }
    }

    home.addEventListener('click', event => {
      if (event.target.closest('.td-refresh')) {
        const retry = document.querySelector('#rows [data-do="retry"]') || document.getElementById('sync')
        return retry.click()
      }
      const button = event.target.closest('[data-overview]')
      if (!button) return
      const { overview, overviewValue: value } = button.dataset
      if (overview === 'collapse') {
        if (collapsed.has(value)) collapsed.delete(value)
        else collapsed.add(value)
      } else if (overview === 'period') {
        period = value
        selectedDay = undefined
      } else if (overview === 'day') {
        period = button.dataset.period
        selectedDay = selectedDay === Number(value) ? undefined : Number(value)
      } else if (overview === 'reset') {
        selectedDay = undefined
      } else return
      refresh()
    })

    // 额外筛选在侧栏折叠，宽屏由容器布局直接展开。
    document.addEventListener('click', event => {
      const toggle = document.getElementById('moreFilters')
      if (!toggle) return
      const opening = toggle.contains(event.target) && toggle.getAttribute('aria-expanded') !== 'true'
      toggle.setAttribute('aria-expanded', String(opening))
    })
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return
      const toggle = document.querySelector('#moreFilters[aria-expanded="true"]')
      if (!toggle) return
      toggle.setAttribute('aria-expanded', 'false')
      toggle.focus()
      event.preventDefault()
    })
    document.getElementById('todayLens').innerHTML = icon('search', 18)
    clear.innerHTML = icon('close', 16)
    function update() {
      clear.hidden = !input.value
      refresh()
    }
    clear.onclick = () => {
      input.value = ''
      update()
      input.focus()
    }
    input.oncompositionend = update
    input.oninput = event => { if (!event.isComposing) update() }
    input.onkeydown = event => {
      if (event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return
      if (event.key === 'Escape') {
        event.preventDefault()
        clear.click()
        return
      }
      if (event.key !== 'Enter' && event.key !== 'ArrowDown') return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat || !input.value.trim()) return
      const first = content.querySelector('.td-row')
      if (event.key === 'ArrowDown') first?.querySelector('.td-main').focus()
      else first?.querySelector(event.metaKey || event.ctrlKey ? '.quick-handoff' : '.td-main').click()
    }
    return { refresh }
  }

  window.DeskTodayController = { mount }
})()
