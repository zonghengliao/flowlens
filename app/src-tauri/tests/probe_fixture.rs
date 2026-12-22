//! End-to-end tests over a sanitized, self-contained Hermes fixture.
//!
//! Builds a tiny `~/.hermes`-shaped tree in a temp dir (kanban board DB, projects.db,
//! state.db), then drives the `flowlens-probe` binary through it via `FLOWLENS_HOME`
//! so the real read-only data layer is exercised without touching any live data.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

struct Fixture {
    root: PathBuf,
    home: PathBuf,
    state_db: PathBuf,
}

impl Fixture {
    fn probe(&self, args: &[&str]) -> Value {
        let out = Command::new(env!("CARGO_BIN_EXE_flowlens-probe"))
            .args(args)
            .env("FLOWLENS_HOME", &self.home)
            .env("CODEX_HOME", self.root.join("codex-none"))
            .output()
            .expect("spawn flowlens-probe");
        assert!(
            out.status.success(),
            "probe {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice(&out.stdout).unwrap_or_else(|e| {
            panic!(
                "probe {:?} printed non-JSON ({e}): {}",
                args,
                String::from_utf8_lossy(&out.stdout)
            )
        })
    }

    fn probe_stdout(&self, args: &[&str]) -> String {
        let out = Command::new(env!("CARGO_BIN_EXE_flowlens-probe"))
            .args(args)
            .env("FLOWLENS_HOME", &self.home)
            .env("CODEX_HOME", self.root.join("codex-none"))
            .output()
            .expect("spawn flowlens-probe");
        assert!(out.status.success(), "probe {:?} failed", args);
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn build_fixture(tag: &str) -> Fixture {
    let root = std::env::temp_dir().join(format!(
        "flowlens_fixture_{}_{}_{}",
        tag,
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&root);
    let home = root.join("hermes");
    let board_dir = home.join("kanban").join("boards").join("dev");
    let prof_dir = home.join("profiles").join("demo");
    std::fs::create_dir_all(&board_dir).unwrap();
    std::fs::create_dir_all(&prof_dir).unwrap();

    let state_db = prof_dir.join("state.db");
    let now = now();

    // ---- kanban.db ----
    {
        let con = rusqlite::Connection::open(board_dir.join("kanban.db")).unwrap();
        con.execute_batch(
            "CREATE TABLE tasks(
                id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, assignee TEXT,
                status TEXT NOT NULL, created_at INTEGER NOT NULL, started_at INTEGER,
                completed_at INTEGER, current_run_id INTEGER, workspace_path TEXT,
                branch_name TEXT, project_id TEXT, result TEXT, priority INTEGER DEFAULT 0);
             CREATE TABLE task_links(parent_id TEXT NOT NULL, child_id TEXT NOT NULL, PRIMARY KEY(parent_id, child_id));
             CREATE TABLE task_runs(
                id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, profile TEXT, status TEXT NOT NULL,
                started_at INTEGER NOT NULL, ended_at INTEGER, outcome TEXT, summary TEXT, error TEXT);
             CREATE TABLE task_events(
                id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, run_id INTEGER,
                kind TEXT NOT NULL, payload TEXT, created_at INTEGER NOT NULL);
             CREATE TABLE task_comments(
                id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, author TEXT NOT NULL,
                body TEXT NOT NULL, created_at INTEGER NOT NULL);",
        )
        .unwrap();
        let adm = serde_json::json!({"db": state_db.display().to_string(), "session_id": "s_run"})
            .to_string();
        con.execute_batch(&format!(
            "INSERT INTO tasks(id,title,body,assignee,status,created_at,started_at,completed_at,current_run_id,workspace_path,branch_name,project_id,result) VALUES
               ('t_a','Prepare data',NULL,'demo','done',1,2,3,NULL,'/tmp/ws','main','p_demo','done'),
               ('t_b','Task B',NULL,'demo','running',2,6,NULL,2,'/tmp/ws','main','p_demo',NULL),
               ('t_c','Follow-up',NULL,'demo','todo',3,NULL,NULL,NULL,'','','p_demo',NULL),
               ('t_d','Old card',NULL,'demo','archived',4,5,6,NULL,'','','p_demo',NULL),
               ('t_orphan','Stuck card',NULL,'demo','running',5,7,NULL,3,'','','p_demo',NULL),
               ('t_out','Parent outside',NULL,'demo','done',0,0,1,NULL,'','','p_other','done');
             INSERT INTO task_links VALUES('t_a','t_b'),('t_b','t_c'),('t_out','t_a');
             INSERT INTO task_runs VALUES
               (1,'t_a','demo','done',1,2,'completed','ok',NULL),
               (2,'t_b','demo','running',6,NULL,NULL,NULL,NULL),
               (3,'t_orphan','demo','running',7,8,'reclaimed',NULL,'boom');
             INSERT INTO task_events(task_id,run_id,kind,payload,created_at) VALUES
               ('t_b',2,'owner_admitted','{{}}',7),
               ('t_b',2,'heartbeat','{{}}',8);
             INSERT INTO task_comments(task_id,author,body,created_at) VALUES('t_a','demo','comment one',10);"
        ))
        .unwrap();
        // rewrite the owner_admitted event with the real state.db path
        con.execute(
            "UPDATE task_events SET payload=?1 WHERE kind='owner_admitted' AND task_id='t_b' AND created_at=7",
            rusqlite::params![adm],
        )
        .unwrap();
    }

    // ---- projects.db ----
    {
        let con = rusqlite::Connection::open(prof_dir.join("projects.db")).unwrap();
        con.execute_batch(
            "CREATE TABLE projects(id TEXT PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL,
                primary_path TEXT, board_slug TEXT, archived INTEGER DEFAULT 0);",
        )
        .unwrap();
        con.execute_batch(
            "INSERT INTO projects(id,slug,name,primary_path,board_slug) VALUES('p_demo','demo','Demo Project','/tmp/demo','dev');
             INSERT INTO projects(id,slug,name,primary_path,board_slug) VALUES('p_other','other','Other Project','/tmp/other','dev');",
        )
        .unwrap();
    }

    // ---- state.db ----
    {
        let con = rusqlite::Connection::open(&state_db).unwrap();
        con.execute_batch(
            "CREATE TABLE sessions(
                id TEXT PRIMARY KEY, title TEXT, source TEXT, model TEXT, started_at REAL,
                last_activity_at REAL, last_activity_description TEXT, end_reason TEXT,
                message_count INTEGER, tool_call_count INTEGER, ended_at REAL);
             CREATE TABLE session_admissions(
                seq INTEGER PRIMARY KEY, status TEXT NOT NULL, outcome TEXT, target_session_id TEXT NOT NULL);
             CREATE TABLE messages(
                id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL,
                tool_name TEXT, tool_call_id TEXT, content TEXT, tool_calls TEXT,
                timestamp REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1);",
        )
        .unwrap();
        con.execute_batch(&format!(
            "INSERT INTO sessions VALUES
               ('s_run','Task B','kanban','test-model',{now}-600,{now}-5,'running tests',NULL,4,1,NULL),
               ('s_done','Finished','local','test-model',{now}-900,{now}-100,'done',NULL,2,0,{now}-100),
               ('s_fail','Broken','local','test-model',{now}-900,{now}-60,'','error',2,0,NULL),
               ('s_old','Ancient failure','local','test-model',{now}-200000,{now}-190000,'','error',2,0,NULL);
             INSERT INTO session_admissions VALUES
               (1,'started',NULL,'s_run'),
               (2,'terminal','completed','s_done'),
               (3,'terminal','failed','s_fail'),
               (4,'terminal','failed','s_old');"
        ))
        .unwrap();
        let tcs = r#"[{"id":"c1","function":{"name":"terminal","arguments":"{\"command\":\"cargo test\"}"}}]"#;
        con.execute(
            "INSERT INTO messages(session_id,role,content,tool_calls,timestamp,active) VALUES('s_run','assistant',NULL,?1,?2,1)",
            rusqlite::params![tcs, (now - 10) as f64],
        )
        .unwrap();
        con.execute(
            "INSERT INTO messages(session_id,role,tool_call_id,content,timestamp,active) VALUES('s_run','tool','c1',?1,?2,1)",
            rusqlite::params![r#"{"exit_code":0,"output":"ok"}"#, (now - 8) as f64],
        )
        .unwrap();
        con.execute(
            "INSERT INTO messages(session_id,role,content,timestamp,active) VALUES('s_run','assistant','all green',?1,1)",
            rusqlite::params![(now - 6) as f64],
        )
        .unwrap();
    }

    Fixture {
        root,
        home,
        state_db,
    }
}

