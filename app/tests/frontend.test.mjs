// 前端纯函数单测：node --test tests/  （全部使用虚构 fixture，不含真实看板数据）
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { computeInsights, computeBottlenecks, normalizeReason, fmtDur, criticalPathSet, edgeKey } from '../src/insights.js';
import { buildMarkdown, buildDiagramSvg, buildMermaid, buildCsv } from '../src/export.js';
import { diffAlerts, mergeAlerts, fmtAgo } from '../src/alerts.js';
import { liveGroupsHtml } from '../src/live-ui.js';
import { parseViews, cleanView, viewSummary, parseWatch, flattenRows, searchRows, upsertWatch, removeWatch, watchKey, WATCH_KEY } from '../src/views.js';
import { computeTrends, makeSnapshot, parseSnapshots, pushSnapshot, snapshotsFor, diffSnapshot, sameMetrics } from '../src/trends.js';
import { collapseChain, collapseDoneRuns, aggExpandIds } from '../src/fold.js';
import { parseRules, upsertRule, removeRule, matchRules, ruleText, RULES_KEY } from '../src/rules.js';
import { harnessListHtml } from '../src/settings-panes.js';

const NOW = 1_800_000_000_000;
const H = 3600_000;

function fixture() {
  const nodes = [
    { id: 't_a', title: '完成任务 A', status: 'done', assignee: 'dev-a', startedAt: NOW - 6 * H, completedAt: NOW - 3 * H, createdAt: NOW - 7 * H, events: [], runs: [], runCount: 1, failures: 0 },
    { id: 't_b', title: '完成任务 B', status: 'done', assignee: 'dev-a', startedAt: NOW - 8 * H, completedAt: NOW - 6 * H, createdAt: NOW - 9 * H, events: [], runs: [], runCount: 1, failures: 0 },
    { id: 't_c', title: '执行中 C', status: 'running', assignee: 'dev-b', startedAt: NOW - 2 * H, createdAt: NOW - 3 * H, events: [], runs: [], runCount: 2, failures: 0 },
    { id: 't_d', title: '执行中 D', status: 'running', assignee: 'dev-c', startedAt: NOW - 0.5 * H, createdAt: NOW - 3 * H, events: [], runs: [], runCount: 1, failures: 0 },
    { id: 't_e', title: '阻塞任务 E', status: 'blocked', assignee: 'dev-b', createdAt: NOW - 4 * H, startedAt: NOW - 3 * H, events: [{ kind: 'blocked', label: '缺少上游', detail: '等待材料', tone: 'bad', ts: NOW - 1 * H }], runs: [], runCount: 1, failures: 0 },
    { id: 't_z', title: '僵尸任务 Z', status: 'running', orphan: true, assignee: 'dev-z', startedAt: NOW - 5 * H, createdAt: NOW - 5 * H, events: [], runs: [], runCount: 1, failures: 0 },
    { id: 't_f', title: '返工任务 F', status: 'ready', assignee: 'dev-a', createdAt: NOW - 2 * H, events: [], runs: [{ status: 'failed', error: 'boom | pipe' }, { status: 'failed', error: 'again' }], runCount: 3, failures: 2 },
    { id: 't_g', title: '返工任务 G', status: 'todo', assignee: 'dev-b', createdAt: NOW - 2 * H, events: [], runs: [{ outcome: 'failed', summary: 'oops' }], runCount: 2, failures: 1 },
    { id: 't_h', title: '待办 H | 带竖线', status: 'ready', assignee: 'dev-c', createdAt: NOW - 1 * H, events: [], runs: [], runCount: 0, failures: 0 },
    { id: 't_i', title: '待办 I', status: 'ready', assignee: 'dev-c', createdAt: NOW - 0.5 * H, events: [], runs: [], runCount: 0, failures: 0 },
    { id: 't_x', title: '已归档 X', status: 'archived', createdAt: NOW - 9 * H, events: [], runs: [], runCount: 0, failures: 0 },
    { id: 't_outer', title: '项目外任务', status: 'running', boundary: true, createdAt: NOW - 5 * H, startedAt: NOW - 5 * H, events: [], runs: [], runCount: 1, failures: 0 }
  ];
  const edges = [
    { source: 't_a', target: 't_c' },
    { source: 't_b', target: 't_a' },
    { source: 't_e', target: 't_h' },
    { source: 't_a', target: 't_h' },
    { source: 't_a', target: 't_i' },
    { source: 't_z', target: 't_d' }
  ];
  return { nodes, edges };
}

test('fmtDur 基础格式', () => {
  assert.equal(fmtDur(3000), '3s');
  assert.equal(fmtDur(90_000), '1m 30s');
  assert.equal(fmtDur(2 * H), '2h');
  assert.equal(fmtDur(2 * H + 5 * 60_000), '2h 5m');
  assert.equal(fmtDur(null), '');
});

test('computeInsights 统计口径与排序', () => {
  const f = fixture();
  const I = computeInsights(f, NOW);
  // 不含归档 t_x 与边界 t_outer：共 10 个
  assert.equal(I.total, 10);
  assert.equal(I.done, 2);
  assert.equal(I.pct, 20);
  assert.equal(I.avgDur, Math.round((3 * H + 2 * H) / 2));
  assert.equal(I.maxRun, 2 * H);
  assert.deepEqual(I.running.map(n => n.id), ['t_c', 't_d']);
  assert.equal(I.runningCount, 2);
  // 阻塞 = blocked + 僵尸认领
  assert.equal(I.blockedCount, 2);
  assert.equal(I.zombieCount, 1);
  assert.equal(I.blocked[0].reason.includes('僵尸'), true);
  const be = I.blocked.find(n => n.id === 't_e');
  assert.match(be.reason, /缺少上游/);
  assert.equal(be.since, 1 * H);
  // 返工按失败次数排序
  assert.equal(I.retryCount, 2);
  assert.equal(I.retryRuns, 3);
  assert.deepEqual(I.retries.map(n => n.id), ['t_f', 't_g']);
  assert.match(I.retries[0].error, /again/);
  // 阻塞影响面（传递下游未完成任务数）
  assert.equal(I.blocked.find(n => n.id === 't_e').impact, 1);
  assert.deepEqual(I.blocked.find(n => n.id === 't_e').impactIds, ['t_h']);
  assert.equal(I.blocked.find(n => n.id === 't_z').impact, 1);
  assert.equal(I.blocked[0].id, 't_z'); // 影响相同按已卡时长降序
  // 关键路径：剩余未完成节点里最长的依赖链
  assert.equal(I.critical.length, 2);
  assert.deepEqual(I.critical.ids, ['t_e', 't_h']);
  // 数据自检：ready 却等待上游
  assert.equal(I.anomalies.some(x => x.kind === 'ready-waiting' && x.ids.includes('t_h')), true);
  // 下一步：ready 优先，上游已满足排在等待上游之前
  assert.equal(I.next[0].id, 't_i');
  assert.equal(I.next[0].pending.length, 0);
  const nh = I.next.find(n => n.id === 't_h');
  assert.deepEqual(nh.pending.map(x => x.id), ['t_e']);
});

test('兼容后端秒级时间戳（自动识别单位）', () => {
  const nowS = Math.floor(NOW / 1000);
  const flow = {
    nodes: [
      { id: 's1', title: '跑', status: 'running', startedAt: nowS - 7200, createdAt: nowS - 7300 },
      { id: 's2', title: '完', status: 'done', startedAt: nowS - 7200, completedAt: nowS - 3600 },
      { id: 's3', title: '卡', status: 'blocked', createdAt: nowS - 4000, events: [{ kind: 'blocked', label: '卡住', tone: 'bad', ts: nowS - 600 }] }
    ],
    edges: []
  };
  const I = computeInsights(flow, NOW);
  assert.equal(I.maxRun, 2 * H);
  assert.equal(I.avgDur, 1 * H);
  assert.equal(I.blocked[0].since, 600 * 1000);
  const md = buildMarkdown({ board: 'b', project: 'p', exportedAt: 't', nodes: flow.nodes, edges: [], now: NOW });
  assert.match(md, /已运行 2h/);
  assert.match(md, /已卡 10m/);
});

test('循环依赖与悬空边被标出来', () => {
  const I = computeInsights({
    nodes: [
      { id: 'a', title: 'A', status: 'running', createdAt: NOW },
      { id: 'b', title: 'B', status: 'todo', createdAt: NOW }
    ],
    edges: [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'a' },
      { source: 'a', target: 'ghost' }
    ]
  }, NOW);
  assert.equal(I.anomalies.some(x => x.kind === 'cycle' && x.ids.length === 2), true);
  assert.equal(I.anomalies.some(x => x.kind === 'dangling-edge'), true);
  assert.equal(I.critical.length >= 1, true); // 有环不无限递归
});

test('computeInsights 空数据不炸', () => {
  const I = computeInsights({ nodes: [], edges: [] }, NOW);
  assert.equal(I.total, 0);
  assert.equal(I.pct, 0);
  assert.equal(I.avgDur, null);
  assert.equal(I.maxRun, null);
  assert.deepEqual(I.running, []);
  assert.deepEqual(I.next, []);
});

