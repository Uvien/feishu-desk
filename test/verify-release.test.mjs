import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'

const script = fileURLToPath(new URL('../scripts/verify-release.mjs', import.meta.url))
const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
const manifest = {
  id: name,
  version,
  main: 'src/worker.mjs',
  icon: 'assets/icon.png',
  contributes: { panels: [{ entry: 'ui/index.html', icon: 'layers' }] },
}
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

/** 用独立工作目录启动真实 CLI。所有文件和 ZIP 都由本用例生成并清理。 */
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'verify-release-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const root = join(cwd, '插件')
  const zip = join(cwd, '离线 包.zip')
  const file = (path) => join(root, path)
  function write(path, content) {
    mkdirSync(dirname(file(path)), { recursive: true })
    writeFileSync(file(path), content)
  }
  function pack(...entries) {
    rmSync(zip, { force: true })
    execFileSync('zip', ['-qry', zip, ...(entries.length ? entries : ['.'])], { cwd: root })
  }
  function run(...args) {
    return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' })
  }
  function reject(rule, ...args) {
    const { status, stdout, stderr } = run(...(args.length ? args : [root]))
    assert.equal(status, 1, stdout + stderr)
    assert.match(stderr, rule)
    assert.ok(!stderr.includes(cwd))
    return stderr
  }
  write('orca-plugin.json', JSON.stringify(manifest))
  write('src/worker.mjs', "import { randomUUID } from 'node:crypto'\nconst token = randomUUID()")
  write('ui/index.html', '<link href="style.css"><script src="./app.js"></script>')
  write('ui/app.js', '(() => {})()')
  write('ui/style.css', '.logo{background:url(../assets/icon.png)}')
  write('assets/icon.png', png)
  return { root, zip, file, write, pack, run, reject }
}

test('目录检查可选传 ZIP，允许本地资源和运行时的链接校验', (t) => {
  const { root, zip, write, run, pack } = fixture(t)
  write('README.md', '离线安装。不附账号、机器人和演示数据。')
  write('CHANGELOG.md', '发布说明')
  write('LICENSE', '许可')
  write('ui/logo.png', png)
  write('ui/icon.html', '<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(#logo)"/></svg>')
  write('ui/more.css', '@import url("style.css")')
  write('ui/views.js', 'if (!window.deskDemo) window.orca?.storage?.onDidChange?.(init)')
  write('src/documents.mjs', [
    'delete env.FEISHU_BOT_APP_SECRET',
    'const token = process.env.ACCESS_TOKEN',
    'const p = "/opt/homebrew/bin"',
    'const service = { async fetch(url) { return url } }',
    'if (/^https:\\/\\//i.test(url)) await service.fetch(url)',
    'if (/(^|\\.)(feishu\\.cn|meegle\\.com)$/.test(host)) url = `https://${host}/wiki/${id}`',
  ].join('\n'))
  pack()
  const bytes = readFileSync(zip)
  for (const args of [[root], [root, zip]]) {
    const result = run(...args)
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout.includes(version))
  }
  assert.deepEqual(readFileSync(zip), bytes)
})

test('ZIP 允许与构建命令一致的逐文件打包方式', (t) => {
  const { root, zip, pack, run } = fixture(t)
  pack('orca-plugin.json', 'assets/icon.png', 'ui/index.html', 'ui/app.js', 'ui/style.css', 'src/worker.mjs')
  const result = run(root, zip)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /ZIP 路径与字节一致/)
})

test('图片内的明文路径也会拦截', (t) => {
  const { write, reject } = fixture(t)
  const data = Buffer.from('tEXtSource\0/home/SYNTHETIC/icon.png')
  const chunk = Buffer.alloc(data.length + 8)
  chunk.writeUInt32BE(data.length - 4)
  data.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(data), chunk.length - 4)
  write('assets/icon.png', Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]))
  assert.ok(!reject(/个人路径/).includes('SYNTHETIC'))
})

test('参数、插件清单及入口完整性', (t) => {
  const { root, write, file, run, reject } = fixture(t)
  assert.match(run().stderr, /用法/)
  reject(/用法/, root, 'a', 'b')
  reject(/ZIP/, root, 'missing.zip')
  for (const [change, rule] of [
    [{ version: version + '-different' }, /版本/],
    [{ id: 'different' }, /标识/],
    [{ main: '../worker.mjs' }, /worker/],
    [{ contributes: { panels: [{ entry: 'ui/missing.html' }] } }, /界面/],
    [{ icon: 'ui/missing.png' }, /图标/],
  ]) {
    write('orca-plugin.json', JSON.stringify({ ...manifest, ...change }))
    reject(rule)
  }
  write('orca-plugin.json', 'invalid')
  reject(/格式无效/)
  rmSync(file('orca-plugin.json'))
  reject(/缺少/)
})

test('严格限制层级、扩展名、文件用途和软链', (t) => {
  const { root, file, write, reject } = fixture(t)
  for (const path of [
    'demo.js', 'ui/demo.js', 'ui/deskDemo.js', 'src/bot.mjs', 'src/item.test.mjs',
    'ui/mock-data.js', 'ui/app.spec.js', 'ui/user.json', 'ui/.local.js', 'ui/userData.js',
    'src/credentials.mjs', 'src/worker.js', 'assets/icon.svg', '.env', '.DS_Store',
    'ui/preview.html', 'ui/nested', 'bot', 'test', 'node_modules',
  ]) {
    if (path.includes('.')) write(path, '')
    else mkdirSync(file(path))
    reject(/未允许/)
    rmSync(file(path), { recursive: true })
  }
  const alias = root + '-alias'
  symlinkSync(root, alias)
  reject(/软链/, alias)
  symlinkSync('missing.js', file('ui/link.js'))
  reject(/软链/)
})

