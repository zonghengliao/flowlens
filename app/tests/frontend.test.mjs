// 前端纯函数单测：node --test tests/  （全部使用虚构 fixture，不含真实看板数据）
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { computeInsights, fmtDur } from '../src/insights.js';
import { buildMarkdown, buildDiagramSvg, buildMermaid, buildCsv } from '../src/export.js';
import { diffAlerts, mergeAlerts, fmtAgo } from '../src/alerts.js';
import { liveGroupsHtml } from '../src/live-ui.js';
import { parseViews, cleanView, viewSummary, parseWatch, flattenRows, searchRows, upsertWatch, removeWatch, watchKey, WATCH_KEY } from '../src/views.js';
import { computeTrends, makeSnapshot, parseSnapshots, pushSnapshot, snapshotsFor, diffSnapshot, sameMetrics } from '../src/trends.js';
import { collapseChain, aggExpandIds } from '../src/fold.js';
import { parseRules, upsertRule, removeRule, matchRules, ruleText, RULES_KEY } from '../src/rules.js';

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
  assert.ok(js.includes('hCodexEn') && js.includes('hDeepKeys') && js.includes('hLocalEn'));
  const pane = html.slice(html.indexOf('id="paneHarness"'), html.indexOf('id="footHarness"'));
  assert.ok(!/<input[^>]*type="password"/.test(pane), 'Harness 面板不得收集口令 / API Key');
  assert.ok(css.includes('.hcard') && css.includes('.stabrow'));
  assert.ok(fs.readFileSync(new URL('../src/live-ui.js', import.meta.url), 'utf8').includes("codex: 'Codex'"));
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
  assert.ok(html.includes('<input id="newTaskProject" list="newTaskProjectList"'));
  assert.ok(html.includes('<datalist id="newTaskProjectList"></datalist>'));
  assert.ok(html.includes('id="newAgentCtx" hidden'));
  // 前端：输入框文字先匹配已有项目，否则 ensure_project 新建
  assert.ok(js.includes('function projectMatch'));
  assert.ok(js.includes('async function resolveProjectInput'));
  assert.ok(js.includes("invoke('ensure_project', { board: st.board, name: raw })"));
  assert.ok(js.includes("invoke('agent_create_task', { board: st.board, instruction, model, provider, assignees, projects: projectsRef, defaultAssignee, defaultProject: rp.id || null })"));
  assert.ok(js.includes("project: rp.id, model: mModel, provider: mProvider }") && js.includes("rp.created ? ' · 已新建项目「'"));
  assert.ok(js.includes('指令里点名的负责人 / 项目优先；没点名就用下面选的'));
  assert.ok(js.includes('/不关联项目|不挂项目|不关联|无项目/'));
  // 后端：ensure_project 走官方 hermes project create --board；提示词写明默认值/指令优先
  assert.ok(lib.includes('fn ensure_project') && lib.includes('ensure_project,'));
  assert.ok(add.includes('"project", "create", name, "--board", board'));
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
  assert.ok(js.includes("const agent = $('#newAgentModel'), form = $('#newTaskModel')"));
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
  assert.ok(css.includes('.menu button.newboard{'));
  assert.ok(lib.includes('pub mod board_add;') && lib.includes('fn create_board(') && lib.includes('create_board,'));
  assert.ok(ba.includes('"kanban".to_string()') && ba.includes('"boards".to_string()') && ba.includes('"create".to_string()'));
  assert.ok(ba.includes('pub fn valid_slug') && ba.includes('仅本地模式可用'));
  assert.ok(ba.includes('#[test]') && ba.includes('fn slug_validation'));
});
