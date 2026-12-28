// 阶段 1 外壳与指挥中心纯函数单测（虚构 fixture，不含真实数据）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PAGE_IDS, PAGE_LABELS, PAGE_HINTS, normalizePage, pageForKey, initialSidebarCollapsed, pageTitle, normalizeSettingsTab, SETTINGS_TABS } from '../src/shell.js';
import { buildDashboard, dashDayBuckets, portfolioSummary, tokenDaySeries, DASH_ORDER, DASH_LABELS, statusMixHtml } from '../src/dashboard.js';

const NOW = new Date(2026, 11, 22, 12, 0, 0).getTime();
const H = 3600_000;

test('shell：页面注册表 6+1，标签与快捷键映射', () => {
  assert.deepEqual(PAGE_IDS, ['command', 'tasks', 'agents', 'inbox', 'insights', 'activity', 'settings']);
  assert.equal(Object.keys(PAGE_LABELS).length, 7);
  assert.equal(Object.keys(PAGE_HINTS).length, 7);
  assert.equal(normalizePage('insights'), 'insights');
  assert.equal(normalizePage('nope'), 'command');
  assert.equal(normalizePage('insights', { detached: true }), 'tasks');
  assert.equal(pageForKey('a'), 'agents');
  assert.equal(pageForKey('L'), 'agents');
  assert.equal(pageForKey('i'), 'insights');
  assert.equal(pageForKey('n'), 'activity');
  assert.equal(pageForKey('o'), 'command');
  assert.equal(pageForKey('w'), 'tasks');
  assert.equal(pageForKey('x'), null);
  assert.equal(initialSidebarCollapsed(null, 1200), true);
  assert.equal(initialSidebarCollapsed(null, 1440), false);
  assert.equal(initialSidebarCollapsed('0', 1200), false);
  assert.equal(initialSidebarCollapsed('1', 1440), true);
  assert.equal(pageTitle('command', '云枢'), 'FlowLens · 云枢 · 指挥中心');
  assert.deepEqual(SETTINGS_TABS, ['conn', 'harness', 'notify', 'brief', 'ui', 'audit', 'advanced']);
  assert.equal(normalizeSettingsTab('advanced'), 'advanced');
  assert.equal(normalizeSettingsTab('bad'), 'conn');
});

function fixture() {
  const nodes = [
    { id: 'a', title: '完成 A', status: 'done', assignee: 'dev-a', createdAt: new Date(NOW - 2 * 86400000).getTime(), completedAt: NOW - 3 * H, events: [] },
    { id: 'b', title: '运行 B', status: 'running', assignee: 'dev-b', createdAt: NOW - 4 * H, startedAt: NOW - H, events: [] },
    { id: 'c', title: '待审 C', status: 'review', assignee: 'dev-a', createdAt: NOW - 5 * H, events: [{ kind: 'review_requested', label: '请求验收', detail: '等老大', tone: '', ts: NOW - 20 * 60000 }] },
    { id: 'd', title: '阻塞 D', status: 'blocked', assignee: 'dev-b', createdAt: NOW - 6 * H, events: [{ kind: 'blocked', label: '阻塞', detail: '等上游', tone: 'bad', ts: NOW - 10 * 60000 }] },
    { id: 'e', title: '僵尸 E', status: 'running', orphan: true, assignee: 'dev-c', createdAt: NOW - 7 * H, startedAt: NOW - 7 * H, events: [] },
    { id: 'f', title: '待办 F', status: 'ready', createdAt: NOW - H, events: [] },
    { id: 'x', title: '归档 X', status: 'archived', createdAt: NOW - 9 * 86400000, events: [] },
    { id: 'outer', title: '外部', status: 'running', boundary: true, createdAt: NOW, startedAt: NOW, events: [] }
  ];
  const flow = { board: 'dev', project: { name: '演示项目' }, nodes, edges: [] };
  const live = { running: [{ profile: 'manong', title: '跑任务 B', detail: '执行命令', startedAt: Math.floor((NOW - 30 * 60000) / 1000), taskId: 'b' }], errors: [{ profile: 'x' }] };
  const alerts = [{ key: 'k1', kind: 'blocked', text: '阻塞：D', ts: NOW - 1000 }];
  return { flow, live, alerts };
}

