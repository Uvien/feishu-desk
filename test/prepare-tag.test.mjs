import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

/** 仅在临时仓库构造发布历史，隔离用户身份、签名设置和外部仓库路径。 */
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'plugin release-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = {
    PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  const options = { cwd, env, encoding: 'utf8' }
  const git = (...args) => execFileSync('git', args, options).trimEnd()
  const write = (path, data) => writeFileSync(join(cwd, path), data)
  const build = () => execFileSync(process.execPath, ['scripts/build.mjs'], options)
  const prepare = (...args) => spawnSync(process.execPath, ['scripts/prepare-tag.mjs', ...args], options)
  const reject = (rule, ...args) => {
    const result = prepare(...args)
    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stderr, rule)
  }
  git('init', '-q', '-b', 'main')
  for (const dir of ['scripts', 'src', 'ui', 'assets']) mkdirSync(join(cwd, dir))
  for (const name of ['build', 'prepare-tag', 'verify-release']) {
    const path = 'scripts/' + name + '.mjs'
    copyFileSync(new URL('../' + path, import.meta.url), join(cwd, path))
  }
  write('.gitignore', 'dist/\n')
  write('scripts/demo.js', 'window.deskDemo = true')
  write('src/worker.mjs', 'export default {}')
  write('ui/index.html', '<script src="app.js"></script>')
  write('ui/app.js', 'void 0')
  for (const path of ['README.md', 'LICENSE', 'CHANGELOG.md']) write(path, path)
  function snapshot(version, worker = 'export default {}') {
    write('package.json', JSON.stringify({ name: 'example', version }))
    write('orca-plugin.json', JSON.stringify({ id: 'example', version, main: 'src/worker.mjs' }))
    write('src/worker.mjs', worker)
    const paths = git('ls-files', '-co', '--exclude-standard').split('\n')
    git('update-index', '--add', '--', ...paths)
    const source = git('commit-tree', git('write-tree'), '-m', version)
    git('update-ref', 'refs/heads/main', source)
    return source
  }
  return { cwd, git, write, snapshot, build, prepare, reject }
}

test('首发只含安装文件，重复构建保留标签，升级仅沿发布历史串联', (t) => {
  const { cwd, git, snapshot, build, prepare, reject } = fixture(t)
  const source = snapshot('1.0.9')
  build()
  const zip = join(cwd, 'dist/feishu-desk.zip')
  const bytes = readFileSync(zip)
  const first = prepare('v1.0.9')
  assert.equal(first.status, 0, first.stderr)
  const tag = git('rev-parse', 'refs/tags/v1.0.9')
  const commit = git('rev-parse', 'v1.0.9^{commit}')
  assert.equal(git('cat-file', '-t', tag), 'tag')
  assert.equal(git('rev-list', '--parents', '-1', commit), commit)
  assert.match(git('show', '-s', '--format=%B', commit), new RegExp('Source: ' + source))
  assert.equal(git('ls-tree', '-r', '--name-only', commit), [
    'CHANGELOG.md', 'LICENSE', 'README.md', 'orca-plugin.json', 'src/worker.mjs', 'ui/app.js', 'ui/index.html',
  ].join('\n'))
  build()
  assert.deepEqual(readFileSync(zip), bytes)
  assert.match(prepare().stdout, /保留原标签/)
  assert.equal(git('rev-parse', 'refs/tags/v1.0.9'), tag)
  snapshot('1.0.9', 'export default { changed: true }')
  build()
  reject(/不可覆盖/)
  const next = snapshot('1.0.10')
  build()
  const upgrade = prepare('v1.0.10')
  assert.equal(upgrade.status, 0, upgrade.stderr)
  assert.equal(git('rev-parse', 'v1.0.10^'), commit)
  assert.equal(git('rev-parse', 'HEAD'), next)
  assert.equal(git('rev-parse', 'refs/tags/v1.0.9'), tag)
  snapshot('1.0.8')
  build()
  reject(/必须递增/)
  snapshot('1.0.9')
  build()
  reject(/必须递增/)
  assert.equal(git('tag', '--sort=version:refname'), 'v1.0.9\nv1.0.10')
})

