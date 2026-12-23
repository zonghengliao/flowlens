import test from 'node:test';
import assert from 'node:assert/strict';
import { fileUrl, spillCls, lightSectionHtml, depSectionHtml, tabCommandsHtml, tabRunsHtml, evRowHtml } from '../src/drawer-view.js';

test('fileUrl 逐段编码路径里的空格、中文与井号', () => {
  assert.equal(fileUrl('/tmp/my work/任务#1'), 'file:///tmp/my%20work/%E4%BB%BB%E5%8A%A1%231');
  assert.equal(fileUrl(''), 'file://');
});

test('spillCls 已知结局给对应样式与中文，未知结局落 s-bad', () => {
  assert.deepEqual(spillCls('completed'), ['s-ok', '完成']);
  assert.deepEqual(spillCls('running'), ['s-run', '执行中']);
  assert.deepEqual(spillCls('review_requested'), ['s-warn', '待审']);
  assert.deepEqual(spillCls('rate_limited'), ['s-warn', 'rate_limited']);
  assert.deepEqual(spillCls('crashed'), ['s-bad', 'crashed']);
  assert.deepEqual(spillCls(null), ['s-bad', '失败']);
});

test('lightSectionHtml：只给复制命令 / 打开链接，从不出现自动执行按钮', () => {
  const h = lightSectionHtml({ id: 'T1', status: 'todo' }, { connMode: 'local', board: 'dev;rm -rf /' });
  assert.match(h, /hermes kanban --board devrm-rf show T1/);
  assert.match(h, /复制 · 查看任务/);
  assert.ok(!h.includes('解除占用'), '非 running/非僵尸不给解除占用');
  assert.match(h, /Hermes 文档/);
  assert.ok(!h.includes('打开工作区'), '没 workspace 不给工作区按钮');
});

test('lightSectionHtml：running / 僵尸给解除占用；远程模式不给本地工作区入口', () => {
  const n = { id: 'T2', status: 'running', workspace: '/tmp/ws', orphan: true };
  const local = lightSectionHtml(n, { connMode: 'local', board: 'dev' });
  assert.match(local, /解除占用/);
  assert.match(local, /data-open="file:\/\/\/tmp\/ws"/);
  const remote = lightSectionHtml(n, { connMode: 'remote', board: 'dev' });
  assert.ok(!remote.includes('打开工作区'), '远程模式不得给本地文件链接');
  assert.match(remote, /解除占用/);
});

test('lightSectionHtml：看板名不合法时回落 default，契约属性转义', () => {
  const h = lightSectionHtml({ id: 'T3' }, { connMode: 'local', board: '' });
  assert.match(h, /--board default show T3/);
  assert.match(h, /data-cmd="hermes kanban --board default show T3"/);
});

test('depSectionHtml：阻塞取最后一条坏事件做卡点原因', () => {
  const n = { id: 'A', status: 'blocked', events: [
    { tone: 'ok', kind: 'claimed', label: '已认领', ts: 100 },
    { tone: 'bad', kind: 'gave_up', label: '放弃', detail: '模型反复超时', ts: 200 }
  ] };
  const h = depSectionHtml(n, { edges: [], nm: new Map(), rel: () => '3 分钟前', statusLabel: () => '' });
  assert.match(h, /卡点/);
  assert.match(h, /放弃：模型反复超时/);
  assert.match(h, /3 分钟前/);
});

test('depSectionHtml：僵尸认领且无坏事件时给出僵尸文案，不显示等待上游', () => {
  const n = { id: 'A', status: 'running', orphan: true, startedAt: 50, events: [] };
  const h = depSectionHtml(n, { edges: [], nm: new Map(), rel: () => '刚刚', statusLabel: () => '' });
  assert.match(h, /僵尸认领/);
  assert.ok(!h.includes('等待上游'));
});

