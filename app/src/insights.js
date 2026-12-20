// 项目体检：纯函数，从 Flow 数据算出当前进度、瓶颈、返工热点与下一步可开工任务。
// 不碰 DOM，方便 Node 单测；主界面只负责渲染与跳转。

export function fmtDur(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return '';
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60), ss = s % 60;
  if (m < 60) return ss ? m + 'm ' + ss + 's' : m + 'm';
  const h = Math.floor(m / 60), mm = m % 60;
  if (h < 24) return mm ? h + 'h ' + mm + 'm' : h + 'h';
  const d = Math.floor(h / 24), hh = h % 24;
  return hh ? d + 'd ' + hh + 'h' : d + 'd';
}

// 后端时间戳是秒（~1.7e9），前端 Date.now() 是毫秒；统一成毫秒再算。
export function toMs(ts) {
  const n = Number(ts);
  if (!isFinite(n) || n <= 0) return 0;
  return n > 1e11 ? n : n * 1000;
}

const BAD_KINDS = new Set(['blocked', 'gave_up', 'crashed', 'timed_out', 'worker_lost', 'reclaimed', 'rate_limited', 'failed', 'error', 'block_loop_detected']);

function latestBad(n) {
  const evs = (n.events || []).filter(e => e && (e.tone === 'bad' || BAD_KINDS.has(String(e.kind || '').toLowerCase())));
  return evs.length ? evs[evs.length - 1] : null;
}

function lastRunError(runs) {
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i];
    if (r && r.error) return r.error;
    if (r && r.summary && (r.status === 'failed' || r.outcome === 'failed')) return r.summary;
  }
  return '';
}

function elapsedSince(ts, now) {
  if (!ts || ts > now) return null;
  const d = now - ts;
  // 超过 400 天多半是秒 / 单位不对，宁缺毋滥
  return d >= 0 && d < 400 * 24 * 3600 * 1000 ? d : null;
}

/**
 * @param {{nodes:any[], edges:any[]}} flow get_flow 返回的数据
 * @param {number} now 当前毫秒时间戳
 */
export function computeInsights(flow, now = Date.now()) {
  const nowMs = toMs(now) || Date.now();
  const nodes = (flow && flow.nodes) || [];
  const edges = (flow && flow.edges) || [];
  const byId = new Map(nodes.map(n => [n.id, n]));

  // 统计口径：项目内任务，不含归档与「项目外」边界节点
  const scope = nodes.filter(n => n.status !== 'archived' && !n.boundary);
  const total = scope.length;
  const count = s => scope.filter(n => n.status === s).length;
  const done = count('done');
  const ready = count('ready');
  const review = count('review');
  const zombieNodes = scope.filter(n => n.orphan);
  const runningNodes = scope.filter(n => n.status === 'running' && !n.orphan);
  const blockedNodes = scope.filter(n => n.status === 'blocked');
  const pct = total ? Math.round((done / total) * 100) : 0;

  const doneDurs = scope
    .map(n => ({ n, a: toMs(n.startedAt), b: toMs(n.completedAt) }))
    .filter(x => x.n.status === 'done' && x.a && x.b && x.b >= x.a)
    .map(x => x.b - x.a);
  const avgDur = doneDurs.length ? Math.round(doneDurs.reduce((a, b) => a + b, 0) / doneDurs.length) : null;

  const running = runningNodes
    .map(n => ({ ...n, elapsed: Math.max(0, nowMs - (toMs(n.startedAt) || toMs(n.createdAt) || nowMs)) }))
    .sort((a, b) => b.elapsed - a.elapsed);
  const maxRun = running.length ? running[0].elapsed : null;

  const blocked = []
    .concat(blockedNodes.map(n => {
      const ev = latestBad(n);
      return {
        ...n,
        reason: ev ? ((ev.label || ev.kind || '阻塞') + (ev.detail ? '：' + ev.detail : '')) : '等待处理',
        since: elapsedSince(toMs(ev ? ev.ts : (n.startedAt || n.createdAt)), nowMs),
      };
    }))
    .concat(zombieNodes.map(n => ({
      ...n,
      reason: '任务仍显示执行中，但当前 run 已结束（僵尸认领）',
      since: elapsedSince(toMs(n.startedAt || n.createdAt), nowMs),
    })))
    .sort((a, b) => (b.since || 0) - (a.since || 0));

  const retries = scope
    .map(n => {
      const runs = n.runs || [];
      const failedRuns = runs.filter(r => r && (r.status === 'failed' || r.outcome === 'failed'));
      const failures = Math.max(n.failures || 0, failedRuns.length);
      if (failures <= 0) return null;
      const lastFail = failedRuns.length ? failedRuns[failedRuns.length - 1] : null;
      const error = String((lastFail && (lastFail.error || lastFail.summary)) || lastRunError(runs) || n.summary || '').replace(/\s+/g, ' ').trim();
      return { ...n, failures, error };
    })
    .filter(Boolean)
    .sort((a, b) => b.failures - a.failures || (b.runCount || 0) - (a.runCount || 0));
  const retryRuns = retries.reduce((s, n) => s + n.failures, 0);

  const incoming = new Map();
  for (const e of edges || []) {
    if (!e || !e.target) continue;
    if (!incoming.has(e.target)) incoming.set(e.target, []);
    incoming.get(e.target).push(e.source);
  }
  const pendingOf = n => (incoming.get(n.id) || [])
    .map(id => byId.get(id))
    .filter(Boolean)
    .filter(x => x.status !== 'done' && x.status !== 'archived');

  const next = scope
    .filter(n => ['ready', 'todo', 'scheduled'].includes(n.status))
    .map(n => ({ ...n, pending: pendingOf(n) }))
    .sort((a, b) => {
      const ra = a.status === 'ready' ? 0 : 1, rb = b.status === 'ready' ? 0 : 1;
      if (ra !== rb) return ra - rb;
      const pa = a.pending.length ? 1 : 0, pb = b.pending.length ? 1 : 0;
      if (pa !== pb) return pa - pb;
      if ((a.failures || 0) !== (b.failures || 0)) return (a.failures || 0) - (b.failures || 0);
      return toMs(a.createdAt) - toMs(b.createdAt);
    })
    .slice(0, 6);

  return {
    total, done, ready, review,
    runningCount: runningNodes.length,
    blockedCount: blocked.length,
    zombieCount: zombieNodes.length,
    pct, avgDur, maxRun,
    retryCount: retries.length, retryRuns,
    running, blocked, retries, next,
  };
}
