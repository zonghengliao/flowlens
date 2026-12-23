// 设置弹窗三个动态区块（Harness / 审计表 / 简报历史）的纯渲染断言（复评 P2-4）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { harnessListHtml, hStateText, hStateCls, auditRowsHtml, briefHistHtml } from '../src/settings-panes.js';

const draft = { codexEnabled: true, codexDir: '/tmp/a b', deepseekEnabled: false, deepseekKeywords: 'deepseek,qwen', localEnabled: true };

test('hStateText / hStateCls：未启用、检测中、成功、失败四态', () => {
  assert.equal(hStateText(null, false), '未启用');
  assert.equal(hStateText({ ok: true, detail: '好' }, false), '未启用');
  assert.equal(hStateText(null, true), '检测中…');
  assert.equal(hStateText({ ok: true, detail: '已连接' }, true), '已连接');
  assert.equal(hStateText({ ok: true }, true), '');
  assert.equal(hStateCls(null, false), 'off');
  assert.equal(hStateCls(null, true), 'warn');
  assert.equal(hStateCls({ ok: true }, true), 'ok');
  assert.equal(hStateCls({ ok: false }, true), 'warn');
});

test('harnessListHtml：草稿为空给检测中占位，不出现卡片', () => {
  const html = harnessListHtml(null, []);
  assert.ok(html.includes('正在检测适配器…'));
  assert.ok(!html.includes('hcard'));
});

test('harnessListHtml：四张卡、勾选态跟随草稿、状态文案来自适配器', () => {
  const adapters = [
    { id: 'codex', ok: true, detail: '发现 3 个会话', rules: '读 <codex> 目录', path: '/Users/a/.codex' },
    { id: 'deepseek', ok: false, detail: '无密钥', rules: '匹配关键词' },
    { id: 'local', ok: true, detail: 'Ready', rules: '本地端点' },
    { id: 'hermes', ok: true, detail: '18 个 profile', rules: '内置' },
  ];
  const html = harnessListHtml(draft, adapters);
  assert.equal((html.match(/class="hcard/g) || []).length, 4);
  assert.ok(/id="hCodexEn" checked/.test(html));
  assert.ok(/id="hDeepEn">/.test(html), 'deepseek 草稿为 false 时不带 checked');
  assert.ok(/id="hLocalEn" checked/.test(html));
  assert.ok(/<input type="checkbox" checked disabled><b>Hermes<\/b>/.test(html), 'Hermes 恒为启用且不可改');
  assert.ok(html.includes('发现 3 个会话'), '启用项显示适配器 detail');
  assert.ok(html.includes('data-hst="deepseek">未启用'), '停用项显示未启用而不是适配器 detail');
  assert.ok(html.includes('value="/tmp/a b"') && html.includes('value="deepseek,qwen"'));
  assert.ok(html.includes('来源：/Users/a/.codex'));
  assert.ok(html.includes('读 &lt;codex&gt; 目录'), '规则文案要转义');
  assert.ok(html.includes('data-hst="deepseek"') && html.includes('class="hst off"'), '停用适配器状态色为 off');
});

test('harnessListHtml：未探测到适配器时启用项显示检测中', () => {
  const html = harnessListHtml(draft, []);
  assert.ok(html.includes('data-hst="codex">检测中…'));
  assert.ok(html.includes('data-hst="deepseek">未启用'));
});

test('auditRowsHtml：只取前 limit 条、失败行带 bad、字段转义', () => {
  const list = [
    { ts: new Date(2026, 11, 21, 9, 5, 7).getTime(), act: 'create_task', target: 'dev', ok: true, note: '' },
    { act: 'notify_send', target: 'a<b>', ok: false, note: 'x"y' },
    { act: 'ai_summary', target: 't3', ok: true, note: '3' },
  ];
  const two = auditRowsHtml(list, 2);
  assert.equal((two.match(/<tr /g) || []).length, 2);
  assert.ok(two.includes('<td>新建任务</td>') && two.includes('<td class="r">成功</td>'));
  assert.ok(two.includes('<tr class="bad">') && two.includes('外发通知'));
  assert.ok(two.includes('a&lt;b&gt;') && two.includes('x&quot;y'), '尖括号与引号要转义');
  assert.ok(!two.includes('t3'), '超出 limit 的条目不渲染');
  assert.equal(auditRowsHtml(null), '');
  assert.equal(auditRowsHtml([{ act: 'x', ok: true }]).includes('<tr class="">'), true);
});

test('briefHistHtml：空列表给上限占位；有正文可展开、无正文一行', () => {
  const empty = briefHistHtml([]);
  assert.ok(empty.includes('还没有简报历史') && empty.includes('30 条'));
  const hist = [
    { at: new Date(2026, 11, 2, 9, 0).getTime(), freq: 'daily', trigger: 'manual', done: 1, total: 2, costUsd: 0.1, text: '正文<内容>', board: 'dev', project: '云枢', path: '/x' },
    { at: new Date(2026, 11, 1, 9, 0).getTime(), freq: 'weekly', trigger: 'auto', done: 0, total: 0, text: '' },
  ];
  const html = briefHistHtml(hist);
  assert.ok(html.startsWith('<span>历史</span>'));
  assert.ok(html.includes('<details class="bhitem">'));
  assert.ok(html.includes('title="dev / 云枢 · /x"'));
  assert.ok(html.includes('<pre>正文&lt;内容&gt;</pre>'));
  assert.ok(html.includes('12-02 09:00 · 每日 · 手动 · 1/2 完成（¥0.10）'));
  assert.ok(html.includes('<span class="shitem"'));
  assert.ok(html.includes('12-01 09:00 · 每周 · 定时 · 0/0 完成'));
  assert.equal((html.match(/class="bhitem"/g) || []).length, 1);
});
