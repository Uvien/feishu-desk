import { selectedDocuments } from './handoff.mjs'

/** 编排一次交接。面板持有工作项快照，目标复核和实际启动交给宿主适配器。 */
export function createHandoffService({ current, sessionForTicket, bindings, dispatch, activity, recovery }) {
  const launching = new Set()

  return {
    async recovery() {
      return (await recovery.list()).map((row) => ({ ...row, launching: launching.has(row.uid) }))
    },
    openRecovery: ({ uid }) => recovery.open(uid),
    async resolveRecovery({ uid, confirmed }) {
      if (confirmed !== true) throw new Error('请先确认已核对目标工作区。')
      if (launching.has(uid)) throw new Error('正在启动，请稍后再核对。')
      return recovery.resolve(uid)
    },
    async prepare({ token, indices, workspaceId, targetVersion, agent, instruction, mode }, panel) {
      const s = current(panel, token)
      const docs = selectedDocuments(indices, s.cache)
      if (s.choices && s.choices.version !== targetVersion) return { workspaceChanged: true }
      const fingerprint = s.choices?.byId.get(workspaceId)
      if (!s.choices?.withAgents || !fingerprint) throw new Error('请重新选择本机工作区。')
      // 等待 CLI 时若正文、候选工作区或预览已变，迟到的票据不得重新生效。
      const pending = {}
      s.preview = pending
      const result = await dispatch.prepare(
        { item: s.item, docs, workspaceId, agent, instruction, fingerprint },
        panel,
      )
      if (s.saved) await bindings.check(s)
      if (current(panel, token).preview !== pending) throw new Error('资料已变化，请重新预览。')
      if (result.workspaceChanged) return result
      const { workspace, ...preview } = result
      s.preview = { ticket: result.ticket, workspace, agent, mode }
      const { id, name, project, branch } = workspace
      return { ...preview, workspace: { id, name, project, branch } }
    },
    async launch({ ticket }, panel) {
      const s = sessionForTicket(panel, ticket)
      if (!s) throw new Error('面板或资料已变化，请重新预览。')
      const preview = s.preview
      const { workspace, agent } = preview
      const target = { item: s.item, workspace, agent }
      let uid, receipt
      try {
        receipt = await dispatch.launch(ticket, panel, {
          async beforeCheck() {
            await bindings.check(s)
            uid = await recovery.begin(target)
            launching.add(uid)
          },
          ensureCurrent() {
            if (sessionForTicket(panel, ticket) !== s || s.preview !== preview)
              throw new Error('工作项或关联已变化，请重新预览。')
          },
        })
        await activity.record({ ...target, mode: preview.mode, terminalId: receipt.terminalId })
        await recovery.finish(uid)
        return receipt
      } catch (error) {
        // 收到终端回执后，历史或清理失败都必须保留待核对记录，不能引导重发。
        if (receipt) return {
          ...receipt,
          warning: '终端已启动，但记录保存失败。请到「最近开发」核对，不要重复启动。',
        }
        if (uid && !error.outcomeUnknown) {
          try {
            await recovery.finish(uid)
          } catch {
            throw new Error('未启动 Agent，待核对记录清理失败。请到「最近开发」核对。')
          }
        }
        throw error
      } finally {
        launching.delete(uid)
      }
    },
  }
}
