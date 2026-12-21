/* FlowLens-47 时间线回放 · 纯函数层
 *
 * 只读：不新增表、不写库、不发请求；所有「历史时刻状态」都在内存里由事件推导。
 * 事件状态字段来源：Rust 端 model::event_status 按 payload 写出的 st；
 * 老数据/远程缺 st 时按 kind 兜底（KIND_STATUS）。
 */

/* 事件种类 → 事件发生后任务状态（仅兜底用，优先用事件自带的 st） */
const KIND_STATUS = {
  created: 'todo',
  promoted: 'ready',
  claimed: 'running',
  spawned: 'running',
  owner_admitted: 'running',
  worker_bound: 'running',
  worker_started: 'running',
  completed: 'done',
  blocked: 'blocked',
  block_loop_detected: 'blocked',
  gave_up: 'blocked',
  unblocked: 'ready',
  crashed: 'ready',
  timed_out: 'ready',
  rate_limited: 'ready',
  reclaimed: 'ready',
  worker_lost: 'ready',
  archived: 'archived',
  cancelled: 'cancelled',
};

export const STATUS_LABEL = {
  todo: '待办',
  ready: '就绪',
  running: '运行中',
  blocked: '阻塞',
  review: '待审',
  done: '完成',
  cancelled: '已取消',
  archived: '归档',
};

/* 状态汇总的展示顺序 */
const STATUS_ORDER = ['running', 'blocked', 'ready', 'todo', 'review', 'done', 'cancelled', 'archived'];

/* 事件 → 事件发生后任务所处状态；None（返回 null）= 该事件不改变状态 */
export function eventStatus(ev) {
  if (!ev) return null;
  if (ev.st) return String(ev.st);
  const k = String(ev.kind || '');
  return KIND_STATUS[k] || null;
}

/* 把各节点的事件摊平成一条按时间升序的时间线（跳过没有时间戳的事件） */
export function buildTimeline(nodes) {
  const out = [];
  for (const n of (nodes || [])) {
    if (!n || !n.id) continue;
    const evs = Array.isArray(n.events) ? n.events : [];
    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i] || {};
      const ts = Number(ev.ts) || 0;
      if (ts <= 0) continue;
      out.push({
        ts,
        taskId: n.id,
        title: n.title || n.id,
        kind: String(ev.kind || ''),
        label: String(ev.label || ev.kind || '事件'),
        detail: String(ev.detail || ''),
        tone: String(ev.tone || ''),
        st: eventStatus(ev),
        ord: i,
      });
    }
  }
  out.sort((a, b) =>
    a.ts - b.ts ||
    (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0) ||
    a.ord - b.ord);
  return out;
}

/* 时间线的起止（无事件 → 全 0） */
export function replayRange(timeline) {
  if (!Array.isArray(timeline) || !timeline.length) return { min: 0, max: 0 };
  return { min: timeline[0].ts, max: timeline[timeline.length - 1].ts };
}

/* 重建时刻 t（含该秒）的全局状态快照
 * - 有事件的任务：从「未开始」(todo) 起，按事件顺序应用 ts<=t 的事件
 * - 没有任何带状态事件的任务：保持当前状态（没有依据就不猜）
 */
export function snapshotAt(timeline, t, nodes) {
  const tl = Array.isArray(timeline) ? timeline : [];
  const statuses = {};
  const tracked = new Set();
  for (const e of tl) if (e && e.st) tracked.add(e.taskId);
  for (const n of (nodes || [])) {
    if (!n || !n.id) continue;
    statuses[n.id] = tracked.has(n.id) ? 'todo' : (n.status || 'todo');
  }
  for (const e of tl) {
    if (!e || e.ts > t) break;
    if (!e.st) continue;
    statuses[e.taskId] = e.st;
  }
  const blocked = new Set();
  for (const id of Object.keys(statuses)) if (statuses[id] === 'blocked') blocked.add(id);
  return { at: t, statuses, blocked };
}

/* 时刻 t 之前（含）最近 limit 条事件，新的在前 */
export function recentAt(timeline, t, limit = 20) {
  const tl = Array.isArray(timeline) ? timeline : [];
  const out = [];
  for (let i = tl.length - 1; i >= 0 && out.length < limit; i--) {
    if (tl[i] && tl[i].ts <= t) out.push(tl[i]);
  }
  return out;
}

/* 状态计数（按 STATUS_ORDER 排列，只给非 0 项） */
export function replayCounts(statuses) {
  const m = {};
  for (const id of Object.keys(statuses || {})) {
    const s = statuses[id] || 'todo';
    m[s] = (m[s] || 0) + 1;
  }
  const out = [];
  for (const s of STATUS_ORDER) if (m[s]) out.push({ status: s, label: STATUS_LABEL[s] || s, count: m[s] });
  for (const s of Object.keys(m)) {
    if (!STATUS_ORDER.includes(s)) out.push({ status: s, label: STATUS_LABEL[s] || s, count: m[s] });
  }
  return out;
}

/* 一行摘要文本 */
export function replaySummary(statuses) {
  const cs = replayCounts(statuses);
  if (!cs.length) return '无任务';
  return cs.map((c) => `${c.label} ${c.count}`).join(' · ');
}

/* 倍速循环 1 → 2 → 4 → 8 → 1 */
export function nextSpeed(cur) {
  const seq = [1, 2, 4, 8];
  const i = seq.indexOf(Number(cur));
  return seq[(i + 1) % seq.length];
}

/* 时间戳格式化：MM-DD HH:MM（本地时区） */
export function fmtClock(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts) * 1000);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* 给定当前图上的边键（"src>tgt"）与阻塞节点集合 → 返回应标红的边键（目标节点被阻塞即标红） */
export function blockedEdges(edgeKeys, blocked) {
  const out = [];
  for (const k of (edgeKeys || [])) {
    const i = String(k).indexOf('>');
    if (i < 0) continue;
    if (blocked && blocked.has(String(k).slice(i + 1))) out.push(String(k));
  }
  return out;
}

/* 滑块位置(0..1) ↔ 时间戳；steps 为整数刻度数（滑块精度） */
export function tToPos(t, range) {
  const span = range.max - range.min;
  if (span <= 0) return 0;
  const p = (t - range.min) / span;
  return Math.max(0, Math.min(1, p));
}

export function posToT(pos, range) {
  const span = range.max - range.min;
  if (span <= 0) return range.min;
  const p = Math.max(0, Math.min(1, Number(pos) || 0));
  return Math.round(range.min + p * span);
}
