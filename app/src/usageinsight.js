// 耗时与用量明细（阶段 3）：从当前项目的任务节点与运行记录汇总，
// 不碰 DOM、不调用后端；分日 token 依赖任务级累计用量，拿不到就明确标不可用。
const BAD_EVENT = new Set(['blocked', 'gave_up', 'crashed', 'timed_out', 'worker_lost', 'reclaimed', 'rate_limited', 'failed', 'error', 'block_loop_detected']);

function msOf(ts) {
  const n = Number(ts);
  if (!isFinite(n) || n <= 0) return 0;
  return n > 1e11 ? n : n * 1000;
}

function dayKey(ms) {
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + m + '-' + day;
}

function failedRun(r) {
  if (!r) return false;
  const s = String(r.status || '').toLowerCase();
  const o = String(r.outcome || '').toLowerCase();
  return s === 'failed' || o === 'failed' || s === 'error' || s === 'crashed' || s === 'timed_out';
}

function runDur(r) {
  const a = msOf(r && r.startedAt), b = msOf(r && r.endedAt);
  return a && b && b >= a ? b - a : null;
}

function emptyAgg() {
  return { tasks: 0, runs: 0, failed: 0, durSum: 0, durN: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 };
}

function addNode(agg, n, u) {
  agg.tasks += 1;
  agg.runs += (n.runs || []).length;
  agg.failed += (n.runs || []).filter(failedRun).length;
  for (const r of (n.runs || [])) {
    const d = runDur(r);
    if (d != null) { agg.durSum += d; agg.durN += 1; }
  }
  if (u) {
    agg.input += Number(u.inputTokens) || 0;
    agg.output += Number(u.outputTokens) || 0;
    agg.cacheRead += Number(u.cacheReadTokens) || 0;
    agg.cacheWrite += Number(u.cacheWriteTokens) || 0;
    agg.costUsd += Number(u.costUsd) || 0;
  }
}

function finish(agg) {
  return {
    tasks: agg.tasks,
    runs: agg.runs,
    failed: agg.failed,
    avgMs: agg.durN ? Math.round(agg.durSum / agg.durN) : null,
    tokens: agg.input + agg.output,
    inputTokens: agg.input,
    outputTokens: agg.output,
    cacheRead: agg.cacheRead,
    cacheWrite: agg.cacheWrite,
    costUsd: agg.costUsd
  };
}

function normReason(n) {
  let raw = '';
  const runs = n.runs || [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i];
    if (!failedRun(r)) continue;
    raw = String(r.error || r.summary || '').trim();
    if (raw) break;
  }
  if (!raw) {
    const evs = n.events || [];
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (e && (e.tone === 'bad' || BAD_EVENT.has(String(e.kind || '').toLowerCase()))) {
        raw = String(e.label || e.detail || e.kind || '').trim();
        if (raw) break;
      }
    }
  }
  if (!raw) raw = '未记录失败原因';
  raw = raw.replace(/\s+/g, ' ');
  return raw.length > 120 ? raw.slice(0, 117) + '…' : raw;
}

/**
 * @param {any[]} nodes get_flow 的任务节点
 * @param {number} nowMs 当前毫秒时间
 * @param {number} days 天数（默认 7）
 */
export function buildUsageBreakdown(nodes, nowMs = Date.now(), days = 7) {
  const nDays = Math.max(1, Math.min(30, Number(days) || 7));
  const now = msOf(nowMs) || Date.now();
  const dayList = [];
  for (let i = nDays - 1; i >= 0; i--) dayList.push(dayKey(now - i * 86400000));
  const dayIdx = new Map(dayList.map((k, i) => [k, i]));
  const daily = dayList.map(k => ({ key: k, runs: 0, failed: 0, durSum: 0, durN: 0 }));
  const assignees = new Map();
  const models = new Map();
  const reasons = new Map();
  const total = emptyAgg();
  let hasUsage = false;
  const scope = (nodes || []).filter(n => n && n.status !== 'archived' && !n.boundary);
  for (const n of scope) {
    const u = n.usage || null;
    if (u) hasUsage = true;
    const who = String(n.assignee || '').trim() || '(未分配)';
    if (!assignees.has(who)) assignees.set(who, emptyAgg());
    addNode(assignees.get(who), n, u);
    addNode(total, n, u);
    const model = u ? (String(u.model || '').trim() || '(未记录模型)') : null;
    if (model) {
      if (!models.has(model)) models.set(model, emptyAgg());
      addNode(models.get(model), n, u);
    }
    for (const r of (n.runs || [])) {
      const ts = msOf(r.endedAt) || msOf(r.startedAt);
      if (!ts) continue;
      const idx = dayIdx.get(dayKey(ts));
      if (idx == null) continue;
      daily[idx].runs += 1;
      if (failedRun(r)) daily[idx].failed += 1;
      const d = runDur(r);
      if (d != null) { daily[idx].durSum += d; daily[idx].durN += 1; }
    }
    if ((n.runs || []).some(failedRun) || (n.events || []).some(e => e && (e.tone === 'bad' || BAD_EVENT.has(String(e.kind || '').toLowerCase())))) {
      const reason = normReason(n);
      reasons.set(reason, (reasons.get(reason) || 0) + 1);
    }
  }
  const pack = map => Array.from(map.entries()).map(([key, v]) => ({ key, ...finish(v) }))
    .sort((a, b) => (b.costUsd - a.costUsd) || (b.tokens - a.tokens) || (b.runs - a.runs) || a.key.localeCompare(b.key));
  const failures = Array.from(reasons.entries()).map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => (b.count - a.count) || a.reason.localeCompare(b.reason)).slice(0, 8);
  return {
    hasUsage,
    days: nDays,
    total: finish(total),
    byAssignee: pack(assignees),
    byModel: pack(models),
    byProject: null,
    failures,
    daily: daily.map(d => ({
      key: d.key,
      runs: d.runs,
      failed: d.failed,
      avgMs: d.durN ? Math.round(d.durSum / d.durN) : null
    })),
    tokensDailyAvailable: false
  };
}
