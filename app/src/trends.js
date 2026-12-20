// 趋势与体检快照：纯函数，按本机时间统计近 7 天完成量与负责人负载；只读数据，不写 Hermes。
import { toMs } from './alerts.js';

export const SNAPSHOTS_KEY = 'fl.snapshots.v1';
const MAX_SNAPS = 60;

function pad(n) { return n < 10 ? '0' + n : String(n); }
function dayKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function dayLabel(ms) {
  const d = new Date(ms);
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

export function lastDays(now, n = 7) {
  const nowMs = toMs(now) || Date.now();
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const ms = d.getTime() - i * 86400000;
    out.push({ key: dayKey(ms), label: dayLabel(ms), ms });
  }
  return out;
}

/** 近 N 天吞吐 + 负责人负载（当前活跃 + 近 N 天完成） */
export function computeTrends(flow, now = Date.now(), days = 7) {
  const nowMs = toMs(now) || Date.now();
  const buckets = lastDays(nowMs, days);
  const idx = new Map(buckets.map((b, i) => [b.key, i]));
  const nodes = ((flow && flow.nodes) || []).filter(n => n && !n.boundary && n.status !== 'archived');
  const done = buckets.map(b => ({ ...b, count: 0 }));
  const owners = new Map();
  const owner = name => {
    const key = String(name || '').trim() || '未分配';
    if (!owners.has(key)) owners.set(key, { name: key, running: 0, blocked: 0, pending: 0, done7d: 0, daily: buckets.map(() => 0) });
    return owners.get(key);
  };
  for (const n of nodes) {
    const o = owner(n.assignee);
    if (n.status === 'running' && !n.orphan) o.running++;
    else if (n.status === 'blocked' || (n.status === 'running' && n.orphan)) o.blocked++;
    else if (['todo', 'ready', 'scheduled', 'triage', 'review'].includes(n.status)) o.pending++;
    if (n.status === 'done') {
      const t = toMs(n.completedAt);
      if (t && t >= buckets[0].ms) {
        const i = idx.get(dayKey(t));
        if (i != null) {
          done[i].count++;
          o.done7d++;
          o.daily[i]++;
        }
      }
    }
  }
  const maxDay = Math.max(1, ...done.map(d => d.count));
  const ownerList = Array.from(owners.values()).sort((a, b) =>
    (b.running + b.blocked) - (a.running + a.blocked) ||
    b.done7d - a.done7d || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  const maxOwnerDay = Math.max(1, ...ownerList.flatMap(o => o.daily));
  return {
    days,
    buckets: done,
    totalDone: done.reduce((s, d) => s + d.count, 0),
    maxDay,
    owners: ownerList,
    maxOwnerDay,
  };
}

// 体检快照：保存可对比的指标；按看板 + 项目分开存，最多 MAX_SNAPS 条。
export function makeSnapshot(board, project, insights, now = Date.now()) {
  return {
    ts: toMs(now) || Date.now(),
    board: String(board || ''), project: String(project || ''),
    total: insights.total || 0, done: insights.done || 0, pct: insights.pct || 0,
    running: insights.runningCount || 0, blocked: insights.blockedCount || 0,
    retries: insights.retryCount || 0, anomalies: (insights.anomalies || []).length,
    avgDur: insights.avgDur == null ? null : Math.round(insights.avgDur),
    critical: insights.critical ? insights.critical.length : 0,
    maxRun: insights.maxRun == null ? null : Math.round(insights.maxRun),
  };
}

export function parseSnapshots(raw) {
  let arr;
  try { arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const s of arr) {
    if (!s || typeof s !== 'object' || !s.ts) continue;
    const row = {
      ts: toMs(s.ts), board: String(s.board || ''), project: String(s.project || ''),
      total: +s.total || 0, done: +s.done || 0, pct: +s.pct || 0,
      running: +s.running || 0, blocked: +s.blocked || 0,
      retries: +s.retries || 0, anomalies: +s.anomalies || 0,
      avgDur: s.avgDur == null ? null : +s.avgDur,
      critical: +s.critical || 0, maxRun: s.maxRun == null ? null : +s.maxRun,
    };
    out.push(row);
  }
  out.sort((a, b) => b.ts - a.ts);
  return out.slice(0, MAX_SNAPS);
}

export function snapshotKey(s) { return s.board + '\u0000' + s.project + '\u0000' + s.ts; }
export function sameMetrics(a, b) {
  if (!a || !b) return false;
  return ['total', 'done', 'pct', 'running', 'blocked', 'retries', 'anomalies', 'avgDur', 'critical', 'maxRun']
    .every(k => (a[k] == null && b[k] == null) || a[k] === b[k]);
}

/** 追加快照：相同指标不重复记，返回新数组（最新在前）。 */
export function pushSnapshot(list, snap) {
  const cur = parseSnapshots(list);
  if (cur.some(s => snapshotKey(s) === snapshotKey(snap))) return cur;
  const sameScope = cur.find(s => s.board === snap.board && s.project === snap.project);
  if (sameScope && sameMetrics(sameScope, snap) && Math.abs(snap.ts - sameScope.ts) < 30 * 60 * 1000) return cur;
  return [snap, ...cur].sort((a, b) => b.ts - a.ts).slice(0, MAX_SNAPS);
}

export function snapshotsFor(list, board, project) {
  return parseSnapshots(list).filter(s => s.board === String(board || '') && s.project === String(project || ''));
}

/** 当前 vs 上次：返回可显示的增量与文本。 */
export function diffSnapshot(prev, cur) {
  if (!prev || !cur) return [];
  const rows = [];
  const num = (label, key, unit, lowerBetter) => {
    const a = prev[key] == null ? 0 : prev[key], b = cur[key] == null ? 0 : cur[key];
    if (a === b) return;
    const d = b - a;
    const good = lowerBetter ? d < 0 : d > 0;
    rows.push({ label, delta: d, text: label + ' ' + (d > 0 ? '+' : '') + d + (unit || ''), good });
  };
  num('完成数', 'done', '');
  const dp = cur.pct - prev.pct;
  if (dp) rows.push({ label: '完成率', delta: dp, text: '完成率 ' + (dp > 0 ? '+' : '') + dp + 'pt', good: dp > 0 });
  num('执行中', 'running', '', true);
  num('阻塞', 'blocked', '', true);
  num('返工', 'retries', '', true);
  num('数据问题', 'anomalies', '', true);
  num('关键路径', 'critical', ' 步', true);
  const da = (prev.avgDur == null || cur.avgDur == null) ? 0 : cur.avgDur - prev.avgDur;
  if (da && prev.avgDur != null && cur.avgDur != null) {
    rows.push({ label: '平均耗时', delta: da, text: '平均耗时 ' + (da > 0 ? '+' : '') + Math.round(da / 1000) + 's', good: da < 0 });
  }
  return rows;
}
