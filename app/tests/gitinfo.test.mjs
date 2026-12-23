// 「工作区」git 现场纯函数单测：node --test tests/（全部虚构 fixture）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normGitInfo, gitSectionHtml, hasWorkspace, GIT_NO_WORKSPACE, GIT_LOADING, GIT_NOT_REPO } from '../src/gitinfo.js';

const NOW = 1_800_000_000_000; // 毫秒
const H = 3600_000;

function okInfo(extra) {
  return Object.assign({
    ok: true,
    branch: 'feat/flowlens',
    head: '9c4d5d2',
    subject: 'feat(flowlens): 新增 git_info 只读命令',
    dirty: 3,
    insertions: 12,
    deletions: 4,
    lastAt: Math.floor((NOW - 2 * H) / 1000),
    err: ''
  }, extra || {});
}

/* ---------- normGitInfo ---------- */

test('normGitInfo：非对象输入返回 null', () => {
  for (const bad of [null, undefined, '', 'x', 42, [], true]) {
    assert.equal(normGitInfo(bad), null, JSON.stringify(bad));
  }
});

test('normGitInfo：完整字段归一化', () => {
  const g = normGitInfo(okInfo());
  assert.equal(g.ok, true);
  assert.equal(g.branch, 'feat/flowlens');
  assert.equal(g.head, '9c4d5d2');
  assert.equal(g.subject, 'feat(flowlens): 新增 git_info 只读命令');
  assert.equal(g.dirty, 3);
  assert.equal(g.insertions, 12);
  assert.equal(g.deletions, 4);
  assert.equal(g.lastAt, Math.floor((NOW - 2 * H) / 1000));
  assert.equal(g.err, '');
});

test('normGitInfo：缺字段与非法数值记 0 / 空串，负数不出现', () => {
  const g = normGitInfo({ ok: true, branch: '  main  ', dirty: -5, insertions: 'x', deletions: NaN, lastAt: null });
  assert.equal(g.branch, 'main');
  assert.equal(g.head, '');
  assert.equal(g.subject, '');
  assert.equal(g.dirty, 0);
  assert.equal(g.insertions, 0);
  assert.equal(g.deletions, 0);
  assert.equal(g.lastAt, 0);
  assert.equal(g.err, '');
});

/* ---------- hasWorkspace ---------- */

test('hasWorkspace：空 / 空白不发起调用，非空才调用', () => {
  for (const ws of ['', null, undefined, '   ', '\t\n']) assert.equal(hasWorkspace(ws), false, JSON.stringify(ws));
  assert.equal(hasWorkspace('/tmp/repo'), true);
  assert.equal(hasWorkspace('  /tmp/repo  '), true);
});

/* ---------- gitSectionHtml：加载中 / 无工作区 / 出错 ---------- */

test('gitSectionHtml：加载中显示占位', () => {
  const h = gitSectionHtml(null, { state: 'loading' });
  assert.ok(h.includes(GIT_LOADING), '应显示加载占位');
  assert.ok(!h.includes('githead'), '加载中不应有内容');
});

test('gitSectionHtml：无 workspace 显示「未绑定目录」', () => {
  const h = gitSectionHtml(null, { state: 'no_workspace' });
  assert.ok(h.includes(GIT_NO_WORKSPACE));
  assert.ok(h.includes('未绑定目录'));
});

test('gitSectionHtml：ok=false 显示「不在 git 工作区」+ 后端中文说明', () => {
  const h = gitSectionHtml({ ok: false, err: 'git rev-parse 执行失败：fatal: not a git repository' });
  assert.ok(h.includes(GIT_NOT_REPO));
  assert.ok(h.includes('fatal: not a git repository'));
  assert.ok(!h.includes('githead'));
});

test('gitSectionHtml：ok=false 且无说明时只显示「不在 git 工作区」', () => {
  const h = gitSectionHtml({ ok: false, err: '' });
  assert.ok(h.includes(GIT_NOT_REPO));
  assert.ok(!h.includes('：'));
});

test('gitSectionHtml：非对象返回（null / undefined）按「不在 git 工作区」处理', () => {
  for (const bad of [null, undefined, 'oops']) {
    const h = gitSectionHtml(bad, { state: 'ready', now: NOW });
    assert.ok(h.includes(GIT_NOT_REPO), JSON.stringify(bad));
  }
});

test('gitSectionHtml：调用被拒（state=error）在区块内显示失败说明', () => {
  const h = gitSectionHtml(null, { state: 'error', err: 'command git_info not found' });
  assert.ok(h.includes('git 信息读取失败'));
  assert.ok(h.includes('command git_info not found'));
});

/* ---------- gitSectionHtml：正常内容 ---------- */

