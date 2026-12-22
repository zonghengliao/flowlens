import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUsageBreakdown } from '../src/usageinsight.js';

const now = new Date(2026, 11, 22, 12, 0, 0).getTime();
const day = d => Math.floor(new Date(2026, 11, d, 10, 0, 0).getTime() / 1000);

const nodes = [
  {
    id: 't1', assignee: 'manong', status: 'done',
    usage: { model: 'deepseek-flash', inputTokens: 1000, outputTokens: 200, cacheReadTokens: 300, cacheWriteTokens: 50, costUsd: 0.12 },
    runs: [
      { startedAt: day(21), endedAt: day(21) + 600, status: 'failed', error: 'HTTP 400 context too long' },
      { startedAt: day(22), endedAt: day(22) + 300, status: 'done' }
    ],
    events: []
  },
  {
    id: 't2', assignee: 'manong', status: 'blocked', boundary: false,
    usage: { model: 'qwen', inputTokens: 500, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.03 },
    runs: [{ startedAt: day(20), endedAt: day(20) + 120, status: 'failed', error: 'HTTP 400  context too long' }],
    events: []
  },
  { id: 't3', assignee: 'jiucai', status: 'blocked', runs: [], events: [{ kind: 'gave_up', label: 'dispatcher gave up', tone: 'bad' }] },
  { id: 't4', assignee: 'x', status: 'archived', runs: [{ startedAt: day(22), endedAt: day(22) + 10 }] },
  { id: 'b', boundary: true, status: 'todo', runs: [] }
];

test('按负责人/模型聚合运行次数、平均耗时、tokens、费用', () => {
  const R = buildUsageBreakdown(nodes, now, 7);
  assert.equal(R.hasUsage, true);
  assert.equal(R.total.tasks, 3);
  assert.equal(R.total.runs, 3);
  assert.equal(R.total.failed, 2);
  assert.equal(R.total.tokens, 1800);
  assert.equal(R.total.costUsd, 0.15);
  assert.equal(R.total.avgMs, 340000); // (600+300+120) 秒 → 毫秒
  const manong = R.byAssignee.find(x => x.key === 'manong');
  assert.equal(manong.tasks, 2);
  assert.equal(manong.runs, 3);
  assert.equal(manong.failed, 2);
  assert.equal(manong.tokens, 1800);
  assert.equal(manong.avgMs, 340000);
  const jiucai = R.byAssignee.find(x => x.key === 'jiucai');
  assert.equal(jiucai.runs, 0);
  assert.equal(jiucai.avgMs, null);
  assert.equal(R.byModel.length, 2);
  assert.equal(R.byModel[0].key, 'deepseek-flash');
  assert.equal(R.byModel[0].tokens, 1200);
  assert.equal(R.byModel[1].key, 'qwen');
});
test('失败原因排行归一空白并合并', () => {
  const R = buildUsageBreakdown(nodes, now, 7);
  assert.equal(R.failures[0].reason, 'HTTP 400 context too long');
  assert.equal(R.failures[0].count, 2);
  assert.equal(R.failures[1].reason, 'dispatcher gave up');
  assert.equal(R.failures[1].count, 1);
});
test('7 天分日统计与 token 不可用标记', () => {
  const R = buildUsageBreakdown(nodes, now, 7);
  assert.equal(R.daily.length, 7);
  assert.equal(R.daily[6].key, '2026-12-22');
  assert.equal(R.daily[6].runs, 1);
  assert.equal(R.daily[5].key, '2026-12-21');
  assert.equal(R.daily[5].failed, 1);
  assert.equal(R.daily[5].avgMs, 600000);
  assert.equal(R.tokensDailyAvailable, false);
  assert.equal(R.byProject, null);
});
test('空数据不炸', () => {
  const R = buildUsageBreakdown([], now, 7);
  assert.equal(R.hasUsage, false);
  assert.equal(R.total.tasks, 0);
  assert.equal(R.byAssignee.length, 0);
  assert.equal(R.failures.length, 0);
});