test('参数异常、工作区改动、过期目录和损坏 ZIP 都不能产生标签', (t) => {
  const { git, snapshot, write, build, reject } = fixture(t)
  snapshot('1.0.0')
  build()
  reject(/清单/, 'v1.0.1')
  reject(/清单/, '')
  reject(/清单/, 'v1.0.0', 'extra')
  write('ui/app.js', 'void 1')
  reject(/提交/)
  write('ui/app.js', 'void 0')
  snapshot('1.0.0', 'export default { changed: true }')
  reject(/源文件不一致/)
  build()
  write('dist/feishu-desk.zip', 'broken')
  reject(/ZIP/)
  assert.equal(git('tag'), '')
})

test('标签写入失败不移动主分支，解除锁后可重试', (t) => {
  const { cwd, git, snapshot, build, write, prepare } = fixture(t)
  const source = snapshot('1.0.0')
  build()
  const lock = '.git/refs/tags/v1.0.0.lock'
  write(lock, '')
  assert.equal(prepare().status, 1)
  assert.equal(git('tag'), '')
  assert.equal(git('rev-parse', 'HEAD'), source)
  rmSync(join(cwd, lock))
  const retry = prepare()
  assert.equal(retry.status, 0, retry.stderr)
  assert.equal(git('tag'), 'v1.0.0')
})

test('发布步骤只在缺少 Release 时创建，重跑核对两个附件，异常时停止', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-step-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const workflow = readFileSync(new URL('../.github/workflows/check.yml', import.meta.url), 'utf8')
  const script = workflow.split('run: |\n').map(step => step.split('\n      - ')[0])
    .find(step => step.includes('gh release create'))
  assert.ok(script)
  // 用本地函数记录写操作，所有场景都不调用 GitHub 或 Git 远端。
  const mock = `
    git() { echo "git $*"; [[ "$SCENARIO" != push-failed ]]; }
    gh() {
      case "$1 $2" in
        "api --paginate")
          echo '[]'
          case "$SCENARIO" in
            error) return 1 ;;
            new|push-failed) return 0 ;;
            draft) echo '[{"tag_name":"v1.0.0","draft":true}]' ;;
            *) echo '[{"tag_name":"v1.0.0","draft":false}]' ;;
          esac ;;
        "release create") echo "gh $*" ;;
        "release download")
          mkdir published
          cp "$archive" SHA256SUMS published/
          case "$SCENARIO" in
            zip) echo changed >> "published/$archive" ;;
            checksum) echo changed >> published/SHA256SUMS ;;
          esac ;;
        *) return 1 ;;
      esac
    }
  `
  for (const scenario of ['new', 'same', 'draft', 'error', 'push-failed', 'zip', 'checksum']) {
    const dir = join(cwd, scenario)
    mkdirSync(join(dir, 'dist'), { recursive: true })
    writeFileSync(join(dir, 'dist/feishu-desk.zip'), 'synthetic')
    const result = spawnSync('bash', ['-ec', mock + script], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: dir, TAG: 'v1.0.0', SCENARIO: scenario },
    })
    assert.equal(result.status === 0, ['new', 'same'].includes(scenario), scenario + result.stderr)
    if (scenario === 'new') {
      assert.match(result.stdout, /git push origin refs\/tags\/v1\.0\.0\ngh release create v1\.0\.0 feishu-desk-v1\.0\.0\.zip SHA256SUMS --verify-tag/)
    } else if (scenario === 'push-failed') {
      assert.match(result.stdout, /git push/)
      assert.doesNotMatch(result.stdout, /gh release create/)
    } else {
      assert.doesNotMatch(result.stdout, /git push|gh release create/)
    }
  }
})
