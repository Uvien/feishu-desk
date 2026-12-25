# 快捷交接的交互与领域边界

开发者已经选定一条工作项时，应能直接核对任务、工作区、Agent 和资料。默认目标可用且无需补充正文时，从首页到启动只需点「交给 Agent」→「预览任务」→「确认启动」。需要阅读背景时点击标题，已选资料在同一详情中保留。

## 交互依据

| 参考 | 考察的做法 | 在需求台的取舍 |
| --- | --- | --- |
| [Raycast 的 Linear 扩展](https://github.com/raycast/extensions/blob/main/extensions/linear/src/components/IssueListItem.tsx) 与 [Action Panel](https://developers.raycast.com/api-reference/user-interface/action-panel) | 当前条目决定可执行操作，普通回车与组合回车分工 | Enter 打开详情，⌘ / Ctrl + Enter 进入配置。活动记录、栏目和导航项不提供交接 |
| [VS Code Quick Pick](https://github.com/microsoft/vscode/blob/main/src/vs/platform/quickinput/browser/quickInput.ts) | 高亮变化、接受选择和条目按钮是独立事件 | 行内交接与打开详情分开处理。移动焦点不请求正文 |
| [cmdk](https://github.com/pacocoursey/cmdk) | 分组、别名、键盘循环与自定义排序 | 复用现有查找框。精确单号优先，工作项链接由 Worker 解析，搜索结果不索引正文 |

这些参考用于交互设计。实际节省的时间还需通过日常使用验证。

## 今日总览

参考 [Linear 的视图选项](https://linear.app/docs/display-options) 和 [GitHub Projects 的表格分组](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/customizing-the-table-layout)，把信息顺序、显示密度和筛选范围分开处理。

- [排期规则](../ui/planner.js) 是待办和总览共同的日期依据。[总览模型](../ui/overview.js) 计算任务优先级、会话提醒、周历与分组。一个工作项下的多个待办节点保留各自排期和列表位置。
- [首页控制器](../ui/today-controller.js) 读取面板已有的快照，管理输入、选日、折叠与键盘焦点。切换视图不触发文档读取、写入工作项或启动 Agent。
- [首页视图](../ui/today.js) 将模型转换为总览、周历和列表。搜索覆盖所有已加载的待办，清空后恢复当前选日。日期按键用 `aria-pressed` 表示选中，用 `aria-current` 单独表示今天。

## 交接域

| 位置 | 职责 |
| --- | --- |
| [面板控制器](../ui/handoff.js) 与 [配置视图](../ui/compose.js) | 维护当前一轮的草稿、章节选择和预览。关闭后释放交接状态 |
| [面板请求入口](../src/worker.mjs) | 管理工作项快照和面板身份，向应用服务提供当前会话查询 |
| [交接应用服务](../src/handoff-service.mjs) | 协调预览、确认、记录、异常恢复。通过注入的接口访问关联、派发和存储 |
| [交接领域模型](../src/handoff.mjs) | 根据快照选取正文，构建限长提示词，约束票据的面板归属、认领次数、有效期和工作区指纹 |
| [Orca 适配器](../src/dispatch.mjs) | 查询可用目标，保存短期票据，复查工作区并调用宿主，识别结果未知的回执 |

预览只引用已读文档，章节与读取时的快照绑定。多关联、已失效的关联需要手选目标，每次交接只发往一个工作区。用户确认时先认领票据，写入待核对记录，复核分支、目标和会话，再启动。启动结果未知时保留提醒，禁止自动重发。只有确认收到回执并写入历史后，才清理对应提醒。

## 验收路径

1. 从首页点普通需求和缺陷的「交给 Agent」，分别检查需求分析与 Bug 定位。两种默认指令均要求不改文件。
2. 在全局查找输入单号或工作项链接，试用 Enter 和组合回车。预览页重复按组合回车不能启动。
3. 在配置内选取关联文档，勾选部分章节，核对预览与返回编辑后的选段。中途取消读取不能自动勾选正文。
4. 关联两个工作区，确认必须显式选择。查看最终分支和 Agent，取消交接不产生启动记录。
5. 如需回退到单关联版本，先导出多关联备份。验证旧版重新保存主关联后，新版仍可反查附加项。

## 节点与关联的边界

项目与单号定位工作项。只有显式选择待办时，面板才提交节点名，Worker 将它固定在详情快照中。所选待办节点来自列表，全部当前节点来自详情，两者都只作为外部资料进入预览。工作区关联、历史和重复派发保护仍按工作项处理。

[关联存储](../src/binding-store.mjs) 隔离旧版主项与附加项，合并读取时按工作区标识去重。迁移文件中的工作区关联使用有序列表，只携带工作区标识和名称。第一版沿用整项跳过，第二版按本机已有标识补缺。确认时复核预览快照，新增项需重新核验。导入中断可重新预览。
