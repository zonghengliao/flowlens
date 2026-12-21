// 条件筛选纯函数单测：node --test tests/  （全部虚构 fixture）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFilters, matchFilter, normalizeFilter, isFilterActive, filterCount, filterSummary, filterEq,
  PRIORITY_OPTIONS, DAY_OPTIONS, FAILURE_OPTIONS
} from '../src/filters.js';

const NOW = Date.UTC(2026, 11, 21, 2, 0, 0); // 2026-12-21 10:00 CST（毫秒）
const DAY = 86400000;
const S = NOW / 1000; // 秒级时间戳（看板库里 createdAt 的实际单位）
const SD = 86400; // 一天的秒数

const n = (id, extra = {}) => Object.assign({ id, title: '任务 ' + id, status: 'todo', assignee: '', priority: 0, failures: 0, createdAt: S - SD }, extra);
const ids = list => list.map(x => x.id);

const NODES = [
  n('a', { assignee: 'dev-a', priority: 0, failures: 0, createdAt: S - 2 * SD }), // 2 天前
  n('b', { assignee: 'dev-b', priority: 1, failures: 1, createdAt: S - 6 * SD }), // 6 天前
  n('c', { assignee: 'dev-a', priority: 2, failures: 2, createdAt: S - 10 * SD }), // 10 天前
  n('d', { assignee: 'dev-c', priority: 3, failures: 5, createdAt: S - 45 * SD }), // 45 天前
  n('e', { assignee: '', priority: 0, failures: 0, createdAt: 0 }), // 缺创建时间
];

test('normalizeFilter：缺字段 / 旧保存视图 / 脏数据都归一到「全部」', () => {
  const all = { assignee: '', priority: '', days: 0, failures: '' };
  assert.deepEqual(normalizeFilter(), all);
  assert.deepEqual(normalizeFilter(null), all);
  assert.deepEqual(normalizeFilter('x'), all);
  assert.deepEqual(normalizeFilter({}), all);
  // 旧保存视图（只有 name/board/q/hidden/collapseDone）→ 条件筛选按「全部」
  assert.deepEqual(normalizeFilter({ name: '旧视图', board: 'dev', q: 'API', hidden: ['done'], collapseDone: false }), all);
  // 合法 assignee 保留 trim 结果；非法优先级 / 天数 / 失败次数回退「全部」
  assert.deepEqual(normalizeFilter({ assignee: ' dev-a ', priority: 'gt5', days: '99', failures: 'yes' }), { assignee: 'dev-a', priority: '', days: 0, failures: '' });
  assert.deepEqual(normalizeFilter({ assignee: '   ', priority: 'ge2', days: '7', failures: 'ge2' }), { assignee: '', priority: 'ge2', days: 7, failures: 'ge2' });
  assert.deepEqual(normalizeFilter({ priority: 1, days: true, failures: null }), all);
  // 合法值保留（字符串天数也认）
  assert.deepEqual(normalizeFilter({ assignee: 'dev-a', priority: 'ge2', days: '30', failures: 'gt0' }), { assignee: 'dev-a', priority: 'ge2', days: 30, failures: 'gt0' });
  // assignee 非字符串按空处理；不修改入参
  const raw = { assignee: 123, priority: 'gt0' };
  assert.deepEqual(normalizeFilter(raw), { assignee: '', priority: 'gt0', days: 0, failures: '' });
  assert.deepEqual(raw, { assignee: 123, priority: 'gt0' });
});

test('isFilterActive / filterCount：四条件任一即生效，可叠加计数', () => {
  assert.equal(isFilterActive({}), false);
  assert.equal(isFilterActive(null), false);
  assert.equal(isFilterActive({ assignee: 'dev-a' }), true);
  assert.equal(isFilterActive({ priority: 'gt0' }), true);
  assert.equal(isFilterActive({ days: 7 }), true);
  assert.equal(isFilterActive({ failures: 'ge2' }), true);
  assert.equal(isFilterActive({ priority: 'gt5', days: 99 }), false); // 非法值不算生效
  assert.equal(filterCount({}), 0);
  assert.equal(filterCount({ assignee: 'dev-a' }), 1);
  assert.equal(filterCount({ priority: 'ge2', failures: 'gt0' }), 2);
  assert.equal(filterCount({ assignee: 'dev-a', priority: 'gt0', days: 7, failures: 'ge2' }), 4);
});

