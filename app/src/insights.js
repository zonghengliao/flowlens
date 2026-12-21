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
  const outgoing = new Map();
  for (const e of edges || []) {
    if (!e || !e.target || !e.source) continue;
    if (!incoming.has(e.target)) incoming.set(e.target, []);
    incoming.get(e.target).push(e.source);
    if (!outgoing.has(e.source)) outgoing.set(e.source, []);
    outgoing.get(e.source).push(e.target);
  }
  const pendingOf = n => (incoming.get(n.id) || [])
    .map(id => byId.get(id))
    .filter(Boolean)
    .filter(x => x.status !== 'done' && x.status !== 'archived');
  const isClosed = n => n.status === 'done' || n.status === 'archived';
  const reachable = id => {
    const seen = new Set(), stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      for (const nx of outgoing.get(cur) || []) {
        if (seen.has(nx)) continue;
        seen.add(nx); stack.push(nx);
      }
    }
    seen.delete(id);
    return Array.from(seen);
  };
  // 阻塞影响面：这个卡点连带卡住了多少个未完成任务（传递闭包）
  for (const b of blocked) {
    const ids = reachable(b.id).filter(id => { const x = byId.get(id); return x && !isClosed(x) && !x.boundary; });
    b.impact = ids.length;
    b.impactIds = ids;
  }
  blocked.sort((a, b) => (b.impact || 0) - (a.impact || 0) || (b.since || 0) - (a.since || 0));

  // 关键路径：剩余未完成任务里最长的一条依赖链
  const live = new Map(scope.filter(n => !isClosed(n)).map(n => [n.id, n]));
  const memo = new Map(), visiting = new Set();
  const longest = id => {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return { len: 0, ids: [] };
    visiting.add(id);
    let best = { len: 0, ids: [] };
    for (const nid of outgoing.get(id) || []) {
      if (!live.has(nid)) continue;
      const r = longest(nid);
      if (r.len > best.len) best = r;
    }
    visiting.delete(id);
    const res = { len: 1 + best.len, ids: [id].concat(best.ids) };
    memo.set(id, res);
    return res;
  };
  let crit = null;
  for (const n of live.values()) {
    const r = longest(n.id);
    if (!crit || r.len > crit.len) crit = r;
  }
  const critical = crit && crit.len > 0 ? { length: crit.len, ids: crit.ids } : { length: 0, ids: [] };

  // 数据自检：循环依赖 / 就绪却等上游 / 时间倒挂 / 悬空边
  const anomalies = [];
  const cyc = [];
  {
    const indeg = new Map();
    for (const n of scope) indeg.set(n.id, 0);
    for (const e of edges || []) {
      if (e && indeg.has(e.source) && indeg.has(e.target)) indeg.set(e.target, indeg.get(e.target) + 1);
    }
    const q = [];
    for (const [id, d] of indeg) if (d === 0) q.push(id);
    let seenCount = 0;
    while (q.length) {
      const id = q.pop(); seenCount++;
      for (const nx of outgoing.get(id) || []) {
        if (!indeg.has(nx)) continue;
        indeg.set(nx, indeg.get(nx) - 1);
        if (indeg.get(nx) === 0) q.push(nx);
      }
    }
    if (seenCount < indeg.size) {
      for (const [id, d] of indeg) if (d > 0) cyc.push(id);
      anomalies.push({ kind: 'cycle', text: '依赖图存在循环，' + cyc.length + ' 个任务无法拓扑排序', ids: cyc });
    }
  }
  for (const n of scope) {
    if (n.status === 'ready') {
      const pend = pendingOf(n);
      if (pend.length) anomalies.push({ kind: 'ready-waiting', text: '标记就绪但上游未完成', ids: [n.id].concat(pend.map(x => x.id)) });
    }
    const a = toMs(n.startedAt), b = toMs(n.completedAt);
    if (n.status === 'done' && a && b && b < a) anomalies.push({ kind: 'time-reversal', text: '完成时间早于开始时间', ids: [n.id] });
  }
  let dangling = 0;
  for (const e of edges || []) {
    if (!e) continue;
    if (!byId.has(e.source) || !byId.has(e.target)) dangling++;
  }
  if (dangling) anomalies.push({ kind: 'dangling-edge', text: '依赖引用了不存在的任务（' + dangling + ' 条）', ids: [] });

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
    critical, anomalies,
  };
}

