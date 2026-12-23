// 可重复的走查种子数据：生成一个临时 HERMES_HOME（看板 / 项目 / 会话 / 归档 / 跨看板），
// 给 CI 的 seed-smoke 用；所有时间相对当前时刻，确保近 7 天 / 当天统计稳定。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function buildSeedHome(root) {
  rmSync(root, { recursive: true, force: true });
  const home = path.join(root, 'hermes');
  const config = path.join(root, 'config');
  const out = path.join(root, 'out');
  const boardDir = path.join(home, 'kanban/boards/dev');
  const boardDir2 = path.join(home, 'kanban/boards/ops');
  const profDir = path.join(home, 'profiles/laoliu');
  for (const d of [home, config, out, boardDir, boardDir2, profDir]) mkdirSync(d, { recursive: true });
  // 真实 hermes kanban 以 board.json 判断看板是否存在；写路径（真实 CLI）没有它会报 board does not exist。
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [slug, name] of [['dev', 'Dev'], ['ops', 'Ops']]) {
    writeFileSync(path.join(home, 'kanban/boards', slug, 'board.json'), JSON.stringify({
      slug, name, description: '', icon: '', color: '', default_workdir: '',
      project_id: null, created_at: nowSec, archived: false,
    }, null, 2));
  }
  const stateDb = path.join(profDir, 'state.db');
  const now = Math.floor(Date.now() / 1000);
  const D = n => now - Math.round(n * 86400);
  const H = n => now - Math.round(n * 3600);

  const sessions = (db) => db.exec(`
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

  /* 主看板 dev：覆盖 done / running / blocked / review / todo / archived，以及评论 / 事件 / 运行记录 */
  const dev = new DatabaseSync(path.join(boardDir, 'kanban.db'));
  dev.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, assignee TEXT,
      status TEXT NOT NULL, priority INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL, started_at INTEGER, completed_at INTEGER,
      workspace_kind TEXT DEFAULT 'scratch', workspace_path TEXT, branch_name TEXT,
      project_id TEXT, claim_expires INTEGER, result TEXT,
      consecutive_failures INTEGER DEFAULT 0, worker_pid INTEGER,
      last_failure_error TEXT, last_heartbeat_at INTEGER, current_run_id INTEGER, block_kind TEXT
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
  const insTask = dev.prepare(`INSERT INTO tasks(id,title,body,assignee,status,priority,created_at,started_at,completed_at,workspace_path,branch_name,project_id,claim_expires,result,last_failure_error,last_heartbeat_at,current_run_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insTask.run('t_d1', '支付回调幂等改造', '幂等键落库，补回归。', 'manong', 'done', 1, D(5), D(5) + 600, D(3), '/demo/oms', 'feat/pay-idem', 'p_demo', null, '回归通过', null, null, 1);
  insTask.run('t_d2', '库存预占服务', '下单预占库存，超时自动释放。', 'backend-developer', 'running', 2, D(2), H(0.5), null, '/demo/oms', 'feat/stock-hold', 'p_demo', null, null, null, now - 20, 3);
  insTask.run('t_d3', '对账任务调度', '日终对账与差异报告。', 'manong', 'blocked', 1, D(2), D(1), null, '/demo/oms', 'feat/recon-job', 'p_demo', null, null, '测试未通过：对账明细 3 条不一致', null, 4);
  insTask.run('t_d4', '验收：库存预占接口', '待验收用例。', 'test-enginner', 'review', 1, D(1), H(3), null, '/demo/oms', 'feat/stock-hold', 'p_demo', null, null, null, null, 5);
  insTask.run('t_d5', '看板筛选与视图', '筛选与保存视图。', 'frontend-developer', 'todo', 0, D(1), null, null, '', '', 'p_demo', null, null, null, null, null);
  insTask.run('t_a1', '归档任务 MES migration', '历史归档：MES 迁移方案与清理记录。', 'architect', 'archived', 0, D(20), D(20), D(18), '', '', 'p_demo', null, '已归档', null, null, null);
  dev.exec(`INSERT INTO task_links VALUES('t_d1','t_d2'),('t_d2','t_d3'),('t_d2','t_d4'),('t_d3','t_d5');`);
  const insRun = dev.prepare(`INSERT INTO task_runs(id,task_id,profile,status,started_at,ended_at,outcome,summary,error) VALUES(?,?,?,?,?,?,?,?,?)`);
  insRun.run(1, 't_d1', 'laoliu', 'done', D(5) + 620, D(3), 'completed', '幂等回归通过', null);
  insRun.run(3, 't_d2', 'laoliu', 'running', H(0.5), null, null, null, null);
  insRun.run(4, 't_d3', 'laoliu', 'failed', D(1), H(20), 'error', null, '测试未通过：对账明细 3 条不一致');
  insRun.run(5, 't_d4', 'laoliu', 'done', H(3), H(2), 'completed', '已提交验收', null);
  const insEv = dev.prepare(`INSERT INTO task_events(task_id,run_id,kind,payload,created_at) VALUES(?,?,?,?,?)`);
  insEv.run('t_d1', 1, 'done', JSON.stringify({ summary: '幂等回归通过' }), D(3));
  insEv.run('t_d2', 3, 'owner_admitted', JSON.stringify({ db: stateDb, session_id: 's_owner' }), H(0.5));
  for (let i = 8; i >= 1; i--) insEv.run('t_d2', 3, 'heartbeat', '{}', now - i * 300);
  insEv.run('t_d3', 4, 'blocked', JSON.stringify({ reason: '测试未通过：对账明细 3 条不一致' }), H(20));
  insEv.run('t_d4', 5, 'review_requested', '{}', H(2));
  const insC = dev.prepare('INSERT INTO task_comments(task_id,author,body,created_at) VALUES(?,?,?,?)');
  insC.run('t_d2', 'manong', '预占超时释放参考 t_d1 的幂等写法（结账关键字）。', H(0.4));
  insC.run('t_d4', 'test-enginner', '验收用例已补齐，等待确认。', H(1));
  dev.close();

  {
    const p = new DatabaseSync(path.join(profDir, 'projects.db'));
    p.exec(`CREATE TABLE projects(id TEXT PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL,
      description TEXT, icon TEXT, color TEXT, board_slug TEXT, primary_path TEXT,
      created_at INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0);`);
    p.prepare(`INSERT INTO projects(id,slug,name,description,board_slug,primary_path,created_at,archived) VALUES(?,?,?,?,?,?,?,0)`)
      .run('p_demo', 'oms', '订单履约中台', '订单、支付、库存、对账链路。', 'dev', '/demo/oms', D(30));
    p.prepare(`INSERT INTO projects(id,slug,name,description,board_slug,primary_path,created_at,archived) VALUES(?,?,?,?,?,?,?,0)`)
      .run('p_ops', 'ops', '运维看板', '只读巡检任务。', 'ops', '/demo/ops', D(20));
    p.close();
  }

  /* 第二看板 ops：验证全局搜索跨看板 */
  {
    const ops = new DatabaseSync(path.join(boardDir2, 'kanban.db'));
    ops.exec(`
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, assignee TEXT,
        status TEXT NOT NULL, priority INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL, started_at INTEGER, completed_at INTEGER,
        workspace_kind TEXT DEFAULT 'scratch', workspace_path TEXT, branch_name TEXT,
        project_id TEXT, claim_expires INTEGER, result TEXT,
        consecutive_failures INTEGER DEFAULT 0, worker_pid INTEGER,
        last_failure_error TEXT, last_heartbeat_at INTEGER, current_run_id INTEGER, block_kind TEXT);
      CREATE TABLE task_links(parent_id TEXT NOT NULL, child_id TEXT NOT NULL, PRIMARY KEY(parent_id, child_id));
      CREATE TABLE task_runs(id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, profile TEXT, status TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER, outcome TEXT, summary TEXT, error TEXT);
      CREATE TABLE task_events(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, run_id INTEGER, kind TEXT NOT NULL, payload TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE task_comments(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
    `);
    ops.prepare(`INSERT INTO tasks(id,title,body,assignee,status,priority,created_at,completed_at,project_id,result) VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run('t_ops1', '跨看板唯一词：夜间巡检', '另一看板的只读巡检任务。', 'laoliu', 'done', 0, D(2), D(1), 'p_ops', '巡检完成');
    ops.close();
  }

  /* 会话用量：2 条窗口内（1 归属看板、1 未归属）+ 1 条 10 天前（排除），缓存写 0（未上报） */
  {
    const db = new DatabaseSync(stateDb);
    sessions(db);
    const ins = db.prepare(`INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    ins.run('s_owner', '库存预占服务', 'kanban', 'deepseek-flash', H(0.5), now - 20, '正在运行 cargo test', null, 18, 9, null, 120000, 8000, 60000, 0, 2000, 0.032, null);
    ins.run('s_other', '未归属会话', 'desktop', 'deepseek-flash', D(1), D(1) + 1800, '完成', null, 12, 4, D(1) + 1800, 40000, 4000, 10000, 0, 500, 0.015, null);
    ins.run('s_old', '十天前会话', 'desktop', 'deepseek-flash', D(10), D(10) + 600, '完成', null, 5, 1, D(10) + 600, 9000, 900, 0, 0, 0, 0.003, null);
    db.prepare(`INSERT INTO session_admissions VALUES(?,?,?,?)`).run(1, 'started', null, 's_owner');
    db.close();
  }
  return { home, config, out, now };
}
