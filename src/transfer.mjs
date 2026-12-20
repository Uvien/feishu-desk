import { randomUUID } from 'node:crypto'
import { metadata } from './activity.mjs'
import { restore } from './views.mjs'

const format = 'feishu-desk/1'
const reference = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*:[1-9]\d*$/u
const fields = new Set(['stars', 'views', 'custom', 'activity:v1'])
const invalid = '文件格式或数据范围异常，请使用本人导出的需求台文件。'

/** 从白名单重新构造数据，避免未知字段、正文和授权信息随本地记录迁移。 */
function validate(data) {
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
    } else if (key.startsWith('binding:') && reference.test(key.slice(8))) {
      if (typeof value?.name !== 'string' || typeof value.workspaceId !== 'string' ||
          !value.workspaceId.trim() || value.workspaceId.length > 2048 || value.name.length > 512) throw new Error(invalid)
      clean[key] = { workspaceId: value.workspaceId, name: value.name }
    } else throw new Error(invalid)
  }
  if (Object.keys(clean).length > 504 || Buffer.byteLength(JSON.stringify(clean)) > 350000) {
    throw new Error('本机记录太多，超过迁移上限。')
  }
  return clean
}

function summary(data) {
  return {
    stars: data.stars?.length ?? 0, views: data.views?.length ?? 0,
    templates: data.custom ? 1 : 0, records: data['activity:v1']?.length ?? 0,
    bindings: Object.keys(data).filter((key) => key.startsWith('binding:')).length,
  }
}

/** 仅在同一面板确认刚预览的内容，保留目标端已存在的记录。 */
export function createTransfer(storage) {
  const previews = new Map()
  let busy = false
  return async function transfer({ op, text, token }, panel) {
    if (!panel || busy) throw new Error('请等待其他迁移操作结束。')
    if (op === 'export') {
      const data = {}
      for (const key of await storage.keys()) {
        if (!fields.has(key) && !key.startsWith('binding:')) continue
        const value = await storage.get(key)
        if (value != null) data[key] = value
      }
      const clean = validate(data)
      return { summary: summary(clean), text: JSON.stringify({ format, data: clean }) }
    }
    if (op === 'preview') {
      previews.delete(panel)
      if (typeof text !== 'string' || Buffer.byteLength(text) > 360000) throw new Error(invalid)
      let input
      try { input = JSON.parse(text) } catch { throw new Error(invalid) }
      if (input?.format !== format) throw new Error(invalid)
      const data = validate(input.data)
      const keys = new Set(await storage.keys())
      const conflicts = Object.keys(data).filter((key) => keys.has(key))
      for (const key of conflicts) delete data[key]
      const ticket = randomUUID()
      if (previews.size >= 12) previews.delete(previews.keys().next().value)
      previews.set(panel, { ticket, data, expires: Date.now() + 120000 })
      setTimeout(() => {
        if (previews.get(panel)?.ticket === ticket) previews.delete(panel)
      }, 120000).unref()
      return { summary: summary(data), skipped: conflicts.length, count: Object.keys(data).length, token: ticket }
    }
    const pending = previews.get(panel)
    if (op !== 'apply' || !pending || pending.ticket !== token || pending.expires <= Date.now()) {
      throw new Error('请重新选择文件并预览。')
    }
    previews.delete(panel)
    busy = true
    try {
      // 逐项再次核对，失败时保留已导入的数据，重新预览可跳过已完成的项。
      for (const [key, value] of Object.entries(pending.data)) {
        if (await storage.get(key) != null) throw new Error('记录已变化，请重新预览。')
        await storage.set(key, value)
      }
      return summary(pending.data)
    } catch {
      throw new Error('部分记录可能已导入，请检查存储空间和当前数据后重新预览。')
    } finally {
      busy = false
    }
  }
}
