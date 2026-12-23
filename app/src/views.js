// 保存视图 / 关注任务 / 跨项目搜索的纯数据处理（只操作本机 localStorage 数据，不写 Hermes）
import { normalizeFilter, filterSummary } from './filters.js';

export const VIEWS_KEY = 'fl.views.v1';
export const WATCH_KEY = 'fl.watch.v1';
const MAX_VIEWS = 24;
const MAX_WATCH = 120;

function str(v) { return typeof v === 'string' ? v : ''; }
function cleanHidden(v) {
  if (!Array.isArray(v)) return [];
  return Array.from(new Set(v.filter(x => typeof x === 'string' && x)));
}

// 视图 schema：name / board / q / hidden / collapseDone + 条件筛选四字段（assignee / priority / days / failures）。
// 旧视图没有条件筛选字段时 normalizeFilter 按「全部」补齐，读旧数据不用迁移。
export function cleanView(v) {
  if (!v || typeof v !== 'object' || !str(v.name).trim()) return null;
  const f = normalizeFilter(v);
  return {
    name: str(v.name).trim().slice(0, 40),
    board: str(v.board),
    q: str(v.q).trim(),
    hidden: cleanHidden(v.hidden),
    collapseDone: v.collapseDone !== false,
    assignee: f.assignee,
    priority: f.priority,
    days: f.days,
    failures: f.failures,
  };
}

export function parseViews(raw) {
  let arr;
  try { arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [], seen = new Set();
  for (const it of arr) {
    const v = cleanView(it);
    if (!v || seen.has(v.name)) continue;
    seen.add(v.name);
    out.push(v);
    if (out.length >= MAX_VIEWS) break;
  }
  return out;
}

export function viewSummary(v) {
  const parts = [];
  if (v && v.q) parts.push('搜索「' + v.q + '」');
  const hidden = cleanHidden(v && v.hidden);
  if (hidden.length) parts.push('隐藏 ' + hidden.length + ' 种状态');
  else parts.push('全部状态');
  const fs = filterSummary(v);
  if (fs) parts.push(fs);
  return parts.join(' · ');
}

export function watchKey(board, project, id) {
  return str(board) + '|' + str(project) + '|' + str(id);
}

export function cleanWatch(v) {
  if (!v || typeof v !== 'object' || !str(v.id)) return null;
  return {
    board: str(v.board), project: str(v.project), projectName: str(v.projectName),
    id: str(v.id), title: str(v.title), status: str(v.status), assignee: str(v.assignee),
  };
}

export function parseWatch(raw) {
  let arr;
  try { arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [], seen = new Set();
  for (const it of arr) {
    const w = cleanWatch(it);
    if (!w) continue;
    const k = watchKey(w.board, w.project, w.id);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(w);
    if (out.length >= MAX_WATCH) break;
  }
  return out;
}

// 把各项目流程图里的任务拍平成可搜索行，排除归档与边界节点
export function flattenRows(board, projects, flows) {
  const rows = [];
  (projects || []).forEach(p => {
    const f = flows && flows[p.id];
    if (!f || !Array.isArray(f.nodes)) return;
    for (const n of f.nodes) {
      if (!n || n.boundary || n.status === 'archived') continue;
      rows.push({ board: board, project: p.id, projectName: p.name || p.id, node: n });
    }
  });
  return rows;
}

function hitScore(n, id, title, assignee, needle) {
  const idl = String(id || '').toLowerCase();
  if (idl === needle) return 5;
  if (idl && idl.startsWith(needle)) return 4;
  if (String(title || '').toLowerCase().includes(needle)) return 3;
  if (String(assignee || '').toLowerCase().includes(needle)) return 2;
  return 1;
}

export function searchRows(rows, q, limit) {
  const needle = str(q).trim().toLowerCase();
  const cap = limit || 80;
  if (!needle) return [];
  const scored = [];
  for (const r of (rows || [])) {
    const n = r && r.node;
    if (!n) continue;
    const hay = [n.title, n.id, n.assignee, n.sessionTitle, r.projectName];
    for (const c of (n.comments || [])) if (c) hay.push(c.body, c.author);
    for (const e of (n.events || [])) if (e) hay.push(e.label, e.detail, e.kind);
    for (const run of (n.runs || [])) if (run) hay.push(run.summary, run.error, run.profile);
    const text = hay.map(x => String(x == null ? '' : x).toLowerCase());
    if (text.some(x => x.includes(needle))) {
      scored.push({
        r,
        score: hitScore(n, n.id, n.title, n.assignee, needle),
        archived: !!n.archived || n.status === 'archived',
        time: Number(n.completed_at) || Number(n.created_at) || 0,
        id: String(n.id || ''),
      });
    }
  }
  // 先按相关性排序再截断：相关性高的命中不能被靠前的时间顺序挤出上限。
  scored.sort((a, b) =>
    (b.score - a.score) ||
    ((a.archived ? 1 : 0) - (b.archived ? 1 : 0)) ||
    (b.time - a.time) ||
    a.id.localeCompare(b.id));
  return scored.slice(0, cap).map(x => x.r);
}

export function upsertWatch(list, item) {
  const w = cleanWatch(item);
  const cur = parseWatch(list);
  if (!w) return cur;
  const k = watchKey(w.board, w.project, w.id);
  const i = cur.findIndex(x => watchKey(x.board, x.project, x.id) === k);
  if (i >= 0) cur[i] = w; else cur.unshift(w);
  return cur.slice(0, MAX_WATCH);
}

export function removeWatch(list, board, project, id) {
  const k = watchKey(board, project, id);
  return parseWatch(list).filter(x => watchKey(x.board, x.project, x.id) !== k);
}
