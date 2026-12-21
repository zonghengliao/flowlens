// 趋势窗口（7 / 30 天）+ 完成周期统计 + 积压曲线 纯函数单测（全部虚构 fixture）
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTrends, cycleStats, backlogSeries, normTrendDays, lastDays, TREND_DAY_OPTIONS } from '../src/trends.js';

// 固定“现在”：2026-12-21 15:00（本地时间），7 天窗口首日 = 2026-12-15 00:00
const NOW = new Date(2026, 11, 21, 15, 0, 0, 0).getTime();
const H = 3600_000;
// 2026 年 12 月的某天某点（本地时间）
const dec = (day, hour = 0, min = 0) => new Date(2026, 11, day, hour, min, 0, 0).getTime();
const DAY_FROM_7 = dec(15); // 7 天窗口起点

test('normTrendDays / TREND_DAY_OPTIONS：默认 7，非法值回落 7', () => {
  assert.deepEqual(TREND_DAY_OPTIONS, [7, 30]);
  assert.equal(normTrendDays(undefined), 7);
  assert.equal(normTrendDays(7), 7);
  assert.equal(normTrendDays(30), 30);
  assert.equal(normTrendDays('30'), 30);
  for (const bad of [0, -1, NaN, 'x', null, Infinity]) assert.equal(normTrendDays(bad), 7);
  assert.equal(normTrendDays(9999), 366); // 夹紧上限
});

test('computeTrends：days 缺省 7 天，传 30 天窗口覆盖更早的完成', () => {
  const flow = { nodes: [
    { id: 'recent', status: 'done', assignee: 'dev-a', completedAt: dec(20, 12) },
    { id: 'tenDaysAgo', status: 'done', assignee: 'dev-a', completedAt: dec(11, 12) }
  ] };
  const T7 = computeTrends(flow, NOW); // 旧调用不传 days → 仍是 7 天
  assert.equal(T7.days, 7);
  assert.equal(T7.buckets.length, 7);
  assert.equal(T7.totalDone, 1);
  const T30 = computeTrends(flow, NOW, 30);
  assert.equal(T30.days, 30);
  assert.equal(T30.buckets.length, 30);
  assert.equal(T30.totalDone, 2);
  assert.equal(T30.buckets[0].key, '2026-11-22'); // 30 天窗口首日
  assert.equal(T30.buckets[29].key, '2026-12-21');
  // 非法 days 回落 7 天，不炸
  assert.equal(computeTrends(flow, NOW, 0).buckets.length, 7);
});

test('cycleStats：窗口边界（起点含、起点前 1ms 不含、晚于 now 不含、缺 started_at 跳过）', () => {
  const nodes = [
    // 完成时刻正好落在窗口起点 → 含（时长 1h）
    { id: 'atFrom', status: 'done', startedAt: DAY_FROM_7 - H, completedAt: DAY_FROM_7 },
    // 起点前 1ms → 不含
    { id: 'beforeFrom', status: 'done', startedAt: DAY_FROM_7 - 3 * H, completedAt: DAY_FROM_7 - 1 },
    // 完成时刻晚于 now → 不含
    { id: 'afterNow', status: 'done', startedAt: NOW - H, completedAt: NOW + 1 },
    // 缺 started_at → 跳过（不计入 completed）
    { id: 'noStart', status: 'done', completedAt: dec(20, 10) },
    // 时长 <0（时钟异常）→ 跳过
    { id: 'neg', status: 'done', startedAt: dec(20, 12), completedAt: dec(20, 11) },
    // 归档 / 边界伪节点 → 不含
    { id: 'archived', status: 'archived', startedAt: dec(18, 9), completedAt: dec(19, 9) },
    { id: 'boundary', status: 'done', boundary: true, startedAt: dec(18, 9), completedAt: dec(19, 9) },
    null
  ];
  const C = cycleStats(nodes, 7, NOW);
  assert.equal(C.completed, 1);
  assert.equal(C.medianMs, H);
  assert.equal(C.p90Ms, H);
});

test('cycleStats：medianMs 奇数样本取中间值，p90 取最近秩', () => {
  const nodes = [
    { id: 'a', status: 'done', startedAt: dec(18, 8), completedAt: dec(18, 9) },   // 1h
    { id: 'b', status: 'done', startedAt: dec(19, 8), completedAt: dec(19, 11) },  // 3h
    { id: 'c', status: 'done', startedAt: dec(20, 8), completedAt: dec(20, 10) }   // 2h
  ];
  const C = cycleStats(nodes, 7, NOW);
  assert.equal(C.completed, 3);
  assert.equal(C.medianMs, 2 * H); // 排序后 1h / 2h / 3h
  assert.equal(C.p90Ms, 3 * H);    // ceil(0.9*3)=3 → 第 3 个
});

