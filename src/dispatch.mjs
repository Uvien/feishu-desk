import { randomUUID } from 'node:crypto'
import { readWorkspaces, workspaceOptions } from './workspaces.mjs'
import { createHandoffTicket, buildPrompt, TICKET_TTL, CHECK_TERMINAL } from './handoff.mjs'

const hasText = (value) => typeof value === 'string' && value.trim().length > 0

export function createDispatch(orca, run) {
  const tickets = new Map()

  async function agents() {
    // 未指定 --environment 时，CLI 可能被继承的配置指向配对主机。
    const environment = process.env.ORCA_ENVIRONMENT
    if (process.env.ORCA_PAIRING_CODE || (environment && environment !== 'local')) {
      throw new Error('当前 Orca CLI 可能连接远端，请切换到本机后再派发。')
    }
    try {
      const reply = await run('orca', ['agent', 'installed', '--json'])
      const result = reply.result ?? reply
      if (
        reply.ok === false ||
        !Array.isArray(result.agents) ||
        (result.hostId != null && result.hostId !== 'local')
      )
        throw new Error()
      const installed = new Map()
      const defaults = new Set()
      for (const { id, name, displayName, label, default: preferred } of result.agents) {
        if (!hasText(id)) continue
        if (preferred === true) defaults.add(id)
        installed.set(id, { id, name: [name, displayName, label, id].find(hasText) })
      }
      // 仅信任唯一默认项。宿主未指定或返回多个默认项时维持原始顺序。
      const rows = [...installed.values()]
      if (defaults.size === 1) rows.sort((a, b) => Number(defaults.has(b.id)) - Number(defaults.has(a.id)))
      return rows
    } catch {
      throw new Error('无法读取本机已安装的 Agent，请检查 Orca CLI 后重试。')
    }
  }

  async function targets() {
    const [options, installed] = await Promise.all([workspaceOptions(orca), agents()])
    return { ...options, agents: installed }
  }

  /** 名称、分支和实际路径都参与复查，避免同一标识指向已变化的工作区。 */
  async function resolve(workspaceId, agent) {
    // CLI 可能等待数秒，最后再读分支，缩短复查与调用宿主之间的间隔。
    if (!(await agents()).some((row) => row.id === agent)) throw new Error('请选择本机已安装且可用的 Agent。')
    return (await readWorkspaces(orca)).get(workspaceId)
  }

  async function prepare({ item, docs = [], workspaceId, agent, instruction = '', fingerprint }, panelId) {
    if (!hasText(panelId)) throw new Error('缺少面板标识，请重新打开面板。')
    const workspace = await resolve(workspaceId, agent)
    if (fingerprint && workspace?.fingerprint !== fingerprint) return { workspaceChanged: true }
    if (!workspace) throw new Error('请选择仍然可用的本机工作区。')
    const prompt = buildPrompt(item, docs, instruction, workspace)
    const ticket = randomUUID()
    const expires = Date.now() + TICKET_TTL
    tickets.set(ticket, createHandoffTicket({
      panelId, expires, fingerprint: workspace.fingerprint, workspaceId, agent, prompt,
    }))
    setTimeout(() => tickets.delete(ticket), TICKET_TTL).unref()
    return { ticket, prompt, expires, workspace }
  }

  async function launch(ticket, panelId, { beforeCheck, ensureCurrent } = {}) {
    const entry = tickets.get(ticket)
    if (!entry) throw new Error('预览票据已过期或无效，请重新预览。')
    const request = entry.claim(panelId, Date.now())
    // 先落盘，再复查分支与有效期，避免写入期间目标变化。
    if (beforeCheck) await beforeCheck()
    const workspace = await resolve(request.workspaceId, request.agent)
    entry.verify(workspace?.fingerprint, Date.now())
    ensureCurrent?.()
    try {
      const { terminalId } = await orca.host.call('agent.launch', request)
      if (!hasText(terminalId)) throw new Error()
      return { terminalId }
    } catch (error) {
      if (error?.code === 'too_large') throw new Error('Orca 拒绝过长的提示词，请减少文档或缩短指令。')
      const reason = error?.code === 'timeout' ? '启动 Agent 超时，结果未知。' : '无法确认 Agent 是否启动。'
      throw Object.assign(new Error(reason + CHECK_TERMINAL + '请到「最近开发」核对。'), { outcomeUnknown: true })
    }
  }

  return { targets, prepare, launch }
}
