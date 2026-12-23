// 概览页签 / 用量块 / AI 诊断条：行为断言（复评 P2-4 继续拆 main.js 后的视图模块）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { overviewHtml, taskUsageHtml, taskDiagHtml } from '../src/overview-view.js';
import { fmtTokens, fmtCost } from '../src/insights.js';

const FMT = { fmtTokens, fmtCost };

function ctx(extra) {
  return Object.assign({
    now: 1000, fmtClock: s => s + 's', fmtDur: s => 'dur:' + s,
    statusLabel: n => '状态:' + n.status,
    abs: s => 'abs:' + s, rel: s => 'rel:' + s,
    fmtTokens, fmtCost, isTauri: true, curMode: 'local', diag: null, act: null,
    lightHtml: '<!--LIGHT-->', depHtml: '<!--DEP-->'
  }, extra || {});
}

test('taskUsageHtml：无 usage 返回空串；用量行含输入/输出/缓存读与费用，模型只显示短名', () => {
  assert.equal(taskUsageHtml(null, FMT), '');
  const h = taskUsageHtml({ model: 'deepseek/deepseek-v4-flash', inputTokens: 1234, outputTokens: 56, cacheReadTokens: 789, costUsd: 0.0123 }, FMT);
  assert.match(h, /<h4>用量<em title="deepseek\/deepseek-v4-flash">deepseek-v4-flash<\/em><\/h4>/);
  assert.match(h, /<span>输入 1,234<\/span>/);
  assert.match(h, /<span>输出 56<\/span>/);
  assert.match(h, /<span>缓存读 789 token<\/span>/);
  assert.match(h, /费用 <b>\$0\.0123<\/b>/);
  assert.ok(!h.includes('缓存写'), '缓存写为 0 不显示');
  assert.ok(!h.includes('推理'), '推理为 0 不显示');
});

test('taskUsageHtml：缓存写/推理大于 0 才追加，模型名做 HTML 转义', () => {
  const h = taskUsageHtml({ model: 'a/<b>&x', inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4, reasoningTokens: 5, costUsd: 0 }, FMT);
  assert.match(h, /缓存写 4/);
  assert.match(h, /推理 5/);
  assert.ok(h.includes('title="a/&lt;b&gt;&amp;x"'), '模型串必须转义');
  assert.ok(h.includes('&lt;b&gt;&amp;x'), '短名同样转义');
});

test('taskDiagHtml：非桌面与远程模式只给提示，不出按钮', () => {
  const n = { id: 'T1' };
  assert.match(taskDiagHtml(n, { isTauri: false, curMode: 'local' }), /AI 诊断只在桌面应用里可用/);
  assert.ok(!taskDiagHtml(n, { isTauri: false }).includes('dDiagGo'));
  assert.match(taskDiagHtml(n, { isTauri: true, curMode: 'remote' }), /远程模式只读，不发起 AI 诊断/);
  assert.ok(!taskDiagHtml(n, { isTauri: true, curMode: 'remote' }).includes('dDiagGo'));
});

test('taskDiagHtml：本机模式三态（空闲 / 诊断中禁用 / 有结果可重跑），仅当前任务显示结果', () => {
  const n = { id: 'T1' };
  const idle = taskDiagHtml(n, { isTauri: true, curMode: 'local', diag: { taskId: null } });
  assert.match(idle, /id="dDiagGo">AI 诊断这张卡</);
  assert.ok(!idle.includes('disabled'));

  const busy = taskDiagHtml(n, { isTauri: true, curMode: 'local', diag: { taskId: 'T1', busy: true } });
  assert.match(busy, /id="dDiagGo" disabled>诊断中…/);

  const done = taskDiagHtml(n, { isTauri: true, curMode: 'local', diag: { taskId: 'T1', text: '<b>结论</b>', err: '超时 <x>' } });
  assert.match(done, />重新诊断</);
  assert.ok(done.includes('<div class="diagerr">超时 &lt;x&gt;</div>'), '错误文案要转义');
  assert.ok(done.includes('<div class="diagout">&lt;b&gt;结论&lt;/b&gt;</div>'), '诊断结果要转义');

  const other = taskDiagHtml(n, { isTauri: true, curMode: 'local', diag: { taskId: 'T2', text: '别人的', err: '别人的错' } });
  assert.match(other, /AI 诊断这张卡/);
  assert.ok(!other.includes('别人的'), '别的任务的诊断结果不出现在本卡');
});

