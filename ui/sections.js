;(() => {
  'use strict'

  const full = (doc, selected) =>
    selected == null || (selected.length > 0 && selected.length === doc.sections?.length)

  /** 全文保留原有空白，部分选取只在相邻选段之间补两个换行。 */
  function text(doc, selected) {
    if (full(doc, selected)) return doc.content
    return selected.map((index) => {
      const { start, end } = doc.sections[index]
      return doc.content.slice(start, end)
    }).join('\n\n')
  }

  function summary(doc, selected) {
    return full(doc, selected) ? '全文' : `已选 ${selected.length}/${doc.sections.length} 节`
  }

  /** 章节标题和正文只写入文本节点，原文中的标记不参与页面解析。 */
  function append(parent, tag, className, value) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (value != null) node.textContent = value
    parent.append(node)
    return node
  }

  function mount(host, { doc, selected = null, onChange }) {
    host.replaceChildren()
    const sections = doc.sections
    if (!sections || sections.length < 2) return

    const root = append(host, 'details', 'desk-sections')
    const toggle = append(root, 'summary', 'ds-toggle')
    toggle.dataset.sectionToggle = ''
    append(toggle, 'span', 'ds-label', '选择章节')
    const status = append(toggle, 'span', 'ds-status')
    status.setAttribute('role', 'status')
    const tools = append(root, 'div', 'ds-tools')
    const all = append(tools, 'button', '', '全选')
    const none = append(tools, 'button', '', '清空')
    all.type = none.type = 'button'
    all.dataset.sectionAll = ''
    none.dataset.sectionNone = ''
    append(tools, 'span', '', sections.some(section => section.groupSize)
      ? '相邻小段已合并，请展开原文核对。' : '子标题需单独勾选。')

    const list = append(root, 'div', 'ds-list')
    const initial = selected == null ? null : new Set(selected)
    const boxes = sections.map((section, index) => {
      const row = append(list, 'div', 'ds-row')
      const label = append(row, 'label', 'ds-choice')
      const box = append(label, 'input')
      box.type = 'checkbox'
      box.dataset.sectionIndex = index
      box.checked = initial == null || initial.has(index)
      const depth = section.depth || 0
      label.style.setProperty('--ds-level', Math.max(0, Math.min(depth - 1, 5)))
      append(label, 'span', 'ds-depth', depth ? 'H' + depth : '正文')
      append(label, 'span', 'ds-title', section.title || '第 ' + (index + 1) + ' 节')
      append(label, 'span', 'ds-bytes', section.bytes + ' B')

      const preview = append(row, 'details', 'ds-source')
      const show = append(preview, 'summary', '', '原文')
      show.dataset.sectionPreview = index
      show.setAttribute('aria-label', '第 ' + (index + 1) + ' 节原文')
      // 同一面板可能同时挂载多篇长文档，只为展开的章节创建原文节点。
      preview.ontoggle = () => {
        if (preview.open && !preview.querySelector('pre'))
          append(preview, 'pre', '', doc.content.slice(section.start, section.end))
      }
      return box
    })

    const encoder = new TextEncoder()
    function update(emit) {
      const indices = boxes.flatMap((box, i) => box.checked ? [i] : [])
      const next = indices.length === sections.length ? null : indices
      const count = next === null ? '全文 · ' + sections.length + ' 节' : summary(doc, next)
      const bytes = encoder.encode(text(doc, next)).byteLength
      status.textContent = count + ' · ' + bytes + ' B'
      if (emit) onChange(next)
    }

    // 截住章节控件的事件，外层正文选择和弹窗命令各自独立。
    root.addEventListener('click', (event) => event.stopPropagation())
    root.addEventListener('input', (event) => event.stopPropagation())
    root.addEventListener('change', (event) => {
      event.stopPropagation()
      update(true)
    }, true)
    all.onclick = none.onclick = (event) => {
      for (const box of boxes) box.checked = event.currentTarget === all
      update(true)
    }
    update(false)
  }

  window.DeskSections = { mount, text, summary }
})()
