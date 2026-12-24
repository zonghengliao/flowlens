// 流程图布局纯函数（无 DOM 依赖，可在 Node 单测里直接跑）
// 四种模式：
//   chain  —— 链式（默认，沿用原有算法：每层单节点时蛇形折行，否则退回分层）
//   tree   —— 分层：按 longest-path 依赖深度分层（无入边为第 0 层），层间垂直间距、层内水平均布
//   lanes  —— 泳道：按 status 分组为列，列内自上而下排布
//   radial —— 径向：按依赖深度同心环，第 0 层居中
// 入参：nodes（含 id / status，可选 _w/_h 实测像素尺寸）、edges（source/target）、opts = { mode, width, height }
// 返回：{ w, h, pos, mode }；pos[id] = { x, y, w, h, row, dir }（含 id → { x, y } 坐标）

export const LAYOUT_MODES = ['chain', 'tree', 'lanes', 'radial'];
export const LAYOUT_LABELS = { chain: '链式', tree: '分层', lanes: '泳道', radial: '径向' };

/* 节点尺寸兜底：宽度与 styles.css 的 .node 一致；运行时 main.js 会传入 offsetWidth/offsetHeight 实测值 */
export const NODE_W = 216;
export const NODE_H = 104;

/* 画布内边距与间距（前两组与原有链式 / 分层算法保持一致） */
const PX = 46, PY = 40;
const CHAIN_PER = 6, CHAIN_GX = 26, CHAIN_GY = 56;
const LAYERED_GX = 30, LAYERED_GY = 64;
const TREE_GX_MIN = 30, TREE_GX_MAX = 140, TREE_GY = 64;
const LANE_ORDER = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'archived'];
const LANE_GX_MIN = 44, LANE_GX_MAX = 160, LANE_GY = 22;
const RADIAL_R0 = 280, RADIAL_STEP = 200, RADIAL_ARC_GAP = 46, RADIAL_ROOT_GAP = 40;

/* 把任意输入归一成合法布局模式（非法 / 空值回落 'chain'） */
export function normalizeLayoutMode(m) {
  return LAYOUT_MODES.indexOf(m) >= 0 ? m : 'chain';
}

/* 拓扑分层：longest-path 深度，无入边为第 0 层；有环时环上节点按 0 层处理 */
function topoLayers(ids, es) {
  const deg = {}, layer = {}, adj = {};
  ids.forEach(i => { deg[i] = 0; });
  es.forEach(e => { if (deg[e.target] != null && deg[e.source] != null) { deg[e.target]++; (adj[e.source] = adj[e.source] || []).push(e.target); } });
  const q = ids.filter(i => deg[i] === 0);
  q.forEach(i => layer[i] = 0);
  const queue = q.slice();
  while (queue.length) {
    const u = queue.shift();
    for (const v of (adj[u] || [])) {
      layer[v] = Math.max(layer[v] == null ? 0 : layer[v], (layer[u] || 0) + 1);
      if (--deg[v] === 0) queue.push(v);
    }
  }
  ids.forEach(i => { if (layer[i] == null) layer[i] = 0; });
  return layer;
}

function dims(n) {
  const w = Number(n._w != null ? n._w : n.w);
  const h = Number(n._h != null ? n._h : n.h);
  return {
    w: Math.max(40, w > 0 ? Math.round(w) : NODE_W),
    h: Math.max(30, h > 0 ? Math.round(h) : NODE_H)
  };
}

function groupByLayer(list, layer) {
  const groups = new Map();
  list.forEach(n => { const k = layer[n.id]; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); });
  const keys = Array.from(groups.keys()).sort((a, b) => a - b);
  return { groups, keys };
}

/* ---------- 链式：纵向排会又高又窄时蛇形折行铺满画布；否则退回自顶向下分层 ---------- */
function layoutLayeredFallback(groups, keys, size, pos) {
  let W = 0, H = 0, y = PY;
  keys.forEach(k => {
    const row = groups.get(k);
    const rowH = Math.max.apply(null, row.map(n => size.get(n.id).h));
    let x = PX;
    row.forEach(n => {
      const s = size.get(n.id);
      pos[n.id] = { x: x, y: y, w: s.w, h: s.h, row: k, dir: 1 };
      x += s.w + LAYERED_GX;
    });
    W = Math.max(W, x - LAYERED_GX + PX);
    y += rowH + LAYERED_GY;
  });
  H = y - LAYERED_GY + PY;
  return { w: W, h: H };
}