/* ---------- 用量与成本（Node.usage，后端只读汇总各 profile state.db 的 token 与费用） ---------- */

// usage 字段兜底：非有限数一律按 0 算，避免 NaN 扩散到聚合结果
function usageNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

// 去掉小数尾部的 0：'1.00' -> '1'，'1.50' -> '1.5'，'12.3' 不变
function trimZeros(s) {
  if (s.indexOf('.') < 0) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * token 紧凑写法：小于 1000 原样显示，1000 以上按 12.3k / 1.23M / 1.1B 缩写。
 * 非法输入按 0 处理，返回 '0'。
 */
export function fmtTokens(v) {
  const n = usageNum(v);
  if (n <= 0) return '0';
  const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']];
  for (const [base, suffix] of units) {
    if (n >= base) {
      const x = n / base;
      const s = x >= 100 ? x.toFixed(0) : (x >= 10 ? x.toFixed(1) : x.toFixed(2));
      return trimZeros(s) + suffix;
    }
  }
  return String(Math.round(n));
}

/**
 * 费用格式化：默认 4 位小数（$0.0123），顶栏 chip 用 2 位。
 * 非法输入按 0 处理。
 */
export function fmtCost(usd, digits = 4) {
  const n = usageNum(usd);
  const d = Math.max(0, Math.min(6, Math.round(digits)));
  return '$' + n.toFixed(d);
}

/**
 * 顶栏累计费用 chip 文案：
 * ≥ $0.01 显示两位小数（$0.12）；不足 1 美分但大于 0 显示 <$0.01（避免假装是 0）；其余 $0.00。
 */
export function fmtChipCost(usd) {
  const n = usageNum(usd);
  if (!(n > 0)) return '$0.00';
  if (n < 0.01) return '<$0.01';
  return '$' + n.toFixed(2);
}

/**
 * 按模型聚合用量：把带 usage 的任务按 model 分组，
 * 汇总每个模型的 任务数 / 输入 / 输出 / 缓存读 / 缓存写 / 推理 / 费用，并给出总计。
 * 无 usage（null / 非对象）的任务直接跳过，不参与统计也不计入任务数。
 * 返回 { models, total, hasUsage }；models 按费用降序、费用相同按任务数降序排列。
 */
export function aggregateUsage(nodes) {
  const list = (Array.isArray(nodes) ? nodes : []).filter(n => n && n.usage && typeof n.usage === 'object');
  const byModel = new Map();
  const total = { tasks: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, costUsd: 0 };
  for (const n of list) {
    const u = n.usage;
    const key = String(u.model == null ? '' : u.model).trim() || '(未知)';
    let g = byModel.get(key);
    if (!g) {
      g = { model: key, tasks: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, costUsd: 0 };
      byModel.set(key, g);
    }
    const input = usageNum(u.inputTokens), output = usageNum(u.outputTokens);
    const cacheRead = usageNum(u.cacheReadTokens), cacheWrite = usageNum(u.cacheWriteTokens);
    const reasoning = usageNum(u.reasoningTokens), cost = usageNum(u.costUsd);
    g.tasks += 1;
    g.inputTokens += input; g.outputTokens += output;
    g.cacheReadTokens += cacheRead; g.cacheWriteTokens += cacheWrite; g.reasoningTokens += reasoning; g.costUsd += cost;
    total.tasks += 1;
    total.inputTokens += input; total.outputTokens += output;
    total.cacheReadTokens += cacheRead; total.cacheWriteTokens += cacheWrite; total.reasoningTokens += reasoning; total.costUsd += cost;
  }
  const models = Array.from(byModel.values())
    .sort((a, b) => b.costUsd - a.costUsd || b.tasks - a.tasks || a.model.localeCompare(b.model));
  return { models, total, hasUsage: list.length > 0 };
}

/**
 * 全看板累计费用（顶栏 chip 用）：返回 { total, has }。
 * has 表示是否存在带 usage 的任务（false 时 chip 应隐藏，total 恒为 0）。
 */
export function sumCostUsd(nodes) {
  let total = 0, has = false;
  for (const n of (Array.isArray(nodes) ? nodes : [])) {
    const u = n && n.usage;
    if (!u || typeof u !== 'object') continue;
    has = true;
    total += usageNum(u.costUsd);
  }
  return { total, has };
}