fn node<'a>(flow: &'a Value, id: &str) -> &'a Value {
    flow["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["id"] == id)
        .unwrap_or_else(|| panic!("node {id} missing"))
}

#[test]
fn boards_and_projects_from_fixture() {
    let fx = build_fixture("boards");
    let boards = fx.probe(&["boards"]);
    let dev = &boards.as_array().unwrap()[0];
    assert_eq!(dev["slug"], "dev");
    let st: Vec<(String, i64)> = dev["statuses"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| {
            (
                s["status"].as_str().unwrap().to_string(),
                s["count"].as_i64().unwrap(),
            )
        })
        .collect();
    assert!(st.contains(&("done".into(), 2)), "statuses: {st:?}");
    assert!(st.contains(&("running".into(), 2)));
    assert!(st.contains(&("todo".into(), 1)));
    assert!(st.contains(&("archived".into(), 1)));

    let projects = fx.probe(&["projects", "--board", "dev"]);
    let names: Vec<&str> = projects
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["Demo Project", "Other Project"]);
    assert_eq!(projects[0]["profile"], "demo");
}

#[test]
fn flow_shape_boundary_orphan_and_readonly() {
    let fx = build_fixture("flow");
    let board_db = fx
        .home
        .join("kanban")
        .join("boards")
        .join("dev")
        .join("kanban.db");
    let before = std::fs::metadata(&board_db).unwrap();
    let before_bytes = std::fs::read(&board_db).unwrap();

    // default: archived hidden (unless boundary)
    let f = fx.probe(&["flow", "--board", "dev", "--project", "p_demo"]);
    assert_eq!(f["project"]["name"], "Demo Project");
    let nodes = f["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 5, "4 visible + 1 boundary (archived dropped)");
    assert!(nodes.iter().all(|n| n["id"] != "t_d"));
    assert_eq!(f["edges"].as_array().unwrap().len(), 3);
    assert_eq!(
        f["edges"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["boundary"] == true)
            .count(),
        1
    );

    // archived included
    let fa = fx.probe(&[
        "flow",
        "--board",
        "dev",
        "--project",
        "p_demo",
        "--include-archived",
    ]);
    assert_eq!(fa["nodes"].as_array().unwrap().len(), 6);
    assert_eq!(node(&fa, "t_d")["status"], "archived");

    // boundary node
    let b = node(&f, "t_out");
    assert_eq!(b["boundary"], true);
    assert_eq!(b["status"], "done");

    // orphan running: current_run ended_at set
    assert_eq!(node(&f, "t_orphan")["orphan"], true);
    assert_eq!(node(&f, "t_b")["orphan"], false);

    // runs / events / comments attached
    let tb = node(&f, "t_b");
    assert_eq!(tb["runCount"], 1);
    assert_eq!(
        tb["events"].as_array().unwrap().len(),
        1,
        "heartbeat filtered out"
    );
    let ta = node(&f, "t_a");
    assert_eq!(ta["comments"].as_array().unwrap().len(), 1);
    assert_eq!(ta["runCount"], 1);
    // reclaimed run counts as a failure
    assert_eq!(node(&f, "t_orphan")["failures"], 1);

    // live activity comes from state.db via owner_admitted payload
    let act = &f["activity"];
    assert_eq!(act["taskId"], "t_b");
    assert_eq!(act["sessionId"], "s_run");
    let items = act["items"].as_array().unwrap();
    assert_eq!(items.len(), 2, "one tool call + one note: {items:?}");
    assert_eq!(items[0]["kind"], "tool");
    assert_eq!(items[0]["status"], "ok");
    assert_eq!(items[0]["tool"], "terminal");
    assert_eq!(items[1]["kind"], "note");
    assert_eq!(act["stats"]["ok"], 1);
    assert_eq!(act["stats"]["note"], 1);

    // read-only: DB bytes identical, no -wal/-shm side files created
    assert_eq!(before_bytes, std::fs::read(&board_db).unwrap());
    assert_eq!(before.len(), std::fs::metadata(&board_db).unwrap().len());
    assert!(!board_db.with_extension("db-wal").exists());
    assert!(!board_db.with_extension("db-shm").exists());
}

#[test]
fn activity_command_reduces_session() {
    let fx = build_fixture("activity");
    let out = fx.probe(&[
        "activity", "--board", "dev", "--task", "t_b", "--limit", "6",
    ]);
    assert_eq!(out["task"], "t_b");
    assert_eq!(out["sessionId"], "s_run");
    assert_eq!(out["total"], 2);
    assert_eq!(out["items"][0]["summary"], "cargo test");
    assert_eq!(out["session"]["model"], "test-model");
}

#[test]
fn live_only_running_and_recent_failures() {
    let fx = build_fixture("live");
    let d = fx.probe(&["live"]);
    assert_eq!(d["profilesScanned"], 1);
    let running = d["running"].as_array().unwrap();
    assert_eq!(running.len(), 1);
    assert_eq!(running[0]["sessionId"], "s_run");
    assert_eq!(
        running[0]["taskId"], "t_b",
        "kanban session title links back to running task"
    );
    let errors = d["errors"].as_array().unwrap();
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0]["sessionId"], "s_fail");
    let all: Vec<&str> = running
        .iter()
        .chain(errors.iter())
        .map(|s| s["sessionId"].as_str().unwrap())
        .collect();
    assert!(!all.contains(&"s_done"));
    assert!(!all.contains(&"s_old"));
}

