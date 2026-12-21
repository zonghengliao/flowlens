// 动态提醒纯函数：比较前后两次快照，找出「新开始 / 新阻塞 / 僵尸认领 / 新完成 / 返工 / 超时运行」。
// 时间单位兼容后端秒级与测试毫秒级（与 insights.toMs 同规则）。
export function toMs(ts) {
  const n = Number(ts);
  if (!isFinite(n) || n <= 0) return 0;
  return n > 1e11 ? n : n * 1000;
}

function lastBad(n) {
  const evs = (n.events || []).filter(e => e && (e.tone === 'bad' || ['blocked', 'error', 'failed', 'zombie'].includes(e.kind)));
  const last = evs[evs.length - 1];
  if (!last) return '';
  return (last.label || last.kind || '') + (last.detail ? '：' + last.detail : '');
}

export function diffAlerts(prevNodes, nextNodes, opts = {}) {
  const nowMs = toMs(opts.now || Date.now()) || Date.now();
  const staleMs = Math.max(1, opts.staleMinutes || 60) * 60 * 1000;
  const prev = new Map((prevNodes || []).map(n => [n.id, n]));
  const out = [];
  for (const n of nextNodes || []) {
    if (!n || n.boundary) continue;
    const p = prev.get(n.id);
    if (!p) continue; // 首次出现不算变更，避免刚启动就刷屏
    if (p.status !== 'running' && n.status === 'running' && !n.orphan) {
      out.push({ key: n.id + ':running:' + (n.startedAt || ''), kind: 'running', id: n.id, assignee: n.assignee || '', title: n.title, text: '开始执行：' + n.title, ts: nowMs, tone: 'run' });
    }
    if (p.status !== 'blocked' && n.status === 'blocked') {
      const why = lastBad(n);
      out.push({ key: n.id + ':blocked:' + (n.completedAt || n.startedAt || nowMs), kind: 'blocked', id: n.id, assignee: n.assignee || '', title: n.title, text: '阻塞：' + n.title + (why ? '（' + why + '）' : ''), ts: nowMs, tone: 'bad' });
    }
    if (n.status === 'running' && n.orphan && !p.orphan) {
      out.push({ key: n.id + ':zombie:' + nowMs, kind: 'zombie', id: n.id, assignee: n.assignee || '', title: n.title, text: '僵尸认领：' + n.title, ts: nowMs, tone: 'bad' });
    }
    if (p.status !== 'done' && n.status === 'done') {
      out.push({ key: n.id + ':done:' + (n.completedAt || nowMs), kind: 'done', id: n.id, assignee: n.assignee || '', title: n.title, text: '已完成：' + n.title, ts: nowMs, tone: 'ok' });
    }
    if ((n.failures || 0) > (p.failures || 0)) {
      out.push({ key: n.id + ':retry:' + n.failures + ':' + (n.startedAt || nowMs), kind: 'retry', id: n.id, assignee: n.assignee || '', title: n.title, text: '返工：' + n.title + ' 累计失败 ' + n.failures + ' 次', ts: nowMs, tone: 'warn' });
    }
    // 超时运行：上一轮还没到阈值、这一轮到了 → 只提醒一次（key 含 startedAt）
    if (n.status === 'running' && !n.orphan && n.startedAt) {
      const elNow = Math.max(0, nowMs - toMs(n.startedAt));
      const elPrev = Math.max(0, toMs(opts.prevNow || opts.now || Date.now()) - toMs(p.startedAt || n.startedAt));
      if (elNow >= staleMs && elPrev < staleMs) {
        out.push({ key: n.id + ':stale:' + n.startedAt, kind: 'stale', id: n.id, assignee: n.assignee || '', title: n.title, text: '运行超时：' + n.title + ' 已运行 ' + Math.round(elNow / 60000) + ' 分钟', ts: nowMs, tone: 'warn' });
      }
    }
  }
  return out;
}

// 追加到历史列表：按 key 去重、新的在前、最多保留 max 条。
export function mergeAlerts(history, fresh, max = 80) {
  const seen = new Set();
  const out = [];
  for (const a of [...(fresh || []), ...(history || [])]) {
    if (!a || !a.key || seen.has(a.key)) continue;
    seen.add(a.key);
    out.push(a);
  }
  return out.slice(0, max);
}

export function fmtAgo(ts, now, t) {
  const ms = toMs(now) - toMs(ts);
  if (!isFinite(ms) || ms < 0) return '刚刚';
  const s = Math.floor(ms / 1000);
  if (s < 60) return '刚刚';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' 分钟前';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' 小时前';
  return Math.floor(h / 24) + ' 天前';
}

/** 提醒列表筛选（FlowLens-40）：query 匹配文本/任务编号（不区分大小写），kind 精确匹配类型，unreadOnly 后可选。 */
export function filterAlerts(list, { q = '', kind = '' } = {}) {
  const s = String(q || '').trim().toLowerCase();
  const k = String(kind || '').trim();
  return (list || []).filter(a => {
    if (!a) return false;
    if (k && String(a.kind || '') !== k) return false;
    if (!s) return true;
    return String(a.text || '').toLowerCase().includes(s) || String(a.id || '').toLowerCase().includes(s);
  });
}

/* ---------- 告警确认 / 抑制（FlowLens-59）：同一条告警确认后 2 小时内不再重复提醒 ----------
 * 口径：按告警 key 记到期时刻（ms），存本机 localStorage fl.acks.v1；
 * 告警 key 本身带状态指纹（如 <id>:stale:<startedAt>、<id>:blocked:<ts>），状态再变会生成新 key → 重新提醒。
 * 过期的确认项在读写时自动清掉；不记任何其他内容。 */
export const ACKS_KEY = 'fl.acks.v1';
export const ACK_TTL_MS = 2 * 60 * 60 * 1000;

function safeKey(k) { return typeof k === 'string' && k.length > 0 && k.length <= 200 && k !== '__proto__'; }

/** 读确认表：吃 JSON 字符串或对象；丢弃已到期 / 非法项；坏 JSON 回空表。 */
export function parseAcks(raw, nowMs = Date.now()) {
  let o = raw;
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw || '{}'); } catch (_) { return {}; }
  }
  const out = {};
  if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (safeKey(k) && typeof v === 'number' && isFinite(v) && v > nowMs) out[k] = v;
  }
  return out;
}

/** 清掉已到期的确认项，返回新对象。 */
export function pruneAcks(acks, nowMs = Date.now()) {
  return parseAcks(acks, nowMs);
}

/** 该告警是否仍在确认抑制期内。 */
export function isAcked(acks, key, nowMs = Date.now()) {
  if (!acks || !safeKey(key)) return false;
  const u = acks[key];
  return typeof u === 'number' && u > nowMs;
}

/** 确认一条告警（返回新的确认表，不改原对象）：到期时间 = now + ttlMs（默认 2 小时）。 */
export function ackKey(acks, key, nowMs = Date.now(), ttlMs = ACK_TTL_MS) {
  const out = pruneAcks(acks, nowMs);
  if (safeKey(key)) out[key] = nowMs + Math.max(1000, Number(ttlMs) || ACK_TTL_MS);
  return out;
}
