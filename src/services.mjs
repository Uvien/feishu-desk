import { execFile } from 'node:child_process'
import { cliDirectories, resolveCli } from './platform.mjs'
import { homedir } from 'node:os'
import { delimiter } from 'node:path'
import { createMeegle } from './meegle.mjs'
import { createDocuments } from './documents.mjs'

const PROJECT_STATUS = ['meegle', 'auth', 'status', '--format', 'json']
const DOCS_STATUS = ['lark-cli', 'auth', 'status', '--json']
const INSTALLED = ['orca', 'agent', 'installed', '--json']

// null 仅匹配一个业务值，不能插入选项、切换身份或指定输出文件。
const allowed = [
  PROJECT_STATUS,
  DOCS_STATUS,
  INSTALLED,
  ['meegle', 'auth', 'status'],
  ['meegle', 'mywork', 'todo', '--action', 'todo', '--page-num', null, '--format', 'json'],
  ['meegle', 'workitem', 'get', '--project-key', null, '--work-item-id', null, '--format', 'json'],
  ['meegle', 'project', 'search', '--project-key', null, '--format', 'json'],
  ['meegle', 'url', 'decode', '--url', null, '--format', 'json'],
  ['lark-cli', 'docs', '+fetch', '--doc', null],
  ['lark-cli', 'docs', '+fetch', '--as', 'user', '--doc', null, '--doc-format', 'markdown', '--format', 'json'],
]

let directories

function remoteOrca() {
  const { ORCA_ENVIRONMENT, ORCA_PAIRING_CODE, ORCA_REMOTE_PAIRING } = process.env
  return Boolean(ORCA_PAIRING_CODE || ORCA_REMOTE_PAIRING || (ORCA_ENVIRONMENT && ORCA_ENVIRONMENT !== 'local'))
}

/** 只以参数数组调用白名单命令，错误中不透传命令行、响应或凭据。 */
export async function runCli(program, args) {
  if (!Array.isArray(args)) throw new Error('命令无效')
  const argv = [program, ...args]
  if (
    !argv.every((s) => typeof s === 'string' && s && !s.includes('\0')) ||
    !allowed.some(
      (rule) =>
        rule.length === argv.length &&
        rule.every((part, i) => (part === null ? !/^[-@]/.test(argv[i]) : part === argv[i])),
    )
  )
    throw new Error('命令无效')
  if (program === 'orca' && remoteOrca()) throw new Error('请先切换到本机 Orca。')

  const dirs = (directories ??= cliDirectories())
  const command = resolveCli(program, argv.slice(1), dirs)
  const env = {
    ...process.env,
    PATH: dirs.join(delimiter),
    LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
    LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
  }
  // Orca 启动器可按环境变量转交给其他程序，禁止重定向和自动加载脚本。
  if (process.platform === 'win32') {
    for (const key of Object.keys(env)) if (key !== 'PATH' && key.toUpperCase() === 'PATH') delete env[key]
  }
  delete env.ORCA_CLI_COMMAND
  delete env.ORCA_ENVIRONMENT
  delete env.ORCA_PAIRING_CODE
  delete env.ORCA_REMOTE_PAIRING
  delete env.BASH_ENV
  delete env.ENV
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  delete env.FEISHU_BOT_APP_SECRET
  return new Promise((resolve, reject) => {
    execFile(
      command.file,
      command.args,
      { shell: false, windowsHide: true, windowsVerbatimArguments: command.windowsVerbatimArguments, cwd: homedir(), env, timeout: 25000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (err, out, stderr) => {
        if (err) {
          const category = /401|登录过期|not logged|unauthorized/i.test(stderr)
            ? 'unauthorized'
            : /403|permission denied|无权限/i.test(stderr)
              ? 'permission denied'
              : 'CLI 未能完成请求'
          let code = err.code ?? (err.killed ? 'ETIMEDOUT' : null)
          if (code === 127 && /env:.*node.*(?:no such file|not found)/i.test(stderr)) code = 'NO_NODE'
          reject(Object.assign(new Error(category), { code }))
          return
        }
        try {
          resolve(JSON.parse(out))
        } catch {
          reject(new Error('CLI 输出格式无法识别'))
        }
      },
    )
  })
}

const pass = (message) => ({ ok: true, message })
const fail = (message) => ({ ok: false, message })

/** 独立检查本机登录态和 Agent 名单，结果只含固定文案，不访问工作项或文档。 */
export async function diagnostics(run = runCli) {
  // 用户可能刚安装了依赖，重新检查时应重新发现工具目录。
  if (run === runCli) directories = undefined
  async function check([program, ...args], inspect) {
    if (program === 'orca' && remoteOrca()) return fail('请切换到本机 Orca 后重试。')
    try {
      const reply = await run(program, args)
      const data = (program === 'orca' ? reply?.result : reply?.data) ?? reply
      const failed = [reply, data].some(
        (r) =>
          r?.error ||
          r?.ok === false ||
          r?.success === false ||
          (program === 'orca' && r?.hostId != null && r.hostId !== 'local') ||
          [r?.code, r?.err_code].some((code) => code != null && code !== 0 && code !== '0'),
      )
      if (!failed) return inspect(data)
    } catch (error) {
      if (error?.code === 'ENOENT') return fail(`找不到 ${program}，请检查安装路径并重启 Orca。`)
      if (error?.code === 'EACCES') return fail(`无法执行 ${program}，请检查安装和执行权限。`)
      if (error?.code === 'NO_NODE') return fail('找不到 Node.js，请检查安装路径并重启 Orca。')
      if (error?.code === 'ETIMEDOUT') return fail(`${program} 检查超时，请稍后重试。`)
    }
    if (program === 'orca') return fail('请打开本机 Orca，并在终端检查 orca agent installed --json。')
    if (program === 'lark-cli') return fail('请检查 lark-cli auth status --json，首次使用先运行 lark-cli config init。')
    return fail('请在终端运行 meegle auth status --format json 检查项目登录。')
  }

  const [project, docs, orca] = await Promise.all([
    check(PROJECT_STATUS, (data) =>
      data?.authenticated === true
        ? pass('飞书项目已登录。')
        : fail('飞书项目未登录或已过期，请运行 meegle auth login。'),
    ),
    check(DOCS_STATUS, (data) => {
      // 读取文档固定使用 --as user，应用身份可用不能证明用户已授权。
      const user = data?.identities?.user
      if (user?.status === 'not_configured') return fail('请先运行 lark-cli config init 配置应用。')
      if (user?.status === 'ready' || user?.status === 'needs_refresh') {
        if (user.tokenStatus === 'needs_refresh' || (user.status === 'needs_refresh' && user.tokenStatus == null))
          return pass('用户已登录，下次读取时将尝试续期。')
        if (user.tokenStatus == null || user.tokenStatus === 'valid') return pass('飞书文档用户已登录。')
      }
      return fail('请运行 lark-cli auth login，以用户身份授权读取文档。')
    }),
    check(INSTALLED, (data) => {
      if (!Array.isArray(data?.agents)) return fail('无法获取本机 Agent 列表，请检查 Orca CLI。')
      return data.agents.some((agent) => typeof agent?.id === 'string' && agent.id.trim())
        ? pass('本机有可用的 Agent。')
        : fail('未找到可用的 Agent，请安装并在 Orca 设置中启用。')
    }),
  ])
  return { project, docs, orca }
}

export function createServices(run = runCli) {
  return { project: createMeegle(run), documents: createDocuments(run) }
}
