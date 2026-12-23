// CI 可重复 e2e：临时种子数据 + 真前端产物 + 真只读桥，不依赖本机真实看板。
// 跑法：cd app && node e2e/seed-smoke.mjs [--out <目录>]
// 环境变量：FLOWLENS_PW 指向 playwright / playwright-core 模块；FLOWLENS_CHROME 指定 Chrome channel（默认 chrome）。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSeedHome } from './seed-fixture.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const DIST = path.join(APP, 'dist');
const BRIDGE = process.env.FLOWLENS_BRIDGE || path.join(APP, 'src-tauri/target/release/flowlens-bridge');
const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : path.join(APP, 'src-tauri/target/seed-smoke-out');
mkdirSync(OUT, { recursive: true });

const require = createRequire(import.meta.url);
const PW_CANDIDATES = [
  process.env.FLOWLENS_PW,
  '/Users/henry.liao/.hermes/hermes-agent/node_modules/playwright',
  '/Users/henry.liao/.hermes/hermes-agent/node_modules/.pnpm/playwright@1.65.0/node_modules/playwright',
  'playwright-core',
  'playwright',
].filter(Boolean);
let pw = null;
for (const p of PW_CANDIDATES) { try { pw = require(p); break; } catch (_) {} }
if (!pw) { console.error('找不到 playwright / playwright-core，可用 FLOWLENS_PW 指定'); process.exit(2); }
if (!existsSync(BRIDGE)) { console.error('找不到 flowlens-bridge：' + BRIDGE); process.exit(2); }
if (!existsSync(path.join(DIST, 'index.html'))) { console.error('找不到 app/dist，先跑 pnpm build'); process.exit(2); }

const ROOT = mkdtempSync(path.join(os.tmpdir(), 'flowlens-seed-'));
const seed = buildSeedHome(ROOT);
const AUTOSTART_DIR = path.join(ROOT, 'autostart');
mkdirSync(AUTOSTART_DIR, { recursive: true });
const AUDIT_FILE = path.join(OUT, 'audit-seed.jsonl');
writeFileSync(AUDIT_FILE, '');
const bridge = spawn(BRIDGE, [], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: {
    ...process.env,
    FLOWLENS_HOME: seed.home,
    FLOWLENS_CONFIG_DIR: seed.config,
    FLOWLENS_AUDIT_FILE: AUDIT_FILE,
    FLOWLENS_AUTOSTART_DIR: AUTOSTART_DIR,
    FLOWLENS_NO_KEYCHAIN: '1',
  },
});
let seq = 0, buf = '';
const pending = new Map();
bridge.stdout.setEncoding('utf8');
bridge.stdout.on('data', chunk => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch (_) { continue; }
    const p = pending.get(msg.id); if (!p) continue;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.data); else p.reject(new Error(msg.error || 'bridge error'));
  }
});
const bridgeCalls = [];
function invokeBridge(cmd, args) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    bridgeCalls.push({ cmd, args: args || {} });
    bridge.stdin.write(JSON.stringify({ id, cmd, args: args || {} }) + '\n');
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel === '/favicon.ico') { res.writeHead(204).end(); return; }
    const file = path.join(DIST, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(await readFile(file));
  } catch (_) { res.writeHead(404).end('not found'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

const browser = await pw.chromium.launch({ channel: process.env.FLOWLENS_CHROME || 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.setDefaultTimeout(10000);
const consoleErrors = [];
page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
await page.exposeFunction('__flBridge', (cmd, args) => invokeBridge(cmd, args));
await page.addInitScript(() => {
  window.__TAURI_INTERNALS__ = {
    invoke: (cmd, args) => window.__flBridge(cmd, args || {}),
    transformCallback: () => 0, unregisterCallback: () => {}, convertFileSrc: p => p,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' }, windows: [], webviews: [] },
  };
});
const results = [];
const must = (c, msg) => { if (!c) throw new Error(msg); };
async function step(name, fn) {
  const t0 = Date.now();
  let timer = null;
  try {
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('步骤超时 40s')), 40000); });
    const info = await Promise.race([fn(), timeout]);
    results.push({ name, ok: true, ms: Date.now() - t0, info: info || null });
    console.log('  ✓', name, Date.now() - t0 + 'ms');
  } catch (e) {
    const full = String((e && e.message) || e);
    results.push({ name, ok: false, ms: Date.now() - t0, error: full.slice(0, 1200) });
    console.log('  ✗', name, '→', full.split('\n')[0]);
    await page.screenshot({ path: path.join(OUT, `seed-fail-${results.length}.png`) }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    await page.locator('#gsMask[hidden]').waitFor({ state: 'attached', timeout: 1500 }).catch(() => {});
  } finally {
    if (timer) clearTimeout(timer);
  }
}
const text = async (sel) => (await page.locator(sel).first().innerText().catch(() => '')) || '';

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });

await step('种子启动：默认指挥中心 + 看板/项目加载', async () => {
  await page.waitForSelector('#pageCommand:not([hidden]) .cmd-wrap', { timeout: 25000 });
  await page.waitForFunction(() => document.querySelectorAll('#pageCommand .cmd-card').length >= 4, null, { timeout: 25000 });
  const info = await page.evaluate(() => ({
    page: document.body.dataset.page || '',
    cards: document.querySelectorAll('#pageCommand .cmd-card').length,
    crumb: (document.querySelector('#crumb') || {}).innerText || '',
  }));
  must(info.page === 'command' && info.cards >= 4, '指挥中心没正常渲染：' + JSON.stringify(info));
  await page.screenshot({ path: path.join(OUT, 'seed-01-command.png') });
  return info;
});

await step('任务视图：种子任务节点与表格', async () => {
  await page.locator('#navTasks').first().click();
  await page.waitForSelector('#pageTasks:not([hidden])', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('#pageTasks article.node').length >= 4, null, { timeout: 20000 });
  const nodes = await page.locator('#pageTasks article.node').count();
  must(nodes >= 4, '流程图节点太少：' + nodes);
  await page.locator('#viewTableBtn').first().click();
  await page.waitForSelector('#tableview:not([hidden]) .trow', { timeout: 8000 });
  const rows = await page.locator('.tableview .trow').count();
  must(rows >= 4, '表格行数太少：' + rows);
  await page.locator('#viewFlowBtn').first().click();
  await page.waitForSelector('#canvas:not([hidden])', { timeout: 5000 });
  return { nodes, rows };
});

await step('全局搜索：跨看板 + 归档任务', async () => {
  await page.locator('#globalSearchTop').first().click();
  await page.waitForSelector('#gsMask:not([hidden])', { timeout: 5000 });
  await page.fill('#gsQ', 'MES migration');
  await page.waitForFunction(() => {
    const b = document.querySelector('#gsBody');
    return b && b.innerText.includes('已归档') && b.innerText.includes('MES migration');
  }, null, { timeout: 12000 });
  const sub = await text('#gsSub');
  must(sub.includes('全部看板') && sub.includes('含归档'), '搜索副标题范围不对：' + sub);
  const arch = await page.evaluate(() => ({
    rows: document.querySelectorAll('#gsBody .irow').length,
    txt: document.querySelector('#gsBody').innerText.replace(/\s+/g, ' '),
  }));
  must(arch.rows >= 1 && arch.txt.includes('已归档') && arch.txt.includes('命中'), '归档结果展示不全：' + arch.txt.slice(0, 160));
  await page.fill('#gsQ', '跨看板唯一词');
  await page.waitForFunction(() => {
    const b = document.querySelector('#gsBody');
    return b && b.innerText.includes('跨看板唯一词') && b.innerText.includes('运维看板');
  }, null, { timeout: 12000 });
  const cross = await text('#gsBody');
  must(cross.includes('t_ops1'), '跨看板结果缺失：' + cross.slice(0, 160));
  await page.keyboard.press('Escape');
  await page.waitForSelector('#gsMask', { state: 'hidden', timeout: 4000 });
  return { sub, rows: arch.rows };
});

await step('收件箱：待审/阻塞项 + 自动刷新说明', async () => {
  await page.locator('#navInbox').first().click();
  await page.waitForSelector('#pageInbox:not([hidden])', { timeout: 6000 });
  await page.waitForFunction(() => {
    const p = document.querySelector('#pageInbox');
    return p && !p.innerText.includes('正在扫描') && p.querySelector('.inbox-item');
  }, null, { timeout: 20000 });
  const info = await page.evaluate(() => ({
    items: document.querySelectorAll('#pageInbox .inbox-item').length,
    txt: document.querySelector('#pageInbox').innerText.replace(/\s+/g, ' '),
  }));
  must(info.items >= 2, '收件箱缺待审/阻塞项：' + info.items);
  must(/自动刷新|刷新已暂停|暂缓/.test(info.txt), '收件箱缺自动刷新说明');
  return { items: info.items };
});

await step('指挥中心 tokens：本机全部口径 + 缓存写未上报', async () => {
  await page.locator('#navCommand').first().click();
  await page.waitForSelector('#pageCommand:not([hidden])', { timeout: 6000 });
  await page.locator('#pageCommand .cmd-atab[data-tab="tokens"]').click();
  await page.waitForSelector('#pageCommand .cmd-tokscope-btn[data-scope="machine"]', { timeout: 8000 });
  await page.locator('#pageCommand .cmd-tokscope-btn[data-scope="machine"]').click();
  await page.waitForFunction(() => {
    const n = document.querySelector('#pageCommand .cmd-toknote');
    return n && n.innerText.includes('本机全部 profile') && n.innerText.includes('未归属');
  }, null, { timeout: 12000 });
  const info = await page.evaluate(() => ({
    note: (document.querySelector('#pageCommand .cmd-toknote') || {}).innerText || '',
    foot: (document.querySelector('#pageCommand .cmd-dayfoot') || {}).innerText || '',
    bars: document.querySelectorAll('#pageCommand .cmd-days .cmd-day .cmd-bars i.tok').length,
  }));
  must(info.bars === 7, 'tokens 不是 7 天柱：' + info.bars);
  must(info.note.includes('2 个会话') && info.note.includes('1 个归属看板任务') && info.note.includes('1 个未归属'), '本机口径归属统计不对：' + info.note);
  must(info.foot.includes('未上报'), '缓存写 0 应显示未上报：' + info.foot);
  await page.locator('#pageCommand .cmd-atab[data-tab="tasks"]').click();
  return info;
});

