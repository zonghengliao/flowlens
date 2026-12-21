// FlowLens-60：体检摘要卡片文本（纯函数）——一行标题 + 异常清单 + 正常/不可用计数，方便贴群或存档。
// 口径：只取 doctor 报告里已有的字段；na（远程不可用）不计分也不列异常；detail 压到 160 字内。
const MAX_DETAIL = 160;

function cut(s, n = MAX_DETAIL) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

/**
 * @param {{score:number,lite?:boolean,items:{id?:string,label?:string,level:string,detail?:string,hint?:string}[]}} rep
 * @returns {{title:string, text:string, bad:number, warn:number, ok:number, na:number}}
 */
export function doctorDigest(rep) {
  const R = rep || {};
  const items = Array.isArray(R.items) ? R.items : [];
  const score = Number(R.score) || 0;
  const lite = !!R.lite;
  const count = lv => items.filter(x => x && x.level === lv).length;
  const bad = count('bad'), warn = count('warn'), ok = count('ok'), na = count('na');
  const title = '流镜体检 · ' + (lite ? '轻量健康分 ' : '健康分 ') + score + '/100';
  const bads = items.filter(x => x && x.level === 'bad');
  const warns = items.filter(x => x && x.level === 'warn');
  const lines = [title + (lite ? '（远程轻量 · 仅远程可读项计分）' : '（只读巡检）')];
  const all = bads.concat(warns);
  if (!all.length) {
    lines.push('异常：无' + (na ? ' · 远程不可用 ' + na + ' 项不计分' : ''));
  } else {
    lines.push('异常 ' + all.length + ' 项（坏 ' + bad + ' / 注意 ' + warn + '）：');
    all.slice(0, 5).forEach((x, i) => {
      const label = x.label || x.id || '项';
      lines.push((i + 1) + '. [' + (x.level === 'bad' ? '严重' : '注意') + '] ' + label + '：' + cut(x.detail || '') + (x.hint ? ' → ' + cut(x.hint, 80) : ''));
    });
    if (all.length > 5) lines.push('… 另有 ' + (all.length - 5) + ' 项，打开体检查看');
  }
  lines.push('正常 ' + ok + ' 项' + (na ? ' · 远程不可用 ' + na + ' 项不计分' : ''));
  const text = lines.join('\n');
  return { title, text, bad, warn, ok, na };
}
