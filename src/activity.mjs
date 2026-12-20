import { createHash, randomUUID } from 'node:crypto'

const KEY = 'activity:v1'
const LIMIT = 50
const MAX_BYTES = 128 * 1024
const STATES = new Set(['working', 'waiting', 'blocked', 'done'])
const validId = (value) => typeof value === 'string' && value.length <= 1024 && !!value.trim()
const label = (value) => (typeof value === 'string' ? value.trim().slice(0, 512).toWellFormed() : '')

/** 读写都只取展示所需的字段，避免把正文、提示词或过期状态带到面板。 */
export function metadata(row) {
  if (!row || ![row.uid, row.id, row.projectKey, row.workspaceId, row.terminalId, row.agent].every(validId))
    return null
  if (!Number.isSafeInteger(row.at) || row.at < 0 || !/^[1-9]\d*$/.test(row.id)) return null
  return {
    uid: row.uid,
    id: row.id,
    projectKey: row.projectKey,
    projectName: label(row.projectName),
    title: label(row.title),
    type: label(row.type),
    stage: label(row.stage),
    workspaceId: row.workspaceId,
    workspaceName: label(row.workspaceName),
    branch: label(row.branch),
    terminalId: row.terminalId,
    agent: row.agent,
    at: row.at,
    fingerprint:
      typeof row.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(row.fingerprint) ? row.fingerprint : '',
  }
}

/** 按 JSON 实际字节数截去最旧记录，工作区和终端标识必须完整保留。 */
function bounded(rows) {
  let bytes = 2
  for (const [index, row] of rows.entries()) {
    bytes += Buffer.byteLength(JSON.stringify(row)) + (index ? 1 : 0)
    if (index >= LIMIT || bytes > MAX_BYTES) return rows.slice(0, index)
  }
  return rows
}

/** 用派发时的工作区属性复核同名、换分支和路径复用，路径本身不落盘。 */
async function localWorkspaces(orca) {
  const result = new Map()
  try {
    const { workspaces } = await orca.host.call('workspace.list')
    for (const [id, rows] of Map.groupBy(workspaces, (row) => row?.id)) {
      if (rows.length !== 1 || !validId(id)) continue
      const { hostId, path, kind, projectId, project, name, branch } = rows[0]
      if (hostId !== 'local' && hostId !== null) continue
      if (typeof path !== 'string' || !path.trim() || /^[\\/]{2}wsl(?:\.localhost|\$)(?:[\\/]|$)/i.test(path))
        continue
      const identity = JSON.stringify([id, kind, path, hostId, projectId, project, name, branch])
      const fingerprint = createHash('sha256').update(identity).digest('hex')
      result.set(id, { name, branch, fingerprint })
    }
  } catch {
    // 读取失败时保留历史，禁止用当前聚焦的工作区代替原目标。
    return new Map()
  }
  return result
}

/** 只核验本次列表中的终端，不根据工作区汇总状态或 Agent 名称推断。 */
async function checkStates(orca, rows) {
  const workspaceId = rows[0].workspaceId
  try {
    const { agents } = await orca.host.call('agents.list', { workspaceId })
    const byTerminal = Map.groupBy(agents, (agent) => agent?.terminalId)
    for (const row of rows) {
      const matches = byTerminal.get(row.terminalId)
      if (matches?.length !== 1) continue
      const { agent, state, stateStartedAt } = matches[0]
      if ((agent && agent !== row.agent) || !STATES.has(state)) continue
      row.state = state
      if (Number.isSafeInteger(stateStartedAt) && stateStartedAt >= 0) row.stateAt = stateStartedAt
    }
  } catch {
    // 单个工作区无权限或已关闭，其余工作区仍可核验。
  }
}

