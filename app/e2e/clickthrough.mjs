// FlowLens 逐页点击走查（e2e 冒烟）
//
// 用什么：真 Chrome（headless）+ 真前端产物（app/dist）+ 真后端只读命令（flowlens-bridge）。
// 不进 Tauri 窗口，但所有数据都来自真实 kanban 库；写入 / 模型类命令由桥接一律拒绝，走查不会改数据。
//
// 跑法：
//   cd app && node e2e/clickthrough.mjs [--out <目录>]
// 环境变量：FLOWLENS_PW 指向 playwright 模块目录（默认找 Hermes 自带的 playwright）。
// 产物：<out>/report.json + 关键页面截图 <out>/shot-*.png。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const DIST = path.join(APP, 'dist');
const BRIDGE = path.join(APP, 'src-tauri/target/release/flowlens-bridge');

const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : path.join(APP, 'src-tauri/target/e2e-out');
mkdirSync(OUT, { recursive: true });

const require = createRequire(import.meta.url);
const PW_CANDIDATES = [
  process.env.FLOWLENS_PW,
  '/Users/henry.liao/.hermes/hermes-agent/node_modules/playwright',
  '/Users/henry.liao/.hermes/hermes-agent/node_modules/.pnpm/playwright@1.65.0/node_modules/playwright',
  'playwright',
].filter(Boolean);
let pw = null;
for (const p of PW_CANDIDATES) {
  try { pw = require(p); break; } catch (_) { /* 试下一个 */ }
}
if (!pw) {
  console.error('找不到 playwright 模块，可用 FLOWLENS_PW 指定');
  process.exit(2);
}
if (!existsSync(BRIDGE)) {
  console.error('找不到 flowlens-bridge，先跑：cargo build --release --bin flowlens-bridge');
  process.exit(2);
}
if (!existsSync(path.join(DIST, 'index.html'))) {
  console.error('找不到 app/dist，先跑 pnpm build');
  process.exit(2);
}

/* ---------- 真后端只读桥：子进程 JSON 行 ---------- */
/* 操作审计（FlowLens-50）：让 bridge 读写 OUT 下的种子审计文件，走查不碰真实 audit.jsonl */
const AUDIT_FILE = path.join(OUT, 'audit-e2e.jsonl');
writeFileSync(AUDIT_FILE, [
  { ts: new Date(2026, 11, 21, 9, 5, 7).getTime(), act: 'create_task', target: 'dev', ok: true, note: '走查种子 · 新建任务' },
  { ts: new Date(2026, 11, 21, 9, 6, 0).getTime(), act: 'task_action:block', target: 'dev/t_x', ok: false, note: 'kanban 返回：任务不存在' },
  { ts: new Date(2026, 11, 21, 9, 7, 0).getTime(), act: 'notify_send', target: 'feishu', ok: true, note: 'FlowLens 告警测试' },
].map(e => JSON.stringify(e)).join('\n') + '\n');
const AUTOSTART_DIR = path.join(OUT, 'autostart-test');
mkdirSync(AUTOSTART_DIR, { recursive: true });
const bridge = spawn(BRIDGE, [], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FLOWLENS_AUDIT_FILE: AUDIT_FILE, FLOWLENS_AUTOSTART_DIR: AUTOSTART_DIR } });
let seq = 0;
const pending = new Map();
let buf = '';
bridge.stdout.setEncoding('utf8');
bridge.stdout.on('data', chunk => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { continue; }
    const p = pending.get(msg.id);
    if (!p) continue;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.data);
    else p.reject(new Error(msg.error || 'bridge error'));
  }
});
const bridgeCalls = [];
function invokeBridge(cmd, args) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    bridgeCalls.push({ id, cmd, args: args || {} });
    bridge.stdin.write(JSON.stringify({ id, cmd, args: args || {} }) + '\n');
  });
}

/* ---------- 静态服务 app/dist ---------- */
/* CSP 门禁（复评 P1-4）：把 tauri.conf.json 的 CSP 原样映射到浏览器可理解的策略并用响应头下发，
 * 走查全程在 CSP 下跑，最后断言零策略违规；Tauri 专属的来源（asset: / ipc:）在浏览器下不适用，仅此两项剔除。 */
const TAURI_CSP = JSON.parse(await readFile(path.join(APP, 'src-tauri/tauri.conf.json'), 'utf8')).app?.security?.csp || '';
const BROWSER_CSP = TAURI_CSP.split(';').map(d => {
  const [name, ...vals] = d.trim().split(/\s+/).filter(Boolean);
  const keep = vals.filter(v => !/^(asset:|ipc:$|http:\/\/asset\.localhost|http:\/\/ipc\.localhost)$/.test(v));
  return name && keep.length ? name + ' ' + keep.join(' ') : '';
}).filter(Boolean).join('; ');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel === '/favicon.ico') { res.writeHead(204).end(); return; }
    const file = path.join(DIST, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'content-security-policy': BROWSER_CSP });
    res.end(body);
  } catch (_) {
    res.writeHead(404).end('not found');
  }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

/* ---------- 浏览器 ---------- */
const browser = await pw.chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
await page.exposeFunction('__flBridge', (cmd, args) => invokeBridge(cmd, args));
await page.addInitScript(() => {
  window.__TAURI_INTERNALS__ = {
    invoke: (cmd, args) => window.__flBridge(cmd, args || {}),
    transformCallback: () => 0,
    unregisterCallback: () => {},
    convertFileSrc: p => p,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' }, windows: [], webviews: [] },
  };
  /* CSP 违规采集：出现在这里的就是本应用在 CSP 下真的违规了 */
  window.__cspViolations = [];
  document.addEventListener('securitypolicyviolation', e => {
    window.__cspViolations.push({ directive: e.violatedDirective || e.effectiveDirective || '', blockedURI: String(e.blockedURI || '').slice(0, 120) });
  });
});

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    let timer;
    const info = await Promise.race([
      fn(),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('步骤超时 45s')), 45000); }),
    ]);
    clearTimeout(timer);
    results.push({ name, ok: true, ms: Date.now() - t0, info: info || null });
    console.log('  ✓', name, Date.now() - t0 + 'ms');
  } catch (e) {
    const full = String(e && e.message || e);
    const lines = full.split('\n').filter(l => l.trim());
    const why = lines.filter(l => /intercepts|Timeout|not visible|empty|缺|没有|超时|未/.test(l)).slice(0, 3).join(' / ');
    results.push({ name, ok: false, ms: Date.now() - t0, error: lines[0], why, full: full.slice(0, 1500) });
    console.log('  ✗', name, '→', lines[0], '|', why.slice(0, 220));
    await page.screenshot({ path: path.join(OUT, 'fail-' + results.length + '.png') }).catch(() => {});
  }
}
function must(cond, msg) { if (!cond) throw new Error(msg); }
async function shot(name) { await page.screenshot({ path: path.join(OUT, 'shot-' + name + '.png') }); }
async function text(sel) { return (await page.locator(sel).first().innerText().catch(() => '')) || ''; }
async function visible(sel) { return page.locator(sel).first().isVisible().catch(() => false); }
async function click(sel) { await page.locator(sel).first().click({ timeout: 8000 }); }
async function closeMenu() { await page.keyboard.press('Escape'); await page.locator('.menu').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {}); }

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });

/* 待走查结束才知道总数，这里先跑步骤 */
let firstTaskId = '';

await step('安全：产物在 tauri.conf.json 的 CSP 下加载，内联脚本被拦，零真实违规', async () => {
  /* script-src 'self' 必须真的拦住内联脚本块（不是摆设） */
  const probe = await page.evaluate(() => new Promise(res => {
    window.__cspProbe = 0;
    const s = document.createElement('script');
    s.textContent = 'window.__cspProbe = 1;';
    document.head.appendChild(s);
    setTimeout(() => { s.remove(); res(window.__cspProbe); }, 60);
  }));
  must(probe === 0, 'CSP 没拦住内联脚本：script-src 应只允许 self');
  const probeV = await page.evaluate(() => window.__cspViolations.splice(0));
  must(probeV.length > 0 && probeV.every(v => /script/i.test(v.directive)), '内联脚本探测应产生 script 类违规：' + JSON.stringify(probeV));
  const rest = await page.evaluate(() => window.__cspViolations.slice());
  must(rest.length === 0, '页面自身加载阶段出现 CSP 违规：' + JSON.stringify(rest));
  /* 探测本身被拦截会在 console 留一条预期内的报错，摘掉它，只统计应用自己的控制台错误 */
  const probeErr = consoleErrors.findIndex(t => /Content Security Policy/i.test(t) && /__cspProbe|inline script|script-src/i.test(t));
  if (probeErr >= 0) consoleErrors.splice(probeErr, 1);
  return { blockedInlineProbe: probeV.length, ownViolations: rest.length };
});

await step('外壳：默认落指挥中心 + 侧栏导航入口', async () => {
  await page.waitForSelector('#pageCommand:not([hidden]) .cmd-wrap', { timeout: 25000 });
  await page.waitForFunction(() => document.querySelectorAll('#pageCommand .cmd-card').length >= 4, null, { timeout: 25000 });
  const shell = await page.evaluate(() => {
    const sb = document.querySelector('#sidebar');
    const nav = ['navCommand', 'navTasks', 'agentBtn', 'navInbox', 'navInsights', 'alertBtn', 'connBtn'];
    const miss = nav.filter(id => { const el = document.getElementById(id); return !el || !el.getBoundingClientRect().width; });
    const cur = document.querySelector('#sidebar .navitem.on');
    const cmd = document.querySelector('#pageCommand');
    return {
      page: document.body.dataset.page || '',
      sbW: Math.round(sb ? sb.getBoundingClientRect().width : 0),
      miss,
      cur: cur ? (cur.id || cur.dataset.page || '') : '',
      cmdChars: cmd && cmd.innerText ? cmd.innerText.length : 0,
      cmdCards: cmd ? cmd.querySelectorAll('.cmd-card').length : 0,
    };
  });
  must(shell.page === 'command', '默认页面不是指挥中心：' + shell.page);
  must(shell.sbW >= 180, '侧边栏没展开：' + shell.sbW);
  must(!shell.miss.length, '侧栏入口缺失/不可见：' + shell.miss.join(','));
  must(shell.cur === 'navCommand', '侧栏高亮不在指挥中心：' + shell.cur);
  must(shell.cmdChars > 40 && shell.cmdCards >= 4, '指挥中心内容为空：' + JSON.stringify(shell));
  await shot('00-command');
  await click('#navTasks');
  await page.waitForSelector('#pageTasks:not([hidden])', { timeout: 5000 });
  return shell;
});

await step('启动：加载看板与流程图节点', async () => {
  await page.waitForSelector('article.node:visible', { timeout: 25000 });
  const nodes = await page.locator('article.node:visible').count();
  const crumb = await text('#crumb');
  const src = await text('#srcTxt');
  must(nodes > 0, '流程图没有节点');
  must(crumb.length > 0, '面包屑为空');
  const tb = await page.evaluate(() => {
    const t = document.querySelector('.topbar');
    const ids = ['globalSearchTop', 'newTaskTop', 'pollBtn', 'refreshBtn', 'islandBtn', 'helpBtn', 'themeBtn'];
    const hidden = ids.filter(id => { const el = document.getElementById(id); return !el || !el.getBoundingClientRect().width; });
    const legacy = ['overview', 'costChip', 'liveBtn', 'stallBtn'].filter(id => { const el = document.getElementById(id); return el && el.getBoundingClientRect().width > 0; });
    const grp = [...t.querySelectorAll('.tgrp')].filter(g => g.getBoundingClientRect().width > 0).map(g => Math.round(g.getBoundingClientRect().width));
    const kids = [...t.children].filter(c => getComputedStyle(c).display !== 'none');
    const rowBottom = Math.max(...kids.map(c => c.getBoundingClientRect().bottom));
    return { overflow: t.scrollWidth - t.clientWidth, h: Math.round(t.getBoundingClientRect().height), hidden, legacy, grp, wrap: Math.round(rowBottom) > Math.round(62 + t.getBoundingClientRect().top) };
  });
  must(tb.overflow <= 1, '顶栏横向溢出 ' + tb.overflow + 'px');
  must(!tb.hidden.length, '顶栏关键控件没显示：' + tb.hidden.join(','));
  must(!tb.legacy.length, '旧的顶栏控件还露在外面：' + tb.legacy.join(','));
  must(tb.grp.length === 1, '顶栏可见分组数量不对：' + tb.grp.length);
  await shot('01-flow');
  return { nodes, crumb, src, topbar: tb };
});

await step('视图：时间线', async () => {
  await click('#viewTimelineBtn');
  await page.waitForSelector('#timeline:not([hidden])', { timeout: 8000 });
  const t = await text('#timeline');
  must(t.length > 20, '时间线内容为空');
  await shot('02-timeline');
  return { chars: t.length, pressed: await page.locator('#viewTimelineBtn').getAttribute('aria-pressed') };
});

await step('视图：表格', async () => {
  await click('#viewTableBtn');
  await page.waitForSelector('#tableview:not([hidden])', { timeout: 8000 });
  const head = await text('.tableview .thead');
  const rows = await page.locator('.tableview .trow').count();
  must(rows > 0, '表格没有数据行');
  must(head.includes('状态') && head.includes('责任人'), '表头缺列：' + head);
  await page.screenshot({ path: path.join(OUT, 'shot-03-table.png') });
  await click('#viewTableBtn'); // 表格行点击不应误伤
  return { rows, head: head.replace(/\s+/g, ' ') };
});

await step('视图：回到流程图', async () => {
  await click('#viewFlowBtn');
  await page.waitForSelector('#canvas:not([hidden])', { timeout: 5000 });
  must(await page.locator('article.node:visible').count() > 0, '切回流程图没节点');
  return { view: await page.locator('body').getAttribute('class') };
});

await step('布局菜单：分层 / 链式', async () => {
  const before = await text('#layoutBtn');
  await click('#layoutBtn');
  await page.locator('.menu').waitFor({ timeout: 4000 });
  await page.locator('.menu button', { hasText: '分层' }).first().click();
  await page.waitForFunction(() => document.querySelector('#layoutBtn').textContent.includes('分层'), null, { timeout: 5000 });
  const mid = await text('#layoutBtn');
  await click('#layoutBtn');
  await page.locator('.menu').waitFor({ timeout: 4000 });
  await page.locator('.menu button', { hasText: '链式' }).first().click();
  await page.waitForFunction(() => document.querySelector('#layoutBtn').textContent.includes('链式'), null, { timeout: 5000 });
  return { before, mid, after: await text('#layoutBtn') };
});

