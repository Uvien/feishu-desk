import { createHandoffService } from './handoff-service.mjs'
import { openNamedTab } from './launcher.mjs'
import { createTransfer } from './transfer.mjs'
import { createViews } from './views.mjs'
import { createActivity } from './activity.mjs'
import { createRecovery } from './recovery.mjs'
import { randomUUID } from 'node:crypto'
import { createServices, runCli, diagnostics } from './services.mjs'
import { imageHandler, projectImages } from './images.mjs'
import { extractDocuments, diffText } from './documents.mjs'
import { createBindings, bindingLabel } from './bindings.mjs'
import { bindingEntries } from './binding-store.mjs'
import { workspaceOptions } from './workspaces.mjs'
import { splitSections } from './sections.mjs'
import { createDispatch } from './dispatch.mjs'

const EXPIRED = '页面资料已过期，请重新打开工作项。'

/** 一次预览固定工作项和已读取的正文，前端只提交引用，不能拼接任意地址交给 CLI。 */
export function handlers(orca, services = createServices(), dispatch = createDispatch(orca, runCli)) {
  const activity = createActivity(orca)
  const bindings = createBindings(orca)
  const recovery = createRecovery(orca)
  const transfer = createTransfer(orca.storage)
  const views = createViews(orca)
  let openingTab
  const sessions = new Map()
  const opening = new Map()
  let savingStars = Promise.resolve()
  const current = (id, token) => {
    const s = sessions.get(id)
    if (!s || s.token !== token || Date.now() > s.expires) throw new Error(EXPIRED)
    return s
  }
  async function stored(key) {
    try {
      return await orca.storage.get(key)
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
  /** 手动关联和派发共用工作区校验，只有派发才依赖 Agent 名单。 */
  async function options(token, panel, withAgents) {
    const s = current(panel, token)
    const choices = { version: randomUUID(), byId: new Map(), withAgents }
    s.choices = choices
    s.preview = null
    await bindings.check(s)
    const { workspaces, ...rest } = await (withAgents ? dispatch.targets() : workspaceOptions(orca))
    if (current(panel, token).choices !== choices) throw new Error(EXPIRED)
    for (const w of workspaces) choices.byId.set(w.id, w.fingerprint)
    const verifyIds = bindingEntries(s.saved).filter(row =>
      !row.fingerprint || row.fingerprint !== choices.byId.get(row.workspaceId)).map(row => row.workspaceId)
    return {
      ...rest,
      targetVersion: choices.version,
      verifyBinding: verifyIds.includes(s.saved?.workspaceId),
      verifyIds,
      workspaces: workspaces.map(({ fingerprint, ...fields }) => fields),
    }
  }

  return {
    ...createHandoffService({
      current, bindings, dispatch, activity, recovery,
      sessionForTicket(panel, ticket) {
        const s = sessions.get(panel)
        if (ticket && s?.preview?.ticket === ticket && !opening.has(panel) && s.expires > Date.now()) return s
      },
    }),
    views,
    transfer(input, panel) {
      // 导入同手动关联串行执行，写入期间禁止使用旧的预览票据。
      if (input.op !== 'apply') return transfer(input, panel)
      return bindings.enqueue(async () => {
        for (const session of sessions.values()) session.preview = null
        return transfer(input, panel)
      })
    },
    diagnostics: () => diagnostics(),
    openTab() {
      // 侧栏和多个面板共用一次打开操作，避免并发点击创建重复页面。
      openingTab ??= openNamedTab(runCli).finally(() => { openingTab = null })
      return openingTab
    },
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
    async detail({ ref, url, node }, panel) {
      // 快速切换时旧请求可能最后到达，不能覆盖用户最后选中的详情。
      const token = randomUUID()
      opening.set(panel, token)
      try {
        const detail = await services.project.detail(url ? await services.project.resolve(url) : ref)
        // 节点仅作为来源标记固定在详情快照中，不参与 CLI 参数或工作区授权。
        if (!url && node != null && (typeof node !== 'string' || node.length > 512 || /\p{Cc}/u.test(node)))
          throw new Error('待办节点无效，请刷新列表。')
        const item = !url && node?.trim() ? { ...detail, selectedNode: node } : detail
        const links = extractDocuments(item.description)
        const images = projectImages(item.description)
        const saved = await bindings.read(item)
        if (opening.get(panel) !== token) throw new Error(EXPIRED)
        if (!sessions.has(panel) && sessions.size >= 12) sessions.delete(sessions.keys().next().value)
        const session = { token, item, links, images, saved, cache: new Map(), expires: Date.now() + 30 * 60_000 }
        sessions.set(panel, session)
        setTimeout(() => {
          if (sessions.get(panel)?.token === token) sessions.delete(panel)
        }, 30 * 60_000).unref()
        return { token, item, links, images, saved: bindingLabel(saved) }
      } finally {
        if (opening.get(panel) === token) opening.delete(panel)
      }
    },
    image: imageHandler(current, services.image),
    async document({ token, index }, panel) {
      const s = current(panel, token)
      if (!Number.isInteger(index) || !s.links[index]) throw new Error('文档不在本次工作项中。')
      if (s.links[index].kind === 'sheets') throw new Error('电子表格请在飞书中打开。')
      const previous = s.cache.get(index)
      const doc = await services.documents.fetch(s.links[index].url)
      if (current(panel, token) !== s || previous !== s.cache.get(index)) throw new Error(EXPIRED)
      s.preview = null
      const snapshot = { ...doc, snapshot: randomUUID(), sections: splitSections(doc.content) }
      s.cache.set(index, snapshot)
      const diff = previous
        ? { ...diffText(previous.content, doc.content), previous: previous.revision }
        : null
      return { ...snapshot, diff }
    },
    targets: ({ token }, panel) => options(token, panel, true),
    workspaceChoices: ({ token }, panel) => options(token, panel, false),
    workspaceItems: () => bindings.items(),
    async bind(input, panel) {
      const s = current(panel, input.token)
      const saved = await bindings.save(s, input, () => current(panel, input.token))
      // 另一面板可能正在复查 Agent 名单。变更关联后，旧目标不能继续启动。
      for (const other of sessions.values()) {
        if (other.item.projectKey === s.item.projectKey && other.item.id === s.item.id) other.preview = null
      }
      return saved
    },
    async openWorkspace({ token, workspaceId }, panel) {
      const s = current(panel, token)
      return bindings.open(s, workspaceId, () => current(panel, token))
    },
    async openSession({ token, uid }, panel) {
      const s = current(panel, token)
      const rows = await activity.list()
      await bindings.check(s)
      current(panel, token)
      const row = rows.find((r) => r.uid === uid && r.id === s.item.id && r.projectKey === s.item.projectKey)
      const binding = bindingEntries(s.saved).find(entry => entry.workspaceId === row?.workspaceId)
      if (!row || !row.available || row.state === 'unknown' || (s.saved && !binding))
        throw new Error('原会话不可用，请刷新后到「最近开发」核对。')
      return activity.open(uid, binding)
    },
    async template({ value }) {
      if (value !== undefined) {
        if (typeof value !== 'string' || value.length > 3000) throw new Error('模板最多 3000 字。')
        await store('custom', value)
      }
      return (await stored('custom')) || ''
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
        // 初次读取设置时一并告知界面类型，面板和编辑器可共享同一份页面。
        if (name === 'rules') return { ok: true, data, surface: ctx.panel.surface }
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
