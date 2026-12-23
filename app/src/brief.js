// 每日 / 每周简报：把当前项目快照拼成 Markdown（纯函数，不碰 DOM / localStorage / invoke）。
// 单测见 tests/brief.test.mjs；main.js 负责定时判断、落盘（save_text_export）与可选推送（notify_send）。
import { normalizeHHMM, hhmmToMin } from './notify.js';
import { fmtDur, toMs } from './insights.js';

export const BRIEF_KEY = 'fl.brief';
export const BRIEF_LAST_KEY = 'fl.brief.last';
export const BRIEF_TITLE = 'FlowLens 简报';
/** 推送正文上限（字符）：整篇 Markdown 太长，webhook 只推前一段 */
export const BRIEF_PUSH_LIMIT = 3000;

export const BRIEF_FREQ_LABELS = Object.freeze({ daily: '每日', weekly: '每周一' });
export const DEFAULT_BRIEF = Object.freeze({
  enabled: false, freq: 'daily', time: '09:00', push: false
});

// 状态中文名与顺序（与主界面状态色一致的口径；只影响简报文字，不参与逻辑）
const STATUS_LABELS = Object.freeze({
  blocked: '阻塞', running: '执行中', review: '待审', ready: '就绪',
  scheduled: '已排期', todo: '待办', triage: '待分诊', done: '已完成', cancelled: '已取消'
});
const STATUS_ORDER = ['blocked', 'running', 'review', 'ready', 'scheduled', 'todo', 'triage', 'done', 'cancelled'];
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/* ---------- 配置规整 ---------- */

function pad2(n) { return n < 10 ? '0' + n : String(n); }

/** 规整配置：频率只认 daily|weekly，时间非法回落 09:00，布尔字段强制成布尔。 */
export function normalizeBrief(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let time = DEFAULT_BRIEF.time;
  if (typeof r.time === 'string') {
    const t = normalizeHHMM(r.time);
    if (t.ok && t.value) time = t.value;
  }
  return {
    enabled: !!r.enabled,
    freq: r.freq === 'weekly' ? 'weekly' : 'daily',
    time,
    push: !!r.push
  };
}

/** 解析 localStorage / storage 事件里的原始字符串（坏 JSON 一律回默认值）。 */
export function parseBrief(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = v ? JSON.parse(v) : null; } catch (_) { v = null; }
  }
  return normalizeBrief(v);
}

/** 表单草稿 → { cfg, error }：时间必填且格式必须是 HH:MM（空值不合法，与「通知」静默时段不同）。 */
export function briefCfgFromForm(v) {
  const r = v && typeof v === 'object' ? v : {};
  const t = normalizeHHMM(r.time);
  if (!t.ok) return { cfg: null, error: '简报时间格式应为 HH:MM（例如 09:00）' };
  if (!t.value) return { cfg: null, error: '请填写简报时间（HH:MM，例如 09:00）' };
  return {
    cfg: {
      enabled: !!r.enabled,
      freq: r.freq === 'weekly' ? 'weekly' : 'daily',
      time: t.value,
      push: !!r.push
    },
    error: ''
  };
}

/* ---------- 日期 / 到点判定（全部按本机时区） ---------- */

/** 本地日期键 'YYYY-MM-DD'。 */
export function briefDayKey(ms) {
  const d = new Date(Number(ms));
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** 本周一的日期键 'YYYY-MM-DD'（周一为一周起点；周日算上周）。 */
export function briefWeekKey(ms) {
  const d = new Date(Number(ms));
  const back = (d.getDay() + 6) % 7;
  return briefDayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, 12, 0, 0, 0).getTime());
}

/** 文件名里的日期戳 YYYYMMDD。 */
export function briefFileStamp(ms) {
  const d = new Date(Number(ms));
  return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
}

/** 落盘文件名：FlowLens-简报-YYYYMMDD.md（重名由后端追加 -1 / -2）。 */
export function briefFileName(ms) {
  return 'FlowLens-简报-' + briefFileStamp(ms) + '.md';
}

/** 这一轮对应的「已生成」槽位键：每日 = 当天日期，每周 = 本周一日期。 */
export function briefSlotKey(cfg, nowMs) {
  const c = normalizeBrief(cfg);
  return c.freq === 'weekly' ? briefWeekKey(nowMs) : briefDayKey(nowMs);
}

/** 本周期内的设定时刻（ms）：每日 = 今天 HH:MM；每周 = 本周一 HH:MM。 */
export function briefScheduledMs(cfg, nowMs) {
  const c = normalizeBrief(cfg);
  const d = new Date(Number(nowMs));
  const mins = hhmmToMin(c.time);
  const at = mins == null ? hhmmToMin(DEFAULT_BRIEF.time) : mins;
  const back = c.freq === 'weekly' ? (d.getDay() + 6) % 7 : 0;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, 0, at, 0, 0).getTime();
}

