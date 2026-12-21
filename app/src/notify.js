// 告警外发（webhook）前端纯函数：配置规整、静默时段、最小间隔抑制、告警文案。
// 不碰 DOM / localStorage / invoke —— 全部可在 tests/notify.test.mjs 里直接测。
// 与后端 settings::normalize_notify / notify.rs 的口径保持一致（渠道白名单、HH:MM 补零、间隔不小于 0）。
export const NOTIFY_SENT_KEY = 'fl.notify.sent';
export const NOTIFY_TITLE = 'FlowLens 告警';
export const NOTIFY_TEST_TEXT = 'FlowLens 测试通知';
/** 一次刷新最多外发几条：告警风暴时避免把 webhook 打爆（其余记在 skipped.batch） */
export const MAX_PUSH_PER_BATCH = 3;
/** fl.notify.sent 最多保留多少条 key 记录（超出丢最旧的） */
export const MAX_SENT_KEYS = 300;

export const DEFAULT_NOTIFY = Object.freeze({
  enabled: false, url: '', kind: 'feishu', quietStart: '', quietEnd: '', minIntervalSec: 300
});

export const NOTIFY_KIND_LABELS = Object.freeze({ feishu: '飞书', dingtalk: '钉钉', generic: '通用' });
export const NOTIFY_KINDS = Object.freeze([
  { id: 'feishu', label: '飞书' },
  { id: 'dingtalk', label: '钉钉' },
  { id: 'generic', label: '通用 JSON' }
]);

/* ---------- 字段规整 ---------- */

/** 渠道白名单化（与后端同规则）：feishu|lark|空→feishu，dingtalk|ding→dingtalk，其它→generic。 */
export function normalizeKind(k) {
  const s = String(k == null ? '' : k).trim().toLowerCase();
  if (!s || s === 'feishu' || s === 'lark') return 'feishu';
  if (s === 'dingtalk' || s === 'ding') return 'dingtalk';
  return 'generic';
}