test('applyFilters：无生效条件原样返回全部节点（新数组、不改入参、跳过脏元素）', () => {
  const out = applyFilters(NODES, {});
  assert.deepEqual(ids(out), ['a', 'b', 'c', 'd', 'e']);
  assert.notEqual(out, NODES);
  assert.equal(NODES.length, 5);
  assert.deepEqual(applyFilters(NODES, undefined), applyFilters(NODES, {}));
  // 非数组 / 空输入不崩
  assert.deepEqual(applyFilters(null, { assignee: 'dev-a' }), []);
  assert.deepEqual(applyFilters(undefined, {}), []);
  assert.deepEqual(applyFilters([], { days: 7 }), []);
  assert.deepEqual(ids(applyFilters([null, NODES[0], 'x', undefined], {})), ['a']);
});

test('applyFilters：负责人精确匹配（忽略首尾空格），空负责人节点在筛负责人时排除', () => {
  assert.deepEqual(ids(applyFilters(NODES, { assignee: 'dev-a' }, NOW)), ['a', 'c']);
  assert.deepEqual(ids(applyFilters(NODES, { assignee: 'dev-b' }, NOW)), ['b']);
  assert.deepEqual(ids(applyFilters(NODES, { assignee: 'dev-z' }, NOW)), []);
  assert.deepEqual(ids(applyFilters(NODES, { assignee: ' dev-a ' }, NOW)), ['a', 'c']);
});

test('applyFilters：优先级 > 0 / ≥ 2（按 Node.priority 数值，缺字段按 0）', () => {
  assert.deepEqual(ids(applyFilters(NODES, { priority: 'gt0' }, NOW)), ['b', 'c', 'd']);
  assert.deepEqual(ids(applyFilters(NODES, { priority: 'ge2' }, NOW)), ['c', 'd']);
  assert.deepEqual(ids(applyFilters(NODES, { priority: '' }, NOW)), ['a', 'b', 'c', 'd', 'e']);
  // 缺 priority / null / 非法字符串按 0：> 0 不进、≥ 2 不进
  const odd = [{ id: 'x', status: 'todo' }, { id: 'y', priority: null }, { id: 'z', priority: 'abc' }, { id: 'w', priority: 2 }];
  assert.deepEqual(ids(applyFilters(odd, { priority: 'gt0' })), ['w']);
  assert.deepEqual(ids(applyFilters(odd, { priority: 'ge2' })), ['w']);
});

test('applyFilters：失败次数 > 0 / ≥ 2（按 Node.failures，缺字段按 0）', () => {
  assert.deepEqual(ids(applyFilters(NODES, { failures: 'gt0' }, NOW)), ['b', 'c', 'd']);
  assert.deepEqual(ids(applyFilters(NODES, { failures: 'ge2' }, NOW)), ['c', 'd']);
  assert.deepEqual(ids(applyFilters([{ id: 'q', status: 'todo', failures: 1 }], { failures: 'ge2' })), []);
  assert.deepEqual(ids(applyFilters([{ id: 'q', status: 'todo' }], { failures: 'gt0' })), []);
});

test('applyFilters：创建时间近 7 天 / 近 30 天（秒级与毫秒级 createdAt 都认，缺时间排除）', () => {
  assert.deepEqual(ids(applyFilters(NODES, { days: 7 }, NOW)), ['a', 'b']);
  assert.deepEqual(ids(applyFilters(NODES, { days: 30 }, NOW)), ['a', 'b', 'c']);
  // 边界：正好 7 天前算「近 7 天」，再多 1 毫秒就不算
  const edge = [
    { id: 'in', createdAt: NOW - 7 * DAY },
    { id: 'out', createdAt: NOW - 7 * DAY - 1 },
    { id: 'sec', createdAt: (NOW - 7 * DAY) / 1000 },
    { id: 'no', status: 'todo' },
    { id: 'zero', createdAt: 0 },
  ];
  assert.deepEqual(ids(applyFilters(edge, { days: 7 }, NOW)), ['in', 'sec']);
  // 毫秒级 createdAt 按毫秒理解
  assert.deepEqual(ids(applyFilters([{ id: 'ms', createdAt: NOW - 2 * DAY }], { days: 7 }, NOW)), ['ms']);
  // nowMs 传秒级也能识别；省略时按当前时间
  assert.deepEqual(ids(applyFilters(NODES, { days: 7 }, S)), ['a', 'b']);
  assert.deepEqual(ids(applyFilters([{ id: 'now', createdAt: Date.now() }], { days: 7 })), ['now']);
});

