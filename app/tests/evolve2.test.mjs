// 第二批进化前端纯函数单测：日志 / 依赖链体检 / 表格视图 / 界面偏好 / 提醒筛选 / 关联提交
import test from 'node:test';
import assert from 'node:assert/strict';
import { isErrLine, filterLogLines, renderLogHtml, countErrLines } from '../src/logs.js';
import { analyzeChains } from '../src/chains.js';
import { buildTableRows, renderTableHtml, fmtShortTime } from '../src/tables.js';
import { cleanUiPrefs, parseUiPrefs, applyUiPrefs, DEFAULT_UI, UI_KEY, DENSITY_OPTS, FONT_OPTS, VIEW_OPTS } from '../src/uiprefs.js';
import { filterAlerts } from '../src/alerts.js';
import { commitsHtml } from '../src/gitinfo.js';

const NOW = 1_800_000_000_000;

/* ---------- 日志 ---------- */
test('日志：错误行识别覆盖 ERROR / Traceback / panic / assert', () => {
  assert.equal(isErrLine('2026-12-21 ERROR worker crashed'), true);
  assert.equal(isErrLine('ERROR: something'), true);
  assert.equal(isErrLine('thread \'main\' panicked at src/x.rs:1'), true);
  assert.equal(isErrLine('Traceback (most recent call last):'), true);
  assert.equal(isErrLine('assertion `left == right` failed'), true);
  assert.equal(isErrLine('2026-12-21 INFO all good'), false);
  assert.equal(isErrLine(''), false);
  assert.equal(isErrLine(null), false);
});

test('日志：filterLogLines 按错误 / 关键字过滤，并去掉末尾空行', () => {
  const text = 'line one\nERROR boom\nline two\nINFO ok\n';
  assert.deepEqual(filterLogLines(text), ['line one', 'ERROR boom', 'line two', 'INFO ok']);
  assert.deepEqual(filterLogLines(text, { errOnly: true }), ['ERROR boom']);
  assert.deepEqual(filterLogLines(text, { query: 'line' }), ['line one', 'line two']);
  assert.deepEqual(filterLogLines(text, { errOnly: true, query: 'BOOM' }), ['ERROR boom']);
  assert.deepEqual(filterLogLines('', {}), []);
});

test('日志：renderLogHtml 转义 HTML 并高亮错误行与匹配片段', () => {
  const html = renderLogHtml(['<b>hi</b>', 'ERROR <script>x</script>'], { query: 'script' });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;b&gt;hi&lt;/b&gt;'));
  assert.ok(html.includes('class="lline lerr"'));
  assert.ok(html.includes('<mark>script</mark>'));
  assert.equal((html.match(/lerr/g) || []).length, 1);
});

test('日志：countErrLines 只数非空错误行', () => {
  assert.equal(countErrLines('a\nERROR 1\nERROR 2\n\n').toString(), '2');
  assert.equal(countErrLines('').toString(), '0');
});

/* ---------- 依赖链体检 ---------- */
const N = (id, status) => ({ id, title: 'T ' + id, status });

test('依赖链：三节点链给出最长未完成链（按依赖方向）', () => {
  const C = analyzeChains([N('a', 'done'), N('b', 'ready'), N('c', 'todo')], [
    { source: 'a', target: 'b' }, { source: 'b', target: 'c' },
  ]);
  assert.equal(C.broken.length, 0);
  assert.equal(C.cycles, 0);
  assert.equal(C.components, 1);
  assert.equal(C.longestLen, 2);
  assert.deepEqual(C.longestIds, ['b', 'c']);
  assert.equal(C.roots, 1);
});

test('依赖链：缺失节点的依赖记为断链，不计入边', () => {
  const C = analyzeChains([N('a', 'ready')], [{ source: 'a', target: 'ghost' }, { source: 'nobody', target: 'a' }]);
  assert.equal(C.broken.length, 2);
  assert.equal(C.edges, 0);
  assert.equal(C.longestLen, 1);
  assert.deepEqual(C.longestIds, ['a']);
});

