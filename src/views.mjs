import { randomUUID } from 'node:crypto'

const LIMIT = 32
const PERIODS = new Set(['', 'today', 'week', 'next', 'late', 'due', 'none'])
const AGENTS = new Set(['', 'working', 'waiting', 'blocked', 'done', 'unknown', 'none'])
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)

function field(value, max, label) {
  if (typeof value !== 'string' || value.length > max || !value.isWellFormed() || /[\p{Cc}\u2028\u2029]/u.test(value))
    throw new Error('栏目' + label + '无效或超过 ' + max + ' 字。')
  return value
}

/** 读写使用相同的字段白名单，项目名称、待办和会话内容都不进入栏目记录。 */
function rules(input) {
  if (!isRecord(input)) throw new Error('栏目参数无效。')
  const { projectKey = '', node = '', type = '', star = false, period = '', agent = '' } = input
  const name = field(input.name, 32, '名称').trim()
  if (!name.replace(/[\s\p{Cf}]/gu, '')) throw new Error('请填写栏目名称。')
  field(projectKey, 256, '项目标识')
  if (projectKey && !/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(projectKey))
    throw new Error('栏目项目标识无效。')
  field(node, 128, '流程节点')
  field(type, 64, '类型')
  if (typeof star !== 'boolean' || !PERIODS.has(period)) throw new Error('栏目星标或排期条件无效。')
  if (!AGENTS.has(agent)) throw new Error('栏目 Agent 状态无效。')
  return { name, projectKey, node, type, star, period, agent }
}

/** 存储异常时保留原值，避免下一次保存覆盖未能读取的栏目。 */
export function restore(value) {
  if (value == null) return []
  const invalid = new Error('本机栏目记录格式异常，原记录已保留。')
  if (!Array.isArray(value) || value.length > LIMIT) throw invalid
  const ids = new Set()
  const names = new Set()
  try {
    return Array.from(value, (view) => {
      const fields = rules(view)
      if (!validId(view.id) || ids.has(view.id) || names.has(fields.name)) throw invalid
      ids.add(view.id)
      names.add(fields.name)
      return { id: view.id, ...fields }
    })
  } catch {
    throw invalid
  }
}

export function createViews(orca) {
  let pending = Promise.resolve()

  async function apply(input) {
    if (!isRecord(input)) throw new Error('栏目请求无效。')
    let value
    try {
      value = await orca.storage.get('views')
    } catch {
      throw new Error('无法读取本机栏目，请检查插件存储权限。')
    }
    const views = restore(value)
    const indexOf = (id) => {
      const index = views.findIndex((v) => v.id === id)
      if (index < 0) throw new Error('栏目已不存在，请重新打开栏目管理。')
      return index
    }

    switch (input.op) {
      case undefined:
      case 'list':
        return views
      case 'save': {
        const fields = rules(input.view)
        const index = Object.hasOwn(input.view, 'id') ? indexOf(input.view.id) : views.length
        if (views.some((v, i) => i !== index && v.name === fields.name))
          throw new Error('栏目名称已存在，请换个名称。')
        if (index >= LIMIT) throw new Error('最多保存 ' + LIMIT + ' 个栏目，请先删除不用的栏目。')
        views[index] = { id: views[index]?.id ?? randomUUID(), ...fields }
        break
      }
      case 'delete':
        views.splice(indexOf(input.id), 1)
        break
      case 'move': {
        // 以目标项原来的位置为准，从前向后拖动时落在目标项之后。
        const from = indexOf(input.id)
        const to = indexOf(input.targetId)
        if (from === to) return views
        views.splice(to, 0, views.splice(from, 1)[0])
        break
      }
      default:
        throw new Error('不支持的栏目操作。')
    }

    try {
      await orca.storage.set('views', views)
    } catch {
      throw new Error('本机栏目保存失败，请检查存储权限或剩余空间。')
    }
    return views.map((v) => ({ ...v }))
  }

  // 主标签页与侧栏共用队列，每次按最新记录处理一个操作，失败也不会阻断后续请求。
  return (input = {}) => {
    const request = pending.then(() => apply(input))
    pending = request.catch(() => {})
    return request
  }
}
