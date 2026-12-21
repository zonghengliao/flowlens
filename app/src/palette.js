// ⌘K 命令面板：过滤与渲染纯函数（不碰 DOM、无副作用），供 main.js 与单测共用
export const PALETTE_LIMIT = 12;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* keywords 兼容数组或空白分隔字符串（空值当没有关键词） */
function kwList(k) {
  if (Array.isArray(k)) return k.map(x => String(x == null ? '' : x)).filter(Boolean);
  if (typeof k === 'string') return k.split(/\s+/).filter(Boolean);
  return [];
}

/*
 * 过滤命令：不区分大小写（首尾空白忽略）。
 * 排序：label 前缀 → label 子串 → keywords 命中；同一档保持传入顺序；最后统一截到前 12 项。
 * 空 query：直接返回原列表前 12 项（不重排）。
 */
export function filterPalette(items, query) {
  const list = Array.isArray(items) ? items : [];
  const q = String(query == null ? '' : query).trim().toLowerCase();
  if (!q) return list.slice(0, PALETTE_LIMIT);
  const pre = [], sub = [], kw = [];
  for (const it of list) {
    if (!it) continue;
    const label = String(it.label == null ? '' : it.label).toLowerCase();
    if (label.indexOf(q) === 0) { pre.push(it); continue; }
    if (label.indexOf(q) > 0) { sub.push(it); continue; }
    if (kwList(it.keywords).some(k => k.toLowerCase().indexOf(q) >= 0)) kw.push(it);
  }
  return pre.concat(sub, kw).slice(0, PALETTE_LIMIT);
}

/* 高亮 label 中第一处命中（大小写不敏感）；不命中原样转义返回 */
function palHl(text, q) {
  const t = String(text == null ? '' : text);
  if (!q) return esc(t);
  const i = t.toLowerCase().indexOf(q);
  if (i < 0) return esc(t);
  return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
}

/*
 * 渲染结果列表：每项一个 button.palrow（role=option），当前项加 .on / aria-selected。
 * 没有命中时给一行中文空态；所有动态文案都走转义。
 */
export function paletteHtml(items, active, query) {
  const list = Array.isArray(items) ? items : [];
  const q = String(query == null ? '' : query).trim().toLowerCase();
  if (!list.length) {
    const raw = String(query == null ? '' : query).trim();
    return '<div class="palempty">' + (raw ? '没有匹配「' + esc(raw) + '」的命令，换个词试试' : '暂无可用的命令') + '</div>';
  }
  const n = Number(active);
  const act = Math.min(Math.max(isFinite(n) ? Math.floor(n) : 0, 0), list.length - 1);
  return list.map((it, i) => {
    const on = i === act;
    const label = String(it.label == null ? '' : it.label);
    const hint = String(it.hint == null ? '' : it.hint);
    return '<button type="button" class="palrow' + (on ? ' on' : '') + '" role="option" id="palRow' + i + '" aria-selected="' + (on ? 'true' : 'false') + '" data-i="' + i + '" title="' + esc(hint || label) + '">' +
      '<span class="palidx">' + (i + 1) + '</span>' +
      '<span class="pallabel">' + palHl(label, q) + '</span>' +
      (hint ? '<span class="palhint">' + esc(hint) + '</span>' : '') +
      '</button>';
  }).join('');
}
