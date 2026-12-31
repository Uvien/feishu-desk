import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDocuments, diffText, extractDocuments } from '../src/documents.mjs'

const doc = 'https://example.feishu.cn/docx/ExampleA'
const wiki = 'https://example.larksuite.com/wiki/ExampleB'
const fakeFetch = (response) => createDocuments(async () => response).fetch(doc)

test('按首次顺序去重，保留文档标识大小写并补全 Markdown 标题', () => {
  const description = `见（${doc}?from=demo#section），另见 [章节](<${wiki}#part>)。
    [说明](https://EXAMPLE.FEISHU.CN/docx/ExampleA/?a=1&b=2 "示例")
    [重复](${wiki}) ${doc.toLowerCase()}。`
  assert.deepEqual(extractDocuments(description), [
    { url: doc, kind: 'docx', title: '说明' },
    { url: wiki, kind: 'wiki', title: '章节' },
    { url: doc.toLowerCase(), kind: 'docx', title: '' },
  ])
})

test('HTML、竖线标记和转义富文本链接', () => {
  const extra = 'https://example.larkoffice.com/docx/ExampleC'
  const description = `<a class="demo" href="${doc}?x=1&amp;y=2"><b>示例 &amp; 目录</b></a>
    <${wiki}|章节> [附录|${extra.replaceAll('/', '\\/')}]`
  assert.deepEqual(extractDocuments(description), [
    { url: doc, kind: 'docx', title: '示例 & 目录' },
    { url: wiki, kind: 'wiki', title: '章节' },
    { url: extra, kind: 'docx', title: '附录' },
  ])
})

test('对象、序列化富文本和空值均可安全读取', () => {
  const nodes = [
    { insert: '标题', attributes: { link: doc } },
    { text: '目录', attrs: { href: wiki } },
  ]
  assert.deepEqual(
    extractDocuments(JSON.stringify(nodes)).map((d) => d.title),
    ['标题', '目录'],
  )
  nodes.push(nodes)
  assert.equal(extractDocuments(nodes).length, 2)
  for (const value of [undefined, null, '', 1, {}, '无链接']) assert.deepEqual(extractDocuments(value), [])
})

test('拒绝伪域名、凭据、重定向、协议和路径绕过，非法地址不会传给 CLI', async () => {
  const invalid = [
    'https://badfeishu.cn/docx/D',
    'https://example.feishu.cn.invalid/wiki/W',
    'https://feishu.cn@invalid.example/docx/D',
    'https://test@feishu.cn/docx/D',
    'https://example..feishu.cn/docx/D',
    'https://example.feishu.cn:8090/docx/D',
    'https://example.feishu.cn/other/../docx/D',
    'https://example.feishu.cn/docx/D%2Fetc',
    'https://invalid.example/?next=' + doc,
    'https://example.feishu.cn.invalid/sheets/S',
    'https://feishu.cn\\\\@invalid.example/docx/D',
    'http://feishu.cn/wiki/W',
    doc + '/extra',
    'file:///docx/D',
    '--help',
    'D',
  ]
  let calls = 0
  const docs = createDocuments(async () => {
    calls++
  })
  for (const value of invalid) {
    assert.deepEqual(extractDocuments(value), [])
    await assert.rejects(docs.fetch(value), /链接/)
  }
  assert.deepEqual(extractDocuments(`[${doc}](https://invalid.example/docx/D)`), [])
  assert.equal(calls, 0)
})

test('仅调用一次官方读取命令，参数不带查询和片段，保留 Markdown 与版本号', async () => {
  const calls = []
  const content = '# 示例标题\n\n## 章节\n- 一\n- 二'
  const docs = createDocuments(async (...args) => {
    calls.push(args)
    return { ok: true, data: { document: { revision_id: 0, content } } }
  })
  assert.deepEqual(await docs.fetch(wiki + '?from=demo#section'), {
    url: wiki,
    title: '示例标题',
    revision: '0',
    content,
    truncated: false,
    mediaCount: 0,
  })
  assert.deepEqual(calls, [
    [
      'lark-cli',
      ['docs', '+fetch', '--as', 'user', '--doc', wiki, '--doc-format', 'markdown', '--format', 'json'],
    ],
  ])
})