test('buildMarkdown 生成快照与转义', () => {
  const f = fixture();
  const labels = { t_e: '阻塞' };
  const md = buildMarkdown({
    board: 'demo', project: 'Proj X', exportedAt: '2026/12/20 14:05:00',
    nodes: f.nodes, edges: f.edges, labels, now: NOW
  });
  assert.match(md, /^# FlowLens 项目快照/);
  assert.match(md, /- \*\*看板\*\*：demo/);
  assert.match(md, /2 \/ 10 已完成（20%）/);
  assert.match(md, /## 执行中\n\n- \*\*t_c\*\*/);
  assert.match(md, /## 阻塞 \/ 需要处理[\s\S]*缺少上游：等待材料/);
  assert.match(md, /## 下一步[\s\S]*t_i/);
  assert.match(md, /待办 H \\\| 带竖线/);
  assert.equal(md.includes('已归档 X'), false); // 归档任务不导出
  const rows = md.split('\n').filter(l => l.startsWith('| t_'));
  assert.equal(rows.some(l => l.includes('t_x')), false);
  assert.equal(rows.some(l => l.includes('t_outer')), true);
  assert.match(md, /项目外/);
  // 标点/管道转义，表格列数稳定（每条数据行 8 个 | 分隔）
  for (const r of rows) {
    assert.equal(r.split(/(?<!\\)\|/).length, 9, 'row should have 7 columns: ' + r);
  }
});

test('buildDiagramSvg 输出结构合法且无重复属性（含聚合节点）', () => {
  const f = fixture();
  const nodes = [
    f.nodes[0],
    { agg: true, id: 'agg:t_b', status: 'done', title: '✓ 2 张已完成', assignee: '', runCount: 0, failures: 0, boundary: false, orphan: false, count: 2 },
    { ...f.nodes[2], _dur: '2h', _feed: [{ kind: 'ok', text: '运行 <测试>' }] },
    { ...f.nodes[4], _dur: '', _feed: [{ kind: 'running', text: '等待' }] }
  ];
  const pos = {
    't_a': { x: 20, y: 20, w: 220, h: 84, row: 0, dir: 1 },
    'agg:t_b': { x: 280, y: 20, w: 220, h: 84, row: 0, dir: 1 },
    't_c': { x: 20, y: 160, w: 220, h: 150, row: 1, dir: 1 },
    't_e': { x: 280, y: 160, w: 220, h: 150, row: 1, dir: 1 }
  };
  const edges = [
    { source: 't_a', target: 'agg:t_b' },
    { source: 'agg:t_b', target: 't_c' },
    { source: 't_c', target: 't_e' }
  ];
  const C = new Proxy({ shadowOpacity: 0.12 }, { get: (t, k) => (k in t ? t[k] : '#123456') });
  const measure = (t) => String(t).length * 7;
  const svg = buildDiagramSvg({
    W: 560, H: 380, pos, mode: 'chain', nodes, edges, labels: { 't_e': '阻塞' },
    C, project: 'Proj <X>', board: 'demo', exportedAt: '2026/12/20 14:05', measure
  });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.match(svg, /<\/svg>$/);
  assert.match(svg, /Proj &lt;X&gt;/);
  assert.equal(svg.includes('运行 <测试>'), false, 'feed text must be XML-escaped');
  assert.match(svg, /运行 &lt;测试&gt;/);
  assert.match(svg, /\+2/);
  // 每个标签内的属性名不可重复
  const tags = svg.match(/<[a-zA-Z][^>]*>/g) || [];
  for (const tag of tags) {
    const names = (tag.match(/[a-zA-Z][a-zA-Z0-9:-]*(?==")/g) || []);
    const seen = new Set();
    for (const n of names) {
      assert.equal(seen.has(n), false, 'duplicate attribute ' + n + ' in ' + tag.slice(0, 120));
      seen.add(n);
    }
  }
});

test('diffAlerts 识别开始/阻塞/僵尸/完成/返工/超时运行', () => {
  const nowS = Math.floor(NOW / 1000);
  const prev = [
    { id: 'a', title: 'A', status: 'ready', failures: 0, events: [] },
    { id: 'b', title: 'B', status: 'running', startedAt: nowS - 2000, failures: 0, events: [] },
    { id: 'c', title: 'C', status: 'running', startedAt: nowS - 100, failures: 0, events: [] },
    { id: 'd', title: 'D', status: 'todo', failures: 0, events: [] },
    { id: 'e', title: 'E', status: 'todo', failures: 0, events: [] },
    { id: 'f', title: 'F', status: 'todo', failures: 0, events: [] },
    { id: 'x', title: '项目外', status: 'todo', boundary: true, events: [] }
  ];
  const next = [
    { id: 'a', title: 'A', status: 'running', startedAt: nowS - 10, failures: 0, events: [] },
    { id: 'b', title: 'B', status: 'running', startedAt: nowS - 2000, failures: 0, events: [] },
    { id: 'c', title: 'C', status: 'running', startedAt: nowS - 100, failures: 0, events: [] },
    { id: 'd', title: 'D', status: 'blocked', failures: 0, events: [{ kind: 'blocked', label: '缺依赖', detail: '等上游', tone: 'bad', ts: nowS }] },
    { id: 'e', title: 'E', status: 'done', completedAt: nowS, failures: 0, events: [] },
    { id: 'f', title: 'F', status: 'todo', failures: 2, events: [] },
    { id: 'g', title: 'G', status: 'running', orphan: true, failures: 0, events: [] },
    { id: 'h', title: 'H', status: 'running', startedAt: nowS - 50, failures: 0, events: [] },
    { id: 'x', title: '项目外', status: 'blocked', boundary: true, events: [] }
  ];
  const al = diffAlerts(prev, next, { now: NOW, prevNow: NOW - 5 * 60_000, staleMinutes: 30 });
  const kinds = al.map(x => x.kind + ':' + x.id);
  assert.deepEqual(kinds.sort(), ['blocked:d', 'done:e', 'retry:f', 'running:a', 'stale:b'].sort());
  assert.match(al.find(x => x.kind === 'blocked').text, /缺依赖：等上游/);
  assert.match(al.find(x => x.kind === 'stale').text, /运行超时/);
  // 新出现的 h 不告警（无 prev），项目外 x 忽略
  assert.equal(al.some(x => x.id === 'h' || x.id === 'x'), false);
  // 首次加载（prev 为空）不刷屏
  assert.deepEqual(diffAlerts([], next, { now: NOW }), []);
});

test('mergeAlerts 去重并倒序保留上限', () => {
  const h = [{ key: 'old', text: 'old' }];
  const fresh = [{ key: 'new', text: 'new' }, { key: 'old', text: 'dup' }];
  const m = mergeAlerts(h, fresh, 2);
  assert.deepEqual(m.map(x => x.key), ['new', 'old']);
  assert.equal(m[1].text, 'dup'); // 新快照优先
  assert.equal(fmtAgo(NOW - 90_000, NOW), '1 分钟前');
  assert.equal(fmtAgo(NOW - 7200_000, NOW), '2 小时前');
});

test('Mermaid 导出：状态类 / 转义 / 过滤不存在的边', () => {
  const m = buildMermaid({
    board: 'dev', project: '云枢',
    nodes: [
      { id: 't1', title: '标题 "A" [x]', status: 'done' },
      { id: 't2', title: '跑', status: 'running' },
      { id: 't3', title: '归档', status: 'archived' }
    ],
    edges: [{ source: 't1', target: 't2' }, { source: 't2', target: 'ghost' }]
  });
  assert.match(m, /^flowchart LR\n/);
  assert.match(m, /t1\["t1 标题 #quot;A#quot;  x "?\]:::done/);
  assert.ok(!m.includes('t3'));
  assert.match(m, /n_t1 --> n_t2/);
  assert.ok(!m.includes('ghost'));
  assert.match(m, /classDef blocked /);
});

test('CSV 导出：BOM / 12 列 / 转义 / 耗时与上游 / 阻塞原因', () => {
  const csv = buildCsv({
    nodes: [
      { id: 'a', title: '标题,带逗号 "引号"', status: 'done', assignee: 'manong', priority: 1, createdAt: NOW - 3 * H, startedAt: NOW - 2 * H, completedAt: NOW - 1 * H, failures: 0, events: [] },
      { id: 'b', title: '卡住', status: 'blocked', failures: 2, events: [{ kind: 'blocked', label: '缺依赖', detail: '等上游', tone: 'bad', ts: NOW }] },
      { id: 'x', title: '项目外', status: 'done', boundary: true }
    ],
    edges: [{ source: 'a', target: 'b' }],
    labels: { a: '已完成', b: '阻塞' }
  });
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  const rows = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(rows.length, 3); // 表头 + 2 个任务（项目外排除）
  assert.equal(rows[0].split(',').length, 12);
  assert.match(rows[1], /^a,"标题,带逗号 ""引号""",已完成,manong,1,/);
  assert.match(rows[1], /,3600,0,,$/);
  assert.match(rows[2], /,2,缺依赖：等上游,a$/);
});


test('远程模式活动会话带报错口径说明', () => {
  const html = liveGroupsHtml({ running: [{ state: 'running', profile: 'dev', title: '跑任务', startedAt: 1, detail: '执行中' }], errors: [], errorsNote: '远程接口不提供失败回合明细', generatedAt: 1 }, { showEmptyErr: true });
  assert.match(html, /远程接口不提供失败回合明细/);
  assert.doesNotMatch(html, /没有报错的会话/);
});

test('保存视图：清洗、去重、摘要，坏 JSON 不崩', () => {
  assert.deepEqual(parseViews('not json'), []);
  const list = parseViews([
    { name: '  看阻塞 ', board: 'dev', q: ' API ', hidden: ['done', 'done', 3], collapseDone: false },
    { name: '看阻塞', board: 'dev', q: 'dup', hidden: [] },
    { name: '', board: 'dev' },
    { name: '坏隐藏', board: 'dev', hidden: 'x' }
  ]);
  assert.equal(list.length, 2);
  assert.equal(list[0].name, '看阻塞');
  assert.equal(list[0].q, 'API');
  assert.deepEqual(list[0].hidden, ['done']);
  assert.equal(list[0].collapseDone, false);
  assert.deepEqual(list[1].hidden, []);
  assert.equal(viewSummary(list[0]), '搜索「API」 · 隐藏 1 种状态');
  assert.equal(viewSummary({ q: '', hidden: [] }), '全部状态');
  assert.equal(cleanView(null), null);
});

test('保存视图兼容条件筛选：旧视图缺字段按全部，新视图四字段保留，摘要带筛选概要', () => {
  // 旧视图（只有 name/board/q/hidden/collapseDone）→ 条件筛选四字段按「全部」补齐
  const old = cleanView({ name: '旧视图', board: 'dev', q: 'API', hidden: ['done'] });
  assert.deepEqual(old, { name: '旧视图', board: 'dev', q: 'API', hidden: ['done'], collapseDone: true, assignee: '', priority: '', days: 0, failures: '' });
  assert.equal(viewSummary(old), '搜索「API」 · 隐藏 1 种状态');
  // 新视图：四字段保留，q 为空时摘要只剩状态 + 条件
  const fresh = cleanView({ name: '阻塞给我', board: 'dev', q: '', hidden: [], collapseDone: true, assignee: ' dev-a ', priority: 'ge2', days: '7', failures: 'gt0' });
  assert.equal(fresh.assignee, 'dev-a');
  assert.equal(fresh.priority, 'ge2');
  assert.equal(fresh.days, 7);
  assert.equal(fresh.failures, 'gt0');
  assert.equal(viewSummary(fresh), '全部状态 · 负责人 dev-a · 优先级 ≥ 2 · 近 7 天创建 · 失败 > 0');
  // 脏字段回退「全部」
  const bad = cleanView({ name: '脏字段', board: 'dev', assignee: 7, priority: 'gt5', days: 99, failures: 'x' });
  assert.equal(bad.assignee, '');
  assert.equal(bad.priority, '');
  assert.equal(bad.days, 0);
  assert.equal(bad.failures, '');
  assert.equal(viewSummary(bad), '全部状态');
  // 新旧视图混存在同一个列表里都能读
  const list = parseViews([{ name: 'v1', board: 'dev', assignee: 'dev-a', days: 30 }, { name: 'v2', board: 'dev' }]);
  assert.equal(list.length, 2);
  assert.equal(list[0].days, 30);
  assert.equal(list[1].assignee, '');
  assert.equal(list[1].days, 0);
});

test('回归：筛选条与保存视图接线（筛选按钮/弹层/四控件/概要 chip/清空，旧数据兼容）', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  for (const id of ['filterBtn', 'filterCnt', 'filterChip', 'filterTxt', 'filterClear', 'filterPop', 'fAssignee', 'fPriority', 'fDays', 'fFailures', 'filterReset', 'filterDone', 'filterEmpty', 'filterEmptySub', 'filterEmptyClear']) {
    assert.ok(html.includes('id="' + id + '"'), 'index.html 缺 #' + id);
  }
  // 三个数值下拉的候选项与口径一致（解析选项表，不锁死标签的空白与属性顺序）
  const opts = id => {
    const m = html.match(new RegExp('<select id="' + id + '">([\\s\\S]*?)</select>'));
    return m ? Array.from(m[1].matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g), x => [x[1], x[2]]) : [];
  };
  assert.deepEqual(opts('fPriority'), [['', '全部'], ['gt0', '&gt; 0'], ['ge2', '≥ 2']]);
  assert.deepEqual(opts('fDays'), [['0', '全部'], ['7', '近 7 天'], ['30', '近 30 天']]);
  assert.deepEqual(opts('fFailures'), [['', '全部'], ['gt0', '&gt; 0'], ['ge2', '≥ 2']]);
  // 纯函数在 main.js 里真的用上了
  assert.ok(js.includes("} from './filters.js';"), 'main.js 未引入 filters.js');
  assert.ok(js.includes('return applyFilters(D.nodes, st.filter, Date.now())') && js.includes('!st.watchOnly || isWatched(st.board, st.project, n.id)'), '画布/时间线未走 filteredNodes（含关注虚拟视图）');
  assert.equal((js.match(/const vis = filteredNodes\(\);/g) || []).length, 2, 'relayout 与 renderTimeline 都应使用 filteredNodes');
  for (const w of ['filterBtn', 'filterClear', 'filterReset', 'filterDone', 'fAssignee', 'fPriority', 'fDays', 'fFailures']) {
    assert.ok(js.includes("#" + w + "'"), 'main.js 未绑定 #' + w);
  }
  assert.ok(js.includes('updateFilterUi();') && js.includes('function updateFilterUi()'), '缺少筛选概要刷新逻辑');
  assert.ok(js.includes('function openFilterPop()') && js.includes('function closeFilterPop()') && js.includes('function clearFilter()'), '缺少筛选弹层/清空逻辑');
  // 持久化：fl.v1 带 filter 字段；旧 fl.v1 没有该字段时按全部读
  assert.ok(js.includes('filter: normalizeFilter(st.filter)'));
  assert.ok(js.includes('st.filter = normalizeFilter(saved.filter);'));
  // 保存视图：写入带四个字段、应用时兼容旧视图、sameView 比较过滤条件
  assert.ok(js.includes('}, normalizeFilter(st.filter)));'), 'confirmSaveView 未写入筛选字段');
  assert.ok(/st\.filter = normalizeFilter\(v\);/.test(js), '旧保存视图没有条件筛选字段时也走 normalizeFilter');
  assert.ok(js.includes('return filterEq(v, st.filter);'));
  // 样式
  assert.ok(css.includes('.filterbar .filterbtn') && css.includes('.filterbar .filterchip') && css.includes('.fpop{'));
});

test('关注任务：upsert 置顶去重 / 删除 / 坏数据清洗', () => {
  assert.deepEqual(parseWatch('{'), []);
  const item = { board: 'dev', project: 'p1', projectName: '项目一', id: 't_1', title: '旧标题', status: 'todo' };
  let list = upsertWatch([], item);
  assert.equal(list.length, 1);
  list = upsertWatch(list, { board: 'dev', project: 'p2', projectName: '项目二', id: 't_2', title: 'B', status: 'running' });
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 't_2');
  list = upsertWatch(list, { ...item, title: '新标题', status: 'blocked' });
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 't_2');
  assert.equal(list[1].id, 't_1');
  assert.equal(list[1].title, '新标题');
  assert.equal(watchKey('dev', 'p1', 't_1'), 'dev|p1|t_1');
  list = removeWatch(list, 'dev', 'p1', 't_1');
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 't_2');
  assert.equal(WATCH_KEY, 'fl.watch.v1');
});

test('跨项目全局搜索：拍平排除归档/边界，匹配标题/编号/责任人并截断', () => {
  const projects = [{ id: 'p1', name: '项目一' }, { id: 'p2', name: '项目二' }];
  const flows = {
    p1: { nodes: [
      { id: 't_a', title: '支付回调修复', status: 'running', assignee: 'manong' },
      { id: 't_x', title: '支付归档', status: 'archived', assignee: 'manong' },
      { id: 't_b', title: '边界支付', status: 'running', boundary: true, assignee: 'manong' }
    ] },
    p2: { nodes: [{ id: 't_c', title: '报表导出', status: 'blocked', assignee: 'pay-dev' }] }
  };
  const rows = flattenRows('dev', projects, flows);
  assert.equal(rows.length, 2);
  assert.deepEqual(searchRows(rows, '支付').map(r => r.node.id), ['t_a']);
  assert.deepEqual(searchRows(rows, 'PAY-DEV').map(r => r.node.id), ['t_c']);
  assert.deepEqual(searchRows(rows, 't_c').map(r => r.node.id), ['t_c']);
  assert.equal(searchRows(rows, '   ').length, 0);
  assert.equal(searchRows(rows, '支付', 1).length, 1);
});

test('全局搜索：命中评论 / 事件 / 运行记录 / 会话标题', () => {
  const rows = [{
    board: 'dev',
    node: {
      id: 't_x', title: '普通任务', assignee: 'dev-a',
      comments: [{ body: '这里卡在迁移编号冲突', author: 'manong' }],
      events: [{ kind: 'gave_up', label: 'dispatcher 放弃', detail: '连续 3 次失败' }],
      runs: [{ profile: 'backend-developer', summary: '补了幂等校验', error: 'ENOSPC' }],
      sessionTitle: '修复库存扣减并发'
    }
  }];
  for (const q of ['迁移编号', 'MANONG', '放弃', 'ENOSPC', '幂等校验', '库存扣减']) {
    assert.deepEqual(searchRows(rows, q).map(r => r.node.id), ['t_x'], q);
  }
  assert.equal(searchRows(rows, '不存在的词').length, 0);
});

test('远程 searchRows：先按相关性排序再截断，精确编号不会被 newer 正文命中挤出', () => {
  const rows = [
    { projectName: '云枢', node: { id: 't_new', title: '无关', body: 'x', created_at: 999 } },
    { projectName: '云枢', node: { id: 't_exact', title: '无关标题', created_at: 1 } },
    { projectName: '云枢', node: { id: 't_zother', title: 't_exact 在标题里', created_at: 500 } },
  ];
  // 关键：正文命中字段也包含 needle；t_exact 作为 id 完全匹配必须排第一
  const hits = searchRows(rows, 't_exact', 1);
  assert.deepEqual(hits.map(r => r.node.id), ['t_exact']);
  // 标题命中优先于仅正文/其它字段命中
  const rows2 = [
    { projectName: '云枢', node: { id: 't_b', title: '普通任务', created_at: 999 } },
    { projectName: '云枢', node: { id: 't_a', title: '支付回调修复', created_at: 1 } },
  ];
  rows2[0].node.sessionTitle = '支付相关';
  assert.deepEqual(searchRows(rows2, '支付', 1).map(r => r.node.id), ['t_a']);
});


test('趋势：近 7 天完成吞吐与负责人负载统计', () => {
  const now = new Date(2026, 11, 20, 15, 0, 0).getTime();
  const flow = { nodes: [
    { id: 't1', status: 'done', assignee: 'dev-a', completedAt: now - 3600_000 },
    { id: 't2', status: 'done', assignee: 'dev-a', completedAt: now - 26 * 3600_000 },
    { id: 't3', status: 'done', assignee: 'dev-b', completedAt: now - 10 * 86400_000 },
    { id: 't4', status: 'running', assignee: 'dev-b' },
    { id: 't5', status: 'blocked', assignee: 'dev-b' },
    { id: 't6', status: 'todo', assignee: '' },
    { id: 't7', status: 'archived', assignee: 'dev-a' },
    { id: 't8', status: 'done', assignee: 'dev-c', completedAt: now - 30 * 60_000, boundary: true }
  ] };
  const T = computeTrends(flow, now, 7);
  assert.equal(T.buckets.length, 7);
  assert.equal(T.totalDone, 2);
  assert.equal(T.buckets[6].count, 1);
  assert.equal(T.buckets[5].count, 1);
  assert.equal(T.maxDay, 1);
  const a = T.owners.find(o => o.name === 'dev-a');
  const b = T.owners.find(o => o.name === 'dev-b');
  assert.equal(a.done7d, 2);
  assert.equal(b.running, 1);
  assert.equal(b.blocked, 1);
  assert.equal(b.done7d, 0);
  assert.ok(T.owners.some(o => o.name === '未分配'));
  assert.equal(T.owners[0].name, 'dev-b'); // 活跃负载优先
});

test('体检快照：差异对比、去重与按项目过滤', () => {
  const now = 1_800_000_000_000;
  const I1 = { total: 10, done: 4, pct: 40, runningCount: 2, blockedCount: 1, retryCount: 1, anomalies: [{ text: 'x' }], avgDur: 7200_000, critical: { length: 4 } };
  const I2 = { total: 10, done: 6, pct: 60, runningCount: 1, blockedCount: 0, retryCount: 0, anomalies: [], avgDur: 6600_000, critical: { length: 3 } };
  const s1 = makeSnapshot('dev', 'p1', I1, now);
  const s2 = makeSnapshot('dev', 'p1', I2, now + 3600_000);
  const sOther = makeSnapshot('dev', 'p2', I1, now);
  let list = pushSnapshot([], s1);
  list = pushSnapshot(list, s2);
  list = pushSnapshot(list, s2); // 重复不新增
  list = pushSnapshot(list, sOther);
  assert.equal(parseSnapshots(list).length, 3);
  assert.equal(snapshotsFor(list, 'dev', 'p1').length, 2);
  assert.equal(sameMetrics(s1, s1), true);
  assert.equal(sameMetrics(s1, s2), false);
  const d = diffSnapshot(s1, s2);
  const text = d.map(x => x.text).join('|');
  assert.match(text, /完成数 \+2/);
  assert.match(text, /完成率 \+20pt/);
  assert.match(text, /阻塞 -1/);
  assert.match(text, /平均耗时 -600s/);
  assert.equal(d.indexOf(d.find(x => x.label === '完成数')), 0);
  assert.deepEqual(diffSnapshot(s1, s1), []);
  assert.equal(parseSnapshots('bad json').length, 0);
});

test('自定义告警规则：清洗、增删、按负责人与事件匹配', () => {
  assert.equal(RULES_KEY, 'fl.rules.v1');
  let rs = parseRules([{ assignee: 'Manong ', kind: 'blocked' }, { assignee: 'manong', kind: 'blocked' }, { kind: 'bogus' }]);
  assert.equal(rs.length, 1);
  assert.equal(rs[0].id, 'manong|blocked');
  rs = upsertRule(rs, { assignee: '', kind: 'done' });
  assert.equal(rs.length, 2);
  assert.equal(ruleText(rs[0]), '任意负责人 · done');
  rs = upsertRule(rs, { assignee: 'manong', kind: 'blocked', enabled: true });
  const off = rs.map(r => r.id === 'manong|blocked' ? { ...r, enabled: false } : r);
  const alerts = [
    { key: 'a1', kind: 'blocked', assignee: 'manong', text: '阻塞' },
    { key: 'a2', kind: 'blocked', assignee: 'dev-b', text: '别的阻塞' },
    { key: 'a3', kind: 'done', assignee: 'manong', text: '完成' }
  ];
  assert.deepEqual(matchRules(alerts, rs).map(h => h.alert.key), ['a1', 'a3']);
  assert.deepEqual(matchRules(alerts, off).map(h => h.alert.key), ['a3']);
  assert.equal(parseRules(off).find(r => r.id === 'manong|blocked').enabled, false);
  rs = removeRule(rs, '|done');
  assert.equal(rs.some(r => r.kind === 'done'), false);
  rs = removeRule(rs, 'manong|blocked');
  assert.equal(rs.length, 0);
  assert.equal(matchRules([], rs).length, 0);
});

test('折叠：连续已完成区段整段收起，点击聚合节点整段展开', () => {
  const mk = (id, status, extra) => Object.assign({ id, title: id, status, boundary: false }, extra || {});
  const vis = [mk('a', 'done'), mk('b', 'done'), mk('c', 'done'), mk('d', 'done'), mk('r', 'running'), mk('t', 'todo')];
  const es = vis.slice(1).map((n, i) => ({ source: vis[i].id, target: n.id }));

  // 关闭折叠：不处理
  assert.equal(collapseChain(vis, es, { enabled: false, expanded: new Set() }), null);

  // 默认：4 张已完成折成 1 个聚合节点，共 3 个节点
  const c = collapseChain(vis, es, { expanded: new Set() });
  assert.equal(c.collapsed, 4);
  assert.deepEqual(c.nodes.map(n => n.id), ['agg:a', 'r', 't']);
  assert.deepEqual(aggExpandIds(c.nodes[0]), ['a', 'b', 'c', 'd']);

  // 只要段里有一个 id 被标为展开，整段 4 张全部展开，不再折回剩下 3 张
  const e = collapseChain(vis, es, { expanded: new Set(['b']) });
  assert.equal(e, null);

  // boundary 的 done 卡不参与折叠，并切断区段
  const vis2 = [mk('x', 'done', { boundary: true }), mk('a', 'done'), mk('b', 'done'), mk('r', 'running')];
  const es2 = vis2.slice(1).map((n, i) => ({ source: vis2[i].id, target: n.id }));
  const c2 = collapseChain(vis2, es2, { expanded: new Set() });
  assert.deepEqual(c2.nodes.map(n => n.id), ['x', 'agg:a', 'r']);

  // 非单链（分叉）不折叠
  const vis3 = [mk('a', 'done'), mk('b', 'done'), mk('c', 'done')];
  const es3 = [{ source: 'a', target: 'b' }, { source: 'a', target: 'c' }];
  assert.equal(collapseChain(vis3, es3, { expanded: new Set() }), null);
});

test('折叠：任意 DAG 里的线性已完成区段也折叠（不要求整张图是单链）', () => {
  const mk = (id, status) => ({ id, title: id, status, boundary: false });
  // todo →（done → done → done）→ running，另有一条旁支 todo → running
  const vis = [mk('a', 'todo'), mk('b', 'done'), mk('c', 'done'), mk('d', 'done'), mk('r', 'running'), mk('s', 'running')];
  const es = [
    { source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'd' },
    { source: 'd', target: 'r' }, { source: 'a', target: 's' }
  ];
  const c = collapseDoneRuns(vis, es, { expanded: new Set() });
  assert.ok(c, '带分叉的看板也要能把连续已完成区段折起来');
  assert.equal(c.collapsed, 3);
  assert.deepEqual(c.nodes.map(n => n.id), ['a', 'agg:b', 'r', 's']);
  const agg = c.nodes.find(n => n.agg);
  assert.deepEqual(aggExpandIds(agg), ['b', 'c', 'd']);
  // 边改挂：a→agg、agg→r，旁支 a→s 保留
  assert.deepEqual(c.edges.map(e => e.source + '>' + e.target).sort(), ['a>agg:b', 'a>s', 'agg:b>r']);

  // 段里任一节点被展开 → 整段还原，其它段照旧
  const vis2 = [mk('x', 'done'), mk('y', 'done'), mk('p', 'running'), mk('m', 'done'), mk('n', 'done')];
  const es2 = [
    { source: 'x', target: 'y' }, { source: 'y', target: 'p' },
    { source: 'p', target: 'm' }, { source: 'm', target: 'n' }
  ];
  const c2 = collapseDoneRuns(vis2, es2, { expanded: new Set(['m']) });
  assert.deepEqual(c2.nodes.map(n => n.id), ['agg:x', 'p', 'm', 'n']);
  assert.equal(c2.collapsed, 2);

  // 开关关闭时一律不折
  assert.equal(collapseDoneRuns(vis, es, { enabled: false, expanded: new Set() }), null);

  // 段中有分叉出边的节点是段尾：b 还有一条出边到 z，于是 a→b 折成聚合节点，出边改挂到 c 与 z，c 单独不成段
  const vis4 = [mk('a', 'done'), mk('b', 'done'), mk('c', 'done'), mk('z', 'todo')];
  const es4 = [
    { source: 'a', target: 'b' }, { source: 'b', target: 'c' },
    { source: 'b', target: 'z' }
  ];
  const c4 = collapseDoneRuns(vis4, es4, { expanded: new Set() });
  assert.deepEqual(c4.nodes.map(n => n.id), ['agg:a', 'c', 'z']);
  assert.deepEqual(aggExpandIds(c4.nodes[0]), ['a', 'b']);
});

test('回归：卡片内动态行的类名不得撞上左侧活动会话侧栏 .live', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(!/class="fi[^"]*\blive\b/.test(src), '动态行 class 里不能再有 live');
  assert.ok(src.includes("querySelector('.fi.cur .dur')"), '计时刷新要跟着新类名走');
});

