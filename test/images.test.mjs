import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lstat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { handlers } from '../src/worker.mjs'
import { createServices, runCli } from '../src/services.mjs'
import { projectImages } from '../src/images.mjs'

const url = 'https://project.feishu.cn/goapi/v5/platform/file/stream/download/example?item=1&v=2'
const ref = { projectKey: 'demo', id: '101' }
const panel = 'detail'

async function fixture(bytes) {
  const calls = []
  const services = createServices(async (program, args) => {
    calls.push([program, ...args])
    if (!bytes) throw new Error('临时地址 ' + url)
    await writeFile(args[args.indexOf('--output') + 1], bytes)
    return { success: true }
  })
  const sheet = 'https://example.feishu.cn/sheets/Example'
  services.project.detail = async () => ({ ...ref, description: `![](${url})\n![第二张](${url}a) ${sheet}` })
  const api = handlers({ storage: new Map() }, services, {})
  const { token, images } = await api.detail({ ref }, panel)
  return { api, calls, token, images }
}

test('只识别项目附件，去重并保留原始参数，普通 CLI 入口不能指定输出路径', async () => {
  const invalid = [url.replace('cn/', 'cn.invalid/'), url.replace('https:', 'http:'),
    url.replace('project.', 'user@project.'), url.replace('example', '../other')]
  assert.deepEqual(projectImages([`![](${url})`, url, ...invalid].join(' ')), [url])
  await assert.rejects(runCli('meegle', ['attachment', '+download', url, '--project-key', ref.projectKey,
    '--work-item-id', ref.id, '--output', 'elsewhere', '--format', 'json']), /命令无效/)
})

test('大图按面板、工作项和一次性游标取回，不接受界面指定的地址或保存位置', async () => {
  const bytes = Buffer.alloc(1400000, 65)
  bytes.write('89504e470d0a1a0a', 'hex')
  const { api, token, calls, images } = await fixture(bytes)
  assert.deepEqual(images, [url, url + 'a'])
  const req = { token, index: 0, url: 'https://other.invalid', output: 'elsewhere' }
  for (const index of [1.2, -1, 2, '0', null]) await assert.rejects(api.image({ token, index }, panel), /图片/)
  await assert.rejects(api.image(req, 'other'), /过期/)
  await assert.rejects(api.document(req, panel), /电子表格/)
  assert.equal(calls.length, 0)
  const a = await api.image(req, panel)
  assert.equal(a.type, 'png')
  assert.ok(a.cursor)
  assert.deepEqual(calls[0].slice(0, 9), ['meegle', 'attachment', '+download', url,
    '--project-key', ref.projectKey, '--work-item-id', ref.id, '--output'])
  assert.notEqual(calls[0][9], req.output)
  await assert.rejects(lstat(dirname(calls[0][9])), { code: 'ENOENT' })
  await assert.rejects(api.image({ token, index: 1, cursor: a.cursor }, panel), /过期/)
  const b = await api.image({ ...req, cursor: a.cursor }, panel)
  await assert.rejects(api.image({ ...req, cursor: a.cursor }, panel), /过期/)
  const c = await api.image({ ...req, cursor: b.cursor }, panel)
  for (const part of [a, b, c]) assert.ok(JSON.stringify(part).length < 920000)
  assert.equal(c.cursor, undefined)
  assert.deepEqual(Buffer.from(a.chunk + b.chunk + c.chunk, 'base64'), bytes)
  assert.equal(calls.length, 1)
  await api.detail({ ref }, panel)
  await assert.rejects(api.image(req, panel), /过期/)
})

test('图片失败、过大和非图片均清理临时目录，不回传私有地址', async () => {
  for (const [bytes, error] of [[null, /附件权限/], ['<svg/>', /格式/], [Buffer.alloc(8388609), /8 MiB/]]) {
    const { api, token, calls } = await fixture(bytes)
    await assert.rejects(api.image({ token, index: 0 }, panel), e => error.test(e.message) && !e.message.includes(url))
    await assert.rejects(lstat(dirname(calls[0][9])), { code: 'ENOENT' })
  }
})

test('刷新时丢弃之前仍在读取的图片', async () => {
  const services = createServices()
  services.project.detail = async () => ({ ...ref, description: `![](${url})` })
  let finish
  services.image = () => new Promise(resolve => { finish = resolve })
  const api = handlers({ storage: new Map() }, services, {})
  const { token } = await api.detail({ ref }, panel)
  const pending = api.image({ token, index: 0 }, panel)
  await assert.rejects(api.image({ token, index: 0 }, panel), /正在读取/)
  await api.detail({ ref }, panel)
  finish({ bytes: Buffer.from('old'), type: 'png' })
  await assert.rejects(pending, /过期/)
})