test('cycleStats：medianMs 偶数样本取中间两个的均值（snake_case 字段同样可用）', () => {
  const nodes = [
    { id: 'a', status: 'done', started_at: dec(16, 8), completed_at: dec(16, 9) },   // 1h
    { id: 'b', status: 'done', started_at: dec(17, 8), completed_at: dec(17, 10) },  // 2h
    { id: 'c', status: 'done', started_at: dec(18, 8), completed_at: dec(18, 12) },  // 4h
    { id: 'd', status: 'done', started_at: dec(19, 0), completed_at: dec(19, 10) }   // 10h
  ];
  const C = cycleStats(nodes, 7, NOW);
  assert.equal(C.completed, 4);
  assert.equal(C.medianMs, 3 * H);  // (2h + 4h) / 2
  assert.equal(C.p90Ms, 10 * H);    // ceil(0.9*4)=4 → 最大
});

test('cycleStats：空输入 / 窗口内无完成 → medianMs、p90Ms 均为 null', () => {
  for (const bad of [[], null, undefined, 'x', 42]) {
    assert.deepEqual(cycleStats(bad, 7, NOW), { completed: 0, medianMs: null, p90Ms: null });
  }
  const onlyOld = [{ id: 'old', status: 'done', startedAt: dec(1, 8), completedAt: dec(1, 9) }];
  assert.deepEqual(cycleStats(onlyOld, 7, NOW), { completed: 0, medianMs: null, p90Ms: null });
});

test('cycleStats：30 天窗口包含 10 天前的完成，7 天窗口不含', () => {
  const nodes = [
    { id: 'recent', status: 'done', startedAt: dec(20, 8), completedAt: dec(20, 10) }, // 2h
    { id: 'tenDays', status: 'done', startedAt: dec(11, 8), completedAt: dec(11, 12) } // 4h
  ];
  const C7 = cycleStats(nodes, 7, NOW);
  assert.equal(C7.completed, 1);
  assert.equal(C7.medianMs, 2 * H);
  const C30 = cycleStats(nodes, 30, NOW);
  assert.equal(C30.completed, 2);
  assert.equal(C30.medianMs, 3 * H);
  assert.equal(C30.p90Ms, 4 * H);
});

test('backlogSeries：每天结束时的未完成数（创建/完成边界、缺时间跳过、归档与边界不计）', () => {
  const nodes = [
    { id: 'a', status: 'running', createdAt: dec(15, 10) },                       // 一直未完成
    { id: 'b', status: 'done', createdAt: dec(17, 9), completedAt: dec(18, 12) }, // 18 日中午完成
    { id: 'c', status: 'done', createdAt: dec(21, 9), completedAt: dec(21, 14) }, // 当天内完成
    { id: 'd', status: 'todo', createdAt: dec(20, 20) },                          // 20 日晚创建
    { id: 'e', status: 'todo' },                                                  // 缺 created_at → 跳过
    { id: 'f', status: 'archived', createdAt: dec(16, 9) },                       // 归档不计
    { id: 'g', status: 'todo', boundary: true, createdAt: dec(16, 9) },           // 边界伪节点不计
    { id: 'h', status: 'running', created_at: dec(18, 9) }                        // snake_case 同样识别
  ];
  const B = backlogSeries(nodes, 7, NOW);
  assert.equal(B.length, 7);
  assert.deepEqual(B.map(p => p.day), ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']);
  // 15:a=1 · 16:a=1 · 17:a,b=2 · 18:a,b完成前+h创建=2 · 19:a,h=2 · 20:a,h,d=3 · 21:a,h,d=3（c 当天完成不计）
  assert.deepEqual(B.map(p => p.open), [1, 1, 2, 2, 2, 3, 3]);
  // 字段只有 day / open（UI 自己从 day 取标签）
  assert.deepEqual(Object.keys(B[0]).sort(), ['day', 'open']);
});

test('backlogSeries：30 天长度与首日、空输入全 0', () => {
  const B = backlogSeries([{ id: 'a', status: 'running', createdAt: dec(1, 9) }], 30, NOW);
  assert.equal(B.length, 30);
  assert.equal(B[0].day, '2026-11-22');
  assert.equal(B[29].day, '2026-12-21');
  // 12-01 才创建：11-22..11-30 为 0，12-01 起每天结束都是 1
  assert.ok(B.slice(0, 9).every(p => p.open === 0));
  assert.ok(B.slice(9).every(p => p.open === 1));
  assert.equal(B[9].day, '2026-12-01');
  const empty = backlogSeries(null, 7, NOW);
  assert.equal(empty.length, 7);
  assert.ok(empty.every(p => p.open === 0));
});

test('lastDays 与 computeTrends / backlogSeries 的日桶对齐', () => {
  const days = lastDays(NOW, 7);
  assert.equal(days[0].ms, DAY_FROM_7);
  assert.deepEqual(backlogSeries([], 7, NOW).map(p => p.day), days.map(d => d.key));
  assert.deepEqual(computeTrends({ nodes: [] }, NOW, 7).buckets.map(b => b.key), days.map(d => d.key));
});