test('设置页：连接 Hermes + Harness 接入（Codex / DeepSeek），且不收集 API Key', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.ok(html.includes('data-stab="harness"') && html.includes('id="paneHarness"'));
  assert.ok(html.includes('id="harnessList"') && html.includes('id="harnessSave"') && html.includes('id="harnessProbe"'));
  for (const cmd of ['get_harness_settings', 'probe_harness', 'save_harness_settings']) assert.ok(js.includes(cmd), cmd);
  assert.ok(harnessListHtml({ codexEnabled: true, codexDir: '', deepseekEnabled: true, deepseekKeywords: 'deepseek', localEnabled: true }, []).includes('id="hCodexEn"'), 'Harness 面板含 Codex 开关');
  assert.ok(harnessListHtml({ codexEnabled: true, codexDir: '', deepseekEnabled: true, deepseekKeywords: 'deepseek', localEnabled: true }, []).includes('id="hDeepKeys"'), 'Harness 面板含 DeepSeek 关键词');
  assert.ok(harnessListHtml({ codexEnabled: true, codexDir: '', deepseekEnabled: true, deepseekKeywords: 'deepseek', localEnabled: true }, []).includes('id="hLocalEn"'), 'Harness 面板含本地模型开关');
  // 切片只到 Harness 面板结束：其后是「通知」面板（webhook URL 按需求用密码框，不属于 Harness 的 API Key）
  const pane = html.slice(html.indexOf('id="paneHarness"'), html.indexOf('id="paneNotify"'));
  assert.ok(!/<input[^>]*type="password"/.test(pane), 'Harness 面板不得收集口令 / API Key');
  assert.ok(css.includes('.hcard') && css.includes('.stabrow'));
  // 活动会话来源标签：行为断言（喂一条 codex 会话看渲染结果），不再读源码查字面量（复评 P2-5）
  const lv = liveGroupsHtml({ running: [{ state: 'running', source: 'codex', profile: 'manong', title: 't', detail: 'd' }] });
  assert.ok(lv.includes('<span class="lv-src">Codex</span>'), 'codex 来源应渲染成 Codex 标签');
});

