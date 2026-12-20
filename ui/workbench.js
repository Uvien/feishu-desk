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

    function nav(){
      const wait=records.filter(needs).length
      const html=menus.map(([id,label,glyph])=>{
        const count=id==='agents'?wait:id==='inbox'?meta().total:0
        const title=esc(label+(count?' · '+count:''))
        return button('page:'+id,icon(glyph,18)+`<span>${label}</span>`+(count?`<b>${count}</b>`:''),'',`aria-pressed="${page===id}" aria-label="${title}" title="${title}"`)
      }).join('')
      if(tabs.dataset.active!==page||tabs.dataset.n!==[wait,meta().total].join()){
       tabs.innerHTML=html
       tabs.dataset.active=page
       tabs.dataset.n=[wait,meta().total].join()
      }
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
   ${agent ? button('refresh', icon('sync', 15) + '刷新', 'secondary') : records.length ? button('clear', '清空记录', 'secondary') : ''}</div>
   ${pick}${problem ? '<p class="wb-attention">' + esc(problem) + '</p>' : ''}
   <section class="wb-runs ${agent ? '' : 'wide'}">${
     list
       .map(
         (r) => `<article class="wb-panel wb-run">
   <div class="line"><span class="wb-code">${icon('agent', 19)}</span><div class="grow"><strong>${esc(r.agent)}</strong> <small>· ${clock(activityTime(r))}</small></div>${badge(r)}</div>
   <h3>${esc(r.title || '未命名工作项')}</h3>
   <div class="hint">#${esc(r.id)} · ${esc(r.projectName || '飞书项目')}${r.stage ? ' · 派发时 ' + esc(r.stage) : ''}</div>
   <div class="wb-location">${icon('route', 15)}<span>${esc(r.workspaceName || '原工作区')}${r.branch ? ' / ' + esc(r.branch) : ''}</span></div>
   <div class="line wb-runbar">${button('task:' + r.uid, '查看工作项', 'smallbtn')}<div class="grow"></div>${openButton(r)}</div>
   </article>`,
       )
       .join('') ||
     `<div class="blank">${icon('agent', 30)}<strong>${loading ? '正在读取记录…' : records.length ? '此状态暂无会话' : '暂无派发记录'}</strong>${records.length ? '切换其他状态查看。' : '选择待办并确认派发后，可在这里跟进。'}<div>${button('page:inbox', '查看待办', 'secondary')}</div></div>`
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
      return true
    }
    function info(r) {
      modal(
        '最近开发',
        `<div class="wb-info"><h3>${esc(r.title)}</h3>
  <p class="hint">#${esc(r.id)} · ${esc(r.projectName)} · ${esc(r.agent)}</p>
  <div class="wb-location">${icon('route')}${esc(r.workspaceName || '原工作区')} ${esc(r.branch)}</div>
  ${badge(r)}<p class="hint">派发于 ${clock(r.at)}。只定位原工作区和仍存在的终端，不会再启动一个 Agent。</p></div>`,
        button('task:' + r.uid, '查看工作项', 'secondary') + '<div class="grow"></div>' + openButton(r),
        '',
        'activity',
      )
    }
    const { diagnose } = window.DeskSetup.setup({modal, rpc, notice, esc, demo, refresh:reloadTasks, loadRules})
    const dialogOpen = () => $('drawer').open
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
        if (cmd === 'refresh') await sync()
        if (cmd === 'clear')
          modal(
            '清空最近开发记录？',
            '只清除本机派发记录。飞书工作项、代码和正在运行的会话均保留。',
            '<button class="secondary" data-do="close">取消</button>' +
              button('confirmClear', '清空本机记录', 'primary'),
            '',
            'activity',
          )
        if (cmd === 'confirmClear') {
          await rpc('clearActivity', { confirmed: true })
          $('drawer').close()
          await sync()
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
    async function sync() {
      if (await refresh()) onPage('update', page)
    }
    function queueSync() {
      clearTimeout(timer)
      timer = setTimeout(sync, 280)
    }
    if (!demo) {
      window.orca?.on?.('agent.status.changed', (event) => {
        if (event.terminalId && records.some((r) => r.terminalId === event.terminalId)) queueSync()
      })
      window.orca?.storage?.onDidChange?.(({ key }) => {
        if (key === 'activity:v1') queueSync()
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
