import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = await readFile(new URL('../ui/reader.js', import.meta.url), 'utf8')
const window = {}
runInNewContext(source, { window, URL }, { filename: 'reader.js' })
const { markup, render } = window.DeskReader

/** 标题、副标题由宿主转义，正文和底栏由阅读器生成。 */
function preview(doc, options = {}) {
  let result
  render({
    doc,
    index: 0,
    label: '关联文档',
    icon(name, size) {
      assert.ok(['open', 'sync', 'check', 'search', 'file', 'arrow', 'close'].includes(name))
      assert.ok(Number.isInteger(size))
      return ''
    },
    modal(title, body, footer, subtitle, kind) {
      assert.equal(kind, 'reader')
      result = { title, body, footer, subtitle }
    },
    ...options,
  })
  return result
}

test('经典脚本导出阅读器，描述保留标题、段落、软换行和引用', () => {
  assert.deepEqual(Object.keys(window), ['DeskReader'])
  const html = markup('\uFEFF# 示例\r\n## **范围**\r\n甲\r乙\n\n丙\n> 提醒\n> `检查`\n---\n###### 完成')
  assert.match(html, /^<div class="prose"><h1>示例<\/h1><h2><strong>范围<\/strong><\/h2>/)
  assert.match(html, /<p>甲<br>乙<\/p><p>丙<\/p>/)
  assert.match(html, /<blockquote>提醒<br><code>检查<\/code><\/blockquote><hr><h6>完成<\/h6><\/div>$/)
})

test('混排列表保留起始编号与缩进，任务只有只读复选框', () => {
  const html = markup('3. 步骤\n   - [x] 完成\n   - [ ] 待办\n4. 验证\n* 其他')
  assert.match(html, /<ol start="3"><li>步骤<ul>/)
  assert.match(html, /<input type="checkbox" disabled checked>完成/)
  assert.match(html, /<input type="checkbox" disabled>待办/)
  assert.match(html, /<\/ul><\/li><li>验证<\/li><\/ol><ul><li>其他<\/li><\/ul>/)
  assert.match(markup('- 项目\n- - -\n下一段'), /<\/li><\/ul><hr><p>下一段<\/p>/)
})

test('表头、转义竖线、无表头导出和普通行分别处理', () => {
  const html = markup('动作 | 说明\n:---|---:\n**保存** | 甲\\|乙\n\n|一|二|\n|三|四|\n\nx | y\n正文')
  assert.match(html, /<th>动作<\/th><th>说明<\/th>/)
  assert.match(html, /<td><strong>保存<\/strong><\/td><td>甲\|乙<\/td>/)
  assert.match(html, /<table><tbody><tr><td>一<\/td><td>二<\/td><\/tr><tr><td>三<\/td><td>四<\/td>/)
  assert.match(html, /<p>x \| y<br>正文<\/p>/)
})

