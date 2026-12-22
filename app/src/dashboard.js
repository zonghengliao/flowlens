// 指挥中心只读数据模型（阶段 1）：从现有 flow / live / alerts 组装一屏指标，不写库、不编造。
import { toMs } from './alerts.js';

export const DASH_ORDER = ['done', 'running', 'review', 'blocked', 'scheduled', 'ready', 'todo', 'triage', 'archived'];
export const DASH_LABELS = {
  triage: '待分诊', todo: '待办', scheduled: '已排期', ready: '就绪',
  running: '执行中', blocked: '阻塞', review: '待审', done: '已完成', archived: '已归档'
};

function pad(n) { return n < 10 ? '0' + n : String(n); }
function dayKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function dayLabel(ms) {
  const d = new Date(ms);
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

export function dashDayBuckets(nowMs, days = 7) {
  const n = Math.max(1, Math.floor(Number(days) || 7));
  const end = new Date(toMs(nowMs) || Date.now());
  end.setHours(0, 0, 0, 0);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const ms = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i).getTime();
    out.push({ key: dayKey(ms), label: dayLabel(ms), ms, created: 0, done: 0 });
  }
  return out;
}

/** 跨看板项目总览的汇总（rows: [{ project, flow, error }]），口径与既有项目总览一致。 */
export function portfolioSummary(rows) {
  let total = 0, done = 0, running = 0, blocked = 0, review = 0, failed = 0;
  const items = [];
  for (const r of (rows || [])) {
    if (!r || r.error) { failed++; items.push({ ...(r || {}), error: (r && r.error) || '读取失败', counts: {}, total: 0, pct: 0 }); continue; }
    const nodes = ((r.flow && r.flow.nodes) || []).filter(n => n && !n.boundary && n.status !== 'archived');
    const c = {};
    for (const n of nodes) c[n.status] = (c[n.status] || 0) + 1;
    total += nodes.length;
    done += c.done || 0;
    running += c.running || 0;
    blocked += c.blocked || 0;
    review += c.review || 0;
    items.push({ ...r, counts: c, total: nodes.length, pct: nodes.length ? Math.round((c.done || 0) / nodes.length * 100) : 0 });
  }
  return {
    total, done, running, blocked, review, failed,
    pct: total ? Math.round(done / total * 100) : 0,
    items
  };
}

const normTitle = s => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * 把全机活跃会话收敛到「当前项目 + 任务确实执行中」。
 * 会话可能滞后于任务状态（任务已完成但会话尚未退出），也可能来自其他项目；
 * 指挥中心的当前运行必须与任务页同口径，不能把已完成任务重新算作运行中。
 */
export function scopeLiveToFlow(flow, live) {
  if (!live || !Array.isArray(live.running)) return live;
  const nodes = (Array.isArray(flow && flow.nodes) ? flow.nodes : []).filter(n => n && !n.boundary);
  const byId = new Map();
  const byTitle = new Map();
  for (const n of nodes) {
    byId.set(n.id, n);
    const k = normTitle(n.title);
    if (!k) continue;
    if (!byTitle.has(k)) byTitle.set(k, []);
    byTitle.get(k).push(n);
  }
  const pickNode = it => {
    if (it.taskId) return byId.get(it.taskId) || null;
    const list = byTitle.get(normTitle(it.title)) || [];
    return list.find(n => n.status === 'running' && !n.orphan) || list[0] || null;
  };
  const running = [];
  for (const it of live.running) {
    if (!it) continue;
    const node = pickNode(it);
    if (!node) continue; // 不属于当前项目
    if (node.status !== 'running' || node.orphan) continue; // 已完成/待审/阻塞等，不留在当前运行
    running.push({ ...it, taskId: it.taskId || node.id });
  }
  const errors = live.errors;
  const errCount = Array.isArray(errors) ? errors.length : (Number(live.errors) || 0);
  return { ...live, running, count: running.length + errCount };
}

/**
 * 指挥中心模型：
 * flow = D（含 nodes/edges/board/project），live = LIVE，alerts = ALERTS，
 * extras = { avgDurMs, costUsd, hasCost, usageTasks, unread }
 */
