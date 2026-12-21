// FlowLens-52：perf.js 单测 —— 大看板自动聚合 + 事件分批。
import test from 'node:test';
import assert from 'node:assert/strict';
import { bigBoardAgg, chunkList, BIG_AGG_THRESHOLD, BIG_KEEP_RECENT, EVENT_BATCH } from '../src/perf.js';
import { mergeLogChunk, LOG_TEXT_CAP } from '../src/logs.js';

function makeFlow(nDone, nArchived, nOpen) {
  const nodes = [];
  let t = 1000;
  for (let i = 0; i < nDone; i++) nodes.push({ id: 'd' + i, status: 'done', completedAt: t + i });
  for (let i = 0; i < nArchived; i++) nodes.push({ id: 'a' + i, status: 'archived', completedAt: t + 50000 + i });
  for (let i = 0; i < nOpen; i++) nodes.push({ id: 'o' + i, status: i % 2 ? 'todo' : 'running', createdAt: t });
  const edges = nodes.slice(1).map((n, i) => ({ source: nodes[i].id, target: n.id }));
  return { nodes, edges };
}

test('chunkList：每片最多 size 条', () => {
  assert.equal(EVENT_BATCH, 200);
  assert.deepEqual(chunkList([1, 2, 3], 2), [[1, 2], [3]]);
  const big = Array.from({ length: 450 }, (_, i) => i);
  const c = chunkList(big);
  assert.deepEqual(c.map(x => x.length), [200, 200, 50]);
  assert.deepEqual(chunkList([], 200), []);
  assert.deepEqual(chunkList('x'), []);
  assert.deepEqual(chunkList([1, 2], 0), [[1, 2]]);
});

test('bigBoardAgg：<=400 节点不聚合', () => {
  const { nodes, edges } = makeFlow(200, 0, 200);
  assert.equal(nodes.length, 400);
  assert.equal(bigBoardAgg(nodes, edges), null);
  assert.equal(BIG_AGG_THRESHOLD, 400);
});

test('bigBoardAgg：600 节点聚成 done/archived 两簇，最近 40 张保持独立', () => {
  const { nodes, edges } = makeFlow(480, 80, 40);
  assert.equal(nodes.length, 600);
  const r = bigBoardAgg(nodes, edges);
  assert.ok(r);
  assert.equal(BIG_KEEP_RECENT, 40);
  // 两簇：done 与 archived
  const doneC = r.clusters.find(c => c.status === 'done');
  const archC = r.clusters.find(c => c.status === 'archived');
  assert.ok(doneC && archC);
  assert.equal(doneC.id, 'agg:big:done');
  assert.equal(archC.id, 'agg:big:archived');
  assert.equal(doneC.count, 480 - 40);
  assert.equal(archC.count, 80 - 40);
  // 簇里是较早完成的（每种状态最新 40 张除外）
  assert.ok(doneC._aggIds.includes('d0'));
  assert.ok(!doneC._aggIds.includes('d479'));
  assert.ok(!archC._aggIds.includes('a79'));
  // 独立节点 = 40 最近完成 + 40 最近归档 + 40 未完成 + 2 簇 = 122
  assert.equal(r.nodes.length, 40 + 40 + 40 + 2);
  assert.equal(r.collapsed, doneC.count + archC.count);
  // 边不得指向簇内成员，且无重复
  const ids = new Set(r.nodes.map(n => n.id));
  for (const e of r.edges) {
    assert.ok(ids.has(e.source) && ids.has(e.target), '边端点应为可见节点: ' + e.source + '→' + e.target);
  }
  const keys = r.edges.map(e => e.source + '>' + e.target);
  assert.equal(new Set(keys).size, keys.length);
  // d0 原来连 d1（都在簇里）→ 自环被丢弃
  assert.ok(!keys.includes('agg:big:done>agg:big:done'));
});

test('bigBoardAgg：expanded 里的节点不参与聚合', () => {
  const { nodes, edges } = makeFlow(480, 0, 40);
  const first = bigBoardAgg(nodes, edges);
  const expanded = new Set(first.clusters[0]._aggIds.slice(0, 10));
  const r = bigBoardAgg(nodes, edges, { expanded });
  const c = r.clusters.find(x => x.status === 'done');
  assert.equal(c.count, 480 - 40 - 10);
  assert.ok(!c._aggIds.some(id => expanded.has(id)));
});

test('bigBoardAgg：簇被全部展开后返回 null（回到普通渲染）', () => {
  const { nodes, edges } = makeFlow(430, 0, 20);
  const first = bigBoardAgg(nodes, edges);
  assert.ok(first);
  const expanded = new Set(first.clusters[0]._aggIds);
  assert.equal(bigBoardAgg(nodes, edges, { expanded }), null);
});

test('bigBoardAgg：未聚合的 done 不足 2 张时整体不聚合', () => {
  const nodes = [];
  for (let i = 0; i < 405; i++) nodes.push({ id: 't' + i, status: 'todo' });
  nodes.push({ id: 'd0', status: 'done' }, { id: 'd1', status: 'done' });
  assert.equal(bigBoardAgg(nodes, []), null);
});

test('mergeLogChunk：首读整段替换，带 offset 后只追加新增字节', () => {
  const r1 = mergeLogChunk(null, { text: 'a\nb\n', size: 4, offset: 4 }, false);
  assert.equal(r1.text, 'a\nb\n');
  assert.equal(r1.offset, 4);
  assert.equal(r1.reset, true);
  // 第二次带 offset 读：后端只回新增字节
  const r2 = mergeLogChunk(r1, { text: 'c\n', size: 6, offset: 6 }, true);
  assert.equal(r2.text, 'a\nb\nc\n');
  assert.equal(r2.offset, 6);
  assert.equal(r2.size, 6);
  assert.equal(r2.reset, false);
  assert.equal(r2.changed, true);
  // 没有新内容：文本不变
  const r3 = mergeLogChunk(r2, { text: '', size: 6, offset: 6 }, true);
  assert.equal(r3.text, 'a\nb\nc\n');
  assert.equal(r3.changed, false);
});

test('mergeLogChunk：后端 reset（文件变小/轮转）时整段替换为尾部', () => {
  const old = { text: 'old-content\n', offset: 100, size: 100, truncated: false };
  const r = mergeLogChunk(old, { text: 'new\n', size: 4, offset: 4, reset: true }, true);
  assert.equal(r.reset, true);
  assert.equal(r.text, 'new\n');
  assert.equal(r.offset, 4);
});

test('mergeLogChunk：超过上限丢最旧并标 truncated', () => {
  assert.equal(LOG_TEXT_CAP, 524288);
  const r = mergeLogChunk({ text: 'aaa', offset: 3, size: 3 }, { text: 'bbb', size: 6, offset: 6 }, true, 5);
  assert.equal(r.text, 'aabbb');
  assert.equal(r.truncated, true);
  assert.equal(r.offset, 6);
});
