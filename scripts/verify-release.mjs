#!/usr/bin/env node
import { isUtf8 } from 'node:buffer'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'

const rootFiles = new Set(['orca-plugin.json', 'README.md', 'CHANGELOG.md', 'LICENSE'])
const folders = new Map([
  ['ui', /\.(?:js|css|html|png)$/],
  ['src', /\.mjs$/],
  ['assets', /\.png$/],
])
const development = /^(?:demos?|mocks?|fixtures?|samples?|concept|bots?|robots?|tests?|spec|e2e|debug)$/i
const personal = /^(?:env|users?|userdata|private|local|cache|credentials?|secrets?|tokens?|cookies?|backup|bak)$/i

class ReleaseError extends Error {}

function check(ok, message) {
  if (!ok) throw new ReleaseError(message)
}

/** 只枚举两层，遇到软链或特殊文件时不打开目标。 */
function readPlugin(root) {
  check(lstatSync(root, { throwIfNoEntry: false })?.isDirectory(), '插件路径必须是普通目录，不能是软链')
  const files = new Map()
  const dirs = new Set()
  function visit(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const { name } = entry
      const path = posix.join(dir, name)
      check(!entry.isSymbolicLink(), '发布目录中禁止软链')
      if (!dir && entry.isDirectory() && folders.has(name)) {
        dirs.add(name + '/')
        visit(name)
        continue
      }
      const allowed = dir ? folders.get(dir).test(name) : rootFiles.has(name)
      const words = name.replace(/([a-z])([A-Z])/g, '$1-$2').split(/[_.-]/)
      check(
        entry.isFile() &&
          allowed &&
          /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(name) &&
          !words.some((word) => development.test(word) || personal.test(word)) &&
          name !== 'preview.html',
        `${dir || '根目录'} 含未允许的文件或目录，请排除演示、机器人、测试和用户文件`,
      )
      check(!privacy.some(([, rule]) => rule.test(name)), '文件名含敏感信息')
      files.set(path, readFileSync(join(root, path)))
    }
  }
  visit('')
  return { files, dirs }
}

/** 校验已声明的入口，图标可以是宿主内置名称。 */
function checkManifest(files) {
  const raw = files.get('orca-plugin.json')
  check(raw, '缺少 orca-plugin.json')
  let manifest
  try {
    manifest = JSON.parse(raw)
  } catch {
    throw new ReleaseError('orca-plugin.json 格式无效')
  }
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  check(manifest?.id === pkg.name, '插件标识与 package.json 不符')
  check(
    typeof pkg.version === 'string' && pkg.version && manifest.version === pkg.version,
    '插件版本与 package.json 不符',
  )
  check(files.has(manifest.main) && manifest.main.startsWith('src/'), '缺少插件 worker 入口')
  for (const group of ['panels', 'customEditors', 'newFiles']) {
    const items = manifest.contributes?.[group] ?? []
    check(Array.isArray(items), '插件贡献点格式无效')
    for (const item of items) {
      if (item.entry != null) {
        check(files.has(item.entry) && item.entry.endsWith('.html'), '缺少插件界面入口')
      }
      if (item.icon?.includes('/')) check(files.has(item.icon), '缺少插件图标')
    }
  }
  if (manifest.icon) check(files.has(manifest.icon), '缺少插件图标')
  return pkg.version
}

