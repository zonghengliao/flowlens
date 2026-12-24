// 线性「已完成区段」折叠纯函数（供 main.js 与 node --test 共用）。
//
// 规则（第十七批修正：不再要求整张图是一条单链，任意 DAG 里的线性连续区段都能折叠）：
// - 区段 = 连续的 ≥2 个 done 且非 boundary 节点，段内每个节点只有 1 条入边 / 1 条出边相连；
// - 区段内只要有一个节点在 expanded 里，整段就展开（全部显示为独立卡片）；
// - 否则整段折成一个聚合节点（_aggIds 记住段内全部 id，点击聚合节点时整段展开）；
// - 段首允许多条入边、段尾允许多条出边，聚合后这些边自动改挂到聚合节点上（自环丢弃、重复边去重）。

export function collapseDoneRuns(vis, es, opts) {
  const o = opts || {};
  const enabled = o.enabled !== false;
  const expanded = o.expanded instanceof Set ? o.expanded : new Set(o.expanded || []);
  const nodes = Array.isArray(vis) ? vis.filter(n => n && n.id != null) : [];
  if (!enabled || nodes.length < 3) return null;
  const es2 = (Array.isArray(es) ? es : []).filter(e => e && e.source !== e.target);
  const outN = new Map(), inN = new Map();
  for (const e of es2) {
    if (!outN.has(e.source)) outN.set(e.source, []);
    if (!inN.has(e.target)) inN.set(e.target, []);
    outN.get(e.source).push(e.target);
    inN.get(e.target).push(e.source);
  }
  const byId = new Map(nodes.map(n => [n.id, n]));
  const isDone = n => !!n && n.status === 'done' && !n.boundary && !n.agg;
  const sole = (m, id) => ((m.get(id) || []).length === 1 ? m.get(id)[0] : null);

  // 段首：done 节点，且它唯一的入边不是来自「只有这一条出边」的 done 节点（否则那是上一段的中间/段首）
  const heads = nodes.filter(n => {
    if (!isDone(n)) return false;
    const prev = sole(inN, n.id);
    const pn = prev ? byId.get(prev) : null;
    return !(isDone(pn) && sole(outN, prev) === n.id);
  });

  const runOf = new Map();
  const aggs = [];
  const visited = new Set();
  for (const h of heads) {
    if (visited.has(h.id)) continue;
    const seg = [h];
    visited.add(h.id);
    let cur = h;
    while (true) {
      const nx = sole(outN, cur.id);
      const nn = nx ? byId.get(nx) : null;
      if (!isDone(nn) || visited.has(nn.id) || sole(inN, nn.id) !== cur.id) break;
      seg.push(nn); visited.add(nn.id); cur = nn;
    }
    if (seg.length < 2) continue;
    if (seg.some(x => expanded.has(x.id))) continue;
    const first = seg[0].id, last = seg[seg.length - 1];
    const aid = 'agg:' + first;
    aggs.push({
      agg: true, id: aid, firstId: first, count: seg.length,
      status: 'done', title: '✓ ' + seg.length + ' 张已完成', assignee: '',
      runCount: 0, failures: 0, boundary: false, orphan: false,
      startedAt: seg[0].startedAt, completedAt: last.completedAt, _agg: true,
      _aggIds: seg.map(x => x.id)
    });
    for (const x of seg) runOf.set(x.id, aid);
  }
  if (!aggs.length) return null;

  const out = [];
  const aggById = new Map(aggs.map(a => [a.id, a]));
  for (const n of nodes) {
    const aid = runOf.get(n.id);
    if (!aid) { out.push(n); continue; }
    if (aggById.get(aid).firstId === n.id) out.push(aggById.get(aid));
  }
  const seen = new Set(), nes = [];
  for (const e of es2) {
    const s = runOf.get(e.source) || e.source;
    const t = runOf.get(e.target) || e.target;
    if (s === t) continue;
    const k = s + '>' + t;
    if (seen.has(k)) continue;
    seen.add(k);
    nes.push(Object.assign({}, e, { source: s, target: t }));
  }
  return { nodes: out, edges: nes, collapsed: aggs.reduce((a, x) => a + x.count, 0) };
}

// 旧名保留：线性链场景下与 collapseDoneRuns 行为一致（整链是一条区段）。
export const collapseChain = collapseDoneRuns;

// 点击聚合节点时要展开的全部节点 id（整段一起展开，而不是只展开第一张）。
export function aggExpandIds(agg) {
  return Array.isArray(agg && agg._aggIds) ? agg._aggIds.slice() : (agg && agg.firstId ? [agg.firstId] : []);
}
