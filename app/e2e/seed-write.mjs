// 写路径种子 e2e：临时 home + 假 Hermes CLI（真实落临时 SQLite），验证
// create_task / task_action / task_link / task_unlink 走真桥接 → 子进程 argv → 数据库 → 回读。
// 关键安全断言：不触碰真实 ~/.hermes；argv 不含 --force；worker 环境变量被剥离；写入留审计。
// 跑法：cd app && node e2e/seed-write.mjs [--out <目录>]
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSeedHome } from './seed-fixture.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const BRIDGE = process.env.FLOWLENS_BRIDGE || path.join(APP, 'src-tauri/target/release/flowlens-bridge');
const FAKE = path.join(HERE, 'fake-hermes.mjs');
const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : path.join(APP, 'src-tauri/target/seed-write-out');
mkdirSync(OUT, { recursive: true });
if (!existsSync(BRIDGE)) { console.error('找不到 flowlens-bridge：' + BRIDGE); process.exit(2); }
if (!existsSync(FAKE)) { console.error('找不到 fake-hermes.mjs'); process.exit(2); }
chmodSync(FAKE, 0o755);

const ROOT = mkdtempSync(path.join(os.tmpdir(), 'flowlens-seed-'));
const seed = buildSeedHome(ROOT);
const AUTOSTART_DIR = path.join(ROOT, 'autostart');
mkdirSync(AUTOSTART_DIR, { recursive: true });
const AUDIT_FILE = path.join(OUT, 'audit-write.jsonl');
const ARGV_LOG = path.join(OUT, 'fake-hermes-argv.jsonl');
writeFileSync(AUDIT_FILE, '');
writeFileSync(ARGV_LOG, '');

