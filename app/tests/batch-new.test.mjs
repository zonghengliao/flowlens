import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceReport, evidencePreviewHtml } from '../src/evidence.js';
import { buildDispatchAdvice, downstreamCounts } from '../src/dispatch.js';
import { buildPitfallTemplate, buildPitfallPrompt, extractDraftText, pitfallFileName } from '../src/pitfall.js';

test('evidence: report includes six sections and real data only', () => {
  const r = buildEvidenceReport({
    task: { id: 't_1', title: '加按钮', status: 'done', assignee: 'manong', priority: 'P1', result: '已完成并通过 58 项走查', runCount: 2 },
    board: 'dev', project: 'p_a', body: '任务正文要求', events: [{ ts: 1766400000, kind: 'done', label: '完成', detail: 'ok' }],
    logText: 'line1\nline2', commits: [{ hash: 'abc1234567890', subject: 'feat: x', insertions: 10, deletions: 2, files: 3, at: 1766400000000 }],
    generatedAt: 1766400000000
  });
  for (const k of ['## 1. 任务要求', '## 2. 最新结果', '## 3. 关联提交', '## 4. 关键事件', '## 5. 运行日志尾部', '## 6. 单测 / 界面走查结论']) {
    assert.ok(r.includes(k), 'missing ' + k);
  }
  assert.ok(r.includes('已完成并通过 58 项走查'));
  assert.ok(r.includes('abc1234567'));
  assert.ok(r.includes('+10 / -2'));
  assert.ok(r.includes('line2'));
  assert.ok(r.includes('单测：') && r.includes('界面走查：'));
});

test('evidence: missing data is stated, not invented', () => {
  const r = buildEvidenceReport({ task: { id: 't_2', title: '空任务' }, bodyErr: '读不到', remote: false, generatedAt: 1 });
  assert.ok(r.includes('完整正文读取失败：读不到'));
  assert.ok(r.includes('没有事件记录'));
  assert.ok(r.includes('没有可读取的日志'));
  assert.ok(r.includes('（任务未填写结果或摘要）'));
  assert.ok(!r.includes('已完成并通过'));
  const h = evidencePreviewHtml('<b>x</b>');
  assert.ok(h.includes('&lt;b&gt;'));
});

test('evidence: remote mode marks snapshot limits', () => {
  const r = buildEvidenceReport({ task: { id: 't_3', title: '远程' }, remote: true, generatedAt: 1 });
  assert.ok(r.includes('远程只读模式'));
  assert.ok(r.includes('远程模式不可读取工作区提交'));
});

test('dispatch: ranks blocked with downstream first, then review, then ready', () => {
  const nodes = [
    { id: 'a', title: '阻塞根', status: 'blocked', assignee: 'x', createdAt: 100 },
    { id: 'b', title: '下游1', status: 'todo', assignee: 'x', createdAt: 100 },
    { id: 'c', title: '下游2', status: 'ready', assignee: 'y', createdAt: 100 },
    { id: 'd', title: '待审', status: 'review', assignee: 'x', createdAt: 200 },
    { id: 'e', title: '就绪独立', status: 'ready', assignee: '', createdAt: 300 }
  ];
  const edges = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }];
  const down = downstreamCounts(nodes, edges);
  assert.equal(down.get('a'), 2);
  assert.equal(down.get('b'), 1);
  assert.equal(down.get('c'), 0);
  const adv = buildDispatchAdvice({ nodes, edges }, {}, 1000);
  assert.equal(adv.items[0].kind, 'blocked');
  assert.equal(adv.items[0].id, 'a');
  assert.equal(adv.items[0].downstream, 2);
  assert.equal(adv.items[1].kind, 'review');
  assert.ok(adv.items.some(x => x.kind === 'ready' && x.id === 'e'));
  assert.ok(adv.items.some(x => x.kind === 'idle' && x.name === 'y'));
  assert.equal(adv.blocked.length, 1);
  assert.equal(adv.review.length, 1);
});

test('dispatch: busy assignee is not listed as idle, ignores archived/boundary', () => {
  const flow = { nodes: [
    { id: 'r', status: 'running', assignee: 'p1' },
    { id: 't', status: 'ready', assignee: 'p1' },
    { id: 'z', status: 'archived', assignee: 'p2' },
    { id: 'bd', status: 'ready', assignee: 'p3', boundary: true }
  ], edges: [] };
  const adv = buildDispatchAdvice(flow, null, 100);
  assert.equal(adv.idle.length, 0);
  assert.equal(adv.ready.length, 1);
});

test('pitfall: deterministic template carries group facts', () => {
  const g = { sig: 'HTTP 400', count: 3, normalized: 'http 400', sample: 'HTTP 400 context too long', firstSeen: 1000, lastSeen: 2000, outcomes: { failed: 3 }, tasks: [{ taskId: 't_9', title: '大任务', assignee: 'manong' }] };
  const t = buildPitfallTemplate(g, 1766400000000);
  assert.ok(t.includes('HTTP 400'));
  assert.ok(t.includes('出现次数：3 次'));
  assert.ok(t.includes('failed×3'));
  assert.ok(t.includes('t_9(manong)'));
  assert.ok(t.includes('## 根因') && t.includes('## 处理办法') && t.includes('## 验证方式'));
  const p = buildPitfallPrompt(g, 1766400000000);
  assert.ok(p.includes('不要编造'));
  assert.ok(p.includes('待确认'));
  assert.ok(p.includes('context too long'));
  assert.ok(p.length <= 3800);
});

test('pitfall: file name sanitized and extractDraftText handles shapes', () => {
  assert.equal(pitfallFileName('a/b:c*?"<>|\\ d'), '踩坑草稿-a-b-c-d.md');
  assert.equal(pitfallFileName(''), '踩坑草稿-pitfall.md');
  assert.equal(extractDraftText('  hi '), 'hi');
  assert.equal(extractDraftText({ markdown: '# x' }), '# x');
  assert.equal(extractDraftText({ text: '' }), '');
  assert.equal(extractDraftText(null), '');
});