test('DocxXML 还原标题、段落、列表、任务、代码和实体，隐藏素材属性', async () => {
  const raw =
    '<title>示例 &amp; 测试</title><h2>段落</h2><p>甲 &lt; 乙<br/>丙</p>' +
    '<ul><li><b>重点</b></li></ul><checkbox done="true">完成</checkbox>' +
    '<pre><code>1 &lt; 2</code></pre><img token="FAKE"/><source name="FAKE"/><whiteboard token="FAKE"/>'
  const result = await fakeFetch({ data: { document: { revision_id: 7, content: raw } } })
  assert.equal(result.title, '示例 & 测试')
  assert.equal(result.revision, '7')
  assert.match(result.content, /## 段落\n甲 < 乙\n丙/)
  assert.match(result.content, /- \*\*重点\*\*/)
  assert.match(result.content, /- \[x\] 完成/)
  assert.match(result.content, /```\n1 < 2\n```/)
  assert.doesNotMatch(result.content, /FAKE|<img/)
  assert.equal(result.mediaCount, 3)
})

test('混合 Markdown 与 XML 的正文标注图片和嵌入表格，跳过围栏内示例', async () => {
  const markdown =
    '![示例](https://invalid.example/FAKE(1))\n<img token="FAKE"/>\n' +
    '<sheet token="FAKE"/><bitable token="FAKE"/><cite type="doc" file-type="sheets" token="FAKE"/>\n' +
    '```xml\n<img/>\n```'
  const result = await fakeFetch({ data: { title: '标题', revision_id: '12', markdown } })
  assert.equal(result.title, '标题')
  assert.equal(result.revision, '12')
  assert.equal(result.mediaCount, 2)
  assert.match(result.content, /图片未展开/)
  assert.equal(result.content.match(/表格未展开/g)?.length, 3)
  assert.match(result.content, /<img\/>/)
  assert.doesNotMatch(result.content, /FAKE/)
})

test('按内容类型统计缺失位置，引用和播放器不重复计算', async () => {
  const content = [
    '<board/><attachment/><video><source/><source/></video><audio/>',
    '<cite file_type = "BITABLE"/><sheet/><image/>![示例][ref]',
    '[ref]: ' + doc,
    '<!-- <file/> --><pre><code><img/>![示例](demo)</code></pre>',
    '```xml\n```xml\n<sheet/>\n```',
  ].join('\n')
  const result = await fakeFetch({ content })
  assert.equal(result.mediaCount, 6)
  assert.deepEqual(result.unexpanded, { 画板: 1, 附件: 1, 视频: 1, 音频: 1, 嵌入表格: 2, 图片: 2 })
  assert.doesNotMatch(result.content, /ExampleA|<file\/>/)
  assert.match(result.content, /<img\/>!\[示例\]/)
})

test('普通链接仅保留标签，文档片段带声明也要提示截断', async () => {
  const content = `<?xml version="1.0"?><excerpt><p>[附件](${doc}) <a href="${wiki}">表格</a> ${doc}</p></excerpt>`
  const result = await fakeFetch({ content })
  assert.equal(result.content, '〔链接〕附件 〔链接〕表格 〔链接〕')
  assert.equal(result.truncated, true)
  assert.equal(result.mediaCount, 0)
  assert.equal(result.unexpanded, undefined)
  const links = await fakeFetch({ content: `<${doc}|章节> [附录|${wiki}]` })
  assert.equal(links.content, '〔链接〕章节 〔链接〕附录')
  assert.equal((await fakeFetch({ content: '正文', has_more: 'false' })).truncated, false)
  await assert.rejects(fakeFetch({ data: { url: doc } }), /读取失败/)
})

test('普通表格保留可读单元格并注明布局限制', async () => {
  for (const content of [
    '<table><tr><td><p>单元格</p></td><td>二</td></tr></table>',
    '| 标题 |\n| --- |\n| 单元格 |',
  ]) {
    const result = await fakeFetch({ data: { document: { content } } })
    assert.match(result.content, /单元格/)
    assert.match(result.content, /表格.*布局/)
    assert.equal(result.mediaCount, 0)
  }
})

test('上游截断标志、局部片段、超长正文与空文档', async () => {
  assert.equal((await fakeFetch({ data: { document: { content: '', truncated: true } } })).truncated, true)
  assert.equal(
    (await fakeFetch({ document: { content: '<fragment><p>部分</p></fragment>' } })).truncated,
    true,
  )
  const result = await fakeFetch({ content: '甲'.repeat(99_999) + '😀' })
  assert.ok(result.truncated && result.content.length <= 100_000 && result.content.isWellFormed())
  const boundary = await fakeFetch({ content: '甲'.repeat(99_999) + '<sheet/>' })
  assert.equal(boundary.content.length, 99_999)
  assert.equal(boundary.unexpanded.嵌入表格, 1)
  assert.equal(boundary.truncated, true)
  assert.deepEqual(await fakeFetch({ content: '' }), {
    url: doc,
    title: '',
    revision: '',
    content: '',
    truncated: false,
    mediaCount: 0,
  })
})

test('异常响应不当作空文档，异常信息不回显响应体', async () => {
  for (const response of [
    null,
    { ok: false, data: { content: 'FAKE' } },
    { code: 1 },
    { data: { document: {} } },
  ]) {
    await assert.rejects(
      fakeFetch(response),
      (error) => !error.message.includes('FAKE') && /读取失败/.test(error.message),
    )
  }
  const failure = new Error('FAKE')
  await assert.rejects(
    createDocuments(async () => {
      throw failure
    }).fetch(doc),
    (error) => !error.message.includes('FAKE') && /读取失败/.test(error.message),
  )
})

test('富文本只信任实际地址，忽略图片和伪装成链接的显示文字', () => {
  assert.deepEqual(extractDocuments({ text: doc, href: 'https://invalid.example' }), [])
  assert.deepEqual(extractDocuments(`![图片](${doc})`), [])
  assert.deepEqual(extractDocuments(`<link url="${doc}" title="标题"/>`), [
    { url: doc, title: '标题', kind: 'docx' },
  ])
  assert.deepEqual(
    extractDocuments(`**${doc}**,${wiki}`).map((item) => item.url),
    [doc, wiki],
  )
})

test('行内代码保持原样，引用式图片只显示占位提示', async () => {
  const result = await fakeFetch({ content: '`<img/>` ![图][ref]' })
  assert.equal(result.mediaCount, 1)
  assert.equal(result.content, '`<img/>` 【图片未展开】')
})

test('行差异处理换行、重复、空行和移动', () => {
  assert.deepEqual(diffText('甲\r\n乙\r\n', '甲\n乙'), { added: [], removed: [], truncated: false })
  assert.deepEqual(diffText('甲\n甲\n乙', '甲\n乙\n丙'), { added: ['丙'], removed: ['甲'], truncated: false })
  assert.deepEqual(diffText('', '甲\n\n乙'), { added: ['甲', '', '乙'], removed: [], truncated: false })
  const moved = diffText('甲\n乙', '乙\n甲')
  assert.equal(moved.added.length, 1)
  assert.deepEqual(moved.added, moved.removed)
})

test('长文档只展示有限差异并报告截断', () => {
  const common = '相同\n'.repeat(30_000)
  assert.deepEqual(diffText(common + '旧', common + '新'), {
    added: ['新'],
    removed: ['旧'],
    truncated: false,
  })
  const large = diffText('甲\n'.repeat(5000), '乙\n'.repeat(5000))
  assert.equal(large.added.length, 20)
  assert.equal(large.removed.length, 20)
  assert.equal(large.truncated, true)
  const wide = diffText('', '😀'.repeat(5000))
  assert.ok(wide.added[0].length <= 300 && wide.truncated)
})

test('表格按工作表识别并去重，仅提供跳转，不读取正文', async () => {
  const sheet = 'https://example.feishu.cn/sheets/Book'
  const tab = sheet + '?sheet=tab_1'
  const other = sheet + '?sheet=tab-2'
  assert.deepEqual(extractDocuments(`${tab}&from=share [数据](${tab}) ${other} ${sheet}#part`), [
    { url: tab, title: '数据', kind: 'sheets' },
    { url: other, title: '', kind: 'sheets' },
    { url: sheet, title: '', kind: 'sheets' },
  ])
  let calls = 0
  const docs = createDocuments(async () => { calls++ })
  await assert.rejects(docs.fetch(tab), /链接/)
  assert.equal(calls, 0)
})