const bridge = spawn(BRIDGE, [], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: {
    ...process.env,
    FLOWLENS_HOME: seed.home,
    FLOWLENS_CONFIG_DIR: seed.config,
    FLOWLENS_AUDIT_FILE: AUDIT_FILE,
    FLOWLENS_AUTOSTART_DIR: AUTOSTART_DIR,
    FLOWLENS_NO_KEYCHAIN: '1',
    FLOWLENS_E2E_WRITE: '1',
    FLOWLENS_HERMES_BIN: FAKE,
    FLOWLENS_FAKE_HERMES_LOG: ARGV_LOG,
    // 故意塞入 worker 身份变量：FlowLens 必须剥离，假 CLI 会记录是否泄漏
    HERMES_KANBAN_TASK: 't_should_not_leak',
    HERMES_KANBAN_DB: '/nonexistent/should-not-leak.db',
    HERMES_DELEGATED_CHILD_CONTEXT: '1',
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
function call(cmd, args = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    bridge.stdin.write(JSON.stringify({ id, cmd, args }) + '\n');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error(`bridge timeout ${cmd}`)); } }, 40000);
  });
}
async function step(name, fn) {
  try { await fn(); console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '：' + e.message); process.exitCode = 1; throw e; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const dbPath = path.join(seed.home, 'kanban/boards/dev/kanban.db');
function q(sql, ...p) { const db = new DatabaseSync(dbPath, { readOnly: true }); try { return db.prepare(sql).all(...p); } finally { db.close(); } }

try {
  await step('桥接禁止未授权写入：不带临时 home 的写命令被拒绝（独立进程）', async () => {
    const deny = spawn(BRIDGE, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        FLOWLENS_HOME: seed.home,
        FLOWLENS_CONFIG_DIR: seed.config,
        FLOWLENS_AUDIT_FILE: path.join(OUT, 'audit-deny.jsonl'),
        FLOWLENS_AUTOSTART_DIR: AUTOSTART_DIR,
        FLOWLENS_NO_KEYCHAIN: '1',
        FLOWLENS_HERMES_BIN: FAKE,
        FLOWLENS_FAKE_HERMES_LOG: ARGV_LOG,
        // 故意不设 FLOWLENS_E2E_WRITE
      },
    });
    const firstLine = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => { deny.kill(); reject(new Error('桥接未响应：' + out)); }, 8000);
      deny.stdout.setEncoding('utf8');
      deny.stdout.on('data', c => {
        out += c;
        const idx = out.indexOf('\n');
        if (idx >= 0) { clearTimeout(timer); resolve(out.slice(0, idx)); }
      });
      deny.on('exit', code => { clearTimeout(timer); reject(new Error('桥接提前退出 code=' + code + '：' + out)); });
      deny.stdin.write(JSON.stringify({ id: 1, cmd: 'create_task', args: { board: 'dev', title: 'should be denied' } }) + '\n');
    });
    deny.kill();
    let msg = null;
    try { msg = JSON.parse(firstLine); } catch (_) {}
    assert(msg && msg.ok === false, '未授权写入应被桥接拒绝：' + firstLine);
  });

  let a, b;
  await step('create_task：通过 CLI --json 创建任务并回读数据库', async () => {
    a = await call('create_task', { board: 'dev', title: '写路径 E2E 父任务', body: '来自种子 e2e', assignee: 'manong', project: 'p_demo' });
    b = await call('create_task', { board: 'dev', title: '写路径 E2E 子任务', assignee: 'test-enginner' });
    assert(/^t_[0-9a-f]{8}$/.test(a.id), '返回任务号不合法：' + a.id);
    assert(a.status === 'ready', 'create 状态异常：' + a.status);
    const rows = q('SELECT id,title,status,assignee FROM tasks WHERE id IN (?,?)', a.id, b.id);
    assert(rows.length === 2, '数据库未落两条新任务');
    const rowA = rows.find(r => r.id === a.id);
    assert(rowA && rowA.title === '写路径 E2E 父任务' && rowA.assignee === 'manong', '新建任务字段不一致');
  });

  await step('task_link / task_unlink：建立与解除父子依赖并回读', async () => {
    const r1 = await call('task_link', { board: 'dev', parent: a.id, child: b.id });
    assert(r1.includes('已建立依赖'), 'link 文案异常：' + r1);
    assert(q('SELECT 1 AS x FROM task_links WHERE parent_id=? AND child_id=?', a.id, b.id).length === 1, 'task_links 未建立');
    const r2 = await call('task_unlink', { board: 'dev', parent: a.id, child: b.id });
    assert(r2.includes('已解除依赖'), 'unlink 文案异常：' + r2);
    assert(q('SELECT 1 AS x FROM task_links WHERE parent_id=? AND child_id=?', a.id, b.id).length === 0, 'task_links 未解除');
  });

  await step('task_action：评论 / 改派 / 优先级 / 阻塞 / 解除阻塞', async () => {
    await call('task_action', { board: 'dev', task_id: b.id, action: 'comment', payload: { text: '写路径 e2e 评论' } });
    assert(q('SELECT 1 AS x FROM task_comments WHERE task_id=? AND body=?', b.id, '写路径 e2e 评论').length === 1, '评论未写入');
    await call('task_action', { board: 'dev', task_id: b.id, action: 'reassign', payload: { to: 'manong', reason: 'e2e 改派' } });
    await call('task_action', { board: 'dev', task_id: b.id, action: 'priority', payload: { value: 7 } });
    await call('task_action', { board: 'dev', task_id: b.id, action: 'block', payload: { kind: 'needs_input', reason: '等确认' } });
    let r = q('SELECT status,block_kind,assignee,priority FROM tasks WHERE id=?', b.id)[0];
    assert(r.status === 'blocked' && r.block_kind === 'needs_input' && r.assignee === 'manong' && r.priority === 7, '动作回读不符：' + JSON.stringify(r));
    await call('task_action', { board: 'dev', task_id: b.id, action: 'unblock', payload: { reason: '已确认' } });
    r = q('SELECT status,block_kind FROM tasks WHERE id=?', b.id)[0];
    assert(r.status === 'ready' && r.block_kind === null, 'unblock 回读不符：' + JSON.stringify(r));
  });

  await step('task_action complete：不传 --force，状态变 done 且有完成事件', async () => {
    const msg = await call('task_action', { board: 'dev', task_id: a.id, action: 'complete', payload: { result: '通过', summary: 'e2e 完成总结' } });
    assert(String(msg).includes('completed') || String(msg).includes('完成'), 'complete 输出异常：' + msg);
    const r = q('SELECT status,result,completed_at FROM tasks WHERE id=?', a.id)[0];
    assert(r.status === 'done' && r.completed_at, 'complete 未落库：' + JSON.stringify(r));
    assert(q('SELECT 1 AS x FROM task_events WHERE task_id=? AND kind=?', a.id, 'done').length === 1, '完成事件缺失');
  });

  await step('task_action reopen-review：review 任务打回 ready 并留评论', async () => {
    const db = new DatabaseSync(dbPath);
    db.prepare("UPDATE tasks SET status='review' WHERE id=?").run(b.id);
    db.close();
    await call('task_action', { board: 'dev', task_id: b.id, action: 'request_changes', payload: { reason: '缺回归用例' } });
    const r = q('SELECT status FROM tasks WHERE id=?', b.id)[0];
    assert(r.status === 'ready', 'reopen-review 后状态异常：' + JSON.stringify(r));
    assert(q('SELECT 1 AS x FROM task_comments WHERE task_id=? AND body=?', b.id, '缺回归用例').length === 1, '打回原因未写评论');
  });

  await step('写路径链路安全：argv 无 --force，worker 环境变量已剥离，审计有记录', async () => {
    const argvLog = readFileSync(ARGV_LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert(argvLog.length >= 8, '假 CLI 调用次数过少：' + argvLog.length);
    assert(argvLog.every(e => e.argv[0] === 'kanban'), 'argv 前缀异常');
    assert(!argvLog.some(e => e.argv.includes('--force')), '出现 --force（禁止）');
    for (const e of argvLog) {
      const leak = e.env_leak || {};
      assert(!leak.HERMES_KANBAN_TASK && !leak.HERMES_KANBAN_DB && !leak.HERMES_DELEGATED_CHILD_CONTEXT, 'worker 环境变量泄漏进 CLI：' + JSON.stringify(e.argv));
    }
    const audit = readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert(audit.some(x => x.act === 'create_task' && x.ok === true), '审计缺 create_task：' + JSON.stringify(audit));
    const act = audit.filter(x => String(x.act || '').startsWith('task_action:'));
    assert(act.length >= 6, '审计缺动作记录：' + audit.length);
    assert(audit.every(x => x.ok === true), '写路径出现失败审计（不应有）：' + JSON.stringify(audit.filter(x => !x.ok)));
  });

  await step('真实 ~/.hermes 未被触碰：所有写入发生在临时 home', async () => {
    assert(seed.home.startsWith(os.tmpdir()), 'seed.home 不在临时目录');
    assert(!seed.home.startsWith(path.join(os.homedir(), '.hermes')), 'seed.home 指向真实看板');
  });

  console.log('seed-write OK');
} catch (e) {
  console.error('seed-write FAILED：' + e.message);
  process.exitCode = 1;
} finally {
  try { bridge.stdin.end(); } catch (_) {}
  await new Promise(r => setTimeout(r, 200));
  try { bridge.kill(); } catch (_) {}
  try { rmSync(ROOT, { recursive: true, force: true }); } catch (_) {}
}