test('depSectionHtml：有未完成上游给「等待上游」，并列出上下游行与状态文案', () => {
  const nm = new Map([
    ['P1', { id: 'P1', title: '上游一', status: 'todo' }],
    ['P2', { id: 'P2', title: '上游二', status: 'done' }],
    ['C1', { id: 'C1', title: '下游一', status: 'archived', orphan: true }]
  ]);
  const edges = [{ source: 'P1', target: 'T' }, { source: 'P2', target: 'T' }, { source: 'T', target: 'C1' }];
  const n = { id: 'T', status: 'todo', events: [] };
  const h = depSectionHtml(n, { edges, nm, rel: () => '', statusLabel: x => '状态:' + x.status });
  assert.match(h, /还有 1 个上游任务未完成：P1/);
  assert.match(h, /↑ P1/);
  assert.match(h, /↓ C1/);
  assert.match(h, /状态:todo/);
  assert.match(h, /状态:archived/);
  assert.match(h, /--dc:var\(--st-archived\)/, '僵尸下游用 archived 色');
});

test('depSectionHtml：无依赖无阻塞返回空串', () => {
  const h = depSectionHtml({ id: 'T', status: 'todo', events: [] }, { edges: [], nm: new Map(), rel: () => '', statusLabel: () => '' });
  assert.equal(h, '');
});

test('tabCommandsHtml：倒序渲染工具调用与工作说明，输出带转义与耗时', () => {
  const act = { runId: 7, db: '/a/b/c/state.db', items: [
    { kind: 'tool', status: 'ok', tool: 'read_file', summary: 'read_file <b>', dur: 1.5, info: { tail: 'line<script>' }, ts: 1000 },
    { kind: 'note', text: '先看设计', ts: 2000 }
  ] };
  const h = tabCommandsHtml(act, { abs: () => '10:00', itemDur: d => d + 's' });
  assert.match(h, /run #7/);
  assert.match(h, /b\/c\/state\.db/, '只保留路径倒数三段里的目录片段');
  const iNote = h.indexOf('工作说明');
  const iTool = h.indexOf('read_file');
  assert.ok(iNote >= 0 && iNote < iTool, '倒序：后发生的 note 排在前面');
  assert.match(h, /先看设计/);
  assert.match(h, /&lt;script&gt;/);
  assert.match(h, /1\.5s/);
});

test('tabCommandsHtml：patch 无 tail 时给增删行折叠摘要', () => {
  const act = { runId: 1, db: '', items: [{ kind: 'tool', status: 'failed', tool: 'patch', summary: 'patch x', info: { added: 3, removed: 2 }, ts: 1 }] };
  const h = tabCommandsHtml(act, { abs: () => '', itemDur: d => '' });
  assert.match(h, /✕/, '失败给叉号');
  assert.match(h, /\+3/);
  assert.match(h, /−2/);
});

test('tabRunsHtml：空 runs 给空态；有 runs 倒序并给结局标签', () => {
  assert.match(tabRunsHtml({ runs: [] }, {}), /还没有 run 记录/);
  // 时间戳单位是秒（与 kanban 库一致）：endedAt - startedAt = 60 秒
  const n = { id: 'T', runs: [
    { id: 1, outcome: 'completed', startedAt: 1000, endedAt: 1060, summary: '搞定' },
    { id: 2, outcome: 'blocked', startedAt: 70000, error: '超时' }
  ] };
  const h = tabRunsHtml(n, { nowS: () => 70030, abs: () => '10:00', fmtDur: s => s + '秒', fmtClock: s => s + '秒前' });
  const i2 = h.indexOf('#2'), i1 = h.indexOf('#1');
  assert.ok(i2 >= 0 && i2 < i1, '倒序：新 run 在前');
  assert.match(h, /完成/);
  assert.match(h, /搞定/);
  assert.match(h, /超时/);
  assert.match(h, /60秒/);
  assert.match(h, /已运行 30秒前/);
});

test('evRowHtml：事件行带语气类、标签、详情与时间，并转义', () => {
  const h = evRowHtml({ tone: 'bad', label: '<i>失败</i>', detail: 'a&b', runId: 9, ts: 123 }, { abs: () => '10:00', rel: () => '2 分钟前' });
  assert.match(h, /class="ev t-bad"/);
  assert.match(h, /&lt;i&gt;失败&lt;\/i&gt;/);
  assert.match(h, /a&amp;b/);
  assert.match(h, /run #9/);
  assert.match(h, /2 分钟前/);
});
