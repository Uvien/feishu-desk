import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPrompt, createHandoffTicket, selectedDocuments } from '../src/handoff.mjs'

test('交接票据绑定面板，失败不释放认领权，复核时仍需在有效期内', () => {
  const ticket = createHandoffTicket({
    workspaceId: 'w', agent: 'a', panelId: 'p', expires: 100, fingerprint: 'main', prompt: '核对范围',
  })
  assert.throws(() => ticket.claim('other', 1), /面板/)
  assert.deepEqual(ticket.claim('p', 2), { workspaceId: 'w', agent: 'a', prompt: '核对范围' })
  assert.throws(() => ticket.verify('changed', 3), /工作区/)
  assert.throws(() => ticket.claim('p', 4), /已使用/)
  assert.throws(() => ticket.verify('main', 100), /过期/)
})

test('正文只取指定快照的章节，交接指令中的引用不递归展开', () => {
  const cache = new Map([[0, {
    snapshot: 'revision', content: '第一节第二节', sections: [{ start: 0, end: 3 }, { start: 3, end: 6 }],
  }]])
  const ref = { index: 0, snapshot: 'revision', sections: [1] }
  assert.throws(() => selectedDocuments([{ ...ref, snapshot: 'other' }], cache), /刷新/)
  const docs = selectedDocuments([ref], cache)
  const prompt = buildPrompt({ id: '1', title: '{{workspace}}' }, docs, '{{workitem.title}}', { name: '目标区' })
  assert.match(prompt, /第二节/)
  assert.doesNotMatch(prompt, /第一节|目标区/)
  assert.equal(cache.get(0).content, '第一节第二节')
})