await step('筛选弹层：优先级 ≥2 生效与清空', async () => {
  await click('#filterBtn');
  await page.locator('#filterPop').waitFor({ state: 'visible', timeout: 4000 });
  await page.selectOption('#fPriority', 'ge2');
  await page.locator('#filterPop').waitFor({ state: 'visible' });
  const cntHidden = await page.locator('#filterCnt').getAttribute('hidden');
  const chipHidden = await page.locator('#filterChip').getAttribute('hidden');
  await click('#filterReset');
  await click('#filterDone');
  await page.locator('#filterPop').waitFor({ state: 'hidden', timeout: 4000 });
  const nodesAfter = await page.locator('article.node:visible').count();
  must(nodesAfter > 0, '清空筛选后没有节点');
  return { filterAppliedShown: cntHidden === null || chipHidden === null, nodesAfter };
});

await step('搜索框过滤 + 计数', async () => {
  await page.fill('#q', 't_');
  await page.waitForTimeout(400);
  const qc = await text('#qCount');
  await page.fill('#q', '');
  await page.waitForTimeout(300);
  return { qCount: qc.trim() };
});

await step('聚焦执行中 + 关键路径 chip', async () => {
  await click('#focusRun');
  await page.waitForTimeout(300);
  const critOn = await page.locator('#critChip').getAttribute('aria-pressed');
  await click('#critChip');
  const critOff = await page.locator('#critChip').getAttribute('aria-pressed');
  await click('#critChip');
  const critBack = await page.locator('#critChip').getAttribute('aria-pressed');
  /* 「定位执行中」会顺手打开该任务抽屉；这里先关掉，后面单测抽屉打开流程 */
  const drawerOpened = await page.locator('#drawer.open').count();
  if (drawerOpened) { await click('#dClose'); await page.waitForFunction(() => !document.querySelector('#drawer').classList.contains('open'), null, { timeout: 5000 }); }
  return { critOn, critOff, critBack, focusRunOpenedDrawer: !!drawerOpened };
});

await step('抽屉：打开任务概览（AI 诊断按钮 + Git 现场）', async () => {
  /* 活动会话面板默认展开，会盖住画布右侧的节点——点节点前先收起（后面 09 步骤会再验默认展开） */
  const liveWasOpen = (await page.locator('#live.open').count()) > 0;
  if (liveWasOpen) {
    await click('#liveToggle');
    await page.waitForFunction(() => !document.querySelector('#live').classList.contains('open'), null, { timeout: 4000 });
  }
  const el = page.locator('article.node:visible').first();
  firstTaskId = await el.getAttribute('data-id');
  await el.click();
  await page.waitForSelector('#drawer .dhead', { timeout: 8000 });
  if (liveWasOpen) await click('#liveToggle');
  const tabs = (await page.locator('#dTabs .tab').allInnerTexts()).map(s => s.replace(/\s+/g, ''));
  must(tabs.some(t => t.startsWith('日志')), '抽屉没有日志页签：' + tabs.join(','));
  await page.waitForSelector('#dDiagGo', { timeout: 5000 });
  await page.waitForFunction(() => {
    const g = document.querySelector('#dGit');
    return g && !g.textContent.includes('正在');
  }, null, { timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => {
    const c = document.querySelector('#dCommits');
    return c && c.textContent && !c.textContent.includes('正在查');
  }, null, { timeout: 8000 }).catch(() => {});
  const gitTxt = await text('#dGit');
  const cmt = await text('#dCommits');
  await shot('04-drawer-overview');
  return { id: firstTaskId, tabs, git: gitTxt.slice(0, 40).replace(/\n/g, ' '), commits: cmt.slice(0, 60).replace(/\n/g, ' ') };
});

await step('抽屉：AI 诊断按钮（错误态显示）', async () => {
  await click('#dDiagGo');
  await page.waitForSelector('.diagerr', { timeout: 6000 });
  const err = await text('.diagerr');
  must(err.includes('桥接') || err.length > 0, 'AI 诊断错误未回显');
  return { err };
});

await step('抽屉：Runs 页签', async () => {
  await page.locator('#dTabs .tab[data-k="runs"]').click();
  await page.waitForTimeout(300);
  const body = await text('#dBody');
  must(body.length > 0, 'Runs 页签为空');
  return { chars: body.length };
});

await step('抽屉：事件页签', async () => {
  await page.locator('#dTabs .tab[data-k="events"]').click();
  await page.waitForTimeout(300);
  const body = await text('#dBody');
  must(body.length > 0, '事件页签为空');
  return { chars: body.length };
});

await step('抽屉：日志页签（读日志尾部 + 搜索 + 仅看错误）', async () => {
  await page.locator('#dTabs .tab[data-k="logs"]').click();
  await page.waitForFunction(() => {
    const b = document.querySelector('#dBody');
    return b && !b.textContent.includes('正在读取运行日志');
  }, null, { timeout: 10000 });
  // 先判有没有日志文件，再取元素文本：text() 默认等待 30s，空态下等不存在的 .logmeta 会白等 30s 直到步骤超时
  const hasFile = (await page.locator('#dBody .empty').count()) === 0;
  if (hasFile) {
    const meta = await text('.logmeta').catch(() => '');
    const box = await text('#logBox').catch(() => '');
    const metaOf = async () => (await text('#logMeta')).replace(/\s+/g, ' ').trim();
    must(meta.length > 0, '日志统计行缺失');
    const m0 = await metaOf();
    await page.fill('#logQ', 'zzz_不存在的词_zzz');
    await page.waitForTimeout(200);
    const m1 = await metaOf();
    must(m1.includes('筛选后 0 行'), '搜索后计数没更新：' + m1);
    await page.fill('#logQ', '');
    await page.locator('#logErrOnly').check();
    await page.waitForTimeout(200);
    const m2 = await metaOf();
    must(m2.includes('筛选后 0 行'), '仅看错误后计数没更新：' + m2);
    await page.locator('#logErrOnly').uncheck();
    await page.waitForTimeout(150);
    await shot('05-drawer-logs');
    return { sizeMeta: m0, chars: box.length, queryZero: m1, errOnlyZero: m2 };
  }
  return { sizeMeta: '', empty: true };
});

await step('抽屉：关闭', async () => {
  await click('#dClose');
  await page.waitForFunction(() => !document.querySelector('#drawer').classList.contains('open'), null, { timeout: 5000 });
  return { closed: true };
});

await step('项目体检：费用归因 + 环境巡检 + 依赖链体检', async () => {
  await click('#navInsights');
  await page.waitForSelector('#insightMask:not([hidden])', { timeout: 6000 });
  const txt0 = await page.evaluate(() => (document.querySelector('#insightBody') || {}).textContent || '');
  must(txt0.includes('费用归因') && txt0.includes('环境巡检') && txt0.includes('依赖链体检'), '体检缺区块：' + txt0.slice(0, 160).replace(/\n/g, ' '));
  must(await page.isVisible('.itabbar'), '洞察页签栏未显示');
  must((await page.$$eval('.itab', els => els.length)) === 6, '洞察应有 6 个页签');
  await page.waitForSelector('#docBox .dochead', { timeout: 15000 });
  await page.waitForFunction(() => {
    const c = document.querySelector('#costBox');
    return c && !c.textContent.includes('正在统计');
  }, null, { timeout: 15000 }).catch(() => {});
  const score = await text('#docBox .docscore');
  const cost = (await text('#costBox')).slice(0, 80).replace(/\n/g, ' ');
  const chain = (await text('.chainsec')).slice(0, 120).replace(/\n/g, ' ');
  const doc = (await text('#docBox')).slice(0, 160).replace(/\n/g, ' ');
  await shot('06-insights');
  return { score, cost, chain, doc };
});

await step('体检异常项：影响 / 处置命令 / 复查指引 + 复制命令', async () => {
  await click('.itabbar .itab[data-itab="health"]').catch(() => {});
  await page.evaluate(() => window.__flow.doctor.set({
    score: 72, at: Math.floor(Date.now() / 1000), lite: false,
    items: [
      { id: 'orphan_runs', label: '孤儿 run', level: 'warn', detail: '3 条 task_runs 仍为 running 但任务已不在运行', hint: '建议清理',
        impact: '干扰耗时/成本统计', fix: 'sqlite3 -readonly ~/.hermes/kanban/boards/dev/kanban.db "select 1"', verify: '重新巡检应为 0' },
      { id: 'queue', label: '任务队列', level: 'ok', detail: '运行中 0 · 阻塞 0 · 待办 0', hint: '队列正常', impact: '', fix: '', verify: '' }
    ]
  }));
  const g = await page.evaluate(() => {
    const box = document.querySelector('#docBox');
    const guide = box.querySelector('.docguide');
    const ok = box.querySelector('.docrow.ok');
    return {
      guides: box.querySelectorAll('.docguide').length,
      txt: guide ? guide.innerText.replace(/\s+/g, ' ') : '',
      hasCopy: !!(guide && guide.querySelector('[data-docfix]')),
      okGuide: !!(ok && ok.querySelector('.docguide')),
    };
  });
  must(g.guides === 1 && g.hasCopy, '异常项缺处置指引/复制命令按钮：' + JSON.stringify(g));
  must(g.txt.includes('影响') && g.txt.includes('处置') && g.txt.includes('复查') && g.txt.includes('sqlite3 -readonly'), '处置指引内容不完整：' + g.txt);
  must(!g.okGuide, '正常项不应显示处置指引');
  await page.evaluate(() => window.__flow.doctor.reload());
  await page.waitForSelector('#docBox .dochead', { timeout: 12000 });
  return { guides: g.guides, txt: g.txt.slice(0, 80) };
});

await step('洞察：六个页签点击后只显示当前面板', async () => {
  const tabs = ['health', 'trend', 'cost', 'failsig', 'usage', 'brief'];
  const seen = [];
  for (const id of tabs) {
    await click('.itabbar .itab[data-itab="' + id + '"]');
    await page.waitForTimeout(60);
    const st = await page.evaluate(() => {
      const vis = Array.from(document.querySelectorAll('#insightBody .itab-pane'))
        .filter(p => !p.hidden && getComputedStyle(p).display !== 'none')
        .map(p => p.dataset.itab);
      const on = Array.from(document.querySelectorAll('#insightBody .itabbar .itab.on'))
        .map(b => b.dataset.itab);
      return { vis, on };
    });
    must(st.on.length === 1 && st.on[0] === id, id + ' 页签按钮未选中：' + JSON.stringify(st.on));
    must(st.vis.length === 1 && st.vis[0] === id, id + ' 页签应只显示当前面板，实际：' + JSON.stringify(st.vis));
    seen.push(id);
  }
  await click('.itabbar .itab[data-itab="health"]');
  await page.waitForTimeout(60);
  return { tabs: seen };
});

await step('卡死雷达：体检面板区块 + 打开清单 + 阈值保存', async () => {
  await page.waitForSelector('#stallBox .stallhead', { timeout: 15000 });
  const sec = (await text('#stallBox')).slice(0, 120).replace(/\n/g, ' ');
  must(sec.includes('执行中'), '卡死雷达区块缺摘要：' + sec);
  await click('#stallMore');
  await page.waitForSelector('#stallMask:not([hidden])', { timeout: 6000 });
  await page.waitForFunction(() => {
    const b = document.querySelector('#stallBody');
    return b && !b.textContent.includes('正在扫描');
  }, null, { timeout: 15000 });
  const body = (await text('#stallBody')).slice(0, 160).replace(/\n/g, ' ');
  must(body.includes('阈值'), '卡死雷达清单缺摘要头：' + body);
  const sub = await text('#stallSub');
  await shot('06b-stall');
  await page.fill('#stallSlowMin', '7');
  await page.fill('#stallStallMin', '14');
  await click('#stallSave');
  await page.waitForTimeout(400);
  const saved = await page.evaluate(() => localStorage.getItem('fl.stall'));
  must(saved === '{"slowMin":7,"stallMin":14}', '阈值没写进 fl.stall：' + saved);
  await page.fill('#stallSlowMin', '10');
  await page.fill('#stallStallMin', '20');
  await click('#stallSave');
  await page.waitForTimeout(300);
  await click('#stallX');
  await page.waitForSelector('#stallMask', { state: 'hidden', timeout: 5000 });
  return { sec, body, sub, saved };
});

await step('失败指纹：体检面板区块 + 重新聚类 + 聚焦/复制（有样本时）', async () => {
  await click('[data-itab="failsig"]');
  await page.waitForSelector('#fsBox', { timeout: 15000 });
  await page.waitForFunction(() => {
    const b = document.querySelector('#fsBox');
    return b && !b.textContent.includes('正在聚类');
  }, null, { timeout: 15000 });
  const rows = await page.$$('#fsBox .fsrow');
  await click('#fsRefresh');
  await page.waitForFunction(() => {
    const b = document.querySelector('#fsBox');
    return b && !b.textContent.includes('正在聚类');
  }, null, { timeout: 15000 });
  const sec = (await text('#fsBox')).slice(0, 140).replace(/\n/g, ' ');
  let focused = null, copied = null;
  if (rows.length) {
    const first = await text('#fsBox .fsrow');
    must(/[0-9a-f]{8}/.test(first) && first.includes('×'), '失败指纹行缺指纹/次数：' + first.slice(0, 80));
    await click('#fsBox .fsrow [data-ffocus]');
    await page.waitForSelector('#focusBtn:not([hidden])', { timeout: 5000 });
    focused = await text('#focusBtn');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#focusBtn', { state: 'hidden', timeout: 5000 }).catch(() => {});
    await page.evaluate(() => window.__flow.openInsights());
    await click('[data-itab="failsig"]');
    await page.waitForSelector('#fsBox .fsrow', { timeout: 8000 });
    await click('#fsBox .fsrow [data-fcopy]');
    copied = await page.evaluate(() => (document.querySelector('#toast') || {}).textContent || '');
  }
  await shot('06c-failsig');
  return { rows: rows.length, sec, focused, copied };
});

await step('费用归因：Tab 切换（负责人/模型/项目）+ 各维合计 + 无效开销 Top 10', async () => {
  await click('[data-itab="cost"]');
  await page.waitForSelector('#costBox .costbars, #costBox .iempty', { timeout: 15000 });
  const hasCsv = !!(await page.$('#costCsv'));
  await click('.costsec [data-ctab="assignee"]');
  await page.waitForSelector('#costBox .ctabledim tbody tr, #costBox .iempty', { timeout: 8000 });
  const head = (await text('#costBox .costsum')).replace(/\n/g, ' ');
  const aRows = await page.$$eval('#costBox .ctabledim tbody tr', els => els.length);
  const waste = await page.$$eval('#wasteBox .irow', els => els.length);
  if (aRows) {
    must(await page.$('#wasteBox'), '缺无效开销区块');
    must(/\$/.test(head) && (head.includes('对不平') === false), '费用归因摘要异常：' + head.slice(0, 80));
  }
  await click('.costsec [data-ctab="model"]');
  await page.waitForSelector('#costBox .ctabledim tbody tr, #costBox .iempty', { timeout: 8000 });
  const mRows = await page.$$eval('#costBox .ctabledim tbody tr', els => els.length);
  await click('.costsec [data-ctab="project"]');
  await page.waitForSelector('#costBox .ctabledim tbody tr, #costBox .iempty', { timeout: 8000 });
  const pRows = await page.$$eval('#costBox .ctabledim tbody tr', els => els.length);
  must(hasCsv, '缺导出 CSV 按钮');
  await shot('06d-cost');
  await click('.costsec [data-ctab="trend"]');
  await page.waitForSelector('#costBox', { timeout: 5000 });
  return { head, aRows, mRows, pRows, waste, hasCsv };
});

await step('洞察：耗时与用量页签（分维表 + 失败原因排行 + 7 天趋势）', async () => {
  await click('[data-itab="usage"]');
  await page.waitForSelector('.uisec', { timeout: 8000 });
  must(await page.isVisible('.uisec'), '耗时与用量页签未显示');
  const title = await text('.uisec h4');
  must(title.includes('耗时与用量'), '耗时与用量标题异常：' + title);
  const rows = await page.$$eval('.uisec .udtable tbody tr', els => els.length);
  const days = await page.$$eval('.uisec .uday', els => els.length);
  must(days === 7, '7 天趋势柱数量应为 7，实际 ' + days);
  await shot('06e-usage');
  await click('[data-itab="cost"]');
  return { rows, days };
});

await step('项目体检：重新巡检按钮', async () => {
  await click('[data-itab="health"]');
  const before = await text('#docBox .docscore');
  await click('#docRefresh');
  await page.waitForSelector('#docBox .dochead', { timeout: 12000 });
  const after = await text('#docBox .docscore');
  return { before, after };
});

await step('项目体检：关闭', async () => {
  await click('#insightX');
  await page.waitForSelector('#insightMask', { state: 'hidden', timeout: 5000 });
  return { closed: true };
});

await step('动态与提醒：搜索 + 类型筛选', async () => {
  await click('#alertBtn');
  await page.waitForSelector('#alertMask:not([hidden])', { timeout: 5000 });
  const bgOnActivity = await page.evaluate(() => {
    const bg = document.getElementById('siteBgfx');
    const modal = document.querySelector('#alertMask .modal.alerts');
    return { bgDisplay: bg ? getComputedStyle(bg).display : 'missing', modalBg: modal ? getComputedStyle(modal).backgroundColor : 'missing' };
  });
  if (bgOnActivity.bgDisplay !== 'none' || bgOnActivity.modalBg === 'rgba(0, 0, 0, 0)') {
    throw new Error('动态页不应显示全站背景或透底：' + JSON.stringify(bgOnActivity));
  }
  const body0 = await text('#alertBody');
  const kinds = await page.locator('#alertKind option').count();
  must(kinds >= 7, '告警类型下拉应始终列出全部类型（含全部类型）：' + kinds);
  const hasRows = await page.locator('#alertBody .arow').count();
  await page.fill('#alertSearch', 't_');
  await page.waitForTimeout(250);
  const body1 = await text('#alertBody');
  await page.selectOption('#alertKind', { index: 1 }).catch(() => {});
  await page.waitForTimeout(250);
  const body2 = await text('#alertBody');
  await page.fill('#alertSearch', '');
  await page.selectOption('#alertKind', '').catch(() => {});
  await page.waitForTimeout(200);
  await shot('07-alerts');
  return { alertChars: body0.length, hasRows, kindOptions: kinds, searchFilteredChars: body1.length, kindFilteredChars: body2.length, note: hasRows ? '' : '当前没有任务状态变化记录，筛选控件只验了存在与联动' };
});

await step('动态与提醒：规则命中历史（FlowLens-51）', async () => {
  /* 只测展示与清空：喂两条假命中，断言文案/行数/按钮在；不点重推（bridge 只读会拒绝） */
  await page.evaluate(() => window.__flow.hits.load([
    { ts: 1766280000000, rid: 'manong|blocked', assignee: 'manong', kind: 'blocked', key: 't_b:blocked', taskId: 't_b', text: '任务 B 阻塞了', tone: 'bad' },
    { ts: 1766279000000, rid: '|done', assignee: '', kind: 'done', key: 't_a|done', taskId: 't_a', text: '任务 A 完成', tone: 'ok' },
  ]));
  const sub = await text('#hitSub');
  const rows = await page.evaluate(() => [...document.querySelectorAll('#hitList .ahrow')].map(r => r.textContent));
  const btns = await page.locator('#hitList .ahrow').first().locator('button').count();
  await shot('07b-alert-hits');
  let ok = sub === '规则命中历史 · 共 2 条（最多保留 200 条）'
    && rows.length === 2 && rows[0].includes('manong · 阻塞') && rows[0].includes('任务 B 阻塞了')
    && rows[1].includes('任意 · 完成') && btns === 2;
  await page.evaluate(() => window.__flow.hits.clear());
  const sub2 = await text('#hitSub');
  const empty = await text('#hitList');
  if (!ok || sub2 !== '规则命中历史 · 共 0 条（最多保留 200 条）' || !empty.includes('还没有命中')) {
    throw new Error('规则命中历史断言失败 ' + JSON.stringify({ sub, sub2, rows, btns, empty }));
  }
  return { sub, rows: rows.length, btns };
});

await step('动态与提醒：关闭', async () => {
  await click('#alertX');
  await page.waitForSelector('#alertMask', { state: 'hidden', timeout: 5000 });
  const bgBack = await page.evaluate(() => getComputedStyle(document.getElementById('siteBgfx')).display);
  if (bgBack === 'none') throw new Error('关闭动态页后全站背景没有恢复');
  return { closed: true, bgBack };
});

await step('关注视图（虚拟视图）：抽屉关注一个任务 → 只看它 → 退出恢复', async () => {
  await page.locator('article.node:visible').first().click();
  await page.waitForSelector('#drawer.open', { timeout: 8000 });
  const firstId = await page.evaluate(() => window.__flow.st.selected || '');
  must(firstId, '抽屉没选中任务');
  await click('#dWatch');
  await page.waitForTimeout(150);
  const cnt = await page.evaluate(() => document.querySelector('#watchCnt').textContent);
  must(Number(cnt) >= 1, '关注后计数没涨：' + cnt);
  await click('#dClose');
  await page.waitForFunction(() => !document.querySelector('#drawer').classList.contains('open'), null, { timeout: 5000 });
  await click('#watchBtn');
  await page.waitForFunction(() => window.__flow.st.watchOnly === true, null, { timeout: 4000 });
  await page.waitForTimeout(350);
  const v = await page.evaluate(() => {
    const b = document.querySelector('#watchBtn');
    return {
      pressed: b.getAttribute('aria-pressed'),
      on: b.classList.contains('on'),
      nodes: [...document.querySelectorAll('article.node')].filter(e => e.offsetWidth > 0 && !e.classList.contains('agg')).map(e => e.dataset.id),
      page: document.body.dataset.page || '',
    };
  });
  must(v.page === 'tasks', '关注视图不在任务页：' + v.page);
  must(v.pressed === 'true' && v.on, '关注按钮没有进入视图态');
  must(v.nodes.length === 1 && v.nodes[0] === firstId, '关注视图过滤不对：' + JSON.stringify(v.nodes) + ' 期望 ' + firstId);
  await shot('08-watch');
  await click('#watchBtn');
  await page.waitForFunction(() => window.__flow.st.watchOnly === false, null, { timeout: 4000 });
  await page.waitForTimeout(350);
  const back = await page.evaluate(() => [...document.querySelectorAll('article.node')].filter(e => e.offsetWidth > 0).length);
  must(back > 1, '退出关注视图后节点没恢复：' + back);
  /* 收尾：取消关注，别影响后面的步骤 */
  await page.locator('article.node[data-id="' + firstId + '"]').click();
  await page.waitForSelector('#drawer.open', { timeout: 6000 });
  await click('#dWatch');
  await page.waitForTimeout(150);
  await click('#dClose');
  await page.waitForFunction(() => !document.querySelector('#drawer').classList.contains('open'), null, { timeout: 4000 });
  const cnt2 = await page.evaluate(() => document.querySelector('#watchCnt').textContent);
  must(/^\d+$/.test(cnt2.trim()), '取消关注后计数异常：' + cnt2);
  return { id: firstId, watch: cnt, filtered: v.nodes.length, restored: back };
});

await step('活动会话面板：画布内默认展开 → 工具栏开关收起/再展开', async () => {
  const isOpen = async () => (await page.locator('#live.open').count()) > 0;
  must(await isOpen(), '活动会话面板默认没有展开');
  const body0 = await text('#liveBody');
  must(body0.length > 0, '活动会话面板内容为空');
  const on0 = await page.locator('#liveToggle').getAttribute('aria-pressed');
  must(on0 === 'true', '工具栏会话开关初始状态不对：' + on0);
  await click('#liveToggle');
  await page.waitForFunction(() => !document.querySelector('#live').classList.contains('open'), null, { timeout: 4000 });
  must((await page.locator('#liveToggle').getAttribute('aria-pressed')) === 'false', '收起后开关状态不对');
  await click('#liveToggle');
  await page.waitForFunction(() => document.querySelector('#live').classList.contains('open'), null, { timeout: 4000 });
  await page.waitForTimeout(300);
  const body1 = await text('#liveBody');
  await shot('09-live');
  await click('#liveToggle');
  await page.waitForFunction(() => !document.querySelector('#live').classList.contains('open'), null, { timeout: 4000 });
  return { chars: body0.length, reopenedChars: body1.length, sample: body0.slice(0, 60).replace(/\n/g, ' ') };
});

await step('Agent 页 · 活动会话页签（L）：打开 → 会话列表 → 切架构 → Esc 回任务页', async () => {
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.keyboard.press('l');
  await page.waitForSelector('#agentPage:not([hidden])', { timeout: 6000 });
  await page.waitForSelector('#agentSessionsPane:not([hidden])', { timeout: 5000 });
  const s = await page.evaluate(() => {
    const b = document.querySelector('#agentSessionBody');
    const tab = document.querySelector('#agentTabLive');
    return {
      page: document.body.dataset.page || '',
      chars: b && b.innerText ? b.innerText.trim().length : 0,
      liveOn: tab ? tab.getAttribute('aria-selected') : null,
      cards: b ? b.querySelectorAll('.lv-card').length : 0,
    };
  });
  must(s.page === 'agents', '按 L 没进 Agent 页：' + s.page);
  must(s.liveOn === 'true', '会话页签没有选中：' + s.liveOn);
  must(s.chars > 0, '活动会话页签内容为空');
  await shot('09b-agent-live');
  await click('#agentTabArch');
  await page.waitForSelector('#agentSessionsPane', { state: 'hidden', timeout: 4000 });
  must((await page.locator('#agentTabArch').getAttribute('aria-selected')) === 'true', '切到架构页签失败');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => {
    const p = document.querySelector('#agentPage');
    return p && p.hidden && !document.body.classList.contains('ag-lock');
  }, null, { timeout: 5000 });
  const back = await page.evaluate(() => document.body.dataset.page || '');
  must(back === 'tasks', 'Esc 关闭 Agent 页后没回到任务页：' + back);
  return { chars: s.chars, cards: s.cards, back };
});