test('设置页「通知」区：webhook 配置只走本机命令，不落 localStorage / 不打印', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.ok(html.includes('data-stab="notify"') && html.includes('id="paneNotify"') && html.includes('id="footNotify"'));
  for (const id of ['ntEnabled', 'ntKind', 'ntUrl', 'ntQuietStart', 'ntQuietEnd', 'ntMinInt', 'ntSave', 'ntTest']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.ok(/<input[^>]*id="ntUrl"[^>]*type="password"/.test(html), 'webhook URL 要用密码输入框');
  assert.ok(html.includes('value="feishu"') && html.includes('value="dingtalk"') && html.includes('value="generic"'), '渠道下拉：飞书 / 钉钉 / 通用');
  for (const cmd of ["invoke('notify_get')", "invoke('notify_set'", "invoke('notify_test'", "invoke('notify_send'"]) {
    assert.ok(js.includes(cmd), cmd);
  }
  assert.ok(js.includes('pushNotifyFor(newOnes)'), '新告警才考虑外发');
  const pStart = js.indexOf('function processAlerts(');
  const pGate = js.indexOf('if (!alertsEnabled) return;', pStart);
  assert.ok(pStart > 0 && pGate > pStart && js.slice(pStart, pGate).includes('pushNotifyFor(newOnes)'), '外发要在「系统通知」开关之前判定，受自己的开关管');
  assert.ok(js.includes('NOTIFY_SENT_KEY') && js.includes('DET.detached') && js.includes("CUR_MODE === 'remote'"), '抑制记录 / 独立窗口 / 远程模式都要挡住外发');
  // url 属凭据：不许把 webhook 地址写进浏览器存储或打印到控制台
  assert.ok(!/localStorage\.setItem\([^)]*(NOTIFY_CFG|ntUrl|\.url)/.test(js), 'url 不得写入 localStorage');
  assert.ok(!/console\.\w+\([^)]*(NOTIFY_CFG|ntUrl|\.url)/.test(js), 'url 不得打印到控制台');
  assert.ok(css.includes('.ntgrid') && css.includes('.ntip'));
});

