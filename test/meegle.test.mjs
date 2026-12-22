import assert from 'node:assert/strict'
import test from 'node:test'
import { createMeegle } from '../src/meegle.mjs'

const auth = { authenticated: true, host: 'project.example.test' }
const identity = { projectKey: 'space_1', id: '123' }
const link = 'https://project.example.test/sample/story/detail/123'
const decoded = { url_kind: 'workitem_detail', work_item_id: '123', simple_name: 'sample' }
const project = { project_key: 'space_1', simple_name: 'sample', name: '示例空间' }
const row = {
  project_key: 'space_1',
  project_name: '示例空间',
  work_item_info: { work_item_id: 123, work_item_name: '示例需求', work_item_type_key: 'story' },
  node_info: { node_name: '评审' },
  state_info: { start_state_key_name: '进行中', end_state_key_name: '完成' },
  schedule: { start_time: '2029-12-30', end_time: '2030-01-01' },
}
const attr = {
  work_item_id: '123',
  work_item_name: '示例需求',
  work_item_type: { name: '需求', key: 'story' },
  work_item_status: { name: '进行中' },
  owned_project: { key: 'space_1', name: '示例空间' },
}

/** 只消费合成响应，并记录完整调用以检查命令顺序和参数边界。 */
function fixture(...responses) {
  const calls = []
  const api = createMeegle(async (program, args) => {
    calls.push([program, ...args])
    const response = responses.shift()
    if (response instanceof Error) throw response
    return response
  })
  return { api, calls }
}

const login = ['meegle', 'auth', 'status', '--format', 'json']

test('待办沿用独立 flags，空缺字段返回空串，保留同一需求的不同节点', async () => {
  const { api, calls } = fixture(auth, {
    list: [row, { ...row, node_info: { node_name: '设计' } }],
    total: 51,
  })
  const { items, total, hasMore } = await api.list()
  assert.deepEqual(calls, [
    login,
    ['meegle', 'mywork', 'todo', '--action', 'todo', '--page-num', '1', '--format', 'json'],
  ])
  assert.equal(total, 51)
  assert.equal(hasMore, true)
  assert.deepEqual(items[0], {
    ...identity,
    projectName: '示例空间',
    title: '示例需求',
    type: 'story',
    status: '进行中',
    description: '',
    url: '',
    node: '评审',
    start: '2029-12-30',
    due: '2030-01-01',
    priority: '',
  })
  assert.equal(items[1].node, '设计')
})

test('根据每页 50 条和总数判断末页，空页停止', async () => {
  const { api, calls } = fixture(auth, { list: [row], total: 51 }, auth, { list: [], total: 0 })
  assert.equal((await api.list({ page: 2 })).hasMore, false)
  assert.deepEqual(calls[1].slice(-4), ['--page-num', '2', '--format', 'json'])
  assert.deepEqual(await api.list(), { items: [], total: 0, hasMore: false })
})

test('详情按字段 key 取值，保留完整 Markdown、裸链接和超链接目标', async () => {
  const markdown =
    '  [示例](https://example.test/docx/abc?q=1#x)\nhttps://example.test/wiki/demo\n[同名](https://example.test/a_(b))  '
  const { api, calls } = fixture(auth, {
    work_item_attribute: attr,
    work_item_current_node: [{ name: '评审', estimated_end_time: '2030-01-01' }],
    work_item_fields: [
      { key: 'other', name: '描述', value: '其他字段' },
      { key: 'description', name: '自定义标题', value: markdown },
      { key: 'priority', value: { label: '高', value: '1' } },
    ],
  })
  assert.deepEqual(await api.detail(identity), {
    ...identity,
    projectName: '示例空间',
    title: '示例需求',
    status: '进行中',
    type: '需求',
    typeKey: 'story',
    description: markdown,
    url: '',
    node: '评审',
    due: '2030-01-01',
    priority: '高',
  })
  assert.deepEqual(calls, [
    login,
    ['meegle', 'workitem', 'get', '--project-key', 'space_1', '--work-item-id', '123', '--format', 'json'],
  ])
})

