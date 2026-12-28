// 指挥中心只读数据模型（阶段 1）：从现有 flow / live / alerts 组装一屏指标，不写库、不编造。
import { toMs } from './alerts.js';
import { DASH_ORDER as SHARED_DASH_ORDER, STATUS_LABEL, statusCssKey } from './statuses.js';
import { escHtml } from './inbox-view.js';

export const DASH_ORDER = SHARED_DASH_ORDER;
export const DASH_LABELS = STATUS_LABEL;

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

/** 把后端按天用量对齐到近 7 天分桶（rows: DayUsage[]，按 day 对 key）。 */
export function tokenDaySeries(daily, rows) {
  const byDay = new Map((Array.isArray(rows) ? rows : []).map(r => [r && r.day, r]));
  let total = 0, cacheRead = 0, cacheWrite = 0, max = 0, sessions = 0;
  const days = (Array.isArray(daily) ? daily : []).map(b => {
    const r = byDay.get(b.key) || {};
    const input = Number(r.inputTokens) || 0;
    const output = Number(r.outputTokens) || 0;
    const tok = input + output;
    const cr = Number(r.cacheReadTokens) || 0;
    const cw = Number(r.cacheWriteTokens) || 0;
    const ss = Number(r.sessions) || 0;
    total += tok; cacheRead += cr; cacheWrite += cw; sessions += ss;
    if (tok > max) max = tok;
    return { ...b, input, output, tokens: tok, cacheRead: cr, cacheWrite: cw, sessions: ss };
  });
  return { days, total, cacheRead, cacheWrite, sessions, max: max || 1 };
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

/** 指挥中心状态分布条 + 图例按钮（纯 HTML）。status 同时进 data-status 与 CSS 变量名，
 *  任何属性值都先 HTML 转义；百分比 / 计数收敛为数字，避免样式注入。 */
export function statusMixHtml(statusMix) {
  const list = Array.isArray(statusMix) ? statusMix : [];
  const pct = x => {
    const n = Number(x && x.pct);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
  };
  const count = x => {
    const n = Number(x && x.count);
    return Number.isFinite(n) ? n : 0;
  };
  const mix = list.map(x => {
    const stCss = escHtml(statusCssKey(x && x.status));
    return '<i style="width:' + pct(x) + '%;background:var(--st-' + stCss + ')" title="' +
      escHtml(String((x && x.label) == null ? '' : x.label) + ' ' + count(x) + ' · ' + pct(x) + '%') + '"></i>';
  }).join('');
  const mixList = list.map(x => {
    const stAttr = escHtml(x && x.status);
    const stCss = escHtml(statusCssKey(x && x.status));
    return '<button type="button" data-cmd="status" data-status="' + stAttr + '"><i style="--c:var(--st-' + stCss + ')"></i>' +
      escHtml(x && x.label) + ' ' + count(x) + '</button>';
  }).join('');
  return { mix, mixList };
}
