import { bindingEntries, bindingKeys, bindingLimit, packBindings, readBinding, writeBinding } from './binding-store.mjs'
import { readWorkspaces } from './workspaces.mjs'

const keyFor = (item) => 'binding:' + item.projectKey + ':' + item.id
const label = (value) => typeof value === 'string' ? value.trim().slice(0, 192).toWellFormed() : ''
const changed = '工作区关联已变化，请刷新工作项详情后重试。'
const verify = '关联工作区已变化或需要核对，请重新选择工作区并保存。'

/** 展示字段中排除工作区路径、指纹和存储中的业务标题。 */
export function bindingLabel(saved) {
  return packBindings(bindingEntries(saved).map(({ workspaceId, name, branch, project }) =>
    ({ workspaceId, name, branch: branch ?? null, project: project ?? null })))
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
      return await readBinding(orca.storage, keyFor(item))
    } catch {
      throw new Error('无法读取工作区关联，请检查插件存储权限。')
    }
  }

  async function check(session) {
    const actual = bindingEntries(await read(session.item))
    const shown = bindingEntries(session.saved)
    if (actual.length !== shown.length || actual.some((entry, i) =>
      entry.workspaceId !== shown[i].workspaceId || entry.fingerprint !== shown[i].fingerprint))
      throw new Error(changed)
  }

  function save(session, { workspaceId, targetVersion, operation = 'replace', previousId }, ensureCurrent) {
    return enqueue(async () => {
      await check(session)
      const entries = bindingEntries(session.saved)
      const remove = operation === 'remove' || (operation === 'replace' && workspaceId === '' && entries.length === 1)
      const add = operation === 'add'
      if (!['add', 'replace', 'remove'].includes(operation)) throw new Error('未知的工作区操作。')
      if (add && entries.length >= bindingLimit) throw new Error('每个工作项最多关联 12 个工作区。')
      // 多项关联必须显式指明被替换或解除的目标，不使用列表顺序推断。
      const oldId = previousId ?? (entries.length === 1 && operation === 'replace' ? entries[0].workspaceId : null)
      const index = entries.findIndex((row) => row.workspaceId === oldId)
      if (!add && (entries.length || previousId != null || remove) && index < 0) throw new Error(changed)
      if (remove) {
        if (workspaceId !== '') throw new Error('请确认要解除的工作区。')
        entries.splice(index, 1)
      } else {
        if (!workspaceId) throw new Error('请选择要关联的工作区。')
        if (entries.some((row, i) => row.workspaceId === workspaceId && (add || i !== index)))
          throw new Error('该工作区已关联，请选择其他工作区。')
        const w = (await readWorkspaces(orca)).get(workspaceId)
        const choices = session.choices
        if (!w || !choices || choices.version !== targetVersion || choices.byId.get(w.id) !== w.fingerprint)
          throw new Error('工作区已变化，请重新打开工作区选择。')
        const next = {
          workspaceId: w.id, name: w.name, project: w.project, branch: w.branch, fingerprint: w.fingerprint,
          title: label(session.item.title), projectName: label(session.item.projectName),
        }
        if (add || index < 0) entries.push(next)
        else entries[index] = next
      }
      const saved = packBindings(entries)
      ensureCurrent()
      try {
        await writeBinding(orca.storage, keyFor(session.item), saved, ensureCurrent)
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
  function open(session, workspaceId, ensureCurrent) {
    return enqueue(async () => {
      await check(session)
      const entries = bindingEntries(session.saved)
      const selected = workspaceId ?? (entries.length === 1 ? entries[0].workspaceId : null)
      const saved = entries.find(row => row.workspaceId === selected)
      if (!saved && entries.length > 1) throw new Error('请选择本工作项已关联的工作区。')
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
      const stored = new Set(await orca.storage.keys())
      const keys = [...bindingKeys(stored)].filter(key =>
        key.length <= 264 && /^binding:[\p{L}\p{N}_][\p{L}\p{N}_.-]*:[1-9]\d*$/u.test(key))
      // 分批读取，只按当前工作区命中的数量控制返回体大小。
      for (let i = 0; i < keys.length && !truncated; i += 8) {
        const group = keys.slice(i, i + 8)
        const rows = await Promise.all(group.map(key => readBinding(orca.storage, key, stored)))
        for (const [index, saved] of rows.entries()) {
          const row = bindingEntries(saved).find(entry => entry.workspaceId === workspace.id)
          if (!row) continue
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

  return { read, check, save, open, items, enqueue }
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