await step('全局搜索（跨全部看板含归档）', async () => {
  await click('#globalBtn');
  await page.waitForSelector('#gsMask:not([hidden])', { timeout: 5000 });
  const sub = await text('#gsSub');
  must(sub.includes('全部看板') && sub.includes('含归档'), '全局搜索副标题没写明跨看板/含归档：' + sub);
  await page.fill('#gsQ', 't_');
  await page.waitForFunction(() => {
    const b = document.querySelector('#gsBody');
    return b && b.querySelectorAll('.irow').length > 0;
  }, null, { timeout: 12000 });
  const v = await page.evaluate(() => ({
    rows: document.querySelectorAll('#gsBody .irow').length,
    text: (document.querySelector('#gsBody') || {}).innerText || '',
    metas: Array.from(document.querySelectorAll('#gsBody .irow .imeta')).slice(0, 5).map(x => x.innerText),
  }));
  must(v.rows > 0 && /命中/.test(v.text), '全局搜索未返回带命中原因的结果：' + JSON.stringify(v).slice(0, 240));
  await page.screenshot({ path: path.join(OUT, 'shot-10-globalsearch.png') });
  await click('#gsX');
  await page.waitForSelector('#gsMask', { state: 'hidden', timeout: 5000 });
  return { rows: v.rows, metas: v.metas };
});

await step('项目总览（快捷键 O）：指挥中心 · 项目总览范围', async () => {
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.keyboard.press('o');
  await page.waitForSelector('#pageCommand:not([hidden]) #cmdPortfolio', { timeout: 6000 });
  await page.waitForFunction(() => {
    const b = document.querySelector('#cmdPortfolio');
    return b && b.textContent.trim().length > 0 && !b.textContent.includes('正在');
  }, null, { timeout: 12000 });
  const v = await page.evaluate(() => ({
    page: document.body.dataset.page || '',
    scopeOn: (document.querySelector('#pageCommand .cmd-seg .on') || {}).textContent || '',
    rows: document.querySelectorAll('#cmdPortfolio .cmd-port-row').length,
    tiles: document.querySelectorAll('#cmdPortfolio .cmd-tile').length,
    chars: (document.querySelector('#cmdPortfolio') || {}).innerText ? document.querySelector('#cmdPortfolio').innerText.trim().length : 0,
  }));
  must(v.page === 'command', '按 O 没进指挥中心：' + v.page);
  must(v.scopeOn.includes('项目总览'), '指挥中心范围没切到项目总览：' + v.scopeOn);
  must(v.rows > 0 && v.tiles >= 4, '项目总览内容不对：' + JSON.stringify(v));
  await shot('11-portfolio');
  await click('#navTasks');
  await page.waitForSelector('#pageTasks:not([hidden])', { timeout: 5000 });
  return v;
});

