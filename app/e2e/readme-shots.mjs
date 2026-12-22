// FlowLens README 截图生成（用演示数据，不碰真实看板）
//
// 做什么：临时造一套演示 HOME（kanban 看板 + projects.db + state.db），
// 起真前端（app/dist）+ 真只读桥（flowlens-bridge），真 Chrome 无头打开，
// 按 README 要展示的几个界面截图，写到 docs/screenshots/。
//
// 跑法：
//   cd app && node e2e/readme-shots.mjs [--out <目录>]
// 环境变量：FLOWLENS_PW 指向 playwright 模块目录（默认找 Hermes 自带的 playwright）。
// 注意：数据全是脚本里现造的演示数据（人名/任务名均为虚构），不读取 ~/.hermes 真实内容。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const REPO = path.resolve(APP, '..');
const DIST = path.join(APP, 'dist');
const BRIDGE = path.join(APP, 'src-tauri/target/release/flowlens-bridge');

const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : path.join(REPO, 'docs/screenshots');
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
  console.error('找不到 app/dist，先跑：pnpm build');
  process.exit(2);
}

/* ---------- 演示数据 ---------- */
const now = Math.floor(Date.now() / 1000);
const H = (n) => now - Math.round(n * 3600);
const D = (n) => now - n * 86400;
const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'flowlens-shots-'));
const DEMO_HOME = path.join(tmpRoot, 'hermes');
const DEMO_CFG = path.join(tmpRoot, 'config');
const BOARD_DIR = path.join(DEMO_HOME, 'kanban/boards/dev');
const PROF_DIR = path.join(DEMO_HOME, 'profiles/demo');
await mkdir(BOARD_DIR, { recursive: true });
await mkdir(PROF_DIR, { recursive: true });
await mkdir(DEMO_CFG, { recursive: true });
const stateDb = path.join(PROF_DIR, 'state.db');