test('富文本保留不同层级中的同名链接和预览目标，多个节点不猜截止日期', async () => {
  const value = {
    blocks: [
      { text: '示例', marks: [{ attrs: { href: 'https://example.test/docx/a' } }] },
      { insert: '示例', attributes: { link: 'https://example.test/wiki/b' } },
      { preview: { target_url: 'https://example.test/c' } },
    ],
  }
  const { api } = fixture(auth, {
    work_item_attribute: attr,
    work_item_fields: [{ key: 'description', value }],
    work_item_current_node: [{ name: '评审' }, { name: '设计' }],
  })
  const item = await api.detail(identity)
  assert.equal(
    item.description,
    '示例\nhttps://example.test/docx/a\n示例\nhttps://example.test/wiki/b\nhttps://example.test/c',
  )
  assert.equal(item.node, '评审、设计')
  assert.equal(item.due, '')
})

test('链接以官方 decode 为准，再用空间短名精确匹配权威 key', async () => {
  const { api, calls } = fixture(decoded, auth, { projects: [{ simple_name: 'similar' }, project] })
  const url = link + '?scope=456'
  assert.deepEqual(await api.resolve(url), identity)
  assert.deepEqual(calls, [
    ['meegle', 'url', 'decode', '--url', url, '--format', 'json'],
    login,
    ['meegle', 'project', 'search', '--project-key', 'sample', '--format', 'json'],
  ])
})

test('拒绝非详情路由、跨站链接、缺失或歧义的空间', async () => {
  const { api, calls } = fixture({ ...decoded, url_kind: 'view_story' })
  await assert.rejects(api.resolve(link), /详情页/)
  assert.equal(calls.length, 1)
  await assert.rejects(fixture(decoded, auth).api.resolve('https://other.example.test/x'), /站点/)
  for (const projects of [[], [project, project], [{ ...project, simple_name: 'similar' }]]) {
    await assert.rejects(fixture(decoded, auth, { projects }).api.resolve(link), /空间/)
  }
})

test('缺少登录态时不启动登录，也不查询业务数据', async () => {
  const { api, calls } = fixture({ authenticated: false })
  await assert.rejects(api.list(), /meegle auth login/)
  assert.deepEqual(calls, [login])
})

test('在执行 CLI 前拦截非法输入和不安全的数字 ID', async () => {
  const { api, calls } = fixture()
  for (const page of [0, -1, 1.5, '1']) await assert.rejects(api.list({ page }), /页码/)
  for (const id of [null, '', '--help', Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(api.detail({ ...identity, id }), /ID/)
  }
  await assert.rejects(api.detail({ ...identity, projectKey: '--help' }), /空间/)
  for (const url of ['file:///tmp/', 'https://name@example.test/x', 'invalid']) {
    await assert.rejects(api.resolve(url), /HTTPS/)
  }
  assert.deepEqual(calls, [])
})

test('响应缺少稳定标识、格式异常或空间不符时拒绝返回错误工作项', async () => {
  await assert.rejects(fixture(auth, { list: [{}], total: 1 }).api.list(), /ID/)
  await assert.rejects(fixture(auth, { total: 1 }).api.list(), /分页/)
  const wrong = { ...attr, owned_project: { key: 'other' } }
  await assert.rejects(fixture(auth, { work_item_attribute: wrong }).api.detail(identity), /不一致/)
})

test('CLI 异常和错误响应不回显原文、参数或堆栈', async () => {
  for (const response of [
    new Error('permission denied PRIVATE'),
    { error: 'PRIVATE' },
    { err_code: 1, err_msg: 'PRIVATE' },
  ]) {
    await assert.rejects(fixture(auth, response).api.list(), (error) => {
      assert.doesNotMatch(error.stack, /PRIVATE/)
      assert.match(error.message, /权限/)
      return true
    })
  }
})

test('兼容空页的 null 列表，但拒绝缺失有效页内容的响应', async () => {
  const { api } = fixture(auth, { list: null, total: 0 }, auth, { list: null, total: 1 })
  assert.deepEqual(await api.list(), { items: [], total: 0, hasMore: false })
  await assert.rejects(api.list(), /分页/)
})

test('字符串长 ID 无损传递，兼容 CLI 的 data 包装', async () => {
  const id = '9007199254740993'
  const { api, calls } = fixture(
    { data: auth },
    {
      err_code: '0',
      data: { work_item_attribute: { ...attr, work_item_id: id } },
    },
  )
  const item = await api.detail({ ...identity, id })
  assert.equal(item.id, id)
  assert.equal(item.description, '')
  assert.equal(calls[1].at(-3), id)
})

test('命令缺失和授权过期均返回可操作提示', async () => {
  const missing = Object.assign(new Error('PRIVATE'), { code: 'ENOENT' })
  await assert.rejects(fixture(missing).api.list(), /安装/)
  await assert.rejects(fixture(auth, { code: 401 }).api.list(), /meegle auth login/)
})
