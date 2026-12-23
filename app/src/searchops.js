// 搜索操作符（FlowLens-49）——纯函数层：解析 / 匹配 / 语法提示
// 只认六个操作符：status: assignee: priority: cost: failed: has:
// 规则：操作符前加 `-` 取反；数值类支持 >= <= > < =；写错的操作符（未知 key、
// 数值写坏、has: 未知标记）整条按普通文本处理，不报错、不丢弃。
// 数据来源就是流程图节点对象（Node）：status / assignee / priority / failures /
// usage.costUsd / events[].tone / runs[].error。

import { SEARCH_STATUS as SHARED_SEARCH_STATUS } from './statuses.js';

export const SEARCH_KEYS = [
  { key: 'status', desc: '状态：status:running · 可取 todo ready running blocked done cancelled scheduled archived' },
  { key: 'assignee', desc: '负责人：assignee:manong' },
  { key: 'priority', desc: '优先级比较：priority:>=2 · priority:1' },
  { key: 'cost', desc: '费用 USD 比较：cost:>1' },
  { key: 'failed', desc: '失败次数比较：failed:>0' },
  { key: 'has', desc: '标记：has:logerr（有错误级事件或 run 带错误信息）' },
];
export const SEARCH_STATUS = SHARED_SEARCH_STATUS;
export const SEARCH_HAS = ['logerr'];

const KEY_SET = new Set(SEARCH_KEYS.map(k => k.key));
const NUM_RE = /^(>=|<=|!=|>|<|=)?(-?\d+(?:\.\d+)?)$/;
const BAD_EV_RE = /block|gave_up|crash|fail|timeout|lost|reclaim/i;

