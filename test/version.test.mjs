import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('插件、npm 清单、锁文件、界面及发布说明指向同一版本', async () => {
  const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8')
  const { version } = JSON.parse(await read('orca-plugin.json'))
  const lock = JSON.parse(await read('package-lock.json'))
  assert.equal(JSON.parse(await read('package.json')).version, version)
  assert.equal(lock.version, version)
  assert.equal(lock.packages[''].version, version)
  assert.ok((await read('ui/index.html')).includes('<small id="deskVersion">v' + version + '</small>'))
  assert.equal((await read('CHANGELOG.md')).match(/^## (.+)$/m)?.[1], version)
})