function layoutChain(list, es, size) {
  const layer = topoLayers(list.map(n => n.id), es);
  const { groups, keys } = groupByLayer(list, layer);
  const pos = {};

  // 先算自顶向下的分层结果；只有纵向堆出来又高又窄（高 ≥ 2 倍宽，画布宽度大量闲置）时才改蛇形折行。
  // 纯线性链恒为蛇形（以前的行为），分叉图则按画布利用率决定，不再把 68 张卡排成一条 6000+px 的单列。
  const stacked = {};
  const lay = layoutLayeredFallback(groups, keys, size, stacked);
  const pureChain = keys.every(k => groups.get(k).length === 1);
  const tallThin = lay.h >= lay.w * 2;
  if (!pureChain && !tallThin) {
    return { w: lay.w, h: lay.h, pos: stacked, mode: 'layered' };
  }

  let W = 0, H = 0;
  // 按层顺序把节点装进每行最多 CHAIN_PER 个，同层节点保持相邻（不拆层，除非整层超宽）
  const rows = [];
  let cur = [];
  for (const k of keys) {
    const g = groups.get(k);
    if (cur.length && cur.length + g.length > CHAIN_PER) { rows.push(cur); cur = []; }
    g.forEach(n => cur.push(n));
    if (cur.length >= CHAIN_PER) { rows.push(cur); cur = []; }
  }
  if (cur.length) rows.push(cur);
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const colW = Array(cols).fill(0);
  rows.forEach((row, ri) => {
    const odd = ri % 2 === 1, start = odd ? cols - row.length : 0;
    row.forEach((n, ci) => {
      const col = odd ? start + (row.length - 1 - ci) : ci;
      colW[col] = Math.max(colW[col], size.get(n.id).w);
    });
  });
  const colX = []; let x = PX;
  for (let c = 0; c < cols; c++) { colX[c] = x; x += colW[c] + CHAIN_GX; }
  W = x - CHAIN_GX + PX;
  let y = PY;
  rows.forEach((row, ri) => {
    const odd = ri % 2 === 1, start = odd ? cols - row.length : 0;
    const rowH = Math.max.apply(null, row.map(n => size.get(n.id).h));
    row.forEach((n, ci) => {
      const col = odd ? start + (row.length - 1 - ci) : ci;
      const s = size.get(n.id);
      pos[n.id] = { x: colX[col], y: y, w: s.w, h: s.h, row: ri, dir: odd ? -1 : 1 };
    });
    y += rowH + CHAIN_GY;
  });
  H = y - CHAIN_GY + PY;
  return { w: W, h: H, pos, mode: 'chain' };
}

/* ---------- 分层：longest-path 深度分层，层间垂直间距、层内水平均布 ---------- */
function layoutTree(list, es, size, canvasW) {
  const layer = topoLayers(list.map(n => n.id), es);
  const { groups, keys } = groupByLayer(list, layer);
  const needed = keys.reduce((acc, k) => {
    const row = groups.get(k);
    const sumW = row.reduce((a, n) => a + size.get(n.id).w, 0);
    return Math.max(acc, sumW + TREE_GX_MIN * (row.length - 1));
  }, 0);
  const avail = Math.max(needed, canvasW ? canvasW - 2 * PX : 0);
  const pos = {};
  let y = PY, maxRight = 0;
  for (const k of keys) {
    const row = groups.get(k);
    const n = row.length;
    const sumW = row.reduce((a, nd) => a + size.get(nd.id).w, 0);
    const rowH = Math.max.apply(null, row.map(nd => size.get(nd.id).h));
    // 层内均布：优先铺满可用宽度，但间距夹在 [MIN, MAX] 之间，避免超宽屏两节点被甩到两头
    let gap = TREE_GX_MIN;
    if (n > 1) gap = Math.min(TREE_GX_MAX, Math.max(TREE_GX_MIN, (avail - sumW) / (n - 1)));
    const rowW = sumW + gap * (n - 1);
    let x = PX + Math.max(0, (avail - rowW) / 2);
    for (const nd of row) {
      const s = size.get(nd.id);
      const rx = Math.round(x), ry = Math.round(y);
      pos[nd.id] = { x: rx, y: ry, w: s.w, h: s.h, row: k, dir: 1 };
      maxRight = Math.max(maxRight, rx + s.w);
      x += s.w + gap;
    }
    y += rowH + TREE_GY;
  }
  return { w: Math.round(maxRight + PX), h: Math.round(y - TREE_GY + PY), pos, mode: 'tree' };
}

