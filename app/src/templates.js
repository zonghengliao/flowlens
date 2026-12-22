// 本机任务模板（阶段 3）：只存在本机 localStorage，不写看板库、不跨设备同步。
export const TPL_KEY = 'fl.templates';
export const TPL_MAX = 20;

function text(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

export function parseTemplates(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch (e) { return []; }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const it of list) {
    if (!it) continue;
    const name = text(it.name, 40);
    const title = text(it.title, 200);
    if (!name || !title || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, title, body: text(it.body, 4000), assignee: text(it.assignee, 40) });
    if (out.length >= TPL_MAX) break;
  }
  return out;
}

export function applyTemplate(tpl) {
  if (!tpl) return null;
  return {
    title: text(tpl.title, 200),
    body: text(tpl.body, 4000),
    assignee: text(tpl.assignee, 40)
  };
}

export function upsertTemplate(list, tpl) {
  const next = parseTemplates(list);
  const name = text(tpl && tpl.name, 40);
  if (!name) return { list: next, error: '模板名不能为空' };
  const title = text(tpl.title, 200);
  if (!title) return { list: next, error: '标题不能为空' };
  const item = { name, title, body: text(tpl.body, 4000), assignee: text(tpl.assignee, 40) };
  const i = next.findIndex(x => x.name === name);
  if (i >= 0) next[i] = item;
  else if (next.length >= TPL_MAX) return { list: next, error: '模板最多 ' + TPL_MAX + ' 个，先删掉不用的' };
  else next.push(item);
  return { list: next, error: '' };
}

export function removeTemplate(list, name) {
  return parseTemplates(list).filter(x => x.name !== name);
}
