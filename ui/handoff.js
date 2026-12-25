;(() => {
  'use strict'

  /** 一次打开对应一份交接草稿。切换目标、返回编辑均保留在本次弹窗内。 */
  function start(ctx, previous) {
    const { data, docs, rpc, drawer, notice, demo, sync, bug } = ctx
    const compose = window.DeskCompose
    const $ = (id) => document.getElementById(id)
    let ticket, issuing = false
    ctx.chosen = {}
    ctx.mode = previous ? 'build' : bug ? 'bug' : 'analysis'
    if (previous) {
      ctx.chosen.agent = previous.agent
      const current = ctx.targets.workspaces.find(w => w.id === ctx.targets.currentId)
      // 从原会话新建任务时，不把已经改变的聚焦工作区当成原目标。
      if (!data.saved && (current?.id !== previous.workspaceId || (current.branch || '') !== previous.branch))
        ctx.chosen.workspaceId = ''
    }

    function edit() {
      ticket = null
      compose.config(ctx)
    }

    /** 预览只提交已读文档的引用。等待期间允许关闭，迟到的响应不能重开弹窗。 */
    async function review(button) {
      const workspaceId = $('ws').value, agent = $('agent').value
      if (!workspaceId || !agent) return notice('请选择目标工作区和 Agent。')
      const instruction = $('instruction').value.trim()
      if (!instruction) return notice('请填写指令或选择其他模板。')
      ctx.chosen = { workspaceId, agent }
      ctx.draft = instruction
      ctx.mode = $('instruction').dataset.mode
      const indices = docs.flatMap((d, index) => {
        if (!d.checked) return []
        return d.selected ? [{ index, snapshot: d.doc.snapshot, sections: d.selected }] : [index]
      })
      const body = drawer.querySelector('.scroll')
      const current = () => button.isConnected && drawer.open && ctx.isCurrent()
      body.inert = true
      try {
        const result = await rpc('prepare', {
          workspaceId, agent, token: data.token, targetVersion: ctx.targets.targetVersion,
          indices, instruction, mode: ctx.mode,
        })
        if (!current()) return
        if (result.workspaceChanged) {
          const refreshed = await rpc('targets', { token: data.token })
          if (!current()) return
          ctx.targets = refreshed
          ctx.chosen = { workspaceId: '', agent }
          edit()
          return notice('工作区或分支已变化，已刷新列表。请重新选择工作区并预览。')
        }
        const { workspace, prompt, expires } = result
        if (!result.ticket || workspace?.id !== workspaceId) return notice('无法核对派发工作区，请重新预览。')
        ticket = result.ticket
        compose.review({ ...ctx, workspace, prompt, expires })
      } finally {
        body.inert = false
      }
    }

    /** 用户明确确认后才消耗票据，回执不确定时由最近开发中的待核对记录接管。 */
    async function send(button) {
      if (!ticket || issuing) return
      issuing = true
      const once = ticket
      ticket = null
      try {
        const receipt = await rpc('launch', { ticket: once })
        drawer.close()
        notice(receipt?.warning || (demo ? '已模拟派发，未启动真实 Agent。' : 'Agent 终端已启动，请在目标工作区核对执行情况。'))
      } finally {
        issuing = false
        button.hidden = true
        void sync()
      }
    }

    edit()
    return { edit, review, send, issuing: () => issuing }
  }

  window.DeskHandoff = { start }
})()
