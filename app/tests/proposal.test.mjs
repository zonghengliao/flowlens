import test from 'node:test';
import assert from 'node:assert/strict';
import { proposalPrompt, parseProposal, PROPOSAL_TITLE_MAX } from '../src/proposal.js';

test('proposalPrompt: 包含需求/名单/看板，且不以 - 开头', () => {
  const p = proposalPrompt({ req: '修登录样式', assignees: ['manong', 'laoliu'], board: 'dev', project: 'flowlens' });
  assert.ok(p.includes('修登录样式'));
  assert.ok(p.includes('manong、laoliu'));
  assert.ok(p.includes('dev'));
  assert.ok(p.includes('flowlens'));
  assert.ok(!p.startsWith('-'));
  assert.ok(p.includes('严格 JSON'));
});

test('proposalPrompt: 带上一版提案时要求在此基础上修改', () => {
  const p = proposalPrompt({ req: '补验收标准', prev: { title: 'T', body: 'B', assignee: 'manong' }, assignees: ['manong'], board: 'dev' });
  assert.ok(p.includes('上一版提案'));
  assert.ok(p.includes('"title":"T"'));
  assert.ok(p.includes('修改'));
});

test('parseProposal: 纯 JSON 正常解析', () => {
  const r = parseProposal('{"title":"修样式","body":"验收：按钮居中","assignee":"manong","rationale":"改前端"}', ['manong', 'laoliu']);
  assert.equal(r.ok, true);
  assert.deepEqual(r.prop, { title: '修样式', body: '验收：按钮居中', assignee: 'manong', rationale: '改前端' });
});

test('parseProposal: 容忍代码块围栏与前后说明文字', () => {
  const t = '好的，提案如下：\n```json\n{"title":"做页面","body":"说明 {含大括号} 也行","assignee":"laoliu"}\n```\n以上。';
  const r = parseProposal(t, ['laoliu']);
  assert.equal(r.ok, true);
  assert.equal(r.prop.title, '做页面');
  assert.equal(r.prop.body, '说明 {含大括号} 也行');
  assert.equal(r.prop.assignee, 'laoliu');
});

test('parseProposal: 指派不在白名单时丢弃而不是乱指派', () => {
  const r = parseProposal('{"title":"T","body":"B","assignee":"ghost"}', ['manong']);
  assert.equal(r.ok, true);
  assert.equal(r.prop.assignee, '');
});

test('parseProposal: 非 JSON / 缺标题 / 非对象都返回 ok:false', () => {
  for (const bad of ['我觉得应该做这个', '', '{"body":"只有说明"}', '[1,2,3]', '{broken']) {
    const r = parseProposal(bad, ['manong']);
    assert.equal(r.ok, false, bad);
    assert.ok(r.error && r.error.length > 0);
  }
});

test('parseProposal: 超长标题被截到上限', () => {
  const r = parseProposal(JSON.stringify({ title: 'x'.repeat(500), body: 'b' }), []);
  assert.equal(r.ok, true);
  assert.equal(r.prop.title.length, PROPOSAL_TITLE_MAX);
});