test('依赖链：环能被检出（两节点互指 + 自环）', () => {
  const C = analyzeChains([N('a', 'ready'), N('b', 'ready')], [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }]);
  assert.equal(C.cycles, 1);
  assert.equal(C.cycleGroups.length, 1);
  assert.deepEqual(C.cycleGroups[0].slice().sort(), ['a', 'b']);
  const C2 = analyzeChains([N('x', 'ready')], [{ source: 'x', target: 'x' }]);
  assert.equal(C2.cycles, 1);
  assert.deepEqual(C2.cycleGroups[0], ['x']);
});

test('依赖链：阻塞影响统计下游未完成任务数', () => {
  const nodes = [N('a', 'blocked'), N('b', 'ready'), N('c', 'todo'), N('d', 'done'), N('e', 'blocked')];
  const edges = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'a', target: 'd' }, { source: 'e', target: 'd' }];
  const C = analyzeChains(nodes, edges);
  assert.equal(C.blockedImpact[0].id, 'a');
  assert.equal(C.blockedImpact[0].impact, 2);
  assert.deepEqual(C.blockedImpact[0].impactIds.slice().sort(), ['b', 'c']);
  const e = C.blockedImpact.find(x => x.id === 'e');
  assert.equal(e.impact, 0); // 下游只有已完成任务，不受影响
});

test('依赖链：空输入与孤立节点', () => {
  const C = analyzeChains([N('a', 'todo'), N('b', 'done')], []);
  assert.equal(C.components, 2);
  assert.equal(C.roots, 2);
  assert.equal(C.longestLen, 1);
  assert.deepEqual(C.longestIds, ['a']);
  const E = analyzeChains([], []);
  assert.equal(E.total, 0);
  assert.equal(E.longestLen, 0);
  assert.deepEqual(E.blockedImpact, []);
});

/* ---------- 表格视图 ---------- */
test('表格：排序按状态权重（执行中→阻塞→就绪→待办→完成）再按创建时间新到旧', () => {
  const rows = buildTableRows([
    { id: 't1', title: 'done older', status: 'done', createdAt: NOW - 10 },
    { id: 't2', title: 'ready new', status: 'ready', createdAt: NOW - 2 },
    { id: 't3', title: 'running', status: 'running', startedAt: NOW - 60000, createdAt: NOW - 9 },
    { id: 't4', title: 'blocked', status: 'blocked', createdAt: NOW - 5 },
    { id: 't5', title: 'ready old', status: 'ready', createdAt: NOW - 8 },
  ], NOW);
  assert.deepEqual(rows.map(r => r.id), ['t3', 't4', 't2', 't5', 't1']);
  assert.equal(rows[0].durMs, 60000);
  assert.equal(rows[0].statusLabel, '执行中');
});

test('表格：renderTableHtml 表头 8 列、点行 data-jump、空列表给空态', () => {
  const html = renderTableHtml([{ id: 't_x', title: '<A&B>', status: 'ready', assignee: 'dev', priority: 2, runCount: 3, failures: 1, createdAt: NOW }], NOW);
  assert.ok(html.includes('data-jump="t_x"'));
  assert.ok(html.includes('&lt;A&amp;B&gt;'));
  assert.ok(html.includes('thead'));
  assert.ok(html.includes('✕1'));
  assert.equal((html.match(/role="columnheader"/g) || []).length, 8);
  assert.ok(renderTableHtml([], NOW).includes('tblempty'));
});

