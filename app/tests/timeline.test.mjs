// 时间线纯函数单测：node --test tests/（全部虚构 fixture）
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, barPct, toMs } from '../src/timeline.js';

const NOW = 1_800_000_000_000; // 毫秒
const H = 3600_000;
const S = 1000;

test('buildTimeline：空数组 / 非法输入返回空结果', () => {
  for (const bad of [[], null, undefined, 'x', 42]) {
    const T = buildTimeline(bad, NOW);
    assert.deepEqual(T.rows, []);
    assert.equal(T.min, 0);
    assert.equal(T.max, 0);
  }
});

test('toMs / 秒与毫秒时间戳自动识别', () => {
  assert.equal(toMs(1_700_000_000), 1_700_000_000_000); // 秒 → 毫秒
  assert.equal(toMs(1_800_000_000_000), 1_800_000_000_000); // 毫秒原样
  assert.equal(toMs(0), 0);
  assert.equal(toMs(-5), 0);
  assert.equal(toMs('abc'), 0);
  // 节点里秒级时间戳被换算成毫秒
  const T = buildTimeline([
    { id: 't_sec', title: '秒级', status: 'done', assignee: 'dev-a', startedAt: (NOW - 2 * H) / S, completedAt: (NOW - H) / S }
  ], NOW);
  assert.equal(T.rows[0].start, NOW - 2 * H);
  assert.equal(T.rows[0].end, NOW - H);
  assert.equal(T.rows[0].ms, H);
});

test('buildTimeline：start = started_at || created_at（兼容 camelCase / snake_case）', () => {
  const T = buildTimeline([
    // 有 started_at 时优先用它
    { id: 't1', title: 'A', status: 'done', started_at: NOW - 3 * H, created_at: NOW - 5 * H, completed_at: NOW - H },
    // 没 started_at 回落到 created_at
    { id: 't2', title: 'B', status: 'running', created_at: NOW - 4 * H },
    // camelCase 口径
    { id: 't3', title: 'C', status: 'done', startedAt: NOW - 2 * H, createdAt: NOW - 6 * H, completedAt: NOW - H }
  ], NOW);
  const by = Object.fromEntries(T.rows.map(r => [r.id, r]));
  assert.equal(by.t1.start, NOW - 3 * H);
  assert.equal(by.t1.end, NOW - H);
  assert.equal(by.t2.start, NOW - 4 * H);
  assert.equal(by.t3.start, NOW - 2 * H);
  assert.equal(by.t3.end, NOW - H);
});

test('buildTimeline：没有开始时间的节点跳过', () => {
  const T = buildTimeline([
    { id: 'skip1', title: '无时间', status: 'todo' },
    { id: 'skip2', title: '零值', status: 'todo', createdAt: 0, startedAt: 0 },
    { id: 'keep', title: '有创建时间', status: 'ready', createdAt: NOW - H },
    null
  ], NOW);
  assert.equal(T.rows.length, 1);
  assert.equal(T.rows[0].id, 'keep');
});

test('buildTimeline：进行中任务 end = nowMs，ms = now - start', () => {
  const T = buildTimeline([
    { id: 't_run', title: '执行中', status: 'running', assignee: 'dev-b', started_at: NOW - 90 * 60 * 1000 }
  ], NOW);
  assert.equal(T.rows.length, 1);
  assert.equal(T.rows[0].end, NOW);
  assert.equal(T.rows[0].ms, 90 * 60 * 1000);
  assert.equal(T.rows[0].status, 'running');
  assert.equal(T.rows[0].assignee, 'dev-b');
  assert.equal(T.rows[0].title, '执行中');
});

test('buildTimeline：按 start 升序排列，并给出 min / max 跨度', () => {
  const T = buildTimeline([
    { id: 'late', title: '晚', status: 'done', started_at: NOW - 1 * H, completed_at: NOW - 0.5 * H },
    { id: 'early', title: '早', status: 'done', started_at: NOW - 10 * H, completed_at: NOW - 8 * H },
    { id: 'mid', title: '中', status: 'running', started_at: NOW - 3 * H },
    { id: 'mid2', title: '中2', status: 'done', started_at: NOW - 5 * H, completed_at: NOW - 4 * H }
  ], NOW);
  assert.deepEqual(T.rows.map(r => r.id), ['early', 'mid2', 'mid', 'late']);
  assert.equal(T.min, NOW - 10 * H);
  assert.equal(T.max, NOW); // 进行中延伸到 now
  assert.equal(T.rows[0].ms, 2 * H);
});

test('barPct：按 min..max 比例换算，跨度退化与越界夹紧', () => {
  const min = 1000, max = 2000;
  const p1 = barPct({ start: 1000, end: 1500 }, min, max);
  assert.equal(p1.left, 0);
  assert.equal(p1.width, 50);
  const p2 = barPct({ start: 1500, end: 2000 }, min, max);
  assert.equal(p2.left, 50);
  assert.equal(p2.width, 50);
  // 全部落在起点（跨度 0）→ 整条轨道
  assert.deepEqual(barPct({ start: 1000, end: 1000 }, 1000, 1000), { left: 0, width: 100 });
  assert.deepEqual(barPct({ start: 1000, end: 1000 }, 0, 0), { left: 0, width: 100 });
  // 越界夹紧到 0..100
  const p3 = barPct({ start: 500, end: 3000 }, min, max);
  assert.equal(p3.left, 0);
  assert.equal(p3.width, 100);
});
