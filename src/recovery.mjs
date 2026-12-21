import { randomUUID } from 'node:crypto'
import { localWorkspaces } from './workspaces.mjs'

const KEY = 'recovery:v1'
const LIMIT = 50
const NOT_FOUND = '未找到这条待核对记录，请刷新「最近开发」。'
const pending = new WeakMap()
const validId = (value) => typeof value === 'string' && value.length <= 1024 && !!value.trim()
const label = (value) => (typeof value === 'string' ? value.trim().slice(0, 512).toWellFormed() : '')

/** 读写共用字段白名单，路径只参与工作区指纹计算。 */
function metadata(row) {
  if (
    !row ||
    ![row.uid, row.id, row.projectKey, row.workspaceId, row.agent].every(validId) ||
    !/^[1-9]\d*$/.test(row.id) ||
    !Number.isSafeInteger(row.at) ||
    row.at < 0 ||
    typeof row.fingerprint !== 'string' ||
    !/^[a-f0-9]{64}$/.test(row.fingerprint)
  ) {
    throw new Error('启动信息不完整，无法保存待核对记录。')
  }
  return {
    uid: row.uid,
    id: row.id,
    projectKey: row.projectKey,
    title: label(row.title),
    workspaceId: row.workspaceId,
    workspaceName: label(row.workspaceName),
    branch: label(row.branch),
    agent: row.agent,
    at: row.at,
    fingerprint: row.fingerprint,
  }
}

export function createRecovery(orca) {
  const queueKey = orca.storage ?? orca

  /** 同一 Worker 内按存储串行执行查重和写入，失败不阻塞下一次操作。 */
  function enqueue(action) {
    const write = (pending.get(queueKey) ?? Promise.resolve()).then(action)
    pending.set(queueKey, write.catch(() => {}))
    return write
  }

  async function read() {
    try {
      const rows = await orca.storage.get(KEY)
      if (rows == null) return []
      // 损坏的记录不能当作已核对，否则下次写入可能放行重复启动。
      if (!Array.isArray(rows)) throw new Error()
      const entries = Array.from(rows, metadata)
      if (new Set(entries.map((row) => row.uid)).size !== entries.length) throw new Error()
      return entries
    } catch {
      throw new Error('无法读取待核对记录，请检查本机存储和插件权限。')
    }
  }

  async function save(rows) {
    try {
      await orca.storage.set(KEY, rows)
    } catch {
      throw new Error('无法保存待核对记录，请检查插件存储权限或剩余空间。')
    }
  }

  /** 启动前固定确认时的目标，只有持久化成功才能继续派发。 */
  async function begin({ item, workspace, agent }) {
    const entry = metadata({
      uid: randomUUID(),
      id: Number.isSafeInteger(item?.id) ? String(item.id) : item?.id,
      projectKey: item?.projectKey,
      title: item?.title,
      workspaceId: workspace?.id,
      workspaceName: workspace?.name,
      branch: workspace?.branch,
      fingerprint: workspace?.fingerprint,
      agent,
      at: Date.now(),
    })
    return enqueue(async () => {
      const rows = await read()
      const duplicate = rows.some(
        (row) => row.projectKey === entry.projectKey && row.id === entry.id && row.workspaceId === entry.workspaceId,
      )
      if (duplicate) throw new Error('此工作项在该工作区有未核对的启动记录，请先到「最近开发」核对。')
      if (rows.length >= LIMIT) throw new Error('待核对记录已满 50 条，请先到「最近开发」核对。')
      await save([entry, ...rows])
      return entry.uid
    })
  }

  /** 历史已写入或已确定未启动时允许重复清理，人工核对须命中原记录。 */
  function remove(uid, required) {
    return enqueue(async () => {
      const rows = await read()
      const index = rows.findIndex((row) => row.uid === uid)
      if (index < 0) {
        if (required) throw new Error(NOT_FOUND)
        return
      }
      rows.splice(index, 1)
      await save(rows)
    })
  }

  async function workspaces() {
    try {
      const { workspaces } = await orca.host.call('workspace.list')
      return localWorkspaces(workspaces)
    } catch {
      return new Map()
    }
  }

  async function list() {
    await pending.get(queueKey)
    const rows = await read()
    if (!rows.length) return []
    const current = await workspaces()
    return rows.map(({ fingerprint, ...row }) => ({
      ...row,
      available: current.get(row.workspaceId)?.fingerprint === fingerprint,
    }))
  }

  /** 中断后无法确认终端归属，只打开重新核验通过的原工作区。 */
  async function open(uid) {
    await pending.get(queueKey)
    const entry = (await read()).find((row) => row.uid === uid)
    if (!entry) throw new Error(NOT_FOUND)
    const { workspaceId, fingerprint } = entry
    if ((await workspaces()).get(workspaceId)?.fingerprint !== fingerprint)
      throw new Error('原本机工作区已变化或不可用，请检查工作区和分支。')
    try {
      const result = await orca.host.call('workspace.open', { workspaceId })
      if (result?.opened !== true) throw new Error()
      return { opened: true }
    } catch {
      throw new Error('无法打开工作区，请检查 Orca 的工作区写入权限。')
    }
  }

  const finish = (uid) => remove(uid, false)
  async function resolve(uid) {
    await remove(uid, true)
    return { resolved: true }
  }

  return { begin, finish, list, open, resolve }
}
