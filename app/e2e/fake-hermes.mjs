#!/usr/bin/env node
// 测试用 Hermes CLI 替身：只实现 kanban 写子命令，把结果真正落进临时看板的 SQLite。
// 目的：让写路径 e2e 在 CI 上不依赖本机 Hermes 安装，同时仍然走「FlowLens → 子进程 argv → 看板数据库 → 回读」全链路。
// 仅当 FlowLens 以 FLOWLENS_HERMES_BIN 指向本文件时才会被调用。
import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const argv = process.argv.slice(2);
if (process.env.FLOWLENS_FAKE_HERMES_LOG) {
  appendFileSync(process.env.FLOWLENS_FAKE_HERMES_LOG, JSON.stringify({
    argv,
    env_leak: {
      HERMES_KANBAN_TASK: process.env.HERMES_KANBAN_TASK || '',
      HERMES_KANBAN_DB: process.env.HERMES_KANBAN_DB || '',
      HERMES_DELEGATED_CHILD_CONTEXT: process.env.HERMES_DELEGATED_CHILD_CONTEXT || '',
    },
  }) + '\n');
}
function die(msg) { process.stderr.write(msg + '\n'); process.exit(1); }
if (argv[0] !== 'kanban') die('fake-hermes: 只支持 kanban 子命令');

let board = '';
let i = 1;
if (argv[i] === '--board') { board = argv[i + 1] || ''; i += 2; }
if (!board) die('fake-hermes: 缺少 --board');
const root = process.env.HERMES_KANBAN_HOME || (process.env.HERMES_HOME
  ? path.join(process.env.HERMES_HOME, 'kanban') : '');
if (!root) die('fake-hermes: 未设置 HERMES_KANBAN_HOME / HERMES_HOME');
const boardDir = path.join(root, 'kanban', 'boards', board);
if (!existsSync(path.join(boardDir, 'board.json'))) die(`kanban: board '${board}' does not exist.`);
const db = new DatabaseSync(path.join(boardDir, 'kanban.db'));
const now = Math.floor(Date.now() / 1000);
const action = argv[i++];
const rest = argv.slice(i);

function positional(parts) {
  const out = []; let end = false;
  for (const p of parts) {
    if (end) { out.push(p); continue; }
    if (p === '--') { end = true; continue; }
    if (p.startsWith('-')) continue;
    out.push(p);
  }
  return out;
}
function opt(name) {
  const k = rest.indexOf(name);
  if (k < 0) return null;
  return rest[k + 1] ?? '';
}
function task(id) {
  const r = db.prepare('SELECT id,status FROM tasks WHERE id=?').get(id);
  if (!r) die(`kanban: task '${id}' not found`);
  return r;
}
function takeFlag(name) { return rest.includes(name); }