test('overviewHtml：运行中任务的耗时、运行次数/失败、分支与工作区、各区块顺序', () => {
  const n = {
    id: 'T1', status: 'running', assignee: 'manong', runCount: 3, failures: 1,
    createdAt: 100, startedAt: 900, currentRunId: 42, branch: 'feat/x', workspace: '/tmp/ws'
  };
  const h = overviewHtml(n, ctx());
  assert.match(h, /<div><label>状态<\/label><b>状态:running<\/b><\/div>/);
  assert.match(h, /<label>责任人<\/label><b>manong<\/b>/);
  assert.match(h, /运行次数<\/label><b>3 次 <span style="color:var\(--st-blocked-ink\)">· 失败 1<\/span><\/b>/);
  assert.match(h, /<label>耗时<\/label><b>已运行 100s<\/b>/);
  assert.match(h, /<label>创建<\/label><b>abs:100<span[^>]*> · rel:100<\/span><\/b>/);
  assert.match(h, /<label>开始<\/label><b>abs:900<\/b>/);
  assert.match(h, /<label>完成<\/label><b>—<\/b>/);
  assert.match(h, /<label>当前 run<\/label><b>#42<\/b>/);
  assert.ok(h.includes('<label>分支</label><code>feat/x</code>'));
  assert.ok(h.includes('<label>工作区</label><code>/tmp/ws</code>'));
  assert.ok(h.includes('<h4>工作区 git 现场</h4>'), 'git 现场区块标题');
  assert.ok(h.includes('id="dGit"'), 'git 现场占位块');
  assert.ok(h.includes('<div id="dCommits" class="gitcommits"></div>'));
  assert.ok(h.includes('<!--LIGHT-->') && h.includes('<!--DEP-->'), '轻干预与依赖区块由调用方注入');
  assert.ok(h.indexOf('<!--LIGHT-->') < h.indexOf('<!--DEP-->'), '顺序：轻干预在依赖之前');
  assert.ok(h.indexOf('<!--DEP-->') < h.indexOf('<h4>AI 诊断</h4>'), '顺序：依赖在 AI 诊断之前');
  assert.ok(h.includes('<div id="dDiag">'), 'AI 诊断挂载点');
  assert.ok(!h.includes('任务说明'), '无 body 不渲染说明');
  assert.ok(!h.includes('完成总结'), '未完成不渲染完成总结');
});

test('overviewHtml：非运行任务耗时取完成时间差；缺省字段回落破折号', () => {
  const h = overviewHtml({ id: 'T1', status: 'done', runCount: 1, createdAt: 10, startedAt: 20, completedAt: 80 }, ctx());
  assert.match(h, /<label>耗时<\/label><b>dur:60<\/b>/);
  assert.match(h, /<label>责任人<\/label><b>—<\/b>/);
  assert.match(h, /<label>当前 run<\/label><b>—<\/b>/);
  assert.ok(!h.includes('<label>分支</label>'), '无分支不渲染分支行');
  const none = overviewHtml({ id: 'T1', status: 'todo', runCount: 0, createdAt: 10 }, ctx());
  assert.match(none, /<label>耗时<\/label><b>—<\/b>/);
});

test('overviewHtml：done/result 给完成总结块；仅 summary 时给引用块；boundary 给边界说明', () => {
  const done = overviewHtml({ id: 'T1', status: 'done', runCount: 1, createdAt: 10, completedAt: 90, result: '验收 <s>通过</s>', summary: '总结 & 收尾' }, ctx());
  assert.ok(done.includes('<h4>完成总结</h4>'));
  assert.ok(done.includes('验收 &lt;s&gt;通过&lt;/s&gt;'), 'result 转义');
  assert.ok(done.includes('总结 &amp; 收尾'), 'summary 转义');
  assert.ok(done.includes('<label>完成时间</label><b>abs:90 · rel:90</b>'));

  const mid = overviewHtml({ id: 'T1', status: 'running', runCount: 1, createdAt: 10, summary: '阶段总结' }, ctx());
  assert.ok(mid.includes('<h4>最近总结</h4><div class="quote">阶段总结</div>'));
  assert.ok(!mid.includes('完成总结'));

  const boundary = overviewHtml({ id: 'T1', status: 'todo', runCount: 0, createdAt: 10, boundary: true }, ctx());
  assert.match(boundary, /属于其它项目（project_id 为空）/);
});

test('overviewHtml：僵尸 claim 给警示，不渲染本次 run 统计', () => {
  const n = { id: 'T1', status: 'running', runCount: 1, createdAt: 10, startedAt: 20, orphan: true };
  const h = overviewHtml(n, ctx({ act: { taskId: 'T1', stats: { ok: 1, failed: 0, running: 0, note: 'n' } } }));
  assert.match(h, /僵尸 claim/);
  assert.ok(!h.includes('本次 run 执行统计'), '僵尸 claim 不显示实时执行统计');
});

test('overviewHtml：当前 run 的执行统计与 worker 会话（仅本任务）', () => {
  const n = { id: 'T1', status: 'running', runCount: 1, createdAt: 10 };
  const act = {
    taskId: 'T1', stats: { ok: 2, failed: 1, running: 1, note: 3 },
    session: { messageCount: 7, toolCallCount: 9, lastActivityAt: 55, model: 'provider/qwen-35b', lastActivityDesc: '写 <代码>' }
  };
  const h = overviewHtml(n, ctx({ act }));
  assert.ok(h.includes('成功 2') && h.includes('失败 1') && h.includes('进行中 1') && h.includes('说明 3'));
  assert.ok(h.includes('<label>消息 / 工具调用</label><b>7 / 9</b>'));
  assert.ok(h.includes('<label>最近活动</label><b>rel:55</b>'));
  assert.ok(h.includes('<label>模型</label><code>qwen-35b</code>'), '模型只显示短名');
  assert.ok(h.includes('写 &lt;代码&gt;'), '当前活动转义');

  const other = overviewHtml(n, ctx({ act: Object.assign({}, act, { taskId: 'T2' }) }));
  assert.ok(!other.includes('本次 run 执行统计'), '别的任务的 ACT 不串到本卡');
});

test('overviewHtml：任务说明与评论（最多最近 4 条、倒序、转义）', () => {
  const comments = [1, 2, 3, 4, 5].map(i => ({ author: 'u' + i, ts: i, body: 'c<b>' + i }));
  const h = overviewHtml({ id: 'T1', status: 'todo', runCount: 0, createdAt: 10, body: '正文 <i>', comments }, ctx());
  assert.ok(h.includes('<div class="bodytext">正文 &lt;i&gt;</div>'), '正文转义');
  assert.ok(h.includes('<h4>评论 5</h4>'));
  assert.ok(h.includes('c&lt;b&gt;5') && h.includes('c&lt;b&gt;2'));
  assert.ok(!h.includes('c&lt;b&gt;1'), '只取最近 4 条');
  assert.ok(h.indexOf('c&lt;b&gt;5') < h.indexOf('c&lt;b&gt;2'), '最新评论在前');
  assert.ok(h.includes('<div class="avatar">u</div>'));
});