test('表格：恶意 status 不注入 HTML / CSS，回落到 unknown 样色', () => {
  const html = renderTableHtml([{
    id: 't_evil', title: '<img src=x onerror=alert(1)>', status: '"><img src=x onerror=alert(1)>',
    assignee: 'dev', priority: 0, runCount: 1, failures: 0, createdAt: NOW
  }], NOW);
  assert.ok(!/<img/i.test(html), '不得出现原始 <img> 标签');
  assert.match(html, /var\(--st-unknown\)/, '非法状态键不得拼进 CSS 变量');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('表格：fmtShortTime 本地格式化', () => {
  assert.equal(fmtShortTime(0), '—');
  assert.match(fmtShortTime(NOW), /^\d\d-\d\d \d\d:\d\d$/);
});

/* ---------- 界面偏好 ---------- */
test('界面偏好：默认值、非法值回落、字符串解析', () => {
  assert.equal(UI_KEY, 'fl.ui');
  assert.deepEqual(cleanUiPrefs(null), DEFAULT_UI);
  assert.deepEqual(cleanUiPrefs('not json'), DEFAULT_UI);
  assert.deepEqual(cleanUiPrefs({ density: 'compact', font: 'l', defaultView: 'table' }), { density: 'compact', font: 'l', defaultView: 'table' });
  assert.deepEqual(cleanUiPrefs({ density: 'weird', font: 9, defaultView: 'x' }), DEFAULT_UI);
  assert.deepEqual(parseUiPrefs(JSON.stringify({ density: 'loose', font: 's', defaultView: 'timeline' })), { density: 'loose', font: 's', defaultView: 'timeline' });
  assert.ok(DENSITY_OPTS.length === 3 && FONT_OPTS.length === 3 && VIEW_OPTS.length === 3);
});

test('界面偏好：applyUiPrefs 写入 data-* 属性', () => {
  const el = { dataset: {} };
  const p = applyUiPrefs({ density: 'compact', font: 'l', defaultView: 'table' }, el);
  assert.equal(el.dataset.density, 'compact');
  assert.equal(el.dataset.font, 'l');
  assert.equal(p.defaultView, 'table');
});

/* ---------- 提醒筛选 ---------- */
test('提醒筛选：按关键字匹配文本或任务编号，按类型精确过滤', () => {
  const list = [
    { kind: 'blocked', text: '任务 T1 被阻塞', id: 't_aaa', tone: 'bad', ts: NOW },
    { kind: 'done', text: '任务 T2 已完成', id: 't_bbb', tone: 'ok', ts: NOW },
    { kind: 'blocked', text: '任务 T3 再次阻塞', id: 't_ccc', tone: 'bad', ts: NOW },
  ];
  assert.equal(filterAlerts(list).length, 3);
  assert.equal(filterAlerts(list, { q: 'T3' }).length, 1);
  assert.equal(filterAlerts(list, { q: 't_bbb' }).length, 1);
  assert.equal(filterAlerts(list, { q: '阻塞' }).length, 2);
  assert.equal(filterAlerts(list, { kind: 'done' }).length, 1);
  assert.equal(filterAlerts(list, { q: '阻塞', kind: 'blocked' }).length, 2);
  assert.equal(filterAlerts(list, { q: '不存在' }).length, 0);
  assert.equal(filterAlerts(null, { q: 'x' }).length, 0);
});

/* ---------- 关联提交 ---------- */
test('关联提交：空列表给提示，有数据渲染哈希 / 说明 / 增删行并带任务号', () => {
  assert.ok(commitsHtml([], 't_abc').includes('没有匹配 t_abc 的提交'));
  const h = commitsHtml([{ hash: 'abc1234', subject: 'feat: 新功能', at: Math.floor(NOW / 1000) - 60, files: 3, insertions: 12, deletions: 4 }], 't_abc');
  assert.ok(h.includes('abc1234'));
  assert.ok(h.includes('feat: 新功能'));
  assert.ok(h.includes('t_abc'));
  assert.ok(h.includes('+12'));
  assert.ok(h.includes('−4'));
  assert.ok(h.includes('data') || h.includes('gccs'));
  assert.ok(commitsHtml([{ hash: 'x' }], 't_abc').includes('1 笔'));
});