/* ---------- 泳道：按 status 分组为列（列顺序跟状态流转一致，未知状态排在后面） ---------- */
function layoutLanes(list, es, size, canvasW) {
  const cols = new Map();
  const order = LANE_ORDER.slice();
  for (const n of list) {
    const s = String(n.status || 'todo');
    if (!cols.has(s)) { cols.set(s, []); if (order.indexOf(s) < 0) order.push(s); }
    cols.get(s).push(n);
  }
  const used = order.filter(s => cols.has(s));
  const colW = new Map(used.map(s => [s, Math.max.apply(null, cols.get(s).map(n => size.get(n.id).w))]));
  const sumColW = used.reduce((a, s) => a + colW.get(s), 0);
  const needed = sumColW + LANE_GX_MIN * Math.max(0, used.length - 1);
  const avail = Math.max(needed, canvasW ? canvasW - 2 * PX : 0);
  let gap = LANE_GX_MIN;
  if (used.length > 1) gap = Math.min(LANE_GX_MAX, Math.max(LANE_GX_MIN, (avail - sumColW) / (used.length - 1)));
  const totalW = sumColW + gap * Math.max(0, used.length - 1);
  let x = PX + Math.max(0, (avail - totalW) / 2);
  const pos = {};
  let maxBottom = 0;
  used.forEach((s, ci) => {
    const col = cols.get(s);
    const w0 = colW.get(s);
    let y = PY;
    for (const n of col) {
      const sz = size.get(n.id);
      // 列内左对齐（同列卡片左边齐平，列宽取该列最宽卡片）
      const rx = Math.round(x), ry = Math.round(y);
      pos[n.id] = { x: rx, y: ry, w: sz.w, h: sz.h, row: ci, dir: 1 };
      maxBottom = Math.max(maxBottom, ry + sz.h);
      y += sz.h + LANE_GY;
    }
    x += w0 + gap;
  });
  return { w: Math.round(x - gap + PX), h: Math.round(maxBottom + PY), pos, mode: 'lanes' };
}

/* ---------- 径向：按依赖深度同心环，第 0 层居中 ---------- */
function layoutRadial(list, es, size) {
  const layer = topoLayers(list.map(n => n.id), es);
  const { groups, keys } = groupByLayer(list, layer);
  const raw = {}; // id → { cx, cy, w, h }（先以 (0,0) 为圆心，最后统一平移成正坐标）
  const roots = groups.get(0) || [];
  let rootExtent = 0;
  if (roots.length === 1) {
    const s = size.get(roots[0].id);
    raw[roots[0].id] = { cx: 0, cy: 0, w: s.w, h: s.h };
    rootExtent = Math.max(s.w, s.h);
  } else {
    // 多个顶层节点（无入边）：在圆心水平排一行
    const sumW = roots.reduce((a, n) => a + size.get(n.id).w, 0);
    const rowW = sumW + RADIAL_ROOT_GAP * (roots.length - 1);
    let x = -rowW / 2;
    for (const n of roots) {
      const s = size.get(n.id);
      raw[n.id] = { cx: x + s.w / 2, cy: 0, w: s.w, h: s.h };
      x += s.w + RADIAL_ROOT_GAP;
      rootExtent = Math.max(rootExtent, Math.max(s.w, s.h));
    }
  }
  let prevR = 0, prevExtent = rootExtent;
  const ringOf = {};
  for (const k of keys) {
    if (k === 0) continue;
    const row = groups.get(k);
    const n = row.length;
    const span = Math.max.apply(null, row.map(nd => { const s = size.get(nd.id); return Math.max(s.w, s.h); }));
    // 同环相邻节点的弧长间距不小于 span + GAP：由弦长公式反推最小半径
    const need = n > 1 ? (n * (span + RADIAL_ARC_GAP)) / (2 * Math.PI) : 0;
    const r = Math.max(
      RADIAL_R0 + (k - 1) * RADIAL_STEP,                     // 基准环半径随层递增
      prevR + (span + prevExtent) / 2 + RADIAL_ARC_GAP,     // 相邻环不挤在一起
      need
    );
    prevR = r; prevExtent = span;
    for (let i = 0; i < n; i++) {
      const nd = row[i];
      const s = size.get(nd.id);
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n; // 从正上方开始顺时针均分
      raw[nd.id] = { cx: r * Math.cos(a), cy: r * Math.sin(a), w: s.w, h: s.h };
      ringOf[nd.id] = r;
    }
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id in raw) {
    const p = raw[id];
    minX = Math.min(minX, p.cx - p.w / 2); maxX = Math.max(maxX, p.cx + p.w / 2);
    minY = Math.min(minY, p.cy - p.h / 2); maxY = Math.max(maxY, p.cy + p.h / 2);
  }
  const dx = PX - minX, dy = PY - minY;
  const pos = {};
  for (const n of list) {
    const p = raw[n.id];
    if (!p) continue;
    // 保留一位小数，避免整数量化破坏同环 / 等角度关系
    const r1 = v => Math.round(v * 10) / 10;
    pos[n.id] = { x: r1(p.cx - p.w / 2 + dx), y: r1(p.cy - p.h / 2 + dy), w: p.w, h: p.h, row: layer[n.id], dir: 1 };
  }
  return { w: Math.round(maxX - minX + 2 * PX), h: Math.round(maxY - minY + 2 * PY), pos, mode: 'radial' };
}