/** last 状态：{ daily:'YYYY-MM-DD', weekly:'YYYY-MM-DD', at:ms, path }（坏数据一律当空）。 */
export function parseBriefLast(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = v ? JSON.parse(v) : null; } catch (_) { v = null; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
  const day = s => (/^\d{4}-\d{2}-\d{2}$/.test(String(s == null ? '' : s)) ? String(s) : '');
  const at = Number(v.at);
  return {
    daily: day(v.daily),
    weekly: day(v.weekly),
    at: Number.isFinite(at) && at > 0 ? at : 0,
    path: typeof v.path === 'string' ? v.path : ''
  };
}

/**
 * 到点该不该生成：开关开着 + 本周期槽位还没记过 + 当前时间已过设定时刻。
 * 过了设定时刻才打开应用也补一份（不会因为那个分钟没开着应用就整天不生成）。
 */
export function isBriefDue(cfg, nowMs, last) {
  const c = normalizeBrief(cfg);
  if (!c.enabled) return false;
  const now = Number(nowMs);
  if (!Number.isFinite(now) || now <= 0) return false;
  const l = parseBriefLast(last);
  const slot = briefSlotKey(c, now);
  const done = c.freq === 'weekly' ? l.weekly : l.daily;
  if (done === slot) return false;
  return now >= briefScheduledMs(c, now);
}

/** 记一次「已生成」：更新当前频率的槽位 + 时间戳 + 落盘路径。 */
export function recordBrief(last, cfg, nowMs, extra) {
  const l = parseBriefLast(last);
  const c = normalizeBrief(cfg);
  const now = Number(nowMs);
  const next = {
    daily: l.daily,
    weekly: l.weekly,
    at: now > 0 ? now : l.at,
    path: extra && typeof extra.path === 'string' ? extra.path : ''
  };
  if (c.freq === 'weekly') next.weekly = briefSlotKey(c, now);
  else next.daily = briefSlotKey(c, now);
  return next;
}

/** 设置页里显示的「上次生成」文案。 */
export function briefLastText(last) {
  const l = parseBriefLast(last);
  if (!l.at) return '还没有生成过简报';
  const d = new Date(l.at);
  const hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  const name = l.path ? String(l.path).split(/[\\/]/).pop() : '';
  return '上次生成：' + fmtDateText(l.at) + ' ' + hm + (name ? '（' + name + '）' : '');
}

/** 推送正文：整篇截到 BRIEF_PUSH_LIMIT 字符以内。 */
export function briefPushText(md) {
  return String(md == null ? '' : md).slice(0, BRIEF_PUSH_LIMIT);
}

/* ---------- 文案小工具 ---------- */

function oneLine(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').replace(/`/g, "'").trim();
}

