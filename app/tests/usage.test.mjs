// 用量与成本纯函数单测：node --test tests/  （全部使用虚构 fixture，不含真实看板数据）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { aggregateUsage, fmtTokens, fmtCost, fmtChipCost, sumCostUsd } from '../src/insights.js';

/* ---------- fixture ---------- */

// 构造一个带 usage 的任务节点
function nodeWithUsage(usage, extra) {
  return Object.assign({ id: 't_x', title: '测试任务', usage }, extra || {});
}

const U_A = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 300, cacheWriteTokens: 0, reasoningTokens: 0, costUsd: 0.01, model: 'model-a' };
const U_B = { inputTokens: 5000, outputTokens: 800, cacheReadTokens: 0, cacheWriteTokens: 120, reasoningTokens: 45, costUsd: 0.05, model: 'model-b' };

/* ---------- aggregateUsage ---------- */

test('aggregateUsage：空数据返回零值总计与 hasUsage=false', () => {
  for (const input of [null, undefined, [], {}, 'not-an-array']) {
    const r = aggregateUsage(input);
    assert.equal(r.hasUsage, false, JSON.stringify(input));
    assert.deepEqual(r.models, []);
    assert.equal(r.total.tasks, 0);
    assert.equal(r.total.costUsd, 0);
    assert.equal(r.total.inputTokens, 0);
  }
});

test('aggregateUsage：全部节点无 usage 时不统计', () => {
  const r = aggregateUsage([{ id: 'a' }, { id: 'b', usage: null }, { id: 'c', usage: undefined }]);
  assert.equal(r.hasUsage, false);
  assert.equal(r.total.tasks, 0);
});

test('aggregateUsage：多模型按模型分组，费用降序排列', () => {
  const r = aggregateUsage([
    nodeWithUsage(U_A),
    nodeWithUsage(U_B),
    nodeWithUsage({ ...U_A, costUsd: 0.02 }),
  ]);
  assert.equal(r.hasUsage, true);
  assert.equal(r.models.length, 2);
  // model-b 费用 0.05 > model-a 合计 0.03，排第一
  assert.equal(r.models[0].model, 'model-b');
  assert.equal(r.models[1].model, 'model-a');
  const a = r.models[1];
  assert.equal(a.tasks, 2);
  assert.equal(a.inputTokens, 2000);
  assert.equal(a.outputTokens, 400);
  assert.equal(a.cacheReadTokens, 600);
  assert.ok(Math.abs(a.costUsd - 0.03) < 1e-9);
});

test('aggregateUsage：部分节点无 usage 时跳过且不影响总计', () => {
  const r = aggregateUsage([
    nodeWithUsage(U_A),
    { id: 'no-usage' },
    { id: 'null-usage', usage: null },
    nodeWithUsage(U_B),
  ]);
  assert.equal(r.total.tasks, 2);
  assert.equal(r.total.inputTokens, 6000);
  assert.ok(Math.abs(r.total.costUsd - 0.06) < 1e-9);
});

test('aggregateUsage：费用求和满足浮点容差（0.1 + 0.2 ≈ 0.3）', () => {
  const r = aggregateUsage([
    nodeWithUsage({ ...U_A, costUsd: 0.1, model: 'm' }),
    nodeWithUsage({ ...U_B, costUsd: 0.2, model: 'm' }),
  ]);
  assert.ok(Math.abs(r.total.costUsd - 0.3) < 1e-9, 'total=' + r.total.costUsd);
  assert.ok(Math.abs(r.models[0].costUsd - 0.3) < 1e-9);
});

test('aggregateUsage：缺失/非法字段按 0 处理，model 缺失归入「(未知)」', () => {
  const r = aggregateUsage([
    nodeWithUsage({ inputTokens: 'abc', outputTokens: null }),
    nodeWithUsage({ costUsd: 0.5 }),
  ]);
  assert.equal(r.total.tasks, 2);
  assert.equal(r.total.inputTokens, 0);
  assert.ok(Math.abs(r.total.costUsd - 0.5) < 1e-9);
  assert.equal(r.models.length, 1);
  assert.equal(r.models[0].model, '(未知)');
});

test('aggregateUsage：总计等于各模型分组之和', () => {
  const r = aggregateUsage([
    nodeWithUsage(U_A), nodeWithUsage(U_B),
    nodeWithUsage({ ...U_A, model: 'model-b', costUsd: 0.001 }),
  ]);
  let sumCost = 0, sumTasks = 0, sumIn = 0;
  for (const g of r.models) { sumCost += g.costUsd; sumTasks += g.tasks; sumIn += g.inputTokens; }
  assert.ok(Math.abs(sumCost - r.total.costUsd) < 1e-9);
  assert.equal(sumTasks, r.total.tasks);
  assert.equal(sumIn, r.total.inputTokens);
});