test('窗口：默认尺寸加大、顶栏按钮不压缩换行、几何记忆（window.json）', () => {
  const fs = require('node:fs');
  const conf = JSON.parse(fs.readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  const main = conf.app.windows.find(w => w.label === 'main');
  assert.ok(main.width >= 1500 && main.height >= 900, '默认主窗口应 ≥ 1500×900');
  assert.ok(main.minWidth >= 1200 && main.minHeight >= 700);
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.topbar > * { flex: 0 0 auto; }'));
  assert.ok(css.includes('.topbar .livebtn, .topbar .connbtn, .topbar .iconbtn { flex: 0 0 auto; white-space: nowrap; }'));
  const rs = fs.readFileSync(new URL('../src-tauri/src/window_state.rs', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.ok(rs.includes('window.json') && rs.includes('position_visible'));
  assert.ok(lib.includes('restore_window_geom') && lib.includes('save_main_geom') && lib.includes('throttled_save_main_geom'));
});

test('流程页新建任务：对话框 + 通过本机 Hermes kanban CLI 创建', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const rs = fs.readFileSync(new URL('../src-tauri/src/task_create.rs', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.ok(html.includes('id="newTaskBtn"') && html.includes('id="newMask"'));
  for (const id of ['newTaskTitle', 'newTaskBody', 'newTaskAssignee', 'newTaskProject', 'newTaskGo', 'newTaskCancel', 'newTaskRes']) {
    assert.ok(html.includes('id="' + id + '"'), '缺少 #' + id);
  }
  assert.ok(js.includes("invoke('create_task'") && js.includes('function openNewTask') && js.includes('async function submitNewTask'));
  assert.ok(js.includes("e.key === 'c' || e.key === 'C'"));
  assert.ok(css.includes('.modal.newtask') && css.includes('.fields textarea'));
  // 写入只走官方 CLI、argv 传参（不拼 shell 字符串）
  assert.ok(rs.includes('"kanban"') && rs.includes('"create"') && rs.includes('"--json"') && rs.includes('"flowlens"'));
  assert.ok(!rs.includes('sh -c') && !rs.includes('"bash"'));
  assert.ok(lib.includes('mod task_create') && lib.includes('fn create_task') && lib.includes('create_task,'));
  // 远程模式必须拒绝写入
  assert.ok(lib.includes('远程模式下不支持新建任务'));
});


test('自然语言建卡：Hermes Agent 页签 + 可选模型 + 核实结果', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const rsAgent = fs.readFileSync(new URL('../src-tauri/src/agent_create.rs', import.meta.url), 'utf8');
  const rsModels = fs.readFileSync(new URL('../src-tauri/src/models.rs', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  for (const id of ['newTabForm', 'newTabAgent', 'newPaneForm', 'newPaneAgent', 'newAgentText', 'newAgentModel', 'newAgentCtx']) {
    assert.ok(html.includes('id="' + id + '"'), '缺少 #' + id);
  }
  assert.ok(js.includes("invoke('list_models')") && js.includes("invoke('agent_create_task'"));
  assert.ok(js.includes('async function submitAgentTask') && js.includes('async function loadModelChoices'));
  assert.ok(js.includes("localStorage.setItem('fl.newmode'"));
  // 后端：Agent 走 hermes -z -t kanban -m/--provider；建完必须 show --json 核实
  assert.ok(rsAgent.includes('"-z"') && rsAgent.includes('"kanban"') && rsAgent.includes('"--ignore-rules"'));
  assert.ok(rsAgent.includes('"-m"') && rsAgent.includes('"--provider"'));
  assert.ok(rsAgent.includes('"show"') && rsAgent.includes('"--json"'));
  assert.ok(rsAgent.includes('不要修改、完成、删除'));
  // 模型清单读本机 Hermes 配置；本地 provider 走 custom:
  assert.ok(rsModels.includes('active_profile') && rsModels.includes('config.yaml') && rsModels.includes('custom:'));
  assert.ok(lib.includes('fn list_models') && lib.includes('async fn agent_create_task'));
  assert.ok(lib.includes('list_models,') && lib.includes('agent_create_task,'));
  assert.ok(lib.includes('spawn_blocking'));
  const toml = fs.readFileSync(new URL('../src-tauri/Cargo.toml', import.meta.url), 'utf8');
  assert.ok(toml.includes('serde_yaml'));
});


test('新建任务：负责人/项目选择保留为默认；指令优先；项目可手输新名字自动建项目', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const add = fs.readFileSync(new URL('../src-tauri/src/project_add.rs', import.meta.url), 'utf8');
  const ag = fs.readFileSync(new URL('../src-tauri/src/agent_create.rs', import.meta.url), 'utf8');
  // 负责人 / 项目两栏在页签面板之外（两个页签都能用）
  assert.ok(html.indexOf('id="newTaskProject"') > html.indexOf('id="newPaneAgent"'));
  assert.ok(/<input[^>]*id="newTaskProject"[^>]*list="newTaskProjectList"|<input[^>]*list="newTaskProjectList"[^>]*id="newTaskProject"/.test(html));
  assert.ok(html.includes('<datalist id="newTaskProjectList"></datalist>'));
  assert.ok(html.includes('id="newAgentCtx" hidden'));
  // 前端：输入框文字先匹配已有项目（纯匹配在 project-pick.js，行为单测见 project-pick.test.mjs），否则 ensure_project 新建
  assert.ok(js.includes("from './project-pick.js'") && js.includes('projectFieldLabel(raw, projects)'), '项目输入匹配走 project-pick.js 纯函数');
  assert.ok(js.includes('async function resolveProjectInput'));
  assert.ok(js.includes("invoke('ensure_project', { board: st.board, name: raw })"));
  assert.ok(js.includes("invoke('agent_create_task', { board: st.board, instruction, model, provider, assignees, projects: projectsRef, defaultAssignee, defaultProject: rp.id || null })"));
  assert.ok(js.includes("project: rp.id, model: mModel, provider: mProvider }") && js.includes("rp.created ? ' · 已新建项目「'"));
  assert.ok(js.includes('指令里点名的负责人 / 项目优先；没点名就用下面选的'));
  assert.ok(js.includes('/不关联项目|不挂项目|不关联|无项目/'));
  // 后端：ensure_project 走官方 hermes project create --board；提示词写明默认值/指令优先
  assert.ok(lib.includes('fn ensure_project') && lib.includes('ensure_project,'));
  assert.ok(add.includes('"project", "create"') && add.includes('cmd.args(["--board", board, name])'));
  assert.ok(add.includes('pub fn extract_project_id') && add.includes('pub fn match_existing'));
  assert.ok(ag.includes('默认负责人（用户指令里没点名负责人时用它）'));
  assert.ok(ag.includes('默认项目 id（用户指令里没点名项目时传它）'));
  assert.ok(ag.includes('用户指令里点名了负责人') && ag.includes('指令里没点名就用「默认项目」'));
});


test('表单模式可选模型；无项目看板可切回；看板菜单底部可新建看板', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const tc = fs.readFileSync(new URL('../src-tauri/src/task_create.rs', import.meta.url), 'utf8');
  const ba = fs.readFileSync(new URL('../src-tauri/src/board_add.rs', import.meta.url), 'utf8');
  // 表单页签里的模型下拉 + 双下拉同时填充
  assert.ok(html.includes('id="newTaskModel"'));
  assert.ok(html.indexOf('id="newTaskModel"') < html.indexOf('id="newPaneAgent"'));
  assert.ok(/const agent = \$\('#newAgentModel'\),\s*form = \$\('#newTaskModel'\)/.test(js), '两个模型下拉（表单 / Agent 页签）同时填充');
  assert.ok(js.includes('不固定（按负责人默认模型执行）'));
  // 表单创建带 model / provider（固定 worker 执行模型），后端转成 --model / --provider
  assert.ok(js.includes("invoke('create_task', { board: st.board, title, body: body || null, assignee, project: rp.id, model: mModel, provider: mProvider })"));
  assert.ok(tc.includes('a.push("--model".to_string())') && tc.includes('a.push("--provider".to_string())'));
  assert.ok(tc.includes('fn args_model_and_provider'));
  assert.ok(lib.includes('model: Option<String>,') && lib.includes('provider: Option<String>,'));
  // 切换看板：无项目不清空顶部界面、不锁死，能切回；成功后清掉空态提示
  assert.ok(js.includes('function showEmptyBoard(slug)') && js.includes('function clearFatal()'));
  assert.ok(js.includes("if (!st.project) { showEmptyBoard(slug); return; }"));
  assert.ok(js.includes("D = { board: slug, project: { id: '', slug: '', name: '（无项目）' }, nodes: [], edges: [], activity: null };"));
  assert.ok(js.includes('clearFatal();') && js.includes("buildTop(); buildChips(); buildNodes(); buildLegend();"));
  // 看板下拉底部新建看板 + 弹窗 + 后端命令
  assert.ok(js.includes('＋ 新建看板…') && js.includes("cls: 'newboard', newBoard: true"));
  assert.ok(js.includes("if (it.newBoard) { openNewBoard(); return; }"));
  assert.ok(html.includes('id="newBoardMask"') && html.includes('id="nbSlug"') && html.includes('id="nbGo"'));
  assert.ok(js.includes("invoke('create_board', { slug, name: name || null })"));
  assert.ok(css.includes('.menu button.newboard,.menu button.newproject{'));
  assert.ok(lib.includes('pub mod board_add;') && lib.includes('fn create_board(') && lib.includes('create_board,'));
  assert.ok(ba.includes('"kanban".to_string()') && ba.includes('"boards".to_string()') && ba.includes('"create".to_string()'));
  assert.ok(ba.includes('pub fn valid_slug') && ba.includes('仅本地模式可用'));
  assert.ok(ba.includes('#[test]') && ba.includes('fn slug_validation'));
});

/* ---------- FlowLens-06：computeBottlenecks / normalizeReason（瓶颈聚合 + 返工聚类） ---------- */

test('computeBottlenecks：同原因阻塞（id/数字/URL 不同）归一成一条，平均等待按解除时刻算', () => {
  const flow = { nodes: [
    { id: 't_b1', title: '缺上游 1', status: 'done', runCount: 1, failures: 0, events: [
      { kind: 'blocked', label: '阻塞', detail: '等待上游材料 t_a1b2c3 第 2 次', tone: 'bad', ts: NOW - 5 * H },
      { kind: 'unblocked', label: '解除阻塞', tone: 'ok', ts: NOW - 4 * H },
    ], runs: [] },
    { id: 't_b2', title: '缺上游 2', status: 'done', runCount: 1, failures: 0, events: [
      { kind: 'blocked', label: '阻塞', detail: '等待上游材料 https://x.example.com/a?id=9 t_z9y8x7 第 5 次', tone: 'bad', ts: NOW - 6 * H },
      { kind: 'unblocked', label: '解除阻塞', tone: 'ok', ts: NOW - 3 * H },
    ], runs: [] },
  ] };
  const B = computeBottlenecks(flow, NOW);
  assert.equal(B.blocked.length, 1, '归一后应只剩一条原因');
  assert.deepEqual(B.blocked[0], { reason: '等待上游材料', count: 2, avgWaitMs: 2 * H }); // (1h + 3h) / 2
  assert.deepEqual(B.reworks, []);
});

test('computeBottlenecks：未解除的阻塞算到 nowMs；解除/依赖等待/回收/守卫事件不算卡点', () => {
  const flow = { nodes: [
    { id: 't_c1', title: '还卡着', status: 'blocked', events: [
      { kind: 'blocked', label: '阻塞', detail: '', tone: 'bad', ts: NOW - 2 * H },
    ] },
    { id: 't_c2', title: '等上游', status: 'todo', events: [
      { kind: 'dependency_wait', label: '等待依赖', detail: '等待父任务 t_a1 完成', tone: 'warn', ts: NOW - 3 * H },
    ] },
    { id: 't_c3', title: '回收', status: 'todo', events: [
      { kind: 'reclaimed', label: '回收', detail: 'manual_reclaim: 释放 worker', tone: 'warn', ts: NOW - 3 * H },
    ] },
    { id: 't_c4', title: '守卫', status: 'todo', events: [
      { kind: 'respawn_guarded', label: '重试守卫', tone: 'warn', ts: NOW - 3 * H },
    ] },
    { id: 't_c5', title: '已解除', status: 'done', events: [
      { kind: 'unblocked', label: '解除阻塞', tone: 'ok', ts: NOW - 1 * H },
    ] },
  ] };
  const B = computeBottlenecks(flow, NOW);
  assert.equal(B.blocked.length, 1, '只有 blocked 一条算瓶颈');
  assert.deepEqual(B.blocked[0], { reason: '阻塞', count: 1, avgWaitMs: 2 * H }); // detail 为空 → 用 label 兜底
});

test('computeBottlenecks：失败类事件按 kind/label 识别，自动重派才算解除', () => {
  const flow = { nodes: [
    { id: 't_t1', title: '超时重派', status: 'running', events: [
      { kind: 'timed_out', label: '超时', detail: '运行超时', tone: 'bad', ts: NOW - 9 * H },
      { kind: 'claimed', label: '领取', detail: 'run #3 · lock x', tone: 'info', ts: NOW - 9 * H },
      { kind: 'timed_out', label: '超时', detail: '运行超时', tone: 'bad', ts: NOW - 6 * H },
      { kind: 'claimed', label: '领取', detail: 'run #4 · lock x', tone: 'info', ts: NOW - 6 * H },
      { kind: 'timed_out', label: '超时', detail: '运行超时', tone: 'bad', ts: NOW - 5 * H },
      { kind: 'promoted', label: '重排', tone: 'info', ts: NOW - 4 * H },
    ] },
    { id: 't_t2', title: '限流冷却', status: 'ready', events: [
      { kind: 'rate_limited', label: '限流', detail: '', tone: 'warn', ts: NOW - 4 * H },
      { kind: 'respawn_guarded', label: '重试守卫', tone: 'warn', ts: NOW - 4 * H + 60_000 },
      { kind: 'claimed', label: '领取', tone: 'info', ts: NOW - 4 * H + 120_000 },
    ] },
    { id: 't_t3', title: '没见过的失败类型', status: 'blocked', events: [
      { kind: 'spawn_failed', label: '启动失败', detail: '', tone: 'bad', ts: NOW - 1 * H }, // 靠 kind/label 关键字命中，未解除 → 算到 now
    ] },
  ] };
  const B = computeBottlenecks(flow, NOW);
  assert.deepEqual(B.blocked, [
    { reason: '运行超时', count: 3, avgWaitMs: 20 * 60_000 }, // (0 + 0 + 1h) / 3
    { reason: '启动失败', count: 1, avgWaitMs: 1 * H },
    { reason: '限流', count: 1, avgWaitMs: 2 * 60_000 },
  ]);
});

test('computeBottlenecks：阻塞原因按次数降序，同次数按平均等待降序，取前 8', () => {
  const names = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  const nodes = names.map((nm, i) => ({
    id: 't_' + i, title: 'R' + i, status: 'done', events: [
      { kind: 'blocked', label: '阻塞', detail: '原因' + nm, tone: 'bad', ts: NOW - 10 * H },
      { kind: 'unblocked', label: '解除阻塞', tone: 'ok', ts: NOW - 10 * H + (i + 1) * 60_000 },
    ],
  }));
  const B = computeBottlenecks({ nodes }, NOW);
  assert.equal(B.blocked.length, 8);
  assert.equal(B.blocked[0].reason, '原因十'); // 等 10 分钟
  assert.equal(B.blocked[0].avgWaitMs, 10 * 60_000);
  assert.equal(B.blocked[7].reason, '原因三'); // 取前 8：一到二被截掉
  assert.ok(!B.blocked.some(b => b.reason === '原因一' || b.reason === '原因二'));
});

test('computeBottlenecks：返工聚类 = 跑过多次或失败过，按失败数倒序，排除归档与项目外', () => {
  const flow = { nodes: [
    { id: 't_r1', title: 'A', status: 'ready', runCount: 3, failures: 2, runs: [
      { status: 'completed' }, { status: 'failed', error: 'boom | pipe\n  换行' }, { status: 'failed', error: 'again' },
    ] },
    { id: 't_r2', title: 'B', status: 'done', runCount: 2, failures: 0, runs: [{ outcome: 'completed' }, { outcome: 'completed' }] },
    { id: 't_r3', title: 'C', status: 'blocked', runCount: 1, failures: 1, runs: [{ outcome: 'crashed', summary: '进程异常退出' }] },
    { id: 't_r4', title: 'D', status: 'done', runCount: 1, failures: 0, runs: [{ outcome: 'completed' }] },
    { id: 't_r5', title: '归档', status: 'archived', runCount: 9, failures: 9, runs: [] },
    { id: 't_r6', title: '项目外', status: 'running', boundary: true, runCount: 5, failures: 5, runs: [] },
    { id: 't_r7', title: 'E', status: 'todo', runCount: 0, failures: 1, runs: [] },
  ] };
  const B = computeBottlenecks(flow, NOW);
  assert.deepEqual(B.reworks, [
    { id: 't_r1', title: 'A', runs: 3, failures: 2, topErr: 'again' }, // 最后一次失败 run 的 error
    { id: 't_r3', title: 'C', runs: 1, failures: 1, topErr: '进程异常退出' }, // 失败 run 只有 summary
    { id: 't_r7', title: 'E', runs: 0, failures: 1, topErr: '' },
    { id: 't_r2', title: 'B', runs: 2, failures: 0, topErr: '' }, // 只跑多次、没失败也算返工
  ]);
});

test('computeBottlenecks：返工任务取前 10，topErr 压成一行并截到 160 字', () => {
  const long = '出错 ' + 'x'.repeat(300) + '\n第二行 细节';
  const nodes = Array.from({ length: 12 }, (_, i) => ({
    id: 't_w' + String(i).padStart(2, '0'), title: 'W' + i, status: 'ready', runCount: 2, failures: 1,
    runs: [{ outcome: 'crashed', error: long }],
  }));
  const B = computeBottlenecks({ nodes }, NOW);
  assert.equal(B.reworks.length, 10);
  for (const r of B.reworks) {
    assert.equal(r.topErr.length, 160);
    assert.ok(r.topErr.endsWith('…'));
    assert.ok(!r.topErr.includes('\n'));
  }
  assert.ok(!B.reworks.some(r => r.id === 't_w10' || r.id === 't_w11'), '超出前 10 的应被截掉');
});

test('computeBottlenecks：事件时间戳为秒级也能算等待时长', () => {
  const nowS = Math.floor(NOW / 1000);
  const flow = { nodes: [
    { id: 't_s1', title: '秒', status: 'done', events: [
      { kind: 'timed_out', label: '超时', detail: '运行超时', ts: nowS - 5000 },
      { kind: 'claimed', label: '领取', ts: nowS - 3200 },
    ] },
  ] };
  const B = computeBottlenecks(flow, NOW);
  assert.deepEqual(B.blocked, [{ reason: '运行超时', count: 1, avgWaitMs: 1800 * 1000 }]);
});

test('computeBottlenecks：空/非法输入不炸', () => {
  for (const bad of [null, undefined, {}, { nodes: null }, { nodes: [null, {}, { id: 'x' }] }]) {
    assert.deepEqual(computeBottlenecks(bad, NOW), { blocked: [], reworks: [] });
  }
});

test('normalizeReason：去掉 URL / 日期时刻 / id / 数字，保留原因文字与业务表名', () => {
  assert.equal(normalizeReason('等待上游材料 t_a1b2c3 第 2 次'), '等待上游材料');
  assert.equal(normalizeReason('上游 https://a.b/c?x=1 未就绪'), '上游 未就绪');
  assert.equal(normalizeReason('2026-12-21 09:30 任务 t_ab12cd 退出码 137（pid 9921，12 分钟）'), '任务 退出码');
  assert.equal(normalizeReason('设计缺口：ARCH-4 §4.2.10 只有 biz_mes_issue 表 DDL'), '设计缺口：只有 biz_mes_issue 表 DDL');
  assert.equal(normalizeReason('缺 biz_mes_issue 表 DDL'), '缺 biz_mes_issue 表 DDL'); // 带下划线的表名不被误删
  assert.equal(normalizeReason('   '), '');
  assert.equal(normalizeReason(null), '');
});

test('回归：体检趋势区块接线（7/30 天切换 + 周期中位数 + 积压折线 + fl.trendDays）', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.ok(js.includes('trendSectionHtml(T, C, BL)'), '趋势区块要由 trendSectionHtml 渲染');
  assert.ok(js.includes('cycleStats(D.nodes || [], TREND_DAYS, nowMs)'), '要按窗口算完成周期中位数');
  assert.ok(js.includes('backlogSeries(D.nodes || [], TREND_DAYS, nowMs)'), '要按窗口算积压曲线');
  assert.ok(js.includes("'fl.trendDays'"), '窗口偏好存本机 fl.trendDays');
  assert.ok(js.includes('data-tdays'), '切换按钮要带 data-tdays 供委托');
  assert.ok(js.includes('完成周期中位数') && js.includes('积压（未完成数）'), '中文标签');
  assert.ok(js.includes('<polyline class="bline"'), '积压用 SVG polyline');
  assert.ok(css.includes('.tseg.on') && css.includes('.tchart.dense'), '切换按钮与 30 天密集柱样式');
});

/* ---------- 关键路径：画布高亮与体检共用 criticalPathSet ---------- */

test('criticalPathSet：3 节点链的节点与边全部入集', () => {
  const nodes = [
    { id: 'n1', status: 'todo' },
    { id: 'n2', status: 'ready' },
    { id: 'n3', status: 'blocked' }
  ];
  const edges = [{ source: 'n1', target: 'n2' }, { source: 'n2', target: 'n3' }];
  const cp = criticalPathSet(nodes, edges);
  assert.deepEqual(Array.from(cp.nodes), ['n1', 'n2', 'n3']);
  assert.equal(cp.nodes.size, 3);
  assert.equal(cp.edges.size, 2);
  assert.equal(cp.edges.has(edgeKey(edges[0])), true);
  assert.equal(cp.edges.has(edgeKey(edges[1])), true);
  assert.equal(cp.edges.has('n1>n2') && cp.edges.has('n2>n3'), true);
});

test('criticalPathSet：空图 / 缺参返回空集', () => {
  for (const cp of [criticalPathSet([], []), criticalPathSet(null, null), criticalPathSet(undefined, undefined)]) {
    assert.equal(cp.nodes.size, 0);
    assert.equal(cp.edges.size, 0);
  }
});

test('criticalPathSet：分支取最长链，排除已完成 / 归档 / 边界节点，有环不递归死循环', () => {
  const nodes = [
    { id: 'a', status: 'todo' },
    { id: 'b', status: 'ready' },
    { id: 'c', status: 'blocked' },
    { id: 'd', status: 'ready' },
    { id: 'done', status: 'done' },
    { id: 'x', status: 'archived' },
    { id: 'out', status: 'running', boundary: true }
  ];
  const edges = [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'c' },
    { source: 'a', target: 'd' },
    { source: 'c', target: 'done' }, // 已完成节点不算进链
    { source: 'done', target: 'd' },
    { source: 'out', target: 'a' } // 边界节点不算进链
  ];
  const cp = criticalPathSet(nodes, edges);
  assert.deepEqual(Array.from(cp.nodes), ['a', 'b', 'c']);
  assert.deepEqual(Array.from(cp.edges), ['a>b', 'b>c']);

  // 全部已完成或无未完成任务：空集
  const none = criticalPathSet([{ id: 'a', status: 'done' }], [{ source: 'a', target: 'a' }]);
  assert.equal(none.nodes.size, 0);
  assert.equal(none.edges.size, 0);

  // 环：不死循环，至少返回一个节点
  const cyc = criticalPathSet([{ id: 'p', status: 'todo' }, { id: 'q', status: 'todo' }], [{ source: 'p', target: 'q' }, { source: 'q', target: 'p' }]);
  assert.equal(cyc.nodes.size >= 1, true);
});

test('criticalPathSet 与体检 critical 口径一致（节点顺序 / 边集合）', () => {
  const f = fixture();
  const I = computeInsights(f, NOW);
  const cp = criticalPathSet(f.nodes, f.edges);
  assert.deepEqual(Array.from(cp.nodes), I.critical.ids);
  assert.equal(cp.nodes.size, I.critical.length);
  assert.equal(cp.edges.has('t_e>t_h'), true);
  assert.equal(cp.edges.size, I.critical.length - 1);
});

test('回归：画布关键路径高亮接线（crit / critEdge / fl.crit chip）', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(js.includes('criticalPathSet(D.nodes || [], D.edges || [])'), '画布高亮复用 criticalPathSet，与体检同口径');
  assert.ok(js.includes("'fl.crit'"), '开关偏好存本机 fl.crit');
  assert.ok(js.includes("el.classList.toggle('crit'") && js.includes("p.classList.toggle('critEdge'"), '渲染时加 crit / critEdge class');
  assert.ok(html.includes('id="critChip"') && html.includes('关键路径'), '筛选条有「关键路径」chip');
  assert.ok(css.includes('.node.crit') && css.includes('.edge.critEdge'), '有高亮样式');
  // 体检弹窗仍走 computeInsights 的 critical（内部调用 criticalPathSet）
  assert.ok(js.includes('I.critical.ids'), '体检弹窗使用同一口径的 critical.ids');
});

