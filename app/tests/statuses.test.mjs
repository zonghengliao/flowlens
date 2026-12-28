// 状态字典单一源（复评 P1-1 / P2-4）：文案、图标、顺序、终态只在 src/statuses.js 定义一次，
// 其它模块必须转发 / 引用同一对象；这里锁死「没有人再手写第二份字典」。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  STATUS_KEYS, STATUS_LABEL, STATUS_ICON, TERMINAL_STATUS, statusLabel, isTerminal,
  BOARD_STATUS_ORDER, DASH_ORDER, BRIEF_STATUS_ORDER, REPORT_STATUS_ORDER,
  REPLAY_STATUS_ORDER, TABLE_STATUS_ORDER, SEARCH_STATUS, AIBRIEF_STATUS_ORDER,
  statusCssKey,
} from '../src/statuses.js';
import { BOARD_STATUS_LABEL } from '../src/allboards.js';
import { DASH_LABELS } from '../src/dashboard.js';
import { STATUS_TEXT } from '../src/task-actions.js';
import { REPLAY_STATUS_LABEL } from '../src/replay.js';
import { buildMarkdown, buildHtmlReport } from '../src/export.js';

const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/styles.css');
const main = read('../src/main.js');

const ALL = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'cancelled', 'archived'];

test('样式两套主题都定义了全部状态色令牌与 .st-<key> 类', () => {
  const light = css.slice(css.indexOf('html[data-theme="light"]'), css.indexOf('html[data-theme="dark"]'));
  const dark = css.slice(css.indexOf('html[data-theme="dark"]'));
  for (const key of ALL) {
    assert.ok(light.includes(`--st-${key}:`), `浅色缺 --st-${key}`);
    assert.ok(light.includes(`--st-${key}-ink:`), `浅色缺 --st-${key}-ink`);
    assert.ok(dark.includes(`--st-${key}:`), `深色缺 --st-${key}`);
    assert.ok(dark.includes(`--st-${key}-ink:`), `深色缺 --st-${key}-ink`);
    assert.ok(css.includes(`.st-${key}{`), `缺 .st-${key}`);
  }
  assert.ok(css.includes('.obar i.cancelled{background:var(--st-cancelled)}'));
});

test('状态字典单一源：文案 / 图标 / 终态覆盖全部状态，cancelled 齐全', () => {
  assert.deepEqual([...STATUS_KEYS].sort(), [...ALL].sort());
  for (const k of ALL) {
    assert.equal(typeof STATUS_LABEL[k], 'string', `缺文案 ${k}`);
    assert.equal(typeof STATUS_ICON[k], 'string', `缺图标 ${k}`);
  }
  assert.equal(STATUS_LABEL.cancelled, '已取消');
  assert.equal(STATUS_LABEL.archived, '已归档');
  assert.deepEqual([...TERMINAL_STATUS].sort(), ['archived', 'cancelled', 'done']);
  assert.equal(isTerminal('cancelled'), true);
  assert.equal(isTerminal('running'), false);
  assert.equal(statusLabel('running'), '执行中');
  assert.equal(statusLabel('unknown-x'), 'unknown-x');
  assert.equal(statusLabel(null), '');
});

test('各模块导出的状态表都是同一份对象（转发，不是抄写）', () => {
  assert.equal(STATUS_TEXT, STATUS_LABEL, 'task-actions STATUS_TEXT 应转发 statuses.js');
  assert.equal(DASH_LABELS, STATUS_LABEL, 'dashboard DASH_LABELS 应转发 statuses.js');
  assert.equal(BOARD_STATUS_LABEL, STATUS_LABEL, 'allboards BOARD_STATUS_LABEL 应转发 statuses.js');
  assert.equal(REPLAY_STATUS_LABEL, STATUS_LABEL, 'replay REPLAY_STATUS_LABEL 应转发 statuses.js');
  for (const [name, order] of [
    ['BOARD_STATUS_ORDER', BOARD_STATUS_ORDER], ['DASH_ORDER', DASH_ORDER],
    ['BRIEF_STATUS_ORDER', BRIEF_STATUS_ORDER], ['REPORT_STATUS_ORDER', REPORT_STATUS_ORDER],
    ['REPLAY_STATUS_ORDER', REPLAY_STATUS_ORDER], ['TABLE_STATUS_ORDER', TABLE_STATUS_ORDER],
    ['SEARCH_STATUS', SEARCH_STATUS], ['AIBRIEF_STATUS_ORDER', AIBRIEF_STATUS_ORDER],
  ]) {
    assert.ok(order.includes('cancelled'), `${name} 缺 cancelled`);
    assert.ok(order.includes('running'), `${name} 缺 running`);
  }
  assert.ok(BOARD_STATUS_ORDER.every(k => ALL.includes(k)), 'BOARD_STATUS_ORDER 出现未知状态');
  assert.ok(DASH_ORDER.every(k => ALL.includes(k)), 'DASH_ORDER 出现未知状态');
});

test('所有视图模块都从 statuses.js 取状态字典（接线检查）', () => {
  const consumers = ['main.js', 'allboards.js', 'brief.js', 'dashboard.js', 'export.js', 'replay.js', 'tables.js', 'task-actions.js', 'aibrief.js', 'searchops.js'];
  for (const f of consumers) {
    const src = read('../src/' + f);
    assert.ok(/from '\.\/statuses\.js'/.test(src), `${f} 应从 statuses.js 取状态字典`);
  }
  assert.ok(!/const STATUS = \{\s*triage:/.test(main), 'main.js 不应再手写 STATUS 字典');
});

test('导出 Markdown / HTML 报告把 cancelled 当正常状态归类', () => {
  const nodes = [{ id: 't1', title: '取消项', status: 'cancelled', created_at: 1000 }];
  const md = buildMarkdown({ board: 'dev', project: 'p', exportedAt: '2026-12-23 00:00', nodes, edges: [], labels: {}, now: 2000 });
  assert.ok(md.includes('已取消 1') || md.includes('cancelled'), md);
  const html = buildHtmlReport({ board: 'dev', project: 'p', exportedAt: '2026-12-23 00:00', nodes, edges: [], labels: {}, now: 2000, W: 800, H: 500, pos: {}, measure: () => 10 });
  assert.ok(html.includes('已取消'), 'HTML 报告缺已取消文案');
});

test('statusCssKey：正常状态键原样保留，非法字符 / 空值回落 unknown（防样式注入）', () => {
  for (const k of ALL) assert.equal(statusCssKey(k), k);
  for (const bad of ['<img src=x onerror=alert(1)>', 'x);background:url(javascript:alert(1))', '', null, undefined, 'a b', 'a"b', 'a.b']) {
    assert.equal(statusCssKey(bad), 'unknown', String(bad));
  }
});