test('拒绝注入预览、网络资源、外部模块和缺失的本地资源', (t) => {
  const { write, file, reject } = fixture(t)
  for (const [path, text, rule] of [
    ['ui/page.html', '<script src="//cdn.invalid/app.js"></script>', /外链|外部资源/],
    ['ui/page.html', '<a href="https://example.invalid">链接</a>', /外链/],
    ['ui/page.html', '<script src="data:text/javascript,void(0)"></script>', /外部资源/],
    ['ui/page.html', '<script src="missing.js"></script>', /缺失/],
    ['ui/app.css', '@import "https://cdn.invalid/theme.css"', /外链/],
    ['ui/app.css', '.x{background:url(//cdn.invalid/p.png)}', /外链/],
    ['ui/extra.js', 'window.deskDemo = async () => ({})', /演示/],
    ['ui/extra.js', 'window.deskDemo(name, input)', /演示/],
    ['ui/extra.js', 'fetch(input)', /网络调用/],
    ['ui/extra.js', 'new WebSocket(address)', /网络调用/],
    ['ui/extra.js', 'import("https://cdn.invalid/load.js")', /外链/],
    ['src/extra.mjs', "import { get } from 'node:https'", /网络/],
    ['src/extra.mjs', "import sdk from 'external-sdk'", /包外/],
    ['src/extra.mjs', "import './absent.mjs'", /缺失/],
    ['src/extra.mjs', "import 'node:test'", /测试/],
    ['assets/extra.png', '<svg/>', /PNG/],
    ['ui/extra.js', Buffer.from([0xff]), /UTF-8/],
  ]) {
    write(path, text)
    reject(rule)
    rmSync(file(path))
  }
})

test('ZIP 需要逐字节一致，不能多发、少发、夹带软链', (t) => {
  const { root, zip, file, write, pack, reject } = fixture(t)
  const check = (rule) => reject(rule, root, zip)
  write('ui/more.js', '0'.repeat(512))
  pack()
  write('ui/more.js', '1'.repeat(512))
  check(/字节不符/)
  rmSync(file('ui/more.js'))
  check(/路径/)
  pack('src', 'ui', 'assets')
  check(/ZIP 缺少/)

  // 链接目标名称和普通文件内容完全相同，必须通过 ZIP 属性区分。
  symlinkSync('app.js', file('ui/more.js'))
  pack()
  rmSync(file('ui/more.js'))
  write('ui/more.js', 'app.js')
  check(/软链/)
  writeFileSync(zip, Buffer.alloc(0))
  check(/ZIP 格式/)
})

test('ZIP 中的重名、越界路径及本地文件头与中央目录分歧均被拦截', (t) => {
  const { root, zip, file, write, pack, reject } = fixture(t)
  write('ui/new.js', readFileSync(file('ui/app.js')))
  pack()
  const original = readFileSync(zip)
  const first = original.indexOf('ui/new.js')
  const last = original.lastIndexOf('ui/new.js')
  assert.ok(first >= 0 && first < last)
  for (const [path, offsets, rule] of [
    ['ui/app.js', [first, last], /重复路径/],
    ['../new.js', [first, last], /目录之外/],
    ['../new.js', [first], /文件头路径/],
  ]) {
    const changed = Buffer.from(original)
    for (const at of offsets) changed.write(path, at)
    writeFileSync(zip, changed)
    reject(rule, root, zip)
  }
})

test('阻止硬编码凭据、个人路径和飞书链接，日志不回显命中值', (t) => {
  const { write, reject } = fixture(t)
  const marker = 'SYNTHETIC' + 'X'.repeat(24)
  for (const [content, rule] of [
    ['FEISHU_APP_SECRET=' + marker, /凭据/],
    ['{"appSecret":"' + marker + '"}', /凭据/],
    ["const tenant_access_token = '" + marker + "'", /凭据/],
    ['Authorization: Bearer ' + marker, /凭据/],
    ['ou_' + marker, /账号/],
    [marker + '@example.invalid', /邮箱/],
    ['/Users/' + marker + '/docs', /个人路径/],
    ['/home/' + marker, /个人路径/],
    [String.raw`C:\\Users\\` + marker, /个人路径/],
    ['https://example.feishu.cn/docx/' + marker, /飞书链接/],
    ['project.feishu.cn/space/story/detail/' + marker, /飞书链接/],
    ['https:\\/\\/example.larksuite.com\\/wiki\\/' + marker, /飞书链接/],
    ['[说明](https://example.invalid/' + marker + ')', /外链/],
  ]) {
    write('README.md', '标题\n' + content)
    const output = reject(rule)
    assert.match(output, /README\.md 第 2 行/)
    assert.ok(!output.includes(marker))
  }
})

test('ZIP 不能在中央目录之外夹带未登记的本地文件', (t) => {
  const { root, zip, pack, reject } = fixture(t)
  pack('ui/app.js', 'orca-plugin.json', 'assets/icon.png', 'ui/index.html', 'ui/style.css', 'src/worker.mjs')
  const bytes = readFileSync(zip)
  const end = bytes.length - 22
  const start = bytes.readUInt32LE(end + 16)
  const size = 30 + bytes.readUInt16LE(26) + bytes.readUInt16LE(28) + bytes.readUInt32LE(18)
  const hidden = Buffer.from(bytes.subarray(0, size))
  hidden.write('ui/new.js', 30)
  const changed = Buffer.concat([bytes.subarray(0, start), hidden, bytes.subarray(start)])
  changed.writeUInt32LE(start + size, end + size + 16)
  writeFileSync(zip, changed)
  reject(/ZIP/, root, zip)
})
