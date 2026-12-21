// 依赖链体检纯函数（FlowLens-33）：断链 / 环 / 最长未完成链 / 阻塞影响 / 连通块。
// 入参都是普通对象数组（看板快照 nodes/edges），无副作用，便于单测。

const OPEN = new Set(['ready', 'todo', 'running', 'blocked']);

/**
 * @param {Array} nodes  形如 {id,title,status,assignee}
 * @param {Array} edges  形如 {source,target}
 * @returns {{total:number, edges:number, broken:Array, cycles:number, cycleGroups:Array<Array<string>>,
 *            components:number, longestLen:number, longestIds:Array<string>, roots:number,
 *            blockedImpact:Array<{id:string,title:string,impact:number,impactIds:Array<string>}>}}
 */
export function analyzeChains(nodes, edges) {
  const ns = (nodes || []).filter(n => n && n.id);
  const ids = new Set(ns.map(n => n.id));
  const byId = new Map(ns.map(n => [n.id, n]));
  const es = [];
  const broken = [];
  for (const e of (edges || [])) {
    if (!e || !e.source || !e.target) continue;
    if (!ids.has(e.source) || !ids.has(e.target)) {
      broken.push({ source: e.source || '', target: e.target || '' });
      continue;
    }
    if (e.source === e.target) continue; // 自环在环检测里单独看
    es.push({ source: e.source, target: e.target });
  }
  // 自环也算环
  const selfLoops = (edges || []).filter(e => e && e.source && e.target && e.source === e.target && ids.has(e.source));

  // 邻接表 / 入度
  const out = new Map(ns.map(n => [n.id, []]));
  const indeg = new Map(ns.map(n => [n.id, 0]));
  for (const e of es) {
    out.get(e.source).push(e.target);
    indeg.set(e.target, indeg.get(e.target) + 1);
  }

  // Tarjan SCC（迭代版，避免长链爆栈）
  const index = new Map(), low = new Map(), on = new Set(), stack = [];
  const sccs = [];
  let idx = 0;
  for (const n of ns) {
    if (index.has(n.id)) continue;
    const work = [[n.id, 0]];
    while (work.length) {
      const frame = work[work.length - 1];
      const v = frame[0];
      if (frame[1] === 0) {
        index.set(v, idx); low.set(v, idx); idx++;
        stack.push(v); on.add(v);
      }
      const outs = out.get(v) || [];
      if (frame[1] < outs.length) {
        const w = outs[frame[1]++];
        if (!index.has(w)) work.push([w, 0]);
        else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
      } else {
        work.pop();
        if (work.length) {
          const p = work[work.length - 1][0];
          low.set(p, Math.min(low.get(p), low.get(v)));
        }
        if (low.get(v) === index.get(v)) {
          const comp = [];
          let w;
          do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
          sccs.push(comp);
        }
      }
    }
  }
  const cycleGroups = [];
  for (const c of sccs) {
    if (c.length > 1) cycleGroups.push(c.slice());
  }
  for (const e of selfLoops) cycleGroups.push([e.source]);
  const cycles = cycleGroups.length;

  // 最长未完成链：只在无环（缩点后）图上做 DP，取未来（下游）含未完成节点的最长路径
  const comp = new Map();
  sccs.forEach((c, i) => c.forEach(id => comp.set(id, i)));
  const inCycle = id => cycleGroups.some(g => g.includes(id));
  // DAG 边（去掉环内边），按 SCC DAG 拓扑顺序（Tarjan 输出顺序天然是逆拓扑：先出的汇点）
  const dagOut = new Map(ns.map(n => [n.id, []]));
  const dagIn = new Map(ns.map(n => [n.id, 0]));
  for (const e of es) {
    if (comp.get(e.source) === comp.get(e.target)) continue;
    dagOut.get(e.source).push(e.target);
    dagIn.set(e.target, dagIn.get(e.target) + 1);
  }
  // Kahn 拓扑（按节点）
  const q = ns.filter(n => dagIn.get(n.id) === 0).map(n => n.id);
  const order = [];
  while (q.length) {
    const v = q.shift();
    order.push(v);
    for (const w of dagOut.get(v)) {
      dagIn.set(w, dagIn.get(w) - 1);
      if (dagIn.get(w) === 0) q.push(w);
    }
  }
  // 逆拓扑 DP：dp[v] = 从 v 出发经过续链（含 v）的最长未完成链长度与路径
  const dpLen = new Map(), dpPath = new Map();
  for (let i = order.length - 1; i >= 0; i--) {
    const v = order[i];
    let best = 0, bestPath = [];
    for (const w of dagOut.get(v)) {
      const wl = perDp(w);
      if (wl.len > best) { best = wl.len; bestPath = wl.path; }
    }
    const node = byId.get(v);
    const self = node && OPEN.has(node.status) && !inCycle(v) ? 1 : 0;
    if (self === 0 && !bestPath.length && !(node && OPEN.has(node.status))) {
      dpLen.set(v, 0); dpPath.set(v, []);
    } else if (self === 0) {
      // 自身不是未完成，但可以接上后段（起点从下游未完成节点算）
      dpLen.set(v, best); dpPath.set(v, bestPath);
    } else {
      dpLen.set(v, best + 1); dpPath.set(v, [v].concat(bestPath));
    }
  }
  function perDp(v) {
    // 环内节点作为链尾处理（不展开，避免重复）
    if (dpLen.has(v)) return { len: dpLen.get(v), path: dpPath.get(v) };
    return { len: 0, path: [] };
  }
  let longestLen = 0, longestIds = [];
  for (const n of ns) {
    const len = dpLen.get(n.id) || 0;
    if (len > longestLen) { longestLen = len; longestIds = dpPath.get(n.id) || []; }
  }

  // 连通块（无向，忽略方向）
  const adj = new Map(ns.map(n => [n.id, []]));
  for (const e of es) { adj.get(e.source).push(e.target); adj.get(e.target).push(e.source); }
  const seen = new Set();
  let components = 0;
  for (const n of ns) {
    if (seen.has(n.id)) continue;
    components++;
    const st = [n.id]; seen.add(n.id);
    while (st.length) {
      const v = st.pop();
      for (const w of adj.get(v) || []) if (!seen.has(w)) { seen.add(w); st.push(w); }
    }
  }

  const roots = ns.filter(n => (indeg.get(n.id) || 0) === 0).length;

  // 阻塞影响：blocked 节点下游可达的未完成节点数（含阻塞中的直接子节点）
  const blockedImpact = [];
  for (const n of ns) {
    if (n.status !== 'blocked') continue;
    const reach = new Set();
    const st = [n.id];
    while (st.length) {
      const v = st.pop();
      for (const w of out.get(v) || []) {
        if (!reach.has(w) && w !== n.id) {
          reach.add(w);
          st.push(w);
        }
      }
    }
    // 只统计未完成的下游（已完成的不受影响）
    const impactIds = [...reach].filter(id => {
      const t = byId.get(id);
      return t && OPEN.has(t.status);
    });
    blockedImpact.push({ id: n.id, title: n.title || n.id, impact: impactIds.length, impactIds });
  }
  blockedImpact.sort((a, b) => b.impact - a.impact || a.id.localeCompare(b.id));

  return {
    total: ns.length,
    edges: es.length + selfLoops.length,
    broken,
    cycles,
    cycleGroups,
    components,
    longestLen,
    longestIds,
    roots,
    blockedImpact,
  };
}