export function createActivity(orca) {
  let pending = Promise.resolve()

  /** 两个面板共享同一 worker，写入和清空按调用顺序执行。 */
  function enqueue(action) {
    const write = pending.then(action)
    pending = write.catch(() => {})
    return write
  }

  async function read() {
    try {
      const rows = await orca.storage.get(KEY)
      if (rows == null) return []
      return rows
        .map(metadata)
        .filter(Boolean)
        .sort((a, b) => b.at - a.at)
        .slice(0, LIMIT)
    } catch {
      throw new Error('无法读取最近开发记录，请检查插件存储权限。')
    }
  }

  /** 仅供 worker 在派发成功、拿到实际终端标识后调用。 */
  async function record({ item, workspaceId, agent, terminalId }) {
    const entry = metadata({
      uid: randomUUID(),
      id: Number.isSafeInteger(item?.id) ? String(item.id) : item?.id,
      projectKey: item?.projectKey,
      projectName: item?.projectName,
      title: item?.title,
      type: item?.type,
      stage: label(item?.status) || item?.node,
      workspaceId,
      terminalId,
      agent,
      at: Date.now(),
    })
    if (!entry) throw new Error('派发信息不完整，无法保存最近开发记录。')
    return enqueue(async () => {
      const [history, workspaces] = await Promise.all([read(), localWorkspaces(orca)])
      const workspace = workspaces.get(workspaceId)
      entry.workspaceName = label(workspace?.name)
      entry.branch = label(workspace?.branch)
      entry.fingerprint = workspace?.fingerprint ?? ''
      const others = history.filter((row) => row.workspaceId !== workspaceId || row.terminalId !== terminalId)
      try {
        await orca.storage.set(KEY, bounded([entry, ...others]))
      } catch {
        throw new Error('无法保存最近开发记录，请检查插件存储权限。')
      }
    })
  }

  async function list() {
    await pending
    const history = await read()
    if (!history.length) return []
    const workspaces = await localWorkspaces(orca)
    const rows = history.map(({ fingerprint, ...entry }) => ({
      ...entry,
      state: 'unknown',
      available: workspaces.get(entry.workspaceId)?.fingerprint === fingerprint,
    }))
    // Host API 1.10 起才能指定工作区，旧版不能安全地跨工作区查询。
    if (orca.api?.major === 1 && orca.api.minor < 10) return rows
    const groups = Map.groupBy(
      rows.filter((row) => row.available),
      (row) => row.workspaceId,
    )
    const batches = [...groups.values()]
    for (let i = 0; i < batches.length; i += 4) {
      await Promise.all(batches.slice(i, i + 4).map((group) => checkStates(orca, group)))
    }
    return rows
  }

  async function open(uid) {
    await pending
    const entry = (await read()).find((row) => row.uid === uid)
    if (!entry) throw new Error('未找到这条最近开发记录，请刷新列表。')
    const { workspaceId, terminalId, fingerprint } = entry
    if ((await localWorkspaces(orca)).get(workspaceId)?.fingerprint !== fingerprint)
      throw new Error('原本机工作区已变化或不可用，请检查工作区和分支。')
    try {
      const { opened } = await orca.host.call('workspace.open', { workspaceId })
      if (opened !== true) throw new Error()
    } catch {
      throw new Error('无法打开工作区，请检查 Orca 的工作区写入权限。')
    }
    // terminal.focus 会跨区切换，先从已核验的工作区确认终端仍在。
    try {
      const { terminals, truncated } = await orca.host.call('terminal.list', { workspaceId })
      if (!terminals.some((row) => row.id === terminalId)) {
        if (!truncated) return { focused: false }
        // terminal.list 最多给出 50 个终端，补查时仍须确认焦点所在工作区。
        const context = await orca.host.call('workspace.readContext')
        if (context?.workspaceId !== workspaceId || !context.terminals.some((row) => row.id === terminalId))
          return { focused: false }
      }
      const { focused } = await orca.host.call('terminal.focus', { terminalId })
      return { focused: focused === true }
    } catch {
      // 工作区已经打开，终端关闭或窗口焦点被抢占时无需重试。
      return { focused: false }
    }
  }

  async function clear() {
    return enqueue(async () => {
      try {
        await orca.storage.delete(KEY)
      } catch {
        throw new Error('无法清空最近开发记录，请检查插件存储权限。')
      }
      return []
    })
  }

  return { record, list, open, clear }
}
