import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  eventStatus, buildTimeline, replayRange, snapshotAt, recentAt,
  replayCounts, replaySummary, nextSpeed, fmtClock, tToPos, posToT, blockedEdges,
} from '../src/replay.js';

/* 节点样例：t_a 走 就绪 → 运行 → 阻塞 → 解除 → 运行 → 完成；t_b 停在阻塞；t_c 无事件 */
const nodes = [
  {
    id: 't_a', title: '甲', status: 'done',
    events: [
      { ts: 100, kind: 'created', label: '创建', detail: 'ready', st: 'ready' },
      { ts: 110, kind: 'claimed', label: '领取', detail: 'r1', st: 'running' },
      { ts: 120, kind: 'commented', label: '评论', detail: '看看' },
      { ts: 130, kind: 'blocked', label: '阻塞', detail: 'needs_input', st: 'blocked' },
      { ts: 140, kind: 'unblocked', label: '解除阻塞', detail: '', st: 'ready' },
      { ts: 150, kind: 'claimed', label: '领取', detail: 'r2', st: 'running' },
      { ts: 200, kind: 'completed', label: '完成', detail: 'ok', st: 'done' },
      { ts: 0, kind: 'noop', label: '无时间戳', detail: '' },
    ],
  },
  {
    id: 't_b', title: '乙', status: 'blocked',
    events: [
      { ts: 105, kind: 'created', label: '创建', detail: 'ready', st: 'ready' },
      { ts: 115, kind: 'claimed', label: '领取', st: 'running' },
      { ts: 160, kind: 'gave_up', label: '放弃重试', st: 'blocked' },
    ],
  },
  { id: 't_c', title: '丙', status: 'todo', events: [] },
];

test('eventStatus 优先用事件自带 st，缺 st 时按 kind 兜底', () => {
  assert.equal(eventStatus({ kind: 'created', st: 'ready' }), 'ready');
  assert.equal(eventStatus({ kind: 'created' }), 'todo');
  assert.equal(eventStatus({ kind: 'claimed' }), 'running');
  assert.equal(eventStatus({ kind: 'timed_out' }), 'ready');
  assert.equal(eventStatus({ kind: 'commented' }), null);
  assert.equal(eventStatus({ kind: 'worker_result' }), null);
  assert.equal(eventStatus(null), null);
});

test('buildTimeline 按 ts 升序摊平，跳过无时间戳事件', () => {
  const tl = buildTimeline(nodes);
  assert.equal(tl.length, 10);
  for (let i = 1; i < tl.length; i++) assert.ok(tl[i - 1].ts <= tl[i].ts);
  assert.equal(tl[0].ts, 100);
  assert.equal(tl[tl.length - 1].ts, 200);
  assert.ok(tl.every((e) => e.ts > 0));
  // 事件带任务上下文，右侧列表可直接渲染
  const b = tl.find((e) => e.taskId === 't_b' && e.kind === 'gave_up');
  assert.equal(b.title, '乙');
  assert.equal(b.st, 'blocked');
  // commented 事件保留在时间线里（可看到「那个时刻发生了什么」），但不带状态
  const c = tl.find((e) => e.kind === 'commented');
  assert.equal(c.st, null);
});

test('replayRange 起止 = 最早 / 最新事件', () => {
  assert.deepEqual(replayRange(buildTimeline(nodes)), { min: 100, max: 200 });
  assert.deepEqual(replayRange([]), { min: 0, max: 0 });
});

test('snapshotAt 拖到 block 事件之前 → 该节点是运行中而不是 blocked', () => {
  const tl = buildTimeline(nodes);
  const before = snapshotAt(tl, 129, nodes);
  assert.equal(before.statuses.t_a, 'running');
  assert.equal(before.blocked.has('t_a'), false);
  // 到了 block 时刻 → 变阻塞
  const at = snapshotAt(tl, 130, nodes);
  assert.equal(at.statuses.t_a, 'blocked');
  assert.equal(at.blocked.has('t_a'), true);
  // 解除阻塞后回到就绪，再领取又回运行
  assert.equal(snapshotAt(tl, 140, nodes).statuses.t_a, 'ready');
  assert.equal(snapshotAt(tl, 149, nodes).statuses.t_a, 'ready');
  assert.equal(snapshotAt(tl, 150, nodes).statuses.t_a, 'running');
  // 最末端 = 当前真实状态
  const end = snapshotAt(tl, 200, nodes);
  assert.equal(end.statuses.t_a, 'done');
  assert.equal(end.statuses.t_b, 'blocked');
});

