#!/usr/bin/env python3
"""Build flow-data.json for the Hermes Flow UI prototype.

Read-only: opens kanban.db / projects.db / state.db with mode=ro + query_only.
Usage: python3 build_data.py [--board dev] [--project p_demo] [-o flow-data.json]
"""
from __future__ import annotations

import argparse
import json
import re
import sqlite3
import time
from pathlib import Path

HERMES = Path.home() / ".hermes"

STATUS_LABEL = {
    "triage": "待分诊", "todo": "待办", "scheduled": "已排期", "ready": "就绪",
    "running": "执行中", "blocked": "阻塞", "review": "待审", "done": "已完成",
    "archived": "已归档",
}

EVENT_LABEL = {
    "created": "创建任务", "dependency_wait": "等待依赖", "promoted": "进入就绪",
    "claimed": "领取任务", "spawned": "启动 worker", "owner_admitted": "会话就绪",
    "worker_bound": "绑定 worker", "worker_result": "worker 返回", "completed": "完成",
    "crashed": "崩溃", "timed_out": "超时", "gave_up": "放弃", "reclaimed": "回收",
    "rate_limited": "限流", "blocked": "阻塞", "unblocked": "解除阻塞",
    "commented": "评论", "edited": "编辑", "specified": "补充规格",
    "decomposed": "拆卡", "linked": "关联任务", "unlinked": "取消关联",
    "archived": "归档", "respawn_guarded": "重派保护", "terminal_worker_reaped": "清理进程",
    "block_loop_detected": "循环阻塞", "status": "状态变更", "attached": "附件",
    "worker_lost": "worker 失联", "worker_started": "worker 启动",
}
EVENT_TONE = {
    "completed": "ok", "worker_result": "ok", "promoted": "info", "claimed": "info",
    "owner_admitted": "info", "spawned": "info", "worker_bound": "info",
    "created": "neutral", "commented": "neutral", "edited": "neutral", "linked": "neutral",
    "unlinked": "neutral", "specified": "neutral", "decomposed": "neutral",
    "dependency_wait": "warn", "blocked": "bad", "crashed": "bad", "timed_out": "bad",
    "gave_up": "bad", "reclaimed": "warn", "rate_limited": "warn", "status": "info",
    "archived": "neutral", "respawn_guarded": "warn", "terminal_worker_reaped": "warn",
    "block_loop_detected": "bad", "worker_lost": "bad", "attached": "neutral",
    "unblocked": "info", "worker_started": "info",
}
BAD_OUTCOMES = {"crashed", "timed_out", "gave_up", "spawn_failed", "rate_limited", "blocked", "reclaimed"}


