import assert from 'node:assert/strict'
import test from 'node:test'
import { handlers } from '../src/worker.mjs'
import { createDispatch } from '../src/dispatch.mjs'

const ref = { projectKey: 'sample', id: '101' }
const urls = ['https://example.feishu.cn/docx/One', 'https://example.feishu.cn/wiki/Two']
const target = { workspaceId: 'local-a', agent: 'demo' }

/** 只保留真实的会话、预览和票据逻辑。主机、已安装名单、数据和存储均在内存中。 */
function fixture() {
  const storage = new Map()
  const fetched = []
  const sent = []
  const item = { ...ref, title: '示例需求', description: urls.join('\n') }
  const services = {
    project: {
      async list({ page }) {
        return { items: [item], page, total: 1, hasMore: false }
      },
      async detail(key) {
        return { ...item, ...key }
      },
    },
    documents: {
      async fetch(url) {
        fetched.push(url)
        const first = url === urls[0]
        return {
          url,
          title: first ? '文档甲' : '文档乙',
          revision: String(fetched.length),
          content: (first ? '正文甲' : '正文乙') + fetched.length,
          mediaCount: 0,
          truncated: false,
        }
      },
    },
  }
  const orca = {
    storage,
    host: {
      async call(method, input) {
        if (method === 'workspace.list')
          return {
            workspaces: [
              { id: target.workspaceId, name: '本机示例', hostId: 'local', path: '/sample' },
              { id: 'other', name: '远端示例', hostId: 'ssh:demo', path: '/other' },
            ],
          }
        if (method === 'workspace.readContext') return { workspaceId: target.workspaceId }
        if (method === 'agent.launch') {
          sent.push(input)
          return { terminalId: 'terminal-1', extra: '忽略' }
        }
        throw new Error('未模拟的主机方法')
      },
    },
  }
  const dispatch = createDispatch(orca, async (program, args) => {
    assert.deepEqual([program, ...args], ['orca', 'agent', 'installed', '--json'])
    return { result: { agents: [{ id: target.agent }] } }
  })
  return { api: handlers(orca, services, dispatch), services, storage, fetched, sent }
}

test('列表隐藏描述，文档只允许按本次详情中的有效整数索引读取', async () => {
  const { api, fetched } = fixture()
  const page = await api.list({ page: 2 })
  assert.equal(page.page, 2)
  assert.equal('description' in page.items[0], false)
  const { token, links } = await api.detail({ ref }, 'a')
  assert.deepEqual(
    links.map((link) => link.url),
    urls,
  )
  for (const index of [-1, 2, 0.5, '0', null, '__proto__']) {
    await assert.rejects(api.document({ token, index }, 'a'), /文档/)
  }
  assert.equal(fetched.length, 0)
  await api.document({ token, index: 0, url: urls[1] }, 'a')
  assert.deepEqual(fetched, [urls[0]])
  for (const indices of [[1], [0, 2], ['0'], null, Array(21).fill(0)]) {
    await assert.rejects(api.prepare({ token, ...target, indices }, 'a'), /文档/)
  }
})

test('从链接打开详情时，使用服务解析的工作项标识', async () => {
  const { api, services } = fixture()
  const url = 'https://example.invalid/item/101'
  services.project.resolve = async (input) => {
    assert.equal(input, url)
    return ref
  }
  const { item } = await api.detail({ url, ref: { id: '102', projectKey: 'other' } }, 'a')
  assert.equal(item.id, ref.id)
  assert.equal(item.projectKey, ref.projectKey)
})

test('跨面板、换单和过期的引用不能读取、绑定或准备派发', async (t) => {
  const { api, fetched, storage } = fixture()
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  async function denied(token, panel) {
    await assert.rejects(api.document({ token, index: 0 }, panel), /过期/)
    await assert.rejects(api.bind({ token, ...target }, panel), /过期/)
    await assert.rejects(api.prepare({ token, ...target, indices: [] }, panel), /过期/)
  }
  const first = await api.detail({ ref }, 'a')
  await api.detail({ ref }, 'b')
  await denied(first.token, 'b')
  const next = await api.detail({ ref: { ...ref, id: '102' } }, 'a')
  await denied(first.token, 'a')
  now += 30 * 60_000 + 1
  await denied(next.token, 'a')
  assert.equal(fetched.length, 0)
  assert.equal(storage.size, 0)
})

test('切换工作项后，迟到的正文不能写入新会话', async () => {
  const { api, services } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const pending = Promise.withResolvers()
  services.documents.fetch = () => pending.promise
  const oldRead = api.document({ token, index: 0 }, 'a')
  const next = await api.detail({ ref: { ...ref, id: '102' } }, 'a')
  pending.resolve({ content: '过期正文' })
  await assert.rejects(oldRead, /过期/)
  await assert.rejects(api.prepare({ ...target, token: next.token, indices: [0] }, 'a'), /读取/)
})

test('同一文档并发刷新时，迟到的响应不能覆盖已缓存的新正文', async () => {
  const { api, services } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const pending = Promise.withResolvers()
  const fetch = services.documents.fetch
  services.documents.fetch = () => pending.promise
  const late = api.document({ token, index: 0 }, 'a')
  services.documents.fetch = fetch
  const latest = await api.document({ token, index: 0 }, 'a')
  pending.resolve({ ...latest, content: '过期正文' })
  await assert.rejects(late, /过期/)
  const { prompt } = await api.prepare({ token, ...target, indices: [0] }, 'a')
  assert.ok(prompt.includes(latest.content))
  assert.doesNotMatch(prompt, /过期正文/)
})