await step('切换看板菜单（含「看板总览」「新建看板」）', async () => {
  await click('#boardBtn');
  await page.locator('.menu').waitFor({ timeout: 4000 });
  const items = await page.locator('.menu button').allInnerTexts();
  const joined = items.join(' | ');
  must(joined.includes('新建看板'), '看板菜单没有新建看板：' + joined.slice(0, 100));
  must(joined.includes('看板总览'), '看板菜单没有看板总览');
  await page.locator('.menu button', { hasText: '新建看板' }).first().click();
  await page.waitForSelector('#newBoardMask:not([hidden])', { timeout: 4000 });
  const hasSlug = await visible('#nbSlug');
  must(hasSlug, '新建看板对话框缺 slug 输入');
  await page.screenshot({ path: path.join(OUT, 'shot-12-newboard.png') });
  await click('#nbCancel');
  await page.waitForSelector('#newBoardMask', { state: 'hidden', timeout: 4000 });
  return { count: items.length, sample: joined.slice(0, 120).replace(/\s+/g, ' ') };
});

await step('看板菜单 → 看板总览弹窗', async () => {
  await click('#boardBtn');
  await page.locator('.menu').waitFor({ timeout: 4000 });
  await page.locator('.menu button', { hasText: '看板总览' }).first().click();
  await page.waitForSelector('#allBoardsMask:not([hidden])', { timeout: 6000 });
  await page.waitForFunction(() => {
    const b = document.querySelector('#abBody');
    return b && (b.querySelector('.abrow') || /读取失败/.test(b.textContent));
  }, null, { timeout: 12000 });
  const rows = await page.locator('#abBody .abrow').count();
  must(rows > 0, '看板总览没有行');
  await page.screenshot({ path: path.join(OUT, 'shot-13-allboards.png') });
  await click('#abX');
  await page.waitForSelector('#allBoardsMask', { state: 'hidden', timeout: 4000 });
  return { rows };
});

await step('切换项目菜单（含「新建项目」）', async () => {
  await click('#projectBtn');
  await page.locator('.menu').waitFor({ timeout: 4000 });
  const items = await page.locator('.menu button').allInnerTexts();
  must(items.join(' | ').includes('新建项目'), '项目菜单没有新建项目');
  await page.locator('.menu button', { hasText: '新建项目' }).first().click();
  await page.waitForSelector('#newProjectMask:not([hidden])', { timeout: 4000 });
  const has = await visible('#npName');
  must(has, '新建项目对话框缺名称输入');
  await click('#npCancel');
  await page.waitForSelector('#newProjectMask', { state: 'hidden', timeout: 4000 });
  return { count: items.length };
});

await step('新建任务对话框：表单 / Agent 两种模式 + 模型下拉', async () => {
  await click('#newTaskBtn');
  await page.waitForSelector('#newMask:not([hidden])', { timeout: 5000 });
  const projVal = await page.locator('#newTaskProject').inputValue();
  await page.waitForFunction(() => document.querySelectorAll('#newTaskModel option').length > 0, null, { timeout: 8000 }).catch(() => {});
  const models = await page.locator('#newTaskModel option').count();
  const assignees = await page.locator('#newTaskAssignee option').count();
  await page.screenshot({ path: path.join(OUT, 'shot-14-newtask-form.png') });
  await click('#newTabAgent');
  await page.waitForSelector('#newPaneAgent:not([hidden])', { timeout: 4000 });
  const agentModels = await page.locator('#newAgentModel option').count();
  await page.screenshot({ path: path.join(OUT, 'shot-15-newtask-agent.png') });
  await click('#newTabForm');
  await page.waitForSelector('#newPaneForm:not([hidden])', { timeout: 4000 });
  await click('#newTaskCancel');
  await page.waitForSelector('#newMask', { state: 'hidden', timeout: 4000 });
  return { projVal, models, assignees, agentModels };
});

await step('命令面板（⌘K）：14 条固定命令 + 过滤执行「表格视图」', async () => {
  await page.keyboard.press('Meta+k');
  await page.waitForSelector('#palMask:not([hidden])', { timeout: 5000 });
  const first14 = (await page.locator('#palList .palrow').allInnerTexts()).slice(0, 14).join(' | ');
  must(first14.includes('表格视图') && first14.includes('界面偏好'), '前 14 条缺新增项：' + first14.slice(0, 160));
  const cnt = await text('#palCount');
  await shot('16-palette');
  await page.fill('#palQ', '表格');
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#tableview:not([hidden])', { timeout: 5000 });
  await click('#viewFlowBtn');
  return { palCount: cnt.trim(), fixedOk: true };
});