test('回归：刷新频率控制接线（fl.poll / 统一调度器 / 顶栏刷新控件 / 暂停标识）', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.ok(js.includes("from './poll.js'"), 'main.js 引入 poll.js（纯函数 + 调度器）');
  assert.ok(js.includes('pollMs: DEFAULT_POLL_MS'), 'st.pollMs 默认保持原间隔 1.5s');
  assert.ok(js.includes('localStorage.getItem(POLL_KEY)'), '启动时从本机 fl.poll 读刷新间隔');
  assert.ok(js.includes('localStorage.setItem(POLL_KEY') && js.includes('String(next)'), '选择间隔 / 暂停写回本机 fl.poll');
  assert.ok(js.includes("e.key === POLL_KEY"), 'storage 事件跨窗同步 fl.poll（主窗 / 独立窗）');
  // 旧的周期定时器已被统一调度器接管
  assert.ok(!js.includes('setInterval(() => poll(false), 1500)'), 'flow 轮询不再自己 setInterval');
  assert.ok(!js.includes('setInterval(pollLive, 2000)'), '活动会话轮询不再自己 setInterval');
  assert.ok(!/setInterval\(\(\) => poll\(/.test(js), '没有残留的 poll setInterval');
  assert.ok(js.includes('createPoller({') && js.includes('await poll(false);') && js.includes('await pollLive();'),
    '统一调度器每拍同时跑 flow 轮询与活动会话（远程/本机一致）');
  assert.ok(js.includes('poller.configure(st.pollMs, { refresh: false })'), 'boot 时按 st.pollMs 起步（0=暂停不排定时器）');
  assert.ok(js.includes('poller.configure(next, { refresh:'), '改间隔 / 恢复立即重排定时器并刷一次');
  assert.ok(js.includes('setInterval(tick, 1000)'), '本地时钟仍 1s（暂停后也能看出数据是哪一刻的）');
  assert.ok(js.includes('if (isPollPaused(st.pollMs)) return;') && /if \(currentPage === 'tasks'\) \{\s*poll\(true\);\s*pollLive\(\);\s*pollStall\(true\);\s*pollLogs\(\);/.test(js) && /if \(currentPage === 'command'\) \{\s*poll\(true\);\s*pollLive\(\);/.test(js), '暂停时窗口回焦不抢跑，且只轮询当前页面需要的数据');
  assert.ok(js.includes("invoke('flow_rev'") && js.includes('async function poll(force)') && js.includes('async function refreshNow()'),
    '立即刷新强制走 flow_rev → get_flow，且不影响自动刷新频率');
  assert.ok(js.includes("$('#pollBtn')") && js.includes("$('#refreshBtn')"), '顶栏刷新控件都已绑定事件');
  assert.ok(js.includes('openPollMenu()') && js.includes('applyPollUi()'), '刷新菜单 / 状态刷新接线');
  assert.ok(html.includes('id="pollBtn"') && html.includes('id="pollTxt"'), '顶栏有刷新频率按钮');
  assert.ok(html.includes('id="refreshBtn"'), '顶栏有「立即刷新」按钮（⟳）');
  assert.ok(html.includes('fl.poll'), '帮助 / title 里点明存本机 fl.poll');
  assert.ok(css.includes('.topbar .pollbtn.paused') && css.includes('body.poll-paused .upd i'), '暂停态有可见样式（按钮 + 顶栏同步点）');
});

test('回归：每日 / 每周简报接线（fl.brief / fl.brief.last / 落盘 + 可选推送 / 远程只读）', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const brief = fs.readFileSync(new URL('../src/brief.js', import.meta.url), 'utf8');
  // 纯函数模块
  assert.ok(js.includes("from './brief.js'"), 'main.js 引入 brief.js');
  assert.ok(!/https?:\/\//.test(brief), '简报配置里没有任何 webhook 地址（推送复用 notify_send 的 Rust 侧配置）');
  // 设置弹窗「简报」区
  assert.ok(html.includes('data-stab="brief"') && html.includes('id="stabBrief"'), '设置弹窗有「简报」tab');
  assert.ok(html.includes('id="paneBrief"') && html.includes('id="footBrief"'), '简报 pane 与 footer 都在');
  assert.ok(html.indexOf('id="paneNotify"') < html.indexOf('id="paneBrief"') && html.indexOf('id="paneBrief"') < html.indexOf('id="footConn"'), '简报 pane 位于通知与 footer 之间');
  for (const id of ['bfEnabled', 'bfFreq', 'bfTime', 'bfPush', 'bfNow', 'bfSave', 'bfLast', 'bfMsg', 'briefHint']) {
    assert.ok(html.includes('id="' + id + '"'), 'index.html 有 #' + id);
  }
  assert.ok(html.includes('value="daily"') && html.includes('value="weekly"') && html.includes('每周一'), '频率下拉：每日 / 每周一');
  assert.ok(css.includes('.briefhint') && css.includes('.bfrow'), '简报区有小提示 / 行样式');
  // main.js 接线：保存 / 立即生成 / 定时检查 / 落盘 / 推送
  assert.ok(js.includes('localStorage.getItem(BRIEF_KEY)') && js.includes('localStorage.setItem(BRIEF_KEY'), '启动读 fl.brief、保存写 fl.brief');
  assert.ok(js.includes('localStorage.setItem(BRIEF_LAST_KEY'), '生成成功后记 fl.brief.last（当天 / 本周一去重）');
  assert.ok(js.includes('isBriefDue(BRIEF, nowMs, BRIEF_LAST)'), '定时检查走 isBriefDue 纯函数');
  assert.ok(js.includes('maybeAutoBrief()'), '轮询 tick 里每分钟检查');
  assert.ok(js.includes("invoke('save_text_export', { text: md, fileName })"), '落盘复用现有 save_text_export（fileName 走文件名）');
  assert.ok(js.includes('briefFileName(nowMs)'), '文件名走 briefFileName（格式行为见 brief.test.mjs）');
  assert.ok(js.includes("invoke('notify_send', { title: BRIEF_TITLE, text: briefPushText(md) })"), '勾选推送时复用 notify_send（截 3000 字符）');
  assert.ok(js.includes("$('#bfNow').addEventListener('click'"), '「立即生成简报」按钮接线');
  assert.ok(js.includes("$('#bfSave').addEventListener('click', saveBriefCfg)"), '保存按钮接线');
  assert.ok(js.includes('generateBrief(\'auto\')') && js.includes("generateBrief('manual')"), '定时与手动同一条链路');
  assert.ok(js.includes('!DET.detached'), '独立窗口不自动生成（避免多窗重复落盘）');
  assert.ok(js.includes('e.key === BRIEF_KEY') && js.includes('e.key === BRIEF_LAST_KEY'), 'storage 事件跨窗同步简报设置与记录');
  // 远程模式只读：整块隐藏 + 链路拒绝
  assert.ok(js.includes('function briefSectionAllowed()'), '有本机模式判定');
  assert.ok(js.includes('resolveSettingsTab(tab, { mode: CUR_MODE, connMode })'), 'setSettingsTab 用纯函数路由挡住远程模式进入简报 tab（行为见 settings-view.test.mjs）');
  assert.ok(js.includes("if (stab) stab.style.display = show ? '' : 'none'"), '远程模式隐藏「简报」tab');
  assert.ok(js.includes('远程模式不支持生成简报'), '远程模式生成简报直接拒绝');
  assert.ok(js.includes('syncBriefVisibility()'), 'syncConnMode 时同步简报区可见性');
});


/* ---------- 项目下拉菜单底部「新建项目」（类比看板新建） ---------- */
test('项目菜单底部可新建项目：弹窗 + 后端 create_project + 校验', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const pa = fs.readFileSync(new URL('../src-tauri/src/project_add.rs', import.meta.url), 'utf8');
  // 菜单：无项目时也显示「＋ 新建项目…」；点了开弹窗
  assert.ok(js.includes('＋ 新建项目…') && js.includes("cls: 'newproject', newProject: true"));
  assert.ok(js.includes("if (it.newProject) { openNewProject(); return; }"));
  assert.ok(!js.includes("toast('这个看板下没有注册项目')"));
  assert.ok(js.includes('这个看板下还没有注册项目'));
  // 弹窗：名称必填、标识/目录可选；远端只读拦截；创建后刷新项目并切过去
  assert.ok(html.includes('id="newProjectMask"') && html.includes('id="npName"') && html.includes('id="npSlug"') && html.includes('id="npPath"') && html.includes('id="npGo"'));
  assert.ok(js.includes('function openNewProject()') && js.includes('function submitNewProject()'));
  assert.ok(js.includes("invoke('create_project', { board: st.board, name, slug: slug || null, path: path || null })"));
  assert.ok(js.includes('远程模式下只读：新建项目只在本地模式可用'));
  assert.ok(js.includes('await switchProject(r.id);'));
  assert.ok(css.includes('.modal.newboard,.modal.newproject{'));
  // 后端：命令注册 + 仅本地模式 + 校验函数
  assert.ok(lib.includes('fn create_project(') && lib.includes('create_project,'));
  assert.ok(lib.includes('project_add::create(&board, &name, slug.as_deref(), path.as_deref())'));
  assert.ok(pa.includes('pub fn create(') && pa.includes('pub fn valid_slug') && pa.includes('pub fn valid_path'));
  assert.ok(pa.includes('已存在') && pa.includes('已被占用'));
  assert.ok(pa.includes('fn path_validation') && pa.includes('pub fn valid_slug'));
});

/* ---------- 复制为新任务：读取完整正文（不受 flow 1500 字截断 / 表单 4000 字截断） ---------- */
test('复制为新任务读取完整正文：task_body 命令贯通后端与前后端，不截 1500 / 4000 字', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const hermes = fs.readFileSync(new URL('../src-tauri/src/hermes.rs', import.meta.url), 'utf8');
  const bridge = fs.readFileSync(new URL('../src-tauri/src/bin/bridge.rs', import.meta.url), 'utf8');
  assert.ok(hermes.includes('pub fn task_body(') && hermes.includes('SELECT body FROM tasks WHERE id=?'), '后端读完整 body（无 LIMIT / 无 trim）');
  assert.ok(lib.includes('fn task_body(') && lib.includes('hermes::task_body(&board, &task_id)'), 'Tauri 命令 task_body');
  assert.ok(lib.includes('task_body,') && lib.includes('generate_handler!'), 'task_body 已注册');
  assert.ok(bridge.includes('"task_body" =>'), 'e2e 只读桥支持 task_body');
  assert.ok(js.includes("invoke('task_body', { board: st.board, taskId: n.id })"), '抽屉复制动作调用 task_body');
  assert.ok(!js.includes("String(prefill.body || '').slice(0, 4000)"), '表单预填不再截 4000 字');
  assert.ok(!js.includes('最多 1500 字'), '不再提示来源被 1500 字截断');
  assert.ok(!/id="newTaskBody"[^>]*maxlength="4000"/.test(html), '新建任务正文输入框不限制 4000 字');
});

/* ---------- 操作链条断点修复：跨项目新建 / KPI 落点 / 跨项目定位 / 收件箱范围 ---------- */
test('操作链条修复：新建跨项目先切换并兜底定位，KPI 落点与数字口径一致', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const hermes = fs.readFileSync(new URL('../src-tauri/src/hermes.rs', import.meta.url), 'utf8');
  const bridge = fs.readFileSync(new URL('../src-tauri/src/bin/bridge.rs', import.meta.url), 'utf8');
  // 高 1：新建后切目标项目、取消隐藏状态筛选、定位失败走 locate_task 兜底
  assert.ok(js.includes('async function refreshAndJump(id, projectId)'), 'refreshAndJump 接收目标项目');
  assert.ok(js.includes('if (projectId && projectId !== st.project)') && js.includes('await switchProject(projectId);'), '跨项目先 switchProject');
  assert.ok(js.includes("invoke('locate_task', { taskId: id })"), '刷新后找不到时按任务号跨看板兜底定位');
  assert.ok(js.includes("if (st.hidden.has(n.status)) { st.hidden.delete(n.status); buildChips(); relayout(false); }"), '定位前取消状态隐藏');
  assert.ok(js.includes('await refreshAndJump(r.id, rp.id);'), '三处创建入口都传目标项目');
  // locate_task 后端 + 注册 + 桥
  assert.ok(hermes.includes('pub fn locate_task(') && hermes.includes('fn locate_task_conn('), 'hermes.rs 提供跨看板定位');
  assert.ok(lib.includes('fn locate_task(') && lib.includes('hermes::locate_task(&task_id)') && lib.includes('locate_task,'), 'Tauri 命令注册 locate_task');
  assert.ok(lib.includes('远程模式下不支持跨看板定位'), '远程模式明确拒绝跨看板定位');
  assert.ok(bridge.includes('"locate_task" =>'), 'e2e 桥支持 locate_task');
  // 高 2：KPI 落点与数字对应
  assert.ok(js.includes('function navigate(page, opts = {})') && js.includes("openInsights(opts.tab || 'health')"), 'navigate 支持 insights 页签参数');
  assert.ok(js.includes("navigate(p, { tab: t.dataset.tab || undefined, scope: t.dataset.scope || undefined })"), 'cmdClick 传递 tab / scope');
  assert.ok(js.includes("cmdKpi('正在运行', String(m.runningCount)") && js.includes('data-cmd="status" data-status="running"'), '正在运行卡落到运行中状态筛选');
  assert.ok(js.includes('data-page="inbox" data-scope="project"'), '待我处理卡带当前项目范围');
  assert.ok(js.includes('data-page="insights" data-tab="trend"'), '近 7 天完成卡落到趋势页签');
  assert.ok(js.includes('data-page="insights" data-tab="usage"'), '消耗 tokens 卡落到用量页签');
  assert.ok(js.includes("IB.scope = opts.scope === 'project' ? 'project' : 'all';"), '收件箱支持项目范围');
  // 高 3 / 中 4：告警、规则命中、运行会话都走跨项目定位
  assert.ok(js.includes('async function openTaskAnywhere(id)') && js.includes("invoke('locate_task', { taskId: id })"), '统一跨项目定位入口');
  assert.ok(js.includes("if (a.id) { closeAlerts(true); openTaskAnywhere(a.id); }"), '告警行点击走跨项目定位并关遮罩');
  assert.ok(js.includes("if (h.taskId) { closeAlerts(true); openTaskAnywhere(h.taskId); }"), '规则命中定位走跨项目定位');
  assert.ok(js.includes("if (!n) { openTaskAnywhere(id); return; }"), 'openLiveTask 找不到当前项目时跨项目定位');
  // 通知点击 fl:locate：跨项目也要能定位，因此必须复用 openTaskAnywhere（不能只查当前 NM）
  const iLocate = js.indexOf('function bindLocate()');
  const locateBlock = js.slice(iLocate, js.indexOf('function bindAuditUi()', iLocate));
  assert.ok(iLocate > 0 && locateBlock.includes('openTaskAnywhere(id)'), '通知点击 fl:locate 走跨项目定位兜底');
  assert.ok(!locateBlock.includes('不在当前项目里'), '通知点击不再只认当前项目 NM');
  assert.ok(js.includes('function inboxScopedItems()') && js.includes('data-ibscope="project"'), '收件箱有当前项目 / 全部看板范围切换');
  assert.ok(js.includes('const all = inboxScopedItems();') && js.includes("from './inbox-view.js'"), '收件箱计数按范围过滤（逻辑在 inbox-view.js），和指挥中心口径一致');
});