await step('设置 · 开机自启：测试目录切换并写/删登录项', async () => {
  const plist = path.join(AUTOSTART_DIR, 'dev.laoliu.flowlens.plist');
  await page.locator('#connBtn').first().click();
  await page.waitForSelector('#connModal:not([hidden])', { timeout: 5000 });
  await page.locator('#connModal .stab[data-stab="ui"]').click();
  await page.waitForSelector('#paneUi:not([hidden])', { timeout: 4000 });
  const before = await page.evaluate(() => {
    const c = document.querySelector('#autoStart');
    return { exists: !!c, disabled: !c || c.disabled, checked: !!(c && c.checked), note: (document.querySelector('#autoStartNote') || {}).innerText || '' };
  });
  must(before.exists && !before.disabled && !before.checked, '开机自启开关初始状态不对：' + JSON.stringify(before));
  must(before.note.includes('autostart'), '开机自启提示没写测试目录：' + before.note);
  await page.locator('#autoStart').click();
  await page.waitForFunction(() => {
    const c = document.querySelector('#autoStart');
    return c && c.checked;
  }, null, { timeout: 6000 });
  must(existsSync(plist), '开启后没有写入登录项 plist：' + plist);
  const onNote = await text('#autoStartNote');
  must(onNote.includes('dev.laoliu.flowlens.plist'), '开启后未显示登录项路径：' + onNote);
  await page.locator('#autoStart').click();
  await page.waitForFunction(() => {
    const c = document.querySelector('#autoStart');
    return c && !c.checked;
  }, null, { timeout: 6000 });
  must(!existsSync(plist), '关闭后登录项 plist 未删除');
  await page.locator('#uiDone').click();
  await page.waitForSelector('#connMask', { state: 'hidden', timeout: 4000 });
  return { onNote: onNote.slice(0, 100) };
});

await step('告警类型下拉：始终列出全部类型', async () => {
  await page.locator('#alertBtn').first().click();
  await page.waitForSelector('#alertMask:not([hidden])', { timeout: 5000 });
  const kinds = await page.locator('#alertKind option').count();
  must(kinds >= 7, '告警类型下拉没有列全：' + kinds);
  await page.keyboard.press('Escape');
  return { kinds };
});

await step('体检处置：异常项给影响/处置/复查 + 复制按钮', async () => {
  await page.locator('#navInsights').first().click();
  await page.waitForSelector('#docBox .dochead', { timeout: 15000 });
  await page.evaluate(() => window.__flow.doctor.set({
    score: 70, at: Math.floor(Date.now() / 1000), lite: false,
    items: [
      { id: 'orphan_runs', label: '孤儿 run', level: 'warn', detail: '1 条运行中 run 对应任务已结束', hint: '清理',
        impact: '影响耗时统计', fix: 'sqlite3 -readonly ~/.hermes/kanban/boards/dev/kanban.db "select 1"', verify: '重巡为 0' },
      { id: 'queue', label: '队列', level: 'ok', detail: '正常', hint: '', impact: '', fix: '', verify: '' },
    ],
  }));
  const g = await page.evaluate(() => {
    const box = document.querySelector('#docBox');
    const guide = box.querySelector('.docguide');
    return {
      guides: box.querySelectorAll('.docguide').length,
      hasCopy: !!(guide && guide.querySelector('[data-docfix]')),
      txt: guide ? guide.innerText.replace(/\s+/g, ' ') : '',
      okGuide: !!(box.querySelector('.docrow.ok .docguide')),
    };
  });
  must(g.guides === 1 && g.hasCopy && !g.okGuide, '处置指引数量/按钮不对：' + JSON.stringify(g));
  must(g.txt.includes('影响') && g.txt.includes('处置') && g.txt.includes('复查'), '处置指引内容不全：' + g.txt);
  await page.evaluate(() => window.__flow.doctor.reload());
  return { guides: g.guides };
});

const failed = results.filter(r => !r.ok);
const summary = {
  at: new Date().toISOString(),
  ok: failed.length === 0 && consoleErrors.length === 0,
  steps: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  consoleErrors,
  bridgeCallCount: bridgeCalls.length,
  stepsDetail: results,
};
writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ok: summary.ok, steps: summary.steps, passed: summary.passed, failed: summary.failed, consoleErrors: consoleErrors.slice(0, 5), out: OUT }, null, 1));
await browser.close();
server.close();
bridge.kill();
rmSync(ROOT, { recursive: true, force: true });
process.exit(summary.ok ? 0 : 1);
