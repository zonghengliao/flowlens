/* 画布拖拽连边（改任务依赖）的纯逻辑：校验 / 成环判定 / 文案 / 本机模式开关。
 * 不碰 DOM、不调 invoke；main.js 只负责手势与渲染，规则与文案都在这里，便于 app/tests/links.test.mjs 单测。
 * 数据口径：edges 是 D.edges 的数组，元素形如 { source: 父任务id, target: 子任务id }（与 edgeEls key 'src>tgt' 一致）。 */

/* 校验失败的中文原因（界面 toast / 弹层里直接用） */
export const LINK_BAD = {
  missing: '请从节点上的连接点拖到另一个节点上',
  agg: '折叠聚合节点不支持连边，请先点开聚合节点再连',
  self: '不能把任务连到自己：父任务和子任务不能是同一个任务',
  absent: '这条依赖已经不存在（可能刚被别处删除），画布稍后会自动刷新'
};

/* 与 insights.js 的 edgeKey 同口径：'父>子' */
export function linkKey(from, to) { return String(from) + '>' + String(to); }

export function edgeList(edges) {
  return Array.isArray(edges) ? edges.filter(e => e && e.source != null && e.target != null) : [];
}

export function hasEdge(edges, from, to) {
  return edgeList(edges).some(e => e.source === from && e.target === to);
}

/* 从 start 出发沿依赖方向能走到 goal 吗（含 start === goal 的零步可达）。
 * 用 BFS + visited 集合，图里有环也不会打转。 */
export function reachable(edges, start, goal) {
  if (start == null || goal == null) return false;
  if (start === goal) return true;
  const out = new Map();
  for (const e of edgeList(edges)) {
    if (!out.has(e.source)) out.set(e.source, []);
    out.get(e.source).push(e.target);
  }
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift();
    const next = out.get(cur) || [];
    for (const nxt of next) {
      if (nxt === goal) return true;
      if (!seen.has(nxt)) { seen.add(nxt); queue.push(nxt); }
    }
  }
  return false;
}

/* 新增 from（父）→ to（子）这条依赖会不会成环：等价于现有图里从 to 已经能走到 from。
 * from === to（自环）也算成环（validateLink 会先把它挡成 self，给出更直白的文案）。 */
export function wouldCycle(edges, from, to) {
  if (from == null || to == null) return false;
  if (from === to) return true;
  return reachable(edges, to, from);
}

/* 拖拽落点后、发 task_link 之前的完整校验（顺序：缺端点 → 聚合节点 → 自连 → 重复 → 成环） */
export function validateLink(edges, from, to) {
  if (!from || !to) return { ok: false, code: 'missing', reason: LINK_BAD.missing };
  if (String(from).startsWith('agg:') || String(to).startsWith('agg:')) return { ok: false, code: 'agg', reason: LINK_BAD.agg };
  if (from === to) return { ok: false, code: 'self', reason: LINK_BAD.self };
  if (hasEdge(edges, from, to)) {
    return { ok: false, code: 'dup', reason: '这条依赖已经存在：' + from + ' 已经是 ' + to + ' 的父任务' };
  }
  if (wouldCycle(edges, from, to)) {
    return {
      ok: false, code: 'cycle',
      reason: '会形成依赖环：' + from + ' 已经（直接或间接）依赖 ' + to + '，不能再把 ' + from + ' 设为 ' + to + ' 的父任务'
    };
  }
  return { ok: true, code: '', reason: '' };
}

/* 删除依赖前的校验：边必须还在（避免确认弹窗停留期间被别处删掉后报后端错） */
export function validateUnlink(edges, from, to) {
  if (!from || !to) return { ok: false, code: 'missing', reason: LINK_BAD.missing };
  if (!hasEdge(edges, from, to)) return { ok: false, code: 'absent', reason: LINK_BAD.absent };
  return { ok: true, code: '', reason: '' };
}

/* 本机 / 远程写入口径：与抽屉「操作」区一致（isTauri 且非远程）。
 * 返回空串 = 允许连边；否则返回给用户看的中文提示。 */
export function linkBlockedReason(opts) {
  const o = opts || {};
  if (!o.tauri) return '浏览器预览只读：连边改依赖需要桌面端本机模式';
  if (o.mode === 'remote' || o.remote) return '远程模式下只读：连边改依赖仅本机模式可用';
  if (o.detached) return '独立窗口只读：连边改依赖请回主窗口操作';
  return '';
}
export function linkAllowed(opts) { return linkBlockedReason(opts) === ''; }

/* 标题太长时在确认文案里截断，避免弹层被撑爆（只影响展示，不动真实标题） */
export function clipTitle(s, max) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const n = max > 0 ? max : 20;
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

/* 拖拽连线时的临时虚线路径（世界坐标）：横向留出控制点，跟着鼠标走不卡手 */
export function draftPath(x1, y1, x2, y2) {
  const dx = Math.max(18, Math.abs(x2 - x1) * 0.42);
  return 'M' + x1 + ',' + y1 + ' C' + (x1 + dx) + ',' + y1 + ' ' + (x2 - dx) + ',' + y2 + ' ' + x2 + ',' + y2;
}

/* 建立依赖的确认弹层文案：问句 + 后果说明 + 按钮 */
export function linkConfirm(parent, child) {
  const p = parent || {}, c = child || {};
  const pid = String(p.id || ''), cid = String(c.id || '');
  return {
    title: '把 ' + pid + '「' + clipTitle(p.title) + '」设为 ' + cid + '「' + clipTitle(c.title) + '」的父任务？',
    note: '确认后 ' + cid + ' 要等 ' + pid + ' 完成才能调度；写入本机 hermes kanban。',
    ok: '确认设为父任务',
    cancel: '取消'
  };
}

/* 删除依赖的确认弹层文案 */
export function unlinkConfirm(parent, child) {
  const p = parent || {}, c = child || {};
  const pid = String(p.id || ''), cid = String(c.id || '');
  return {
    title: '删除依赖：' + pid + ' → ' + cid + '？',
    note: '确认后 ' + cid + ' 不再等待 ' + pid + '；只删这条依赖，任务本身不动。',
    ok: '确认删除依赖',
    cancel: '取消'
  };
}

/* 成功提示（把后端的返回文本接在后头，失败由调用方原样展示后端错误） */
export function linkDoneText(parentId, childId, out) {
  const tail = String(out == null ? '' : out).replace(/\s+/g, ' ').trim();
  return '已建立依赖：' + parentId + ' → ' + childId + (tail ? '（' + tail + '）' : '');
}
export function unlinkDoneText(parentId, childId, out) {
  const tail = String(out == null ? '' : out).replace(/\s+/g, ' ').trim();
  return '已删除依赖：' + parentId + ' → ' + childId + (tail ? '（' + tail + '）' : '');
}
