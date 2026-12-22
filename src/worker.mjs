import { openNamedTab } from './launcher.mjs'
import { createTransfer } from './transfer.mjs'
import { createViews } from './views.mjs'
import { createActivity } from './activity.mjs'
import { createRecovery } from './recovery.mjs'
import { randomUUID } from 'node:crypto'
import { createServices, runCli, diagnostics } from './services.mjs'
import { extractDocuments, diffText } from './documents.mjs'
import { createBindings, bindingLabel } from './bindings.mjs'
import { workspaceOptions } from './workspaces.mjs'
import { splitSections } from './sections.mjs'
import { createDispatch } from './dispatch.mjs'

const EXPIRED = '页面资料已过期，请重新打开工作项。'

/** 整篇只传文档下标。节选只接受本次阅读的快照和章节序号，正文由 Worker 截取。 */
function selectedDocuments(indices, cache) {
  if (!Array.isArray(indices) || indices.length > 20) throw new Error('每次可带入 0 到 20 篇文档。')
  const selected = new Map()
  for (const ref of indices) {
    const full = Number.isInteger(ref)
    const index = full ? ref : ref?.index
    const doc = cache.get(index)
    if (!doc) throw new Error('请先读取所选文档。')
    if (selected.has(index)) {
      if (full && selected.get(index) === doc) continue
      throw new Error('同一文档不能重复选择范围。')
    }
    if (full) {
      selected.set(index, doc)
      continue
    }
    if (ref.snapshot !== doc.snapshot) throw new Error('文档已刷新，请重新选择章节。')
    const ids = ref.sections
    if (!Array.isArray(ids) || !ids.length || ids.length > doc.sections.length ||
        Array.from(ids).some((id, i) => !Number.isInteger(id) || !doc.sections[id] || (i > 0 && id <= ids[i - 1])))
      throw new Error('文档章节选择无效，请重新选择。')
    if (ids.length === doc.sections.length) {
      selected.set(index, doc)
      continue
    }
    const content = ids.map(id => {
      const { start, end } = doc.sections[id]
      return doc.content.slice(start, end)
    }).join('\n\n')
    selected.set(index, { ...doc, content, excerpt: { 序号: ids.map(id => id + 1), 总数: doc.sections.length } })
  }
  return [...selected.values()]
}

/** 一次预览固定工作项和已读取的正文，前端只提交引用，不能拼接任意地址交给 CLI。 */
export function handlers(orca, services = createServices(), dispatch = createDispatch(orca, runCli)) {
  const activity = createActivity(orca)
  const bindings = createBindings(orca)
  const recovery = createRecovery(orca)
  const launching = new Set()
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
    const saved = s.saved
    return {
      ...rest,
      targetVersion: choices.version,
      verifyBinding: !!saved && (!saved.fingerprint || saved.fingerprint !== choices.byId.get(saved.workspaceId)),
      workspaces: workspaces.map(({ fingerprint, ...fields }) => fields),
    }
  }

  return {
    views,
    transfer: createTransfer(orca.storage),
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
    async recovery() {
      return (await recovery.list()).map((row) => ({ ...row, launching: launching.has(row.uid) }))
    },
    openRecovery: ({ uid }) => recovery.open(uid),
    async resolveRecovery({ uid, confirmed }) {
      if (confirmed !== true) throw new Error('请先确认已核对目标工作区。')
      if (launching.has(uid)) throw new Error('正在启动，请稍后再核对。')
      return recovery.resolve(uid)
    },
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
        const saved = await bindings.read(item)
        if (opening.get(panel) !== token) throw new Error(EXPIRED)
        if (!sessions.has(panel) && sessions.size >= 12) sessions.delete(sessions.keys().next().value)
        const session = { token, item, links, saved, cache: new Map(), expires: Date.now() + 30 * 60_000 }
        sessions.set(panel, session)
        setTimeout(() => {
          if (sessions.get(panel)?.token === token) sessions.delete(panel)
        }, 30 * 60_000).unref()
        return { token, item, links, saved: bindingLabel(saved) }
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
    async bind({ token, workspaceId, targetVersion }, panel) {
      const s = current(panel, token)
      return bindings.save(s, workspaceId, targetVersion, () => current(panel, token))
    },
    async openWorkspace({ token }, panel) {
      const s = current(panel, token)
      return bindings.open(s, () => current(panel, token))
    },
    async openSession({ token, uid }, panel) {
      const s = current(panel, token)
      const rows = await activity.list()
      await bindings.check(s)
      current(panel, token)
      const row = rows.find((r) => r.uid === uid && r.id === s.item.id && r.projectKey === s.item.projectKey)
      if (!row || !row.available || row.state === 'unknown' || (s.saved && row.workspaceId !== s.saved.workspaceId))
        throw new Error('原会话不可用，请刷新后到「最近开发」核对。')
      return activity.open(uid, s.saved)
    },
    async template({ value }) {
      if (value !== undefined) {
        if (typeof value !== 'string' || value.length > 3000) throw new Error('模板最多 3000 字。')
        await store('custom', value)
      }
      return (await stored('custom')) || ''
    },
    async prepare({ token, indices, workspaceId, targetVersion, agent, instruction, mode }, panel) {
      const s = current(panel, token)
      const docs = selectedDocuments(indices, s.cache)
      if (s.choices && s.choices.version !== targetVersion) return { workspaceChanged: true }
      const fingerprint = s.choices?.byId.get(workspaceId)
      if (!s.choices?.withAgents || !fingerprint) throw new Error('请重新选择本机工作区。')
      // 等待 CLI 时若正文、候选工作区或预览已变，迟到的票据不得重新生效。
      const pending = {}
      s.preview = pending
      const result = await dispatch.prepare(
        { item: s.item, docs, workspaceId, agent, instruction, fingerprint },
        panel,
      )
      if (current(panel, token).preview !== pending) throw new Error('资料已变化，请重新预览。')
      if (result.workspaceChanged) return result
      const { workspace, ...preview } = result
      s.preview = { ticket: result.ticket, workspace, agent, mode }
      const { id, name, project, branch } = workspace
      return { ...preview, workspace: { id, name, project, branch } }
    },
    async launch({ ticket }, panel) {
      const s = sessions.get(panel)
      if (!s || !ticket || s.preview?.ticket !== ticket || opening.has(panel) || s.expires <= Date.now())
        throw new Error('面板或资料已变化，请重新预览。')
      const { workspace, agent, mode } = s.preview
      const target = { item: s.item, workspace, agent }
      let uid, receipt
      try {
        receipt = await dispatch.launch(ticket, panel, async () => {
          uid = await recovery.begin(target)
          launching.add(uid)
        })
        await activity.record({ ...target, mode, terminalId: receipt.terminalId })
        await recovery.finish(uid)
        return receipt
      } catch (error) {
        // 收到终端回执后，历史或清理失败都必须保留待核对记录，不能引导重发。
        if (receipt) return {
          ...receipt,
          warning: '终端已启动，但记录保存失败。请到「最近开发」核对，不要重复启动。',
        }
        if (uid && !error.outcomeUnknown) {
          try {
            await recovery.finish(uid)
          } catch {
            throw new Error('未启动 Agent，待核对记录清理失败。请到「最近开发」核对。')
          }
        }
        throw error
      } finally {
        launching.delete(uid)
      }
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
