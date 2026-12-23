//! flowlens-probe: headless CLI over the same read-only data layer (milestone M0).
//!
//!   flowlens-probe boards
//!   flowlens-probe projects --board dev
//!   flowlens-probe flow --board dev --project p_demo [--include-archived]
//!   flowlens-probe activity --board dev --task t_demo [--limit 6]
//!   flowlens-probe rev --board dev --project p_demo
use flowlens_lib::{hermes, model};
use std::time::Instant;

fn arg(args: &[String], key: &str) -> Option<String> {
    args.iter()
        .position(|a| a == key)
        .and_then(|i| args.get(i + 1))
        .cloned()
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
        "test" => cmd_test(&rest),
        "rboards" => cmd_rboards(&rest),
        "rprojects" => cmd_rprojects(&rest),
        "rflow" => cmd_rflow(&rest),
        "rrev" => cmd_rrev(&rest),
        "rlive" => cmd_rlive(&rest),
        "settings" => cmd_settings(&rest),
        _ => Err("用法：flowlens-probe <boards|projects|flow|activity|rev|live|test|rboards|rprojects|rflow|rrev|rlive|settings> [--board dev] [--project p_x] [--task t_x] [--limit 6]".into()),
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
        f.edges
            .retain(|e| keep.contains(&e.source) && keep.contains(&e.target));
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
    let limit: usize = arg(args, "--limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(6);
    let t = Instant::now();
    let Some((run_id, db, sid, ws)) = hermes::task_session(&board, &task)? else {
        return Err(format!("任务 {} 没有 owner_admitted 会话记录", task));
    };
    let (mut items, stats, sess) = flowlens_lib::activity::build_activity(&db, &sid, &ws)?;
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
    eprintln!(
        "activity total={} shown={} in {} ms",
        total,
        limit.min(total),
        ms
    );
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
    let d = flowlens_lib::live::list_live()?;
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

fn remote_from(args: &[String]) -> Result<flowlens_lib::remote::Remote, String> {
    let url = arg(args, "--url")
        .or_else(|| std::env::var("FLOWLENS_REMOTE_URL").ok())
        .unwrap_or_default();
    let tok = arg(args, "--token")
        .or_else(|| std::env::var("FLOWLENS_REMOTE_TOKEN").ok())
        .unwrap_or_default();
    let allow_insecure = args.iter().any(|a| a == "--allow-insecure");
    flowlens_lib::remote::Remote::new(&url, &tok, allow_insecure)
}

fn cmd_test(args: &[String]) -> Result<(), String> {
    let url = arg(args, "--url")
        .or_else(|| std::env::var("FLOWLENS_REMOTE_URL").ok())
        .unwrap_or_default();
    let tok = arg(args, "--token")
        .or_else(|| std::env::var("FLOWLENS_REMOTE_TOKEN").ok())
        .unwrap_or_default();
    let allow_insecure = args.iter().any(|a| a == "--allow-insecure");
    let rep = flowlens_lib::remote::test(&url, &tok, allow_insecure)?;
    print_json(&rep);
    Ok(())
}

fn cmd_rboards(args: &[String]) -> Result<(), String> {
    let r = remote_from(args)?;
    print_json(&flowlens_lib::remote::list_boards(&r)?);
    Ok(())
}

fn cmd_rprojects(args: &[String]) -> Result<(), String> {
    let r = remote_from(args)?;
    let board = arg(args, "--board").unwrap_or_else(|| "dev".into());
    print_json(&flowlens_lib::remote::list_projects(&r, &board)?);
    Ok(())
}

fn cmd_rrev(args: &[String]) -> Result<(), String> {
    let r = remote_from(args)?;
    let board = arg(args, "--board").unwrap_or_else(|| "dev".into());
    let project = arg(args, "--project").ok_or("rrev 需要 --project")?;
    let t = Instant::now();
    println!("{}", flowlens_lib::remote::flow_rev(&r, &board, &project)?);
    eprintln!("rrev in {} ms", t.elapsed().as_millis());
    Ok(())
}

fn cmd_rflow(args: &[String]) -> Result<(), String> {
    let r = remote_from(args)?;
    let board = arg(args, "--board").unwrap_or_else(|| "dev".into());
    let project = arg(args, "--project").ok_or("rflow 需要 --project")?;
    let t = Instant::now();
    let f = flowlens_lib::remote::get_flow(&r, &board, &project)?;
    let ms = t.elapsed().as_millis();
    let boundary = f.nodes.iter().filter(|n| n.boundary).count();
    let pe = f.edges.iter().filter(|e| !e.boundary).count();
    print_json(&f);
    eprintln!(
        "remote nodes={} boundary={} projectEdges={} edges={} activity={} in {} ms",
        f.nodes.len(),
        boundary,
        pe,
        f.edges.len(),
        f.activity.as_ref().map(|a| a.total).unwrap_or(0),
        ms
    );
    Ok(())
}

fn cmd_rlive(args: &[String]) -> Result<(), String> {
    let r = remote_from(args)?;
    let boards: Vec<String> = flowlens_lib::remote::list_boards(&r)?
        .into_iter()
        .map(|b| b.slug)
        .collect();
    let t = Instant::now();
    let d = flowlens_lib::remote::list_live(&r, &boards)?;
    print_json(&d);
    eprintln!(
        "rlive running={} errors={} profiles={} in {} ms",
        d.running.len(),
        d.errors.len(),
        d.profiles_scanned,
        t.elapsed().as_millis()
    );
    Ok(())
}

fn cmd_settings(args: &[String]) -> Result<(), String> {
    if args.iter().any(|a| a == "--save") {
        /* 安全线（2026-12-23）：现场排查试写一律落临时配置，别改到真实 settings.json */
        let isolated = std::env::var("FLOWLENS_SETTINGS")
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
        if !isolated && !args.iter().any(|a| a == "--allow-real") {
            return Err(format!(
                "拒绝写真实配置：请先 export FLOWLENS_SETTINGS=<临时文件>，或显式加 --allow-real（真实落点 {}）",
                flowlens_lib::settings::settings_path().display()
            ));
        }
        let mode = arg(args, "--mode").unwrap_or_else(|| "local".into());
        let url = arg(args, "--url").unwrap_or_default();
        let tok = arg(args, "--token");
        let allow_insecure = args.iter().any(|a| a == "--allow-insecure");
        let s = flowlens_lib::settings::save(&mode, &url, tok.as_deref(), allow_insecure)?;
        print_json(&s.view());
    } else {
        print_json(&flowlens_lib::settings::load().view());
    }
    Ok(())
}
