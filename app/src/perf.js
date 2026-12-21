// 大看板性能纯函数（FlowLens-52）：节点数超阈值时自动聚合 + 事件流分帧分批。
// 纯函数、不碰 DOM：聚合后的节点/边直接交给 layout.js 与 main.js 画布。

export const BIG_AGG_THRESHOLD = 400;   // 可见节点 > 400 才启用自动聚合
export const BIG_KEEP_RECENT = 40;      // 最近完成/归档的 40 张保持独立，可读性优先
export const EVENT_BATCH = 200;         // 事件流每帧最多渲染的条数

/** 把数组切成每片最多 size 条（用于事件流分帧渲染）。 */
export function chunkList(list, size = EVENT_BATCH) {
  const arr = Array.isArray(list) ? list : [];
  const n = Math.max(1, Math.floor(Number(size) || EVENT_BATCH));
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

function recency(n) {
  return Math.max(Number(n.completedAt) || 0, Number(n.updatedAt) || 0, Number(n.createdAt) || 0);
}

/**
 * 大看板自动聚合：可见节点 > threshold 时，把「已完成 / 已归档」的老任务按状态聚成簇。
 * - 最近 keepRecent 张（按 completedAt/updatedAt/createdAt 排序）保持独立可见；
 * - 已在 expanded 里的节点不参与聚合（点簇展开后就是它）；
 * - 每簇至少 2 张才聚；不足阈值或聚不出簇返回 null（等价于不聚合）。
 * 返回 { nodes, edges, collapsed, clusters }：nodes 里簇节点形如
 *   { agg:true, id:'agg:big:done'|'agg:big:archived', status, count, _aggIds, firstId, title }
 */
export function bigBoardAgg(vis, es, opts = {}) {
  const threshold = opts.threshold != null ? Number(opts.threshold) : BIG_AGG_THRESHOLD;
  const keepRecent = opts.keepRecent != null ? Number(opts.keepRecent) : BIG_KEEP_RECENT;
  const expanded = opts.expanded instanceof Set ? opts.expanded : new Set(opts.expanded || []);
  const nodes = Array.isArray(vis) ? vis.filter(n => n && n.id != null) : [];
  if (nodes.length <= threshold) return null;
  const cand = nodes.filter(n => (n.status === 'done' || n.status === 'archived') && !n.boundary && !n.agg && !expanded.has(n.id));
  if (cand.length < 2) return null;
  // 每种状态各自保留最近 keepRecent 张（done 与 archived 互不挤占）
  const byStatus = new Map();
  for (const n of cand) {
    if (!byStatus.has(n.status)) byStatus.set(n.status, []);
    byStatus.get(n.status).push(n);
  }
  const map = new Map();   // 成员 id → 簇 id
  const clusters = [];
  for (const [status, all] of byStatus) {
    all.sort((a, b) => recency(b) - recency(a));
    const arr = all.slice(Math.max(0, keepRecent));
    if (arr.length < 2) continue;
    const cid = 'agg:big:' + status;
    const label = status === 'archived' ? '已归档' : '已完成';
    clusters.push({
      agg: true, id: cid, status: status, firstId: arr[0].id, count: arr.length,
      title: label + ' ' + arr.length + ' 张（大看板自动聚合）', _aggIds: arr.map(x => x.id), _big: true,
      assignee: '', runCount: 0, failures: 0, boundary: false, orphan: false,
      startedAt: null, completedAt: null, createdAt: null
    });
    for (const n of arr) map.set(n.id, cid);
  }
  if (!clusters.length) return null;

  const out = [];
  for (const n of nodes) if (!map.has(n.id)) out.push(n);
  for (const c of clusters) out.push(c);

  const seen = new Set();
  const edges = [];
  for (const e of (Array.isArray(es) ? es : [])) {
    if (!e) continue;
    const s = map.get(e.source) || e.source;
    const t = map.get(e.target) || e.target;
    if (s === t) continue;
    const k = s + '>' + t;
    if (seen.has(k)) continue;
    seen.add(k);
    edges.push(Object.assign({}, e, { source: s, target: t }));
  }
  return { nodes: out, edges: edges, collapsed: map.size, clusters: clusters };
}