/** 把原始输入切成 token（支持用双引号把带空格的值括一起）。 */
function tokenize(raw) {
  const out = [];
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return out;
  let cur = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { quoted = !quoted; continue; }
    if (!quoted && /\s/.test(c)) { if (cur) { out.push(cur); cur = ''; } continue; }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

/** 解析搜索串 → { ops, text }。ops=[{key,neg,cmp,val}]；text=普通文本词（小写）。 */
export function parseSearch(raw) {
  const ops = [];
  const text = [];
  for (const tok of tokenize(raw)) {
    let t = tok;
    let neg = false;
    if (t.length > 1 && t[0] === '-') { neg = true; t = t.slice(1); }
    const m = /^([A-Za-z]+):(.*)$/.exec(t);
    let used = false;
    if (m && KEY_SET.has(m[1].toLowerCase())) {
      const key = m[1].toLowerCase();
      const val = m[2];
      if (key === 'status' || key === 'assignee') {
        if (val.trim()) { ops.push({ key: key, neg: neg, val: val.trim().toLowerCase() }); used = true; }
      } else if (key === 'has') {
        if (SEARCH_HAS.includes(val.trim().toLowerCase())) { ops.push({ key: key, neg: neg, val: val.trim().toLowerCase() }); used = true; }
      } else {
        const nm = NUM_RE.exec(val.trim());
        if (nm) { ops.push({ key: key, neg: neg, cmp: nm[1] || '=', val: Number(nm[2]) }); used = true; }
      }
    }
    if (!used) text.push(tok.toLowerCase());
  }
  return { ops: ops, text: text };
}

/** 该节点算不算「有错误」：错误级事件，或某个 run 带了 error 文本。 */
export function hasLogErr(n) {
  if (!n) return false;
  const ev = n.events || [];
  for (const e of ev) if (e && (e.tone === 'bad' || BAD_EV_RE.test(e.kind || ''))) return true;
  const runs = n.runs || [];
  for (const r of runs) if (r && String(r.error || '').trim()) return true;
  return false;
}

function numCmp(actual, cmp, want) {
  const a = Number(actual) || 0;
  switch (cmp) {
    case '>': return a > want;
    case '>=': return a >= want;
    case '<': return a < want;
    case '<=': return a <= want;
    case '!=': return a !== want;
    default: return a === want;
  }
}

function hitOne(n, o) {
  let ok;
  switch (o.key) {
    case 'status': ok = String(n.status || '').toLowerCase() === o.val; break;
    case 'assignee': ok = String(n.assignee || '').toLowerCase() === o.val; break;
    case 'priority': ok = numCmp(n.priority, o.cmp, o.val); break;
    case 'cost': ok = numCmp(n.usage && n.usage.costUsd, o.cmp, o.val); break;
    case 'failed': ok = numCmp(n.failures, o.cmp, o.val); break;
    case 'has': ok = hasLogErr(n); break;
    default: ok = false;
  }
  return o.neg ? !ok : ok;
}

/** 匹配：所有操作符与所有文本词都要命中（与旧版一样，文本看标题 / 编号 / 负责人）。 */
export function matchSearch(n, p) {
  if (!n) return false;
  if (!p) return true;
  for (const o of p.ops) if (!hitOne(n, o)) return false;
  if (p.text.length) {
    const hay = ((n.title || '') + '\n' + String(n.id || '') + '\n' + String(n.assignee || '')).toLowerCase();
    for (const t of p.text) if (!hay.includes(t)) return false;
  }
  return true;
}

const CMP_SIGN = { '>=': '≥', '<=': '≤', '>': '>', '<': '<', '=': '=', '!=': '≠' };

/** 解析结果的中文摘要（角标 tooltip / 提示行用）。 */
export function searchSummary(p) {
  if (!p) return '';
  const parts = [];
  for (const o of p.ops) {
    const pre = o.neg ? '非 ' : '';
    if (o.key === 'priority' || o.key === 'cost' || o.key === 'failed') parts.push(pre + o.key + CMP_SIGN[o.cmp] + o.val);
    else parts.push(pre + o.key + ' ' + o.val);
  }
  for (const t of p.text) parts.push('文本「' + t + '」');
  return parts.join(' · ');
}

/** 输入过程中的语法提示：只对「最后一个词」给候选，返回 [{text, label}]（text 是替换最后词后的完整插入值）。 */
export function searchSuggest(raw) {
  const s = String(raw == null ? '' : raw);
  const trimmedEnd = s.replace(/\s+$/, '');
  if (trimmedEnd !== s) return [];
  const m = /(\S*)$/.exec(s);
  const last = m ? m[1] : '';
  const before = last ? s.slice(0, s.length - last.length) : s;
  if (!last) {
    return SEARCH_KEYS.map(k => ({ text: before + k.key + ':', label: k.key + ':', hint: k.desc }));
  }
  const neg = last.startsWith('-') ? '-' : '';
  const body = neg ? last.slice(1) : last;
  const ci = body.indexOf(':');
  if (ci < 0) {
    const low = body.toLowerCase();
    const items = SEARCH_KEYS.filter(k => k.key.startsWith(low)).map(k => ({ text: before + neg + k.key + ':', label: neg + k.key + ':', hint: k.desc }));
    return items;
  }
  const key = body.slice(0, ci).toLowerCase();
  const val = body.slice(ci + 1);
  if (!KEY_SET.has(key)) return [];
  const base = before + neg + key + ':';
  if (key === 'status') return SEARCH_STATUS.filter(v => v.startsWith(val.toLowerCase())).map(v => ({ text: base + v, label: base + v, hint: '状态 = ' + v }));
  if (key === 'has') return SEARCH_HAS.filter(v => v.startsWith(val.toLowerCase())).map(v => ({ text: base + v, label: base + v, hint: '有错误级事件或 run 带错误信息' }));
  if (key === 'assignee') return [];
  const cmps = ['>=', '<=', '>', '<', '='];
  if (cmps.some(c => c.startsWith(val)) && !NUM_RE.test(val)) {
    return cmps.filter(c => c.startsWith(val)).map(c => ({ text: base + c, label: base + c, hint: '比较 ' + (CMP_SIGN[c] || c) + ' 一个数' }));
  }
  return [];
}
