import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const git = (...args) => execFileSync('git', args, { cwd:root, encoding:'utf8' }).trimEnd()
const { version } = JSON.parse(readFileSync(join(root, 'orca-plugin.json')))
const tag = 'v' + version
if (!/^v\d+\.\d+\.\d+$/.test(tag) || (process.argv[2] && process.argv[2] !== tag)) {
  throw new Error('目标版本与清单不一致')
}
if (git('branch', '--show-current') !== 'main' || git('status', '--porcelain')) {
  throw new Error('请先在 main 提交全部改动')
}
const source = git('rev-parse','HEAD')
const dir = join(root,'dist','plugin')
execFileSync(process.execPath, [join(root,'scripts/verify-release.mjs'),dir,join(root,'dist/feishu-desk.zip')],{stdio:'inherit'})

// 只从主分支已提交的目录建树，构建目录仅作为逐字节校验的依据。
const listing = git('ls-tree',source,'--','src','ui','assets','LICENSE','README.md','CHANGELOG.md','orca-plugin.json')
const tree = execFileSync('git', ['mktree'], { cwd:root, input:listing + '\n', encoding:'utf8' }).trim()
const files = readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e => e.isFile())
  .map(e => join(e.parentPath,e.name)).sort()
const hashes = git('hash-object','--no-filters','--',...files).split('\n')
const expected = files.map((path,i) => '100644 blob ' + hashes[i] + '\t' + relative(dir,path)).sort()
const actual = git('ls-tree','-rz',tree).split('\0').filter(Boolean).sort()
if (expected.join('\0') !== actual.join('\0')) throw new Error('发布目录和源文件不一致')

const tags = git('tag','--list','v*','--sort=-version:refname').split('\n').filter(t => /^v\d+\.\d+\.\d+$/.test(t))
if (tags.includes(tag)) {
  if (git('rev-parse', tag + '^{tree}') !== tree) throw new Error('已发布的标签不可覆盖，请递增版本')
  console.log(tag, '内容一致，保留原标签')
} else {
  if (tags.length && tag.localeCompare(tags[0],'en',{numeric:true}) <= 0) throw new Error('版本必须递增')
  const parents = tags.length ? ['-p',git('rev-parse',tags[0]+'^{commit}')] : []
  const message = 'Feishu Desk ' + tag + '\n\nSource: ' + source
  const commit = git('commit-tree',tree,...parents,'-m',message)
  git('tag','-a',tag,'-m',message,commit)
  console.log(tag,commit)
}
