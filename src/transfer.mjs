import { bindingEntries, bindingKeys, bindingLimit, extraKey, packBindings, readBinding, writeBinding } from './binding-store.mjs'
import { randomUUID } from 'node:crypto'
import { metadata } from './activity.mjs'
import { restore } from './views.mjs'

const singleFormat = 'feishu-desk/1'
const multiFormat = 'feishu-desk/2'
const reference = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*:[1-9]\d*$/u
const fields = new Set(['stars', 'views', 'custom', 'activity:v1'])
const invalid = '文件格式或数据范围异常，请使用本人导出的需求台文件。'
const expired = '请重新选择文件并预览。'
const isBinding = (key) => key.startsWith('binding:') && reference.test(key.slice(8))

/** 只有类型正确的空类别可导入，损坏值和工作区关联仍占用原键。 */
function isEmptyCategory(key, value) {
  if (key === 'custom') return value === ''
  return fields.has(key) && Array.isArray(value) && value.length === 0
}

/** 同一工作项内按原顺序保留关联，目标机需重新核对每个工作区。 */
function cleanBinding(value, format) {
  const { additional = [] } = value ?? {}
  if (!Array.isArray(additional) || additional.length >= bindingLimit ||
      (format === singleFormat && additional.length > 0)) throw new Error(invalid)

  const ids = new Set()
  const [first, ...others] = [value, ...additional].map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        (index > 0 && Object.hasOwn(row, 'additional'))) throw new Error(invalid)
    const { workspaceId, name } = row
    if (typeof workspaceId !== 'string' || !workspaceId.trim() || workspaceId.length > 2048 ||
        ids.has(workspaceId) || typeof name !== 'string' || name.length > 512) throw new Error(invalid)
    ids.add(workspaceId)
    return { workspaceId, name }
  })
  if (others.length) first.additional = others
  return first
}

/** 从白名单重新构造数据，避免未知字段、正文和授权信息随本地记录迁移。 */
function validate(data, format) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(invalid)
  const clean = {}
  for (const [key, value] of Object.entries(data)) {
    if (key === 'stars') {
      if (!Array.isArray(value) || value.length > 500 ||
          value.some((id) => typeof id !== 'string' || id.length > 256 || !reference.test(id))) throw new Error(invalid)
      clean.stars = [...new Set(value)]
    } else if (key === 'views') {
      clean.views = restore(value)
    } else if (key === 'custom') {
      if (typeof value !== 'string' || value.length > 3000) throw new Error(invalid)
      clean.custom = value
    } else if (key === 'activity:v1') {
      if (!Array.isArray(value) || value.length > 50) throw new Error(invalid)
      clean[key] = value.map(metadata)
      if (clean[key].includes(null) || Buffer.byteLength(JSON.stringify(clean[key])) > 131072) throw new Error(invalid)
    } else if (isBinding(key)) {
      clean[key] = cleanBinding(value, format)
    } else throw new Error(invalid)
    if (isEmptyCategory(key, clean[key])) delete clean[key]
  }
  if (Object.keys(clean).length > 504 || Buffer.byteLength(JSON.stringify(clean)) > 350000) {
    throw new Error('本机记录太多，超过迁移上限。')
  }
  return clean
}

function summary(data) {
  // 预览仅包含待新增项，重复导入不会把已有关联计入新增数量。
  let bindings = 0
  for (const [key, value] of Object.entries(data)) {
    if (isBinding(key)) bindings += 1 + (value.additional?.length ?? 0)
  }
  return {
    stars: data.stars?.length ?? 0, views: data.views?.length ?? 0,
    templates: data.custom ? 1 : 0, records: data['activity:v1']?.length ?? 0,
    bindings,
  }
}