/** 规整 "HH:MM"：留空合法（value=''），"9:5" 补零成 "09:05"，非法返回 ok:false + 中文原因。 */
export function normalizeHHMM(s) {
  const t = String(s == null ? '' : s).trim();
  if (!t) return { ok: true, value: '', error: '' };
  const bad = { ok: false, value: '', error: '静默时间格式应为 HH:MM（例如 22:00）' };
  const m = /^(\d{1,2})\s*:\s*(\d{1,2})$/.exec(t);
  if (!m) return bad;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return bad;
  return { ok: true, value: String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0'), error: '' };
}

/** "HH:MM" → 当天分钟数；留空或非法返回 null。 */
export function hhmmToMin(s) {
  const r = normalizeHHMM(s);
  if (!r.ok || !r.value) return null;
  const [h, m] = r.value.split(':').map(Number);
  return h * 60 + m;
}

/** 本地时间（按本机时区）→ 当天分钟数 0..1439。 */
export function minuteOfDay(nowMs) {
  const d = new Date(Number(nowMs));
  if (isNaN(d.getTime())) return 0;
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * 当前时刻是否落在静默时段 [start, end)。
 * - 起或止留空 / 非法 → 不静默；
 * - 起止相同 → 视为没有静默时段（避免「22:00..22:00」被理解成全天静默）；
 * - start < end：同日区间；start > end：跨午夜（[start,24:00) ∪ [00:00,end)）。
 */
export function inQuietRange(nowMin, start, end) {
  const s = hhmmToMin(start), e = hhmmToMin(end);
  if (s == null || e == null) return false;
  if (s === e) return false;
  const m = ((Math.floor(Number(nowMin) || 0) % 1440) + 1440) % 1440;
  if (s < e) return m >= s && m < e;
  return m >= s || m < e;
}

/** 把后端 / 表单来的通知配置规整成固定形状（缺字段取默认，不抛错）。 */
export function normalizeNotify(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const qs = normalizeHHMM(r.quietStart), qe = normalizeHHMM(r.quietEnd);
  const rawMi = r.minIntervalSec;
  let mi = DEFAULT_NOTIFY.minIntervalSec;
  if (rawMi !== '' && rawMi != null) {
    const n = Number(rawMi);
    if (Number.isFinite(n) && n >= 0) mi = Math.floor(n);
  }
  return {
    enabled: !!r.enabled,
    url: String(r.url == null ? '' : r.url).trim(),
    kind: normalizeKind(r.kind),
    /* 非法时间原样留着，界面能看出填错了；比较时按「不静默」处理 */
    quietStart: qs.ok ? qs.value : String(r.quietStart == null ? '' : r.quietStart).trim(),
    quietEnd: qe.ok ? qe.value : String(r.quietEnd == null ? '' : r.quietEnd).trim(),
    minIntervalSec: mi
  };
}

/**
 * 表单草稿 → 可交给 invoke('notify_set' / 'notify_test') 的 cfg。
 * 返回 { cfg, error }：error 非空时 cfg 为 null（界面直接显示中文原因）。
 * 只做本地能判的校验（时间格式、间隔为不小于 0 的整数）；地址是否合法由后端把关。
 */
export function notifyCfgFromForm(v) {
  const r = v && typeof v === 'object' ? v : {};
  const qs = normalizeHHMM(r.quietStart), qe = normalizeHHMM(r.quietEnd);
  if (!qs.ok) return { cfg: null, error: qs.error };
  if (!qe.ok) return { cfg: null, error: qe.error };
  const rawMi = r.minIntervalSec;
  if (rawMi === '' || rawMi == null) {
    return { cfg: null, error: '请填写最小重复间隔（秒），0 表示不限制' };
  }
  const mi = Number(rawMi);
  if (!Number.isFinite(mi) || !Number.isInteger(mi) || mi < 0) {
    return { cfg: null, error: '最小重复间隔应为不小于 0 的整数（秒）' };
  }
  return {
    cfg: {
      enabled: !!r.enabled,
      url: String(r.url == null ? '' : r.url).trim(),
      kind: normalizeKind(r.kind),
      quietStart: qs.value,
      quietEnd: qe.value,
      minIntervalSec: mi
    },
    error: ''
  };
}

/* ---------- localStorage fl.notify.sent 读写（纯数据部分） ---------- */

/** 解析「已推记录」{key: ts}：容忍坏 JSON / 非对象 / 非法值，只留 key 非空且 ts 为正数。 */
export function parseSent(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = raw ? JSON.parse(raw) : {}; } catch (_) { obj = {}; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out = {};
  for (const k of Object.keys(obj)) {
    const t = Number(obj[k]);
    if (!k || !Number.isFinite(t) || t <= 0) continue;
    out[k] = t;
  }
  return out;
}

/** 清理已推记录：丢掉超过保留窗口的旧条目，最多留 MAX_SENT_KEYS 条（新的优先）。 */
export function pruneSent(sent, nowMs, minIntervalSec) {
  const now = Number(nowMs) || 0;
  const keepMs = Math.max(86400 * 1000, Math.max(0, Number(minIntervalSec) || 0) * 1000);
  const rows = Object.entries(parseSent(sent)).filter(([, ts]) => now - ts <= keepMs);
  rows.sort((a, b) => b[1] - a[1]);
  const out = {};
  for (const [k, ts] of rows.slice(0, MAX_SENT_KEYS)) out[k] = ts;
  return out;
}

/* ---------- 抑制决策 ---------- */

/**
 * 对一批「新告警」做外发决策（纯函数）。
 * 输入：newAlerts（diffAlerts 里没见过的告警数组，含 key）、cfg（通知配置）、
 *       nowMs（本机当前毫秒）、sent（已有 {key: ts}）、opts.max（本批最多推几条，默认 3）。
 * 返回：{ push: [alert...], sent: {更新后的记录}, quiet: bool, skipped: {disabled, quiet, interval, batch} }
 * 规则：
 *   1) cfg.enabled=false → 全部不推；
 *   2) 本地当前时间落在静默时段 → 全部不推（不记已推记录，静默结束后同键仍可推）；
 *   3) 同一告警键在 minIntervalSec 内已推过（now - ts < 间隔）→ 不推；minIntervalSec=0 表示不限制；
 *   4) 同一批里超过 max 条的其余告警 → 不推（记 skipped.batch）；
 *   5) 放行的告警立刻写入 sent（按「尝试外发时刻」记，失败也不回头重推，避免抖动刷屏）。
 */
export function collectPushes(newAlerts, cfg, nowMs, sent, opts = {}) {
  const c = normalizeNotify(cfg);
  const now = Number(nowMs) || 0;
  const map = pruneSent(sent, now, c.minIntervalSec);
  const list = (Array.isArray(newAlerts) ? newAlerts : []).filter(a => a && a.key);
  const res = { push: [], sent: map, quiet: false, skipped: { disabled: 0, quiet: 0, interval: 0, batch: 0 } };
  if (!list.length) return res;
  if (!c.enabled) { res.skipped.disabled = list.length; return res; }
  if (inQuietRange(minuteOfDay(now), c.quietStart, c.quietEnd)) {
    res.quiet = true; res.skipped.quiet = list.length; return res;
  }
  const max = Math.max(1, opts.max == null ? MAX_PUSH_PER_BATCH : Math.floor(Number(opts.max) || 1));
  const intervalMs = Math.max(0, c.minIntervalSec) * 1000;
  const seenNow = new Set();
  for (const a of list) {
    const prev = map[a.key];
    if (seenNow.has(a.key) || (intervalMs > 0 && prev != null && now - prev < intervalMs)) {
      res.skipped.interval++;
      continue;
    }
    if (res.push.length >= max) { res.skipped.batch++; continue; }
    seenNow.add(a.key);
    map[a.key] = now;
    res.push.push(a);
  }
  res.sent = map;
  return res;
}

/* ---------- 告警文案 ---------- */

/** 告警 → 外发正文：告警原文 + 负责人 + 任务 id（都有的才带）。 */
export function alertNotifyText(a) {
  if (!a) return '';
  const parts = [];
  const text = String(a.text == null ? '' : a.text).trim();
  if (text) parts.push(text);
  else if (a.title) parts.push(String(a.title).trim());
  if (a.assignee) parts.push('负责人 ' + String(a.assignee).trim());
  if (a.id) parts.push('任务 ' + String(a.id).trim());
  return parts.join(' · ');
}
