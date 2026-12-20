import { accessSync, constants, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

/** 桌面应用可能没有终端的 PATH。排除相对目录、当前目录和项目依赖中的启动器。 */
export function cliDirectories(platform = process.platform, env = process.env, home = homedir()) {
  const windows = platform === 'win32'
  const { dirname, isAbsolute, join, resolve, delimiter } = windows ? win32 : posix
  const paths = (env.PATH || env.Path || '').split(delimiter)
  const usable = (dir) =>
    isAbsolute(dir) && !dir.includes(delimiter) &&
    (!windows || /^[a-z]:[\\/]/i.test(dir)) &&
    resolve(dir).toLowerCase() !== resolve(process.cwd()).toLowerCase() &&
    !/[\\/]node_modules[\\/]\.bin(?:[\\/]|$)/i.test(resolve(dir))
  if (windows) {
    if (env.APPDATA) paths.push(join(env.APPDATA, 'npm'))
    if (env.LOCALAPPDATA) paths.push(join(env.LOCALAPPDATA, 'Programs', 'Orca', 'resources', 'bin'))
    if (env.ProgramFiles) paths.push(join(env.ProgramFiles, 'nodejs'), join(env.ProgramFiles, 'Orca', 'resources', 'bin'))
    paths.push(join(home, '.local', 'bin'), join(home, '.npm-global'))
    const unquoted = paths.map((dir) => dir.replace(/^"([^"]+)"$/, '$1'))
    return [...new Set(unquoted.filter(usable))]
  }

  paths.push(join(home, '.local/bin'), join(home, '.npm-global/bin'), join(home, '.volta/bin'))
  if (platform === 'darwin') paths.push('/opt/homebrew/bin', '/opt/homebrew/opt/node@22/bin', '/usr/local/opt/node@22/bin')
  paths.push('/usr/local/bin', '/usr/bin', '/bin')
  const dirs = new Set(paths.filter(usable))
  for (const dir of [...dirs]) {
    try {
      const bin = dirname(realpathSync(join(dir, 'node')))
      if (usable(bin)) dirs.add(bin)
    } catch {
      // 该目录没有 Node。
    }
  }
  for (const [root, suffix] of [
    ['.nvm/versions/node', 'bin'],
    ['.local/share/fnm/node-versions', 'installation/bin'],
    ['Library/Application Support/fnm/node-versions', 'installation/bin'],
    ['.local/share/mise/installs/node', 'bin'],
    ['.asdf/installs/nodejs', 'bin'],
  ]) {
    const base = join(home, root)
    if (!usable(base)) continue
    try {
      const versions = readdirSync(base).filter((v) => /^v?\d+\.\d+\.\d+$/.test(v))
      versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      for (const version of versions) dirs.add(join(base, version, suffix))
    } catch {
      // 版本管理器按需安装。
    }
  }
  return [...dirs]
}

const npmEntry = {
  meegle: 'node_modules/@lark-project/meegle/bin/meegle.js',
  'lark-cli': 'node_modules/@larksuite/cli/scripts/run.js',
}

/** Linux 的 orca 是读屏器，执行和排障提示都要使用 IDE 的命令名。 */
export function cliName(program, platform = process.platform) {
  return program === 'orca' && platform === 'linux' ? 'orca-ide' : program
}

/** 调用方先校验命令白名单。Windows 上 npm 的脚本通过 node.exe 直接接收独立参数。 */
export function resolveCli(program, args, dirs, platform = process.platform) {
  let denied = false
  function exists(file, mode = constants.X_OK) {
    try {
      accessSync(file, mode)
      return statSync(file).isFile()
    } catch (error) {
      if (error.code === 'EACCES') denied = true
      return false
    }
  }

  if (platform === 'win32') {
    let needsNode = false
    for (const dir of dirs) {
      const file = win32.join(dir, program + '.exe')
      if (exists(file)) return { file, args }
      if (Object.hasOwn(npmEntry, program)) {
        const entry = win32.join(dir, npmEntry[program])
        if (!exists(entry, constants.R_OK)) continue
        const node = dirs.map((path) => win32.join(path, 'node.exe')).find((path) => exists(path))
        if (node) return { file: node, args: [entry, ...args] }
        needsNode = true
      }
      // 仅允许固定的本机 Agent 查询走 Orca 的批处理入口，绝不拼接用户数据。
      if (program === 'orca' && args.length === 3 && args.join(' ') === 'agent installed --json') {
        const launcher = win32.join(dir, 'orca.cmd')
        const root = process.env.SystemRoot || 'C:\\Windows'
        if (!/["%!^&|<>\r\n]/.test(launcher) && exists(launcher, constants.R_OK)) {
          return {
            file: win32.join(root, 'System32', 'cmd.exe'),
            args: ['/d', '/s', '/c', '""' + launcher + '" agent installed --json"'],
            windowsVerbatimArguments: true,
          }
        }
      }
    }
    if (needsNode) throw Object.assign(new Error('找不到 Node.js'), { code: 'NO_NODE' })
  } else {
    const name = cliName(program, platform)
    const candidates = dirs.map((dir) => posix.join(dir, name))
    if (program === 'orca' && platform === 'darwin') {
      const bundled = 'Applications/Orca.app/Contents/Resources/bin/orca'
      candidates.push(posix.join('/', bundled), posix.join(homedir(), bundled))
    }
    const file = candidates.find((path) => exists(path))
    if (file) return { file, args }
  }
  if (denied) throw Object.assign(new Error('没有执行权限'), { code: 'EACCES' })
  throw Object.assign(new Error('找不到 ' + cliName(program, platform)), { code: 'ENOENT' })
}
