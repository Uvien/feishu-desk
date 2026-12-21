import * as fs from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const name = '飞书需求台'
const editorId = 'desk-tab'
export const pluginKeyPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\.feishu-desk$/

export const launcherFile = (home = homedir()) => join(home, '.feishu-desk-launcher', name)

/** 只创建空启动文件。重复运行时不覆盖同名文件，也不沿软链进入其他目录。 */
export function prepare(file, disk = fs) {
  const dir = dirname(file)
  disk.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!disk.lstatSync(dir).isDirectory()) throw new Error('启动目录不能是软链。')
  try {
    disk.writeFileSync(file, '', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const item = disk.lstatSync(file)
    if (!item.isFile() || item.size !== 0) throw new Error('启动路径已被占用，仅可复用普通空文件。')
  }
}


/** 仅匹配本机已登记该文件名的来源，显式指定时不回退。 */
export function selectPlugin(plugins, requested) {
  if (!Array.isArray(plugins)) throw new Error('无法读取本机 Orca 插件列表，请检查桌面端与 CLI 版本。')
  const target = requested ? `插件「${requested}」` : '飞书需求台插件'
  const enabled = plugins.filter((plugin) =>
    typeof plugin?.pluginKey === 'string' && pluginKeyPattern.test(plugin.pluginKey) &&
    (requested === undefined || plugin.pluginKey === requested) &&
    ['idle', 'running'].includes(plugin.status)
  )
  if (!enabled.length) throw new Error(`请先在本机 Orca 安装并启用${target}。`)

  const candidates = new Set()
  for (const { pluginKey, customEditors } of enabled) {
    if (!Array.isArray(customEditors)) continue
    const editor = customEditors.find((item) => item?.id === editorId)
    if (Array.isArray(editor?.filenames) && editor.filenames.includes(name)) candidates.add(pluginKey)
  }
  if (!candidates.size) {
    throw new Error(`${target}尚未登记「${name}」文件名，请先更新插件。`)
  }
  if (candidates.size > 1) {
    const keys = [...candidates].sort().join('、')
    throw new Error(`检测到多个可用的飞书需求台插件（${keys}）。请只启用一个来源，或用 npm run open -- --plugin <插件标识> 指定。`)
  }
  const [key] = candidates
  return key
}


export function checkOpened(opened, key, file) {
  if (opened?.kind !== 'editor' || opened.editorId !== editorId ||
      opened.pluginKey !== key || opened.filePath !== file) {
    throw new Error('Orca 未确认打开飞书需求台编辑器。')
  }
}

/** 只允许本机插件查询和固定路径的命名标签。页面不提供插件标识、路径或额外参数。 */
export function launcherCommand(args) {
  if (args[0] !== 'plugin' || args.at(-3) !== '--environment' ||
      args.at(-2) !== 'local' || args.at(-1) !== '--json') return false
  if (args[1] === 'list') return args.length === 5
  return args.length === 8 && args[1] === 'open' && pluginKeyPattern.test(args[2]) &&
    args[3] === '--editor' && args[4] === launcherFile()
}

export async function openNamedTab(run, disk = fs) {
  const local = ['--environment', 'local', '--json']
  const call = async (...args) => {
    try {
      const reply = await run('orca', ['plugin', ...args, ...local])
      if (reply?.ok === true) return reply.result
    } catch {
      // 不将宿主报错中的本机路径和其他插件信息带回面板。
    }
    throw new Error('无法打开主标签，请检查本机 Orca CLI。仍可在侧栏使用需求台。')
  }
  const list = await call('list')
  const key = selectPlugin(list?.plugins)
  const file = launcherFile()
  try {
    prepare(file, disk)
  } catch {
    throw new Error('无法安全使用主目录中的启动文件，请检查同名文件和目录权限。')
  }
  checkOpened(await call('open', key, '--editor', file), key, file)
  return { opened: true }
}
