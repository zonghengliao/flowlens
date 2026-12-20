// 前端纯函数单测：node --test tests/  （全部使用虚构 fixture，不含真实看板数据）
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeInsights, fmtDur } from '../src/insights.js';
import { buildMarkdown, buildDiagramSvg } from '../src/export.js';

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
