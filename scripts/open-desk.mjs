#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import { checkOpened, launcherFile, pluginKeyPattern, prepare, selectPlugin } from '../src/launcher.mjs'

const cli = process.env.ORCA_CLI_COMMAND ||
  (process.env.ORCA_DEV_REPO_ROOT ? 'orca-dev' : process.platform === 'linux' ? 'orca-ide' : 'orca')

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

export function openDesk(args, { home = homedir(), disk = fs, spawn = spawnSync } = {}) {
  const { values } = parseArgs({
    args,
    options: {
      plugin: { type: 'string' },
      'prepare-only': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
    },
  })
  if (values.plugin !== undefined && !pluginKeyPattern.test(values.plugin)) {
    throw new Error('请用 --plugin 指定有效的飞书需求台插件标识，如 example.feishu-desk。')
  }
  if (!isAbsolute(home)) throw new Error('无法确定用户主目录。')
  const file = launcherFile(home)
  if (values['dry-run']) return file
  if (values['prepare-only']) {
    prepare(file, disk)
    return file
  }

  const list = pluginCommand(['list'], spawn)
  const key = selectPlugin(list?.plugins, values.plugin)
  prepare(file, disk)
  const opened = pluginCommand(['open', key, '--editor', file], spawn)
  checkOpened(opened, key, file)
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
