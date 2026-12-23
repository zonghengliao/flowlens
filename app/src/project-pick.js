/* 新建任务 / 自然语言建卡里的「项目名输入 → 已有项目」匹配（复评 P2-5：行为断言代替源码字符串断言）。
 * 不碰 DOM / invoke / storage；候选项目列表由调用方传入。 */

/** 输入按 id / slug / name 忽略大小写与首尾空白匹配已有项目；空输入或不命中返回 null。 */
export function projectMatch(text, list) {
  const t = (text || '').trim().toLowerCase();
  if (!t) return null;
  return (list || []).find(p => p && (
    (p.id || '').toLowerCase() === t ||
    (p.slug || '').trim().toLowerCase() === t ||
    (p.name || '').trim().toLowerCase() === t
  )) || null;
}

/** 表单里项目一栏的标签：命中显示项目名，未命中提示提交时新建，空输入「不关联」。 */
export function projectFieldLabel(raw, list) {
  const r = (raw || '').trim();
  if (!r) return '不关联';
  const m = projectMatch(r, list);
  return m ? (m.name || m.slug || m.id) : r + '（新项目，提交时新建）';
}
