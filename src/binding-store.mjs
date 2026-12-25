export const bindingLimit = 12

/** 面板与迁移文件共用同一关联结构，领域操作统一使用有序列表。 */
export function bindingEntries(saved) {
  if (saved == null) return []
  const { additional = [], ...first } = saved
  const invalid = '工作区关联记录异常，请检查本机记录。'
  if (!Array.isArray(additional) || additional.length >= bindingLimit) throw new Error(invalid)
  const entries = [first, ...additional]
  const ids = new Set()
  for (const row of entries) {
    if (typeof row?.workspaceId !== 'string' || !row.workspaceId.trim() ||
        ids.has(row.workspaceId) || Object.hasOwn(row, 'additional')) throw new Error(invalid)
    ids.add(row.workspaceId)
  }
  return entries
}

export function packBindings(entries) {
  const [first, ...additional] = entries
  return additional.length ? { ...first, additional } : first ?? null
}

/** 附加关联由独立键承载，旧版本仍能编辑主关联。旧版解除主关联后也可单独反查附加项。 */
export const extraKey = key => 'extras:' + key.slice(8)

export function bindingKeys(keys) {
  const normalized = new Set()
  for (const key of keys) {
    if (key.startsWith('binding:')) normalized.add(key)
    if (key.startsWith('extras:')) normalized.add('binding:' + key.slice(7))
  }
  return normalized
}

/** 兼容内嵌附加项的验收版。旧版把某个附加项设为主关联时，优先使用新核验的主项。 */
export async function readBinding(storage, key, keys) {
  const extra = extraKey(key)
  const [primary, others] = await Promise.all([
    !keys || keys.has(key) ? storage.get(key) : null,
    !keys || keys.has(extra) ? storage.get(extra) : null,
  ])
  if (others == null) return primary ?? null
  if (!Array.isArray(others) || others.length >= bindingLimit) throw new Error('附加关联记录异常。')
  const [first] = bindingEntries(primary)
  const entries = first ? [first, ...others.filter(row => row?.workspaceId !== first.workspaceId)] : others
  const result = packBindings(entries)
  bindingEntries(result)
  return result
}

/** 主项切换时先提升再清理，写入中断后仍可按工作区 ID 去重并重试。 */
export async function writeBinding(storage, key, saved, ensureCurrent) {
  const [first, ...others] = bindingEntries(saved)
  const extra = extraKey(key)
  const [primary, previous] = await Promise.all([storage.get(key), storage.get(extra)])
  ensureCurrent?.()
  let old = previous
  if (primary?.additional?.length && old == null) {
    old = primary.additional
    await storage.set(extra, old)
  }
  if (first) {
    if (JSON.stringify(primary) !== JSON.stringify(first)) await storage.set(key, first)
  } else if (primary != null) await storage.delete(key)
  if (others.length) {
    if (JSON.stringify(old) !== JSON.stringify(others)) await storage.set(extra, others)
  } else if (old != null) await storage.delete(extra)
}