test('applyFilters：四条件可组合（AND），不修改入参顺序与内容', () => {
  assert.deepEqual(ids(applyFilters(NODES, { assignee: 'dev-a', priority: 'ge2' }, NOW)), ['c']);
  assert.deepEqual(ids(applyFilters(NODES, { priority: 'gt0', failures: 'gt0', days: 7 }, NOW)), ['b']);
  assert.deepEqual(ids(applyFilters(NODES, { assignee: 'dev-a', days: 7, failures: 'gt0' }, NOW)), []);
  assert.deepEqual(ids(applyFilters(NODES, { assignee: 'dev-a', priority: 'ge2', days: 30, failures: 'ge2' }, NOW)), ['c']);
  const before = ids(NODES);
  applyFilters(NODES, { assignee: 'dev-a' }, NOW);
  assert.deepEqual(ids(NODES), before);
});

test('matchFilter：单节点判定与 applyFilters 同口径', () => {
  assert.equal(matchFilter(NODES[0], { assignee: 'dev-a', days: 7 }, NOW), true);
  assert.equal(matchFilter(NODES[2], { assignee: 'dev-a', days: 7 }, NOW), false);
  assert.equal(matchFilter(NODES[1], { priority: 'gt0', failures: 'gt0' }, NOW), true);
  assert.equal(matchFilter(NODES[0], {}, NOW), true);
  assert.equal(matchFilter(null, {}, NOW), false);
});

test('filterSummary / filterEq：概要文案与等价判断', () => {
  assert.equal(filterSummary({}), '');
  assert.equal(filterSummary(null), '');
  assert.equal(filterSummary({ assignee: 'dev-a' }), '负责人 dev-a');
  assert.equal(filterSummary({ priority: 'gt0' }), '优先级 > 0');
  assert.equal(filterSummary({ priority: 'ge2' }), '优先级 ≥ 2');
  assert.equal(filterSummary({ days: 7 }), '近 7 天创建');
  assert.equal(filterSummary({ days: 30 }), '近 30 天创建');
  assert.equal(filterSummary({ failures: 'gt0' }), '失败 > 0');
  assert.equal(filterSummary({ failures: 'ge2' }), '失败 ≥ 2');
  assert.equal(filterSummary({ assignee: 'dev-a', priority: 'ge2', days: 30, failures: 'gt0' }), '负责人 dev-a · 优先级 ≥ 2 · 近 30 天创建 · 失败 > 0');
  // 非法值不进概要
  assert.equal(filterSummary({ priority: 'gt5', days: 99, failures: 'x' }), '');
  // 等价判断：旧视图缺字段 ⇔ 全部
  assert.equal(filterEq({}, { assignee: '', priority: '', days: 0, failures: '' }), true);
  assert.equal(filterEq({ name: '旧视图', q: 'API', hidden: ['done'] }, {}), true);
  assert.equal(filterEq({ assignee: 'dev-a', days: '7' }, { assignee: ' dev-a ', days: 7 }), true);
  assert.equal(filterEq({ days: 7 }, { days: 30 }), false);
  assert.equal(filterEq({ priority: 'gt0' }, {}), false);
});

test('下拉候选项：与筛选口径一致（全部 / > 0 / ≥ 2；全部 / 近 7 天 / 近 30 天）', () => {
  assert.deepEqual(PRIORITY_OPTIONS.map(o => o.value), ['', 'gt0', 'ge2']);
  assert.deepEqual(FAILURE_OPTIONS.map(o => o.value), ['', 'gt0', 'ge2']);
  assert.deepEqual(DAY_OPTIONS.map(o => o.value), [0, 7, 30]);
  assert.equal(PRIORITY_OPTIONS[0].label, '全部');
  assert.equal(FAILURE_OPTIONS[0].label, '全部');
  assert.deepEqual(DAY_OPTIONS.map(o => o.label), ['全部', '近 7 天', '近 30 天']);
});