test('gitSectionHtml：显示分支 · 短 hash · 提交标题 · 相对时间 · 未提交文件数 · +插入 −删除', () => {
  const h = gitSectionHtml(okInfo(), { now: NOW });
  assert.ok(h.includes('>feat/flowlens<'), '分支');
  assert.ok(h.includes('>9c4d5d2<'), '短 hash');
  assert.ok(h.includes('feat(flowlens): 新增 git_info 只读命令'), '提交标题');
  assert.ok(h.includes('2 小时前'), '相对时间复用 fmtAgo');
  assert.ok(h.includes('未提交 3 个文件'), '未提交改动文件数');
  assert.ok(h.includes('+12'), '插入');
  assert.ok(h.includes('−4'), '删除（U+2212 减号）');
  assert.ok(h.includes('gitdirty on'), '有未提交改动时高亮');
});

test('gitSectionHtml：相对时间走 fmtAgo 口径（分钟 / 小时 / 天）', () => {
  const at = ts => gitSectionHtml(okInfo({ lastAt: Math.floor(ts / 1000) }), { now: NOW });
  assert.ok(at(NOW - 5 * 60_000).includes('5 分钟前'));
  assert.ok(at(NOW - 3 * H).includes('3 小时前'));
  assert.ok(at(NOW - 3 * 24 * H).includes('3 天前'));
  assert.ok(at(NOW - 10_000).includes('刚刚'));
});

test('gitSectionHtml：干净工作区显示 0 个文件且不高亮，+0 −0', () => {
  const h = gitSectionHtml(okInfo({ dirty: 0, insertions: 0, deletions: 0 }), { now: NOW });
  assert.ok(h.includes('未提交 0 个文件'));
  assert.ok(h.includes('+0'));
  assert.ok(h.includes('−0'));
  assert.ok(!h.includes('gitdirty on'));
});

test('gitSectionHtml：lastAt=0 不渲染相对时间（避免 1970 的「天前」）', () => {
  const h = gitSectionHtml(okInfo({ lastAt: 0 }), { now: NOW });
  assert.ok(!h.includes('gitago'), '无提交时间不显示相对时间');
  assert.ok(!h.includes('天前'));
  assert.ok(h.includes('>9c4d5d2<'), '其余内容照常显示');
});

test('gitSectionHtml：分支 / 标题 / hash 做 HTML 转义', () => {
  const h = gitSectionHtml(okInfo({ branch: 'a<b>', head: 'x"y', subject: '<img src=x onerror=1>' }), { now: NOW });
  assert.ok(!h.includes('<img'), '标题里的标签必须转义');
  assert.ok(h.includes('&lt;img src=x onerror=1&gt;'));
  assert.ok(h.includes('a&lt;b&gt;'));
  assert.ok(h.includes('x&quot;y'));
});

test('gitSectionHtml：ok=false 的 err 也做 HTML 转义', () => {
  const h = gitSectionHtml({ ok: false, err: '<script>alert(1)</script>' });
  assert.ok(!h.includes('<script>'));
  assert.ok(h.includes('&lt;script&gt;'));
});

/* ---------- 接线回归（防止抽屉「工作区」区块被误删 / 误改了调用方式） ---------- */

test('回归：抽屉「工作区」区块已接线（懒加载 git_info、无 workspace 不调用、复用 fmtAgo）', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const mod = fs.readFileSync(new URL('../src/gitinfo.js', import.meta.url), 'utf8');
  const view = fs.readFileSync(new URL('../src/overview-view.js', import.meta.url), 'utf8');
  assert.ok(js.includes("from './gitinfo.js'"), 'main.js 应引入 gitinfo.js 纯函数');
  assert.ok(js.includes('function loadGitSection('), 'main.js 应有 loadGitSection');
  assert.ok(js.includes("invoke('git_info', { path: ws })"), '应按 workspace 懒加载 git_info');
  /* 抽屉「工作区 git 现场」容器随概览页签渲染一起抽到 overview-view.js（行为断言见 overview-view.test.mjs） */
  assert.ok(view.includes('<h4>工作区 git 现场</h4>') && view.includes('id="dGit"'), '抽屉应有「工作区」git 现场区块容器');
  assert.ok(js.includes('loadGitSection(n)'), 'renderDrawer 应触发 loadGitSection');
  assert.ok(!/git_info.*catch\(\(\) => toast/.test(js), 'git_info 出错应静默，不弹 toast');
  assert.ok(mod.includes("from './alerts.js'") && mod.includes('fmtAgo('), '相对时间应复用 alerts.js 的 fmtAgo');
  assert.ok(css.includes('.githead') && css.includes('.gitdirty') && css.includes('.gitchg') && css.includes('.gitnote'), 'styles.css 应有工作区区块样式');
});