test('dashboard：统计口径排除归档与边界伪节点', () => {
  const { flow, live, alerts } = fixture();
  const d = buildDashboard(flow, live, alerts, NOW, { avgDurMs: 2 * H, costUsd: 1.234, hasCost: true, usageTasks: 2, unread: 3 });
  assert.equal(d.total, 6);
  assert.equal(d.done, 1);
  assert.equal(d.runningCount, 1);
  assert.equal(d.reviewCount, 1);
  assert.equal(d.blockedCount, 2);
  assert.equal(d.pendingCount, 3);
  assert.equal(d.pct, 17);
  assert.deepEqual(d.running.map(n => n.id), ['b']);
  assert.deepEqual(d.pending.map(n => n.id), ['e', 'd', 'c']);
  assert.equal(d.live.count, 2);
  assert.equal(d.live.running[0].profile, 'manong');
  assert.equal(d.alerts.unread, 3);
  assert.equal(d.alerts.recent.length, 1);
  assert.equal(d.avgDurMs, 2 * H);
  assert.equal(d.costUsd, 1.234);
  assert.equal(d.usageTasks, 2);
  assert.equal(d.board, 'dev');
  assert.equal(d.project, '演示项目');
  assert.equal(d.statusMix.find(x => x.status === 'done').count, 1);
});

test('dashboard：当前运行原样保留全机活跃会话（与 Agent 页同口径，不按项目/任务过滤）', () => {
  const flow = { nodes: [
    { id: 'd1', title: '【MES-P2.0-05】已完成的活', status: 'done' },
    { id: 'r1', title: '【MES-P2.0-06】执行中的活', status: 'running', assignee: 'dev-b' }
  ] };
  const live = { running: [
    { profile: 'backend-developer', title: '【MES-P2.0-05】已完成的活', detail: 'waiting for stream response' },
    { profile: 'backend-developer', title: '【MES-P2.0-06】执行中的活', taskId: 't_06' },
    { profile: 'laoliu', source: 'local', title: '新开的本机会话', detail: 'context compression completed' }
  ], errors: [{ profile: 'x' }] };
  const d = buildDashboard(flow, live, [], NOW);
  assert.equal(d.live.running.length, 3);
  assert.equal(d.live.count, 4);
  assert.ok(d.live.running.some(x => x.profile === 'laoliu' && x.title === '新开的本机会话'));
  assert.ok(d.live.running.some(x => x.title.includes('05') && x.detail === 'waiting for stream response'));
});

test('dashboard：tokenDaySeries 按天对齐真实用量并汇总缓存', () => {
  const daily = [
    { key: '2026-12-20', label: '12-20' },
    { key: '2026-12-21', label: '12-21' },
    { key: '2026-12-22', label: '12-22' }
  ];
  const rows = [
    { day: '2026-12-21', inputTokens: 1200, outputTokens: 300, cacheReadTokens: 5000, cacheWriteTokens: 800, sessions: 2 },
    { day: '2026-12-22', inputTokens: 400, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 200, sessions: 1 }
  ];
  const s = tokenDaySeries(daily, rows);
  assert.deepEqual(s.days.map(d => d.tokens), [0, 1500, 500]);
  assert.equal(s.total, 2000);
  assert.equal(s.cacheRead, 5000);
  assert.equal(s.cacheWrite, 1000);
  assert.equal(s.sessions, 3);
  assert.equal(s.max, 1500);
});

test('dashboard：近 7 天新建 / 完成分桶与最近事件按时间倒序', () => {
  const { flow, live, alerts } = fixture();
  const d = buildDashboard(flow, live, alerts, NOW);
  assert.equal(d.daily.length, 7);
  assert.equal(d.daily.reduce((a, b) => a + b.done, 0), 1);
  assert.equal(d.daily.reduce((a, b) => a + b.created, 0), 6);
  assert.equal(d.daily[d.daily.length - 1].done, 1);
  assert.ok(d.dailyMax >= 1);
  assert.equal(d.recentEvents[0].kind, 'blocked');
  assert.equal(d.recentEvents[1].kind, 'review_requested');
  assert.equal(d.recentEvents[0].nodeId, 'd');
});

test('dashboard：空数据 / 缺字段不抛错且不编造', () => {
  const d = buildDashboard(null, null, null, NOW);
  assert.equal(d.total, 0);
  assert.equal(d.pct, 0);
  assert.equal(d.runningCount, 0);
  assert.equal(d.pendingCount, 0);
  assert.equal(d.avgDurMs, null);
  assert.equal(d.hasCost, false);
  assert.equal(d.daily.length, 7);
  assert.equal(d.live.count, 0);
  assert.equal(d.recentEvents.length, 0);
  assert.deepEqual(dashDayBuckets(NOW, 1).length, 1);
  assert.equal(dashDayBuckets(NOW, 0).length, 7);
});

