import { readWorkspaces } from './workspaces.mjs'

const keyFor = (item) => 'binding:' + item.projectKey + ':' + item.id
const label = (value) => typeof value === 'string' ? value.trim().slice(0, 192).toWellFormed() : ''
const changed = '工作区关联已变化，请刷新工作项详情后重试。'
const verify = '关联工作区已变化或需要核对，请重新选择工作区并保存。'

/** 只返回详情展示字段，不向面板发送工作区指纹和路径。 */
export function bindingLabel(saved) {
  if (!saved) return null
  const { workspaceId, name, branch, project } = saved
  return { workspaceId, name, branch: branch ?? null, project: project ?? null }
}

export function createBindings(orca) {
  let pending = Promise.resolve()

  /** 侧栏和主标签共用一个 Worker，串行复核关联和执行打开、写入操作。 */
  function enqueue(action) {
    const result = pending.then(action)
    pending = result.catch(() => {})
    return result
  }

  async function read(item) {
    try {
      return (await orca.storage.get(keyFor(item))) ?? null
    } catch {
      throw new Error('无法读取工作区关联，请检查插件存储权限。')
    }
  }

  async function check(session) {
    const actual = await read(session.item)
    const saved = session.saved
    if (saved?.workspaceId !== actual?.workspaceId || saved?.fingerprint !== actual?.fingerprint)
      throw new Error(changed)
  }

  function save(session, workspaceId, targetVersion, ensureCurrent) {
    return enqueue(async () => {
      await check(session)
      let saved = null
      if (workspaceId) {
        const w = (await readWorkspaces(orca)).get(workspaceId)
        const choices = session.choices
        if (!w || !choices || choices.version !== targetVersion || choices.byId.get(w.id) !== w.fingerprint)
          throw new Error('工作区已变化，请重新打开工作区选择。')
        saved = {
          workspaceId: w.id, name: w.name, project: w.project, branch: w.branch, fingerprint: w.fingerprint,
          title: label(session.item.title), projectName: label(session.item.projectName),
        }
      }
      ensureCurrent()
      try {
        if (saved) await orca.storage.set(keyFor(session.item), saved)
        else await orca.storage.delete(keyFor(session.item))
      } catch {
        throw new Error('工作区关联保存失败，请检查插件存储权限。')
      }
      session.saved = saved
      session.preview = null
      session.choices = null
      return bindingLabel(saved)
    })
  }

  /** 只接受当前工作项已保存的目标，旧版或迁移记录必须重新选择。 */
  function open(session, ensureCurrent) {
    return enqueue(async () => {
      await check(session)
      const saved = session.saved
      if (!saved?.fingerprint) throw new Error(verify)
      const workspace = (await readWorkspaces(orca)).get(saved.workspaceId)
      if (workspace?.fingerprint !== saved.fingerprint) throw new Error(verify)
      ensureCurrent()
      try {
        const result = await orca.host.call('workspace.open', { workspaceId: workspace.id })
        if (result?.opened !== true) throw new Error()
        return { opened: true }
      } catch {
        throw new Error('无法打开本机工作区，请检查 Orca 工作区写入权限。')
      }
    })
  }

  /** 反查以宿主当前工作区为准，不依赖待办分页，不批量请求飞书详情。 */
  async function items() {
    await pending
    const workspace = await focusedWorkspace(orca)
    if (!workspace) return { workspace: null, items: [], truncated: false }
    const matches = []
    let truncated = false
    try {
      const keys = [...await orca.storage.keys()].filter(key =>
        key.length <= 264 && /^binding:[\p{L}\p{N}_][\p{L}\p{N}_.-]*:[1-9]\d*$/u.test(key))
      // 分批读取，只按当前工作区命中的数量控制返回体大小。
      for (let i = 0; i < keys.length && !truncated; i += 8) {
        const group = keys.slice(i, i + 8)
        const rows = await Promise.all(group.map(key => orca.storage.get(key)))
        for (const [index, row] of rows.entries()) {
          if (row?.workspaceId !== workspace.id) continue
          if (matches.length >= 500) {
            truncated = true
            break
          }
          const [, projectKey, id] = group[index].split(':')
          matches.push({
            projectKey, id, title: label(row.title), projectName: label(row.projectName),
            verified: row.fingerprint === workspace.fingerprint,
          })
        }
      }
    } catch {
      throw new Error('无法读取本机关联，请检查插件存储权限。')
    }
    if ((await focusedWorkspace(orca))?.fingerprint !== workspace.fingerprint)
      throw new Error('当前工作区已切换，请重新查找。')
    const { name, project, branch } = workspace
    return { workspace: { name, project, branch }, items: matches, truncated }
  }

  return { read, check, save, open, items }
}

async function focusedWorkspace(orca) {
  try {
    const context = await orca.host.call('workspace.readContext')
    if (!context?.workspaceId) return null
    return (await readWorkspaces(orca)).get(context.workspaceId)
  } catch {
    throw new Error('无法读取当前工作区，请检查 Orca 工作区读取权限。')
  }
}
