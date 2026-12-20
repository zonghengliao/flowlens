// 自定义告警规则：按「负责人 + 事件类型」匹配新动态，本机存储；只读数据，不写 Hermes。
export const RULES_KEY = 'fl.rules.v1';
export const RULE_KINDS = ['blocked', 'zombie', 'stale', 'retry', 'running', 'done'];
const MAX_RULES = 20;

function str(v) { return typeof v === 'string' ? v : ''; }

export function parseRules(raw) {
  let arr;
  try { arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [], seen = new Set();
  for (const r of arr) {
    if (!r || typeof r !== 'object') continue;
    const assignee = str(r.assignee).trim();
    const kind = RULE_KINDS.includes(r.kind) ? r.kind : '';
    if (!kind) continue;
    const key = assignee.toLowerCase() + '|' + kind;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: key, assignee: assignee, kind: kind, enabled: r.enabled !== false });
    if (out.length >= MAX_RULES) break;
  }
  return out;
}

export function upsertRule(list, rule) {
  const cur = parseRules(list);
  const assignee = str(rule && rule.assignee).trim();
  const kind = rule && RULE_KINDS.includes(rule.kind) ? rule.kind : '';
  if (!kind) return cur;
  const id = assignee.toLowerCase() + '|' + kind;
  const next = { id: id, assignee: assignee, kind: kind, enabled: true };
  const i = cur.findIndex(r => r.id === id);
  if (i >= 0) cur[i] = next; else cur.unshift(next);
  return cur.slice(0, MAX_RULES);
}

export function removeRule(list, id) {
  return parseRules(list).filter(r => r.id !== id);
}

export function matchRules(alerts, rules) {
  const rs = parseRules(rules).filter(r => r.enabled);
  if (!rs.length) return [];
  const out = [];
  for (const a of alerts || []) {
    if (!a || !a.kind) continue;
    const who = str(a.assignee).trim().toLowerCase();
    for (const r of rs) {
      if (r.kind !== a.kind) continue;
      if (r.assignee && r.assignee.toLowerCase() !== who) continue;
      out.push({ alert: a, rule: r });
      break;
    }
  }
  return out;
}

export function ruleText(r) {
  return (r.assignee || '任意负责人') + ' · ' + r.kind;
}