/* ---------- 格式化 ---------- */

test('fmtTokens：完整数值 + 千分位，不缩写为 k / M / B', () => {
  assert.equal(fmtTokens(0), '0');
  assert.equal(fmtTokens(null), '0');
  assert.equal(fmtTokens(undefined), '0');
  assert.equal(fmtTokens(-5), '0');
  assert.equal(fmtTokens(999), '999');
  assert.equal(fmtTokens(1000), '1,000');
  assert.equal(fmtTokens(1500), '1,500');
  assert.equal(fmtTokens(12300), '12,300');
  assert.equal(fmtTokens(123456), '123,456');
  assert.equal(fmtTokens(1234567), '1,234,567');
  assert.equal(fmtTokens(12345678), '12,345,678');
  assert.equal(fmtTokens(1100000000), '1,100,000,000');
  assert.equal(fmtTokens(56230410), '56,230,410');
  assert.equal(fmtTokens(218556548), '218,556,548');
  assert.equal(fmtTokens(1234.6), '1,235');
  assert.equal(fmtTokens('abc'), '0');
  assert.ok(!/[kKMB]$/.test(fmtTokens(9876543210)), '不得出现 k/M/B 缩写');
});

test('fmtCost：默认 4 位小数，非法输入按 0', () => {
  assert.equal(fmtCost(0.012345), '$0.0123');
  assert.equal(fmtCost(0.12, 2), '$0.12');
  assert.equal(fmtCost(1, 2), '$1.00');
  assert.equal(fmtCost(null), '$0.0000');
  assert.equal(fmtCost(NaN), '$0.0000');
});

test('fmtChipCost：≥$0.01 两位小数，不足 1 美分显示 <$0.01，零显示 $0.00', () => {
  assert.equal(fmtChipCost(0.1234), '$0.12');
  assert.equal(fmtChipCost(0.125), '$0.13');
  assert.equal(fmtChipCost(1.006), '$1.01');
  assert.equal(fmtChipCost(0.0099), '<$0.01');
  assert.equal(fmtChipCost(0.001), '<$0.01');
  assert.equal(fmtChipCost(0), '$0.00');
  assert.equal(fmtChipCost(-1), '$0.00');
  assert.equal(fmtChipCost(null), '$0.00');
});

/* ---------- sumCostUsd（顶栏 chip） ---------- */

test('sumCostUsd：无 usage 节点时 has=false', () => {
  const r = sumCostUsd([]);
  assert.equal(r.has, false);
  assert.equal(r.total, 0);
  const r2 = sumCostUsd([{ id: 'a' }, { id: 'b', usage: null }]);
  assert.equal(r2.has, false);
});

test('sumCostUsd：累计所有任务的 costUsd（含 0 费用但有 usage 的任务）', () => {
  const r = sumCostUsd([
    nodeWithUsage({ ...U_A, costUsd: 0.1 }),
    { id: 'none' },
    nodeWithUsage({ ...U_B, costUsd: 0.2 }),
    nodeWithUsage({ costUsd: 0 }),
  ]);
  assert.equal(r.has, true);
  assert.ok(Math.abs(r.total - 0.3) < 1e-9);
});

/* ---------- 接线回归（防止 UI 接线被误删） ---------- */

test('回归：顶栏费用 chip 与体检用量区块已接线', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.ok(html.includes('id="costChip"'), 'index.html 应有 costChip 元素');
  assert.ok(html.includes('本看板任务累计 token 成本'), 'costChip 应有 title 说明');
  assert.ok(js.includes("from './insights.js'") && js.includes('aggregateUsage'), 'main.js 应引入 aggregateUsage');
  assert.ok(js.includes('function renderCostChip'), 'main.js 应有 renderCostChip');
  assert.ok(js.includes('function usageSection('), 'main.js 应有任务抽屉用量块');
  assert.ok(js.includes('function usageSectionHtml('), 'main.js 应有体检用量区块');
  assert.ok(js.includes('模型与用量'), '体检弹窗应有「模型与用量」标题');
  assert.ok(css.includes('.costchip') && css.includes('.usageline') && css.includes('.usec .utbl'), 'styles.css 应有对应样式');
});