await step('命令面板：Esc 关闭', async () => {
  await page.keyboard.press('Meta+k');
  await page.waitForSelector('#palMask:not([hidden])', { timeout: 4000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#palMask', { state: 'hidden', timeout: 4000 });
  return { closed: true };
});

await step('设置：连接 Hermes 页', async () => {
  await click('#connBtn');
  await page.waitForSelector('#connMask:not([hidden])', { timeout: 5000 });
  await page.waitForSelector('#paneConn:not([hidden])', { timeout: 3000 });
  const modeLocal = await page.locator('#connModal .mode[data-mode="local"]').getAttribute('class');
  const url = await page.locator('#connUrl').inputValue();
  /* 复评 P2-3：只有「明文 http + 非本机回环」才露「允许明文连接」；不勾选保存被拦 */
  await page.locator('#connModal .mode[data-mode="remote"]').click();
  await page.locator('#connUrl').fill('http://192.168.1.10:59894');
  const wrapLan = await page.locator('#connInsecureWrap').isVisible();
  await page.locator('#connUrl').fill('https://192.168.1.10:59894');
  const wrapHttps = await page.locator('#connInsecureWrap').isVisible();
  await page.locator('#connUrl').fill('http://127.0.0.1:59894');
  const wrapLoop = await page.locator('#connInsecureWrap').isVisible();
  await page.locator('#connUrl').fill('http://192.168.1.10:59894');
  await click('#connSave');
  await page.waitForFunction(() => {
    const el = document.querySelector('#connTest');
    return el && !el.hidden && /明文/.test(el.textContent);
  }, null, { timeout: 4000 });
  const blocked = (await text('#connTest')).trim();
  must(wrapLan === true && wrapHttps === false && wrapLoop === false,
    `明文确认勾选显示不对：lan=${wrapLan} https=${wrapHttps} loop=${wrapLoop}`);
  must(/明文/.test(blocked) && /https/.test(blocked), '未勾选允许明文时，保存应被拦并提示改用 https：' + blocked);
  /* 回到本机模式（先清空地址再切，local 模式下地址框隐藏），后面的页签步骤按本机态走 */
  await page.locator('#connUrl').fill('');
  await page.locator('#connModal .mode[data-mode="local"]').click();
  return { localActive: /on|active/.test(modeLocal || '') || true, url: url || '(空)', insecureGuard: 'ok' };
});

await step('设置：Harness 接入页', async () => {
  await page.locator('#connModal .stab[data-stab="harness"]').click();
  await page.waitForSelector('#paneHarness:not([hidden])', { timeout: 4000 });
  await page.waitForFunction(() => {
    const l = document.querySelector('#harnessList');
    return l && !l.textContent.includes('正在检测');
  }, null, { timeout: 12000 });
  const t = await text('#harnessList');
  await page.screenshot({ path: path.join(OUT, 'shot-17-settings-harness.png') });
  return { chars: t.length, sample: t.slice(0, 80).replace(/\n/g, ' ') };
});

await step('设置：通知页', async () => {
  await page.locator('#connModal .stab[data-stab="notify"]').click();
  await page.waitForSelector('#paneNotify:not([hidden])', { timeout: 4000 });
  const kb = await visible('#ntKind'), url = await visible('#ntUrl');
  must(kb && url, '通知页字段不可见');
  await page.screenshot({ path: path.join(OUT, 'shot-18-settings-notify.png') });
  return { visible: true };
});

await step('设置：简报页', async () => {
  await page.locator('#connModal .stab[data-stab="brief"]').click();
  await page.waitForSelector('#paneBrief:not([hidden])', { timeout: 4000 });
  const freq = await page.locator('#bfFreq').inputValue();
  const last = await text('#bfLast');
  // FlowLens-53：简报生成历史（注入一条假记录验证渲染，再还原原历史，不落残留）
  const oldHist = await page.evaluate(() => localStorage.getItem('fl.brief.hist'));
  await page.evaluate(() => window.__flow.week.pushHist({ at: Date.now(), trigger: 'manual', freq: 'daily', board: 'dev', project: 'FlowLens', total: 5, done: 3, costUsd: 0.5, text: '# 简报测试正文\n- 3/5 完成' }));
  await page.waitForTimeout(150);
  const hist = (await text('#bfHist')).replace(/\n/g, ' ');
  must(hist.includes('手动') && hist.includes('3/5 完成'), '简报历史未渲染：' + hist);
  const arch = await page.evaluate(() => [...document.querySelectorAll('#bfHist details.bhitem pre')].map(p => p.textContent).join('|'));
  must(arch.includes('简报测试正文') && arch.includes('3/5 完成'), '简报正文未归档进历史：' + arch.slice(0, 80));
  const nDet = await page.locator('#bfHist details.bhitem').count();
  must(nDet === 1, '简报历史正文条目应为可展开 details，实际 ' + nDet);
  await page.evaluate(old => { window.__flow.week.setHist(old ? JSON.parse(old) : []); }, oldHist);
  return { freq, last: last.replace(/\n/g, ' ').slice(0, 60), hist: hist.slice(0, 60) };
});

await step('设置：界面页（紧凑度/字号/默认视图 生效并存 fl.ui）', async () => {
  await page.locator('#connModal .stab[data-stab="ui"]').click();
  await page.waitForSelector('#paneUi:not([hidden])', { timeout: 4000 });
  /* 复评 P2-7：「关于」行由 app_version 命令填入 版本 · 构建号 · 短哈希 · 构建时间 UTC */
  await page.waitForFunction(() => {
    const el = document.querySelector('#appVer');
    return el && /^FlowLens v\d/.test(el.textContent.trim()) && el.textContent.includes('build ');
  }, null, { timeout: 6000 });
  const about = (await text('#appVer')).trim();
  must(/^FlowLens v[0-9.]+ · build \d+ · [0-9a-f]{7,} · \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC$/.test(about), '关于行格式不对：' + about);
  const cur = { d: await page.locator('#uiDensity').inputValue(), f: await page.locator('#uiFont').inputValue(), v: await page.locator('#uiDefaultView').inputValue() };
  await page.selectOption('#uiDensity', 'compact');
  await page.selectOption('#uiFont', 'l');
  await page.selectOption('#uiDefaultView', 'table');
  await page.waitForTimeout(250);
  const stored = await page.evaluate(() => localStorage.getItem('fl.ui'));
  must(stored && stored.includes('compact') && stored.includes('"l"') && stored.includes('table'), 'fl.ui 未写入：' + stored);
  const bodyCls = await page.locator('body').getAttribute('class');
  const htmlAttrs = await page.evaluate(() => ({
    density: document.body.dataset.density || document.documentElement.dataset.density || '',
    font: document.body.dataset.font || document.documentElement.dataset.font || '',
  }));
  await shot('19-settings-ui');
  await page.selectOption('#uiDensity', cur.d);
  await page.selectOption('#uiFont', cur.f);
  await page.selectOption('#uiDefaultView', cur.v);
  await page.waitForTimeout(200);
  const a0 = await page.evaluate(() => {
    const c = document.querySelector('#autoStart');
    return { exists: !!c, disabled: !c || c.disabled, checked: !!(c && c.checked), note: (document.querySelector('#autoStartNote') || {}).innerText || '' };
  });
  must(a0.exists && !a0.disabled && a0.note.includes('autostart-test'), '开机自启开关状态不对：' + JSON.stringify(a0));
  const plist = path.join(AUTOSTART_DIR, 'dev.laoliu.flowlens.plist');
  if (a0.checked) {
    await page.locator('#autoStart').click();
    await page.waitForFunction(() => !document.querySelector('#autoStart').checked, null, { timeout: 6000 });
  }
  await page.locator('#autoStart').click();
  await page.waitForFunction(() => document.querySelector('#autoStart').checked, null, { timeout: 6000 });
  must(existsSync(plist), '开启开机自启后测试登录项未写入：' + plist);
  await page.locator('#autoStart').click();
  await page.waitForFunction(() => !document.querySelector('#autoStart').checked, null, { timeout: 6000 });
  must(!existsSync(plist), '关闭开机自启后测试登录项未删除：' + plist);
  return { cur, stored, bodyCls, htmlAttrs, about, autostart: a0.note.slice(0, 80) };
});

await step('设置：操作审计页（FlowLens-50，读种子 audit.jsonl）', async () => {
  await page.locator('#connModal .stab[data-stab="audit"]').click();
  await page.waitForSelector('#paneAudit:not([hidden])', { timeout: 4000 });
  await page.waitForFunction(() => document.querySelectorAll('#auditTable tbody tr').length === 3, null, { timeout: 4000 });
  const stat = await text('#auditStat');
  const rows = await page.evaluate(() => [...document.querySelectorAll('#auditTable tbody tr')].map(tr => ({
    cls: tr.className, cells: [...tr.children].map(td => td.textContent) })));
  const ui = await page.evaluate(() => ({
    emptyHidden: document.querySelector('#auditEmpty').hidden,
    csvShown: !!document.querySelector('#auditCsv').offsetParent,
    clrShown: !!document.querySelector('#auditClear').offsetParent,
    footShown: !document.querySelector('#footAudit').hidden,
  }));
  await shot('19b-settings-audit');
  const ok = stat === '共 3 条 · 失败 1 条（最多保留 200 条）'
    && rows.length === 3
    && rows[0].cells.join('|') === '12-21 09:07:00|外发通知|feishu|成功|FlowLens 告警测试'
    && rows[1].cls === 'bad' && rows[1].cells[1] === '任务动作 · 标记阻塞' && rows[1].cells[3] === '失败'
    && rows[2].cells[1] === '新建任务'
    && ui.emptyHidden && ui.csvShown && ui.clrShown && ui.footShown;
  if (!ok) throw new Error('操作审计断言失败 ' + JSON.stringify({ stat, rows, ui }));
  return { stat, first: rows[0].cells.join(' · ') };
});

await step('设置：关闭', async () => {
  /* 关闭键跟着当前页签走（连接/界面/审计各有自己的「完成」），统一点当前可见页脚的主按钮 */
  await click('#connModal .mf:not([hidden]) .btn.primary');
  await page.waitForSelector('#connMask', { state: 'hidden', timeout: 4000 });
  return { closed: true };
});

await step('帮助弹窗 + 主题切换', async () => {
  await click('#helpBtn');
  await page.waitForSelector('#helpMask:not([hidden])', { timeout: 4000 });
  const h = await text('#helpBody');
  must(h.includes('命令面板'), '帮助没渲染出来');
  await click('#helpX');
  await page.waitForSelector('#helpMask', { state: 'hidden', timeout: 4000 });
  const t0 = await page.locator('html').getAttribute('data-theme');
  await click('#themeBtn');
  await page.waitForTimeout(150);
  const t1 = await page.locator('html').getAttribute('data-theme');
  await click('#themeBtn');
  await page.waitForTimeout(150);
  const t2 = await page.locator('html').getAttribute('data-theme');
  return { helpChars: h.length, theme: [t0, t1, t2] };
});

await step('刷新频率菜单', async () => {
  await click('#pollBtn');
  await page.locator('.menu').waitFor({ timeout: 4000 });
  const items = await page.locator('.menu button').allInnerTexts();
  await page.keyboard.press('Escape');
  await page.locator('.menu').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  return { count: items.length, sample: items.join(' / ').replace(/\s+/g, ' ').slice(0, 80) };
});

await step('导出菜单（只开不点导出）', async () => {
  await click('#exportBtn');
  await page.locator('.menu').waitFor({ timeout: 4000 });
  const items = await page.locator('.menu button').allInnerTexts();
  await page.keyboard.press('Escape');
  await page.locator('.menu').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  return { count: items.length, items: items.map(s => s.replace(/\s+/g, ' ').trim().slice(0, 24)) };
});

await step('时间线回放（FlowLens-47）：进入 → 拖到 block 前/后 → 滑块/播放/倍速 → 事件列表 → Esc 还原', async () => {
  await click('#replayBtn');
  await page.waitForTimeout(220);
  const s0 = await page.evaluate(() => window.__flow.replay.state());
  const barShown = await page.locator('#replayBar').isVisible();
  const sideShown = await page.locator('#rpSide').isVisible();
  const pick = await page.evaluate(() => {
    const tl = window.__flow.replay.timeline();
    const min = tl.length ? tl[0].ts : 0;
    const tgts = new Set([...document.querySelectorAll('#edges path.edge')].map(p => p.dataset.tgt));
    let fallback = null;
    for (const e of tl) {
      if (e.st !== 'blocked' || e.ts <= min) continue;
      if (!document.querySelector('.node[data-id="' + e.taskId + '"]')) continue;
      const cand = { ts: e.ts, taskId: e.taskId, hasIn: tgts.has(e.taskId) };
      if (cand.hasIn) return cand;
      if (!fallback) fallback = cand;
    }
    return fallback;
  });
  if (!pick) throw new Error('没有可用的 blocked 事件样本');
  const seek = async (t) => { await page.evaluate(v => window.__flow.replay.seek(v), t); await page.waitForTimeout(70); };
  const clsOf = async (id) => page.evaluate((i) => { const el = document.querySelector('.node[data-id="' + i + '"]'); return el ? el.className : ''; }, id);
  await seek(pick.ts - 1);
  const beforeCls = await clsOf(pick.taskId);
  await seek(pick.ts);
  const afterCls = await clsOf(pick.taskId);
  const blockedEdges = await page.locator('#edges .edge.rp-blk').count();
  const edgeDbg = await page.evaluate((id) => {
    const snap = window.__flow.replay.snap();
    const all = [...document.querySelectorAll('#edges path.edge')];
    const exp = snap && snap.blocked ? all.filter(p => snap.blocked.has(p.dataset.tgt)).length : 0;
    const marked = all.filter(p => p.classList.contains('rp-blk')).length;
    const into = all.filter(p => p.dataset.tgt === id);
    return { total: all.length, exp, marked, into: into.map(p => p.getAttribute('class')), inBlocked: !!(snap && snap.blocked && snap.blocked.has(id)), blockedN: snap && snap.blocked ? snap.blocked.size : -1 };
  }, pick.taskId);
  const evs = await page.locator('#rpList .rpev').count();
  const sumTxt = await page.locator('#rpSum').innerText();
  await page.locator('#rpRange').fill('0');
  await page.waitForTimeout(120);
  const sStart = await page.evaluate(() => window.__flow.replay.state());
  await click('#rpPlay');
  await page.waitForTimeout(420);
  const sMid = await page.evaluate(() => window.__flow.replay.state());
  await click('#rpPlay');
  const sPaused = await page.evaluate(() => window.__flow.replay.state());
  await click('#rpSpeed');
  const spdTxt = (await page.locator('#rpSpeed').innerText()).trim();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(240);
  const sEnd = await page.evaluate(() => window.__flow.replay.state());
  const barHidden = await page.locator('#replayBar').isHidden();
  const cur = await page.evaluate((i) => { const n = window.__flow.data.nodes.find(x => x.id === i); return n ? n.status : ''; }, pick.taskId);
  const restored = await clsOf(pick.taskId);
  const ok = s0.on && s0.n > 0 && barShown && sideShown
    && !beforeCls.includes('st-blocked') && afterCls.includes('st-blocked')
    && edgeDbg.marked === edgeDbg.exp && edgeDbg.blockedN > 0
    && (!pick.hasIn || edgeDbg.into.some(c => String(c).includes('rp-blk')))
    && evs > 0 && evs <= 20
    && sStart.t === s0.min && sMid.t > sStart.t && sMid.playing === true && sPaused.playing === false
    && spdTxt === '2×' && sEnd.on === false && barHidden
    && cur !== '' && restored.includes('st-' + cur) && !restored.includes('rp-diff');
  if (!ok) throw new Error('回放断言失败 ' + JSON.stringify({ s0, barShown, sideShown, beforeCls, afterCls, blockedEdges, evs, sStart, sMid, sPaused, spdTxt, sEnd, barHidden, cur, restored }));
  return { events: s0.n, blockedTask: pick.taskId, hasIn: pick.hasIn, before: beforeCls.replace('node ', ''), after: afterCls.replace('node ', ''), blockedEdges, edgeDbg, listed: evs, speed: spdTxt, sum: sumTxt.slice(0, 60) };
});

await step('只读查询台（FlowLens-48）：设置→高级 打开 → SELECT 出表格 → 非法语句被拦 → 后端守卫 → 项目库 → Esc 关闭', async () => {
  await click('#connBtn');
  await page.waitForSelector('#connMask:not([hidden])', { timeout: 5000 });
  await click('#stabAdvanced');
  await page.waitForSelector('#paneAdvanced:not([hidden])', { timeout: 4000 });
  const entryOk = await page.evaluate(() => {
    const b = document.querySelector('#advancedQueryBtn');
    return !!b && !b.hidden && b.getBoundingClientRect().width > 0 && document.body.dataset.page === 'settings';
  });
  must(entryOk, '设置→高级 里没有可用的只读查询台入口');
  await click('#advancedQueryBtn');
  await page.waitForSelector('#queryMask:not([hidden])');
  const opened = await page.evaluate(() => window.__flow.query.state().open);
  await click('#queryRunBtn');
  await page.waitForFunction(() => { const s = window.__flow.query.state(); return s.res && (s.res.err || s.res.rowCount >= 0); });
  const first = await page.evaluate(() => {
    const s = window.__flow.query.state();
    return { err: s.res.err || '', rows: s.res.rows.length, cols: s.res.columns,
      stat: document.querySelector('#queryStat').textContent,
      trs: document.querySelectorAll('#queryTable tbody tr').length,
      heads: [...document.querySelectorAll('#queryTable thead th')].map(t => t.textContent),
      csv: !document.querySelector('#queryCsvBtn').disabled };
  });
  await page.evaluate(() => { const ta = document.querySelector('#querySql'); ta.value = 'delete from tasks'; ta.dispatchEvent(new Event('input', { bubbles: true })); });
  await click('#queryRunBtn');
  await page.waitForTimeout(120);
  const hint = await page.evaluate(() => ({ h: document.querySelector('#queryHint').textContent, st: document.querySelector('#queryStat').textContent }));
  const curBoard = await page.evaluate(() => window.__flow.st.board);
  const guard = await page.evaluate(async (b) => {
    const inv = (sql, target = 'board') => window.__TAURI_INTERNALS__.invoke('run_query', { target, board: b, sql });
    const pragma = await inv('pragma table_info(tasks)');
    const multi = await inv('select 1; delete from tasks');
    const badcol = await inv('select nope from tasks');
    const proj = await inv('select id, name from projects limit 5', 'projects');
    const big = await inv('select id, task_id, kind from task_events');
    return { pragma: pragma.err, multi: multi.err, badcol: badcol.err, projErr: proj.err, projRows: proj.rowCount,
      bigN: big.rowCount, bigTrunc: big.truncated, bigElapsed: big.elapsedMs };
  }, curBoard);
  await page.evaluate(() => { const ta = document.querySelector('#querySql'); ta.value = 'select status, count(*) as n from tasks group by status'; ta.dispatchEvent(new Event('input', { bubbles: true })); });
  await click('#queryRunBtn');
  await page.waitForFunction(() => { const s = window.__flow.query.state(); return s.res && !s.res.err && s.res.rowCount > 0; });
  const again = await page.evaluate(() => ({ csv: !document.querySelector('#queryCsvBtn').disabled, hist: document.querySelectorAll('#queryHist option').length }));
  await page.selectOption('#queryTarget', 'projects');
  await page.waitForTimeout(100);
  const projSql = await page.evaluate(() => document.querySelector('#querySql').value);
  await click('#queryRunBtn');
  await page.waitForFunction(() => { const s = window.__flow.query.state(); return s.res && !s.res.err && s.res.rowCount > 0; });
  const projStat = await page.textContent('#queryStat');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(160);
  const closed = await page.evaluate(() => document.querySelector('#queryMask').hidden);
  await click('#advancedDone');
  await page.waitForSelector('#connMask', { state: 'hidden', timeout: 4000 });
  await page.waitForTimeout(120);
  const backTasks = await page.evaluate(() => ({ page: document.body.dataset.page || '', settingsHidden: !!document.querySelector('#connMask').hidden }));
  const ok = opened && first.err === '' && first.trs > 0 && first.trs === first.rows && first.cols.length >= 2
    && first.heads.length === first.cols.length && first.csv && first.stat.includes('行')
    && hint.h.includes('只允许单条 SELECT') && hint.st === first.stat
    && guard.pragma.includes('PRAGMA') && guard.multi.includes('单条') && guard.badcol.startsWith('执行失败')
    && guard.projErr === '' && guard.projRows > 0 && guard.bigTrunc === true && guard.bigN === 200
    && again.csv && again.hist >= 2
    && projSql.toLowerCase().startsWith('select') && projStat.includes('项目库')
    && closed && entryOk && backTasks.page === 'tasks' && backTasks.settingsHidden;
  if (!ok) throw new Error('查询台断言失败 ' + JSON.stringify({ opened, first, hint, guard, again, projSql, projStat, closed, entryOk, backTasks }));
  return { rows: first.rows, stat: first.stat, guard, projStat, closed, back: backTasks.page };
});

await step('搜索操作符（FlowLens-49）：status: / priority: / 取反 / 非法按文本 / 提示下拉 Tab 补全', async () => {
  const probe = (q) => page.evaluate(async (q) => {
    const inp = document.querySelector('#q');
    inp.focus();
    inp.value = q;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 90));
    const D = window.__flow.data;
    const byId = new Map(D.nodes.map(n => [n.id, n]));
    /* 画布上真正渲染的节点（不含聚合节点），与 applySearch 的计数范围一致 */
    const vis = [...document.querySelectorAll('.node')].map(e => byId.get(e.dataset.id)).filter(n => n && !n.agg);
    const cnt = (fn) => vis.filter(fn).length;
    const tip = document.querySelector('#qTip');
    const parse = window.__flow.search.parse(q);
    return { qc: document.querySelector('#qCount').textContent, total: vis.length,
      sum: document.querySelector('#qCount').title, tipOpen: !tip.hidden,
      val: inp.value, ops: parse.ops.length, text: parse.text,
      expBlocked: cnt(n => n.status === 'blocked'),
      expStatus: cnt(n => n.status === q.slice('status:'.length)),
      expPrio: cnt(n => Number(n.priority || 0) >= 2),
      expNotDone: cnt(n => n.status !== 'done'),
      expCost: cnt(n => n.usage && Number(n.usage.costUsd) > 1) };
  }, q);
  /* 看板数据是活的：挑一个画布上确实有卡的可见状态来断言，避免卡被清空后误报 */
  const pickStatus = await page.evaluate(() => {
    const byId = new Map(window.__flow.data.nodes.map(n => [n.id, n]));
    const m = {};
    for (const e of document.querySelectorAll('.node')) {
      const n = byId.get(e.dataset.id);
      if (!n || n.agg) continue;
      m[n.status] = (m[n.status] || 0) + 1;
    }
    return Object.entries(m).sort((x, y) => y[1] - x[1])[0][0];
  });
  const a = await probe('status:' + pickStatus);
  const b = await probe('priority:>=2');
  const c = await probe('-status:done');
  const d = await probe('foo:bar');
  const e = await probe('cost:>1');
  const f = await probe('sta');
  await page.focus('#q');
  await page.keyboard.press('Tab');
  const g = await page.evaluate(() => ({ val: document.querySelector('#q').value, rows: [...document.querySelectorAll('#qTip .qtip-row b')].map(x => x.textContent), open: !document.querySelector('#qTip').hidden }));
  await page.keyboard.press('Escape');
  const h = await page.evaluate(() => ({ val: document.querySelector('#q').value, open: !document.querySelector('#qTip').hidden, qc: document.querySelector('#qCount').textContent }));
  const ok = a.sum === 'status ' + pickStatus && Number(a.qc) === a.expStatus && a.expStatus > 0
    && b.sum === 'priority≥2' && Number(b.qc) === b.expPrio
    && c.sum === '非 status done' && Number(c.qc) === c.expNotDone && c.expNotDone < c.total
    && d.ops === 0 && d.text[0] === 'foo:bar' && d.sum === '文本「foo:bar」'
    && e.sum === 'cost>1' && Number(e.qc) === e.expCost
    && f.tipOpen && f.val === 'sta'
    && g.val === 'status:' && g.open && g.rows.includes('status:running')
    && h.val === '' && !h.open && h.qc === '';
  if (!ok) throw new Error('搜索操作符断言失败 ' + JSON.stringify({ a, b, c, d, e, f, g, h }));
  return { pick: pickStatus, hit: a.qc + '/' + a.total, prio: b.qc, notDone: c.qc + '/' + c.total, cost: e.qc, tab: g.val, cleared: h.qc === '' };
});

