;(() => {
  'use strict'

  // 用本地日历计算当天结束时间，跨月和夏令时切换时也落在目标日期。
  const today = new Date()
  const rows = [
    ['30160', '活动日历支持按玩法筛选', '开发中', '服务端开发', '活动中心', '需求', 2],
    ['30159', '补领奖励后仍显示红点', '待验证', '回归验证', '活动中心', '缺陷', -1],
    ['30158', '队伍招募消息快捷回复', '评审中', '需求评审', '社交系统', '需求', 0],
    ['30157', '战报支持回看关键回合', '开发中', '客户端开发', '战斗系统', '需求', 5],
    ['30156', '赛季挑战积分结算优化', '待开发', '任务拆分', '活动中心', '需求', 35],
    ['30155', '周常任务刷新时间显示异常', '排查中', '问题定位', '任务系统', '缺陷', 0],
    ['30154', '组队邀请的跨区提示', '待评审', '需求评审', '社交系统', '需求', null],
    ['30153', '装备对比展示套装效果', '待验收', '交付验收', '角色系统', '需求', 1],
  ].map(([id, title, status, node, projectName, type, days], i) => ({
    id,
    title,
    status,
    node,
    projectName,
    type,
    projectKey: projectName,
    priority: id === '30160' ? 'P1' : 'P2',
    start:
      days === null
        ? null
        : new Date(
            today.getFullYear(),
            today.getMonth(),
            today.getDate() + days - (i === 0 ? 2 : 1),
          ).getTime(),
    due:
      days === null
        ? null
        : new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, 23, 59, 59, 999).getTime(),
  }))

  const details = {
    30160: {
      description:
        '玩家可在活动日历中**按玩法筛选**，例如只看今晚有哪些组队活动。\n切换日期后**保留筛选条件**，当天没有匹配活动时可一键清除。',
      docs: [
        {
          title: '活动日历 · 筛选规则与交互说明',
          intro:
            '想和好友约一场双人挑战时，玩家可以先选「组队」，再翻看周末的场次。筛选只影响日历列表，已预约的活动仍会按时提醒。',
          before: '切换日期后，恢复全部活动。',
          after: '切换日期后，保留筛选条件。',
          body: `### 入口与选择

首次打开日历时定位到今天，默认选中**全部玩法**。在日期栏下方点「筛选」，可以同时选择组队、竞速和探索。

- 点选玩法时，面板底部显示匹配场次，例如「查看 3 场」。
- 点「确定」后更新活动列表，筛选按钮显示已选玩法数。
- 取消最后一个选项等同于选择「全部玩法」。关闭面板则放弃本次修改。

### 周六的活动安排

同一场活动可以有多个玩法标签。选中「组队」和「竞速」时，命中任一标签即可展示，按场次去重。

| 开场 | 活动 | 玩法 | 筛选结果 |
| --- | --- | --- | --- |
| 10:00 | 林间寻宝 | 探索 | 隐藏 |
| 14:00 | 双人接力 | 组队、竞速 | 显示一次 |
| 19:30 | 灯塔守卫 | 组队 | 显示 |
| 21:00 | 双人接力 | 组队、竞速 | 显示一次 |

「双人接力」下午场和晚场各占一行。玩家预约晚场后，从详情返回时仍停在 21:00 这一行。

### 没有匹配活动时

如果当天有活动，但都不符合筛选条件，显示「今天没有符合条件的活动」和**清除筛选**。清除后留在当天，恢复全部场次。

如果当天没有排期，显示「今天暂无活动」和「查看明天」。请求失败时保留原列表并提供重试入口，避免误报空档。

### 返回与刷新

从活动详情返回日历，恢复日期、筛选条件和滚动位置。退出日历再进入时回到今天，展示全部玩法。快速翻页时，只更新当前选中日期的列表。

### 验收要点

- [x] 同时选择组队与竞速，周六列表共显示 3 场。
- [ ] 只选探索，点进「林间寻宝」再返回，列表仍只有 1 场。
- [ ] 清除筛选后显示当天 4 场活动，晚场预约标记仍在。
- [ ] 依次点选周五、周六、周日，即使周五数据最后到达，列表仍显示周日的场次。`,
        },
        {
          title: '活动类型与显示优先级',
          kind: 'wiki',
          intro:
            '日历以场次为单位排序。先按玩法筛选，再将进行中的场次放在最前，未开始的场次按开场时间升序排列。',
          before: '同一时间开场时，按场次编号升序排列。',
          after: '同一时间开场时，已预约的场次优先，其余按场次编号升序排列。',
          body: `### 玩法标签

| 类型值 | 名称 | 活动示例 |
| --- | --- | --- |
| 10 | 组队 | 灯塔守卫 |
| 20 | 竞速 | 山谷速降 |
| 30 | 探索 | 林间寻宝 |

「双人接力」同时携带 10 和 20。合并筛选结果时按**场次编号**去重，活动名称相同的两场比赛分别保留。

### 数据校验

- [x] 未配置玩法的场次只出现在「全部玩法」中。
- [ ] 开场时间相同且均未预约时，场次 104 排在 108 前。
- [ ] 正在进行的活动结束后，下一次刷新将其移到列表末尾。`,
        },
        {
          title: '客户端验收清单',
          intro:
            '准备一份周六有 4 场、周日仅有探索活动、周一没有排期的日历。验收前先预约周六 21:00 的「双人接力」。',
          before: '清除筛选后，键盘焦点回到日期栏。',
          after: '清除筛选后，键盘焦点移到恢复显示的第一场活动。',
          body: `### 空状态与恢复

| 日期 | 已选玩法 | 预期操作 |
| --- | --- | --- |
| 周六 | 组队、竞速 | 查看 3 场 |
| 周日 | 组队 | 清除筛选 |
| 周一 | 全部玩法 | 查看明天 |

### 真机回归

- [x] 周六选择「探索」后取消，列表仍显示原来的 4 场。
- [ ] 周日清除筛选，日期栏仍选中周日，列表出现探索活动。
- [ ] 点开晚场再返回，预约标记和玩法标签完整可见。
- [ ] 断网后点重试，恢复连接时不重复插入同一场次。`,
        },
      ],
    },
    30159: {
      description:
        '补领最后一份奖励后，道具已到账，活动入口的**红点仍未消失**。\n请核对补领成功后的刷新顺序，保留其他活动尚未领取的提醒。',
      docs: [
        {
          title: '补领奖励 · 红点残留复现与回归',
          intro:
            '准备两份过期奖励。先领取第一份，再从补领页领取最后一份。关闭奖励弹窗后，页签红点消失，首页入口仍亮，重新登录才恢复。',
          before: '返回首页时重新统计可领取的奖励。',
          after: '收到补领成功回执时，同步更新页签和首页的红点。',
          body: `### 红点判定

| 补领结果 | 本活动剩余 | 其他活动待领 | 首页红点 |
| --- | --- | --- | --- |
| 成功 | 0 | 0 | 熄灭 |
| 成功 | 0 | 1 | 保留 |
| 失败 | 1 | 0 | 保留 |

### 回归检查

- [x] 补领奖励已入背包，重新登录后数量正确。
- [ ] 最后一份奖励到账后，无需重开活动面板即可看到红点熄灭。
- [ ] 网络超时后重试，同一份奖励只发放一次。`,
        },
      ],
    },
    30158: {
      description:
        '在招募卡片下提供**快捷回复**，让玩家一句话说明能补的位置。\n回复发到原招募消息下，队伍满员或招募结束时关闭入口。',
      docs: [
        {
          title: '队伍招募 · 快捷短语与发送状态',
          intro:
            '队长发布「灯塔守卫，缺一名治疗」后，符合条件的玩家可以直接回复。回复只表达意向，加入队伍仍需队长确认。',
          before: '点选短语后立即发送。',
          after: '点选短语后填入输入框，玩家可编辑后再发送。',
          body: `### 短语匹配

| 队伍需求 | 推荐短语 | 可见范围 |
| --- | --- | --- |
| 缺治疗 | 我可以治疗 | 可选治疗的玩家 |
| 缺防守 | 我来守前排 | 可选防守的玩家 |
| 不限位置 | 还有位置吗？ | 全部玩家 |

### 评审用例

- [x] 回复引用原招募卡，队长能看到发言者和目标关卡。
- [ ] 发送过程中队伍满员，提示「队伍已满」，频道中不新增消息。
- [ ] 两条招募来自同一队长，回复仍绑定点选的那一条。`,
        },
      ],
    },
    30157: {
      description:
        '战报时间轴标出**首次击倒、局势逆转和决胜回合**。\n点选标记可从关键动作前开始回看，退出后回到原来的播放位置。',
      docs: [
        {
          title: '战报回看 · 时间轴定位与播放恢复',
          intro:
            '用一场 8 回合的战报校对回放。第 3 回合首次击倒，第 6 回合反超，第 8 回合结束战斗。时间轴上的标记按事件发生顺序排列。',
          before: '点选标记后，从该回合开头播放。',
          after: '点选标记后，从关键动作前 2 秒播放，最早从该回合开头播放。',
          body: `### 事件时间点

| 回合 | 开始时间 | 关键动作 | 事件 |
| --- | --- | --- | --- |
| 3 | 00:24 | 00:25 | 首次击倒 |
| 6 | 01:10 | 01:17 | 局势逆转 |
| 8 | 01:40 | 01:49 | 决胜 |

### 播放验收

- [x] 在第 6 回合暂停时，点选第 3 回合可回看首次击倒。
- [ ] 连点两处标记，以最后一次选择为准，音效只播放一遍。
- [ ] 从 2 倍速进入回看，退出时恢复原进度和倍速。`,
        },
      ],
    },
    30156: {
      description:
        '赛季挑战按关卡取**本赛季最高分**。刷新纪录时只补积分差额，避免重试结算后重复上分。\n跨赛季返回的战斗结果要归入开战时的赛季。',
      docs: [
        {
          title: '赛季挑战 · 积分差额与重复结算',
          intro:
            '同一关卡多次通关，只把超过历史最高分的部分计入赛季总分。每场战斗保留结算结果，重试时返回首次结果。',
          before: '排行榜在下一次定时刷新时更新。',
          after: '积分入账后立即更新个人排名，榜单列表仍按分钟刷新。',
          body: `### 连续挑战样例

玩家在其他关卡已有 500 分，本关还没有通关记录。下表各行按时间顺序结算。

| 场次 | 本次得分 | 新增积分 | 赛季总分 |
| --- | --- | --- | --- |
| 第 1 场 | 80 | +80 | 580 |
| 第 2 场 | 65 | 0 | 580 |
| 第 3 场 | 95 | +15 | 595 |

### 结算验收

- [x] 第 2 场未破纪录，个人最高分仍为 80。
- [ ] 第 3 场回执丢失，重试后总分仍为 595，明细只有一笔加 15 分。
- [ ] 旧赛季最后一场延迟结算，新赛季积分保持不变。`,
        },
      ],
    },
    30155: {
      description:
        '周一清晨打开周常面板，倒计时偶尔显示「7 天后刷新」，几分钟后任务却已重置。\n请核对**每周一 05:00** 的刷新边界，尤其是跨时区和后台唤醒的情况。',
      docs: [
        {
          title: '周常任务 · 刷新边界排查记录',
          intro:
            '任务按服务器时间（UTC+8）每周一 05:00 刷新。设备切到 UTC 时区后，周一 04:59 的倒计时会提前跳到下周。此时设备上仍是周日 20:59。',
          before: '面板打开时，按设备日期计算下次刷新时间。',
          after: '面板打开或从后台恢复时，按服务端返回的刷新时间校准倒计时。',
          body: `### 临界时刻

| 服务器时间 | 剩余时间 | 周常进度 |
| --- | --- | --- |
| 周一 04:59:59 | 1 秒 | 上周进度 |
| 周一 05:00:00 | 7 天 | 本周进度 |
| 周一 05:00:01 | 6 天 23:59:59 | 本周进度 |

### 复测步骤

- [x] 设备切到 UTC 时区，复现刷新前提前显示 7 天的问题。
- [ ] 04:58 切入后台，05:02 返回，面板展示本周任务。
- [ ] 在刷新点连续打开两次面板，倒计时不出现负数，进度一致。`,
        },
      ],
    },
    30154: {
      description:
        '收到跨区邀请时，在确认前说明**能否一起进入目标关卡**。\n允许跨区时保留接受入口，受限时展示原因，避免玩家进队后才发现无法出发。',
      docs: [
        {
          title: '跨区组队 · 邀请文案与按钮状态',
          intro:
            '邀请卡根据队长所在分区和当前关卡判断能否组队。跨区挑战只在本次队伍中生效，离队后玩家仍在原分区。',
          before: '接受邀请时沿用邀请卡上的关卡信息。',
          after: '接受邀请时重新检查关卡，若队长已切换关卡，先更新邀请卡再请玩家确认。',
          body: `### 邀请卡示例

| 场景 | 提示文案 | 主按钮 |
| --- | --- | --- |
| 同区 | 邀请你挑战灯塔守卫 | 接受 |
| 跨区可参加 | 将跨区挑战，离队后返回原区 | 跨区加入 |
| 关卡受限 | 当前关卡仅限同区组队 | 知道了 |

### 交互验收

- [x] 同区邀请直接显示关卡名，无额外确认。
- [ ] 受限邀请点「知道了」后关闭卡片，玩家留在原队伍。
- [ ] 邀请倒计时结束时关闭加入入口，提示「邀请已失效」。`,
        },
      ],
    },
    30153: {
      description:
        '换装对比中并排显示**穿戴前后的套装件数**，标出会生效和会失去的加成。\n预览不改变当前穿戴状态，确认更换后再刷新角色属性。',
      docs: [
        {
          title: '装备对比 · 套装档位变更验收',
          intro:
            '角色当前穿着 4 件巡林套装和 1 件守望套装。将巡林护腕换成守望护腕后，一条套装效果失效，另一条生效。',
          before: '对比面板先列出候选装备带来的新增效果。',
          after: '对比面板先列出换装后失去的效果，再列出新增效果。',
          body: `### 护腕替换样例

| 套装档位 | 换装前 | 换装后 | 属性变化 |
| --- | --- | --- | --- |
| 巡林 4 件 | 4 件 | 3 件 | 移速 -5% |
| 守望 2 件 | 1 件 | 2 件 | 防御 +20 |
| 巡林 2 件 | 4 件 | 3 件 | 保持生效 |

### 对比验收

- [x] 仅更换同套装的不同品质护腕时，套装件数不变。
- [ ] 失效与新增行同时显示文字标记，单看文字也能辨别变化。
- [ ] 关闭预览后，角色仍穿巡林护腕，移动速度保持原值。`,
        },
      ],
    },
  }

  const workspaces = [
    { name: '活动中心', branch: 'feature/calendar', id: 'w1' },
    { name: '客户端', branch: 'main', id: 'w2' },
  ]
  const state = new Map([['30160', { name: workspaces[0].name, workspaceId: 'w1', branch: workspaces[0].branch }]])
  const stars = new Set([rows[0], rows[2]].map((item) => `${item.projectKey}:${item.id}`))
  const entries = new Map()
  let custom = ''

  const activities = [0, 5, 1, 3, 7].map((index, n) => {
    const t = rows[index]
    const at = Date.now() - (n + 1) * 720000
    return {
      uid: 'sample-' + n,
      id: t.id,
      projectKey: t.projectKey,
      projectName: t.projectName,
      title: t.title,
      type: t.type,
      stage: t.status,
      workspaceId: 'w1',
      workspaceName: t.projectName,
      branch: ['feature/calendar', 'fix/weekly-clock', 'fix/reward', 'feature/replay', 'feature/suit'][n],
      agent: n % 2 ? 'Claude' : 'Codex',
      terminalId: 'terminal-' + n,
      state: ['waiting', 'working', 'done', 'working', 'done'][n],
      available: true,
      at,
      stateAt: at + 10000,
    }
  })
  const savedViews = [
    {id:'activities',name:'活动中心',projectKey:'活动中心'},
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
        const item = { ...row, description }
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
        return { workspaces, currentId: 'w1' }
      case 'workspaceItems': {
        const workspace = workspaces[0]
        const items = rows.filter((row) => state.get(row.id)?.workspaceId === workspace.id)
          .map(({ projectKey, projectName, id, title }) => ({ projectKey, projectName, id, title, verified: true }))
        return { workspace, items, truncated: false }
      }
      case 'openWorkspace':
        return { opened: true }
      case 'openSession':
        return { focused: true }
      case 'targets':
        return {
          workspaces,
          agents: [
            { id: 'codex', name: 'Codex' },
            { id: 'claude', name: 'Claude Code' },
          ],
          currentId: 'w1',
        }
      case 'template':
        if (p.value != null) custom = p.value
        return custom
      case 'bind': {
        const w = workspaces.find((w) => w.id === p.workspaceId)
        const saved = w ? { workspaceId: w.id, name: w.name, branch: w.branch } : null
        state.set(p.token, saved)
        return saved
      }
      case 'prepare': {
        const { item, versions } = entries.get(p.token)
        prepared = { ...item, agent: p.agent, workspaceId: p.workspaceId }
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