{
  const db = new DatabaseSync(path.join(BOARD_DIR, 'kanban.db'));
  db.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, assignee TEXT,
      status TEXT NOT NULL, priority INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL, started_at INTEGER, completed_at INTEGER,
      workspace_kind TEXT DEFAULT 'scratch', workspace_path TEXT, branch_name TEXT,
      project_id TEXT, claim_expires INTEGER, result TEXT,
      consecutive_failures INTEGER DEFAULT 0, worker_pid INTEGER,
      last_failure_error TEXT, last_heartbeat_at INTEGER, current_run_id INTEGER
    );
    CREATE TABLE task_links(parent_id TEXT NOT NULL, child_id TEXT NOT NULL, PRIMARY KEY(parent_id, child_id));
    CREATE TABLE task_runs(
      id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, profile TEXT, status TEXT NOT NULL,
      started_at INTEGER NOT NULL, ended_at INTEGER, outcome TEXT, summary TEXT, error TEXT);
    CREATE TABLE task_events(
      id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, run_id INTEGER,
      kind TEXT NOT NULL, payload TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE task_comments(
      id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, author TEXT NOT NULL,
      body TEXT NOT NULL, created_at INTEGER NOT NULL);
  `);
  const insTask = db.prepare(`INSERT INTO tasks(id,title,body,assignee,status,priority,created_at,started_at,completed_at,workspace_path,branch_name,project_id,result,last_failure_error,last_heartbeat_at,current_run_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insTask.run('t_101', '需求评审与拆卡', '梳理订单履约链路需求，拆成可验收的子卡。', 'manong', 'done', 0, D(6), D(6) + 3600, D(5), '/demo/oms', 'feat/oms-split', 'p_demo', '评审完成，拆出 6 张子卡', null, null, null);
  insTask.run('t_102', '支付回调幂等改造', '回调按业务幂等键去重，补重放测试。', 'backend-developer', 'done', 1, D(5), D(5) + 1800, D(3), '/demo/oms', 'feat/pay-idem', 'p_demo', '幂等键落库 + 回归通过', null, null, null);
  insTask.run('t_103', '库存预占服务', '下单时预占库存，超时自动释放。', 'backend-developer', 'running', 2, D(3), H(0.7), null, '/demo/oms', 'feat/stock-hold', 'p_demo', null, null, now - 25, 3);
  insTask.run('t_104', '对账任务调度', '日终对账定时任务与差异报告。', 'manong', 'blocked', 1, D(2), D(1), null, '/demo/oms', 'feat/recon-job', 'p_demo', null, '测试未通过：对账明细 3 条不一致', null, 4);
  insTask.run('t_105', '看板筛选与视图', '看板支持按负责人和状态筛选。', 'frontend-developer', 'todo', 0, D(1), null, null, '', '', 'p_demo', null, null, null, null);
  insTask.run('t_106', '回归测试与发布', '全链路回归 + 发布清单。', 'test-enginner', 'todo', 0, D(1), null, null, '', '', 'p_demo', null, null, null, null);
  insTask.run('t_107', '权限模型梳理', '角色与数据权限矩阵。', 'architect', 'done', 0, D(6), D(6) + 7200, D(4), '/demo/oms', 'docs/rbac', 'p_demo', '权限矩阵评审通过', null, null, null);
  db.exec(`INSERT INTO task_links VALUES('t_101','t_102'),('t_107','t_102'),('t_102','t_103'),('t_102','t_104'),('t_103','t_105'),('t_104','t_106'),('t_105','t_106');`);
  const insRun = db.prepare(`INSERT INTO task_runs(id,task_id,profile,status,started_at,ended_at,outcome,summary,error) VALUES(?,?,?,?,?,?,?,?,?)`);
  insRun.run(1, 't_101', 'demo', 'done', D(6) + 3700, D(5), 'completed', '评审完成，拆出 6 张子卡', null);
  insRun.run(2, 't_102', 'demo', 'done', D(5) + 1900, D(3), 'completed', '幂等键落库 + 回归通过', null);
  insRun.run(3, 't_103', 'demo', 'running', H(0.7), null, null, null, null);
  insRun.run(4, 't_104', 'demo', 'failed', D(1), H(20), 'error', null, '测试未通过：对账明细 3 条不一致');
  insRun.run(5, 't_107', 'demo', 'done', D(6) + 7300, D(4), 'completed', '权限矩阵评审通过', null);
  const insEv = db.prepare(`INSERT INTO task_events(task_id,run_id,kind,payload,created_at) VALUES(?,?,?,?,?)`);
  insEv.run('t_103', 3, 'claimed', '{}', H(0.7));
  insEv.run('t_103', 3, 'owner_admitted', JSON.stringify({ db: stateDb, session_id: 's_live' }), H(0.7));
  for (let i = 8; i >= 1; i--) insEv.run('t_103', 3, 'heartbeat', '{}', now - i * 300);
  insEv.run('t_104', 4, 'blocked', JSON.stringify({ reason: '测试未通过：对账明细 3 条不一致' }), H(20));
  db.prepare(`INSERT INTO task_comments(task_id,author,body,created_at) VALUES(?,?,?,?)`).run('t_103', 'manong', '预占超时释放的逻辑参照 t_102 的幂等写法。', H(0.4));
  db.prepare(`INSERT INTO task_comments(task_id,author,body,created_at) VALUES(?,?,?,?)`).run('t_103', 'demo', '已补并发预占的集成测试，等回归。', now - 120);
  db.prepare(`INSERT INTO task_comments(task_id,author,body,created_at) VALUES(?,?,?,?)`).run('t_104', 'manong', '对账差异先出只读报告，等确认再改调度。', H(19));
  db.close();
}

{
  const db = new DatabaseSync(path.join(PROF_DIR, 'projects.db'));
  db.exec(`CREATE TABLE projects(id TEXT PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL,
    description TEXT, icon TEXT, color TEXT, board_slug TEXT, primary_path TEXT,
    created_at INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0);`);
  db.prepare(`INSERT INTO projects(id,slug,name,description,board_slug,primary_path,created_at,archived) VALUES(?,?,?,?,?,?,?,0)`)
    .run('p_demo', 'oms', '订单履约中台', '订单、支付、库存、对账的履约链路。', 'dev', '/demo/oms', D(30));
  db.close();
}

{
  const db = new DatabaseSync(stateDb);
  db.exec(`
    CREATE TABLE sessions(
      id TEXT PRIMARY KEY, title TEXT, source TEXT, model TEXT, started_at REAL,
      last_activity_at REAL, last_activity_description TEXT, end_reason TEXT,
      message_count INTEGER, tool_call_count INTEGER, ended_at REAL,
      input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
      cache_write_tokens INTEGER, reasoning_tokens INTEGER,
      actual_cost_usd REAL, estimated_cost_usd REAL);
    CREATE TABLE session_admissions(
      seq INTEGER PRIMARY KEY, status TEXT NOT NULL, outcome TEXT, target_session_id TEXT NOT NULL);
    CREATE TABLE messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL,
      tool_name TEXT, tool_call_id TEXT, content TEXT, tool_calls TEXT,
      timestamp REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1);
  `);
  const ins = db.prepare(`INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  ins.run('s_live', '库存预占服务', 'kanban', 'deepseek-flash', H(0.7), now - 20, '正在运行 cargo test --lib', null, 18, 9, null, 120000, 8000, 60000, 5000, 2000, 0.032, null);
  ins.run('s_done', '支付回调幂等改造', 'kanban', 'deepseek-flash', D(3), D(3) + 3600, '提交 PR', null, 42, 20, D(3) + 3600, 210000, 15000, 90000, 8000, 4000, 0.085, null);
  ins.run('s_fail', '对账任务调度', 'kanban', 'deepseek-flash', H(20.5), H(20), null, 'error', 12, 5, H(20), 60000, 4000, 20000, 2000, 1000, 0.02, null);
  for (let d = 1; d <= 5; d++) {
    ins.run(`s_d${d}`, `历史会话 ${d}`, 'kanban', 'deepseek-flash', D(d + 1), D(d + 1) + 1800, '完成', null, 20, 8, D(d + 1) + 1800, 80000 + d * 5000, 6000, 40000, 3000, 1500, 0.03 + d * 0.004, null);
  }
  db.prepare(`INSERT INTO session_admissions VALUES(?,?,?,?)`).run(1, 'started', null, 's_live');
  db.prepare(`INSERT INTO session_admissions VALUES(?,?,?,?)`).run(2, 'terminal', 'completed', 's_done');
  db.prepare(`INSERT INTO session_admissions VALUES(?,?,?,?)`).run(3, 'terminal', 'failed', 's_fail');
  const tc = (cmd) => JSON.stringify([{ id: 'c_' + cmd.slice(0, 6), function: { name: 'terminal', arguments: JSON.stringify({ command: cmd }) } }]);
  const insM = db.prepare(`INSERT INTO messages(session_id,role,content,tool_calls,timestamp,active) VALUES(?,?,?,?,?,?)`);
  insM.run('s_live', 'assistant', null, tc('cargo test --lib'), now - 90, 1);
  insM.run('s_live', 'tool', '{"exit_code":0,"output":"test result: ok. 42 passed"}', null, now - 60, 1);
  insM.run('s_live', 'assistant', null, tc('cargo clippy --all-targets'), now - 40, 1);
  insM.run('s_live', 'tool', '{"exit_code":0,"output":"Finished dev profile"}', null, now - 20, 1);
  db.close();
}

/* Agent 架构页演示：虚构的团队名册（profile.yaml）+ backend-developer 的在岗会话与命令流 */
{
  const roster = [
    ['manong', '开发团队总管：统筹开发任务', '开发团队'],
    ['architect', '系统架构师：方案设计与评审', '开发团队'],
    ['backend-developer', '后端开发工程师：服务端开发', '开发团队'],
    ['frontend-developer', '前端开发工程师：界面开发', '开发团队'],
    ['test-enginner', '测试工程师：回归与自动化', '开发团队'],
    ['jiucai', '股票团队总管：研究统筹', '股票团队'],
    ['bull', '多头研究员：看多逻辑与估值', '股票团队'],
    ['chief-writer', '写作团队总管：小说与公文', '写作团队'],
  ];
  for (const [name, desc, group] of roster) {
    const dir = path.join(DEMO_HOME, 'profiles', name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'profile.yaml'), `description: "${desc}"\ngroup: "${group}"\n`);
  }
  const bdir = path.join(DEMO_HOME, 'profiles/backend-developer');
  const bdb = new DatabaseSync(path.join(bdir, 'state.db'));
  bdb.exec(`
    CREATE TABLE sessions(
      id TEXT PRIMARY KEY, title TEXT, source TEXT, model TEXT, started_at REAL,
      last_activity_at REAL, last_activity_description TEXT, end_reason TEXT);
    CREATE TABLE session_admissions(
      seq INTEGER PRIMARY KEY, status TEXT NOT NULL, outcome TEXT, target_session_id TEXT NOT NULL);
    CREATE TABLE messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL,
      tool_name TEXT, tool_call_id TEXT, content TEXT, tool_calls TEXT,
      timestamp REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1);
  `);
  bdb.prepare(`INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?)`).run('b_live', '库存预占服务', 'kanban', 'deepseek-flash', H(0.7), now - 12, '实现并发预占的集成测试', null);
  bdb.prepare(`INSERT INTO session_admissions VALUES(?,?,?,?)`).run(1, 'started', null, 'b_live');
  const btc = (name, args) => JSON.stringify([{ id: 'bc_' + name, function: { name, arguments: JSON.stringify(args) } }]);
  const bins = bdb.prepare(`INSERT INTO messages(session_id,role,content,tool_calls,timestamp,active) VALUES(?,?,?,?,?,?)`);
  bins.run('b_live', 'assistant', null, btc('terminal', { command: 'cargo test --locked stock_hold' }), now - 150, 1);
  bins.run('b_live', 'assistant', null, btc('patch', { path: 'src/services/stock_hold.rs', old_string: 'timeout = 30', new_string: 'timeout = 15' }), now - 100, 1);
  bins.run('b_live', 'assistant', null, btc('terminal', { command: 'cargo test --locked stock_hold -- --nocapture' }), now - 55, 1);
  bins.run('b_live', 'assistant', null, btc('search_files', { pattern: 'hold_timeout', path: 'src' }), now - 20, 1);
  bdb.close();
}

/* ---------- 只读桥 ---------- */
const AUDIT_FILE = path.join(tmpRoot, 'audit.jsonl');
await writeFile(AUDIT_FILE, '');
const bridge = spawn(BRIDGE, [], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: {
    ...process.env,
    FLOWLENS_HOME: DEMO_HOME,
    FLOWLENS_CONFIG_DIR: DEMO_CFG,
    FLOWLENS_AUDIT_FILE: AUDIT_FILE,
    FLOWLENS_NO_KEYCHAIN: '1',
    CODEX_HOME: path.join(tmpRoot, 'codex-none'),
  },
});
let seq = 0;
const pending = new Map();
let buf = '';
bridge.stdout.setEncoding('utf8');
bridge.stdout.on('data', (chunk) => {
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
function invokeBridge(cmd, args) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    bridge.stdin.write(JSON.stringify({ id, cmd, args: args || {} }) + '\n');
  });
}

/* ---------- 静态服务 app/dist ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel === '/favicon.ico') { res.writeHead(204).end(); return; }
    const file = path.join(DIST, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (_) {
    res.writeHead(404).end('not found');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

/* ---------- 浏览器 ---------- */
const browser = await pw.chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await page.exposeFunction('__flBridge', (cmd, args) => invokeBridge(cmd, args));
await page.addInitScript(() => {
  window.__TAURI_INTERNALS__ = {
    invoke: (cmd, args) => window.__flBridge(cmd, args || {}),
    transformCallback: () => 0,
    unregisterCallback: () => {},
    convertFileSrc: (p) => p,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' }, windows: [], webviews: [] },
  };
});

const snaps = [];
async function shot(name) {
  const file = path.join(OUT, name + '.png');
  await page.screenshot({ path: file });
  snaps.push(name + '.png');
  console.log('  ✓', name + '.png');
}
const click = async (sel) => page.locator(sel).first().click({ timeout: 8000 });

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
// 阶段 1 新外壳：默认落指挥中心（只读），再进任务页
await page.waitForSelector('#pageCommand:not([hidden]) .cmd-card', { timeout: 25000 });
await page.waitForTimeout(600);
await shot('command');
await click('#navTasks');
await page.waitForSelector('article.node:visible', { timeout: 25000 });
await page.waitForTimeout(600);
await shot('flow');

// 任务抽屉
await page.locator('article.node:visible', { hasText: '库存预占服务' }).first().click();
await page.waitForSelector('#drawer .dhead', { timeout: 8000 });
await page.waitForTimeout(800);
await shot('task-drawer');
await click('#dClose');
await page.waitForFunction(() => !document.querySelector('#drawer').classList.contains('open'), null, { timeout: 5000 });

// 时间线
await click('#viewTimelineBtn');
await page.waitForSelector('#timeline:not([hidden])', { timeout: 8000 });
await page.waitForTimeout(500);
await shot('timeline');

// 表格
await click('#viewTableBtn');
await page.waitForSelector('#tableview:not([hidden])', { timeout: 8000 });
await page.waitForTimeout(500);
await shot('table');

// 回流程图
await click('#viewFlowBtn');
await page.waitForSelector('#canvas:not([hidden])', { timeout: 5000 });

// 活动会话
const liveOpen = await page.locator('#live.open').count();
if (!liveOpen) {
  await click('#liveToggle');
  await page.waitForFunction(() => document.querySelector('#live').classList.contains('open'), null, { timeout: 4000 });
}
await page.waitForTimeout(600);
await shot('activity');

// 项目体检
await click('#navInsights');
await page.waitForSelector('#insightMask:not([hidden])', { timeout: 8000 });
await page.waitForSelector('#docBox .dochead', { timeout: 15000 });
await page.waitForFunction(() => {
  const c = document.querySelector('#costBox');
  return c && !c.textContent.includes('正在统计');
}, null, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(600);
await shot('insights');
await click('#insightX');
await page.waitForSelector('#insightMask', { state: 'hidden', timeout: 5000 });

// 动态与提醒
await click('#alertBtn');
await page.waitForSelector('#alertMask:not([hidden])', { timeout: 5000 });
await page.waitForTimeout(600);
await shot('alerts');
await click('#alertX');
await page.waitForSelector('#alertMask', { state: 'hidden', timeout: 5000 });

// Agent 架构视图
await click('#agentBtn');
await page.waitForSelector('.ag-node', { timeout: 8000 });
await page.waitForTimeout(900);
await shot('agents');
await page.keyboard.press('Escape');
await page.waitForFunction(() => document.querySelector('#agentPage').hidden, null, { timeout: 4000 });

if (errors.length) console.log('  浏览器报错：', errors.slice(0, 5));

await browser.close();
server.close();
bridge.kill();
await rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
console.log('完成 →', OUT, '（' + snaps.length + ' 张）');
