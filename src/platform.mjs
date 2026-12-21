import { accessSync, constants, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

// Windows Worker 的环境副本区分大小写，系统提供的变量名可能混写。
function windowsValue(env, name) {
  const key = Object.keys(env).find((key) => key.toUpperCase() === name && env[key])
  return env[name] || (key && env[key])
}

function localDrive(path) {
  return /^[a-z]:[\\/]/i.test(path) && !/[:;"<>|?*\x00-\x1f]/.test(path.slice(2))
}

/** 桌面应用可能没有终端的 PATH。仅补充本地安装目录，保留显式 PATH 的顺序。 */
export function cliDirectories(platform = process.platform, env = process.env, home = homedir()) {
  const windows = platform === 'win32'
  const { dirname, isAbsolute, join, resolve, delimiter } = windows ? win32 : posix
  const cwd = resolve(process.cwd()).toLowerCase()
  const paths = ((windows ? windowsValue(env, 'PATH') : env.PATH) || '').split(delimiter)
  const usable = (dir) =>
    isAbsolute(dir) && !dir.includes(delimiter) && !/[\x00-\x1f]/.test(dir) &&
    (!windows || localDrive(dir)) &&
    resolve(dir).toLowerCase() !== cwd &&
    !/[\\/]node_modules[\\/]\.bin(?:[\\/]|$)/i.test(resolve(dir))
  const managers = []
  if (windows) {
    const roaming = windowsValue(env, 'APPDATA') || join(home, 'AppData', 'Roaming')
    const local = windowsValue(env, 'LOCALAPPDATA') || join(home, 'AppData', 'Local')
    paths.push(join(roaming, 'npm'), join(local, 'Volta', 'bin'))
    for (const base of [join(local, 'Programs'), windowsValue(env, 'PROGRAMFILES'), windowsValue(env, 'PROGRAMFILES(X86)')]) {
      if (base) paths.push(join(base, 'nodejs'), join(base, 'Orca', 'resources', 'bin'))
    }
    paths.push(join(home, '.local', 'bin'), join(home, '.npm-global'))
    managers.push([join(roaming, 'fnm/node-versions'), 'installation'])
  } else {
    paths.push(join(home, '.local/bin'), join(home, '.npm-global/bin'), join(home, '.volta/bin'))
    if (platform === 'darwin') {
      paths.push('/opt/homebrew/bin')
      for (const prefix of ['/opt/homebrew', '/usr/local']) {
        paths.push(join(prefix, 'opt/node@24/bin'), join(prefix, 'opt/node@22/bin'))
      }
      managers.push([join(home, 'Library/Application Support/fnm/node-versions'), 'installation/bin'])
    }
    paths.push('/usr/local/bin', '/usr/bin', '/bin')
    if (platform === 'linux') paths.push('/snap/bin')
    managers.push(
      [join(home, '.nvm/versions/node'), 'bin'],
      [join(home, '.local/share/fnm/node-versions'), 'installation/bin'],
      [join(home, '.local/share/mise/installs/node'), 'bin'],
      [join(home, '.asdf/installs/nodejs'), 'bin'],
    )
  }

  const dirs = new Set()
  /** 目录别名和版本管理器生成的路径同样不能指向项目启动器。 */
  function addDirectory(dir) {
    if (!usable(dir) || dirs.has(resolve(dir))) return
    try {
      if (!usable(realpathSync(dir))) return
    } catch {
      // 安装目录可能还未创建，查找工具时再检查文件权限。
    }
    dirs.add(resolve(dir))
  }
  for (const path of paths) addDirectory(windows ? path.trim().replace(/^"([^"]+)"$/, '$1') : path)
  for (const dir of [...dirs]) {
    try {
      const bin = dirname(realpathSync(join(dir, windows ? 'node.exe' : 'node')))
      if (usable(bin)) dirs.add(bin)
    } catch {
      // 该目录没有 Node。
    }
  }
  for (const [base, suffix] of managers) {
    if (!usable(base)) continue
    try {
      const versions = readdirSync(base).filter((v) => /^v?\d+\.\d+\.\d+$/.test(v))
      versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      for (const version of versions) addDirectory(join(base, version, suffix))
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
      if (error.code === 'EACCES' || error.code === 'EPERM') denied = true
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
        const root = windowsValue(process.env, 'SYSTEMROOT') || 'C:\\Windows'
        if (localDrive(root) && localDrive(launcher) && !/[%!^&]/.test(launcher) && exists(launcher, constants.R_OK)) {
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
