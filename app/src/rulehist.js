// 规则命中历史（FlowLens-51）：自定义规则每次命中都留一条本机记录（最多 200 条），
// 可回看、可重推（重新发一次系统通知）、可定位到对应任务。只存本机 localStorage，不写 Hermes。
export const HITS_KEY = 'fl.hits.v1';
export const HITS_MAX = 200;

function str(v) { return typeof v === 'string' ? v : (v == null ? '' : String(v)); }
function clip(s, n) { s = str(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

/** 把 localStorage 里的原始字符串/数组解析成命中记录列表（最新在前）。坏数据丢。 */
export function parseHits(raw) {
  let arr;
  try { arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const h of arr) {
    if (!h || typeof h !== 'object') continue;
    const ts = Number(h.ts) || 0;
    const rid = str(h.rid);
    if (!rid) continue;
    out.push({
      ts: ts,
      rid: rid,
      assignee: str(h.assignee),
      kind: str(h.kind),
      key: str(h.key),
      taskId: str(h.taskId),
      text: clip(h.text, 200),
      tone: str(h.tone),
    });
    if (out.length >= HITS_MAX) break;
  }
  return out;
}

/** 把一批新命中（matchRules 的返回）转成记录并追加到历史最前；超过 200 条丢最旧的。 */
export function appendHits(list, hits, nowMs) {
  const cur = parseHits(list);
  const t = Number(nowMs) || Date.now();
  const add = [];
  for (const h of hits || []) {
    const a = h && h.alert, r = h && h.rule;
    if (!a || !r) continue;
    add.push({
      ts: t,
      rid: str(r.id) || (str(r.assignee).toLowerCase() + '|' + str(r.kind)),
      assignee: str(r.assignee),
      kind: str(r.kind || a.kind),
      key: str(a.key),
      taskId: str(a.id || ''),
      text: clip(a.text, 200),
      tone: str(a.tone),
    });
  }
  if (!add.length) return cur;
  return add.concat(cur).slice(0, HITS_MAX);
}

/** 按关键词（标题/任务号/负责人）与事件类型过滤；kind 空 = 全部。 */
export function filterHits(list, opt) {
  const o = opt || {};
  const q = str(o.q).trim().toLowerCase();
  const kind = str(o.kind);
  return parseHits(list).filter(h => {
    if (kind && h.kind !== kind) return false;
    if (!q) return true;
    return (h.text + ' ' + h.taskId + ' ' + h.assignee).toLowerCase().includes(q);
  });
}

/** 一行文案：「负责人 · 事件」规则 + 摘要。 */
export function hitRuleLabel(h) {
  const who = (h && h.assignee) ? h.assignee : '任意';
  const kinds = { blocked: '阻塞', zombie: '僵尸占位', stale: '运行超时', retry: '返工失败', running: '开始执行', done: '完成' };
  return who + ' · ' + (kinds[h && h.kind] || (h && h.kind) || '动态');
}

/** 重推用的系统通知文案（标题 + 正文）；无有效记录返回 null。 */
export function repushText(h) {
  if (!h) return null;
  const body = clip(h.text, 180);
  if (!body) return null;
  const t = h.taskId ? '（' + h.taskId + '）' : '';
  return { title: 'FlowLens 规则 · ' + hitRuleLabel(h) + t, body: body };
}
