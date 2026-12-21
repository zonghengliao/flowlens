import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSearch, matchSearch, searchSummary, searchSuggest, hasLogErr } from '../src/searchops.js';

const N = (o) => Object.assign({ id: 't_1', title: '修一下按钮', status: 'running', assignee: 'manong', priority: 0, failures: 0, usage: null, events: [], runs: [] }, o);

test('parseSearch：六个操作符 + 取反 + 引号', () => {
  const p = parseSearch('status:RUNNING assignee:manong priority:>=2 cost:>1 failed:>0 has:logerr -status:done "两个 词" 文本');
  assert.equal(p.ops.length, 7);
  assert.deepEqual(p.ops[0], { key: 'status', neg: false, val: 'running' });
  assert.deepEqual(p.ops[6], { key: 'status', neg: true, val: 'done' });
  assert.deepEqual(p.text, ['两个 词', '文本']);
  assert.deepEqual(p.ops[1], { key: 'assignee', neg: false, val: 'manong' });
  assert.deepEqual(p.ops[2], { key: 'priority', neg: false, cmp: '>=', val: 2 });
  assert.deepEqual(p.ops[3], { key: 'cost', neg: false, cmp: '>', val: 1 });
  assert.deepEqual(p.ops[4], { key: 'failed', neg: false, cmp: '>', val: 0 });
  assert.deepEqual(p.ops[5], { key: 'has', neg: false, val: 'logerr' });
  // 取了反的 -status:done 与两个文本词
  const p2 = parseSearch('-status:done foo');
  assert.deepEqual(p2.ops, [{ key: 'status', neg: true, val: 'done' }]);
  assert.deepEqual(p2.text, ['foo']);
  const p3 = parseSearch('"两个 词"');
  assert.deepEqual(p3.text, ['两个 词']);
  assert.equal(p3.ops.length, 0);
});

test('parseSearch：非法操作符按普通文本处理', () => {
  for (const s of ['foo:bar', 'priority:abc', 'has:nope', 'cost:', 'status:', 'weird']) {
    const p = parseSearch(s);
    assert.equal(p.ops.length, 0, s);
    assert.deepEqual(p.text, [s.toLowerCase()], s);
  }
  assert.deepEqual(parseSearch('').text, []);
  assert.equal(parseSearch(null).ops.length, 0);
});

test('matchSearch：status / assignee / 取反', () => {
  const n = N({});
  assert.equal(matchSearch(n, parseSearch('status:running')), true);
  assert.equal(matchSearch(n, parseSearch('status:running assignee:manong')), true);
  assert.equal(matchSearch(n, parseSearch('status:done')), false);
  assert.equal(matchSearch(n, parseSearch('-status:done')), true);
  assert.equal(matchSearch(n, parseSearch('-assignee:manong')), false);
  assert.equal(matchSearch(n, parseSearch('status')), false); // 没有冒号 → 按普通文本找，标题里没有
  // 文本照旧看标题 / 编号 / 负责人
  assert.equal(matchSearch(n, parseSearch('按钮')), true);
  assert.equal(matchSearch(n, parseSearch('T_1')), true);
  assert.equal(matchSearch(n, parseSearch('manong')), true);
  assert.equal(matchSearch(n, parseSearch('不存在')), false);
  assert.equal(matchSearch(n, parseSearch('status:running 不存在')), false);
});

test('matchSearch：priority / cost / failed 数值比较', () => {
  const a = N({ priority: 2, failures: 0, usage: { costUsd: 1.5 } });
  const b = N({ priority: 0, failures: 3, usage: { costUsd: 0.2 } });
  const c = N({ priority: 1, failures: 1, usage: null });
  const hit = (n, q) => matchSearch(n, parseSearch(q));
  assert.equal(hit(a, 'priority:>=2'), true);
  assert.equal(hit(b, 'priority:>=2'), false);
  assert.equal(hit(c, 'priority:>0'), true);
  assert.equal(hit(a, 'priority:2'), true);
  assert.equal(hit(a, 'priority:<2'), false);
  assert.equal(hit(a, 'cost:>1'), true);
  assert.equal(hit(b, 'cost:>1'), false);
  assert.equal(hit(c, 'cost:>1'), false); // 没有 usage 按 0
  assert.equal(hit(a, 'failed:>0'), false);
  assert.equal(hit(b, 'failed:>0'), true);
  assert.equal(hit(b, 'failed:>=2'), true);
  assert.equal(hit(c, 'failed:<=1'), true);
  assert.equal(hit(a, 'priority:>=2 cost:>1 failed:0'), true);
  assert.equal(hit(b, 'priority:>=2 cost:>1'), false);
});

test('has:logerr：错误级事件或 run 带错误', () => {
  assert.equal(hasLogErr(N({})), false);
  assert.equal(hasLogErr(N({ events: [{ kind: 'completed', tone: 'ok', label: '完成' }] })), false);
  assert.equal(hasLogErr(N({ events: [{ kind: 'crashed', tone: 'bad', label: '崩溃' }] })), true);
  assert.equal(hasLogErr(N({ events: [{ kind: 'gave_up', tone: 'warn', label: '放弃' }] })), true);
  assert.equal(hasLogErr(N({ runs: [{ id: 1, error: 'boom' }] })), true);
  assert.equal(hasLogErr(N({ runs: [{ id: 1, error: '  ' }] })), false);
  assert.equal(matchSearch(N({ events: [{ kind: 'blocked', tone: 'bad' }] }), parseSearch('has:logerr')), true);
  assert.equal(matchSearch(N({}), parseSearch('has:logerr')), false);
  assert.equal(matchSearch(N({}), parseSearch('-has:logerr')), true);
});

test('searchSummary：中文摘要', () => {
  assert.equal(searchSummary(parseSearch('status:running')), 'status running');
  assert.equal(searchSummary(parseSearch('priority:>=2 cost:>1 failed:>0')), 'priority≥2 · cost>1 · failed>0');
  assert.equal(searchSummary(parseSearch('-assignee:manong has:logerr abc')), '非 assignee manong · has logerr · 文本「abc」');
  assert.equal(searchSummary(parseSearch('')), '');
});

test('searchSuggest：键名 / 状态值 / 数值比较符 / has 值', () => {
  const keys = searchSuggest('sta').map(x => x.text);
  assert.deepEqual(keys, ['status:']);
  assert.deepEqual(searchSuggest('-stat').map(x => x.text), ['-status:']);
  const st = searchSuggest('status:r').map(x => x.text);
  assert.deepEqual(st, ['status:running', 'status:ready']);
  assert.deepEqual(searchSuggest('has:').map(x => x.text), ['has:logerr']);
  assert.deepEqual(searchSuggest('priority:>').map(x => x.text), ['priority:>=', 'priority:>']);
  assert.deepEqual(searchSuggest('priority:2'), []); // 数值写完整了，不再弹提示
  assert.deepEqual(searchSuggest('foo:bar'), []);
  // 词尾有空格时不弹提示
  assert.deepEqual(searchSuggest('status:running '), []);
  assert.equal(searchSuggest('a status:')[0].text.startsWith('a status:'), true);
});