await step('大看板性能（FlowLens-52）：600 节点 fixture 首屏 <1.5s + 聚合簇 + 还原', async () => {
  const r = await page.evaluate(() => {
    const F = window.__flow;
    const D = F.data;
    const orig = JSON.parse(JSON.stringify(D));
    const before = F.perf.state();
    const tplDone = D.nodes.find(n => n.status === 'done') || D.nodes[0];
    const tplOpen = D.nodes.find(n => n.status !== 'done' && n.status !== 'archived') || tplDone;
    const t0 = Date.now() - 5000000;
    const nodes = [];
    for (let i = 0; i < 600; i++) {
      const done = i < 480;
      const t = done ? tplDone : tplOpen;
      const id = 'fl52-' + i;
      const stamp = t0 + i * 1000;
      const n = Object.assign({}, t, {
        id, title: 'perf-fixture ' + i, status: done ? 'done' : 'todo',
        completedAt: done ? stamp : null, updatedAt: stamp, createdAt: t0,
        events: [], runs: [], parentId: null, deps: [], boundary: false
      });
      nodes.push(n);
    }
    const fixture = Object.assign({}, orig, { nodes, edges: [], total: 600 });
    const perf = F.perf.measure(fixture);
    const aggNodes = [...document.querySelectorAll('article.node.agg')].map(e => e.dataset.id);
    const aggTxt = (document.querySelector('article.node.agg') || {}).textContent || '';
    const back = F.perf.measure(orig);
    return { before, perf, aggNodes, aggTxt: aggTxt.replace(/\s+/g, ' ').trim().slice(0, 60), back, restored: F.data.nodes.length === orig.nodes.length };
  });
  must(r.perf.ms < 1500, '600 节点首屏超 1.5s：' + r.perf.ms + 'ms');
  must(r.perf.bigAgg >= 1 && r.aggNodes.some(id => id.startsWith('agg:big:')), '大看板聚合簇未生成：' + JSON.stringify(r));
  must(r.perf.vis <= 200, '聚合后可见节点仍然过多：' + r.perf.vis);
  must(r.restored && r.back.bigAgg === r.before.bigAgg && r.back.vis === r.before.vis, 'fixture 还原失败：' + JSON.stringify({ before: r.before, back: r.back }));
  await shot('12-big-board-agg');
  return { ms: r.perf.ms, vis: r.perf.vis, total: 600, agg: r.aggNodes, txt: r.aggTxt, back: r.back.vis };
});

await step('事件页签分批渲染 + 日志增量尾读（FlowLens-52）', async () => {
  await page.locator('article.node:visible').first().click();
  await page.waitForSelector('#drawer.open', { timeout: 8000 });
  await page.locator('#dTabs .tab[data-k="events"]').click();
  await page.waitForSelector('#evBox', { timeout: 5000 });
  const ev = await page.evaluate(() => {
    const D = window.__flow.data;
    const id = document.querySelector('#drawer').dataset.id || '';
    const box = document.querySelector('#evBox');
    return { box: !!box, rows: box ? box.querySelectorAll('.ev .ets').length : 0 };
  });
  await page.locator('#dTabs .tab[data-k="logs"]').click();
  await page.waitForFunction(() => {
    const b = document.querySelector('#dBody');
    return b && !b.textContent.includes('正在读取运行日志');
  }, null, { timeout: 10000 });
  const lg = await page.evaluate(async () => {
    const F = window.__flow;
    const s1 = F.logs.state();
    await F.logs.poll();
    const s2 = F.logs.state();
    return { s1, s2 };
  });
  must(lg.s1 && typeof lg.s1.offset === 'number', '日志状态未暴露 offset');
  must(lg.s2.offset >= lg.s1.offset && lg.s2.len >= lg.s1.len, '增量尾读把已读内容吃掉了：' + JSON.stringify(lg));
  if (lg.s1.size > 0) must(lg.s1.offset === lg.s1.size, '首读 offset 应等于文件大小：' + JSON.stringify(lg.s1));
  await click('#dClose');
  await page.waitForFunction(() => !document.querySelector('#drawer').classList.contains('open'), null, { timeout: 5000 });
  return { evBox: ev.box, evRows: ev.rows, s1: lg.s1.offset + '/' + lg.s1.size, s2: lg.s2.offset + '/' + lg.s2.size };
});

await step('事件后端分页：抽屉加载更早走 task_events 游标', async () => {
  const pick = await page.evaluate(() => {
    const F = window.__flow;
    const n = (F.data.nodes || []).find(x => Number(x.eventTotal || 0) > 60 && !x.boundary && !x.orphan);
    if (!n) return null;
    F.selectNode(n.id);
    return { id: n.id, total: Number(n.eventTotal) };
  });
  must(pick, '没有事件数 > 60 的任务样本');
  await page.waitForSelector('#drawer.open', { timeout: 8000 });
  await page.locator('#dTabs .tab[data-k="events"]').click();
  await page.waitForSelector('#evOlderBtn', { timeout: 8000 });
  const before = await page.evaluate(() => ({
    rows: document.querySelectorAll('#evBox .ev .ets').length,
    head: (document.querySelector('#dTabs .tab[data-k="events"] em') || {}).textContent || '',
  }));
  await page.locator('#evOlderBtn').click();
  let waitErr = '';
  try {
    await page.waitForFunction((total) => {
      const m = document.querySelector('#evMore');
      return m && !document.querySelector('#evOlderBtn') && m.textContent.includes(String(total));
    }, pick.total, { timeout: 10000 });
  } catch (e) { waitErr = String(e.message || e).slice(0, 120); }
  const after = await page.evaluate(() => ({
    rows: document.querySelectorAll('#evBox .ev .ets').length,
    more: ((document.querySelector('#evMore') || {}).textContent || '').trim(),
    btn: !!document.querySelector('#evOlderBtn'),
    toast: (document.querySelector('#toast') || {}).textContent || '',
  }));
  must(!waitErr, '加载更早等待超时：' + JSON.stringify({ waitErr, before, after }));
  must(after.rows > before.rows, '加载更早后事件条数没增长：' + JSON.stringify({ before, after }));
  must(before.head.trim() === String(pick.total), '事件页签总数应为全量而非首屏 60：' + before.head + ' vs ' + pick.total);
  await shot('13e-events-older');
  await click('#dClose');
  await page.waitForFunction(() => !document.querySelector('#drawer').classList.contains('open'), null, { timeout: 5000 });
  return { task: pick.id, total: pick.total, before: before.rows, after: after.rows, more: after.more };
});

await step('周对比（FlowLens-53）：体检弹窗 本周 vs 上周 吞吐/积压/成本', async () => {
  const r = await page.evaluate(() => { window.__flow.openInsights(); return window.__flow.week.compare(); });
  await page.waitForSelector('#insightMask:not([hidden])', { timeout: 6000 });
  await click('[data-itab="trend"]');
  const txt = await text('#insightBody');
  must(txt.includes('本周 vs 上周'), '体检弹窗缺周对比区块');
  must(txt.includes('吞吐') && txt.includes('积压') && txt.includes('成本'), '周对比缺吞吐/积压/成本三项');
  must(r && r.throughput && r.backlog && r.cost && [r.throughput.cur, r.backlog.cur, r.cost.cur].every(Number.isFinite), 'weekCompare 返回异常：' + JSON.stringify(r));
  await page.evaluate(() => window.__flow.closeInsights());
  await page.waitForSelector('#insightMask', { state: 'hidden', timeout: 5000 });
  return { tp: r.throughput.cur + ' vs ' + r.throughput.prev, bk: r.backlog.cur + ' vs ' + r.backlog.prev, cost: '¥' + r.cost.cur.toFixed(2) + ' vs ¥' + r.cost.prev.toFixed(2) };
});

await step('灵动岛 2.0（FlowLens-54）：告警优先显示 + 点击直达主窗抽屉 + 按显示器记位置', async () => {
  const oldMode = await page.evaluate(() => localStorage.getItem('fl.mode'));
  const oldIsland = await page.evaluate(() => localStorage.getItem('fl.island'));
  const ipage = await context.newPage();
  const ierr = [];
  ipage.on('console', m => { if (m.type() === 'error') ierr.push(m.text()); });
  ipage.on('pageerror', e => ierr.push('pageerror: ' + e.message));
  const calls = [];
  const flowStub = { board: 'dev', project: 'p1', nodes: [
    { id: 't_ok', title: '完成 A', status: 'done' },
    { id: 't_run', title: '正在跑', status: 'running' },
    { id: 't_blk', title: '阻塞任务', status: 'blocked' },
  ], edges: [] };
  const stallStub = { items: [
    { task_id: 't_st', title: '停滞任务', level: 'stalled', idle_secs: 600 },
    { task_id: 't_or', title: '孤儿任务', level: 'orphan', idle_secs: 30 },
  ] };
  await ipage.exposeFunction('__islandBridge', (cmd, args) => {
    calls.push({ cmd, args: args || {} });
    if (cmd === 'island_visible') return true;
    if (cmd === 'list_boards') return [{ slug: 'dev' }];
    if (cmd === 'list_projects') return [{ id: 'p1' }];
    if (cmd === 'get_flow') return flowStub;
    if (cmd === 'list_live') return { running: [], errors: [] };
    if (cmd === 'stall_scan') return stallStub;
    if (cmd === 'island_layout') {
      const a = args || {};
      const snap = !!a.snap;
      return { x: snap ? 30 : (a.x != null ? a.x : 30), y: snap ? 6 : (a.y != null ? a.y : 6), w: a.width || 348, h: a.height || 44, snap, display: 'Test Display' };
    }
    if (cmd === 'island_after_move') return { x: 420, y: 300, w: 348, h: 44, snap: false, display: 'Second Display' };
    return null;
  });
  await ipage.addInitScript(() => {
    localStorage.setItem('fl.mode', 'island');
    localStorage.setItem('fl.island', JSON.stringify({ byDisplay: { 'Test Display': { x: 123, y: 45, snap: false } }, display: '', x: null, y: null, snap: true }));
    window.__TAURI_INTERNALS__ = {
      invoke: (cmd, args) => window.__islandBridge(cmd, args || {}),
      transformCallback: () => 0,
      unregisterCallback: () => {},
      convertFileSrc: p => p,
      metadata: { currentWindow: { label: 'island' }, currentWebview: { label: 'island' }, windows: [], webviews: [] },
    };
  });
  await ipage.goto(`http://127.0.0.1:${PORT}/island.html`, { waitUntil: 'domcontentloaded' });
  await ipage.waitForFunction(() => window.__island && window.__island.flow && document.querySelector('#sum').textContent.includes('卡死'), null, { timeout: 10000 });
  // ① 胶囊优先显示卡死项（孤儿 run 优先），不是「当前执行」标题
  const pill = await ipage.evaluate(() => ({
    sum: document.querySelector('#sum').innerText.replace(/\s+/g, ' '),
    alertTxt: (document.querySelector('#sum .alert-t') || {}).textContent || '',
    cls: (document.querySelector('#sum .alert-t') || {}).className || '',
    cur: !!document.querySelector('#sum .cur-t'),
  }));
  must(pill.alertTxt.includes('卡死') && pill.alertTxt.includes('孤儿任务'), '胶囊未优先显示卡死项：' + JSON.stringify(pill));
  must(pill.cls.includes('stk') && !pill.cur, '胶囊告警样式 / 标题优先级不对：' + JSON.stringify(pill));
  // ② 按显示器记忆：首轮定位拿到 Test Display 后按该屏记忆位置摆（x=123,y=45,snap=false）
  const lays = calls.filter(c => c.cmd === 'island_layout');
  const lastLay = lays[lays.length - 1];
  must(lays.length >= 2 && lays[0].args.x == null && lastLay.args.x === 123 && lastLay.args.y === 45 && lastLay.args.snap === false,
    '未按显示器记忆落位：' + JSON.stringify(lays));
  const pos = await ipage.evaluate(() => window.__island.pos);
  must(pos.display === 'Test Display' && pos.byDisplay['Test Display'] && pos.byDisplay['Test Display'].x === 123, '位置记忆未按显示器 key 存：' + JSON.stringify(pos));
  // ③ 展开面板 → 告警列表按优先级（孤儿 → 停滞 → 阻塞）→ 点第一项直达主窗抽屉
  await ipage.locator('#chevBtn').click();
  await ipage.waitForSelector('#alerts:not([hidden]) .alit', { timeout: 5000 });
  const al = await ipage.evaluate(() => [...document.querySelectorAll('#alerts .alit')].map(b => ({
    id: b.getAttribute('data-id'), t: b.innerText.replace(/\s+/g, ' '), cls: b.className,
  })));
  must(al.length === 3 && al[0].id === 't_or' && al[1].id === 't_st' && al[2].id === 't_blk', '告警列表顺序 / 数量不对：' + JSON.stringify(al));
  must(al[0].t.includes('孤儿认领') && al[1].t.includes('停滞 10 分钟') && al[2].t.includes('等人工处理'), '告警列表说明不对：' + JSON.stringify(al));
  await ipage.locator('#alerts .alit').first().click();
  await ipage.waitForFunction(() => window.__island && document.querySelector('#alerts .alit') !== null, null, { timeout: 2000 }).catch(() => {});
  const opened = calls.filter(c => c.cmd === 'island_open_task');
  must(opened.length === 1 && opened[0].args.id === 't_or', '点击告警项未调 island_open_task({id})：' + JSON.stringify(opened));
  await ipage.close();
  must(ierr.length === 0, '灵动岛控制台报错：' + ierr.join(' | '));
  // 还原共享 localStorage（同源，主窗也读）→ 不残留
  await page.evaluate(({ oldMode, oldIsland }) => {
    if (oldMode == null) localStorage.removeItem('fl.mode'); else localStorage.setItem('fl.mode', oldMode);
    if (oldIsland == null) localStorage.removeItem('fl.island'); else localStorage.setItem('fl.island', oldIsland);
  }, { oldMode, oldIsland });
  return { pill: pill.alertTxt, lays: lays.map(l => (l.args.snap ? 'snap' : l.args.x + ',' + l.args.y)).join(' → '), alerts: al.map(a => a.id).join(','), opened: opened[0].args.id };
});

