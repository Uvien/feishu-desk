import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { splitSections } from '../src/sections.mjs'

const encoder = new TextEncoder()
const limit = 8 * 1024

/** 分别核对切片和字节数，避免拼回原文时掩盖被切开的代理对。 */
function check(content) {
  const sections = splitSections(content)
  assert.ok(sections.length <= 256)
  assert.equal(new Set(sections.map((s) => s.title)).size, sections.length)
  let offset = 0
  const slices = sections.map(({ start, end, bytes, title }) => {
    assert.equal(start, offset)
    assert.ok(end > start && end <= content.length)
    const text = content.slice(start, end)
    assert.ok(text.isWellFormed())
    assert.equal(bytes, encoder.encode(text).length)
    assert.ok(title.isWellFormed() && title.length > 0 && title.length <= 80)
    offset = end
    return text
  })
  assert.equal(offset, content.length)
  assert.equal(slices.join(''), content)
  return sections
}

test('空文本无段，空行、前言、标题缩进和尾换行原样保留', () => {
  assert.deepEqual(check(''), [])
  assert.deepEqual(check(' \t\n\n'), [{ title: '正文', depth: 0, start: 0, end: 4, bytes: 4 }])
  const preface = '前言🙂\n\n'
  const first = '   # 第一节 ###  \n正文\n\n'
  const last = '######\t子节\n结尾\n'
  assert.deepEqual(check(preface + first + last), [
    { title: '前言', depth: 0, start: 0, end: preface.length, bytes: 12 },
    { title: '第一节', depth: 1, start: preface.length, end: preface.length + first.length, bytes: 29 },
    { title: '子节', depth: 6, start: preface.length + first.length, end: (preface + first + last).length, bytes: 21 },
  ])
})

test('只识别行首合法 ATX 标题，空标题和同名标题都能独立选取', () => {
  const text = '# 标签#\n#无空格\n    # 缩进代码\n####### 七级\n普通 # 文字\n##\n### 标签#\n# 标签#（2）'
  const sections = check(text)
  assert.deepEqual(sections.map((s) => s.depth), [1, 2, 3, 1])
  assert.equal(sections[0].title, '标签#')
  assert.equal(sections[1].start, text.indexOf('\n##\n') + 1)
  assert.match(sections[2].title, /^标签#/)
})

test('反引号和波浪线围栏须同类且足够长才能关闭，未闭合时保护到文末', () => {
  const lines = [
    '# 开始', '  ````js', '# 代码', '```', '## 仍在代码中', '~~~~', '# 异类',
    '```` 注释', '# 非结束行', ' `````  ', '## 中间',
    '~~~md', '# 示例', '    ~~~', '# 缩进过深', '~~~~', '### 结尾', '```', '# 未闭合',
  ]
  assert.deepEqual(check(lines.join('\n')).map((s) => s.title), ['开始', '中间', '结尾'])
})

test('无标题长文优先在空行、其次在行末切分，整行留在前一段', () => {
  const paragraph = '中文'.repeat(1000) + '\n \t\n'
  const line = 'a'.repeat(1200) + '\n'
  const tail = '尾'.repeat(1000)
  assert.equal(check(paragraph + line + tail)[0].end, paragraph.length)
  assert.equal(check('中文'.repeat(1000) + line + tail)[0].end, 2000 + line.length)
})

test('混排时按字节判断切点，保留中文段落，避免单独切出标题', () => {
  const paragraph = '中文'.repeat(900) + '\n\n'
  assert.equal(check(paragraph + 'a'.repeat(4000))[0].end, paragraph.length)
  assert.equal(check('# 标题\n\n' + 'a'.repeat(9000))[0].bytes, limit)
})

test('恰好 8 KiB 不额外拆分，超长单行按完整码点切分', () => {
  assert.equal(check('🙂'.repeat(limit / 4)).length, 1)
  for (const remaining of [1, 2, 3]) {
    const prefix = 'a'.repeat(limit - remaining)
    const sections = check(prefix + '🙂' + '字🌿'.repeat(4000))
    assert.equal(sections[0].end, prefix.length)
    assert.ok(sections.every((s) => s.bytes <= limit))
  }
})

test('超长同名标题只限制展示长度，正文切片和层级保留', () => {
  const heading = '## ' + '🙂'.repeat(3000) + '\n'
  const text = heading + '正文'.repeat(5000) + '\n' + heading
  const sections = check(text)
  assert.ok(sections.every((s) => s.depth === 2 && s.bytes <= limit && s.title.includes('…')))
  assert.ok(sections.some((s) => s.start === text.lastIndexOf(heading)))
})

test('大量短标题夹住长章时段数受限，长章仍可分段选择', () => {
  const short = '# 短\n'.repeat(2000)
  const long = '## 长章\n' + '内容🙂'.repeat(7000) + '\n'
  const sections = check(short + long + short)
  const parts = sections.filter((s) => s.start >= short.length && s.start < short.length + long.length)
  assert.equal(parts[0].start, short.length)
  assert.ok(parts.length >= Math.ceil(encoder.encode(long).length / limit))
  assert.ok(parts.every((s) => s.depth === 2 && s.title.startsWith('长章')))
  assert.ok(sections.every((s) => s.bytes <= limit))
})

test('超过 256 个完整字节窗口时均衡合并，不截去尾部', () => {
  const sections = check('a'.repeat(limit * 300))
  assert.equal(sections.length, 256)
  assert.ok(sections.some(s => s.groupSize > 1 && s.title.startsWith('合并 ')))
  assert.ok(sections.every((s) => s.bytes <= limit * 2))
})

test('仅提供 TextEncoder 的浏览器演示环境和模块调用结果一致', () => {
  const content = '# 示例\n' + '长文🙂'.repeat(3000)
  const result = runInNewContext('(' + splitSections.toString() + ')(content)', { TextEncoder, content })
  assert.deepEqual(structuredClone(result), check(content))
})