def ro_conn(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA query_only=ON")
    con.execute("PRAGMA busy_timeout=3000")
    return con


def trim(s: str | None, n: int) -> str:
    s = (s or "").strip()
    return s if len(s) <= n else s[: n - 1] + "…"


def rel_path(p: str, ws: str) -> str:
    p = str(p or "")
    if ws and p.startswith(ws.rstrip("/") + "/"):
        p = p[len(ws.rstrip("/")) + 1:]
    parts = p.split("/")
    if len(parts) > 4:
        p = "…/" + "/".join(parts[-3:])
    return p


def clean_cmd(cmd: str) -> str:
    line = " ".join(str(cmd or "").strip().splitlines()[:1])
    parts = [x.strip() for x in re.split(r"\s*&&\s*", line)]
    keep = [x for x in parts if not re.match(r"^(cd|export|source|set -|unset|true|echo)\b", x)]
    s = " && ".join(keep) if keep else line
    s = re.sub(r"\s*2?>&?1?\s*\|\s*tail\s+-\d+\s*$", "", s)
    s = re.sub(r"\s*\|\s*tail\s+-\d+\s*$", "", s)
    return trim(s, 160)


def summarize(name: str, args: dict, ws: str) -> str:
    if name == "terminal":
        return clean_cmd(args.get("command", ""))
    if name in ("patch", "write_file", "read_file"):
        rel = rel_path(args.get("path", ""), ws)
        return f"{name} {rel}" if rel else name
    if name == "search_files":
        return f"search {str(args.get('pattern', ''))[:40]}"
    for k in ("path", "command", "query", "prompt", "title"):
        if k in args:
            return f"{name} {str(args[k])[:70]}"
    return name


def classify(tool: str, res: dict):
    """Return (status, info). info only carries what the drawer needs."""
    if tool == "terminal":
        code = res.get("exit_code")
        err = res.get("error")
        ok = (code in (0, None)) and not err
        info = {"exit": code}
        if not ok:
            out = (res.get("output") or "") + (("\n" + str(err)) if err else "")
            lines = out.strip().splitlines()
            info["tail"] = trim("\n".join(lines[-8:]), 900)
        return ("ok" if ok else "failed"), info
    if tool == "patch":
        ok = bool(res.get("success"))
        diff = res.get("diff") or ""
        added = sum(1 for l in diff.splitlines() if l.startswith("+") and not l.startswith("+++"))
        removed = sum(1 for l in diff.splitlines() if l.startswith("-") and not l.startswith("---"))
        info = {"added": added, "removed": removed}
        if not ok:
            info["tail"] = trim(str(res.get("error") or res.get("lint") or res.get("message") or ""), 600)
        return ("ok" if ok else "failed"), info
    if tool == "write_file":
        ok = bool(res.get("verified", True)) and not res.get("error")
        info = {"bytes": res.get("bytes_written")}
        if not ok:
            info["tail"] = trim(str(res.get("error") or res.get("lint") or ""), 600)
        return ("ok" if ok else "failed"), info
    if tool == "read_file":
        if res.get("not_found"):
            return "failed", {"tail": "file not found"}
        return "ok", {}
    if res.get("error"):
        return "failed", {"tail": trim(str(res.get("error")), 600)}
    return "ok", {}


def build_activity(state_db: Path, session_id: str, workspace: str):
    con = ro_conn(state_db)
    rows = con.execute(
        "SELECT id, role, tool_name, tool_call_id, content, tool_calls, timestamp "
        "FROM messages WHERE session_id=? AND active=1 ORDER BY id ASC",
        (session_id,),
    ).fetchall()
    con.close()

    items, by_call = [], {}
    for m in rows:
        role, ts = m["role"], float(m["timestamp"] or 0)
        if role == "assistant":
            text = (m["content"] or "").strip()
            if text:
                items.append({"kind": "note", "id": f"m{m['id']}", "ts": ts, "status": "note",
                              "text": trim(text, 600), "full": text[:3000]})
            raw = m["tool_calls"]
            if raw:
                try:
                    tcs = json.loads(raw)
                except Exception:
                    tcs = []
                for tc in tcs:
                    fn = tc.get("function") or {}
                    name = fn.get("name") or tc.get("name") or "?"
                    a_raw = fn.get("arguments") or "{}"
                    try:
                        args = json.loads(a_raw) if isinstance(a_raw, str) else (a_raw or {})
                    except Exception:
                        args = {}
                    cid = tc.get("call_id") or tc.get("id") or ""
                    it = {"kind": "tool", "id": cid, "tool": name, "ts": ts, "status": "running",
                          "summary": summarize(name, args, workspace), "args": args}
                    items.append(it)
                    by_call[cid] = it
        elif role == "tool":
            it = by_call.get(m["tool_call_id"])
            if not it:
                continue
            it["dur"] = round(max(0.0, ts - it["ts"]), 1)
            try:
                res = json.loads(m["content"]) if m["content"] else {}
            except Exception:
                res = {}
            st, info = classify(it["tool"], res)
            it["status"] = st
            it["info"] = info
    stats = {"ok": 0, "failed": 0, "running": 0, "note": 0}
    for it in items:
        stats[it["status"] if it["status"] != "note" else "note"] = stats.get(it["status"] if it["status"] != "note" else "note", 0) + 1
    con = ro_conn(state_db)
    srow = con.execute(
        "SELECT last_activity_at, last_activity_description, message_count, tool_call_count, ended_at, model "
        "FROM sessions WHERE id=?", (session_id,)
    ).fetchone()
    con.close()
    sess = {}
    if srow:
        sess = {
            "lastActivityAt": srow["last_activity_at"], "lastActivityDesc": srow["last_activity_description"] or "",
            "messageCount": srow["message_count"], "toolCallCount": srow["tool_call_count"],
            "ended": srow["ended_at"] is not None, "model": srow["model"] or "",
        }
    return items, stats, sess


def ev_detail(kind: str, p: dict) -> str:
    g = lambda *ks: next((p[k] for k in ks if k in p and p[k] not in (None, "")), None)
    if kind == "dependency_wait":
        return f"等待父任务 {g('parent') or ''} 完成"
    if kind == "claimed":
        return f"run #{g('run_id') or '?'} · lock {g('lock') or ''}"
    if kind == "spawned":
        return f"pid {g('pid') or ''}"
    if kind == "owner_admitted":
        return f"pid {g('pid') or ''} · 会话已建立"
    if kind == "worker_bound":
        return f"pid {g('pid') or ''}"
    if kind == "worker_result":
        return f"exit={g('exit_code')}"
    if kind == "created":
        return f"assignee={g('assignee') or ''} · {STATUS_LABEL.get(g('status') or '', g('status') or '')}"
    if kind == "blocked":
        return trim(str(g("reason", "kind") or ""), 60)
    if kind == "status":
        return f"{g('from') or '?'} → {g('to') or '?'}"
    if kind == "commented":
        return f"{g('author') or ''} 评论"
    if kind == "timed_out":
        return "运行超时"
    if kind == "crashed":
        return trim(str(g("error", "reason") or "进程异常退出"), 60)
    if kind == "edited":
        return "编辑了任务内容"
    return ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--board", default="dev")
    ap.add_argument("--project", default="p_demo")
    ap.add_argument("-o", "--out", default=str(Path(__file__).resolve().parent / "flow-data.json"))
    args = ap.parse_args()

    board_db = HERMES / "kanban" / ("kanban.db" if args.board in ("", "default") else f"boards/{args.board}/kanban.db")
    k = ro_conn(board_db)
    now = time.time()

    # --- project meta (per-profile projects.db, read-only scan)
    project = {"id": args.project, "name": args.project, "slug": "", "primary_path": ""}
    for pdb in sorted((HERMES / "profiles").glob("*/projects.db")):
        try:
            c = ro_conn(pdb)
            row = c.execute("SELECT id, slug, name, primary_path, board_slug FROM projects WHERE id=?", (args.project,)).fetchone()
            c.close()
            if row:
                project.update({"name": row["name"], "slug": row["slug"], "primary_path": row["primary_path"] or ""})
                break
        except Exception:
            continue

    # --- boards list (directory scan)
    boards = []
    for b in sorted((HERMES / "kanban" / "boards").glob("*/kanban.db")):
        boards.append({"slug": b.parent.name, "path": str(b)})
    boards.insert(0, {"slug": "default", "path": str(HERMES / "kanban.db")})

    # --- tasks in project + boundary nodes
    trows = k.execute(
        "SELECT id,title,body,status,assignee,created_at,started_at,completed_at,consecutive_failures,"
        "current_run_id,result,workspace_path,branch_name FROM tasks WHERE project_id=? ORDER BY created_at",
        (args.project,),
    ).fetchall()
    ids = {r["id"] for r in trows}

    links = k.execute("SELECT parent_id, child_id FROM task_links").fetchall()
    edges, boundary_ids = [], set()
    for l in links:
        p, c = l["parent_id"], l["child_id"]
        if p in ids or c in ids:
            edges.append({"source": p, "target": c, "boundary": (p in ids) != (c in ids)})
            if p not in ids:
                boundary_ids.add(p)
            if c not in ids:
                boundary_ids.add(c)

    brows = []
    if boundary_ids:
        q = ",".join("?" * len(boundary_ids))
        brows = k.execute(
            f"SELECT id,title,body,status,assignee,created_at,started_at,completed_at,consecutive_failures,"
            f"current_run_id,result,workspace_path,branch_name FROM tasks WHERE id IN ({q})",
            tuple(boundary_ids),
        ).fetchall()

    all_ids = sorted(ids | boundary_ids)
    q = ",".join("?" * len(all_ids))
    runs_by, ev_by, cm_by = {}, {}, {}
    for r in k.execute(
        f"SELECT id,task_id,profile,status,outcome,started_at,ended_at,summary,error "
        f"FROM task_runs WHERE task_id IN ({q}) ORDER BY started_at", all_ids
    ):
        runs_by.setdefault(r["task_id"], []).append({
            "id": r["id"], "profile": r["profile"], "status": r["status"], "outcome": r["outcome"] or "",
            "startedAt": r["started_at"], "endedAt": r["ended_at"],
            "summary": trim(r["summary"], 600), "error": trim(r["error"], 300),
        })
    for e in k.execute(
        f"SELECT id,task_id,run_id,kind,payload,created_at FROM task_events "
        f"WHERE task_id IN ({q}) AND kind!='heartbeat' ORDER BY id", all_ids
    ):
        try:
            payload = json.loads(e["payload"]) if e["payload"] else {}
        except Exception:
            payload = {}
        ev_by.setdefault(e["task_id"], []).append({
            "kind": e["kind"], "label": EVENT_LABEL.get(e["kind"], e["kind"]),
            "tone": EVENT_TONE.get(e["kind"], "neutral"), "ts": e["created_at"],
            "runId": e["run_id"], "detail": ev_detail(e["kind"], payload if isinstance(payload, dict) else {}),
        })
    for c in k.execute(
        f"SELECT task_id,author,body,created_at FROM task_comments WHERE task_id IN ({q}) ORDER BY created_at", all_ids
    ):
        cm_by.setdefault(c["task_id"], []).append({
            "author": c["author"], "ts": c["created_at"], "body": trim(c["body"], 1200),
        })

    nodes = []
    for r in list(trows) + list(brows):
        tid = r["id"]
        runs = runs_by.get(tid, [])
        fails = sum(1 for x in runs if x["outcome"] in BAD_OUTCOMES)
        done_runs = [x for x in runs if x["outcome"] == "completed" and x["summary"]]
        summary = ""
        if done_runs:
            summary = done_runs[-1]["summary"]
        elif runs and runs[-1]["outcome"] in BAD_OUTCOMES and runs[-1]["error"]:
            summary = runs[-1]["error"]
        elif runs and runs[-1]["summary"]:
            summary = runs[-1]["summary"]
        n = {
            "id": tid, "title": r["title"], "status": r["status"], "assignee": r["assignee"],
            "createdAt": r["created_at"], "startedAt": r["started_at"], "completedAt": r["completed_at"],
            "currentRunId": r["current_run_id"], "failures": fails, "runCount": len(runs),
            "boundary": tid in boundary_ids, "body": trim(r["body"], 1500),
            "workspace": r["workspace_path"] or "", "branch": r["branch_name"] or "",
            "summary": trim(summary, 400),
            "runs": [{"id": x["id"], "profile": x["profile"], "status": x["status"], "outcome": x["outcome"],
                      "startedAt": x["startedAt"], "endedAt": x["endedAt"], "summary": x["summary"],
                      "error": x["error"]} for x in runs],
            "events": ev_by.get(tid, [])[-60:],
            "comments": cm_by.get(tid, []),
        }
        nodes.append(n)

    # --- running task activity feed (from profile state.db messages)
    activity = None
    for n in nodes:
        if n["status"] == "running" and n["currentRunId"]:
            ev = k.execute(
                "SELECT payload FROM task_events WHERE task_id=? AND kind='owner_admitted' AND run_id=? ORDER BY id DESC LIMIT 1",
                (n["id"], n["currentRunId"]),
            ).fetchone()
            if not ev:
                continue
            try:
                payload = json.loads(ev["payload"])
            except Exception:
                continue
            sdb, sid = Path(str(payload.get("db", ""))), str(payload.get("session_id") or "")
            if sid and sdb.exists():
                items, stats, sess = build_activity(sdb, sid, n["workspace"])
                activity = {
                    "taskId": n["id"], "runId": n["currentRunId"], "sessionId": sid,
                    "db": str(sdb), "items": items, "stats": stats, "total": len(items), "session": sess,
                }
                break
    k.close()

    counts = {"total": 0}
    for n in nodes:
        if n["boundary"]:
            continue
        counts["total"] += 1
        counts[n["status"]] = counts.get(n["status"], 0) + 1

    data = {
        "generatedAt": now, "board": args.board, "boardPath": str(board_db),
        "boards": boards, "project": project, "counts": counts,
        "nodes": nodes, "edges": edges, "activity": activity,
    }
    Path(args.out).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {args.out}: {len(nodes)} nodes, {len(edges)} edges, activity={activity['total'] if activity else 0} items, counts={counts}")


if __name__ == "__main__":
    main()
