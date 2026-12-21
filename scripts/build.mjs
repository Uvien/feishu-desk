import { execFileSync } from 'node:child_process'
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'dist')
await mkdir(output, { recursive: true })
const stage = await mkdtemp(join(output, '.build-'))
const plugin = join(stage, 'plugin')
const archive = 'feishu-desk.zip'

/** 从插件入口生成离线预览，演示数据只注入预览页面。 */
async function preview(files) {
  let html = await readFile(join(plugin, 'ui/index.html'), 'utf8')
  let demo = await readFile(join(root, 'scripts/demo.js'), 'utf8')
  // 离线预览与安装包使用同一个无依赖分段函数。
  if (files.includes('src/sections.mjs')) {
    const { splitSections } = await import('../src/sections.mjs')
    demo = splitSections.toString() + '\n' + demo
  }
  for (const file of files.filter((p) => /^ui\/.*\.(css|js)$/.test(p))) {
    const name = file.slice(3)
    const style = file.endsWith('.css')
    const needle = style
      ? '<link rel="stylesheet" href="' + name + '">'
      : '<script src="' + name + '"></script>'
    if (!html.includes(needle)) throw new Error('缺少资源入口 ' + name)
    const code = await readFile(join(plugin, file), 'utf8')
    const inject = name === 'app.js' ? '<script>' + demo + '</script>' : ''
    html = html.replace(needle, () =>
      style ? '<style>' + code + '</style>' : inject + '<script>' + code + '</script>',
    )
  }
  return html
}

try {
  // 源码和清单在仓库根目录，只打包运行文件。保留软链供校验器拒绝，避免跟随到目录外。
  const verify = join(root, 'scripts/verify-release.mjs')
  await mkdir(plugin)
  for (const file of ['orca-plugin.json', 'README.md', 'LICENSE', 'CHANGELOG.md', 'src', 'ui', 'assets']) {
    await cp(join(root, file), join(plugin, file), { recursive: true, verbatimSymlinks: true })
  }
  execFileSync(process.execPath, [verify, plugin], { stdio: 'inherit' })
  const files = (await readdir(plugin, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(plugin, join(entry.parentPath, entry.name)))
    .sort()
  await writeFile(join(stage, 'preview.html'), await preview(files))

  // ZIP 的时间、权限和文件顺序固定，避免本地检出时间影响校验和。
  const stamp = new Date('2000-01-01T00:00:00Z')
  for (const file of files) {
    await chmod(join(plugin, file), 0o644)
    await utimes(join(plugin, file), stamp, stamp)
  }
  execFileSync('zip', ['-q', '-X', join(stage, archive), ...files], {
    cwd: plugin, env: { ...process.env, TZ: 'UTC' },
  })
  execFileSync(process.execPath, [verify, plugin, join(stage, archive)], { stdio: 'inherit' })

  await rm(join(output, 'plugin'), { force: true, recursive: true })
  for (const name of ['plugin', archive, 'preview.html']) await rename(join(stage, name), join(output, name))
  console.log('dist/plugin · dist/feishu-desk.zip · dist/preview.html')
} finally {
  await rm(stage, { force: true, recursive: true })
}
