// 只读校验（阶段 1 验收）：把本机真实 kanban.db 复制到一个临时 FLOWLENS_HOME，
// 回放走查（clickthrough.mjs）真实调用过的只读命令，校验整个数据目录在命令前后完全一致
// （文件清单 + 大小 + sha256 + mtime 无变化），证明「打开 / 切换 / 轮询」不写库。
//
// 跑法：
//   cd app && node e2e/clickthrough.mjs --out <目录>          # 生成 <目录>/bridge-calls.json
//   node e2e/readonly-check.mjs --calls <目录>/bridge-calls.json [--home <空目录>] [--audit <审计文件>]
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const BRIDGE = path.join(APP, 'src-tauri/target/release/flowlens-bridge');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : '';
};
const callsFile = arg('--calls');
if (!callsFile || !existsSync(callsFile)) {
  console.error('用法：node e2e/readonly-check.mjs --calls <bridge-calls.json> [--home <空目录>] [--audit <审计文件>]');
  process.exit(2);
}
if (!existsSync(BRIDGE)) {
  console.error('找不到 flowlens-bridge，先跑：cargo build --release --bin flowlens-bridge');
  process.exit(2);
}
const SRC = path.join(process.env.HOME || '', '.hermes');
const ownHome = !arg('--home');
const home = ownHome ? mkdtempSync(path.join(os.tmpdir(), 'fl-ro-')) : path.resolve(arg('--home'));
const ownAudit = !arg('--audit');
const auditFile = ownAudit ? path.join(mkdtempSync(path.join(os.tmpdir(), 'fl-ro-audit-')), 'audit.jsonl') : path.resolve(arg('--audit'));
const cleanup = () => {
  if (ownHome) rmSync(home, { recursive: true, force: true });
  if (ownAudit) rmSync(path.dirname(auditFile), { recursive: true, force: true });
};

/* 本机真实看板数据在 ~/.hermes/kanban/（boards/<board>/kanban.db + current），
   按 FLOWLENS_HOME 的口径整棵复制到临时目录，再让 bridge 指向它。 */
const SRC_KANBAN = path.join(SRC, 'kanban');
const copied = [];
if (existsSync(SRC_KANBAN)) {
  cpSync(SRC_KANBAN, path.join(home, 'kanban'), { recursive: true });
  copied.push('kanban/');
}
if (!copied.length) {
  console.error('没找到本机看板数据目录：' + SRC_KANBAN);
  cleanup();
  process.exit(2);
}

function snap(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      const st = statSync(p);
      out[path.relative(dir, p)] = {
        size: st.size,
        mtimeMs: Math.round(st.mtimeMs),
        sha: createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16),
      };
    }
  };
  walk(dir);
  return out;
}

const before = snap(home);
const calls = JSON.parse(readFileSync(callsFile, 'utf8'));
if (!Array.isArray(calls) || !calls.length) {
  console.error('calls 文件为空或格式不对：' + callsFile);
  cleanup();
  process.exit(2);
}

const bridge = spawn(BRIDGE, [], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, FLOWLENS_HOME: home, FLOWLENS_AUDIT_FILE: auditFile },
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
    try {
      msg = JSON.parse(line);
    } catch (_) {
      continue;
    }
    const p = pending.get(msg.id);
    if (!p) continue;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.data);
    else p.reject(new Error(msg.error || 'bridge error'));
  }
});
function call(cmd, args) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('timeout 15s'));
    }, 15000);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    bridge.stdin.write(JSON.stringify({ id, cmd, args: args || {} }) + '\n');
  });
}

let okCount = 0;
const errs = [];
for (const c of calls) {
  try {
    await call(c.cmd, c.args || {});
    okCount++;
  } catch (e) {
    errs.push({ cmd: c.cmd, err: String(e.message || e).slice(0, 120) });
  }
}
await new Promise((r) => setTimeout(r, 300));
bridge.kill();

const after = snap(home);
const files = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
/* SQLite 的 -shm 是共享内存读缓存（不承载业务数据，只随读连接刷新索引），
   业务写入一定会落到 kanban.db 或其 -wal：这两者要求逐字节一致，-shm 只记不判。
   另外：读打开一个原本没有 -wal 的 WAL 库时，SQLite 可能建出 0 字节的 -wal 占位文件
   （不含任何页/数据）；只对「新建且 0 字节」的 -wal 记而不判，非空/变化/删除仍算 diff。 */
const isSharedMem = (f) => f.endsWith('-shm');
const isEmptyWalCreated = (f, a, b) => f.endsWith('-wal') && !a && !!b && b.size === 0;
const diff = [];
const ignored = [];
const ignoredWal = [];
for (const f of files) {
  const a = before[f];
  const b = after[f];
  if (isSharedMem(f)) {
    ignored.push({ file: f, sizeSame: !!a && !!b && a.size === b.size, shaSame: !!a && !!b && a.sha === b.sha });
    continue;
  }
  if (isEmptyWalCreated(f, a, b)) { ignoredWal.push({ file: f, kind: 'created-empty-wal', after: b }); continue; }
  if (!a) diff.push({ file: f, kind: 'created', after: b });
  else if (!b) diff.push({ file: f, kind: 'deleted', before: a });
  else if (a.size !== b.size || a.mtimeMs !== b.mtimeMs || a.sha !== b.sha) diff.push({ file: f, kind: 'changed', before: a, after: b });
}
const summary = {
  ok: diff.length === 0,
  copied,
  calls: calls.length,
  callsOk: okCount,
  callsErr: errs.length,
  errSample: errs.slice(0, 5),
  files: files.length,
  unchanged: files.length - diff.length - ignored.length - ignoredWal.length,
  ignoredSharedMem: ignored,
  ignoredEmptyWal: ignoredWal,
  diff,
};
console.log(JSON.stringify(summary, null, 1));
cleanup();
process.exit(summary.ok ? 0 : 1);
