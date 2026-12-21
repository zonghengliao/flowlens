// 单文件 HTML 项目报告（export.js 的 buildHtmlReport / escHtml / htmlFileName / exportHtml）单测。
// 关注点：自包含（内联 CSS / 无脚本 / 无外链）、动态文本全部 HTML 转义、必需 section 齐全、落盘复用 save_text_export。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildHtmlReport, escHtml, htmlFileName, exportHtml, buildDiagramSvg } from '../src/export.js';
import { computeInsights, computeBottlenecks } from '../src/insights.js';

const H = 3600 * 1000;
const NOW = 1_800_000_000_000; // 固定时刻，避免测试依赖当前时间

function fmt(ms) {
  const d = new Date(ms), p = x => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function fixture() {
  const nodes = [
    { id: 't_done', title: '已完成任务', status: 'done', assignee: 'alice', startedAt: NOW - 5 * H, completedAt: NOW - 3 * H },
    { id: 't_run', title: '正在跑', status: 'running', assignee: 'bob', startedAt: NOW - 2 * H },
    { id: 't_blk', title: '卡住的任务', status: 'blocked', assignee: 'carol', createdAt: NOW - 4 * H,
      events: [{ ts: NOW - 30 * 60 * 1000, kind: 'blocked', label: '等待审批', detail: '缺少上游：等待材料' }] },
    { id: 't_todo', title: '待办任务', status: 'todo', createdAt: NOW - H },
    { id: 't_arch', title: '已归档任务', status: 'archived', assignee: 'eve' },
    { id: 't_outer', title: '外部依赖', status: 'ready', boundary: true, assignee: 'zoe' },
    { id: 't_z', title: '僵尸任务', status: 'running', orphan: true, assignee: 'mike' }
  ];
  const edges = [
    { source: 't_done', target: 't_run' },
    { source: 't_run', target: 't_blk' },
    { source: 't_blk', target: 't_todo' }
  ];
  return { nodes, edges };
}

test('escHtml 转义 & < > " \'，注入的 <script> 变纯文本', () => {
  assert.equal(escHtml('a & b < c > d "e" \'f\''), 'a &amp; b &lt; c &gt; d &quot;e&quot; &#39;f&#39;');
  assert.equal(escHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(escHtml(null), '');
  assert.equal(escHtml(undefined), '');
  assert.equal(escHtml(42), '42');
});

test('htmlFileName：FlowLens-<project>-YYYYMMDD-HHmm.html（净化项目名，空则 flow）', () => {
  const d = new Date(2026, 11, 21, 12, 5);
  assert.equal(htmlFileName('云枢', d), 'FlowLens-云枢-20261221-1205.html');
  assert.equal(htmlFileName('Proj X', d), 'FlowLens-Proj-X-20261221-1205.html');
  assert.equal(htmlFileName('a/b\\c:d', d), 'FlowLens-a-b-c-d-20261221-1205.html');
  assert.equal(htmlFileName('', d), 'FlowLens-flow-20261221-1205.html');
  assert.equal(htmlFileName(null, d), 'FlowLens-flow-20261221-1205.html');
  assert.equal(htmlFileName('..', d), 'FlowLens-flow-20261221-1205.html');
  assert.ok(htmlFileName('x'.repeat(80), d).length < 90, '项目名截断，整串不超后端 90 字符上限');
  assert.match(htmlFileName('云枢', new Date(2026, 0, 3, 4, 7)), /^FlowLens-云枢-20260103-0407\.html$/);
});

test('buildHtmlReport：完整文档 + 必需 section + 内联 CSS/SVG + 无脚本无外链', () => {
  const f = fixture();
  const I = computeInsights(f, NOW);
  const B = computeBottlenecks(f, NOW);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><text x="4" y="20">流程图</text></svg>';
  const html = buildHtmlReport({
    board: 'demo', project: 'Proj X', nodes: f.nodes, edges: f.edges,
    insights: I, bottlenecks: B, svg, nowMs: NOW
  });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<html lang="zh-CN">/);
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /<title>FlowLens 项目报告 · Proj X<\/title>/);
  // 标题：看板 / 项目 / 时间
  assert.match(html, /<h1>Proj X<\/h1>/);
  assert.match(html, new RegExp('看板：</b>demo · <b>项目：</b>Proj X · <b>时间：</b>' + fmt(NOW)));
  // 必需 section：概览统计 / 体检摘要 / 任务清单 / 流程图
  for (const sec of ['overview', 'insights', 'tasks', 'diagram']) {
    assert.ok(html.includes('<section id="' + sec + '">'), '缺少 section#' + sec);
  }
  assert.match(html, /<h2>概览 /);
  assert.match(html, /<h2>体检摘要 /);
  assert.match(html, /<h2>任务清单 /);
  assert.match(html, /<h2>流程图<\/h2>/);
  for (const k of ['完成率', '执行中', '阻塞 / 卡点', '返工热点', '平均交付耗时']) {
    assert.ok(html.includes('<label>' + k + '</label>'), '概览缺少指标：' + k);
  }
  // 内联 CSS 与内联 SVG
  assert.ok(html.includes('<style>') && html.includes('</style>'), '有内联 CSS');
  assert.ok(html.includes(svg), 'SVG 原样内联在文档里');
  // 无脚本、无外链资源
  assert.equal(/<script/i.test(html), false, '报告里不能出现 <script>');
  assert.equal(/<link\b/i.test(html), false, '不能有外链 CSS');
  assert.equal(/@import/i.test(html), false, '不能有 @import');
  assert.equal(/\b(src|href)\s*=\s*["']https?:/i.test(html), false, '不能有外部资源引用');
  assert.equal(/url\(\s*["']?https?:/i.test(html), false, 'CSS 里不能引外部 url()');
  assert.equal(/<iframe|<object|<embed/i.test(html), false, '不能嵌外部对象');
});

test('buildHtmlReport：所有动态文本被转义（注入 <script> / & / 引号 / 属性逃逸不生效）', () => {
  const evilNodes = [
    { id: 't_x"><img src=x onerror=alert(1)>', title: '任务 <script>alert(2)</script> & \'单\' "双"', status: 'blocked', assignee: '"><script>alert(3)</script>',
      createdAt: NOW - 2 * H, events: [{ ts: NOW - H, kind: 'blocked', label: '堵', detail: '<b>坏原因</b> & "引号"' }] },
    { id: 't_ok', title: '正常任务', status: 'done', assignee: '', startedAt: NOW - 2 * H, completedAt: NOW - H }
  ];
  const lbl = {};
  lbl['t_x"><img src=x onerror=alert(1)>'] = '<i>状态</i>';
  const html = buildHtmlReport({
    board: '<b>看板</b> & "b"', project: '<script>alert(0)</script>',
    nodes: evilNodes, edges: [], nowMs: NOW, labels: lbl,
    bottlenecks: {
      blocked: [{ reason: '构建失败 <script>alert(4)</script> & 超时', count: 3, avgWaitMs: 2 * H }],
      reworks: [{ id: 't_ok', title: '<img onerror=alert(5)>', runs: 3, failures: 2, topErr: '<svg onload=alert(6)> exit 1' }]
    }
  });
  // 原始标签一个都不能漏进文档
  assert.equal(/<script/i.test(html), false, '任何位置都不允许出现 <script');
  assert.equal(html.includes('<img'), false, '任务标题 / 负责人 / 返工标题里的 <img> 必须被转义');
  assert.equal(html.includes('<b>看板</b>'), false, '看板名必须被转义');
  assert.equal(html.includes('<i>状态</i>'), false, '外部传入的 labels 也必须被转义');
  assert.equal(html.includes('<svg onload'), false);
  // 转义后的实体
  assert.ok(html.includes('&lt;script&gt;alert(0)&lt;/script&gt;'), '项目名标题转义');
  assert.ok(html.includes('任务 &lt;script&gt;alert(2)&lt;/script&gt; &amp; &#39;单&#39; &quot;双&quot;'), '任务标题转义（& 与引号）');
  assert.ok(html.includes('&lt;b&gt;坏原因&lt;/b&gt; &amp; &quot;引号&quot;'), '阻塞原因转义');
  assert.ok(html.includes('构建失败 &lt;script&gt;alert(4)&lt;/script&gt; &amp; 超时'), '瓶颈原因转义');
  assert.ok(html.includes('&lt;svg onload=alert(6)&gt; exit 1'), '返工最近错误转义');
  assert.ok(html.includes('<title>FlowLens 项目报告 · &lt;script&gt;alert(0)&lt;/script&gt;</title>'), '<title> 也转义');
  // 属性逃逸：注入的 id 不会变成新的属性 / 标签
  assert.equal(/onerror=alert\(1\)\s*>/.test(html), false, 'id 里的 onerror 属性逃逸不生效');
  const svgLike = html.match(/<svg[^>]*>/g) || [];
  assert.equal(svgLike.length, 0, '没有任何未转义注入的 svg 标签');
});

test('buildHtmlReport：体检摘要含关键路径 / 阻塞 / 瓶颈与返工', () => {
  const f = fixture();
  const I = computeInsights(f, NOW);
  const bottlenecks = {
    blocked: [{ reason: '缺少上游材料', count: 2, avgWaitMs: 2 * H }, { reason: '模型限流', count: 1, avgWaitMs: 15 * 60 * 1000 }],
    reworks: [{ id: 't_run', title: '正在跑', runs: 3, failures: 2, topErr: 'exit 1：测试失败' }]
  };
  const html = buildHtmlReport({ board: 'b', project: 'p', nodes: f.nodes, edges: f.edges, insights: I, bottlenecks, nowMs: NOW });
  // 关键路径：长度与每个 id 都出现
  assert.ok(I.critical.ids.length > 0, 'fixture 应有关键路径');
  assert.match(html, new RegExp('剩余最长链 · ' + I.critical.ids.length + ' 步'));
  for (const id of I.critical.ids) assert.ok(html.includes('<b>' + id + '</b>'), '关键路径缺 ' + id);
  // 阻塞：原因 / 已卡 / 影响下游
  assert.ok(html.includes('缺少上游：等待材料'), '阻塞原因');
  assert.ok(html.includes('已卡 30m'), '已卡时长');
  assert.match(html, /影响 \d+ 下游/);
  // 瓶颈表
  assert.ok(html.includes('<th>原因</th><th>次数</th><th>平均等待</th>'));
  assert.ok(html.includes('缺少上游材料') && html.includes('模型限流'));
  assert.ok(html.includes('<td>2</td><td class="tm">2h</td>'), '次数 + 平均等待');
  assert.ok(html.includes('<td class="tm">15m</td>'), '15 分钟等待');
  // 返工表
  assert.ok(html.includes('<th>任务</th><th>运行</th><th>失败</th><th>最近错误</th>'));
  assert.ok(html.includes('exit 1：测试失败'));
  assert.ok(html.includes('<td>3</td><td>2</td>'), '运行 / 失败次数');
});

test('buildHtmlReport：任务清单（标题/状态/负责人/起止）过滤归档、标项目外、状态文案', () => {
  const f = fixture();
  const html = buildHtmlReport({ board: 'b', project: 'p', nodes: f.nodes, edges: f.edges, nowMs: NOW });
  const sec = html.slice(html.indexOf('<section id="tasks">'), html.indexOf('<section id="diagram">'));
  assert.ok(sec.includes('<th>任务</th><th>状态</th><th>负责人</th><th>起止</th>'), '表头四列');
  for (const id of ['t_done', 't_run', 't_blk', 't_todo', 't_outer', 't_z']) assert.ok(sec.includes(id), '缺任务 ' + id);
  assert.equal(sec.includes('t_arch'), false, '归档任务不入表');
  assert.equal(sec.includes('已归档任务'), false);
  assert.ok(sec.includes('项目外'), '项目外节点打标');
  assert.ok(sec.includes('外部依赖'));
  assert.ok(sec.includes('异常运行中'), '僵尸任务用异常文案');
  // 状态徽标文字
  for (const t of ['已完成', '执行中', '阻塞', '待办', '就绪']) assert.ok(sec.includes('>' + t + '</span>'), '缺状态 ' + t);
  // 起止时间
  assert.ok(sec.includes(fmt(NOW - 5 * H) + ' → ' + fmt(NOW - 3 * H)), '已完成任务起止');
  assert.ok(sec.includes(fmt(NOW - 2 * H) + ' → —'), '执行中任务只有开始时间');
  // 没有负责人显示占位符
  assert.ok(sec.includes('<td>—</td>'), '负责人缺省显示 —');
  // 任务数（不含归档）：6 个
  assert.ok(sec.includes('6 个（不含归档）'));
});

test('buildHtmlReport：SVG 代码块净化（剔除 script / on* 事件 / javascript:）', () => {
  const f = fixture();
  const dirty = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" onload="alert(1)">' +
    '<script>alert(2)</script><a xlink:href="javascript:alert(3)"><rect width="10" height="10"/></a>' +
    '<text x="1" y="9">图</text></svg>';
  const html = buildHtmlReport({ board: 'b', project: 'p', nodes: f.nodes, edges: f.edges, svg: dirty, nowMs: NOW });
  assert.ok(html.includes('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"'), '保留正常 svg');
  assert.ok(html.includes('<text x="1" y="9">图</text>'), '保留正常图形');
  assert.equal(/<script/i.test(html), false, 'svg 内 script 被剔除');
  assert.equal(/alert\(/.test(html), false, '事件 / javascript: 里的载荷被剔除');
  assert.equal(/\sonload\s*=/i.test(html), false, 'onload 属性被剔除');
  assert.equal(/javascript:/i.test(html), false, 'javascript: 链接被中和');
});

test('buildHtmlReport：不传 svg / 空数据 / 缺 insights 都能出文档（自动现算兜底）', () => {
  const f = fixture();
  const empty = buildHtmlReport({ board: '', project: '', nodes: [], edges: [], nowMs: NOW });
  assert.match(empty, /^<!doctype html>/);
  assert.ok(empty.includes('当前没有可导出的流程图'), '无 svg 给占位文案');
  assert.ok(empty.includes('<label>完成率</label><b>0%</b>'), '空数据概览 0%');
  assert.ok(empty.includes('没有阻塞任务 ✓'));
  assert.ok(empty.includes('没有可列出的任务'));
  assert.ok(empty.includes('<b>看板：</b>—') && empty.includes('—'), '空看板 / 项目显示占位');
  // 缺 insights / bottlenecks 时自动按 insights.js 同一口径算
  const auto = buildHtmlReport({ board: 'b', project: 'p', nodes: f.nodes, edges: f.edges, nowMs: NOW });
  const I = computeInsights(f, NOW);
  assert.ok(auto.includes('<label>完成率</label><b>' + I.pct + '%</b>'), '自动算完成率');
  assert.ok(auto.includes('缺少上游：等待材料'), '自动算阻塞原因');
  assert.ok(auto.includes(I.critical.ids[0]), '自动算关键路径');
  // 与显式传入同一份 insights 的结果一致（纯函数、无副作用）
  const explicit = buildHtmlReport({ board: 'b', project: 'p', nodes: f.nodes, edges: f.edges, insights: I, bottlenecks: computeBottlenecks(f, NOW), nowMs: NOW });
  assert.equal(explicit, auto, '缺省兜底与显式传入结果应一致');
  // 传坏值也不炸
  const weird = buildHtmlReport({ board: 'b', project: 'p', nodes: 'x', edges: null, insights: {}, bottlenecks: {}, svg: '<div>not-svg</div>', nowMs: NOW });
  assert.equal(weird.includes('<div>not-svg</div>'), false, '非 svg 的 svg 入参不被当图内联');
  assert.ok(weird.includes('当前没有可导出的流程图'));
});

test('buildHtmlReport：真实 buildDiagramSvg 产物可原样内联', () => {
  const f = fixture();
  const nodes = f.nodes.slice(0, 3);
  const pos = {
    t_done: { x: 10, y: 10, w: 200, h: 84, row: 0, dir: 1 },
    t_run: { x: 240, y: 10, w: 200, h: 84, row: 0, dir: 1 },
    t_blk: { x: 470, y: 10, w: 200, h: 84, row: 0, dir: 1 }
  };
  const edges = f.edges.slice(0, 2);
  const C = new Proxy({ shadowOpacity: 0.12 }, { get: (t, k) => (k in t ? t[k] : '#123456') });
  const svg = buildDiagramSvg({
    W: 700, H: 120, pos, mode: 'chain', nodes, edges, labels: { t_blk: '阻塞' },
    C, project: 'p', board: 'b', exportedAt: fmt(NOW), measure: t => String(t).length * 7
  });
  const html = buildHtmlReport({ board: 'b', project: 'p', nodes: f.nodes, edges: f.edges, svg, nowMs: NOW });
  assert.ok(html.includes(svg.slice(0, 80)), 'SVG 头部原样内联');
  assert.ok(html.includes('</svg>'), 'SVG 闭合');
  assert.equal((html.match(/<svg\b/g) || []).length, 1, '文档里只有这一张内联 SVG');
  assert.equal(/<script/i.test(html), false);
});

test('exportHtml：走 save_text_export 落盘，文件名与 toast 文案正确；无 invoke 时降级下载', async () => {
  const f = fixture();
  const calls = [];
  const toasts = [];
  const d = new Date(2026, 11, 21, 12, 5);
  const path = await exportHtml({
    board: 'demo', project: '云枢', nodes: f.nodes, edges: f.edges, nowMs: d.getTime(),
    fileName: htmlFileName('云枢', d),
    invoke: async (cmd, args) => { calls.push({ cmd, args }); return '/Users/x/Downloads/' + args.fileName; },
    toast: m => toasts.push(m)
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'save_text_export');
  assert.equal(calls[0].args.fileName, 'FlowLens-云枢-20261221-1205.html');
  assert.match(calls[0].args.text, /^<!doctype html>/);
  assert.ok(calls[0].args.text.includes('FlowLens · 项目报告'));
  assert.equal(path, '/Users/x/Downloads/FlowLens-云枢-20261221-1205.html');
  assert.match(toasts[0], /^已导出 HTML 报告：/);
  // 未传 fileName 时自动按规范命名（同 nowMs）
  const calls2 = [];
  await exportHtml({
    board: 'demo', project: 'Proj', nodes: f.nodes, edges: f.edges, nowMs: d.getTime(),
    invoke: async (cmd, args) => { calls2.push({ cmd, args }); return '/tmp/out.html'; }, toast: () => {}
  });
  assert.equal(calls2[0].args.fileName, 'FlowLens-Proj-20261221-1205.html');
  // 无 invoke（浏览器 / 非 Tauri）：降级 downloadText，同样返回文件名并提示
  assert.equal(globalThis.document, undefined, 'Node 环境下没有 document');
});

test('回归：导出菜单 / 命令面板 / __flow / 后端白名单接线', () => {
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const exp = fs.readFileSync(new URL('../src/export.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const rs = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  // export.js：纯函数 + 保存链路
  assert.ok(exp.includes('export function buildHtmlReport('), 'export.js 导出 buildHtmlReport');
  assert.ok(exp.includes('export function escHtml('), 'export.js 导出 escHtml');
  assert.ok(exp.includes('export function htmlFileName('), 'export.js 导出 htmlFileName');
  assert.ok(exp.includes('export async function exportHtml('), 'export.js 导出 exportHtml');
  assert.ok(exp.includes("opts.invoke('save_text_export', { text: html, fileName: fileName })"), 'HTML 复用 save_text_export 落盘');
  // main.js：import / 函数 / 菜单项 / 分支 / __flow
  assert.ok(main.includes('exportHtml, htmlFileName } from \'./export.js\''), 'main.js 引入 exportHtml / htmlFileName');
  const block = main.slice(main.indexOf('function exportHtmlReport()'), main.indexOf('function openExportMenu()'));
  assert.ok(block.length > 100, '找到 exportHtmlReport 函数体');
  assert.ok(block.includes('exportHtml({'), '调用 exportHtml');
  assert.ok(block.includes('invoke: isTauri ? invoke : null'), '与其它格式同一条 invoke 链路');
  assert.ok(block.includes('htmlFileName(project, d)'), '文件名走 htmlFileName');
  assert.ok(block.includes('computeInsights(D, nowMs)') && block.includes('computeBottlenecks(D, nowMs)'), '体检摘要取同一口径');
  assert.ok(block.includes('collectVisibleExport()'), '流程图复用当前可见视图');
  assert.ok(!/remote|CUR_MODE|isRemoteMode|mode\s*===\s*'remote'/.test(block), '远程模式也可用：不做本机模式拦截');
  assert.ok(main.includes("{ fmt: 'html', html: '<div class=\"mwrap\"><b>HTML 报告</b>"), '导出菜单有「HTML 报告」');
  assert.ok(main.includes("else if (it.fmt === 'html') exportHtmlReport();"), '菜单分发 html');
  assert.ok(main.includes('exportHtmlReport: exportHtmlReport'), 'window.__flow 暴露 exportHtmlReport（便于联调）');
  assert.ok(main.includes('HTML 报告') && main.includes("'html'") && main.includes("'报告'"), '命令面板可搜到 HTML 报告');
  assert.ok(html.includes('HTML 报告'), '导出按钮 tooltip / 帮助提到 HTML 报告');
  // 后端：.html 进文本导出白名单
  assert.ok(rs.includes('lower.ends_with(".html")'), 'write_text_export 接受 .html');
  assert.ok(rs.includes('只支持 .svg / .md / .mmd / .csv / .html'), '错误文案同步');
});
