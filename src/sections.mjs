/** 输入已统一为 LF。区间可直接用于原文 slice，字节数用于派发预算。 */
export function splitSections(content) {
  if (!content) return []
  const encoder = new TextEncoder()
  const buffer = new Uint8Array(8 * 1024)
  const maxSections = 256
  const maxTitle = 80
  const sections = []

  /** 优先合并相邻小段，给后续长正文留出独立的选区。 */
  function mergeSmallestPair() {
    let index = 0
    let min = Infinity
    for (let i = 1; i < sections.length; i++) {
      const bytes = sections[i - 1].bytes + sections[i].bytes
      if (bytes < min) {
        index = i - 1
        min = bytes
      }
    }
    const first = sections[index]
    first.groupSize = (first.groupSize ?? 1) + (sections[index + 1].groupSize ?? 1)
    first.end = sections[index + 1].end
    first.bytes = min
    sections.splice(index + 1, 1)
  }

  /** 优先选用后半个字节窗口中的空行或行尾，避免把段首标题单独切出。 */
  function nextChunk(start, end) {
    // 多看一个码元以覆盖窗口边缘的代理对。read 是完整码点占用的 UTF-16 长度。
    const text = content.slice(start, Math.min(end, start + buffer.length + 1))
    const chunk = encoder.encodeInto(text, buffer)
    if (start + chunk.read === end) return chunk

    const prefix = text.slice(0, chunk.read)
    let blank = 0
    for (const match of prefix.matchAll(/\n(?:[ \t]*\n)+/g)) blank = match.index + match[0].length
    for (const cut of [blank, prefix.lastIndexOf('\n') + 1]) {
      if (!cut) continue
      const part = encoder.encodeInto(prefix.slice(0, cut), buffer)
      if (part.written >= buffer.length / 2) return part
    }
    return chunk
  }

  function append(start, end, title, depth) {
    while (start < end) {
      const { read, written } = nextChunk(start, end)
      sections.push({ title, depth, start, end: start + read, bytes: written })
      if (sections.length > maxSections) mergeSmallestPair()
      start += read
    }
  }

  let start = 0
  let title = '正文'
  let depth = 0
  let fence = ''
  const markers = /^ {0,3}(#{1,6}(?=[ \t]|$)|`{3,}|~{3,})(.*)$/gm
  for (const match of content.matchAll(markers)) {
    const [, marker, rest] = match
    if (fence) {
      // 关闭围栏必须同符号、长度足够，且行尾没有其他内容。
      if (marker.startsWith(fence) && /^[ \t]*$/.test(rest)) fence = ''
      continue
    }
    if (marker[0] !== '#') {
      if (marker[0] === '~' || !rest.includes('`')) fence = marker
      continue
    }
    append(start, match.index, depth ? title : '前言', depth)
    start = match.index
    depth = marker.length
    title = rest.trimEnd().replace(/[ \t]#+$/, '').trim() || '无标题'
  }
  append(start, content.length, title, depth)

  // 截断和分段都可能产生同名标题，序号也计入展示长度。
  const used = new Set()
  for (const section of sections) {
    const original = section.groupSize ? '合并 ' + section.groupSize + ' 段 · ' + section.title : section.title
    let n = 1
    do {
      const suffix = n === 1 ? '' : '（' + n + '）'
      const limit = maxTitle - suffix.length
      const name = original.length > limit
        ? original.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
        : original
      section.title = name + suffix
      n++
    } while (used.has(section.title))
    used.add(section.title)
  }
  return sections
}