function clip(s, max) {
  const t = oneLine(s);
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

function fmtClock(ms) {
  const d = new Date(Number(ms));
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function fmtDateText(ms) {
  const d = new Date(Number(ms));
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function startOfDayMs(ms) {
  const d = new Date(Number(ms));
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

function statusLabel(s) {
  return STATUS_LABELS[s] || String(s || '未知');
}

function statusOf(n) {
  return String((n && n.status) || '');
}

/** 阻塞原因一行：label + detail 拼起来，去换行，过长截断。 */
function reasonOf(b) {
  if (!b) return '';
  const r = b.reason != null ? b.reason : '';
  return clip(r || '等待处理', 80);
}

/* ---------- 简报正文 ---------- */

/**
 * 生成 Markdown 简报（纯函数，缺哪块数据就降级哪块，不抛异常）。
 * @param {object} input { board, project, nodes, insights, trends, bottlenecks, nowMs }
 * @returns {string} Markdown 正文
 */
export function buildBrief(input) {
  const v = input && typeof input === 'object' ? input : {};
  const nowRaw = Number(v.nowMs);
  const nowMs = Number.isFinite(nowRaw) && nowRaw > 0 ? nowRaw : Date.now();
  const nodes = Array.isArray(v.nodes) ? v.nodes.filter(n => n && n.id != null) : [];
  const scope = nodes.filter(n => n.status !== 'archived' && !n.boundary);
  const byId = new Map(scope.map(n => [n.id, n]));
  const I = v.insights && typeof v.insights === 'object' ? v.insights : {};
  const T = v.trends && typeof v.trends === 'object' ? v.trends : {};
  const B = v.bottlenecks && typeof v.bottlenecks === 'object' ? v.bottlenecks : {};

  const board = clip(v.board || '未命名看板', 60) || '未命名看板';
  const project = clip(v.project || '未命名项目', 60) || '未命名项目';
  const freq = BRIEF_FREQ_LABELS[v.freq] || BRIEF_FREQ_LABELS.daily;
  const d = new Date(nowMs);
  const out = [];

  // 标题（看板 / 项目 / 日期）
  out.push('# ' + BRIEF_TITLE + ' · ' + board + ' / ' + project);
  out.push('');
  out.push('> 日期：' + fmtDateText(nowMs) + '（' + WEEKDAYS[d.getDay()] + '）' + fmtClock(nowMs) + ' · ' + freq + '简报 · 本机时间');
  out.push('');

  // ---------- 概览 ----------
  const byStatus = new Map();
  for (const n of scope) byStatus.set(statusOf(n), (byStatus.get(statusOf(n)) || 0) + 1);
  const total = scope.length;
  const doneCount = byStatus.get('done') || 0;
  const runningNodes = scope.filter(n => statusOf(n) === 'running' && !n.orphan);
  const blockedNodes = scope.filter(n => statusOf(n) === 'blocked');
  const zombieCount = scope.filter(n => n.orphan).length;
  const blockedCount = I.blockedCount != null ? Number(I.blockedCount) : blockedNodes.length + zombieCount;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  out.push('## 概览');
  out.push('');
  out.push('- 任务总数：' + total + ' 个（不含归档与项目外）');
  const statusParts = STATUS_ORDER.filter(s => (byStatus.get(s) || 0) > 0)
    .map(s => STATUS_LABELS[s] + ' ' + byStatus.get(s));
  out.push('- 各状态：' + (statusParts.length ? statusParts.join(' · ') : '暂无任务'));
  let runLine = '- 执行中：' + runningNodes.length + ' 个';
  const maxRun = runningNodes.reduce((mx, n) => {
    const a = toMs(n.startedAt) || toMs(n.createdAt) || 0;
    return a ? Math.max(mx, Math.max(0, nowMs - a)) : mx;
  }, 0);
  if (runningNodes.length && maxRun > 0) runLine += '（最长已运行 ' + fmtDur(maxRun) + '）';
  out.push(runLine);
  out.push('- 阻塞：' + blockedCount + ' 个' + (zombieCount ? '（其中僵尸认领 ' + zombieCount + ' 个）' : ''));
  out.push('- 完成率：' + pct + '%（' + doneCount + ' / ' + total + '）');
  out.push('');

  // ---------- 今天完成的任务 ----------
  const dayStart = startOfDayMs(nowMs);
  const doneToday = scope
    .filter(n => statusOf(n) === 'done')
    .map(n => ({ n, at: toMs(n.completedAt) }))
    .filter(x => x.at && x.at >= dayStart && x.at <= nowMs)
    .sort((a, b) => a.at - b.at);
  out.push('## 今天完成的任务（' + doneToday.length + ' 个）');
  out.push('');
  if (!doneToday.length) {
    out.push('- 今天还没有完成的任务');
  } else {
    for (const { n, at } of doneToday) {
      const start = toMs(n.startedAt);
      const dur = start && at >= start ? '（用时 ' + fmtDur(at - start) + '）' : '';
      out.push('- `' + oneLine(n.id) + '` ' + clip(n.title || n.id, 80) + ' · ' + fmtClock(at) + dur);
    }
  }
  out.push('');

  // ---------- 阻塞清单（原因） ----------
  const blockedList = Array.isArray(I.blocked) && I.blocked.length
    ? I.blocked
    : blockedNodes.map(n => ({ id: n.id, title: n.title || n.id, reason: '等待处理', since: 0 }));
  out.push('## 阻塞清单（' + blockedList.length + ' 个）');
  out.push('');
  if (!blockedList.length) {
    out.push('- 没有阻塞任务 ✓');
  } else {
    for (const b of blockedList.slice(0, 20)) {
      const since = b.since ? '（已卡 ' + fmtDur(b.since) + '）' : '';
      out.push('- [ ] `' + oneLine(b.id) + '` ' + clip(b.title || b.id, 80) + ' — 原因：' + reasonOf(b) + since);
    }
    if (blockedList.length > 20) out.push('- …另有 ' + (blockedList.length - 20) + ' 个阻塞任务（见应用内「体检」）');
  }
  out.push('');

  // ---------- 瓶颈 Top ----------
  const tops = Array.isArray(B.blocked) ? B.blocked.slice(0, 5) : [];
  const reworks = Array.isArray(B.reworks) ? B.reworks.slice(0, 3) : [];
  out.push('## 瓶颈 Top');
  out.push('');
  if (!tops.length) {
    out.push('- 暂无阻塞瓶颈记录');
  } else {
    tops.forEach((t, i) => {
      const wait = t.avgWaitMs ? '，平均等待 ' + fmtDur(t.avgWaitMs) : '';
      out.push((i + 1) + '. ' + clip(t.reason || '未知原因', 60) + ' ×' + (Number(t.count) || 0) + ' 次' + wait);
    });
  }
  if (reworks.length) {
    out.push('');
    out.push('返工最多的任务：');
    out.push('');
    for (const r of reworks) {
      const err = r.topErr ? '：' + clip(r.topErr, 60) : '';
      out.push('- `' + oneLine(r.id) + '` ' + clip(r.title || r.id, 60) + '（运行 ' + (Number(r.runs) || 0) + ' 次，失败 ' + (Number(r.failures) || 0) + ' 次）' + err);
    }
  }
  out.push('');

  // ---------- 关键路径剩余 ----------
  const critIds = I.critical && Array.isArray(I.critical.ids) ? I.critical.ids : null;
  out.push('## 关键路径剩余');
  out.push('');
  if (!critIds) {
    out.push('- 暂无可计算的关键路径数据');
  } else if (!critIds.length) {
    out.push('- 没有剩余关键路径（相关任务都已完成）✓');
  } else {
    out.push('共 ' + critIds.length + ' 步：');
    out.push('');
    critIds.forEach((id, i) => {
      const n = byId.get(id);
      const label = n ? statusLabel(statusOf(n)) : '项目外';
      out.push((i + 1) + '. `' + oneLine(id) + '` ' + (n ? clip(n.title || id, 80) : '（不在当前项目内）') + '（' + label + '）');
    });
  }
  out.push('');

  // ---------- 趋势（近 7 天） ----------
  const days = Number(T.days) > 0 ? Number(T.days) : 7;
  const buckets = Array.isArray(T.buckets) ? T.buckets : [];
  const totalDone = T.totalDone != null ? Number(T.totalDone)
    : (buckets.length ? buckets.reduce((s, b) => s + (Number(b.count) || 0), 0) : 0);
  out.push('## 趋势（近 ' + days + ' 天）');
  out.push('');
  out.push('- 完成：' + totalDone + ' 个');
  if (T.medianMs != null) {
    const bits = [];
    if (T.p90Ms != null) bits.push('P90 ' + fmtDur(T.p90Ms));
    if (T.completed != null) bits.push('样本 ' + Number(T.completed) + ' 个');
    out.push('- 完成周期中位数：' + fmtDur(T.medianMs) + (bits.length ? '（' + bits.join('，') + '）' : ''));
  } else {
    out.push('- 完成周期中位数：暂无样本（近期没有带开始时间的已完成任务）');
  }
  if (buckets.length) {
    out.push('- 按天完成：' + buckets.map(b => String(b.key || '').slice(5) + ' ' + (Number(b.count) || 0)).join(' · '));
  }
  out.push('');

  // ---------- 下一步建议（todo / ready 前 5 条） ----------
  const picked = [];
  const seen = new Set();
  const fromI = Array.isArray(I.next) ? I.next : [];
  for (const n of fromI) {
    if (picked.length >= 5) break;
    const s = statusOf(n);
    if (s !== 'ready' && s !== 'todo') continue;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    picked.push({ n, pending: Array.isArray(n.pending) ? n.pending.length : null });
  }
  if (picked.length < 5) {
    const rest = scope
      .filter(n => (statusOf(n) === 'ready' || statusOf(n) === 'todo') && !seen.has(n.id))
      .sort((a, b) => (statusOf(a) === 'ready' ? 0 : 1) - (statusOf(b) === 'ready' ? 0 : 1)
        || (toMs(a.createdAt) || 0) - (toMs(b.createdAt) || 0));
    for (const n of rest) {
      if (picked.length >= 5) break;
      seen.add(n.id);
      picked.push({ n, pending: null });
    }
  }
  out.push('## 下一步建议（todo / ready 前 5 条）');
  out.push('');
  if (!picked.length) {
    out.push('- 没有待办 / 就绪任务，当前队列已清空 ✓');
  } else {
    picked.forEach(({ n, pending }, i) => {
      let extra = '';
      if (pending === 0) extra = ' · 上游已满足';
      else if (pending && pending > 0) extra = ' · 还等 ' + pending + ' 个上游';
      out.push((i + 1) + '. `' + oneLine(n.id) + '` ' + clip(n.title || n.id, 80) + '（' + statusLabel(statusOf(n)) + extra + '）');
    });
  }
  out.push('');
  return out.join('\n');
}
