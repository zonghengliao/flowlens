// 线性链上的「已完成区段折叠」纯函数（供 main.js 与 node --test 共用）。
//
// 规则：
// - 只有整条图是单链（每个节点入度/出度 ≤1 且能按一条链走完全部节点）才折叠；
// - 连续 ≥2 个 done 且非 boundary 的节点算一个区段；
// - 区段内只要有一个节点在 expanded 里，整段就展开（全部显示为独立卡片）；
// - 否则整段折成一个聚合节点（_aggIds 记住段内全部 id，点击聚合节点时整段加入 expanded）。

export function collapseChain(vis, es, opts) {
  const o = opts || {};
  const enabled = o.enabled !== false;
  const expanded = o.expanded instanceof Set ? o.expanded : new Set(o.expanded || []);
  if (!enabled || vis.length < 3 || es.length !== vis.length - 1) return null;
  const out = new Map(), inn = new Map();
  for (const e of es) {
    if (out.has(e.source) || inn.has(e.target)) return null;
    out.set(e.source, e.target); inn.set(e.target, e.source);
  }
  const head = vis.find(n => !inn.has(n.id));
  if (!head) return null;
  const byId = new Map(vis.map(n => [n.id, n]));
  const order = [];
  let cur = head;
  while (cur) { order.push(cur); cur = out.has(cur.id) ? byId.get(out.get(cur.id)) : null; }
  if (order.length !== vis.length) return null;

  const items = [];
  let collapsed = 0;
  for (let i = 0; i < order.length;) {
    const n = order[i];
    if (n.status === 'done' && !n.boundary) {
      let j = i;
      while (j < order.length && order[j].status === 'done' && !order[j].boundary) j++;
      const seg = order.slice(i, j);
      if (seg.length >= 2) {
        if (seg.some(x => expanded.has(x.id))) {
          for (const x of seg) items.push(x);
        } else {
          const first = seg[0].id, last = seg[seg.length - 1];
          items.push({
            agg: true, id: 'agg:' + first, firstId: first, count: seg.length,
            status: 'done', title: '✓ ' + seg.length + ' 张已完成', assignee: '',
            runCount: 0, failures: 0, boundary: false, orphan: false,
            startedAt: seg[0].startedAt, completedAt: last.completedAt, _agg: true,
            _aggIds: seg.map(x => x.id)
          });
          collapsed += seg.length;
        }
        i = j; continue;
      }
    }
    items.push(n); i++;
  }
  if (!items.some(x => x.agg)) return null;
  const nes = [];
  for (let k = 1; k < items.length; k++) nes.push({ source: items[k - 1].id, target: items[k].id, _chain: true });
  return { nodes: items, edges: nes, collapsed: collapsed };
}

// 点击聚合节点时要展开的全部节点 id（整段一起展开，而不是只展开第一张）。
export function aggExpandIds(agg) {
  return Array.isArray(agg && agg._aggIds) ? agg._aggIds.slice() : (agg && agg.firstId ? [agg.firstId] : []);
}