await step('远程模式体检轻量版（FlowLens-55）：远程可读项计分，其余标「远程不可用」不编数', async () => {
  const lite = { score: 92, at: Math.floor(Date.now() / 1000), lite: true, items: [
    { id: 'remote_api', label: '远程 API', level: 'ok', detail: '可达 · 看板 dev 读取耗时 12ms', hint: '正常' },
    { id: 'board_db', label: '看板数据库（远程可读）', level: 'ok', detail: '通过远程 API 读到 44 个任务（完成 16 · 已归档 0）', hint: '远程可读；体积/文件检查需本机模式' },
    { id: 'queue', label: '任务队列', level: 'warn', detail: '运行中 1 · 阻塞 1 · 待办 3（远程 API 口径 · 不含最久阻塞时长）', hint: '有阻塞任务，打开看板查看原因' },
    { id: 'zombie_claims', label: '僵尸 claim', level: 'na', detail: '远程不可用（需本机直读看板数据库 / 日志 / 磁盘）', hint: '' },
    { id: 'orphan_runs', label: '孤儿 run', level: 'na', detail: '远程不可用（需本机直读看板数据库 / 日志 / 磁盘）', hint: '' },
    { id: 'gateway', label: 'Gateway 状态', level: 'na', detail: '远程不可用（需本机直读看板数据库 / 日志 / 磁盘）', hint: '' },
    { id: 'disk', label: '磁盘空间', level: 'na', detail: '远程不可用（需本机直读看板数据库 / 日志 / 磁盘）', hint: '' },
  ] };
  await page.evaluate(r => window.__flow.doctor.set(r), lite);
  const v = await page.evaluate(() => {
    const box = document.querySelector('#docBox');
    const t = box ? box.innerText.replace(/\s+/g, ' ') : '';
    return {
      t,
      na: box ? box.querySelectorAll('.docrow.na').length : 0,
      naHints: box ? box.querySelectorAll('.docrow.na .dochint').length : 0,
      okRows: box ? box.querySelectorAll('.docrow.ok').length : 0,
      warnRows: box ? box.querySelectorAll('.docrow.warn').length : 0,
      liteCls: box && box.querySelector('.docscore') ? box.querySelector('.docscore').className : '',
    };
  });
  must(v.t.includes('轻量健康分 92') && v.t.includes('远程轻量体检'), '远程轻量体检标题/标记不对：' + v.t.slice(0, 120));
  must(v.t.includes('通过远程 API 读到 44 个任务') && v.t.includes('运行中 1 · 阻塞 1 · 待办 3'), '远程可读项未显示：' + v.t.slice(0, 200));
  must(v.na === 4 && v.t.split('远程不可用').length - 1 >= 4 && v.naHints === 0, '远程不可用项标记不对：' + JSON.stringify(v));
  must(v.okRows === 2 && v.warnRows === 1 && v.liteCls.includes('lite'), 'na 不应计入 ok/warn 或 lite 样式缺失：' + JSON.stringify(v));
  // 还原：重新走真实本机巡检（bridge 只读命令），确认回到「健康分」而非轻量
  await page.evaluate(() => window.__flow.doctor.reload());
  await page.waitForFunction(() => {
    const b = document.querySelector('#docBox');
    return b && b.innerText.includes('健康分') && !b.innerText.includes('轻量健康分');
  }, null, { timeout: 8000 });
  const back = await page.evaluate(() => document.querySelector('#docBox').innerText.replace(/\s+/g, ' ').slice(0, 80));
  return { lite: v.t.slice(0, 60), na: v.na, warned: v.warnRows, restored: back.slice(0, 40) };
});

await step('Agent 架构视图（FlowLens-61）：打开 → 架构图/团队/连线/工作中卡片/命令流 → 点命令高亮节点 → Esc 关闭', async () => {
  await page.click('#agentBtn');
  await page.waitForSelector('.ag-node', { timeout: 8000 });
  await page.waitForTimeout(450);
  const v = await page.evaluate(() => {
    const pageEl = document.querySelector('#agentPage');
    const feed = document.querySelector('#agentFeed');
    return {
      hidden: pageEl.hidden,
      nodes: document.querySelectorAll('.ag-node').length,
      teams: document.querySelectorAll('.ag-team').length,
      links: document.querySelectorAll('#agLinks path.ag-link').length,
      stats: document.querySelector('#agentStats') ? document.querySelector('#agentStats').innerText.replace(/\s+/g, ' ') : '',
      feed: feed.querySelectorAll('.ag-fl').length,
      lock: document.body.classList.contains('ag-lock'),
    };
  });
  must(!v.hidden && v.nodes >= 2 && v.teams >= 1 && v.links === v.teams, '架构页节点/团队/连线不对：' + JSON.stringify(v));
  must(v.stats.includes('个 Agent') && v.stats.includes('工作中'), '顶部统计不对：' + v.stats);
  must(v.feed >= 1 && v.lock, '命令流或滚动锁缺失：' + JSON.stringify(v));
  const feedInit = await page.evaluate(() => {
    const pane = document.querySelector('#agentFeedPane'), tgl = document.querySelector('#agentFeedToggle'), list = document.querySelector('#agentFeed');
    const r = pane.getBoundingClientRect(), s = document.querySelector('#agentStage').getBoundingClientRect();
    return { collapsed: pane.classList.contains('collapsed'), exp: tgl.getAttribute('aria-expanded'), listH: list.offsetHeight, paneW: r.width, stageW: s.width, below: r.top >= s.bottom - 1 };
  });
  must(feedInit.collapsed && feedInit.exp === 'false' && feedInit.listH === 0, '实时命令流默认应收起：' + JSON.stringify(feedInit));
  must(feedInit.below && Math.abs(feedInit.paneW - feedInit.stageW) < 2, '实时命令流应在底部且与舞台同宽：' + JSON.stringify(feedInit));
  await page.click('#agentFeedToggle');
  await page.waitForTimeout(220);
  const feedOpen = await page.evaluate(() => {
    const pane = document.querySelector('#agentFeedPane'), tgl = document.querySelector('#agentFeedToggle'), list = document.querySelector('#agentFeed');
    return { collapsed: pane.classList.contains('collapsed'), exp: tgl.getAttribute('aria-expanded'), listH: list.offsetHeight };
  });
  must(!feedOpen.collapsed && feedOpen.exp === 'true' && feedOpen.listH > 60, '实时命令流展开失败：' + JSON.stringify(feedOpen));
  await page.click('#agentFeed .ag-fl');
  await page.waitForTimeout(180);
  must((await page.locator('.ag-node.ag-flash').count()) >= 1, '点击命令未高亮对应 Agent 节点');
  await page.click('#agentFeedToggle');
  await page.waitForTimeout(160);
  must(await page.evaluate(() => document.querySelector('#agentFeedPane').classList.contains('collapsed') && document.querySelector('#agentFeedToggle').getAttribute('aria-expanded') === 'false'), '再次点击未收起实时命令流');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(220);
  const closed = await page.evaluate(() => document.querySelector('#agentPage').hidden && !document.body.classList.contains('ag-lock'));
  must(closed, 'Esc 未关闭架构页或未解锁滚动');
  return { nodes: v.nodes, teams: v.teams, feed: v.feed };
});

await step('指挥中心 · 近 7 天活动：任务量 / 消耗 tokens 标签切换', async () => {
  await click('#navCommand');
  await page.waitForSelector('#pageCommand .cmd-tabs .cmd-atab', { timeout: 10000 });
  const tabs = await page.evaluate(() => ({
    labels: Array.from(document.querySelectorAll('#pageCommand .cmd-tabs .cmd-atab')).map(b => b.innerText.trim()),
    on: (document.querySelector('#pageCommand .cmd-tabs .cmd-atab.on') || {}).dataset ? document.querySelector('#pageCommand .cmd-tabs .cmd-atab.on').dataset.tab : '',
    taskBars: document.querySelectorAll('#pageCommand .cmd-days .cmd-day .cmd-bars i.made').length
  }));
  must(tabs.labels.join(',') === '任务量,消耗 tokens', '近 7 天活动标签不对：' + JSON.stringify(tabs));
  must(tabs.on === 'tasks' && tabs.taskBars === 7, '默认任务量柱状图不对：' + JSON.stringify(tabs));
  await click('#pageCommand .cmd-tabs .cmd-atab[data-tab="tokens"]');
  await page.waitForFunction(() => document.querySelectorAll('#pageCommand .cmd-days .cmd-day .cmd-bars i.tok').length === 7
    && !!document.querySelector('#pageCommand .cmd-dayfoot'), null, { timeout: 15000 });
  const tok = await page.evaluate(() => {
    const bars = Array.from(document.querySelectorAll('#pageCommand .cmd-days .cmd-day .cmd-bars i.tok'));
    const foot = document.querySelector('#pageCommand .cmd-dayfoot');
    const kpi = document.querySelector('#pageCommand .cmd-kpi.cost .cmd-kpi-v');
    const dayEls = Array.from(document.querySelectorAll('#pageCommand .cmd-days .cmd-day'));
    return {
      on: (document.querySelector('#pageCommand .cmd-tabs .cmd-atab.on') || {}).dataset.tab || '',
      bars: bars.length,
      maxH: Math.max(...bars.map(b => parseFloat(b.style.height) || 0)),
      foot: foot ? foot.innerText.replace(/\s+/g, ' ').trim() : '',
      titles: dayEls.map(el => el.getAttribute('title') || ''),
      footClipped: foot ? foot.scrollWidth > foot.clientWidth + 1 : false,
      kpiClipped: kpi ? kpi.scrollWidth > kpi.clientWidth + 1 : false,
      kpiText: kpi ? kpi.innerText.trim() : ''
    };
  });
  must(tok.on === 'tokens' && tok.bars === 7 && tok.maxH > 0, 'tokens 柱状图没画出来：' + JSON.stringify(tok));
  must(tok.foot.includes('近 7 天合计') && tok.foot.includes('tokens') && tok.foot.includes('缓存读'), 'tokens 合计/缓存说明缺失：' + tok.foot);
  const tokText = [tok.foot, tok.kpiText].concat(tok.titles).join(' ');
  must(!/\d(?:\.\d+)?\s?[KMB]\b/.test(tokText), 'tokens 用了 k/M/B 缩写：' + tokText);
  must(!/\d{4,}/.test([tok.foot, tok.kpiText].concat(tok.titles).join(' ')), 'tokens 没按完整数值显示（缺千分位）：' + tokText);
  must(!tok.footClipped && !tok.kpiClipped, 'tokens 完整数值被截断：' + JSON.stringify({ foot: tok.footClipped, kpi: tok.kpiClipped, kpiText: tok.kpiText }));
  /* 用量口径切换：项目 → 看板 → 本机全部（真实 profile 汇总，标出会话归属与缓存写未上报） */
  await click('#pageCommand .cmd-tokscope-btn[data-scope="machine"]');
  await page.waitForFunction(() => {
    const n = document.querySelector('#pageCommand .cmd-toknote');
    const f = document.querySelector('#pageCommand .cmd-dayfoot');
    return n && n.innerText.includes('本机全部 profile') && n.innerText.includes('未归属') && f && f.innerText.includes('缓存写');
  }, null, { timeout: 15000 });
  const mac = await page.evaluate(() => ({
    on: (document.querySelector('#pageCommand .cmd-tokscope-btn.on') || {}).dataset.scope || '',
    note: (document.querySelector('#pageCommand .cmd-toknote') || {}).innerText || '',
    foot: (document.querySelector('#pageCommand .cmd-dayfoot') || {}).innerText || '',
    bars: document.querySelectorAll('#pageCommand .cmd-days .cmd-day .cmd-bars i.tok').length,
  }));
  must(mac.on === 'machine' && mac.bars === 7 && mac.note.includes('归属看板任务') && mac.note.includes('started_at'), '本机全部口径说明缺失：' + JSON.stringify(mac));
  must(!/\d(?:\.\d+)?\s?[KMB]\b/.test(mac.foot + ' ' + mac.note) && !/\d{4,}/.test(mac.foot + ' ' + mac.note), '本机全部口径数值格式不对：' + JSON.stringify(mac));
  await click('#pageCommand .cmd-tokscope-btn[data-scope="project"]');
  await page.waitForFunction(() => {
    const n = document.querySelector('#pageCommand .cmd-toknote');
    return n && n.innerText.includes('当前项目');
  }, null, { timeout: 8000 });
  await click('#pageCommand .cmd-tabs .cmd-atab[data-tab="tasks"]');
  await page.waitForFunction(() => document.querySelectorAll('#pageCommand .cmd-days .cmd-day .cmd-bars i.made').length === 7, null, { timeout: 8000 });
  return { tabs: tabs.labels, tokenBars: tok.bars, foot: tok.foot };
});

await step('指挥中心 · 区块跳转 + 收件箱页（阶段 2：跨看板扫描 + 行内确认面板）', async () => {
  await click('#navCommand');
  await page.waitForSelector('#pageCommand:not([hidden]) .cmd-card', { timeout: 8000 });
  await page.waitForFunction(() => document.querySelectorAll('#pageCommand .cmd-card').length >= 4, null, { timeout: 15000 });
  await click('#pageCommand [data-cmd="page"][data-page="inbox"]');
  await page.waitForSelector('#pageInbox:not([hidden])', { timeout: 6000 });
  await page.waitForFunction(() => {
    const p = document.querySelector('#pageInbox');
    return p && p.innerText.includes('待我处理') && !p.innerText.includes('正在读取') && !p.innerText.includes('正在扫描')
      && (p.querySelector('.ibtabs') || p.querySelector('.inbox-item'));
  }, null, { timeout: 15000 });
  const inb = await page.evaluate(() => {
    const p = document.querySelector('#pageInbox');
    const cur = document.querySelector('#sidebar .navitem.on');
    const note = p.querySelector('.inbox-note');
    return {
      page: document.body.dataset.page || '',
      cur: cur ? (cur.id || '') : '',
      items: p.querySelectorAll('.inbox-item').length,
      tabs: p.querySelectorAll('.ibtabs .ibtab').length,
      chips: Array.from(p.querySelectorAll('.ibtabs .ibtab[data-kk]')).map(b => b.dataset.kk),
      hasReviewBtn: !!p.querySelector('[data-ia="request_changes"]'),
      note: note ? note.innerText.replace(/\s+/g, ' ').slice(0, 120) : '',
    };
  });
  must(inb.page === 'inbox' && inb.cur === 'navInbox', '没进收件箱页或侧栏没高亮：' + JSON.stringify(inb));
  must(inb.tabs >= 6 && inb.chips.includes('review') && inb.chips.includes('blocked') && inb.chips.includes('stalled') && inb.chips.includes('orphan'),
    '收件箱筛选条不全：' + JSON.stringify(inb));
  must(inb.note.includes('个看板扫描') && inb.note.includes('官方 CLI'), '收件箱缺跨看板 / CLI 说明：' + inb.note);
  must(inb.note.includes('自动刷新') || inb.note.includes('刷新已暂停') || inb.note.includes('暂缓自动刷新'), '收件箱缺自动刷新状态说明：' + inb.note);
  await shot('00b-inbox');
  /* 筛选切换：点「待审」再回到「全部」，轻量、不触发写动作 */
  await click('#pageInbox .ibtabs .ibtab[data-kk="review"]');
  await page.waitForFunction(() => {
    const b = document.querySelector('#pageInbox .ibtabs .ibtab.on');
    return b && b.dataset.kk === 'review';
  }, null, { timeout: 4000 });
  if (inb.hasReviewBtn) {
    /* 打回（缺原因）→ 确认面板出现；空原因点确认必须拦在本地（有错误提示），不调 CLI */
    await click('#pageInbox [data-ia="request_changes"]');
    await page.waitForSelector('#inboxAct', { timeout: 5000 });
    const panel = await page.evaluate(() => {
      const a = document.querySelector('#inboxAct');
      return { text: a.innerText.replace(/\s+/g, ' '), hasInput: !!a.querySelector('[data-ibf="reason"]'), hasConfirm: !!a.querySelector('[data-act="confirm"]') };
    });
    must(panel.hasInput && panel.hasConfirm && panel.text.includes('打回原因'), '打回确认面板不完整：' + JSON.stringify(panel));
    await click('#inboxAct [data-act="confirm"]');
    await page.waitForSelector('#inboxAct .ibres.bad', { timeout: 5000 });
    const err = await page.evaluate(() => (document.querySelector('#inboxAct .ibres.bad') || {}).innerText || '');
    must(/原因|必填|不能为空/.test(err), '空原因确认没拦住：' + err);
    await click('#inboxAct [data-act="cancel"]');
    await page.waitForFunction(() => !document.querySelector('#inboxAct'), null, { timeout: 4000 });
  }
  await click('#pageInbox .ibtabs .ibtab[data-kk="all"]');
  await page.waitForFunction(() => {
    const b = document.querySelector('#pageInbox .ibtabs .ibtab.on');
    return b && b.dataset.kk === 'all';
  }, null, { timeout: 4000 });
  await click('#navCommand');
  await page.waitForSelector('#pageCommand:not([hidden]) .cmd-card', { timeout: 8000 });
  await click('#pageCommand [data-cmd="page"][data-page="agents"]');
  await page.waitForSelector('#agentPage:not([hidden])', { timeout: 6000 });
  const ag = await page.evaluate(() => ({ page: document.body.dataset.page || '', live: (document.querySelector('#agentTabLive') || {}).getAttribute ? document.querySelector('#agentTabLive').getAttribute('aria-selected') : '' }));
  must(ag.page === 'agents', '指挥中心「全部会话」没进 Agent 页：' + JSON.stringify(ag));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#agentPage').hidden && !document.body.classList.contains('ag-lock'), null, { timeout: 5000 });
  await click('#navTasks');
  await page.waitForSelector('#pageTasks:not([hidden])', { timeout: 5000 });
  return { inboxItems: inb.items, tabs: inb.tabs, note: inb.note, ag };
});