if (action === 'create') {
  const title = positional(rest.filter((x, idx) => {
    const prev = rest[idx - 1];
    return !['--assignee', '--body', '--project', '--project-id', '--model', '--provider', '--created-by', '--skills'].includes(prev);
  })).pop();
  if (!title) die('kanban: create 缺少标题');
  const id = 't_' + crypto.randomBytes(4).toString('hex');
  const assignee = opt('--assignee') || opt('--to') || '';
  const body = opt('--body') || '';
  const project = opt('--project') || opt('--project-id') || '';
  db.prepare(`INSERT INTO tasks(id,title,body,assignee,status,priority,created_at,project_id)
    VALUES(?,?,?,?,?,?,?,?)`).run(id, title, body, assignee, assignee ? 'ready' : 'todo', 0, now, project);
  process.stdout.write(JSON.stringify({
    id, title, status: assignee ? 'ready' : 'todo', assignee: assignee || null,
    project_id: project || null, completion_contract: 'local-only',
  }) + '\n');
} else if (action === 'link' || action === 'unlink') {
  const [parent, child] = positional(rest);
  task(parent); task(child);
  if (action === 'link') {
    db.prepare('INSERT OR IGNORE INTO task_links(parent_id,child_id) VALUES(?,?)').run(parent, child);
    process.stdout.write(`linked ${parent} -> ${child}\n`);
  } else {
    db.prepare('DELETE FROM task_links WHERE parent_id=? AND child_id=?').run(parent, child);
    process.stdout.write(`unlinked ${parent} -> ${child}\n`);
  }
} else if (action === 'comment') {
  const id = positional(rest)[0];
  task(id);
  const text = rest.slice(rest.indexOf(id) + 1).filter(x => x !== '--json').join(' ').trim();
  if (!text) die('kanban: comment 缺少内容');
  db.prepare('INSERT INTO task_comments(task_id,author,body,created_at) VALUES(?,?,?,?)')
    .run(id, 'flowlens', text, now);
  process.stdout.write('comment added\n');
} else if (action === 'complete') {
  const id = positional(rest)[0];
  const t = task(id);
  if (t.status === 'running' && !takeFlag('--force')) {
    // 与真实 CLI 一致：不传 --force 不覆盖在跑的认领（测试里验证 FlowLens 永远不传）
    die('kanban: task is currently running; use --force to override');
  }
  const result = opt('--result') || null;
  const summary = opt('--summary') || null;
  db.prepare(`UPDATE tasks SET status='done', completed_at=?, result=COALESCE(?, result),
    last_failure_error=NULL WHERE id=?`).run(now, summary || result, id);
  if (summary) {
    db.prepare('INSERT INTO task_events(task_id,kind,payload,created_at) VALUES(?,?,?,?)')
      .run(id, 'done', JSON.stringify({ summary }), now);
  }
  process.stdout.write(`completed ${id}\n`);
} else if (action === 'reopen-review') {
  const id = positional(rest)[0];
  task(id);
  const reason = opt('--reason');
  if (!reason) die('kanban: reopen-review 需要 --reason');
  db.prepare(`UPDATE tasks SET status='ready', completed_at=NULL WHERE id=?`).run(id);
  db.prepare('INSERT INTO task_comments(task_id,author,body,created_at) VALUES(?,?,?,?)')
    .run(id, 'flowlens', reason, now);
  process.stdout.write(`reopened ${id}\n`);
} else if (action === 'unblock') {
  const id = positional(rest)[0];
  task(id);
  const reason = opt('--reason');
  db.prepare(`UPDATE tasks SET status=?, block_kind=NULL WHERE id=?`)
    .run(opt('--to') || 'ready', id);
  if (reason) db.prepare('INSERT INTO task_comments(task_id,author,body,created_at) VALUES(?,?,?,?)')
    .run(id, 'flowlens', reason, now);
  process.stdout.write(`unblocked ${id}\n`);
} else if (action === 'block') {
  const id = positional(rest)[0];
  task(id);
  const kind = opt('--kind');
  const idx = rest.indexOf(id);
  const reason = rest.slice(idx + 1).filter((x, k, a) => x !== '--kind' && a[k - 1] !== '--kind' && x !== '--json').join(' ').trim();
  if (!reason) die('kanban: block 需要原因');
  db.prepare(`UPDATE tasks SET status='blocked', block_kind=?, last_failure_error=? WHERE id=?`)
    .run(kind || 'needs_input', reason, id);
  process.stdout.write(`blocked ${id}\n`);
} else if (action === 'promote') {
  const id = positional(rest)[0];
  task(id);
  db.prepare(`UPDATE tasks SET status='ready' WHERE id=?`).run(id);
  process.stdout.write(`promoted ${id}\n`);
} else if (action === 'reassign') {
  const id = positional(rest)[0];
  task(id);
  const to = positional(rest)[1];
  if (!to) die('kanban: reassign 缺少目标');
  db.prepare('UPDATE tasks SET assignee=? WHERE id=?').run(to === 'none' ? '' : to, id);
  process.stdout.write(`reassigned ${id} -> ${to}\n`);
} else if (action === 'set-model') {
  const id = positional(rest)[0];
  task(id);
  process.stdout.write(`model updated ${id}\n`);
} else if (action === 'edit') {
  const id = positional(rest)[0];
  task(id);
  const pr = opt('--priority');
  if (pr != null) db.prepare('UPDATE tasks SET priority=? WHERE id=?').run(Number(pr), id);
  process.stdout.write(`edited ${id}\n`);
} else if (action === 'archive') {
  const id = positional(rest)[0];
  task(id);
  db.prepare(`UPDATE tasks SET status='archived', completed_at=COALESCE(completed_at, ?) WHERE id=?`).run(now, id);
  process.stdout.write(`archived ${id}\n`);
} else {
  die(`fake-hermes: 未实现的子命令 ${action || '(空)'}`);
}
db.close();