test('派发仅带入选中且去重的最新正文，跨面板拒绝，并发确认只返回一次回执', async () => {
  const { api, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const first = await api.document({ token, index: 0 }, 'a')
  assert.equal(first.diff, null)
  await api.document({ token, index: 1 }, 'a')
  const latest = await api.document({ token, index: 0 }, 'a')
  assert.equal(latest.diff.previous, first.revision)
  assert.deepEqual(latest.diff.added, [latest.content])
  const empty = await api.prepare({ token, ...target, indices: [] }, 'a')
  assert.doesNotMatch(empty.prompt, /正文甲|正文乙/)
  const { ticket, prompt } = await api.prepare(
    {
      token,
      ...target,
      indices: [0, 0],
      instruction: '分析 {{workitem.title}}',
      item: { title: '伪造标题' },
      docs: [{ content: '伪造正文' }],
    },
    'a',
  )
  await assert.rejects(api.launch({ ticket }, 'b'), /面板/)
  assert.equal(sent.length, 0)
  const firstClick = api.launch({ ticket, prompt: '伪造指令', workspaceId: 'other', agent: 'other' }, 'a')
  await assert.rejects(api.launch({ ticket }, 'a'), /已使用/)
  assert.deepEqual(await firstClick, { terminalId: 'terminal-1' })
  assert.deepEqual(sent, [{ ...target, prompt }])
  assert.match(sent[0].prompt, /示例需求/)
  assert.equal(sent[0].prompt.split(latest.content).length, 2)
  assert.doesNotMatch(sent[0].prompt, /正文甲1|文档乙|正文乙|伪造/)
})

test('模板支持读取、更新和清空，超限或类型错误不覆盖原值', async () => {
  const { api } = fixture()
  assert.equal(await api.template({}), '')
  const value = '示'.repeat(3000)
  assert.equal(await api.template({ value }), value)
  for (const invalid of [value + '例', 1, null]) {
    await assert.rejects(api.template({ value: invalid }), /模板/)
  }
  assert.equal(await api.template({}), value)
  assert.equal(await api.template({ value: '' }), '')
  assert.equal(await api.template({}), '')
})

test('绑定只保存本机名单中的名称和 ID，按项目和工作项隔离并可解除', async () => {
  const { api } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const saved = { workspaceId: target.workspaceId, name: '本机示例' }
  assert.deepEqual(await api.bind({ token, ...target, name: '伪造' }, 'a'), saved)
  await assert.rejects(api.bind({ token, workspaceId: 'other' }, 'a'), /工作区/)
  for (const other of [
    { ...ref, projectKey: 'other' },
    { ...ref, id: '102' },
  ]) {
    assert.equal((await api.detail({ ref: other }, 'b')).saved, null)
  }
  const reopened = await api.detail({ ref }, 'b')
  assert.deepEqual(reopened.saved, saved)
  assert.equal(await api.bind({ token: reopened.token, workspaceId: '' }, 'b'), null)
  assert.equal((await api.detail({ ref }, 'a')).saved, null)
})

test('存储写入失败不暴露底层异常', async () => {
  const { api, storage } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  storage.set = () => {
    throw new Error('敏感示例')
  }
  const safe = (err) => /保存失败/.test(err.message) && !err.message.includes('敏感示例')
  await assert.rejects(api.template({ value: '示例' }), safe)
  await assert.rejects(api.bind({ token, ...target }, 'a'), safe)
})

test('快速换单只让最后一次请求占用面板会话', async () => {
  const { api, services } = fixture()
  const delayed = Promise.withResolvers()
  const fetchDetail = services.project.detail
  services.project.detail = (key) => (key.id === ref.id ? delayed.promise : fetchDetail(key))
  const first = api.detail({ ref }, 'a')
  const second = await api.detail({ ref: { ...ref, id: '102' } }, 'a')
  delayed.resolve(await fetchDetail(ref))
  await assert.rejects(first, /过期/)
  const result = await api.document({ token: second.token, index: 0 }, 'a')
  assert.equal(result.title, '文档甲')
})

test('重新读取文档或切换需求后，旧的确认操作不得派发', async () => {
  const { api, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const request = { token, ...target, indices: [] }
  const p1 = await api.prepare(request, 'a')
  await api.document({ token, index: 0 }, 'a')
  await assert.rejects(api.launch(p1, 'a'), /重新预览/)
  const p2 = await api.prepare(request, 'a')
  await api.detail({ ref: { ...ref, id: '102' } }, 'a')
  await assert.rejects(api.launch(p2, 'a'), /重新预览/)
  assert.equal(sent.length, 0)
})

test('两个窗口同时设置星标时，按项目和单号分别保存且能解除', async () => {
  const { api, storage } = fixture()
  await Promise.all([api.stars({ key: 'a:81', value: true }), api.stars({ key: 'b:81', value: true })])
  assert.deepEqual(await api.stars(), ['a:81', 'b:81'])
  await assert.rejects(api.stars({ key: 'a:1', value: 'false' }), /无效/)
  await assert.rejects(api.stars({ key: 'a:文档正文', value: true }), /无效/)
  assert.deepEqual(await api.stars({ key: 'a:81', value: false }), ['b:81'])
  assert.deepEqual(storage.get('stars'), ['b:81'])
})
