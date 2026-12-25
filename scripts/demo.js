;(() => {
  'use strict'

  // 示例项目和单号只用于离线预览，排期相对查看当天计算。
  const today = new Date()
  const rows = [
    ['1001', '任务列表支持按状态筛选', '开发中', '服务端开发', 'A', '需求', 2],
    ['1002', '切换分页后选中状态丢失', '待验证', '回归验证', 'A', '缺陷', -1],
    ['1003', '搜索结果支持按更新时间排序', '评审中', '需求评审', 'B', '需求', 0],
    ['1004', '优化移动端表单布局', '开发中', '客户端开发', 'C', '需求', 5],
    ['1005', '自定义表格显示列', '待开发', '任务拆分', 'A', '需求', 35],
    ['1006', '导出文件的日期格式不一致', '排查中', '问题定位', 'C', '缺陷', 0],
    ['1007', '保存常用搜索条件', '待评审', '需求评审', 'B', '需求', null],
    ['1008', '补充空列表的操作提示', '待验收', '交付验收', 'C', '需求', 1],
  ].map(([id, title, status, node, group, type, days], i) => ({
    id,
    title,
    status,
    node,
    projectName: '示例项目 ' + group,
    projectKey: 'sample-' + group.toLowerCase(),
    type,
    priority: i === 0 ? 'P1' : 'P2',
    start: days === null ? null : new Date(
      today.getFullYear(), today.getMonth(), today.getDate() + days - (i === 0 ? 2 : 1),
    ).getTime(),
    due: days === null ? null : new Date(
      today.getFullYear(), today.getMonth(), today.getDate() + days, 23, 59, 59, 999,
    ).getTime(),
  }))

  /** 为普通示例提供一份可刷新对比的说明，首项另含多篇文档供选段。 */
  function example(title, description, before, after) {
    return {
      description,
      docs: [{
        title: title + ' · 示例说明',
        intro: description,
        before,
        after,
        body: '### 验收要点\n\n- [x] 核对默认显示。\n- [ ] 检查空数据和刷新后的表现。',
      }],
    }
  }

  const details = {
    1001: {
      description: '在任务列表顶部增加**状态筛选**，方便用户快速查看待处理的任务。\n从详情返回时保留筛选条件。',
      docs: [
        {
          title: '任务列表 · 筛选说明',
          intro: '打开任务列表后，可以按状态缩小范围，再输入关键词查找任务。',
          before: '打开详情再返回时恢复全部任务。',
          after: '打开详情再返回时保留筛选条件和滚动位置。',
          body: `### 入口与选择

点击列表上方的「状态」，勾选需要的状态。按钮显示已选数量，列表随选择更新。

- 同时选中多个状态时，满足其中任一条件的任务都会显示。
- 未勾选状态时显示全部任务。
- 点击「清空」只清除状态筛选，保留搜索词。

### 筛选示例

| 示例任务 | 状态 | 只选待处理时 |
| --- | --- | --- |
| 整理资料 | 待处理 | 显示 |
| 核对清单 | 进行中 | 隐藏 |
| 归档记录 | 已完成 | 隐藏 |

### 空结果

没有匹配任务时显示「没有符合条件的任务」，并提供清除筛选的入口。

### 验收要点

- [x] 首次打开时显示全部任务。
- [ ] 组合关键词和状态后，结果同时符合两项条件。
- [ ] 从任务详情返回后，筛选条件保持不变。`,
        },
        {
          title: '列表控件使用指南',
          kind: 'wiki',
          intro: '筛选按钮与搜索框在同一个工具栏中，窄屏时允许换行。',
          before: '按钮只显示状态名称。',
          after: '多选时按钮显示已选状态数量。',
          body: '### 键盘操作\n\n按空格切换选中状态，按 Esc 关闭选项并返回筛选按钮。',
        },
        {
          title: '列表筛选检查清单',
          intro: '分别在空列表、单条任务和多页任务下验证筛选。',
          before: '仅检查单个状态。',
          after: '同时检查多选和清空条件。',
          body: '### 检查步骤\n\n- [ ] 输入关键词。\n- [ ] 勾选两个状态。\n- [ ] 清空状态并确认关键词仍在。',
        },
      ],
    },
    1002: example('分页选择', '翻页后返回上一页，应能看到已选中的条目。',
      '仅保留当前页的选择。', '在当前列表中按条目标识保留选择。'),
    1003: example('搜索结果', '提供按更新时间排列的选项，便于查找最近修改的内容。',
      '默认使用相关度排序。', '保留默认排序，并增加最近更新选项。'),
    1004: example('移动端表单', '窄屏下让标签和输入框上下排列，避免遮挡。',
      '说明文字显示在输入框旁边。', '窄屏下说明文字移到输入框下方。'),
    1005: example('表格显示', '允许用户调整表格中可见的列。',
      '表格始终显示全部列。', '名称列固定显示，其余列可选。'),
    1006: example('日期显示', '表格和导出文件中的日期应保持一致。',
      '导出时沿用原始日期格式。', '导出时按列表显示格式写入日期。'),
    1007: example('常用搜索', '保存常用条件，方便下次直接查找。',
      '保存关键词。', '同时保存关键词和排序方式。'),
    1008: example('空列表', '区分尚无内容和筛选无结果两种情况。',
      '空列表统一显示暂无内容。', '筛选无结果时提供清除条件按钮。'),
  }

  const workspaces = [
    { name: '示例工作区 A', branch: 'feature/filters', id: 'w1' },
    { name: '示例工作区 B', branch: 'main', id: 'w2' },
  ]
  const link = ({ id, name, branch }) => ({ workspaceId: id, name, branch })
  const state = new Map([
    [rows[0].id, link(workspaces[0])],
    [rows[1].id, { ...link(workspaces[0]), additional: [link(workspaces[1])] }],
  ])
  let currentId = 'w1'
  function linked(id) {
    const saved = state.get(id)
    if (!saved) return []
    const { additional = [], ...first } = saved
    return [first, ...additional]
  }
  const stars = new Set([rows[0], rows[2]].map((item) => `${item.projectKey}:${item.id}`))
  const entries = new Map()
  let custom = ''

  const activities = [0, 5, 1, 3, 7].map((index, n) => {
    const t = rows[index]
    const workspace = index === 1 ? workspaces[1] : workspaces[0]
    const at = Date.now() - (n + 1) * 720000
    return {
      uid: 'sample-' + n,
      id: t.id,
      projectKey: t.projectKey,
      projectName: t.projectName,
      title: t.title,
      type: t.type,
      stage: t.status,
      mode: ['analysis', 'bug', 'bug', 'build', 'analysis'][n],
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      branch: workspace.branch,
      agent: n % 2 ? 'claude' : 'codex',
      terminalId: 'terminal-' + n,
      state: ['waiting', 'working', 'done', 'working', 'done'][n],
      available: true,
      at,
      stateAt: at + 10000,
    }
  })
  const savedViews = [
    { id: 'sample-project', name: rows[0].projectName, projectKey: rows[0].projectKey },
    { id: 'sample1', name: '今日 Bug', type: 'bug', period: 'today' },
    { id: 'sample2', name: '执行中', agent: 'working' },
  ]
  let prepared, rules = { developing: [], bugs: [] }
  window.deskDemo = async (name, p = {}) => {
    switch (name) {
      case 'rules':
        if (p.developing && p.bugs) rules = structuredClone(p)
        return structuredClone(rules)
      case 'diagnostics':
        return Object.fromEntries(
          ['project', 'docs', 'orca'].map((k) => [k, { ok: true, message: '演示环境，未访问本机。' }]),
        )
      case 'activity':
        return structuredClone(activities)
      case 'recovery':
        return []
      case 'clearActivity':
        activities.length = 0
        return []
      case 'openActivity':
        return { focused: false }
      case 'views': {
        if (p.op === 'save') {
          const id = p.view.id || 'v' + Date.now(),
            i = savedViews.findIndex((v) => v.id === id)
          savedViews.splice(i < 0 ? savedViews.length : i, i < 0 ? 0 : 1, { ...p.view, id })
        } else if (p.op === 'move') {
          const i = savedViews.findIndex((v) => v.id === p.id),
            j = savedViews.findIndex((v) => v.id === p.targetId)
          savedViews.splice(j, 0, savedViews.splice(i, 1)[0])
        } else if (p.op === 'delete')
          savedViews.splice(
            savedViews.findIndex((v) => v.id === p.id),
            1,
          )
        return structuredClone(savedViews)
      }
      case 'list':
        return { items: rows, total: rows.length, hasMore: false }
      case 'stars':
        if (p.key) {
          if (p.value === false) stars.delete(p.key)
          else stars.add(p.key)
        }
        return [...stars]
      case 'detail': {
        const row = rows.find((i) => i.id === p.ref?.id)
        if (!row) throw new Error('离线演示只支持示例工作项。')
        const { description, docs } = details[row.id]
        const item = { ...row, description, selectedNode: p.node }
        const links = docs.map(({ title, kind = 'docx' }) => ({ title, kind, url: '' }))
        entries.set(item.id, { item, docs, versions: [] })
        return { item, token: item.id, links, saved: state.get(item.id) }
      }
      case 'document': {
        const { docs, versions } = entries.get(p.token)
        const { title, intro, before, after, body } = docs[p.index]
        const prev = versions[p.index]
        // 每篇文档只在首次刷新时更新一行，后续刷新显示空差异。
        const changed = prev?.revision === '12'
        const doc = {
          title,
          revision: prev ? '13' : '12',
          content: ['## ' + title, intro, prev ? after : before, body].join('\n\n'),
          mediaCount: 0,
          truncated: false,
          diff: prev
            ? {
                previous: prev.revision,
                removed: changed ? [before] : [],
                added: changed ? [after] : [],
              }
            : null,
        }
        doc.sections = splitSections(doc.content)
        doc.snapshot = 'demo-' + p.index + '-' + doc.revision
        versions[p.index] = doc
        return doc
      }
      case 'workspaceChoices':
        return { workspaces, currentId, verifyIds: [] }
      case 'workspaceItems': {
        const workspace = workspaces.find(w => w.id === currentId)
        const items = rows.filter(row => linked(row.id).some(w => w.workspaceId === workspace.id))
          .map(({ projectKey, projectName, id, title }) => ({ projectKey, projectName, id, title, verified: true }))
        return { workspace, items, truncated: false }
      }
      case 'openWorkspace': {
        const links = linked(p.token)
        const id = p.workspaceId ?? (links.length === 1 ? links[0].workspaceId : null)
        if (!links.some(link => link.workspaceId === id)) throw new Error('请选择已关联的工作区。')
        currentId = id
        return { opened: true }
      }
      case 'openSession':
        return { focused: true }
      case 'targets':
        return {
          workspaces,
          agents: [
            { id: 'codex', name: 'Codex' },
            { id: 'claude', name: 'Claude Code' },
          ],
          currentId,
          verifyIds: [],
        }
      case 'template':
        if (p.value != null) custom = p.value
        return custom
      case 'bind': {
        const entries = linked(p.token)
        const previous = p.previousId ?? (entries.length === 1 ? entries[0].workspaceId : null)
        const index = entries.findIndex(entry => entry.workspaceId === previous)
        const w = workspaces.find(w => w.id === p.workspaceId)
        if (!p.workspaceId && index >= 0) entries.splice(index, 1)
        else if (!w) throw new Error('请选择工作区。')
        else if (p.operation === 'add' || !entries.length) entries.push(link(w))
        else if (index >= 0) entries[index] = link(w)
        else throw new Error('请重新选择要更改的工作区。')
        if (new Set(entries.map(entry => entry.workspaceId)).size !== entries.length)
          throw new Error('该工作区已关联，请选择其他工作区。')
        const [first, ...additional] = entries
        const saved = additional.length ? { ...first, additional } : first ?? null
        state.set(p.token, saved)
        return saved
      }
      case 'prepare': {
        const { item, versions } = entries.get(p.token)
        prepared = { ...item, agent: p.agent, workspaceId: p.workspaceId, mode: p.mode }
        const task = p.instruction
          .replaceAll('{{workitem.id}}', item.id)
          .replaceAll('{{workitem.title}}', item.title)
          .replaceAll('{{workitem.url}}', '（离线演示，无外部链接）')
          .replaceAll('{{workspace}}', workspaces.find((w) => w.id === p.workspaceId).name)
        return {
          ticket: 'demo',
          workspace: workspaces.find((w) => w.id === p.workspaceId),
          expires: Date.now() + 120000,
          prompt: [
            '离线演示，未连接飞书或 Agent。',
            task,
            '#' + item.id + ' ' + item.title,
            ...(item.selectedNode ? ['所选待办节点 · ' + item.selectedNode] : []),
            item.description,
            ...p.indices.map((ref) => Number.isInteger(ref)
              ? versions[ref].content
              : window.DeskSections.text(versions[ref.index], ref.sections)),
          ].join('\n\n'),
        }
      }
      case 'launch':
        if (prepared) {
          const w = workspaces.find((w) => w.id === prepared.workspaceId)
          activities.unshift({
            ...prepared,
            stage: prepared.status,
            uid: 's' + Date.now(),
            available: true,
            state: 'working',
            at: Date.now(),
            workspaceName: w.name,
            branch: w.branch,
          })
        }
        return { terminalId: 'simulation' }
    }
  }
  if (window.deskDemo) {
    document.documentElement.dataset.preview = 'true'
    window.offlineDesk = { request: (name, input) => window.deskDemo(name, input) }
  }
})()
