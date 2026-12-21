import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUERY_TARGETS, QUERY_MAX_ROWS, queryTargetLabel, queryTemplate, queryTemplates,
  querySummary, queryErrorText, queryCsv, queryCsvName, queryHint, queryColKind, queryHistAdd,
} from '../src/query.js';

test('数据源与模板：两个源、每源 3 条、模板都是 select 开头', () => {
  assert.deepEqual(QUERY_TARGETS.map(t => t.value), ['board', 'projects']);
  assert.equal(QUERY_MAX_ROWS, 200);
  assert.ok(queryTargetLabel('board').includes('看板库'));
  assert.ok(queryTargetLabel('projects').includes('项目库'));
  assert.equal(queryTargetLabel('nope'), 'nope');
  for (const t of ['board', 'projects']) {
    assert.equal(queryTemplates(t).length, 3);
    assert.ok(queryTemplate(t, 99).toLowerCase().startsWith('select'));
    for (const x of queryTemplates(t)) assert.ok(x.sql.toLowerCase().startsWith('select'), x.name);
  }
});

test('querySummary：正常 / 截断 / 0 行 / 失败', () => {
  assert.equal(querySummary({ rowCount: 12, elapsedMs: 8, truncated: false, err: '' }), '12 行 · 8 ms');
  assert.equal(querySummary({ rowCount: 200, elapsedMs: 31, truncated: true }), '已截断到 200 行（上限 200） · 31 ms');
  assert.equal(querySummary({ rows: [], rowCount: 0, elapsedMs: 0 }), '0 行 · 0 ms');
  assert.equal(querySummary({ err: '只允许单条 SELECT', elapsedMs: 0 }), '失败 · 0 ms');
  assert.equal(querySummary(null), '');
});

test('queryErrorText 兜底', () => {
  assert.equal(queryErrorText({ err: '执行失败：no such column: nope' }), '执行失败：no such column: nope');
  assert.equal(queryErrorText({ err: '' }), '执行失败（未知错误）');
  assert.equal(queryErrorText(null), '执行失败（未知错误）');
});

test('queryCsv：RFC4180 转义 + 表头 + 末尾换行', () => {
  const res = { columns: ['id', 'title', 'n'], rows: [['t_1', '带,逗号', '3'], ['t_2', '有"引号"', '4'], ['t_3', '两\n行', '5']] };
  const csv = queryCsv(res);
  assert.equal(csv, 'id,title,n\nt_1,"带,逗号",3\nt_2,"有""引号""",4\nt_3,"两\n行",5\n');
  assert.equal(queryCsv({ err: 'x' }), '');
  assert.equal(queryCsv({ columns: ['a'], rows: [] }), 'a\n');
});

test('queryCsvName：源/看板/时间戳都进文件名且无非法字符', () => {
  const d = new Date(2026, 11, 21, 9, 5, 0);
  assert.equal(queryCsvName('board', 'dev', d), 'flowlens-query-board-dev-20261221-0905.csv');
  assert.equal(queryCsvName('projects', 'x', d), 'flowlens-query-projects-20261221-0905.csv');
  const weird = queryCsvName('board', 'a/b c', d);
  assert.ok(!/[\\/:*?"<>|\s]/.test(weird), weird);
});

test('queryHint：空 / 非 select / 带分号 / 正常', () => {
  assert.ok(queryHint('').includes('SELECT'));
  assert.ok(queryHint('delete from tasks').includes('只允许单条 SELECT'));
  assert.ok(queryHint('select 1; select 2').includes('分号'));
  assert.equal(queryHint('select 1'), '');
});

test('queryColKind：数值列 / 宽文本列 / 空值不算破坏数值', () => {
  const k = queryColKind(['id', 'n', 'long'], [['t_1', '3', 'x'.repeat(40)], ['t_2', '', 'short']]);
  assert.equal(k.length, 3);
  assert.equal(k[0].num, false);
  assert.equal(k[1].num, true);      // 有空值仍算数值列（空串跳过）
  assert.equal(k[2].wide, true);
  assert.equal(k[0].wide, false);
});

test('queryHistAdd：去重、最新在前、上限 8', () => {
  let h = [];
  for (let i = 0; i < 10; i++) h = queryHistAdd(h, 'select ' + i);
  assert.equal(h.length, 8);
  assert.equal(h[0], 'select 9');
  h = queryHistAdd(h, 'select 5');
  assert.equal(h.length, 8);
  assert.equal(h[0], 'select 5');
  assert.equal(h.filter(x => x === 'select 5').length, 1);
  assert.deepEqual(queryHistAdd(h, '   '), h);
});
