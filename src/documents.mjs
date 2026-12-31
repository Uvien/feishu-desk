const CONTENT_LIMIT = 100_000
const DIFF_LINES = 20
const DIFF_WIDTH = 300

/** 先检查原始路径，避免 URL 归一化把反斜杠、凭据或路径穿越变成合法地址。 */
function documentLink(value) {
  if (typeof value !== 'string' || value.length > 8192) return null
  const match =
    /^https:\/\/([a-z0-9.-]+)\/(docx|wiki|sheets)\/([a-z0-9_-]{1,128})\/?(?:[?#][^\s\\<>"'\x00-\x1f]*)?$/i.exec(
      value,
    )
  if (!match) return null
  const host = match[1].toLowerCase()
  if (host.length > 253 || !/(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/.test(host)) return null
  if (!host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null
  const kind = match[2].toLowerCase()
  let url = `https://${host}/${kind}/${match[3]}`
  // 表格按工作表定位，分享来源等无关参数不参与去重。
  if (kind === 'sheets') {
    const sheet = new URL(value).searchParams.get('sheet')
    if (/^[a-zA-Z0-9_-]{1,128}$/.test(sheet ?? '')) url += '?sheet=' + sheet
  }
  return { url, kind }
}

function decodeEntities(text) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (raw, key) => {
    if (key[0] !== '#') return entities[key]
    const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1))
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw
  })
}