export function buildDashboard(flow, live, alerts, nowMs, extras = {}) {
  const now = toMs(nowMs) || Date.now();
  const allNodes = Array.isArray(flow && flow.nodes) ? flow.nodes : [];
  const nodes = allNodes.filter(n => n && !n.boundary && n.status !== 'archived');
  const counts = {};
  for (const n of nodes) counts[n.status] = (counts[n.status] || 0) + 1;
  const total = nodes.length;
  const done = counts.done || 0;
  const running = (nodes.filter(n => n.status === 'running' && !n.orphan))
    .map(n => ({
      id: n.id, title: n.title || '', assignee: n.assignee || '',
      startedAt: toMs(n.startedAt), elapsedMs: n.startedAt ? Math.max(0, now - toMs(n.startedAt)) : null
    }))
    .sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  const reviewNodes = nodes.filter(n => n.status === 'review')
    .map(n => ({ id: n.id, title: n.title || '', assignee: n.assignee || '', status: 'review', kind: 'review', since: n.startedAt || n.completedAt || n.createdAt || 0 }))
    .sort((a, b) => toMs(a.since) - toMs(b.since));
  const blockedNodes = nodes.filter(n => n.status === 'blocked' || (n.status === 'running' && n.orphan))
    .map(n => ({
      id: n.id, title: n.title || '', assignee: n.assignee || '',
      status: n.orphan ? 'running' : 'blocked', kind: n.orphan ? 'zombie' : 'blocked',
      since: n.createdAt || n.startedAt || 0
    }))
    .sort((a, b) => toMs(a.since) - toMs(b.since));

  const buckets = dashDayBuckets(now, 7);
  const byKey = new Map(buckets.map(b => [b.key, b]));
  for (const n of nodes) {
    const c = toMs(n.createdAt);
    if (c) { const b = byKey.get(dayKey(c)); if (b) b.created++; }
    const d = toMs(n.completedAt);
    if (d) { const b = byKey.get(dayKey(d)); if (b) b.done++; }
  }
  const dailyMax = Math.max(1, ...buckets.map(b => Math.max(b.created, b.done)));

  const events = [];
  for (const n of nodes) {
    for (const e of (n.events || [])) {
      if (!e) continue;
      events.push({
        nodeId: n.id, title: n.title || '', assignee: n.assignee || '',
        kind: e.kind || '', label: e.label || e.kind || '', detail: e.detail || '',
        tone: e.tone || '', ts: toMs(e.ts)
      });
    }
  }
  events.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const recentEvents = events.slice(0, 10);

  const liveRun = ((live && live.running) || []).map(it => ({
    profile: it.profile || '', source: it.source || '', title: it.title || '',
    detail: it.detail || '', taskId: it.taskId || '', startedAt: toMs(it.startedAt) || now,
    harnessLabel: it.harnessLabel || ''
  }));
  const liveErr = ((live && live.errors) || []).length;
  const alertList = Array.isArray(alerts) ? alerts : [];
  const unread = Math.max(0, Number(extras.unread) || 0);

  const statusMix = DASH_ORDER.filter(k => counts[k]).map(k => ({
    status: k, label: DASH_LABELS[k], count: counts[k],
    pct: total ? Math.round(counts[k] / total * 1000) / 10 : 0
  }));

  return {
    board: (flow && flow.board) || '', project: (flow && (flow.project && flow.project.name)) || '',
    total, done, runningCount: running.length, reviewCount: reviewNodes.length, blockedCount: blockedNodes.length,
    pct: total ? Math.round(done / total * 100) : 0,
    counts, statusMix, running, reviewNodes, blockedNodes,
    pending: [...blockedNodes.map(x => ({ ...x, urgent: 1 })), ...reviewNodes.map(x => ({ ...x, urgent: 0 }))],
    pendingCount: reviewNodes.length + blockedNodes.length,
    daily: buckets, dailyMax, recentEvents,
    live: { running: liveRun, errors: liveErr, count: liveRun.length + liveErr },
    alerts: { recent: alertList.slice(0, 5), unread, total: alertList.length },
    avgDurMs: extras.avgDurMs != null ? extras.avgDurMs : null,
    costUsd: extras.costUsd != null ? extras.costUsd : null,
    hasCost: !!extras.hasCost,
    usageTasks: extras.usageTasks || 0,
    hasUsage: !!extras.usage,
    usage: extras.usage || null
  };
}
