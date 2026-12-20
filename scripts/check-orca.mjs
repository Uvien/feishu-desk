import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cli = process.env.ORCA_CLI_COMMAND ||
  (process.env.ORCA_DEV_REPO_ROOT ? 'orca-dev' : process.platform === 'linux' ? 'orca-ide' : 'orca')
for (const cmd of ['validate', 'check', 'inspect']) {
  const { ok, result } = JSON.parse(execFileSync(cli, ['plugin', cmd, 'dist/plugin', '--json']))
  if (!ok || !result.valid) throw new Error('Orca 插件检查失败 ' + cmd)
  console.log(cmd, result.plugin.version, result.contentHash || '')
}

// 模拟宿主只挂载临时副本，安装包始终不包含测试文件。
const dir = await mkdtemp(join(tmpdir(), 'feishu-desk-check-'))
try {
  await cp('dist/plugin', dir, { recursive: true })
  await mkdir(join(dir, 'test'))
  await cp('test/host.test.ts', join(dir, 'test/host.test.ts'))
  execFileSync(cli, ['plugin', 'test', dir, '--json'], { stdio: 'inherit' })
} finally {
  await rm(dir, { recursive: true, force: true })
}
