import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHits, appendHits, filterHits, hitRuleLabel, repushText, HITS_MAX } from '../src/rulehist.js';

const hit = (who, kind, id, text) => ({
  rule: { id: (who || '').toLowerCase() + '|' + kind, assignee: who, kind, enabled: true },
  alert: { key: id + '|' + kind, id, kind, assignee: who, tone: 'bad', text },
});

test('appendHits：新命中在最前、字段压平、截断文本', () => {
  const l = appendHits([], [hit('manong', 'blocked', 't_1', '任务一 阻塞了')], 1000);
  assert.equal(l.length, 1);
  assert.deepEqual(l[0], { ts: 1000, rid: 'manong|blocked', assignee: 'manong', kind: 'blocked', key: 't_1|blocked', taskId: 't_1', text: '任务一 阻塞了', tone: 'bad' });
  const l2 = appendHits(l, [hit('', 'done', 't_2', 'x'.repeat(300))], 2000);
  assert.equal(l2.length, 2);
  assert.equal(l2[0].rid, '|done');
  assert.equal(l2[0].text.length, 200);
  assert.ok(l2[0].text.endsWith('…'));
  assert.equal(l2[1].taskId, 't_1');
});

test('appendHits：坏输入跳过、空返回原列表、最多 200 条', () => {
  assert.deepEqual(appendHits('garbage', [null, {}], 1), []);
  let l = [];
  for (let i = 0; i < 205; i++) l = appendHits(l, [hit('m', 'blocked', 't_' + i, 'e' + i)], i);
  assert.equal(l.length, HITS_MAX);
  assert.equal(l[0].taskId, 't_204');
  assert.equal(l[199].taskId, 't_5');
});

test('parseHits：脏数据与缺 rid 丢弃', () => {
  assert.deepEqual(parseHits('no'), []);
  assert.deepEqual(parseHits('{"a":1}'), []);
  const l = parseHits(JSON.stringify([{ ts: 5, rid: 'a|blocked', text: '  hi\n there ' }, { ts: 1 }, null]));
  assert.equal(l.length, 1);
  assert.equal(l[0].text, 'hi there');
  assert.equal(l[0].taskId, '');
});

test('filterHits：关键词（标题/任务号/负责人）与事件类型', () => {
  const l = appendHits([], [hit('manong', 'blocked', 't_9', '登录按钮挂了')], 1);
  const l2 = appendHits(l, [hit('jiucai', 'done', 't_10', '报告完成')], 2);
  assert.equal(filterHits(l2, {}).length, 2);
  assert.equal(filterHits(l2, { kind: 'blocked' })[0].taskId, 't_9');
  assert.equal(filterHits(l2, { q: '登录' })[0].taskId, 't_9');
  assert.equal(filterHits(l2, { q: 'T_10' })[0].taskId, 't_10');
  assert.equal(filterHits(l2, { q: 'jiucai' })[0].taskId, 't_10');
  assert.equal(filterHits(l2, { q: 'jiucai', kind: 'blocked' }).length, 0);
});

test('hitRuleLabel / repushText：文案与无正文返回 null', () => {
  assert.equal(hitRuleLabel({ assignee: 'manong', kind: 'blocked' }), 'manong · 阻塞');
  assert.equal(hitRuleLabel({ assignee: '', kind: 'zombie' }), '任意 · 僵尸占位');
  assert.equal(hitRuleLabel({ assignee: 'x', kind: 'weird' }), 'x · weird');
  const r = repushText({ assignee: 'manong', kind: 'stale', taskId: 't_3', text: '运行 70 分钟没动静' });
  assert.deepEqual(r, { title: 'FlowLens 规则 · manong · 运行超时（t_3）', body: '运行 70 分钟没动静' });
  assert.equal(repushText({ text: '  ' }), null);
  assert.equal(repushText(null), null);
});