test('snapshotAt 只应用 ts<=t 的事件，t 之前还没创建的任务是待办', () => {
  const tl = buildTimeline(nodes);
  const early = snapshotAt(tl, 99, nodes);
  assert.equal(early.statuses.t_a, 'todo');
  assert.equal(early.statuses.t_b, 'todo');
  // t_b 在 160 才 gave_up，155 时还是运行
  const mid = snapshotAt(tl, 155, nodes);
  assert.equal(mid.statuses.t_b, 'running');
  assert.equal(mid.blocked.size, 0);
});

test('没有带状态事件的任务保持当前状态（没依据不瞎猜）', () => {
  const tl = buildTimeline(nodes);
  const s = snapshotAt(tl, 130, nodes);
  assert.equal(s.statuses.t_c, 'todo');
  const withStatus = [{ id: 't_x', title: '丁', status: 'running', events: [{ ts: 10, kind: 'commented' }] }];
  const s2 = snapshotAt(buildTimeline(withStatus), 50, withStatus);
  assert.equal(s2.statuses.t_x, 'running');
});

test('recentAt 只给 t 之前（含）的最近 N 条，新的在前', () => {
  const tl = buildTimeline(nodes);
  const r = recentAt(tl, 130, 3);
  assert.equal(r.length, 3);
  assert.equal(r[0].ts, 130);
  assert.ok(r.every((e) => e.ts <= 130));
  assert.ok(r[0].ts >= r[1].ts && r[1].ts >= r[2].ts);
  const r2 = recentAt(tl, 9999, 20);
  assert.equal(r2.length, 10);
  assert.equal(r2[0].ts, 200);
  assert.deepEqual(recentAt(tl, 50, 20), []);
});

test('replaySummary 按运行/阻塞/就绪/待办…汇总', () => {
  const s = snapshotAt(buildTimeline(nodes), 130, nodes);
  const cs = replayCounts(s.statuses);
  assert.deepEqual(cs.map((c) => c.label + c.count), ['执行中1', '阻塞1', '待办1']);
  assert.equal(replaySummary(s.statuses), '执行中 1 · 阻塞 1 · 待办 1');
  assert.equal(replaySummary({}), '无任务');
});

test('nextSpeed 在 1/2/4/8 循环；fmtClock 补零', () => {
  assert.equal(nextSpeed(1), 2);
  assert.equal(nextSpeed(2), 4);
  assert.equal(nextSpeed(4), 8);
  assert.equal(nextSpeed(8), 1);
  assert.equal(nextSpeed(3), 1);
  assert.ok(/^\d{2}-\d{2} \d{2}:\d{2}$/.test(fmtClock(1700000000)));
  assert.equal(fmtClock(0), '—');
});

test('tToPos / posToT 互逆并夹紧在 [0,1]', () => {
  const r = { min: 100, max: 200 };
  assert.equal(tToPos(100, r), 0);
  assert.equal(tToPos(150, r), 0.5);
  assert.equal(tToPos(250, r), 1);
  assert.equal(posToT(0, r), 100);
  assert.equal(posToT(0.5, r), 150);
  assert.equal(posToT(2, r), 200);
  assert.equal(posToT(-1, r), 100);
  assert.equal(posToT(0.5, { min: 0, max: 0 }), 0);
});

test('blockedEdges 只标红「目标被阻塞」的边，源阻塞/格式异常不影响', () => {
  const keys = ['t_a>t_b', 't_a>t_c', 't_b>t_c', 'bad-key', 't_c>t_d'];
  const bl = new Set(['t_b', 't_c']);
  assert.deepEqual(blockedEdges(keys, bl), ['t_a>t_b', 't_a>t_c', 't_b>t_c']);
  assert.deepEqual(blockedEdges(keys, new Set()), []);
  assert.deepEqual(blockedEdges(null, bl), []);
  // 端到端联动：block 事件前的快照里没有边被标红，事件后指向它的边标红
  const tl = buildTimeline(nodes);
  const keys2 = ['t_c>t_a', 't_a>t_b', 't_b>t_c'];
  const before = snapshotAt(tl, 129, nodes);
  const after = snapshotAt(tl, 130, nodes);   // t_a 刚阻塞
  const later = snapshotAt(tl, 160, nodes);   // t_a 已解除（140），只剩 t_b 阻塞
  assert.deepEqual(blockedEdges(keys2, before.blocked), []);
  assert.deepEqual(blockedEdges(keys2, after.blocked), ['t_c>t_a']);
  assert.deepEqual(blockedEdges(keys2, later.blocked), ['t_a>t_b']);
});
