# 飞书需求台 · Feishu Desk

作者 `Uvien`

在 Orca 查看飞书项目待办、阅读关联云文档，再把选中的需求和资料交给本机 Agent。适合用飞书项目（Meegle）管理工作的团队。也可以只用它看排期、整理周报。

Feishu Desk is an independent Orca community plugin for Meegle tasks, Feishu documents and local coding agents. The interface is in Simplified Chinese.

![今日工作台，使用合成数据](assets/overview.png)

## 安装

使用 Orca 1.4.313 或更高版本，打开 **Settings → Plugins**。首次使用先启用插件功能。社区目录收录后，可以搜索「飞书需求台」，核对发布者 `uvien` 和插件标识 `uvien.feishu-desk`。

**直接从 GitHub 安装**　选择 **Add plugin → From a Git URL**，粘贴下面的地址。需要本机 Git 能访问 GitHub。

```text
https://github.com/Uvien/feishu-desk.git
```

确认版本、来源和访问权限，再点 Install。插件为 `trusted-worker`，能以你的系统账户权限运行本机代码。只在信任来源时授权。

从主标签栏点「+」选择「飞书需求台」，也可以从右侧栏打开。点「环境检查」，逐条复制你需要的安装与登录命令，在终端中核对后运行。插件安装和更新无需飞书账号。

| 要做什么 | 需要的工具 |
| --- | --- |
| 查看本人待办、排期、工作项详情 | [Meegle CLI](https://github.com/larksuite/meegle-cli) 和本人的飞书项目权限 |
| 预览 Docx 和 Wiki 文档 | [飞书 CLI](https://github.com/larksuite/cli) 用户授权和原文访问权 |
| 派发任务 | 在 Orca 中启用已登录的本机 Agent，准备好本地工作区，并安装 Orca CLI |

## 首次连接

已在命令行登录的用户可以直接检查连接。桌面飞书和命令行工具各自管理登录状态。如果缺少命令行工具，可在有 Node.js 和 npm 的终端中按需安装。下列组合用 Node.js 22.12+ 测试。

```sh
npm install -g @lark-project/meegle@1.0.1
meegle auth login
```

选择所在团队的站点，完成授权后点「重新检查」和「刷新待办」。读取文档时再配置飞书 CLI。仅在没有应用配置时运行 `lark-cli config init`，使用所在组织允许的应用。

```sh
npm install -g @larksuite/cli@1.0.60
lark-cli auth status --json
```

缺少用户授权时，在终端中运行以下命令，核对登录账号及只读权限。

```sh
lark-cli auth login --scope "docx:document:readonly wiki:node:retrieve"
```

- 工具已安装却找不到时，确认 Orca 与终端使用同一系统账号，完全退出并重新打开 Orca。Windows 可使用官方 npm 安装布局或独立可执行程序。Linux 使用 `orca-ide`。
- macOS 上已验证宿主和浏览器交互。Windows、Linux 的桌面端全流程仍需实机验证。只支持派发至本机工作区，排除 SSH、配对主机与 WSL。
- 项目待办和文档授权相互独立。两者应登录同一人的目标账号。检查通过仍需具体项目和文档的访问权。

## 日常使用

1. 在「我的待办」查找任务或粘贴项目单链接。按 ⌘ / Ctrl + K 可搜索工作项、栏目和工作区。工作流命名不同的团队可在「环境检查 → 流程分类」补充开发节点和缺陷类型。
2. 从工作项描述中的链接预览文档。勾选要使用的正文，最多 20 篇。阅读器会标记识别到的未展开素材和截断处，图片、画板、附件和复杂表格请核对原文。
3. 选择工作区，点击「交给 Agent」，核对分支、资料和完整指令。即使没有勾选文档，工作项的描述和其中的链接仍会传出。配置页预估用量，到 28 KiB 开始提醒。以预览最终显示的大小为准，上限 32 KiB。只有「确认启动」才发起派发。若回执超时，请先检查目标终端，避免重复启动。
4. 在「最近开发」查看本机派发记录，按周整理和导出 Markdown 周报。切换本周、上周可以恢复各周当前面板里的草稿。生成时覆盖了手写内容可撤销最近一次替换。草稿只在当前面板内保留，关闭前请导出。

## 更新与数据迁移

从 0.6.2 使用同一插件标识更新时，可直接沿用本机设置和历史记录。先保存临时周报草稿。

**已在 0.6.2 之前安装的用户**　先核对 Orca 中的插件标识。如果之前的发布者不同，请保留旧安装，在旧版的「环境检查 → 迁移本机数据」中导出，再停用旧版并从上方地址安装。新版预览并导入后，重新打开工作台，核对星标、栏目、模板和工作区关联。两个发布者的本地数据相互独立。

- **社区目录安装**　使用 Orca 的 Updates 页面。启用自动更新后，新版本仍有检查和等待时间。新增权限需要重新确认。
- **Git URL 安装**　从版本标签安装后，运行 `orca plugin update uvien.feishu-desk` 跟进新版本，Linux 使用 `orca-ide`。指定完整提交号会固定版本。
- **本地文件夹安装**　更新会重新复制原目录。先替换该目录的内容，再更新插件。若有上一版，可在 Installed 菜单选择 Roll back。
- **从本地版迁移**　本地版和 GitHub 版使用不同的存储。先用发布 ZIP 解压后的内容更新本地版至支持迁移的版本，再在「环境检查 → 迁移本机数据」导出。保存好周报草稿，停用本地版，再从 GitHub 版预览并导入。核实数据前保留旧安装。已有星标、栏目、模板和派发记录按类别跳过，工作区关联按工作项跳过。若写入中断，已写入的部分会保留，重新预览后可补齐缺项。流程分类另行配置。

## 数据与权限

插件在本机调用官方工具，只读飞书项目和云文档。星标、个人模板、栏目、流程分类、工作区关联和最近 50 条派发记录保存在 Orca 本地存储中。记录包含工作项标题、标识、工作区、分支和时间。请妥善保管本机记录和导出文件。

工作项描述和勾选的正文会进入所选 Agent 的提示词。请先确认组织允许共享这些资料，并核对 Agent 的数据处理政策。请勿将敏感信息放入模板、问题反馈或公开截图。插件独立开发，与飞书及 Orca 官方无隶属关系。

## 开发

从主分支检出代码，使用 Node.js 22.12+、Git、zip、unzip、Bash、jq 和 sha256sum。测试使用合成数据，无需飞书账号。

```sh
npm ci --ignore-scripts
npm run check
npx playwright install --only-shell chromium
npm run test:ui
npm run check:orca
```

最后一步需要已安装的 Orca CLI。可打开 `dist/preview.html` 离线体验。Git 标签只包含安装所需文件，源码、测试和发布工作流在主分支维护。

[MIT License](LICENSE) · [版本记录](CHANGELOG.md)