test('任务页工具条：两行分组 + 窄屏自动换行（所有按钮保留且不遮挡）', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/pages.css', import.meta.url), 'utf8');
  const iFilter = html.indexOf('fb-row fb-row-filter');
  const iView = html.indexOf('fb-row fb-row-view');
  const iQtip = html.indexOf('id="qTip"');
  assert.ok(html.includes('class="filterbar taskbar"') && iFilter > 0 && iView > iFilter, '任务页工具条应按筛选 / 视图分成两行');
  assert.ok(iQtip > iView, '搜索提示应挂在工具条下，不能盖住筛选按钮');
  for (const id of ['q', 'newTaskBtn', 'filterBtn', 'viewSw', 'layoutBtn', 'replayBtn', 'collapseChip', 'critChip', 'watchBtn', 'globalBtn', 'liveToggle', 'viewBtn', 'focusRun', 'exportBtn']) {
    assert.ok(html.includes('id="' + id + '"'), '任务页工具条缺控件 #' + id);
  }
  assert.ok(css.includes('.taskbar .fb-row{') && css.includes('flex-wrap:wrap') && css.includes('.taskbar .fb-query{'), '任务页工具条窄屏应自动换行而不是裁切');
  assert.ok(css.includes('.taskbar .qtip{') && css.includes('.taskbar [hidden]{display:none!important}'), '搜索提示与 hidden 控件应有明确隐藏/定位规则');
});

