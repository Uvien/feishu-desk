import { createHash } from 'node:crypto'

/** 派发和历史定位使用同一份本机工作区标识。路径仅参与指纹计算。 */
export function localWorkspaces(rows) {
  const result = new Map()
  for (const [id, matches] of Map.groupBy(rows, (row) => row?.id)) {
    if (matches.length !== 1 || typeof id !== 'string' || !id.trim() || id.length > 1024) continue
    const { hostId, path, kind, projectId, project, name, branch } = matches[0]
    if (hostId !== 'local' && hostId !== null) continue
    if (typeof path !== 'string' || !path.trim() || /^[\\/]{2}wsl(?:\.localhost|\$)(?:[\\/]|$)/i.test(path))
      continue
    // 字段顺序属于 activity:v1 存储格式，须兼容已有派发记录。
    const identity = JSON.stringify([id, kind, path, hostId, projectId, project, name, branch])
    const fingerprint = createHash('sha256').update(identity).digest('hex')
    result.set(id, { id, name, project: project ?? null, branch: branch ?? null, hostId, fingerprint })
  }
  return result
}

export async function readWorkspaces(orca) {
  try {
    const { workspaces } = await orca.host.call('workspace.list')
    return localWorkspaces(workspaces)
  } catch {
    throw new Error('无法读取 Orca 工作区，请检查工作区读取权限后重试。')
  }
}

/** 聚焦信息仅决定默认值，读取失败时仍允许手动选择。 */
export async function workspaceOptions(orca) {
  const [rows, context] = await Promise.all([
    readWorkspaces(orca),
    Promise.resolve().then(() => orca.host.call('workspace.readContext')).catch(() => null),
  ])
  return { workspaces: [...rows.values()], currentId: rows.has(context?.workspaceId) ? context.workspaceId : '' }
}