/** 仅在同一面板确认刚预览的内容，保留目标端已存在的记录。 */
export function createTransfer(storage) {
  const previews = new Map()
  let busy = false

  /** 存储错误可能带有本机信息，只向面板返回操作提示。 */
  async function read(key) {
    try {
      return key === undefined ? new Set(await storage.keys()) : await storage.get(key)
    } catch {
      throw new Error('无法读取本机记录，请检查插件存储权限。')
    }
  }

  return async function transfer({ op, text, token }, panel) {
    if (!panel || busy) throw new Error('请等待其他迁移操作结束。')
    if (op === 'export') {
      const data = {}
      const keys = await read()
      for (const key of fields) {
        if (!keys.has(key)) continue
        const value = await read(key)
        if (value != null) data[key] = value
      }
      for (const key of bindingKeys(keys)) {
        if (!isBinding(key)) continue
        const value = await readBinding({ get: read }, key, keys)
        if (value != null) data[key] = value
      }
      const clean = validate(data, multiFormat)
      // 没有多关联时仍可向单关联版本迁移。
      const multiple = Object.entries(clean).some(([key, value]) => isBinding(key) && value.additional)
      const format = multiple ? multiFormat : singleFormat
      return { summary: summary(clean), text: JSON.stringify({ format, data: clean }) }
    }
    if (op === 'preview') {
      previews.delete(panel)
      if (typeof text !== 'string' || Buffer.byteLength(text) > 360000) throw new Error(invalid)
      let input
      try { input = JSON.parse(text) } catch { throw new Error(invalid) }
      if (input?.format !== singleFormat && input?.format !== multiFormat) throw new Error(invalid)
      const data = validate(input.data, input.format)
      // 读取存储前占位，防止较慢的旧请求覆盖同一面板的新预览。
      const ticket = randomUUID()
      if (previews.size >= 12) previews.delete(previews.keys().next().value)
      previews.set(panel, { ticket })
      const empty = new Set()
      const bases = new Map()
      let skipped = 0
      try {
        const keys = await read()
        for (const key of Object.keys(data)) {
          if (isBinding(key)) {
            const exists = keys.has(key) || keys.has(extraKey(key))
            if (!exists) {
              bases.set(key, null)
              continue
            }
            // 旧格式保留按工作项跳过的承诺。新版只补缺失的 ID，绝不覆盖本机指纹。
            if (input.format === multiFormat) {
              const base = await readBinding({ get: read }, key, keys)
              const entries = bindingEntries(base)
              const ids = new Set(entries.map(row => row.workspaceId))
              const missing = bindingEntries(data[key]).filter(row => !ids.has(row.workspaceId))
              if (entries.length + missing.length > bindingLimit)
                throw new Error('合并后单个工作项将超过 12 个工作区，请先整理关联。')
              if (base && missing.length) {
                bases.set(key, structuredClone(base))
                data[key] = packBindings(missing)
                continue
              }
            }
            delete data[key]
            skipped++
            continue
          }
          if (!keys.has(key)) continue
          if (isEmptyCategory(key, await read(key))) {
            empty.add(key)
          } else {
            delete data[key]
            skipped++
          }
        }
      } catch (error) {
        if (previews.get(panel)?.ticket === ticket) previews.delete(panel)
        throw error
      }
      if (previews.get(panel)?.ticket !== ticket) throw new Error(expired)
      previews.set(panel, { ticket, data, empty, bases, expires: Date.now() + 120000 })
      setTimeout(() => {
        if (previews.get(panel)?.ticket === ticket) previews.delete(panel)
      }, 120000).unref()
      return { summary: summary(data), skipped, count: Object.keys(data).length, token: ticket }
    }
    const pending = previews.get(panel)
    if (op !== 'apply' || !pending?.data || pending.ticket !== token || pending.expires <= Date.now()) {
      throw new Error(expired)
    }
    previews.delete(panel)
    busy = true
    try {
      // 合并前整批复核，在逐项落盘时再次校验，避免覆盖预览后其他面板的变更。
      const keys = await read()
      async function unchanged(key, knownKeys) {
        const base = pending.bases.get(key)
        if (!base && knownKeys && (knownKeys.has(key) || knownKeys.has(extraKey(key)))) return false
        const current = await readBinding({ get: read }, key, knownKeys)
        return JSON.stringify(current) === JSON.stringify(base)
      }
      for (const key of Object.keys(pending.data)) {
        if (pending.bases.has(key)) {
          if (!await unchanged(key, keys)) throw new Error('记录已变化，请重新预览。')
          continue
        }
        if (!keys.has(key)) continue
        if (!pending.empty.has(key) || !isEmptyCategory(key, await read(key))) {
          throw new Error('记录已变化，请重新预览。')
        }
      }
      try {
        for (const [key, value] of Object.entries(pending.data)) {
          if (pending.bases.has(key)) {
            if (!await unchanged(key)) throw new Error()
            const rows = [...bindingEntries(pending.bases.get(key)), ...bindingEntries(value)]
            await writeBinding(storage, key, packBindings(rows))
            continue
          }
          const current = await storage.get(key)
          if (keys.has(key)) {
            if (!isEmptyCategory(key, current)) throw new Error()
          } else {
            // 宿主可能用 null 表示缺失，复查键名以保留中途写入的 null。
            if (current != null || (current === null && (await read()).has(key))) throw new Error()
          }
          await storage.set(key, value)
        }
      } catch {
        throw new Error('部分记录可能已导入，请检查存储空间和当前数据后重新预览。')
      }
      return summary(pending.data)
    } finally {
      busy = false
    }
  }
}