function plainTitle(text) {
  return decodeEntities(text.replace(/<[^<>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 256)
}

/** 保留首次出现的顺序，后续同文档的具名链接可补全标题。 */
export function extractDocuments(description) {
  const links = new Map()
  const seen = new WeakSet()

  function add(value, label) {
    const link = documentLink(value)
    if (!link) return
    const title = typeof label === 'string' && !/^https?:\/\//i.test(label) ? plainTitle(label) : ''
    if (!links.has(link.url) || (!links.get(link.url).title && title)) {
      links.set(link.url, { ...link, title })
    }
  }

  // 富文本既可能是 JSON 节点，也可能被序列化进描述字段。
  function visit(value, depth = 0, label = '') {
    if (depth > 32 || !value) return
    if (typeof value === 'object') {
      if (seen.has(value)) return
      seen.add(value)
      const name = value.title ?? value.text ?? value.label ?? value.name ?? value.insert ?? label
      const target = value.url ?? value.href ?? value.link
      for (const [key, child] of Object.entries(value)) {
        // 链接的展示文本可能伪装成另一个地址，只校验实际跳转目标。
        if (typeof target === 'string' && ['title', 'text', 'name', 'label'].includes(key)) continue
        if (['url', 'href', 'link'].includes(key) && typeof child === 'string') add(child, name)
        else visit(child, depth + 1, name)
      }
      return
    }
    if (typeof value !== 'string') return
    if (/^\s*[\[{]/.test(value)) {
      let node
      try {
        node = JSON.parse(value)
      } catch {
        /* Markdown 也可能以方括号开头。 */
      }
      if (node) return visit(node, depth + 1)
    }
    const text = value
      .replaceAll('\\/', '/')
      .replace(
        /<a\b[^<>]*?\shref\s*=\s*["']([^"'<>]+)["'][^<>]*>([\s\S]{0,1024}?)<\/a>/gi,
        (_, url, caption) => `[${plainTitle(caption).replaceAll(']', '')}](${url})`,
      )
      .replace(/<(?:link|doc|mention|bookmark)\b[^<>]*>/gi, (tag) => {
        const url = tag.match(/\b(?:href|url)=["']([^"']+)["']/i)?.[1]
        const title = tag.match(/\b(?:name|title|text)=["']([^"']+)["']/i)?.[1] ?? ''
        return url ? `[${title}](${url})` : tag
      })
    const pattern =
      /!?\[([^\]\n]{0,256})\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^"']*["'])?\s*\)|(?<![a-z0-9_./@+-])https?:\/\/[^\s<>"'`*()\[\]{}|,;，。；、！？：（）【】《》「」“”‘’\u200b-\u200d]+/gi
    for (const match of text.matchAll(pattern)) {
      if (match[2]) {
        if (!match[0].startsWith('!')) add(match[2], match[1])
      } else {
        // 富文本导出也会使用 <链接|标题> 或 [标题|链接]。
        const tail = text.slice(match.index + match[0].length, match.index + match[0].length + 258)
        const head = text.slice(Math.max(0, match.index - 258), match.index)
        const caption = tail.match(/^\|([^<>|\]\n]+)[>\]]/)?.[1] ?? head.match(/[<\[]([^<>|\[\n]+)\|$/)?.[1]
        add(match[0].replace(/[.,;:!?]+$/, ''), caption)
      }
    }
  }

  visit(description)
  return [...links.values()]
}

/** Markdown 导出仍会夹带 DocxXML。只转换可读内容，不追踪素材地址或外部表格。 */
function renderContent(raw) {
  let mediaCount = 0
  const unexpanded = {}
  let hasTable = false
  let inRow = false
  let inPre = false
  let player = ''
  const lists = []
  const media = {
    img: '图片',
    image: '图片',
    whiteboard: '画板',
    board: '画板',
    source: '附件',
    file: '附件',
    attachment: '附件',
    video: '视频',
    audio: '音频',
    sheet: '嵌入表格',
    sheets: '嵌入表格',
    bitable: '嵌入表格',
    base_ref: '嵌入表格',
  }
  const styles = { b: '**', strong: '**', em: '*', i: '*', del: '~~', code: '`' }

  function placeholder(type) {
    unexpanded[type] = (unexpanded[type] ?? 0) + 1
    // 嵌入表格独立计数，避免改变派发和资料列表中媒体数的含义。
    if (type === '嵌入表格') return '【嵌入表格未展开，需在原文查看】'
    mediaCount++
    return '【' + type + '未展开】'
  }

  function renderTag(rawTag, close, name) {
    const tag = name.toLowerCase()
    if (inPre && tag !== 'pre') return tag === 'code' ? '' : rawTag
    // 播放器的多个候选源属于同一段音视频。
    if (tag === 'video' || tag === 'audio') player = close || rawTag.endsWith('/>') ? '' : tag
    if (player && tag === 'source') return ''
    if (Object.hasOwn(media, tag)) return close ? '' : placeholder(media[tag])
    if (tag === 'cite' && !close) {
      const type = rawTag.match(/\sfile[-_]type\s*=\s*["']([\w-]+)["']/i)?.[1].toLowerCase()
      if (Object.hasOwn(media, type)) return placeholder(media[type])
      if (type || /\s(?:href|url|token)\s*=/i.test(rawTag)) return '〔链接〕'
    }
    if ((tag === 'a' || tag === 'link') && /\s(?:href|url)\s*=/i.test(rawTag)) return '〔链接〕'
    if (tag === 'table') hasTable = true
    if (tag === 'tr') {
      inRow = !close
      return close ? '\n' : '\n| '
    }
    if (tag === 'td' || tag === 'th') return close ? ' | ' : ''
    if (tag === 'p') return inRow ? (close ? ' ' : '') : close ? '\n' : ''
    if (tag === 'title') return close ? '\n\n' : '# '
    if (/^h[1-9]$/.test(tag)) return close ? '\n' : '\n' + '#'.repeat(Math.min(6, Number(tag[1]))) + ' '
    if (tag === 'ol' || tag === 'ul') {
      if (close) lists.pop()
      else lists.push(tag)
      return '\n'
    }
    if (tag === 'li') return close ? '\n' : lists.at(-1) === 'ol' ? '1. ' : '- '
    if (tag === 'checkbox') return close ? '\n' : /\bdone=["']true["']/.test(rawTag) ? '- [x] ' : '- [ ] '
    if (tag === 'pre') {
      inPre = !close
      return '\n```\n'
    }
    if (Object.hasOwn(styles, tag)) return styles[tag]
    if (tag === 'blockquote' || tag === 'callout') return close ? '\n' : '\n> '
    if (tag === 'br') return '\n'
    if (tag === 'hr') return '\n---\n'
    return ''
  }

  const xml =
    /^\s*(?:<\?xml[^>]*>\s*)?<(?:title|fragment|excerpt|document|p|h\d|ul|ol|table|grid|callout|pre)\b/i.test(raw)
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '')
    .replace(/^\s*<\?xml[^>]*>/i, '')
  // 代码围栏中的示例标签应保持原样，不能计作素材。
  let fence = ''
  const lines = text.split('\n').map((line) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if (fence || (marker && !inPre)) {
      if (!fence) fence = marker
      else if (marker?.startsWith(fence) && line.trim() === marker) fence = ''
      return line
    }
    if (!inPre && /^\s*\[[^\[\]]+\]:\s*<?https?:\/\//i.test(line)) return ''
    if (!inPre && /^\s*(?:\|\s*)?(?::?-{3,}:?\s*\|\s*)+(?::?-{3,}:?)?\s*$/.test(line)) hasTable = true
    const converted = line.replace(
      /`[^`\n]+`|<!--.*?-->|(?<!\\)!?\[[^\[\]\n]*\](?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]\n]*\])|(?<!\\)<(\/?)([a-z][\w-]*)(?:\s[^<>]*?)?\/?>|<https?:\/\/[^<>|\s]+\|([^<>]*)>|\[([^\[\]|]+)\|https?:\/\/[^\[\]]+\]|<?https?:\/\/[^\s<>"'|，。；、！？（）【】]+>?/gi,
      (raw, close, name, suffix, prefix) => {
        if (name) return renderTag(raw, close, name)
        if (inPre || raw.startsWith('`')) return raw
        if (raw.startsWith('<!--')) return ''
        if (raw.startsWith('!')) return placeholder('图片')
        // 保留链接标签的上下文，目标地址及其指向的内容都不作为正文。
        const label = suffix ?? prefix ?? (raw.startsWith('[') ? raw.slice(1, raw.indexOf(']')).trim() : '')
        return '〔链接〕' + (/^https?:\/\//i.test(label) ? '' : label)
      },
    )
    return xml ? decodeEntities(converted) : converted
  })
  let content = lines.join('\n').replace(/^\n+/, '').trimEnd()
  if (xml) content = content.replace(/\n{3,}/g, '\n\n')
  if (hasTable) content += '\n\n> 表格仅保留可读文本，合并单元格和布局请查看原文。'
  return { content, mediaCount, unexpanded }
}

export function createDocuments(run) {
  return {
    async fetch(url) {
      const link = documentLink(url)
      if (!link || link.kind === 'sheets') throw new Error('仅支持可信的飞书云文档链接')
      let result
      try {
        result = await run('lark-cli', [
          'docs',
          '+fetch',
          '--as',
          'user',
          '--doc',
          link.url,
          '--doc-format',
          'markdown',
          '--format',
          'json',
        ])
      } catch {
        // CLI 错误可能带完整命令行、授权链接或响应正文。
        throw new Error('飞书文档读取失败，请检查 CLI 和文档访问权限')
      }
      const data = result?.data ?? result
      const doc = data?.document ?? data
      const raw = doc?.content ?? doc?.markdown ?? data?.content ?? data?.markdown
      if (
        result?.ok === false ||
        (result?.code != null && Number(result.code) !== 0) ||
        typeof raw !== 'string'
      ) {
        throw new Error('飞书文档读取失败或返回格式异常')
      }
      const revision = doc.revision_id ?? doc.revision ?? data.revision_id ?? data.revision ?? ''
      const { content, mediaCount, unexpanded } = renderContent(raw)
      const name = doc.title || data.title || content.match(/^#[ \t]+([^\n]+)/m)?.[1] || ''
      const truncated =
        content.length > CONTENT_LIMIT ||
        /^\s*(?:<\?xml[^>]*>\s*)?<(?:fragment|excerpt)\b/i.test(raw) ||
        [doc, data, result].some((item) => item.truncated === true || item.has_more === true)
      // 避免截断边界留下半个占位提示。
      let preview = content.slice(0, CONTENT_LIMIT).replace(/[\uD800-\uDBFF]$/, '')
      if (content.length > CONTENT_LIMIT) {
        const start = preview.lastIndexOf('【')
        if (
          start >= 0 &&
          !preview.includes('】', start) &&
          /^【(?:图片|附件|画板|视频|音频|嵌入表格)未展开(?:，需在原文查看)?】/.test(content.slice(start))
        ) {
          preview = preview.slice(0, start)
        }
      }
      return {
        url: link.url,
        title: typeof name === 'string' ? plainTitle(name) : '',
        revision: String(revision),
        content: preview,
        truncated,
        mediaCount,
        ...(Object.keys(unexpanded).length ? { unexpanded } : {}),
      }
    },
  }
}

/** 按编辑距离逐层匹配相同行。只搜索展示预算内的路径，避免整篇文档的平方级矩阵。 */
export function diffText(before, after) {
  const lines = (text) => (text === '' ? [] : text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n'))
  const a = lines(before)
  const b = lines(after)
  let frontier = new Map([[0, { x: 0, y: 0, added: [], removed: [] }]])
  let best

  for (let edits = 0; edits <= 2 * DIFF_LINES; edits++) {
    const next = new Map()
    for (const path of frontier.values()) {
      while (path.x < a.length && path.y < b.length && a[path.x] === b[path.y]) {
        path.x++
        path.y++
      }
      const { x, y, added, removed } = path
      // 预算耗尽时优先展示走得最远且增删较均衡的前缀。
      if (
        !best ||
        x + y > best.x + best.y ||
        (x + y === best.x + best.y && Math.abs(x - y) < Math.abs(best.x - best.y))
      )
        best = path
      if (x === a.length && y === b.length) break
      // 同一条对角线只保留前进最远的路径，删除和插入分别向两侧移动。
      const diagonal = x - y
      if (x < a.length && (next.get(diagonal + 1)?.x ?? -1) < x + 1) {
        next.set(diagonal + 1, { x: x + 1, y, added, removed: [...removed, a[x]] })
      }
      if (y < b.length && (next.get(diagonal - 1)?.x ?? -1) < x) {
        next.set(diagonal - 1, { x, y: y + 1, added: [...added, b[y]], removed })
      }
    }
    if (best.x === a.length && best.y === b.length) break
    frontier = next
  }

  const { added, removed } = best
  const limit = (values) =>
    values.slice(0, DIFF_LINES).map((line) => line.slice(0, DIFF_WIDTH).replace(/[\uD800-\uDBFF]$/, ''))
  const truncated =
    best.x < a.length ||
    best.y < b.length ||
    added.length > DIFF_LINES ||
    removed.length > DIFF_LINES ||
    [...added, ...removed].some((line) => line.length > DIFF_WIDTH)
  return { added: limit(added), removed: limit(removed), truncated }
}
