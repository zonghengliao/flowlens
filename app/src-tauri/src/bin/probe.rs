//! hermes-flow-probe: headless CLI over the same read-only data layer (milestone M0).
//!
//!   hermes-flow-probe boards
//!   hermes-flow-probe projects --board dev
//!   hermes-flow-probe flow --board dev --project p_demo [--include-archived]
//!   hermes-flow-probe activity --board dev --task t_demo [--limit 6]
//!   hermes-flow-probe rev --board dev --project p_demo
use hermes_flow_lib::{hermes, model};
use std::time::Instant;

fn arg(args: &[String], key: &str) -> Option<String> {
    args.iter().position(|a| a == key).and_then(|i| args.get(i + 1)).cloned()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cmd = args.first().cloned().unwrap_or_default();
    let rest: Vec<String> = args.iter().skip(1).cloned().collect();
    let res = match cmd.as_str() {
        "boards" => cmd_boards(),
        "projects" => cmd_projects(&rest),
        "flow" => cmd_flow(&rest),
        "activity" => cmd_activity(&rest),
        "rev" => cmd_rev(&rest),
        "live" => cmd_live(),
        _ => Err("用法：hermes-flow-probe <boards|projects|flow|activity|rev|live> [--board dev] [--project p_x] [--task t_x] [--limit 6]".into()),
    };
    if let Err(e) = res {
        eprintln!("error: {}", e);
        std::process::exit(1);
    }
}

fn print_json<T: serde::Serialize>(v: &T) {
    println!("{}", serde_json::to_string_pretty(v).unwrap_or_default());
}

fn cmd_boards() -> Result<(), String> {
    let t = Instant::now();
    let b = hermes::list_boards()?;
    print_json(&b);
    eprintln!("boards={} in {} ms", b.len(), t.elapsed().as_millis());
    Ok(())
}

fn cmd_projects(args: &[String]) -> Result<(), String> {
    let board = arg(args, "--board").unwrap_or_else(|| "dev".into());
    let p = hermes::list_projects(&board)?;
    print_json(&p);
    eprintln!("projects={} on board {}", p.len(), board);
    Ok(())
}

fn cmd_flow(args: &[String]) -> Result<(), String> {
    let board = arg(args, "--board").unwrap_or_else(|| "dev".into());
    let project = arg(args, "--project").ok_or("flow 需要 --project")?;
    let include_archived = args.iter().any(|a| a == "--include-archived");
    let t = Instant::now();
    let mut f = hermes::get_flow(&board, &project)?;
    let ms = t.elapsed().as_millis();
    if !include_archived {
        // default: hidden archived nodes are dropped unless they are boundary nodes
        let keep: std::collections::BTreeSet<String> = f
            .nodes
            .iter()
            .filter(|n| include_archived || n.boundary || n.status != "archived")
            .map(|n| n.id.clone())
            .collect();
        f.nodes.retain(|n| keep.contains(&n.id));
        f.edges.retain(|e| keep.contains(&e.source) && keep.contains(&e.target));
    }
    let boundary = f.nodes.iter().filter(|n| n.boundary).count();
    let visible_edges = f.edges.len();
    let pe = f.edges.iter().filter(|e| !e.boundary).count();
    print_json(&f);
    eprintln!(
        "nodes={} boundary={} projectEdges={} visibleEdges={} activity={} in {} ms",
        f.nodes.len(),
        boundary,
        pe,
        visible_edges,
        f.activity.as_ref().map(|a| a.total).unwrap_or(0),
        ms
    );
    Ok(())
}

fn cmd_activity(args: &[String]) -> Result<(), String> {
    let board = arg(args, "--board").unwrap_or_else(|| "dev".into());
    let task = arg(args, "--task").ok_or("activity 需要 --task")?;
    let limit: usize = arg(args, "--limit").and_then(|s| s.parse().ok()).unwrap_or(6);
    let t = Instant::now();
    let Some((run_id, db, sid, ws)) = hermes::task_session(&board, &task)? else {
        return Err(format!("任务 {} 没有 owner_admitted 会话记录", task));
    };
    let (mut items, stats, sess) = hermes_flow_lib::activity::build_activity(&db, &sid, &ws)?;
    let total = items.len();
    let ms = t.elapsed().as_millis();
    if items.len() > limit {
        items = items.split_off(items.len() - limit);
    }
    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Out<'a> {
        task: &'a str,
        run_id: i64,
        session_id: &'a str,
        db: String,
        total: usize,
        stats: model::Stats,
        session: Option<model::SessionMeta>,
        items: Vec<model::Item>,
    }
    print_json(&Out {
        task: &task,
        run_id,
        session_id: &sid,
        db: db.display().to_string(),
        total,
        stats,
        session: sess,
        items,
    });
    eprintln!("activity total={} shown={} in {} ms", total, limit.min(total), ms);
    Ok(())
}

fn cmd_rev(args: &[String]) -> Result<(), String> {
    let board = arg(args, "--board").unwrap_or_else(|| "dev".into());
    let project = arg(args, "--project").ok_or("rev 需要 --project")?;
    let t = Instant::now();
    let r = hermes::flow_rev(&board, &project)?;
    println!("{}", r);
    eprintln!("rev in {} ms", t.elapsed().as_millis());
    Ok(())
}

fn cmd_live() -> Result<(), String> {
    let t = Instant::now();
    let d = hermes_flow_lib::live::list_live()?;
    print_json(&d);
    eprintln!(
        "live running={} errors={} profiles={} in {} ms",
        d.running.len(),
        d.errors.len(),
        d.profiles_scanned,
        t.elapsed().as_millis()
    );
    Ok(())
}