test('代码保留字面内容，残缺围栏在截断处闭合', () => {
  const html = markup('```html\n  <b>&</b>\n# 标题\n```\n`**代码**`\n~~~~\n**内容**\n~~~')
  assert.match(html, /<pre><code>  &lt;b&gt;&amp;&lt;\/b&gt;\n# 标题<\/code><\/pre>/)
  assert.match(html, /<p><code>\*\*代码\*\*<\/code><\/p>/)
  assert.match(html, /<pre><code>\*\*内容\*\*\n~~~<\/code><\/pre><\/div>$/)
  assert.doesNotMatch(html, /<b>|<strong>|<h1>/)
  const mixed = markup('**使用 `<p>`** [`参数`](https://example.invalid) `[字面](url)` \0' + '0\0')
  assert.match(
    mixed,
    /<strong>使用 <code>&lt;p&gt;<\/code><\/strong> <code>参数<\/code> <code>\[字面\]\(url\)<\/code>/,
  )
  assert.equal(mixed.match(/<code>/g).length, 3)
  assert.doesNotMatch(mixed, /https:|\0/)
})

test('链接和图片只读文字，地址、引用定义和隐藏注释不进入正文', () => {
  const url = 'https://example.invalid/doc(1)'
  const html = markup(
    [
      `[说明](<${url}> "标题") ![预览](${url}) [引用][ref]`,
      `[ref]: ${url}`,
      `<${url}|章节> [附录|${url}] <a href="${url}">入口</a>`,
      `[![图](${url})](${url}) [${url}](${url})`,
      '<!--隐藏-->[危险](javascript:alert(1)) ![](data:image/png;base64,AA)',
    ].join('\n'),
  )
  for (const name of ['说明', '预览', '引用', '章节', '附录', '入口', '图', '危险'])
    assert.ok(html.includes(name))
  assert.doesNotMatch(html, /<a\b|<img|href|src=|https?:|javascript:|data:|隐藏|\[ref\]/i)
  assert.equal(
    markup('[主文[附录]](https://example.invalid/a(b(c))/d[1])'),
    '<div class="prose"><p>主文[附录]</p></div>',
  )
})

test('所有排版位置只允许固定 HTML，保留用户输入的实体字面量', () => {
  const attack = '</div><img src=x onerror="x"><svg/onload=alert(1)>&lt;script&gt;'
  const html = markup(
    `# ${attack}\n- **${attack}**\n> ${attack}\n|标题|\n|---|\n|${attack}|\n` + '`' + attack + '`',
  )
  assert.doesNotMatch(html, /<(?:img|svg|script)\b/i)
  assert.equal(html.match(/&lt;img src=x onerror=&quot;x&quot;&gt;/g).length, 5)
  assert.equal(html.match(/&amp;lt;script&amp;gt;/g).length, 5)
})

test('预览沿用宿主弹层，标题不重复，底部动作均传入文档下标', () => {
  const doc = {
    title: '示例 & 测试',
    content: '## 示例 & 测试\n\n### 规则\n正文',
    revision: 0,
    mediaCount: 2,
    truncated: true,
    diff: null,
  }
  const { title, subtitle, body, footer } = preview(doc)
  assert.equal(title, doc.title)
  assert.match(subtitle, /版本 0.*2 处素材未展开/)
  assert.match(body, /class="copy"><div class="prose">.*内容已截断.*<h3>规则<\/h3>/)
  assert.doesNotMatch(body, /<h2>|class="diff"|data-do=/)
  assert.match(body, /<input type="search"/)
  assert.match(body, /<select aria-label="文档目录"/)
  for (const action of ['external', 'compare', 'include']) {
    assert.match(footer, new RegExp('data-do="' + action + '"[^>]*data-index="0"'))
  }
  assert.match(footer, /选用正文/)
  assert.doesNotMatch(footer, /disabled/)
  const checked = preview(doc, { index: 3, checked: true })
  assert.equal(checked.footer.match(/data-index="3"/g).length, 3)
  assert.match(checked.footer, /取消选用/)
})

test('缺失摘要只采信已知分类和正整数，代码中的占位文本保持原样', () => {
  const { body } = preview({
    content: '甲【图片未展开】乙【嵌入表格未展开，需在原文查看】\n`【图片未展开】`',
    unexpanded: { 图片: 1, 嵌入表格: 1, 附件: -1, 画板: '2', '<未知>': 1 },
    truncated: true,
  })
  assert.match(body, /内容已截断.*图片 1 处、嵌入表格 1 处.*查看原文/)
  assert.equal(body.match(/class="reader-missing"/g).length, 2)
  assert.match(body, /<code>【图片未展开】<\/code>.*预览到此为止/)
  assert.doesNotMatch(body, /附件|画板|未知/)
  assert.match(preview({ content: '甲\n'.repeat(6001) }).body, /预览到此为止/)
})

test('对比区分增删、空行、截断和无差异，版本与差异文本均转义', () => {
  const diff = { previous: '<svg>', removed: ['<img>', ''], added: ['<script>'], truncated: true }
  const { body } = preview({ revision: '<b>', diff })
  assert.match(body, /&lt;svg&gt; → &lt;b&gt;/)
  assert.match(body, /class="diff".*class="del".*−.*&lt;img&gt;.*空行.*class="add".*\+.*&lt;script&gt;/)
  assert.match(body, /部分差异/)
  assert.doesNotMatch(body, /<(?:img|script)\b/i)
  const same = preview({ diff: { added: [], removed: [] } })
  assert.match(same.body, /正文没有变化/)
  assert.doesNotMatch(same.body, /部分差异/)
})

test('异常文档和不合法下标可安全降级，过多差异有明确提示', () => {
  for (const value of [undefined, null, 0, {}, [], ' \n ']) assert.match(markup(value), /没有可读正文/)
  const { body, title, footer } = preview(
    {
      title: {},
      content: { value: 3 },
      diff: { added: Array(5000).fill('a'.repeat(1000)), removed: 1 },
    },
    { index: '" onclick="x' },
  )
  assert.equal(title, '关联文档')
  assert.match(body, /部分差异/)
  assert.doesNotMatch(body, /正文没有变化|\[object Object\]/)
  assert.ok(body.length < 40_000)
  assert.doesNotMatch(footer, /onclick/)
  assert.equal(footer.match(/ disabled/g).length, 3)
})

test('超长输入在解析前截断，代理对、未闭合链接和密集表格有界', () => {
  const wide = markup('甲'.repeat(99_999) + '\u{20000}' + '末尾'.repeat(500_000))
  assert.ok(wide.isWellFormed())
  assert.match(wide, /已截断/)
  assert.doesNotMatch(wide, /末尾/)
  assert.doesNotMatch(markup('甲'.repeat(100_000)), /已截断/)
  for (const line of ['[', '[文](', '[文]((', '# 章\n', '|\n', '||||||||||\n']) {
    const html = markup(line.repeat(120_000))
    assert.match(html, /已截断/)
    assert.ok(html.length < 300_000)
  }
  const dense = markup('||||||||||\n'.repeat(2000))
  assert.match(dense, /已截断/)
  assert.ok(dense.match(/<td>/g).length <= 6000)
  assert.match(dense, /<\/tbody><\/table><\/div><\/div>$/)
})

test('描述区的链接仅按下标打开，保留配对括号与代码，危险目标不能生成控件', () => {
  const url = 'https://example.invalid/a_(b)?a=1&b=2'
  const image = 'https://project.feishu.cn/goapi/v5/platform/file/stream/download/example'
  const links = { targets: [], images: new Set([image]) }
  const html = markup([
    `**[入口](<${url}> "页面")** (请打开 ${url})。`,
    `[![截图](${image})](https://other.invalid) <!-- 隐藏 -->`,
    '[不可用](file:///test) [禁止](javascript:alert(0)) [账号](https://test@example.invalid)',
    `<a href="${url}">HTML 入口</a> [` + '`参数`' + `](${url})`,
    '```', '<!-- 保留 --> ' + url, '```',
  ].join('\n'), { links })
  assert.deepEqual(links.targets, [url, url, image, url, url])
  assert.equal(html.match(/data-do="description-link"/g).length, 5)
  assert.match(html, /<strong><button .*?>入口<\/button><\/strong>/)
  assert.match(html, /查看图片 · 截图/)
  assert.match(html, /<code>&lt;!-- 保留 --&gt; https:.*a=1&amp;b=2<\/code>/)
  assert.doesNotMatch(html, /href=|<img|<a\b|javascript:|file:|隐藏|@example/)
})