/* ---------- 连线路径：画布（main.js）与导出（export.js）共用一份，四种布局各自走线 ---------- */
export function edgePath(s, d, mode) {
  if (!s || !d) return '';
  if (mode === 'chain' && s.row === d.row && s.dir === d.dir) {
    if (s.dir === 1) {
      const x1 = s.x + s.w, y1 = s.y + s.h / 2, x2 = d.x, y2 = d.y + d.h / 2, dx = Math.max(14, (x2 - x1) * 0.5);
      return 'M' + x1 + ',' + y1 + ' C' + (x1 + dx) + ',' + y1 + ' ' + (x2 - dx) + ',' + y2 + ' ' + x2 + ',' + y2;
    }
    const x1 = s.x, y1 = s.y + s.h / 2, x2 = d.x + d.w, y2 = d.y + d.h / 2, dx = Math.max(14, (x1 - x2) * 0.5);
    return 'M' + x1 + ',' + y1 + ' C' + (x1 - dx) + ',' + y1 + ' ' + (x2 + dx) + ',' + y2 + ' ' + x2 + ',' + y2;
  }
  if (mode === 'radial') {
    // 径向：圆心到圆心的直线，避免同心环上曲线乱绕
    const x1 = s.x + s.w / 2, y1 = s.y + s.h / 2, x2 = d.x + d.w / 2, y2 = d.y + d.h / 2;
    return 'M' + x1 + ',' + y1 + ' L' + x2 + ',' + y2;
  }
  if (mode === 'tree' || mode === 'lanes') {
    // 目标在源下方：底中 → 顶中；目标在上方：顶中 → 底中；同排 / 侧向：侧边 → 侧边
    const sxc = s.x + s.w / 2, dxc = d.x + d.w / 2;
    if (d.y >= s.y + s.h - 2) {
      const y1 = s.y + s.h, y2 = d.y, dy = Math.max(18, (y2 - y1) * 0.5);
      return 'M' + sxc + ',' + y1 + ' C' + sxc + ',' + (y1 + dy) + ' ' + dxc + ',' + (y2 - dy) + ' ' + dxc + ',' + y2;
    }
    if (d.y + d.h <= s.y + 2) {
      const y1 = s.y, y2 = d.y + d.h, dy = Math.max(18, (y1 - y2) * 0.5);
      return 'M' + sxc + ',' + y1 + ' C' + sxc + ',' + (y1 + dy) + ' ' + dxc + ',' + (y2 + dy) + ' ' + dxc + ',' + y2;
    }
    const syc = s.y + s.h / 2, dyc = d.y + d.h / 2;
    if (d.x >= s.x) {
      const x1 = s.x + s.w, x2 = d.x, dx = Math.max(18, (x2 - x1) * 0.5);
      return 'M' + x1 + ',' + syc + ' C' + (x1 + dx) + ',' + syc + ' ' + (x2 - dx) + ',' + dyc + ' ' + x2 + ',' + dyc;
    }
    const x1 = s.x, x2 = d.x + d.w, dx = Math.max(18, (x1 - x2) * 0.5);
    return 'M' + x1 + ',' + syc + ' C' + (x1 - dx) + ',' + syc + ' ' + (x2 + dx) + ',' + dyc + ' ' + x2 + ',' + dyc;
  }
  const x1 = s.x + s.w / 2, y1 = s.y + s.h, x2 = d.x + d.w / 2, y2 = d.y;
  const dy = Math.max(18, (y2 - y1) * 0.5);
  return 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + (y1 + dy) + ' ' + x2 + ',' + (y2 - dy) + ' ' + x2 + ',' + y2;
}

/* ---------- 对外入口 ---------- */
export function computeLayout(nodes, edges, opts) {
  const o = opts || {};
  const mode = normalizeLayoutMode(o.mode);
  const list = Array.isArray(nodes) ? nodes.filter(n => n && n.id != null) : [];
  const es = Array.isArray(edges) ? edges.filter(e => e && e.source != null && e.target != null) : [];
  const canvasW = Number(o.width) > 0 ? Number(o.width) : 0;
  if (!list.length) return { w: 0, h: 0, pos: {}, mode };
  // 去重（同 id 只取第一次出现），避免坐标互相覆盖
  const seen = new Set();
  const uniq = list.filter(n => { const id = String(n.id); if (seen.has(id)) return false; seen.add(id); return true; });
  const size = new Map(uniq.map(n => [n.id, dims(n)]));
  if (mode === 'tree') return layoutTree(uniq, es, size, canvasW);
  if (mode === 'lanes') return layoutLanes(uniq, es, size, canvasW);
  if (mode === 'radial') return layoutRadial(uniq, es, size);
  return layoutChain(uniq, es, size);
}
