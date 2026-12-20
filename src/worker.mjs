import { createTransfer } from './transfer.mjs'
import { createViews } from './views.mjs'
import { createActivity } from './activity.mjs'
import { randomUUID } from 'node:crypto'
import { createServices, runCli, diagnostics } from './services.mjs'
import { extractDocuments, diffText } from './documents.mjs'
import { createDispatch } from './dispatch.mjs'

const EXPIRED = '页面资料已过期，请重新打开工作项。'
const keyFor = (item) => item.projectKey + ':' + item.id

/** 一次预览固定工作项和已读取的正文，前端只提交引用，不能拼接任意地址交给 CLI。 */
export function handlers(orca, services = createServices(), dispatch = createDispatch(orca, runCli)) {
  const activity = createActivity(orca)
  const views = createViews(orca)
  const sessions = new Map()
  const opening = new Map()
  let savingStars = Promise.resolve()
  const current = (id, token) => {
    const s = sessions.get(id)
    if (!s || s.token !== token || Date.now() > s.expires) throw new Error(EXPIRED)
    return s
  }
  async function stored(key, remove = false) {
    try {
      return remove ? await orca.storage.delete(key) : await orca.storage.get(key)
    } catch {
      throw new Error('无法访问插件本地记录，请检查存储权限。')
    }
  }
  async function store(key, value) {
    try {
      await orca.storage.set(key, value)
    } catch {
      throw new Error('本地记录保存失败，请检查插件存储权限。')
    }
  }
  return {
    views,
    transfer: createTransfer(orca.storage),
    diagnostics: () => diagnostics(),
    async rules(input = {}) {
      const save = Object.keys(input).length > 0
      const data = save ? input : await stored('rules') || { developing: [], bugs: [] }
      const rules = {}
      for (const key of ['developing', 'bugs']) {
        const values = data[key]
        if (!Array.isArray(values) || values.length > 32 ||
            values.some(v => typeof v !== 'string' || !v.trim() || v.length > 128 || /\p{Cc}/u.test(v))) {
          throw new Error('每类最多 32 行，每行最多 128 字。')
        }
        rules[key] = [...new Set(values.map(v => v.trim()))]
      }
      if (save) await store('rules', rules)
      return rules
    },
    activity: () => activity.list(),
    openActivity: ({ uid }) => activity.open(uid),
    clearActivity: ({ confirmed }) => {
      if (confirmed !== true) throw new Error('请确认清空本机派发记录。')
      return activity.clear()
    },
    async stars({ key, value } = {}) {
      // 侧栏和主标签页会同时写入，只保存标识，并串行合并每次操作。
      const write = savingStars.then(async () => {
        const entries = new Set((await stored('stars')) || [])
        if (key !== undefined) {
          if (
            typeof key !== 'string' ||
            key.length > 256 ||
            !/^[\p{L}\p{N}_.-]+:[1-9]\d*$/u.test(key) ||
            typeof value !== 'boolean'
          )
            throw new Error('星标参数无效。')
          if (value) entries.add(key)
          else entries.delete(key)
          if (entries.size > 500) throw new Error('星标已达上限，请先取消部分星标。')
          await store('stars', [...entries])
        }
        return [...entries]
      })
      savingStars = write.catch(() => {})
      return write
    },
    async list(input) {
      const r = await services.project.list({ page: input.page })
      return { ...r, items: r.items.map(({ description, ...rest }) => rest) }
    },
    async detail({ ref, url }, panel) {
      // 快速切换时旧请求可能最后到达，不能覆盖用户最后选中的详情。
      const token = randomUUID()
      opening.set(panel, token)
      try {
        const item = await services.project.detail(url ? await services.project.resolve(url) : ref)
        const links = extractDocuments(item.description)
        const saved = await stored('binding:' + keyFor(item))
        if (opening.get(panel) !== token) throw new Error(EXPIRED)
        if (!sessions.has(panel) && sessions.size >= 12) sessions.delete(sessions.keys().next().value)
        const session = { token, item, links, cache: new Map(), expires: Date.now() + 30 * 60_000 }
        sessions.set(panel, session)
        setTimeout(() => {
          if (sessions.get(panel)?.token === token) sessions.delete(panel)
        }, 30 * 60_000).unref()
        return { token, item, links, saved: saved ?? null }
      } finally {
        if (opening.get(panel) === token) opening.delete(panel)
      }
    },
    async document({ token, index }, panel) {
      const s = current(panel, token)
      if (!Number.isInteger(index) || !s.links[index]) throw new Error('文档不在本次工作项中。')
      const previous = s.cache.get(index)
      const doc = await services.documents.fetch(s.links[index].url)
      if (current(panel, token) !== s || previous !== s.cache.get(index)) throw new Error(EXPIRED)
      s.ticket = null
      s.cache.set(index, doc)
      const diff = previous
        ? { ...diffText(previous.content, doc.content), previous: previous.revision }
        : null
      return { ...doc, diff }
    },
    async targets() {
      return dispatch.targets()
    },
    async bind({ token, workspaceId }, panel) {
      const s = current(panel, token)
      const key = 'binding:' + keyFor(s.item)
      if (!workspaceId) {
        await stored(key, true)
        return null
      }
      const w = (await dispatch.targets()).workspaces.find((row) => row.id === workspaceId)
      if (!w) throw new Error('请先选择可用的本机工作区。')
      const saved = { workspaceId: w.id, name: w.name }
      await store(key, saved)
      return saved
    },
    async template({ value }) {
      if (value !== undefined) {
        if (typeof value !== 'string' || value.length > 3000) throw new Error('模板最多 3000 字。')
        await store('custom', value)
      }
      return (await stored('custom')) || ''
    },
    async prepare({ token, indices, workspaceId, agent, instruction }, panel) {
      const s = current(panel, token)
      if (!Array.isArray(indices) || indices.length > 20) throw new Error('每次可带入 0 到 20 篇文档。')
      const docs = [...new Set(indices)].map((i) => {
        if (!s.cache.has(i)) throw new Error('请先读取所选文档。')
        return s.cache.get(i)
      })
      const result = await dispatch.prepare({ item: s.item, docs, workspaceId, agent, instruction }, panel)
      // 后续确认只接收一次性票据。工作区和 Agent 均取已核验的预览目标。
      const currentSession = current(panel, token)
      currentSession.ticket = result.ticket
      currentSession.destination = { workspaceId, agent }
      return result
    },
    async launch({ ticket }, panel) {
      const s = sessions.get(panel)
      if (!s || !ticket || s.ticket !== ticket || opening.has(panel) || s.expires <= Date.now())
        throw new Error('面板或资料已变化，请重新预览。')
      const destination = s.destination
      const receipt = await dispatch.launch(ticket, panel)
      // 终端已启动。附属记录失败不能触发用户重复派发。
      try {
        await activity.record({ item: s.item, ...destination, terminalId: receipt.terminalId })
      } catch {
        return {
          ...receipt,
          warning: '终端已启动，但最近开发记录保存失败。请直接在工作区核对，不要重复启动。',
        }
      }
      return receipt
    },
  }
}

export default function activate(orca) {
  for (const [name, fn] of Object.entries(handlers(orca))) {
    orca.panels.handle('desk.' + name, async (input, ctx) => {
      try {
        const data = await fn(input ?? {}, ctx.panel.id)
        if (Buffer.byteLength(JSON.stringify(data)) > 920000)
          throw new Error('返回数据过长，请在飞书中查看原文。')
        return { ok: true, data }
      } catch (e) {
        const error = /^[\u3400-\u9fff]/u.test(e.message)
          ? e.message.slice(0, 180)
          : '操作未完成，请重新打开面板并检查本机登录或工作区权限。'
        return { ok: false, error }
      }
    })
  }
}
