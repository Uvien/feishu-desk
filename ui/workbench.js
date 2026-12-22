;(() => {
  'use strict'

  const states = {
    working: ['执行中', 'sync'],
    waiting: ['待确认', 'pause'],
    blocked: ['受阻', 'late'],
    done: ['本轮结束', 'check'],
    unknown: ['状态未知', 'help'],
  }
  const menus = [
    ['overview', '今日工作台', 'today'],
    ['inbox', '我的待办', 'layers'],
    ['history', '最近开发', 'history'],
    ['agents', 'Agent 会话', 'agent'],
    ['weekly', '每周总结', 'report'],
  ]
  const key = (t) => t.projectKey + ':' + t.id
  const needs = (r) => ['waiting', 'blocked'].includes(r.state)
  const clock = (stamp) =>
    new Date(stamp).toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  const activityTime = (r) => Math.max(r.at, r.stateAt || 0)
  const { dayNumber } = window.DeskPlanner

  /** 首页计数和待办筛选共用同一规则，待开发、研发验收等节点不计入。 */
  function developing(item) {
    if (item.agentState === 'working') return true
    return [item.node, item.status].some((name) => {
      const stage = String(name || '').trim()
      if (window.DeskPlanner.isDeveloping(stage)) return true
      if (/待|未开始|已完成|结束|验收|评审|回归|测试|取消|暂停|阻塞/.test(stage)) return false
      return /(?:开发|研发)(?:中|阶段)|实现中|(?:端|侧|程序)(?:开发|研发)$|^(?:研发|开发)$/.test(stage)
    })
  }
  function mount({
    esc,
    icon,
    notice,
    modal,
    rpc,
    rows,
    meta,
    open,
    filter,
    onPage,
    views, stage, deadline, pin, loadMore, createView, reloadTasks, loadRules,
    pinned,
    demo,
  }) {
    const $ = (id) => document.getElementById(id)
    // 待核对记录没有可靠的启动回执，单独维护，避免进入会话、待办状态和周报。
    let recoveries = [],
      recoveryError = false,
      recoveryVersion = 0
    let records = [],
      last = new Map(),
      page = 'overview',
      scope = 'all',
      loading = true,
      problem = '',
      version = 0,
      timer
    const host = $('history'),
      home = $('overview'),
      tabs = $('desk-tabs')
    const button = (cmd, label, cls = '', other = '') =>
      `<button class="${cls}" data-wb="${esc(cmd)}" ${other}>${label}</button>`
    const badge = (r) => {
      if (!r) return ''
      const [label, glyph] = states[r.state] || states.unknown
      return `<span class="wb-state" data-state="${esc(r.state)}" title="${esc(r.agent)} · ${label}">${icon(glyph, 13)}${label}</span>`
    }
    const latest = (item) => item && last.get(key(item))
    const weekly = window.DeskWeekly.mount({
      host: $('weekly'),
      esc,
      icon,
      notice,
      modal,
      rows,
      records: () => records,
      demo,
    })

    function nav() {
      const counts = {
        inbox: meta().total,
        history: recoveryError ? '!' : recoveries.length,
        agents: records.filter(needs).length,
      }
      const signature = Object.values(counts).join()
      if (tabs.dataset.active === page && tabs.dataset.n === signature) return
      tabs.innerHTML = menus.map(([id, label, glyph]) => {
        const count = counts[id]
        const detail = id === 'history' ? (recoveryError ? '待核对记录读取失败' : count + ' 条待核对') : count
        const title = esc(label + (count ? ' · ' + detail : ''))
        return button('page:' + id, icon(glyph, 18) + `<span>${label}</span>` + (count ? `<b>${count}</b>` : ''),
          '', `aria-pressed="${page === id}" aria-label="${title}" title="${title}"`)
      }).join('')
      tabs.dataset.active = page
      tabs.dataset.n = signature
    }
    function today(){
      const {total,loading:sync,error}=meta()
      home.innerHTML=window.DeskToday.render({list:rows(),total,sync,error,records,problem,loading,
        latest,pinned,icon,esc,button,badge,openButton,day:dayNumber(new Date()),developing,stage})
    }
    function collection(){
      const view=views.active()
      if(!view)return
      const all=rows()
      const included=all.filter(item=>window.DeskViews.matches(item,view,pinned))
      const project=all.find(i=>i.projectKey===view.projectKey)?.projectName
      const rules=[view.projectKey&&(project||'指定项目'),view.node,
        ({story:'需求',bug:'Bug',task:'任务'})[view.type]||(view.type?'指定类型':''),
        ({today:'今日到期',late:'已逾期',week:'本周任务',next:'下周任务',due:'有排期',none:'未排期'})[view.period],
        view.star&&'星标',view.agent==='none'?'无会话':states[view.agent]?.[0]].filter(Boolean)
      const {total,loading:sync,error}=meta()
      const body=included.map(item=>{
        const i=all.indexOf(item),record=latest(item)
        const bug=window.DeskPlanner.isBug(item.type)
        const row=`<span class="collection-icon ${bug?'bug':''}">${icon(bug?'bug':'layers',17)}</span>
          <span class="grow"><strong>${esc(item.title||'未命名工作项')}</strong><small><span class="id">#${esc(item.id)}</span>${esc([item.projectName,item.node||item.status].filter(Boolean).map(v=>' · '+v).join(''))}</small></span>`
        return `<div class="collection-row">
         ${button('item:'+i,row,'collection-open')}
         ${record?button('info:'+record.uid,badge(record),'collection-state','title="查看关联会话"'):'<span class="wb-state collection-state no-record">'+icon('help',13)+'无记录</span>'}
         <div class="collection-due">${deadline(item.due,true)||'未排期'}</div>
         ${button('pin:'+i,icon('star',16),'symbol star',`aria-label="${pinned(item)?'取消星标':'添加星标'}" aria-pressed="${pinned(item)}"`)}
        </div>`
      }).join('')
      $('collection').innerHTML=`<div class="col-page">
        <div class="col-head"><div class="grow"><h1>${esc(view.name)}</h1>
          <p>匹配 ${included.length} 条工作项${esc(rules.length?' · '+rules.join(' · '):'')}${total>all.length?' · 已加载 '+all.length+' / '+total:''}</p></div>
          ${button('editView',icon('edit',15)+'编辑栏目','secondary','data-view-edit')}
        </div>
        <section class="collection-list">${body||`<div class="blank">${icon('filter',27)}<strong>${error?'待办未同步':sync?'读取中…':'当前没有匹配的工作项'}</strong>${esc(error||'可修改栏目条件，或在我的待办中查看其他工作项。')}</div>`}</section>
        <div class="col-foot">${total>all.length?button('loadMore','加载更多','smallbtn'):''}${button('manageViews',icon('settings',15)+'管理栏目','smallbtn','data-view-manage')}</div>
      </div>`
    }
    function testState(r, k) {
      return k === 'all' || (k === 'attention' ? needs(r) : r.state === k)
    }
    function openButton(r) {
      return r.available
        ? button('open:' + r.uid, icon('open', 14) + '回到工作区', 'primary')
        : '<small>工作区已变化或不可用</small>'
    }
    /** 列表和确认框展示同一次启动的工作项、时间与原工作区。 */
    function recoveryDetails(r) {
      return `<div class="grow">
        <div class="hint">#${esc(r.id)} · ${esc(r.projectKey)} · ${esc(r.agent)} · ${clock(r.at)}</div>
        <strong>${esc(r.title || '未命名工作项')}</strong>
        <div class="wb-location">${icon('route', 15)}<span>${esc(r.workspaceName || r.workspaceId)}${r.branch ? ' / ' + esc(r.branch) : ''}</span></div>
      </div>`
    }

    function recoverySection() {
      if (recoveryError)
        return '<p id="wb-recovery" class="wb-attention" role="alert">无法读取待核对记录，请刷新重试。核对前请勿重复启动。</p>'
      if (!recoveries.length) return ''
      const items = recoveries.map((r) => {
        const status = r.launching
          ? `<span class="wb-state" data-state="launching">${icon('sync', 13)}启动中</span>`
          : `<span class="wb-state" data-state="unknown">${icon('help', 13)}结果未知</span>`
        const workspace = r.available
          ? button('openRecovery', icon('open', 14) + '打开原工作区', 'primary')
          : '<small>原工作区已变化或不可用</small>'
        return `<article class="wb-recovery-item" data-recovery-uid="${esc(r.uid)}">
          ${status}${recoveryDetails(r)}
          ${r.launching ? '<small>正在等待启动回执</small>' : `<div class="line">${workspace}
            ${button('resolveRecovery', '已核对', 'secondary', 'aria-haspopup="dialog"')}</div>`}
        </article>`
      }).join('')
      return `<section id="wb-recovery" aria-labelledby="wb-recovery-title">
        <div class="line wb-subhead"><h3 id="wb-recovery-title">待核对 · ${recoveries.length}</h3>
        <small>请先核对启动结果，避免重复派发。</small></div>
        <div class="wb-panel">${items}</div>
      </section>`
    }

    function history() {
      const agent = page === 'agents'
      const list = agent ? records.filter((r) => testState(r, scope)) : records
      const pick = agent
        ? `<div class="wb-pills">${[
            ['all', '全部'],
            ['attention', '待处理'],
            ['working', '执行中'],
            ['done', '本轮结束'],
            ['unknown', '未知'],
          ]
            .map(([k, label]) =>
              button(
                'state:' + k,
                label + ' <b>' + records.filter((r) => testState(r, k)).length + '</b>',
                '',
                `aria-pressed="${k === scope}"`,
              ),
            )
            .join('')}</div>`
        : ''
      host.innerHTML = `<div class="wb-page"><div class="wb-heading">
   <div class="grow"><h2>${agent ? 'Agent 会话' : '最近开发'}</h2><small>${agent ? '按工作区和终端匹配。本轮结束仅表示 Agent 停止执行。' : '仅显示经本机需求台派发的记录，按最近活动排序。'}</small></div>
   ${button('refresh', icon('sync', 15) + '刷新', 'secondary')}</div>
   ${agent ? pick : recoverySection() + `<div class="line wb-subhead"><h3 class="grow">已启动</h3>
     ${records.length ? button('clear', '清空记录', 'secondary') : ''}</div>`}
   ${problem ? '<p class="wb-attention">' + esc(problem) + '</p>' : ''}
   <section class="wb-runs ${agent ? '' : 'wide'}">${
     list
       .map(
         (r) => `<article class="wb-panel wb-run">
   <div class="line"><span class="wb-code">${icon('agent', 19)}</span><div class="grow"><strong>${esc(r.agent)}</strong> <small>· ${clock(activityTime(r))}</small></div>${badge(r)}</div>
   <h3>${esc(r.title || '未命名工作项')}</h3>
   <div class="hint">${esc(['#' + r.id, r.projectName || '飞书项目', window.DeskCompose.taskName(r.mode), r.stage && '派发时 ' + r.stage].filter(Boolean).join(' · '))}</div>
   <div class="wb-location">${icon('route', 15)}<span>${esc(r.workspaceName || '原工作区')}${r.branch ? ' / ' + esc(r.branch) : ''}</span></div>
   <div class="line wb-runbar">${button('task:' + r.uid, '查看工作项', 'smallbtn')}<div class="grow"></div>${openButton(r)}</div>
   </article>`,
       )
       .join('') ||
     `<div class="blank">${icon('agent', 30)}<strong>${loading ? '正在读取记录…' : records.length ? '此状态暂无会话' : '暂无已启动记录'}</strong>${records.length ? '切换其他状态查看。' : ''}<div>${button('page:inbox', '查看待办', 'secondary')}</div></div>`
   }</section></div>`
    }
    function render() {
      nav()
      if (page === 'overview') today()
      if(page==='collection')collection()
      if (page === 'agents' || page === 'history') history()
      if (page === 'weekly') weekly.refresh()
    }
    function navigate(next) {
      const before = page
      page = next
      if(next!=='collection'&&views.active())views.reset()
      if(before!==next&&next!=='inbox')$(next==='agents'?'history':next).scrollTop=0
      for (const id of ['overview','inbox','history','weekly','collection'])
        $(id).hidden = id !== (page === 'agents' ? 'history' : page)
      if (page !== 'agents') scope = 'all'
      render()
      onPage(page, before)
    }
    function syncRows() {
      for (const row of rows()) row.agentState = latest(row)?.state || 'none'
    }
    /** 手动刷新和存储通知可能交错，只接受最近一次读取的结果。 */
    async function refreshRecovery() {
      const seq = ++recoveryVersion
      try {
        const result = await rpc('recovery')
        if (seq !== recoveryVersion) return
        if (!Array.isArray(result)) throw new Error()
        recoveries = result.sort((a, b) => b.at - a.at)
        recoveryError = false
      } catch {
        if (seq !== recoveryVersion) return
        recoveries = []
        recoveryError = true
      }
      nav()
      if (page === 'history') history()
    }

    async function refresh() {
      const seq = ++version
      try {
        const result = await rpc('activity')
        if (seq !== version) return
        if (!Array.isArray(result)) throw new Error()
        records = result.sort((a, b) => activityTime(b) - activityTime(a))
        last = new Map()
        for (const row of records) if (!last.has(key(row))) last.set(key(row), row)
        problem = ''
      } catch {
        if (seq !== version) return
        records = []
        last = new Map()
        problem = '无法读取本机派发记录，请刷新重试。'
      }
      loading = false
      syncRows()
      render()
      onPage('update', page)
    }
    function info(r) {
      modal(
        '最近开发',
        `<div class="wb-info"><h3>${esc(r.title)}</h3>
  <p class="hint">${esc(['#' + r.id, r.projectName, window.DeskCompose.taskName(r.mode), r.agent].filter(Boolean).join(' · '))}</p>
  <div class="wb-location">${icon('route')}${esc(r.workspaceName || '原工作区')} ${esc(r.branch)}</div>
  ${badge(r)}<p class="hint">派发于 ${clock(r.at)}。只定位原工作区和仍存在的终端，不会再启动一个 Agent。</p></div>`,
        button('task:' + r.uid, '查看工作项', 'secondary') + '<div class="grow"></div>' + openButton(r),
        '',
        'activity',
      )
    }
    const { diagnose } = window.DeskSetup.setup({modal, rpc, notice, esc, demo, refresh:reloadTasks, loadRules})
    const dialogOpen = () => $('drawer').open

    /** 二次确认时重新按 uid 核对当前记录，启动中或已移除的记录不能标记。 */
    async function handleRecovery(cmd, b) {
      const uid = b.closest('[data-recovery-uid]').dataset.recoveryUid
      const item = recoveries.find((r) => r.uid === uid)
      if (!item || item.launching) return notice('记录状态已变化，请刷新后再核对。')
      if (cmd === 'openRecovery') {
        if (!item.available) return notice('原工作区不可用，请手动核对。')
        const result = await rpc('openRecovery', { uid })
        if (result?.opened !== true) return notice('原工作区未打开，请刷新后重试。')
        notice('已打开原工作区，请核对是否已启动。')
        return
      }
      if (cmd === 'resolveRecovery') {
        modal(
          '确认已核对启动结果？',
          recoveryDetails(item) +
            '<p>标记后将移除这条待核对记录，允许向原工作区再次派发此工作项。此次操作不会重发任务或写入已启动历史。</p>',
          '<button class="secondary" data-do="close">取消</button>' +
            button('confirmRecovery', '确认已核对', 'primary', `data-recovery-uid="${esc(uid)}"`),
          '',
          'recovery',
        )
        return
      }
      if (cmd !== 'confirmRecovery' || !b.closest('#drawer[open][data-kind="recovery"]')) return
      const result = await rpc('resolveRecovery', { uid, confirmed: true })
      if (result?.resolved !== true) return notice('未能标记已核对，请刷新后重试。')
      if (b.isConnected && dialogOpen()) {
        $('drawer').close()
        notice('已从待核对列表移除这条记录。')
      }
      await refreshRecovery()
    }

    document.addEventListener('click', async (event) => {
      const b = event.target.closest('[data-wb]')
      if (!b || b.disabled) return
      const [cmd, id] = b.dataset.wb.split(':')
      const r = records.find((t) => t.uid === id)
      // 检查弹窗有独立的重试按钮，关闭后应能立即重新打开。
      if (cmd !== 'diagnostics') b.disabled = true
      try {
        if (cmd === 'page') navigate(id)
        if (cmd === 'state') {
          scope = id
          navigate('agents')
        }
        if (cmd === 'group') {
          filter(id)
          navigate('inbox')
        }
        if(cmd==='pin')await pin(rows()[Number(id)])
        if(cmd==='loadMore')await loadMore()
        if(cmd==='manageViews')views.manage()
        if(cmd==='editView')views.editActive()
        if (cmd === 'item') {
          navigate('inbox')
          open(rows()[Number(id)])
        }
        if (cmd === 'info' && r) info(r)
        if (cmd === 'task' && r) {
          if (dialogOpen()) $('drawer').close()
          navigate('inbox')
          open(rows().find((t) => key(t) === key(r)) || r)
        }
        if (cmd === 'new') createView()
        if (cmd === 'diagnostics') await diagnose()
        if (cmd === 'refresh') await (page === 'history' ? sync() : refresh())
        if (cmd === 'openRecovery' || cmd === 'resolveRecovery' || cmd === 'confirmRecovery')
          await handleRecovery(cmd, b)
        if (cmd === 'clear')
          modal(
            '清空已启动记录？',
            '只清除本机已启动记录。待核对记录、飞书工作项、代码和正在运行的会话均保留。',
            '<button class="secondary" data-do="close">取消</button>' +
              button('confirmClear', '清空本机记录', 'primary'),
            '',
            'activity',
          )
        if (cmd === 'confirmClear') {
          await rpc('clearActivity', { confirmed: true })
          $('drawer').close()
          await refresh()
        }
        if (cmd === 'open' && r) {
          const result = await rpc('openActivity', { uid: id })
          if (dialogOpen()) $('drawer').close()
          notice(
            demo
              ? '离线预览，不会切换真实工作区。'
              : result.focused
                ? '已定位原终端。'
                : '已打开工作区，原终端无法定位。',
          )
        }
      } catch (err) {
        notice(err.message)
      } finally {
        b.disabled = false
      }
    })
    function sync() {
      return Promise.all([refresh(), refreshRecovery()])
    }
    function queueSync() {
      clearTimeout(timer)
      timer = setTimeout(refresh, 280)
    }
    if (!demo) {
      window.orca?.on?.('agent.status.changed', (event) => {
        if (event.terminalId && records.some((r) => r.terminalId === event.terminalId)) queueSync()
      })
      window.orca?.storage?.onDidChange?.(({ key }) => {
        if (key === 'activity:v1') queueSync()
        if (key === 'recovery:v1') void refreshRecovery()
      })
    }
    render()
    return { sync, render, syncRows, badge, latest, navigate, active: () => page,records:()=>records,showRecord(uid){
       const record=records.find(t=>t.uid===uid)
       if(record)info(record)
       else notice('这条记录已失效，请刷新。')
    }}
  }
  window.DeskBench = { mount, developing }
})()
