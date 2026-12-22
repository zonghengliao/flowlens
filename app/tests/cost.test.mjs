import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtUsd, fmtTok, costDimRows, costCheck, costHeadline, costCsv, wasteEmptyText } from '../src/cost.js';

const rep = {
  at: 1, days: 30, err: '',
  total: { key: '合计', costUsd: 0.875, inputTokens: 310, outputTokens: 135, sessions: 3, tasks: 2, doneTasks: 1, failedRuns: 3, costPerDone: 0.875 },
  byAssignee: [
    { key: 'manong', costUsd: 0.25, inputTokens: 100, outputTokens: 50, sessions: 1, tasks: 1, doneTasks: 1, failedRuns: 0, costPerDone: 0.25 },
    { key: 'jiucai', costUsd: 0.5, inputTokens: 200, outputTokens: 80, sessions: 1, tasks: 1, doneTasks: 0, failedRuns: 3, costPerDone: null },
    { key: '(未分配)', costUsd: 0.125, inputTokens: 10, outputTokens: 5, sessions: 1, tasks: 1, doneTasks: 0, failedRuns: 0, costPerDone: null },
  ],
  byModel: [
    { key: 'deepseek-flash', costUsd: 0.75, inputTokens: 300, outputTokens: 130, sessions: 2, tasks: 2, doneTasks: 1, failedRuns: 0, costPerDone: 0.75 },
    { key: '(未知模型)', costUsd: 0.125, inputTokens: 10, outputTokens: 5, sessions: 1, tasks: 1, doneTasks: 0, failedRuns: 0, costPerDone: null },
  ],
  byProject: [
    { key: '云枢', costUsd: 0.75, inputTokens: 300, outputTokens: 130, sessions: 2, tasks: 2, doneTasks: 1, failedRuns: 0, costPerDone: 0.75 },
    { key: '(未归属项目)', costUsd: 0.125, inputTokens: 10, outputTokens: 5, sessions: 1, tasks: 1, doneTasks: 0, failedRuns: 0, costPerDone: null },
  ],
  waste: [
    { taskId: 't_a', title: '烧钱卡, 带"引号"', assignee: 'jiucai', status: 'blocked', costUsd: 0.5, inputTokens: 200, outputTokens: 80, sessions: 1, failedRuns: 3 },
  ],
};

test('fmtUsd / fmtTok 边界', () => {
  assert.equal(fmtUsd(0), '$0');
  assert.equal(fmtUsd(0.00001), '$0');
  assert.equal(fmtUsd(0.125), '$0.1250');
  assert.equal(fmtTok(999), '999');
  assert.equal(fmtTok(1500), '1,500');
  assert.equal(fmtTok(2340000), '2,340,000');
  assert.equal(fmtTok(-5), '0');
  assert.equal(fmtTok('abc'), '0');
});

test('各维求和 = 合计（成本/会话/token）', () => {
  const c = costCheck(rep);
  assert.equal(c.ok, true);
  for (const dim of ['assignee', 'model', 'project']) {
    const rows = costDimRows(rep, dim);
    assert.ok(Math.abs(rows.reduce((a, r) => a + r.costUsd, 0) - rep.total.costUsd) < 1e-9);
    assert.equal(rows.reduce((a, r) => a + r.sessions, 0), rep.total.sessions);
    assert.equal(rows.reduce((a, r) => a + r.inputTokens, 0), rep.total.inputTokens);
  }
});

test('对不平时 costCheck 报 ok=false', () => {
  const bad = { ...rep, total: { ...rep.total, costUsd: 9.99 } };
  assert.equal(costCheck(bad).ok, false);
  assert.ok(costCheck(null).ok);
});

test('空库/无会话的文案', () => {
  assert.equal(costHeadline(null), '暂无费用数据');
  assert.equal(costHeadline({ days: 30, total: { sessions: 0, costUsd: 0 } }), '近 30 天没有会话成本记录');
  assert.equal(wasteEmptyText(null), '暂无数据');
  assert.equal(wasteEmptyText({ err: '', waste: [] }), '没有产生成本的未完成任务 ✓');
  assert.equal(wasteEmptyText({ err: '看板库不可读' }), '看板库不可读');
  assert.equal(costDimRows(null, 'assignee').length, 0);
});

test('headline 含合计与每完成卡成本', () => {
  const s = costHeadline(rep);
  assert.ok(s.includes('$0.8750'));
  assert.ok(s.includes('3 个会话'));
  assert.ok(s.includes('每完成一卡 $0.8750'));
  assert.ok(s.includes('完成 1'));
});

test('CSV 含四段 + 无效开销，逗号引号正确转义', () => {
  const csv = costCsv(rep);
  const lines = csv.trim().split('\n');
  assert.ok(lines[0].startsWith('维度,名称,成本USD'));
  assert.ok(lines.some(l => l.startsWith('合计,合计,0.875000,310,135,3,2,1,0.875000,3')));
  assert.ok(lines.some(l => l.startsWith('按负责人,manong,0.250000')));
  assert.ok(lines.some(l => l.startsWith('按模型,(未知模型),0.125000')));
  assert.ok(lines.some(l => l.startsWith('按项目,云枢,0.750000')));
  const w = lines.find(l => l.startsWith('无效开销,t_a,'));
  assert.ok(w.includes('"烧钱卡, 带""引号"""'), '逗号引号按 CSV 规则转义：' + w);
  assert.ok(w.endsWith(',3'));
  const emptyRows = lines.filter(l => l.startsWith('按负责人,')).length;
  assert.equal(emptyRows, 3);
});

test('CSV 空报告不崩', () => {
  const csv = costCsv(null);
  assert.ok(csv.includes('维度,名称'));
  assert.ok(csv.includes('无效开销排行'));
  assert.equal(costCsv({ total: { key: '合计' }, byAssignee: [], byModel: [], byProject: [], waste: [] }).trim().split('\n').length, 4);
});