test('跨看板项目总览已无遗留弹层：O 键 / 菜单仍进指挥中心「项目总览」范围（死代码清理回归）', () => {
  const fs = require('node:fs');
  const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const html = read('../index.html');
  const js = read('../src/main.js');
  const css = read('../src/styles.css');
  for (const dead of ['portMask', 'portBody', 'portReload', 'portX', 'portSub']) {
    assert.ok(!html.includes(dead) && !js.includes(dead), '遗留弹层应彻底移除：仍有 ' + dead + ' 引用');
  }
  assert.ok(!js.includes('loadPortfolio') && !js.includes('closePortfolio'), '旧弹层加载/关闭函数应已删除');
  assert.ok(!css.includes('.modal.port{') && !css.includes('.psum{') && !css.includes('.pprog{'), '旧弹层样式应已清理');
  assert.ok(js.includes("else if (e.key === 'o' || e.key === 'O') { openPortfolio(); }"), 'O 键仍打开跨看板总览');
  const fn = js.slice(js.indexOf('async function openPortfolio()'));
  assert.ok(fn.includes("cmdScope = 'portfolio'") && fn.includes("navigate('command', { scope: 'portfolio' })"), 'openPortfolio 应路由到指挥中心「项目总览」范围而不是弹窗');
});

test('独立窗口只读：菜单 / 快捷键 / 按钮不暴露写入入口，提交入口再做一层拦截', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const slice = (start, end) => { const i = js.indexOf(start); assert.ok(i >= 0, '找不到片段：' + start); const j = end ? js.indexOf(end, i) : -1; return js.slice(i, j < 0 ? undefined : j); };

  // 顶栏 / 任务页「新建任务」按钮：boot 标 hidden，CSS 再显式隐藏（.iconbtn / .btn 的 display 会覆盖 UA [hidden]）
  const bootDetached = slice("document.body.classList.add('detached');", 'st.mode = (!DET.detached');
  assert.ok(bootDetached.includes("const ntt = $('#newTaskTop'); if (ntt) ntt.hidden = true;"), '独立窗口隐藏顶栏新建任务按钮');
  assert.ok(bootDetached.includes("const ntb = $('#newTaskBtn'); if (ntb) ntb.hidden = true;"), '独立窗口隐藏任务页新建任务按钮');
  assert.ok(css.includes('body.detached #newTaskTop, body.detached #newTaskBtn { display: none !important; }'), 'CSS 必须显式隐藏，否则 .iconbtn / .btn 覆盖 [hidden]');

  // 看板 / 项目菜单：独立窗口不渲染「新建看板 / 新建项目」项
  assert.ok(js.includes("if (!DET.detached) items.push({ html: '<b>＋ 新建看板…</b>"), '独立窗口看板菜单不暴露新建看板');
  assert.ok(js.includes("if (!DET.detached) items.push({ html: '<b>＋ 新建项目…</b>"), '独立窗口项目菜单不暴露新建项目');

  // 所有打开 / 提交入口自身也带守卫：即使通过快捷键 C / 命令面板 / 旧按钮触发也不会打开表单或写入
  const openNewTask = slice('function openNewTask(prefill) {', 'function closeNewTask() {');
  assert.ok(openNewTask.includes("if (DET.detached) { toast('独立窗口只读：新建任务请回主窗口操作'); return; }"), 'openNewTask 拒绝独立窗口');
  assert.ok(js.includes("else if (e.key === 'c' || e.key === 'C') { openNewTask(); }"), 'C 快捷键仍走带守卫的 openNewTask');
  const submitNewTask = slice('async function submitNewTask() {', 'async function submitAgentTask(show) {');
  assert.ok(submitNewTask.includes("if (DET.detached) { toast('独立窗口只读：新建任务请回主窗口操作'); return; }"), 'submitNewTask（表单 / Agent / 需求提案统一入口）拒绝独立窗口');
  assert.ok(submitNewTask.indexOf('DET.detached') < submitNewTask.indexOf("invoke('create_task'"), '守卫必须先于 create_task 调用');

  // 抽屉：操作区整块不渲染；「复制为新任务」入口也不渲染
  const allowed = slice('function drawerActionsAllowed() {', 'function opsFootHtml(n) {');
  assert.ok(allowed.includes('if (!isTauri || DET.detached) return false;'), '独立窗口抽屉操作区整块隐藏');
  assert.ok(js.includes("(connMode === 'local' && !DET.detached ? '<button class=\"dcopy\" id=\"dClone\""), '独立窗口不暴露「复制为新任务」按钮');

  // 收件箱行内写动作：独立窗口同样走只读兜底（不显示 task_action 入口）
  const inboxAllowed = slice('function inboxLocalAllowed() {', 'async function loadInbox(');
  assert.ok(inboxAllowed.includes('if (!isTauri || DET.detached) return false;'), '独立窗口收件箱不允许写动作');
});
