#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const name = '飞书需求台'
const cli = process.env.ORCA_CLI_COMMAND ||
  (process.env.ORCA_DEV_REPO_ROOT ? 'orca-dev' : process.platform === 'linux' ? 'orca-ide' : 'orca')

/** 只创建空启动文件。重复运行时不覆盖同名文件，也不沿软链进入其他目录。 */
function prepare(file, disk) {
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

/** 显式选择本机，避免配对环境把本地路径发往其他主机。 */
function pluginCommand(args, spawn) {
  const { status, stdout, error } = spawn(cli, ['plugin', ...args, '--environment', 'local', '--json'], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (error) throw error
  let reply
  try {
    reply = JSON.parse(stdout)
  } catch {
    throw new Error('无法读取 Orca CLI 返回的 JSON，请检查本机桌面端与 CLI 版本。')
  }
  if (status !== 0 || !reply?.ok) {
    throw new Error('Orca plugin ' + args[0] + ' 失败，错误码 ' + (reply?.error?.code || status))
  }
  return reply.result
}

/** 可单独分发。路径只取决于用户主目录，与工作区和脚本位置无关。 */
export function openDesk(args, { home = homedir(), disk = fs, spawn = spawnSync } = {}) {
  const { values } = parseArgs({
    args,
    options: {
      plugin: { type: 'string', default: 'zhongfenguai.feishu-desk' },
      'prepare-only': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
    },
  })
  const key = values.plugin
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.feishu-desk$/.test(key)) throw new Error('请指定飞书需求台的插件标识。')
  if (!isAbsolute(home)) throw new Error('无法确定用户主目录。')
  const file = join(home, '.feishu-desk-launcher', name)
  if (values['dry-run']) return file
  if (values['prepare-only']) {
    prepare(file, disk)
    return file
  }

  // 以宿主实际登记的文件名为准，防止源码已更新、安装副本仍只识别旧扩展名。
  const { plugins } = pluginCommand(['list'], spawn)
  const plugin = plugins.find((p) => p.pluginKey === key)
  if (!plugin || !['idle', 'running'].includes(plugin.status)) {
    throw new Error('请先在本机 Orca 确认 ' + key + ' 已安装并启用。')
  }
  const editor = plugin.customEditors?.find((item) => item.id === 'desk-tab')
  if (!editor?.filenames?.includes(name)) {
    throw new Error('已安装的插件尚未登记「飞书需求台」文件名，请先更新插件。')
  }

  prepare(file, disk)
  const opened = pluginCommand(['open', key, '--editor', file], spawn)
  if (
    opened?.kind !== 'editor' || opened.editorId !== editor.id ||
    opened.pluginKey !== key || opened.filePath !== file
  ) {
    throw new Error('Orca 未确认打开飞书需求台编辑器。')
  }
  return file
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(openDesk(process.argv.slice(2)))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
