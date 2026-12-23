// 状态字典一致性：cancelled 必须同时落到色令牌 / 文案 / 排序表，避免出现「白点 + 英文原样」。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BOARD_STATUS_ORDER, BOARD_STATUS_LABEL } from '../src/allboards.js';
import { DASH_ORDER, DASH_LABELS } from '../src/dashboard.js';
import { STATUS_TEXT } from '../src/task-actions.js';
import { STATUS_LABEL as REPLAY_STATUS_LABEL } from '../src/replay.js';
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

test('前端各状态表都包含 cancelled 且文案一致', () => {
  const block = main.match(/const STATUS = \{([\s\S]*?)\};/);
  assert.ok(block, '找不到 main.js STATUS 表');
  const map = {};
  for (const m of block[1].matchAll(/(\w+): \['([^']+)'/g)) map[m[1]] = m[2];
  assert.equal(map.cancelled, '已取消');
  assert.equal(STATUS_TEXT.cancelled, '已取消');
  assert.equal(map.archived, '已归档');
  assert.equal(DASH_LABELS.cancelled, '已取消');
  assert.equal(BOARD_STATUS_LABEL.cancelled, '已取消');
  assert.equal(REPLAY_STATUS_LABEL.cancelled, '已取消');
  for (const [name, order] of [['DASH_ORDER', DASH_ORDER], ['BOARD_STATUS_ORDER', BOARD_STATUS_ORDER]]) {
    assert.ok(order.includes('cancelled'), `${name} 缺 cancelled`);
  }
  assert.ok(main.includes("'done', 'cancelled', 'running'"), '顶栏 chip / 进度条顺序缺 cancelled');
});

test('导出 Markdown / HTML 报告把 cancelled 当正常状态归类', () => {
  const nodes = [{ id: 't1', title: '取消项', status: 'cancelled', created_at: 1000 }];
  const md = buildMarkdown({ board: 'dev', project: 'p', exportedAt: '2026-12-23 00:00', nodes, edges: [], labels: {}, now: 2000 });
  assert.ok(md.includes('已取消 1') || md.includes('cancelled'), md);
  const html = buildHtmlReport({ board: 'dev', project: 'p', exportedAt: '2026-12-23 00:00', nodes, edges: [], labels: {}, now: 2000, W: 800, H: 500, pos: {}, measure: () => 10 });
  assert.ok(html.includes('已取消'), 'HTML 报告缺已取消文案');
});