#[test]
fn rev_is_stable_and_changes_on_write() {
    let fx = build_fixture("rev");
    let a = fx.probe_stdout(&["rev", "--board", "dev", "--project", "p_demo"]);
    let b = fx.probe_stdout(&["rev", "--board", "dev", "--project", "p_demo"]);
    assert_eq!(a, b);
    assert!(!a.is_empty());

    // append a comment (as Hermes would) and the fingerprint must move
    {
        let con = rusqlite::Connection::open(fx.home.join("kanban/boards/dev/kanban.db")).unwrap();
        con.execute(
            "INSERT INTO task_comments(task_id,author,body,created_at) VALUES('t_b','demo','more',99)",
            [],
        )
        .unwrap();
    }
    let c = fx.probe_stdout(&["rev", "--board", "dev", "--project", "p_demo"]);
    assert_ne!(a, c, "rev must change when comments are added");

    // state.db messages also move the rev (live activity delta)
    {
        let con = rusqlite::Connection::open(Path::new(&fx.state_db)).unwrap();
        con.execute(
            "INSERT INTO messages(session_id,role,content,timestamp,active) VALUES('s_run','assistant','next',?1,1)",
            rusqlite::params![now() as f64],
        )
        .unwrap();
    }
    let d = fx.probe_stdout(&["rev", "--board", "dev", "--project", "p_demo"]);
    assert_ne!(c, d, "rev must change when live session messages grow");
}

#[test]
fn missing_db_reports_clear_error() {
    let out = Command::new(env!("CARGO_BIN_EXE_flowlens-probe"))
        .args(["flow", "--board", "dev", "--project", "p_demo"])
        .env(
            "FLOWLENS_HOME",
            std::env::temp_dir().join("flowlens_definitely_missing_home"),
        )
        .output()
        .unwrap();
    assert!(!out.status.success());
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(err.contains("数据库不存在"), "unexpected stderr: {err}");
}