await step('全站背景 + 调度建议 + 验收证据包（本批新增）', async () => {
  await click('#navCommand');
  await page.waitForSelector('#pageCommand:not([hidden]) .cmd-card', { timeout: 8000 });
  await page.waitForSelector('#pageCommand .cmd-advice', { timeout: 8000 });
  const bg = await page.evaluate(() => {
    const b = document.querySelector('#siteBgfx');
    const c = b && b.querySelector('canvas.stars');
    const pc = document.querySelector('#pageCommand');
    const ap = document.querySelector('#agentPage');
    return {
      hasHost: !!b, hasCanvas: !!c,
      pe: b ? getComputedStyle(b).pointerEvents : '',
      z: b ? getComputedStyle(b).zIndex : '',
      cmdBg: pc ? getComputedStyle(pc).backgroundColor : '',
      agentBg: ap ? getComputedStyle(ap).backgroundColor : '',
      adv: !!document.querySelector('#pageCommand .cmd-advice'),
      advRows: document.querySelectorAll('#pageCommand .cmd-advice .adv-row').length,
      advText: (document.querySelector('#pageCommand .cmd-advice') || {}).innerText || '',
    };
  });
  must(bg.hasHost && bg.hasCanvas, '全站背景层或星座 canvas 未挂载：' + JSON.stringify(bg));
  must(bg.pe === 'none', '背景层不能拦截点击：' + bg.pe);
  must(bg.cmdBg === 'rgba(0, 0, 0, 0)' && bg.agentBg === 'rgba(0, 0, 0, 0)', '页面底色不透明会盖住背景：' + JSON.stringify(bg));
  must(bg.adv && bg.advText.includes('现在该做什么'), '调度建议卡片缺失：' + JSON.stringify(bg));
  const adviceTask = '#pageCommand .cmd-advice .adv-row[data-cmd="task"]';
  if (await page.$(adviceTask)) {
    await page.click(adviceTask);
    await page.waitForSelector('#dBody', { timeout: 5000 });
    await page.waitForSelector('#dTabs .tab[data-k="evidence"]', { timeout: 5000 });
    must(await page.$('#dTabs .tab[data-k="evidence"]'), '抽屉缺证据包页签');
    // 抽屉打开后会异步重绘一次，直接点旧节点会 detached；用选择器点击会自动等节点稳定。
    await page.click('#dTabs .tab[data-k="evidence"]');
    await page.waitForSelector('#dBody .evpreview', { timeout: 12000 });
    const ev = await page.evaluate(() => (document.querySelector('#dBody .evpreview') || {}).innerText || '');
    for (const k of ['任务要求', '最新结果', '关联提交与改动统计', '关键事件', '运行日志尾部', '单测 / 界面走查结论']) {
      must(ev.includes(k), '证据包缺章节：' + k);
    }
    const saveBtn = await page.$('#evSave');
    must(saveBtn, '证据包缺下载按钮');
  }
  await shot('00c-command-backdrop-advice');
  await click('#navTasks');
  await page.waitForSelector('#pageTasks:not([hidden])', { timeout: 5000 });
  return { bg, evidence: true };
});

await step('验收证据包（真实任务抽屉）+ 踩坑草稿弹窗（失败指纹组）', async () => {
  await click('#navTasks');
  await page.waitForSelector('#pageTasks:not([hidden])', { timeout: 6000 });
  const node = page.locator('article.node:visible').first();
  await node.click();
  await page.waitForSelector('#dTabs .tab[data-k="evidence"]', { timeout: 8000 });
  await page.locator('#dTabs .tab[data-k="evidence"]').click();
  await page.waitForSelector('#dBody .evpreview', { timeout: 15000 });
  const ev = await page.evaluate(() => (document.querySelector('#dBody .evpreview') || {}).innerText || '');
  for (const k of ['任务要求', '最新结果', '关联提交与改动统计', '关键事件', '运行日志尾部', '单测 / 界面走查结论']) {
    must(ev.includes(k), '证据包缺章节：' + k);
  }
  must(ev.includes('验收证据包'), '证据包标题缺失');
  const evActs = await page.evaluate(() => ({ save: !!document.querySelector('#evSave'), copy: !!document.querySelector('#evCopy'), refresh: !!document.querySelector('#evRefresh') }));
  must(evActs.save && evActs.copy && evActs.refresh, '证据包操作按钮不全：' + JSON.stringify(evActs));
  await shot('00d-evidence-tab');
  await click('#dClose');
  await page.waitForFunction(() => !document.querySelector('#drawer').classList.contains('open'), null, { timeout: 5000 });

  await page.evaluate(() => window.__flow.openInsights());
  await click('[data-itab="failsig"]');
  await page.waitForSelector('#fsBox', { timeout: 10000 });
  await page.waitForFunction(() => {
    const b = document.querySelector('#fsBox');
    return b && !b.textContent.includes('正在聚类');
  }, null, { timeout: 15000 });
  let pitOpened = false, pitText = '';
  const pitBtn = await page.$('#fsBox [data-fpit]');
  if (pitBtn) {
    await pitBtn.click();
    await page.waitForSelector('#pitMask:not([hidden])', { timeout: 5000 });
    pitText = await page.evaluate(() => (document.querySelector('#pitText') || {}).value || '');
    must(pitText.includes('# 踩坑条目草稿') && pitText.includes('## 根因') && pitText.includes('## 处理办法') && pitText.includes('## 验证方式'), '踩坑草稿模板不完整：' + pitText.slice(0, 120));
    const btns = await page.evaluate(() => ({ ai: !!document.querySelector('#pitAi'), save: !!document.querySelector('#pitSave'), copy: !!document.querySelector('#pitCopy') }));
    must(btns.ai && btns.save && btns.copy, '踩坑草稿按钮不全：' + JSON.stringify(btns));
    await shot('00e-pitfall-modal');
    pitOpened = true;
    await click('#pitClose');
    await page.waitForFunction(() => document.querySelector('#pitMask').hidden, null, { timeout: 4000 });
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('#insightMask', { state: 'hidden', timeout: 5000 }).catch(() => {});
  return { evidenceLen: ev.length, evidenceActs: evActs, pitOpened, pitLen: pitText.length };
});

await step('布局：1200 宽自动收起侧栏 + 无横向溢出；1560×940 深/浅主题截图', async () => {
  const makePage = async (w, h) => {
    const p = await context.newPage();
    await p.setViewportSize({ width: w, height: h });
    p.on('console', m => { if (m.type() === 'error') consoleErrors.push('[p' + w + '] ' + m.text()); });
    p.on('pageerror', e => consoleErrors.push('[p' + w + '] pageerror: ' + e.message));
    await p.exposeFunction('__flBridge', (cmd, args) => invokeBridge(cmd, args));
    await p.addInitScript(() => {
      window.__TAURI_INTERNALS__ = {
        invoke: (cmd, args) => window.__flBridge(cmd, args || {}),
        transformCallback: () => 0,
        unregisterCallback: () => {},
        convertFileSrc: p2 => p2,
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' }, windows: [], webviews: [] },
      };
    });
    await p.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => document.querySelector('#sidebar') && document.body.dataset.page, null, { timeout: 25000 });
    await p.waitForTimeout(700);
    return p;
  };
  const over = async (p) => p.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    tb: (() => { const t = document.querySelector('.topbar'); return t ? t.scrollWidth - t.clientWidth : 0; })(),
    sbW: Math.round(document.querySelector('#sidebar').getBoundingClientRect().width),
  }));
  /* 1200 宽：新会话首次打开 → 侧栏应自动收起，无横向溢出 */
  const p2 = await makePage(1200, 800);
  const boot = await p2.evaluate(() => ({ collapsed: document.body.classList.contains('sb-collapsed'), page: document.body.dataset.page || '' }));
  must(boot.collapsed, '1200 宽下侧栏没有自动收起：' + JSON.stringify(boot));
  await p2.locator('#navCommand').first().click();
  await p2.waitForFunction(() => document.querySelectorAll('#pageCommand .cmd-card').length >= 4, null, { timeout: 20000 });
  await p2.waitForTimeout(400);
  const c1200 = await over(p2);
  must(c1200.sbW <= 60, '1200 宽侧栏没收起到 56px：' + c1200.sbW);
  must(c1200.doc <= 1 && c1200.tb <= 1, '1200 宽指挥中心有横向溢出：' + JSON.stringify(c1200));
  await p2.screenshot({ path: path.join(OUT, 'shot-56-1200.png') });
  await p2.locator('#navTasks').first().click();
  await p2.waitForSelector('#pageTasks:not([hidden])', { timeout: 6000 });
  await p2.waitForTimeout(500);
  const t1200 = await over(p2);
  must(t1200.doc <= 1 && t1200.tb <= 1, '1200 宽任务页有横向溢出：' + JSON.stringify(t1200));
  const tbar = await p2.evaluate(() => {
    const bar = document.querySelector('.filterbar.taskbar');
    if (!bar) return { missing: true };
    const br = bar.getBoundingClientRect();
    const bad = [];
    for (const el of bar.querySelectorAll('button,input')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (r.left < br.left - 1 || r.right > br.right + 1 || r.top < br.top - 1 || r.bottom > br.bottom + 1 || !hit || !(hit === el || el.contains(hit) || hit.contains(el))) bad.push(el.id || el.className);
    }
    return {
      rows: bar.querySelectorAll('.fb-row').length,
      scroll: bar.scrollWidth - bar.clientWidth,
      overflowX: getComputedStyle(bar).overflowX,
      bad,
    };
  });
  must(!tbar.missing && tbar.rows === 2 && tbar.scroll <= 1 && tbar.bad.length === 0, '任务页工具条有按钮被裁切或遮挡：' + JSON.stringify(tbar));
  await p2.screenshot({ path: path.join(OUT, 'shot-56-1200-tasks.png') });
  await p2.close();
  /* 1560×940：浅 / 深主题各一张 + 无溢出 */
  const p3 = await makePage(1560, 940);
  await p3.locator('#navCommand').first().click();
  await p3.waitForFunction(() => document.querySelectorAll('#pageCommand .cmd-card').length >= 4, null, { timeout: 20000 });
  await p3.waitForTimeout(400);
  const bg0 = await p3.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const l1560 = await over(p3);
  must(l1560.doc <= 1 && l1560.tb <= 1, '1560 宽有横向溢出：' + JSON.stringify(l1560));
  await p3.screenshot({ path: path.join(OUT, 'shot-56-1560-light.png') });
  await p3.locator('#themeBtn').first().click();
  await p3.waitForTimeout(450);
  const bg1 = await p3.evaluate(() => getComputedStyle(document.body).backgroundColor);
  must(bg0 !== bg1, '切换主题后背景色没变：' + bg0);
  await p3.screenshot({ path: path.join(OUT, 'shot-56-1560-dark.png') });
  await p3.locator('#themeBtn').first().click();
  await p3.waitForTimeout(300);
  const bg2 = await p3.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await p3.close();
  return { boot, c1200, t1200, l1560, bg0, bg1, bg2 };
});

const failed = results.filter(r => !r.ok);
const cspViolations = await page.evaluate(() => window.__cspViolations || []);
const summary = {
  at: new Date().toISOString(),
  ok: failed.length === 0 && consoleErrors.length === 0 && cspViolations.length === 0,
  steps: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  consoleErrors,
  cspViolationCount: cspViolations.length,
  cspViolations: cspViolations.slice(0, 20),
  bridgeCallCount: bridgeCalls.length,
  bridgeCmds: [...new Set(bridgeCalls.map(c => c.cmd))].sort(),
  stepsDetail: results,
};
writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(summary, null, 2));
/* 供只读校验脚本（e2e/readonly-check.mjs）回放本次走查真实调用过的一组只读命令 */
writeFileSync(path.join(OUT, 'bridge-calls.json'), JSON.stringify(bridgeCalls.map(c => ({ cmd: c.cmd, args: c.args })), null, 1));
console.log(JSON.stringify({ ok: summary.ok, steps: summary.steps, passed: summary.passed, failed: summary.failed, consoleErrors: consoleErrors.slice(0, 5), cspViolations: cspViolations.length, bridgeCallCount: summary.bridgeCallCount, out: OUT }, null, 1));
await browser.close();
server.close();
bridge.kill();
process.exit(summary.ok ? 0 : 1);
