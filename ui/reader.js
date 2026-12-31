;(() => {
  'use strict'

  const MAX_TEXT = 100_000
  const MAX_LINES = 6000
  const MAX_CELLS = 6000
  const HEADING = /^#{1,6}(?=[ \t])/
  const ITEM = /^([ \t]*)(?:[-+*]|(\d{1,9})[.)])[ \t]+(.*)$/
  const RULE = /^(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  const escape = (text) => text.replace(/[&<>"']/g, (ch) => entities[ch])
  const clip = (text, size) => text.slice(0, size).replace(/[\uD800-\uDBFF]$/, '')
  const caption = (v) => (typeof v === 'string' || Number.isFinite(v) ? clip(String(v), 300).trim() : '')

  /** 括号按深度配对，缺少右括号时停止扫描，避免残缺链接反复遍历整行。 */
  function linkText(text, target) {
    const link = /!?\[((?:[^\[\]]|\[[^\[\]]*\])*)\](?:\(|\[[^\[\]]*\])/g
    const parts = []
    let last = 0
    for (let match; (match = link.exec(text));) {
      let url
      if (match[0].endsWith('(')) {
        const start = link.lastIndex
        let depth = 1
        while (depth && link.lastIndex < text.length) {
          const ch = text[link.lastIndex++]
          if (ch === '\\') link.lastIndex++
          else if (ch === '(') depth++
          else if (ch === ')') depth--
        }
        if (depth) break
        url = text.slice(start, link.lastIndex - 1).trim()
          .replace(/\s+["'][^"']*["']$/, '').replace(/^<(.+)>$/, '$1')
      }
      const name = match[1].trim()
      const image = match[0].startsWith('!')
      const fallback = image ? '〔图片〕' : '〔文档链接〕'
      const plain = name && !/^https?:\/\//i.test(name) ? name : fallback
      parts.push(text.slice(last, match.index), url && target ? target(url, name, image) : plain)
      last = link.lastIndex
    }
    return parts.join('') + text.slice(last)
  }

  function labels(text, target) {
    let value = text
      .replace(/<!--[^<>]*-->/g, '')
      .replace(/<a\b[^<>]*?\shref\s*=\s*["']([^"'<>]+)["'][^<>]*>([^<>]*)<\/a>/gi,
        (_, url, label) => target ? target(url.replaceAll('&amp;', '&'), label) : label)
      .replace(/<\/?a(?:\s[^<>]*)?>/gi, '')
      .replace(/<(https?:\/\/[^<>|\s]+)\|([^<>]*)>|\[([^\[\]|]+)\|(https?:\/\/[^\[\]]+)\]/gi,
        (_, a, b, c, d) => target ? target(a || d, b || c) : b || c)
    if (value.includes(']')) value = linkText(linkText(value, target), target)
    if (!target) return value.replace(/<?https?:\/\/[^\s<>"'，。；、！？（）【】]+>?/gi, '〔文档链接〕')
    return value.replace(/https?:\/\/[^\s<>"'，。；、！？（）【】\0]+/gi, raw => {
      // 句尾右括号不属于地址，路径自身成对的括号仍需保留。
      let url = raw.replace(/[.,;:!?*]+$/, '')
      const extra = (url.match(/\)/g)?.length || 0) - (url.match(/\(/g)?.length || 0)
      const closing = url.match(/\)+$/)?.[0].length || 0
      if (extra > 0 && closing) url = url.slice(0, -Math.min(extra, closing))
      return target(url, url) + raw.slice(url.length)
    })
  }

  /** 代码和链接先占位，避免 Markdown 标记改变 URL 或再次解析生成的控件。 */
  function formatInline(text, links) {
    const snippets = []
    const slot = (html, text) => '\0' + (snippets.push({ html, text }) - 1) + '\0'
    const raw = text.replaceAll('\0', '\uFFFD').replace(/`([^`\n]+)`/g, (_, value) =>
      slot('<code>' + escape(value) + '</code>', value))

    function target(url, name, image = false) {
      // 外层链接包着图片时优先保留图片操作，避免嵌套按钮。
      if (name.includes('![')) return name
      const label = name.replace(/\0(\d+)\0/g, (_, i) => snippets[i].text)
      const parsed = url.length <= 8192 && /^https:\/\/[^/?#]/i.test(url) &&
        !/[\s\\\x00-\x1f<>"']/.test(url) && URL.parse(url)
      if (!parsed || parsed.username || parsed.password) {
        const plain = label || (image ? '〔图片〕' : url)
        return slot(escape(plain), plain)
      }
      const index = links.targets.push(url) - 1
      const preview = links.images.has(url)
      const title = preview ? '查看项目图片' : '打开 ' + parsed.host
      const caption = preview ? '查看图片' + (label && label !== url ? ' · ' + label : '')
        : image ? '打开图片 · ' + parsed.host : label || url
      return slot(`<button type="button" class="desc-link${preview ? ' desc-image' : ''}" data-do="description-link" data-index="${index}" title="${escape(title)}">${escape(caption)}</button>`, caption)
    }
    const formatted = escape(labels(raw, links && target)).replace(
      /\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|\*(?![\s*])([^*\n]*[^\s*])\*/g,
      (_, stars, under, del, em) => {
        if (em) return '<em>' + em + '</em>'
        if (del) return '<del>' + del + '</del>'
        return '<strong>' + (stars || under) + '</strong>'
      },
    )
    return formatted
      .replace(
        /【(图片|附件|画板|视频|音频|嵌入表格)未展开(?:，需在原文查看)?】/g,
        '<span class="reader-missing">$1未展开</span>',
      )
      .replace(/\0(\d+)\0/g, (_, i) => snippets[i].html)
  }

  /** 使用缩进栈处理混排列表，限制极端缩进带来的 DOM 深度。 */
  function list(lines, from, html, inline) {
    const stack = []
    const close = () => html.push('</li></' + stack.pop().tag + '>')
    let i = from
    for (; i < lines.length; i++) {
      const item = lines[i].match(ITEM)
      if (!item || RULE.test(lines[i].trim())) break
      const [, space, number, value] = item
      const depth = Math.min(12, space.replaceAll('\t', '    ').length)
      const tag = number ? 'ol' : 'ul'
      while (stack.length && stack.at(-1).depth > depth) close()
      if (stack.at(-1)?.depth === depth && stack.at(-1).tag !== tag) close()
      if (stack.at(-1)?.depth === depth) html.push('</li>')
      else {
        stack.push({ depth, tag })
        const start = number && number !== '1' ? ' start="' + number + '"' : ''
        html.push('<' + tag + start + '>')
      }
      const task = value.match(/^\[([ xX])\](?:\s+|$)/)
      if (task) {
        const checked = task[1] === ' ' ? '' : ' checked'
        html.push(
          '<li class="reader-task"><input type="checkbox" disabled' + checked + '>',
          inline(value.slice(task[0].length)),
        )
      } else html.push('<li>', inline(value))
    }
    while (stack.length) close()
    return i
  }

  function cells(line) {
    return line
      .trim()
      .replace(/^\||(?<!\\)\|$/g, '')
      .split(/(?<!\\)\|/, 33)
      .map((cell) => cell.trim().replaceAll('\\|', '|'))
  }

  /** 兼容带分隔行的 Markdown 表格和导出后没有表头的连续竖线行。 */
  function table(lines, from, html, budget, inline) {
    const first = cells(lines[from])
    const second = cells(lines[from + 1])
    if (first.length > 32 || first.length !== second.length) return from
    const header = second.every((cell) => /^:?-{3,}:?$/.test(cell))
    if (!header && ![lines[from], lines[from + 1]].every((s) => /^\|.*\|$/.test(s.trim()))) return from
    const row = (values, tag) => {
      budget.cells -= values.length
      html.push('<tr>')
      for (const value of values) html.push('<' + tag + '>', inline(value), '</' + tag + '>')
      html.push('</tr>')
    }
    if (budget.cells < first.length) {
      budget.truncated = true
      return lines.length
    }
    html.push('<div class="reader-table"><table>')
    let i = from
    if (header) {
      html.push('<thead>')
      row(first, 'th')
      html.push('</thead>')
      i += 2
    }
    html.push('<tbody>')
    while (i < lines.length && lines[i].includes('|')) {
      const values = cells(lines[i])
      if (values.length !== first.length) break
      if (budget.cells < values.length) {
        budget.truncated = true
        i = lines.length
        break
      }
      row(values, 'td')
      i++
    }
    html.push('</tbody></table></div>')
    return i
  }

  /** 先限制输入规模，再逐块生成排版。预览标题由弹层承载，详情保留全部标题。 */
  function markup(text, { title = '', partial = false, summary = '', links } = {}) {
    const inline = value => formatInline(value, links)
    const source = typeof text === 'string' ? text : ''
    const lines = clip(source, MAX_TEXT)
      .replace(/^\uFEFF/, '')
      .split(/\r\n?|[\n\u2028\u2029]/, MAX_LINES + 1)
    const budget = {
      cells: MAX_CELLS,
      truncated: partial || source.length > MAX_TEXT || lines.length > MAX_LINES,
    }
    if (lines.length > MAX_LINES) lines.length = MAX_LINES
    const html = []
    let i = 0
    let lastText = -2
    while (i < lines.length) {
      const line = lines[i].trim()
      if (!line || /^\[[^\[\]]+\]:\s*<?https?:\/\//i.test(line)) {
        i++
        continue
      }
      const fence = line.match(/^(`{3,}|~{3,})/)
      const heading = line.match(HEADING)
      if (fence) {
        const start = ++i
        while (i < lines.length) {
          const end = lines[i].trim()
          if (end.startsWith(fence[0]) && /^(`+|~+)$/.test(end)) break
          i++
        }
        html.push('<pre><code>', escape(lines.slice(start, i).join('\n')), '</code></pre>')
        i++
      } else if (heading) {
        const level = heading[0].length
        const name = line.slice(level).trim().replace(/\s#+$/, '')
        if (html.length || name !== title) html.push('<h' + level + '>', inline(name), '</h' + level + '>')
        i++
      } else if (RULE.test(line)) {
        html.push('<hr>')
        i++
      } else if (ITEM.test(lines[i])) {
        i = list(lines, i, html, inline)
      } else if (line.startsWith('>')) {
        const quote = []
        while (i < lines.length && /^\s*>/.test(lines[i]))
          quote.push(inline(lines[i++].replace(/^\s*> ?/, '')))
        html.push('<blockquote>', quote.join('<br>'), '</blockquote>')
      } else {
        if (line.includes('|') && lines[i + 1]?.includes('|')) {
          const next = table(lines, i, html, budget, inline)
          if (next > i) {
            i = next
            continue
          }
        }
        const value = inline(line)
        if (value) {
          if (lastText === i - 1) html[html.length - 1] = '<br>'
          else html.push('<p>')
          html.push(value, '</p>')
          lastText = i
        }
        i++
      }
    }
    if (!html.length) html.push('<div class="hint">没有可读正文。</div>')
    const warnings = [budget.truncated && '内容已截断', summary].filter(Boolean)
    const note = warnings.length
      ? '<div class="reader-note">' + escape(warnings.join('。')) + '。请查看原文核对。</div>'
      : ''
    if (budget.truncated && title && source.trim())
      html.push('<div class="reader-note">预览到此为止，点击下方「查看原文」继续阅读。</div>')
    return '<div class="prose">' + note + html.join('') + '</div>'
  }

  const chevron =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>'

  function comparison(diff, revision, esc) {
    if (!diff) return ''
    const previous = caption(diff.previous)
    const title = previous
      ? '版本 ' + previous + (revision ? ' → ' + revision : ' 与当前版本')
      : '与上次读取相比'
    let partial = Boolean(diff.truncated)
    const rows = []
    const counts = []
    for (const [items, kind, sign, name] of [
      [diff.removed, 'del', '−', '删除'],
      [diff.added, 'add', '+', '新增'],
    ]) {
      if (!Array.isArray(items)) {
        partial = true
        continue
      }
      const lines = items.slice(0, 40).filter((line) => typeof line === 'string')
      if (lines.length !== items.length) partial = true
      if (!lines.length) continue
      counts.push(
        `<span class="reader-${kind}" aria-label="${name} ${lines.length} 行">${sign}${lines.length}</span>`,
      )
      for (const text of lines) {
        if (text.length > 512) partial = true
        const value = esc(labels(clip(text, 512))) || '<small>空行</small>'
        rows.push(`<div class="${kind}"><b aria-hidden="true">${sign}</b><span>${value}</span></div>`)
      }
    }
    const note = partial ? '<div class="reader-note">仅显示部分差异，请查看原文核对。</div>' : ''
    if (!rows.length) {
      return `<div class="reader-unchanged"><span>${esc(title)}</span>${note || '正文没有变化'}</div>`
    }
    return `<details class="reader-changes" open>
      <summary><span class="grow">${esc(title)}</span>${counts.join('')}${chevron}</summary>
      <div class="diff">${rows.join('')}</div>${note}
    </details>`
  }

  /** 在块之间插入换行，既能跨粗体查找，又不会把相邻段落或单元格拼成一次命中。 */
  function searchIndex(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    const nodes = []
    let text = ''
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === 1) {
        if (!node.matches('strong,em,del,code')) text += '\n'
      } else if (!node.parentElement.matches('.reader-note,.reader-missing,.hint')) {
        nodes.push({ node, offset: text.length })
        text += node.data
      }
    }
    return { nodes, text }
  }

  // 密集命中时只挂载当前一批标记，匹配总数和跳转范围仍覆盖全文。
  const PAGE_SIZE = 200

  /** 按原始文本节点拆分命中，撤销时复位同一节点，无需重解析 HTML。 */
  function highlight(nodes, hits, first, length) {
    const marks = new Map()
    const undo = []
    const end = Math.min(first + PAGE_SIZE, hits.length)
    let i = first
    for (const { node, offset } of nodes) {
      if (i >= end) break
      const limit = offset + node.length
      if (hits[i] >= limit) continue
      const span = document.createElement('span')
      let cursor = 0
      while (i < end && hits[i] < limit) {
        const start = Math.max(0, hits[i] - offset)
        const stop = Math.min(node.length, hits[i] + length - offset)
        const mark = document.createElement('mark')
        mark.textContent = node.data.slice(start, stop)
        span.append(node.data.slice(cursor, start), mark)
        if (!marks.has(i)) marks.set(i, [])
        marks.get(i).push(mark)
        cursor = stop
        if (hits[i] + length > limit) break
        i++
      }
      span.append(node.data.slice(cursor))
      node.replaceWith(span)
      undo.push(() => span.replaceWith(node))
    }
    return { marks, clear: () => undo.forEach((restore) => restore()) }
  }

  function bindSearch(scroll) {
    const input = scroll.querySelector('.reader-search input')
    const status = scroll.querySelector('.reader-status')
    const prev = scroll.querySelector('.reader-prev')
    const next = scroll.querySelector('.reader-next')
    const clear = scroll.querySelector('.reader-clear')
    let index, page
    let current = 0
    let hits = []
    let query = ''

    function jump(step) {
      if (!hits.length) return
      page?.marks.get(current).forEach((mark) => mark.classList.remove('current'))
      current = (current + step + hits.length) % hits.length
      if (!page?.marks.has(current)) {
        page?.clear()
        page = highlight(index.nodes, hits, current - (current % PAGE_SIZE), query.length)
      }
      const active = page.marks.get(current)
      active.forEach((mark) => mark.classList.add('current'))
      status.textContent = current + 1 + '/' + hits.length
      active[0].scrollIntoView({ block: 'center', inline: 'nearest' })
    }

    function search() {
      clear.hidden = !input.value
      const value = input.value.trim()
      if (value === query) return
      query = value
      page?.clear()
      page = null
      current = 0
      hits = []
      if (query) {
        index ??= searchIndex(scroll.querySelector('.copy .prose'))
        const pattern = new RegExp(query.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'giu')
        for (const match of index.text.matchAll(pattern)) hits.push(match.index)
      }
      status.textContent = query && !hits.length ? '无匹配' : ''
      prev.hidden = next.hidden = hits.length < 2
      jump(0)
    }

    input.oninput = (event) => {
      if (!event.isComposing) search()
    }
    input.oncompositionend = search
    input.onkeydown = (event) => {
      if (event.isComposing) return
      if (event.key === 'Enter') {
        event.preventDefault()
        jump(event.shiftKey ? -1 : 1)
      } else if (event.key === 'Escape' && input.value) {
        event.preventDefault()
        event.stopPropagation()
        clear.click()
      }
    }
    clear.onclick = () => {
      input.value = ''
      search()
      input.focus()
    }
    prev.onclick = () => jump(-1)
    next.onclick = () => jump(1)
  }

  /** 弹层由宿主复用，快捷键只查询当前阅读器，不持有旧文档。 */
  function shortcut(event) {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f' || event.isComposing) return
    const input = event.currentTarget.querySelector('.reader-search input')
    if (input) {
      event.preventDefault()
      input.focus({ preventScroll: true })
      input.select()
    }
  }

  function bindOutline(scroll) {
    const select = scroll.querySelector('.reader-outline select')
    const paper = scroll.querySelector('.copy')
    const headings = [...paper.querySelectorAll('h1,h2,h3,h4,h5,h6')]
    const items = [paper, ...headings]
    const base = headings.reduce((level, h) => Math.min(level, Number(h.tagName[1])), 6)
    const options = document.createDocumentFragment()
    items.forEach((item, i) => {
      const indent = i ? '　'.repeat(Number(item.tagName[1]) - base) : ''
      const name = i ? clip(item.textContent, 90) : '正文开头'
      options.append(new Option(indent + name, String(i)))
    })
    select.append(options)
    select.onchange = () => {
      if (select.value === 'top') scroll.scrollTop = 0
      else items[Number(select.value)]?.scrollIntoView({ block: 'start', inline: 'nearest' })
      select.selectedIndex = 0
    }
    const progress = scroll.querySelector('.reader-progress')
    const update = () => {
      const range = scroll.scrollHeight - scroll.clientHeight
      const value = range > 0 ? Math.min(1, Math.max(0, scroll.scrollTop / range)) : 0
      progress.style.transform = 'scaleX(' + value + ')'
    }
    scroll.onscroll = update
    scroll.querySelector('.reader-changes')?.addEventListener('toggle', update)
    scroll.scrollTop = 0
  }

  function render({ doc, label, index, checked, modal, icon, esc = escape, selected, reset, onSelection }) {
    const title = caption(doc?.title) || caption(label) || '文档预览'
    const revision = caption(doc?.revision)
    const info = [revision ? '版本 ' + revision : '版本未知']
    const counts = []
    for (const type of ['图片', '附件', '嵌入表格', '画板', '视频', '音频']) {
      const count = doc?.unexpanded?.[type]
      if (Number.isSafeInteger(count) && count > 0) counts.push(type + ' ' + count + ' 处')
    }
    const summary = counts.length ? counts.join('、') + '未展开' : ''
    if (!summary && Number.isSafeInteger(doc?.mediaCount) && doc.mediaCount > 0)
      info.push(doc.mediaCount + ' 处素材未展开')
    if (checked) info.push(selected ? window.DeskSections.summary(doc, selected) : '已选用正文')
    if (reset) info.push('已刷新，请重新选取章节')
    const body = `<div class="reader-tools">
      <label class="reader-outline">${icon('file', 16)}目录${chevron}
        <select aria-label="文档目录"><option value="" disabled selected>目录</option><option value="top">回到顶部</option></select>
      </label>
      <div class="reader-search">
        ${icon('search', 16)}
        <input type="search" maxlength="128" placeholder="查找正文" aria-label="查找正文" aria-keyshortcuts="Control+f Meta+f" autocomplete="off" spellcheck="false">
        <span class="reader-status" role="status"></span>
        <button type="button" class="reader-prev" aria-label="上一个匹配" title="上一个匹配 (Shift + Enter)" hidden>${icon('arrow', 15)}</button>
        <button type="button" class="reader-next" aria-label="下一个匹配" title="下一个匹配 (Enter)" hidden>${icon('arrow', 15)}</button>
        <button type="button" class="reader-clear" aria-label="清空查找" title="清空查找 (Esc)" hidden>${icon('close', 14)}</button>
      </div>
      <div class="reader-progress"></div>
    </div>
    <div class="reader-paper">
      ${reset ? '<p class="hint caution" role="status">旧选段已取消，请核对新版后重新选择。</p>' : ''}
      <div id="readerSections"></div>
      ${comparison(doc?.diff, revision, esc)}
      <div class="copy">${markup(doc?.content, { title, partial: doc?.truncated, summary })}</div>
    </div>`
    const id = Number.isSafeInteger(index) && index >= 0 ? String(index) : ''
    const attr = `type="button" data-index="${id}"${id ? '' : ' disabled'}`
    const footer = `<button class="reader-external" data-do="external" ${attr}>${icon('open', 15)}查看原文</button>
      <div class="grow"></div>
      <button class="secondary" data-do="compare" ${attr}>${icon('sync', 15)}刷新对比</button>
      <button class="primary" data-do="include" ${attr}>${icon(checked ? 'close' : 'check', 16)}${checked ? '取消选用' : '选用正文'}</button>`
    modal(title, body, footer, info.join(' · '), 'reader')
    const drawer = window.document?.querySelector('#drawer[data-kind="reader"]')
    const scroll = drawer?.querySelector('.scroll')
    if (!scroll) return
    if (doc.sections?.length > 1) {
      const apply = drawer.querySelector('[data-do="include"]')
      window.DeskSections.mount(scroll.querySelector('#readerSections'), {
        doc, selected,
        onChange(ids) {
          onSelection(ids)
          apply.disabled = ids?.length === 0
          apply.textContent = ids ? '选用 ' + ids.length + ' 节' : '选用全文'
        },
      })
    }
    drawer.addEventListener('keydown', shortcut)
    bindOutline(scroll)
    bindSearch(scroll)
    // 刷新对比会替换焦点所在的按钮，恢复弹层内的键盘导航。
    if (!drawer.contains(document.activeElement))
      drawer.querySelector('.dialogtop button')?.focus({ preventScroll: true })
  }

  window.DeskReader = { markup, render }
})()
