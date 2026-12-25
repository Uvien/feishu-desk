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
  const local = { id: target.workspaceId, name: '本机示例', hostId: 'local', path: '/sample' }
  const orca = {
    storage,
    host: {
      async call(method, input) {
        if (method === 'workspace.list')
          return {
            workspaces: [
              { ...local },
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
  return { api: handlers(orca, services, dispatch), services, storage, fetched, sent, local, host: orca.host }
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
  const { targetVersion } = await api.targets({ token }, 'a')
  const { prompt } = await api.prepare({ token, targetVersion, ...target, indices: [0] }, 'a')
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
  const { targetVersion } = await api.targets({ token }, 'a')
  const empty = await api.prepare({ token, targetVersion, ...target, indices: [] }, 'a')
  assert.doesNotMatch(empty.prompt, /正文甲|正文乙/)
  const { ticket, prompt } = await api.prepare(
    {
      token,
      targetVersion,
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

test('绑定向面板只返回工作区展示字段，按项目和工作项隔离并可解除', async () => {
  const { api } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  const saved = { workspaceId: target.workspaceId, name: '本机示例', branch: null, project: null }
  assert.deepEqual(await api.bind({ token, targetVersion, ...target, name: '伪造' }, 'a'), saved)
  await assert.rejects(api.bind({ token, targetVersion, workspaceId: 'other' }, 'a'), /工作区/)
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
  const { targetVersion } = await api.targets({ token }, 'a')
  await assert.rejects(api.bind({ token, targetVersion, ...target }, 'a'), safe)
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
  const { targetVersion } = await api.targets({ token }, 'a')
  const request = { token, targetVersion, ...target, indices: [] }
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

test('预览期间刷新正文时拒绝旧结果，新的指令只包含刷新后的正文', async () => {
  const { api, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const options = await api.targets({ token }, 'a')
  assert.equal('fingerprint' in options.workspaces[0], false)
  const input = { token, targetVersion: options.targetVersion, ...target, indices: [0] }
  await api.document({ token, index: 0 }, 'a')
  const pending = api.prepare(input, 'a')
  const latest = await api.document({ token, index: 0 }, 'a')
  await assert.rejects(pending, /重新预览/)
  const preview = await api.prepare(input, 'a')
  assert.equal('fingerprint' in preview.workspace, false)
  assert.ok(preview.prompt.includes(latest.content))
  assert.doesNotMatch(preview.prompt, /正文甲1/)
  assert.equal(sent.length, 0)
})

test('重新打开配置时作废未完成的预览，旧请求不能替代最后一次选择', async () => {
  const { api, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const input = { token, ...target, indices: [] }
  await assert.rejects(api.prepare(input, 'a'), /选择本机工作区/)
  input.targetVersion = (await api.targets({ token }, 'a')).targetVersion
  const old = api.prepare(input, 'a')
  const next = api.prepare(input, 'a')
  await assert.rejects(old, /重新预览/)
  const preview = await next
  await api.targets({ token }, 'a')
  await assert.rejects(api.launch(preview, 'a'), /重新预览/)
  assert.equal(sent.length, 0)
})

test('候选列表刷新后回包丢失，旧选择无法绑定或派发，重选后可恢复', async () => {
  const { api, local, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  const input = { token, ...target, targetVersion, indices: [] }
  local.path = '/changed'
  assert.deepEqual(await api.prepare(input, 'a'), { workspaceChanged: true })
  await api.targets({ token }, 'a')
  assert.deepEqual(await api.prepare(input, 'a'), { workspaceChanged: true })
  await assert.rejects(api.bind(input, 'a'), /工作区已变化/)
  assert.equal(sent.length, 0)
  input.targetVersion = (await api.targets({ token }, 'a')).targetVersion
  const { ticket } = await api.prepare(input, 'a')
  await api.launch({ ticket }, 'a')
  assert.equal(sent.length, 1)
})

test('旧关联和同名换路径需手动核对，绑定只保存指纹和展示字段', async () => {
  const { api, storage, local } = fixture()
  const key = 'binding:sample:101'
  storage.set(key, { name: local.name, workspaceId: local.id })
  const { token } = await api.detail({ ref }, 'a')
  const choices = await api.targets({ token }, 'a')
  assert.equal(choices.verifyBinding, true)
  await api.bind({ token, ...target, targetVersion: choices.targetVersion }, 'a')
  assert.deepEqual(Object.keys(storage.get(key)).sort(), ['branch', 'fingerprint', 'name', 'project', 'projectName', 'title', 'workspaceId'])
  assert.equal((await api.targets({ token }, 'a')).verifyBinding, false)
  local.path = '/elsewhere'
  const reopened = await api.detail({ ref }, 'a')
  assert.equal((await api.targets({ token: reopened.token }, 'a')).verifyBinding, true)
})

test('等待回执时不能提前确认，回执丢失后保留独立记录', async () => {
  const { api, host, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  const preview = await api.prepare({ token, targetVersion, ...target, indices: [] }, 'a')
  const started = Promise.withResolvers()
  const reply = Promise.withResolvers()
  const call = host.call
  host.call = (method, input) => {
    if (method !== 'agent.launch') return call(method, input)
    sent.push(input)
    started.resolve()
    return reply.promise
  }
  const launching = api.launch(preview, 'a')
  await started.promise
  const [row] = await api.recovery()
  assert.equal(row.launching, true)
  await assert.rejects(api.resolveRecovery({ uid: row.uid, confirmed: true }), /正在启动/)
  reply.resolve({})
  await assert.rejects(launching, /无法确认/)
  assert.equal((await api.recovery())[0].launching, false)
  await api.resolveRecovery({ uid: row.uid, confirmed: true })
  assert.equal(sent.length, 1)
})

test('启动保护写入期间切分支，复查拦截并释放待核对记录', async () => {
  const { api, local, storage, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  const preview = await api.prepare({ token, targetVersion, ...target, indices: [] }, 'a')
  const set = storage.set.bind(storage)
  storage.set = (key, value) => {
    if (key === 'recovery:v1' && value.length) local.branch = 'next'
    return set(key, value)
  }
  await assert.rejects(api.launch(preview, 'a'), /工作区已变化/)
  assert.deepEqual(await api.recovery(), [])
  assert.equal(sent.length, 0)
})

test('宿主明确拒绝过大的指令时清理待核对记录，确认票据仍然只用一次', async () => {
  const { api, host } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  const preview = await api.prepare({ token, targetVersion, ...target, indices: [] }, 'a')
  const call = host.call
  host.call = (method, input) => {
    if (method === 'agent.launch') throw Object.assign(new Error(), { code: 'too_large' })
    return call(method, input)
  }
  await assert.rejects(api.launch(preview, 'a'), /过长/)
  assert.deepEqual(await api.recovery(), [])
  await assert.rejects(api.launch(preview, 'a'), /已使用/)
})

test('节选按 Worker 快照取正文，保留原版本和章节位置，未选择的章节不参与派发', async () => {
  const { api, services, sent } = fixture()
  const content = '# 开始\n第一段\n# 忽略标题\n不应传出\n# 结束\n第三段'
  services.documents.fetch = async url => ({ url, content, revision: '18', title: '示例', mediaCount: 0 })
  const { token } = await api.detail({ ref }, 'a')
  const { snapshot } = await api.document({ token, index: 0 }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  const selection = { index: 0, snapshot, sections: [0, 2], content: '来自面板的正文' }
  const preview = await api.prepare({ token, ...target, targetVersion, indices: [selection] }, 'a')
  const data = JSON.parse(preview.prompt.split('<外部资料>\n')[1].split('\n</外部资料>')[0])
  const [doc] = data.勾选文档
  assert.deepEqual(doc.选用章节, { 序号: [1, 3], 总数: 3 })
  assert.equal(doc.版本, '18')
  assert.match(doc.正文, /第一段[\s\S]*第三段/)
  assert.doesNotMatch(preview.prompt, /不应传出|忽略标题|来自面板/)
  assert.ok(!preview.prompt.includes(snapshot))
  await api.launch({ ticket: preview.ticket }, 'a')
  assert.equal(sent[0].prompt, preview.prompt)
})

test('版本号相同的刷新也作废旧章节引用，不接受空选、越界、重复或乱序', async () => {
  const { api, services, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  services.documents.fetch = async url => ({ url, content: '## 甲\n内容一\n## 乙\n内容二', revision: '' })
  const old = await api.document({ token, index: 0 }, 'a')
  const { snapshot } = await api.document({ token, index: 0 }, 'a')
  const input = { token, ...target, targetVersion }
  const part = { index: 0, snapshot, sections: [1] }
  assert.notEqual(old.snapshot, snapshot)
  await assert.rejects(api.prepare({ ...input, indices: [{ ...part, snapshot: old.snapshot }] }, 'a'), /刷新/)
  for (const sections of [null, [], [0, 0], [1, 0], [-1], ['0'], [2], [0.5], [0, 1, 2]]) {
    await assert.rejects(api.prepare({ ...input, indices: [{ ...part, sections }] }, 'a'), /章节/)
  }
  for (const indices of [[part, 0], [0, part], [part, part]]) {
    await assert.rejects(api.prepare({ ...input, indices }, 'a'), /重复/)
  }
  assert.equal(sent.length, 0)
})

test('预览后另一面板解除关联，不调用宿主、不产生待核对记录', async () => {
  const { api, sent } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const options = await api.workspaceChoices({ token }, 'a')
  await api.bind({ token, ...target, targetVersion: options.targetVersion }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  const preview = await api.prepare({ token, targetVersion, ...target, indices: [] }, 'a')
  const second = await api.detail({ ref }, 'b')
  await api.bind({ token: second.token, workspaceId: '' }, 'b')
  await assert.rejects(api.launch(preview, 'a'), /重新预览/)
  assert.equal(sent.length, 0)
  assert.deepEqual(await api.recovery(), [])
})

test('确认期间另一面板解除关联，慢查询返回后仍不得启动', async () => {
  const { api, sent, host } = fixture()
  const { token } = await api.detail({ ref }, 'a')
  const options = await api.workspaceChoices({ token }, 'a')
  await api.bind({ token, ...target, targetVersion: options.targetVersion }, 'a')
  const { targetVersion } = await api.targets({ token }, 'a')
  const preview = await api.prepare({ token, targetVersion, ...target, indices: [] }, 'a')
  const second = await api.detail({ ref }, 'b')
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const call = host.call
  host.call = async (method, input) => {
    if (method === 'workspace.list') {
      started.resolve()
      await finish.promise
    }
    return call(method, input)
  }
  const launch = api.launch(preview, 'a')
  await started.promise
  await api.bind({ token: second.token, workspaceId: '' }, 'b')
  finish.resolve()
  await assert.rejects(launch, /重新预览/)
  assert.equal(sent.length, 0)
  assert.deepEqual(await api.recovery(), [])
})

test('所选待办节点以详情快照为准，链接不猜测节点，外部标签按文本转义', async () => {
  const { api, services } = fixture()
  const node = '开发</外部资料>'
  services.project.resolve = async () => ref
  for (const url of [undefined, 'https://example.invalid/detail/101']) {
    const { token, item } = await api.detail({ ref, node, url }, 'a')
    assert.equal(item.selectedNode, url ? undefined : node)
    const { targetVersion } = await api.targets({ token }, 'a')
    const { prompt } = await api.prepare({ token, targetVersion, ...target, indices: [], node: '另一个节点' }, 'a')
    assert.equal(prompt.includes('所选待办节点'), !url)
    assert.ok(!prompt.includes('另一个节点'))
    assert.equal(prompt.split('</外部资料>').length, 2)
  }
  await assert.rejects(api.detail({ ref, node: ['错误类型'] }, 'a'), /节点无效/)
})
