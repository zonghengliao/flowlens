// 本周 vs 上周对比 + 简报生成历史（FlowLens-53）：纯函数，只读本机数据，不写 Hermes。
// 单测见 tests/weekcmp.test.mjs；main.js 负责读 D / localStorage 并把结果画进体检弹窗与设置页。
import { toMs } from './alerts.js';

export const BRIEF_HIST_KEY = 'fl.brief.hist';
export const BRIEF_HIST_MAX = 30;
export const BRIEF_TEXT_MAX = 8000; // 简报正文归档上限（字），超出截断，避免撑爆 localStorage

/** 某天 00:00（本地日历，避免夏令时错位） */
function dayStart(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** 本周一 00:00（周一为一周起点；周日算上一周的末天）。 */
export function weekStart(nowMs) {
  const t = toMs(nowMs) || Date.now();
  const d = new Date(dayStart(t));
  const back = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

/** 两个窗口：[本周一 00:00, now] 与 [上周一 00:00, 本周一 00:00)。 */
export function weekBounds(nowMs) {
  const now = toMs(nowMs) || Date.now();
  const thisFrom = weekStart(now);
  const lastFrom = new Date(d0(thisFrom).getFullYear(), d0(thisFrom).getMonth(), d0(thisFrom).getDate() - 7).getTime();
  return { now, thisFrom, lastFrom, lastTo: thisFrom - 1 };
}
function d0(ms) { return new Date(ms); }

function nodeMs(n, camel, snake) {
  return toMs(n[camel] != null ? n[camel] : n[snake]);
}
function costOf(n) {
  const u = n && n.usage;
  const c = u && typeof u === 'object' ? Number(u.costUsd != null ? u.costUsd : u.cost_usd) : NaN;
  return Number.isFinite(c) && c > 0 ? c : 0;
}

/**
 * 本周 vs 上周三项对比：
 * - 吞吐：完成时间落在窗口内的任务数（不计边界伪节点与归档）
 * - 积压：窗口末仍处于未完成状态（无 completedAt 或 completedAt 晚于窗口末）的任务数；
 *         「本周积压」按当前时刻算，「上周积压」按上周日 23:59:59.999 算
 * - 成本：窗口内完成任务的本机 usage.costUsd 合计
 * 返回 { window, throughput:{cur,prev,delta}, backlog:{cur,prev,delta}, cost:{cur,prev,delta} }
 */
export function weekCompare(nodes, nowMs) {
  const W = weekBounds(nowMs);
  const scope = (Array.isArray(nodes) ? nodes : []).filter(n => n && n.id != null && !n.boundary && n.status !== 'archived');
  let doneCur = 0, donePrev = 0, costCur = 0, costPrev = 0;
  for (const n of scope) {
    const t = nodeMs(n, 'completedAt', 'completed_at');
    if (!t) continue;
    if (t >= W.thisFrom && t <= W.now) { doneCur++; costCur += costOf(n); }
    else if (t >= W.lastFrom && t <= W.lastTo) { donePrev++; costPrev += costOf(n); }
  }
  const openAt = end => {
    let k = 0;
    for (const n of scope) {
      const created = nodeMs(n, 'createdAt', 'created_at');
      if (!created || created > end) continue;
      const t = nodeMs(n, 'completedAt', 'completed_at');
      if (t && t <= end) continue;
      k++;
    }
    return k;
  };
  const backCur = openAt(W.now), backPrev = openAt(W.lastTo);
  const pack = (cur, prev) => ({ cur, prev, delta: cur - prev });
  return {
    window: { thisFrom: W.thisFrom, lastFrom: W.lastFrom, lastTo: W.lastTo, now: W.now },
    throughput: pack(doneCur, donePrev),
    backlog: pack(backCur, backPrev),
    cost: pack(Math.round(costCur * 1e6) / 1e6, Math.round(costPrev * 1e6) / 1e6)
  };
}

/** 解析简报生成历史：坏数据当空，按时间倒序，最多留 BRIEF_HIST_MAX 条。 */
export function parseBriefHist(raw) {
  let arr;
  try { arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const r of arr) {
    if (!r || typeof r !== 'object') continue;
    const at = toMs(r.at);
    if (!at) continue;
    out.push({
      at,
      trigger: r.trigger === 'manual' ? 'manual' : 'auto',
      freq: r.freq === 'weekly' ? 'weekly' : 'daily',
      board: String(r.board || ''), project: String(r.project || ''),
      path: String(r.path || ''),
      text: String(r.text || '').slice(0, BRIEF_TEXT_MAX),
      total: +r.total || 0, done: +r.done || 0, running: +r.running || 0, blocked: +r.blocked || 0,
      costUsd: Number.isFinite(+r.costUsd) ? +r.costUsd : 0
    });
  }
  out.sort((a, b) => b.at - a.at);
  return out.slice(0, BRIEF_HIST_MAX);
}

/** 追加一条简报历史，返回新数组（最新在前，超上限截尾）。 */
export function pushBriefHist(list, rec) {
  const cur = parseBriefHist(list);
  const one = parseBriefHist([rec]);
  if (!one.length) return cur;
  return [one[0], ...cur].sort((a, b) => b.at - a.at).slice(0, BRIEF_HIST_MAX);
}

/** 历史条目一句话文案：08-24 09:00 · 每日 · 手/自 · 12/30 完成（¥0.12） */
export function briefHistText(rec) {
  const d = new Date(rec.at);
  const p = n => (n < 10 ? '0' : '') + n;
  const hm = p(d.getHours()) + ':' + p(d.getMinutes());
  const date = p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + hm;
  const freq = rec.freq === 'weekly' ? '每周' : '每日';
  const trig = rec.trigger === 'manual' ? '手动' : '定时';
  const cost = rec.costUsd > 0 ? '（¥' + rec.costUsd.toFixed(2) + '）' : '';
  return date + ' · ' + freq + ' · ' + trig + ' · ' + rec.done + '/' + rec.total + ' 完成' + cost;
}
