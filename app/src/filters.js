// 条件筛选纯函数：负责人 / 优先级 / 创建时间 / 失败次数（可组合）
// 只做数据计算，不碰 DOM：main.js 用它决定画布与时间线里显示哪些节点；
// 不改 D.nodes，也不改体检与 CSV / Markdown / Mermaid 导出的数据口径。
import { toMs } from './insights.js';

const DAY_MS = 86400000;

// 下拉候选项（main.js 直接据此渲染 <select>）；'' 与 0 表示「全部」
export const PRIORITY_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'gt0', label: '> 0' },
  { value: 'ge2', label: '≥ 2' },
];
export const DAY_OPTIONS = [
  { value: 0, label: '全部' },
  { value: 7, label: '近 7 天' },
  { value: 30, label: '近 30 天' },
];
export const FAILURE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'gt0', label: '> 0' },
  { value: 'ge2', label: '≥ 2' },
];

// chip 概要里的中文文案
const PRIORITY_TEXT = { gt0: '优先级 > 0', ge2: '优先级 ≥ 2' };
const FAILURE_TEXT = { gt0: '失败 > 0', ge2: '失败 ≥ 2' };
const DAY_TEXT = { 7: '近 7 天创建', 30: '近 30 天创建' };

function pickOption(options, v) {
  for (const o of options) if (o.value === v) return o.value;
  return options[0].value;
}

// 把任意输入（含旧保存视图、localStorage 脏数据、undefined）归一成合法过滤条件；
// 缺失或非法字段一律按「全部」处理，不抛错、不改入参。
export function normalizeFilter(f) {
  const o = f && typeof f === 'object' ? f : {};
  const dRaw = typeof o.days === 'string' && o.days.trim() !== '' ? Number(o.days) : o.days;
  return {
    assignee: typeof o.assignee === 'string' ? o.assignee.trim() : '',
    priority: pickOption(PRIORITY_OPTIONS, o.priority),
    days: pickOption(DAY_OPTIONS, dRaw),
    failures: pickOption(FAILURE_OPTIONS, o.failures),
  };
}

export function isFilterActive(f) {
  const n = normalizeFilter(f);
  return !!(n.assignee || n.priority || n.days || n.failures);
}

// 启用的条件条数（筛选按钮上的角标）
export function filterCount(f) {
  const n = normalizeFilter(f);
  return (n.assignee ? 1 : 0) + (n.priority ? 1 : 0) + (n.days ? 1 : 0) + (n.failures ? 1 : 0);
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

// gt0 = 数值 > 0（整数即 >= 1），ge2 = 数值 >= 2；缺字段按 0 算
function passCount(val, op) {
  if (!op) return true;
  const n = num(val);
  return op === 'gt0' ? n > 0 : n >= 2;
}

function passDays(n, days, nowMs) {
  if (!days) return true;
  const created = toMs(n.createdAt);
  // 缺创建时间 / 时间非法：时间条件下无法证明落在范围内，直接排除
  if (!created) return false;
  return nowMs - created <= days * DAY_MS;
}

// f 必须是 normalizeFilter 的结果，now 必须是毫秒
function matchNode(n, f, now) {
  if (!n || typeof n !== 'object') return false;
  if (f.assignee && String(n.assignee == null ? '' : n.assignee).trim() !== f.assignee) return false;
  if (!passCount(n.priority, f.priority)) return false;
  if (!passCount(n.failures, f.failures)) return false;
  if (f.days && !passDays(n, f.days, now)) return false;
  return true;
}

export function matchFilter(n, filter, nowMs) {
  return matchNode(n, normalizeFilter(filter), toMs(nowMs != null ? nowMs : Date.now()));
}

// 按过滤条件返回新数组（不修改入参、不换顺序）；nowMs 省略时取当前时间
export function applyFilters(nodes, filter, nowMs) {
  const f = normalizeFilter(filter);
  const now = toMs(nowMs != null ? nowMs : Date.now());
  const list = Array.isArray(nodes) ? nodes : [];
  return list.filter(n => matchNode(n, f, now));
}

// 当前生效条件的 chip 概要（无生效条件返回空串）
export function filterSummary(f) {
  const n = normalizeFilter(f);
  const parts = [];
  if (n.assignee) parts.push('负责人 ' + n.assignee);
  if (n.priority && PRIORITY_TEXT[n.priority]) parts.push(PRIORITY_TEXT[n.priority]);
  if (n.days && DAY_TEXT[n.days]) parts.push(DAY_TEXT[n.days]);
  if (n.failures && FAILURE_TEXT[n.failures]) parts.push(FAILURE_TEXT[n.failures]);
  return parts.join(' · ');
}

// 两组过滤条件归一后是否等价（用于判断保存视图是否与当前一致）
export function filterEq(a, b) {
  const x = normalizeFilter(a), y = normalizeFilter(b);
  return x.assignee === y.assignee && x.priority === y.priority && x.days === y.days && x.failures === y.failures;
}