// 只匹配已赋值的凭据，变量引用、环境变量清理和运行时会话令牌均可保留。
const privacy = [
  ['个人路径', /(?:\/(?:Users|home)\/|[a-z]:[\\/]+Users[\\/]+)[\p{L}\p{N}_.-]+/iu],
  ['飞书账号标识', /\b(?:cli_[a-z\d]{12,}|(?:ou|on|oc)_[a-z\d]{16,})\b/i],
  ['邮箱地址', /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/i],
  ['凭据', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:Bearer|Basic)\s+[\w.+/=-]{8,}/i],
  ['凭据', /\b(?:gh[pousr]_|github_pat_|sk-|[tu]-)[\w-]{24,}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]+/],
  ['凭据', /(?:\b|_)(?:(?:app|client|api)[_-]?secret|(?:api|encrypt|private)[_-]?key|(?:access|refresh|verification)[_-]?token|secret|token|password|passwd|cookie)["']?\s*[:=]\s*["'`](?!\$\{)[^"'`\r\n]{4,}["'`]/i],
  ['凭据', /\b[A-Z0-9_]*(?:SECRET|PASSWORD|ACCESS_TOKEN|REFRESH_TOKEN|API_KEY)\s*=\s*[\w+/=-]{6,}(?=\s|$)/],
  ['飞书链接', /\b(?:feishu\.cn|larksuite\.com|larkoffice\.com|meegle\.com)\/[\w-]/i],
  ['外链', /\b(?:https?|wss?|ftps?):\/\/(?:[\w-]|\[[\da-f:]+\])|\bfile:\/\/|["'`(=]\s*\/\/[\w.-]+[./:]/i],
  ['调试地址', /\b(?:localhost|127\.0\.0\.1):\d+/i],
]

const codeRules = [
  // 宿主状态判断不携带样例。拦截演示服务的定义、调用以及样例数据。
  ['演示或测试代码', /\b(?:demoData|mockData|mockOrca|node:test)\b|\bdeskDemo\b(?:["']\])?\s*(?:=(?!=)|:|\()/i],
  ['网络调用', /\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/],
  // 放行本地服务的 fetch 方法声明和 service.fetch(...) 调用。
  ['网络调用', /(?<![\w$.])(?:(?:window|globalThis|self)\.)?fetch\s*\((?![\w$,\s]*\)\s*\{)/],
  ['外部资源', /\b(?:src|href|action|poster)\s*=\s*["'`]?\s*(?:[a-z][\w+.-]*:|\/\/)/i],
]

/** 先按包内路径查找，禁止取用宿主磁盘上的同名文件。 */
function checkReferences(path, text, files) {
  function local(value) {
    const target = value.trim().split(/[?#]/, 1)[0]
    if (!target) return
    check(
      !target.startsWith('/') && files.has(posix.join(posix.dirname(path), target)),
      `${path} 引用了包外或缺失的资源`,
    )
  }
  if (path.endsWith('.html')) {
    for (const m of text.matchAll(/\b(?:src|href|poster|action)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      local(m[1] ?? m[2] ?? m[3])
    }
  }
  if (/\.(css|html)$/.test(path)) {
    for (const m of text.matchAll(/(?:\burl\(\s*["']?|@import\s*["'])([^"')\s;]+)/gi)) local(m[1])
  }
  if (/\.(m?js|html)$/.test(path)) {
    for (const m of text.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["'`]([^"'`]+)["'`]/g)) {
      if (/^node:(?:https?2?|tls|net|dgram|dns|test)\b/.test(m[1])) {
        throw new ReleaseError(`${path} 引入网络或测试模块`)
      }
      if (!m[1].startsWith('node:')) local(m[1])
    }
  }
}

/** 从 PNG 的附加信息中检查明文，避免把压缩的像素字节误判为外链。 */
function pngMetadata(path, bytes) {
  const invalid = `${path} 不是完整 PNG`
  check(bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), invalid)
  const metadata = []
  let hasImage = false
  for (let i = 8; i + 12 <= bytes.length;) {
    const kind = bytes.toString('ascii', i + 4, i + 8)
    const end = i + 8 + bytes.readUInt32BE(i)
    check(end + 4 <= bytes.length && (i > 8 || kind === 'IHDR'), invalid)
    check(crc32(bytes.subarray(i + 4, end)) === bytes.readUInt32BE(end), invalid)
    if (kind === 'IEND') {
      check(hasImage && end === i + 8 && end + 4 === bytes.length, invalid)
      return metadata.join('\n')
    }
    if (kind === 'IDAT') hasImage = true
    if (/^[a-z]/.test(kind)) metadata.push(bytes.toString('utf8', i + 8, end))
    i = end + 4
  }
  throw new ReleaseError(invalid)
}

/** 只报相对位置和规则名，避免把扫描出的敏感值带进构建日志。 */
function checkContent(path, bytes, files) {
  const png = path.endsWith('.png')
  if (!png) check(isUtf8(bytes) && !bytes.includes(0), `${path} 不是 UTF-8 文本`)
  const code = /\.(?:m?js|html|css)$/.test(path)
  const source = png ? pngMetadata(path, bytes) : bytes.toString()
  // SVG 命名空间不会触发请求。保留对真实资源地址的检查。
  // 安装说明可指向公开仓库和官方工具。其余文本和全部执行文件仍逐项检查外链。
  const text = (path === 'README.md'
    ? source.replace(/https:\/\/github\.com\/(?:zhongfenguai\/feishu-desk(?:\.git)?|larksuite\/(?:meegle-cli|cli))(?=[\s)`])/g, '')
    : source)
    .replace(/\\\//g, '/')
    .replace(/\bxmlns(?::\w+)?\s*=\s*(["'])https?:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)\1/g, '')
  for (const [reason, rule] of code ? [...privacy, ...codeRules] : privacy) {
    const hit = rule.exec(text)
    if (hit) {
      const line = png ? '' : ' 第 ' + text.slice(0, hit.index).split('\n').length + ' 行'
      throw new ReleaseError(`${path}${line} 检出${reason}`)
    }
  }
  if (code) checkReferences(path, text, files)
}

/** 发布包由 zip 生成。只读取普通单卷 ZIP，按目录中的实际文件大小限制解压。 */
function checkZip(zipPath, files, dirs) {
  check(lstatSync(zipPath, { throwIfNoEntry: false })?.isFile(), 'ZIP 必须是普通文件，不能是软链')
  const zip = readFileSync(zipPath)
  const u16 = (i) => zip.readUInt16LE(i)
  const u32 = (i) => zip.readUInt32LE(i)
  const invalid = 'ZIP 格式无效或已损坏'
  const end = zip.lastIndexOf(Buffer.from('504b0506', 'hex'))
  check(end >= 0 && end + 22 + u16(end + 20) === zip.length, invalid)
  const count = u16(end + 10)
  const start = u32(end + 16)
  check(u32(end + 4) === 0 && u16(end + 8) === count && start + u32(end + 12) === end, invalid)

  const seen = new Set()
  const ranges = []
  let cursor = start
  for (let i = 0; i < count; i++) {
    check(u32(cursor) === 0x02014b50, invalid)
    const flags = u16(cursor + 8)
    const method = u16(cursor + 10)
    const size = u32(cursor + 20)
    const length = u16(cursor + 28)
    const name = zip.subarray(cursor + 46, cursor + 46 + length)
    const path = name.toString()
    const kind = u32(cursor + 38) >>> 28
    const local = u32(cursor + 42)
    const dir = dirs.has(path)
    check(isUtf8(name) && (dir || files.has(path)), 'ZIP 含目录之外的路径')
    check(!seen.has(path), 'ZIP 含重复路径')
    seen.add(path)
    check(kind === 0 || kind === (dir ? 4 : 8), 'ZIP 含软链或特殊文件')
    check(!(flags & 1) && (method === 0 || method === 8), 'ZIP 加密或压缩方式不受支持')

    // 解压工具可能采用本地文件头中的路径，须与中央目录逐字节一致。
    check(u32(local) === 0x04034b50 && flags === u16(local + 6) && method === u16(local + 8), invalid)
    check(
      length === u16(local + 26) && name.equals(zip.subarray(local + 30, local + 30 + length)),
      'ZIP 文件头路径不一致',
    )
    // 流式生成时第 3 位标志表示校验值和长度写在文件数据之后。
    if (!(flags & 8)) {
      check(u32(local + 14) === u32(cursor + 16) && u32(local + 18) === size, invalid)
      check(u32(local + 22) === u32(cursor + 24), invalid)
    }
    const data = local + 30 + length + u16(local + 28)
    check(data + size <= start, invalid)
    const expected = dir ? Buffer.alloc(0) : files.get(path)
    const mismatch = `ZIP 与目录文件字节不符（${path}）`
    check(expected.length === u32(cursor + 24), mismatch)
    const raw = zip.subarray(data, data + size)
    const actual = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: expected.length || 1 })
    check(actual.equals(expected), mismatch)
    check(crc32(actual) === u32(cursor + 16), invalid)
    let next = data + size
    if (flags & 8) {
      // 数据描述符可带签名，后面依次是 CRC、压缩长度和原始长度。
      if (u32(next) === 0x08074b50) next += 4
      check(zip.subarray(next, next + 12).equals(zip.subarray(cursor + 16, cursor + 28)), invalid)
      next += 12
    }
    ranges.push([local, next])
    cursor += 46 + length + u16(cursor + 30) + u16(cursor + 32)
  }
  check(cursor === end, invalid)
  // 中央目录顺序可以不同，但本地记录必须完整覆盖数据区，不能夹带未登记的文件。
  let offset = 0
  for (const [from, to] of ranges.sort((a, b) => a[0] - b[0])) {
    check(from === offset, invalid)
    offset = to
  }
  check(offset === start, invalid)
  for (const path of files.keys()) check(seen.has(path), `ZIP 缺少 ${path}`)
}

try {
  const [root, zip, ...extra] = process.argv.slice(2)
  check(root && !extra.length && zip !== '', '用法 node scripts/verify-release.mjs dist/plugin [dist/feishu-desk.zip]')
  const { files, dirs } = readPlugin(resolve(root))
  const version = checkManifest(files)
  for (const [path, bytes] of files) checkContent(path, bytes, files)
  if (zip) checkZip(resolve(zip), files, dirs)
  console.log(`发布检查通过 · v${version} · ${files.size} 个文件` + (zip ? ' · ZIP 路径与字节一致' : ''))
} catch (error) {
  // 系统错误可能包含本机绝对路径，JSON 解析错误可能回显原文。
  const reason = error instanceof ReleaseError ? error.message : '请检查文件可读性和 ZIP 完整性'
  console.error('发布检查失败 · ' + reason)
  process.exitCode = 1
}
