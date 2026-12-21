// 界面偏好（FlowLens-39）：紧凑度 / 字号 / 默认视图，存本机 localStorage（fl.ui），不写仓库。
export const UI_KEY = 'fl.ui';
export const DENSITY_OPTS = [
  { value: 'cozy', label: '标准' },
  { value: 'compact', label: '紧凑' },
  { value: 'loose', label: '宽松' },
];
export const FONT_OPTS = [
  { value: 's', label: '小' },
  { value: 'm', label: '中' },
  { value: 'l', label: '大' },
];
export const VIEW_OPTS = [
  { value: 'flow', label: '流程图' },
  { value: 'timeline', label: '时间线' },
  { value: 'table', label: '表格' },
];

export const DEFAULT_UI = { density: 'cozy', font: 'm', defaultView: 'flow' };

export function cleanUiPrefs(raw) {
  let o = raw;
  if (typeof o === 'string') { try { o = JSON.parse(o); } catch (_) { o = null; } }
  if (!o || typeof o !== 'object') return { ...DEFAULT_UI };
  const pick = (val, opts, dflt) => opts.some(x => x.value === val) ? val : dflt;
  return {
    density: pick(o.density, DENSITY_OPTS, DEFAULT_UI.density),
    font: pick(o.font, FONT_OPTS, DEFAULT_UI.font),
    defaultView: pick(o.defaultView, VIEW_OPTS, DEFAULT_UI.defaultView),
  };
}

export function parseUiPrefs(str) {
  return cleanUiPrefs(str);
}

/** 把偏好落到 documentElement 的 data-* 属性上（mount 时与每次修改时调）。 */
export function applyUiPrefs(prefs, root) {
  const p = cleanUiPrefs(prefs);
  const el = root || (typeof document !== 'undefined' ? document.documentElement : null);
  if (el) {
    el.dataset.density = p.density;
    el.dataset.font = p.font;
  }
  return p;
}

/** 读本机偏好（localStorage 不可用时回默认值）。 */
export function loadUiPrefs() {
  try { return parseUiPrefs(typeof localStorage !== 'undefined' ? localStorage.getItem(UI_KEY) : null); }
  catch (_) { return cleanUiPrefs(null); }
}
/** 存本机偏好（只存 fl.ui 三个界面选项，不写任何其它键）。 */
export function saveUiPrefs(prefs) {
  const p = cleanUiPrefs(prefs);
  try { localStorage.setItem(UI_KEY, JSON.stringify(p)); } catch (_) { /* 忽略隐私模式写入失败 */ }
  return p;
}

/* ---------- 每日成本预算（FlowLens-36）：只存 fl.budget / fl.budget.alert 两个键 ---------- */
export const BUDGET_KEY = 'fl.budget';
export const BUDGET_ALERT_KEY = 'fl.budget.alert';
/** 读每日预算（美元）；没设或非法返回 0。 */
export function budgetGet() {
  try {
    const v = Number(localStorage.getItem(BUDGET_KEY));
    return isFinite(v) && v > 0 ? v : 0;
  } catch (_) { return 0; }
}
/** 写每日预算；<=0 或非法即清除。 */
export function budgetSet(v) {
  try {
    if (!(isFinite(v) && v > 0)) localStorage.removeItem(BUDGET_KEY);
    else localStorage.setItem(BUDGET_KEY, String(v));
    return true;
  } catch (_) { return false; }
}
/** 今天是否已经提醒过预算超支（按本地日期去重）。 */
export function budgetAlerted(dayKey) {
  try { return localStorage.getItem(BUDGET_ALERT_KEY) === dayKey; } catch (_) { return false; }
}
/** 记下今天已提醒。 */
export function budgetMarkAlerted(dayKey) {
  try { localStorage.setItem(BUDGET_ALERT_KEY, dayKey); } catch (_) { /* 忽略 */ }
}
