// 「现在该做什么」调度建议（纯函数、只读）。
// 输入：flow（nodes/edges）+ 本机会话快照（LIVE，可空）+ now。
// 输出：按优先级排好的建议条目，附影响下游数量与空闲负责人。
// 不写任何数据、不替用户派卡——只是把「先处理谁」算清楚。

function toIdSet(list) {
  return new Set((list || []).map(x => (typeof x === 'string' ? x : x && (x.id || x.taskId || x.task_id))).filter(Boolean));
}

/** 关键路径/下游计数：从每个节点出发能到达多少未完成节点（不含自身）。 */
export function downstreamCounts(nodes, edges) {
  const ids = new Set((nodes || []).map(n => n.id));
  const adj = new Map();
  for (const e of edges || []) {
    const s = e.source || e.from || e.parent;
    const t = e.target || e.to || e.child;
    if (!ids.has(s) || !ids.has(t)) continue;
    if (!adj.has(s)) adj.set(s, new Set());
    adj.get(s).add(t);
  }
  const out = new Map();
  for (const n of nodes || []) {
    if (!adj.has(n.id)) { out.set(n.id, 0); continue; }
    const seen = new Set();
    const stack = Array.from(adj.get(n.id));
    while (stack.length) {
      const cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      const nx = adj.get(cur);
      if (nx) for (const v of nx) if (!seen.has(v)) stack.push(v);
    }
    let open = 0;
    for (const id of seen) {
      const t = (nodes || []).find(x => x.id === id);
      if (t && t.status !== 'done' && t.status !== 'archived' && t.status !== 'cancelled') open++;
    }
    out.set(n.id, open);
  }
  return out;
}

/**
 * @param {{nodes?:Array,edges?:Array}} flow
 * @param {object} [live] 会话快照（可选，用来判断谁正在跑）
 * @param {number} [now]
 */
export function buildDispatchAdvice(flow, live, now = Date.now()) {
  const nodes = ((flow && flow.nodes) || []).filter(n => !n.boundary && n.status !== 'archived');
  const edges = (flow && flow.edges) || [];
  const down = downstreamCounts(nodes, edges);

  const running = nodes.filter(n => n.status === 'running' && !n.orphan);
  const busy = new Set(running.map(n => n.assignee).filter(Boolean));
  const liveRunning = [];
  if (live) {
    const all = [];
    if (Array.isArray(live.running)) all.push(...live.running);
    if (Array.isArray(live.groups)) {
      for (const g of live.groups) {
        if (g && Array.isArray(g.sessions)) all.push(...g.sessions);
        else if (g && Array.isArray(g.items)) all.push(...g.items);
      }
    }
    for (const s of all) {
      const p = s && (s.profile || s.assignee);
      if (p) { busy.add(p); liveRunning.push(s); }
    }
  }

  const owners = new Set();
  for (const n of nodes) if (n.assignee) owners.add(n.assignee);
  const load = new Map();
  for (const n of running) if (n.assignee) load.set(n.assignee, (load.get(n.assignee) || 0) + 1);
  const idle = Array.from(owners).filter(a => !busy.has(a))
    .map(a => ({ name: a, load: load.get(a) || 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const byAge = (a, b) => {
    const ta = Number(a.startedAt || a.createdAt || 0);
    const tb = Number(b.startedAt || b.createdAt || 0);
    return ta - tb; // 等得久的前面
  };
  const brief = n => ({
    id: n.id, title: n.title || n.id, assignee: n.assignee || '',
    status: n.status, downstream: down.get(n.id) || 0,
    ageMs: Math.max(0, now - Number(n.startedAt || n.createdAt || now))
  });

  const blocked = nodes.filter(n => n.status === 'blocked').map(brief)
    .sort((a, b) => (b.downstream - a.downstream) || (b.ageMs - a.ageMs));
  const review = nodes.filter(n => n.status === 'review').map(brief).sort(byAge);
  const ready = nodes.filter(n => n.status === 'ready' && !n.orphan).map(brief)
    .sort((a, b) => (b.downstream - a.downstream) || (a.ageMs - b.ageMs));

  const items = [];
  for (const b of blocked) {
    if (b.downstream > 0) items.push({ kind: 'blocked', priority: 'P0', text: '先解阻塞：' + b.id + ' 卡住 ' + b.downstream + ' 个下游任务', ...b });
  }
  for (const r of review) {
    items.push({ kind: 'review', priority: 'P1', text: '待审：' + r.id + ' 等待验收/处理', ...r });
  }
  for (const b of blocked) {
    if (!b.downstream) items.push({ kind: 'blocked', priority: 'P1', text: '阻塞待查：' + b.id, ...b });
  }
  const idleNames = idle.map(x => x.name);
  ready.forEach((r, i) => {
    const who = r.assignee || (idleNames.length ? idleNames[i % idleNames.length] : '');
    const idleHint = !r.assignee && who ? '（空闲：' + who + '）' : '';
    items.push({ kind: 'ready', priority: 'P2', text: '可开工：' + r.id + ' 已就绪' + (who ? ' · 交给 ' + who : '') + idleHint, ...r, suggested: who });
  });
  for (const l of idle) items.push({ kind: 'idle', priority: 'P3', name: l.name, text: l.name + ' 当前空闲' });

  return {
    at: now,
    items,
    blocked, review, ready, idle,
    counts: { blocked: blocked.length, review: review.length, ready: ready.length, idle: idle.length, running: running.length, liveRunning: liveRunning.length }
  };
}