test('portfolioSummary：跨项目汇总与失败项目标记', () => {
  const { flow } = fixture();
  const p2 = { board: 'dev', nodes: [{ id: 'z', title: '另一个', status: 'done' }] };
  const s = portfolioSummary([
    { project: { id: 'p1', name: 'A' }, flow },
    { project: { id: 'p2', name: 'B' }, flow: p2 },
    { project: { id: 'p3', name: 'C' }, error: 'boom' }
  ]);
  assert.equal(s.total, 7);
  assert.equal(s.done, 2);
  assert.equal(s.running, 2);
  assert.equal(s.review, 1);
  assert.equal(s.blocked, 1);
  assert.equal(s.failed, 1);
  assert.equal(s.items[0].total, 6);
  assert.equal(s.items[1].pct, 100);
  assert.equal(s.items[2].error, 'boom');
  assert.equal(portfolioSummary(null).total, 0);
});

test('契约：index.html 含侧栏 / 页面容器 / 页面化弹窗 / Agent 页签 / 高级设置；main.js 路由接线', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/shell.css', import.meta.url), 'utf8');
  for (const id of ['sidebar', 'navCommand', 'navTasks', 'navInbox', 'navInsights', 'pageCommand', 'pageTasks', 'pageInbox', 'sbToggle', 'watchBtn', 'advancedQueryBtn', 'agentTabArch', 'agentTabLive', 'agentSessionBody']) {
    assert.ok(html.includes('id="' + id + '"'), 'index.html 缺少 #' + id);
  }
  assert.ok(/class="[^"]*sidebar/.test(html));
  assert.ok(html.includes('data-page-pane="command"'));
  for (const id of ['connMask', 'insightMask', 'alertMask']) {
    const at = html.indexOf('id="' + id + '"');
    const tag = html.slice(html.lastIndexOf('<div', at), at);
    assert.ok(/page-shell/.test(tag), '#' + id + ' 应带 page-shell 页面化样式');
  }
  assert.ok(js.includes("from './shell.js'") && js.includes("from './dashboard.js'"));
  assert.ok(js.includes('function showPage(') && js.includes('function renderCommandCenter('));
  assert.ok(js.includes('buildDashboard('), 'main.js 应调用 buildDashboard');
  assert.ok(css.includes('.sidebar') && css.includes('.page-shell'));
  assert.equal(DASH_ORDER.length, 10);
  assert.equal(DASH_LABELS.review, '待审');
});

test('statusMixHtml：status 属性值转义、CSS 变量收紧，<img> / <script> 输入不产生原始标签', () => {
  const r = statusMixHtml([
    { status: 'running', label: '执行中', count: 2, pct: 40 },
    { status: '<img src=x onerror=alert(1)>', label: '<b>恶意</b>', count: 1, pct: 10 },
    { status: 'x);background:url(javascript:alert(1))', label: 'CSS', count: 3, pct: '50;background:url(javascript:alert(1))' }
  ]);
  const html = r.mix + r.mixList;
  assert.ok(!/<img/i.test(html), '不得出现原始 <img> 标签');
  assert.ok(!/<script/i.test(html), '不得出现原始 <script> 标签');
  assert.match(r.mixList, /data-status="&lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(r.mixList, /data-status="x\);background:url\(javascript:alert\(1\)\)"/);
  assert.match(r.mixList, /&lt;b&gt;恶意&lt;\/b&gt;/);
  assert.ok(!r.mix.includes('url('), '样式变量必须收紧，不能注入 CSS');
  assert.ok(!r.mix.includes('javascript:'), '非法 pct / status 不能拼进样式');
  assert.match(r.mix, /background:var\(--st-running\)/);
  assert.match(r.mix, /style="width:10%;background:var\(--st-unknown\)"/);
  const ok = statusMixHtml([{ status: 'done', label: '完成', count: 3, pct: 60 }]);
  assert.ok(ok.mixList.includes('data-cmd="status" data-status="done"'));
  assert.ok(ok.mix.includes('style="width:60%;background:var(--st-done)"'));
});

test('main.js：指挥中心 statusMix 走 statusMixHtml，不再直接拼 status 到属性/样式', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(js.includes('statusMixHtml(m.statusMix)'), '应调用纯函数 statusMixHtml');
  assert.ok(!js.includes("data-status=\"' + x.status + '\""), '不得再直接拼 x.status');
  assert.ok(!js.includes("var(--st-' + x.status + ')"), '不得再把 x.status 直接拼进样式');
});
