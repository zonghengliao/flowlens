// 抽屉「日志」页签纯函数（FlowLens-31）：错误行判定 + 安全高亮渲染。
// 只做字符串处理，不碰 DOM / 不读文件（文件由后端 task_log 只读读取）。

/** 单行是否像错误/异常（用于「仅看错误」与红色标记）。 */
export function isErrLine(line) {
  const s = String(line || '');
  return /(^|\s)(ERROR|FATAL|CRITICAL|PANIC|Traceback)\b/i.test(s) ||
    /panic at|thread '.*' panicked|Error:|Exception:|assertion .* failed/i.test(s);
}

/** 过滤日志文本：errOnly=只看错误行；query 非空按子串（不区分大小写）过滤。 */
export function filterLogLines(text, { errOnly = false, query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const all = String(text || '').split(/\r?\n/);
  // 末尾换行产生的空串不算一行
  if (all.length && all[all.length - 1] === '') all.pop();
  return all.filter(l => {
    if (errOnly && !isErrLine(l)) return false;
    if (q && !l.toLowerCase().includes(q)) return false;
    return true;
  });
}

function escHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * 渲染日志 HTML：每行一个 div，错误行加 class="lerr"；若给 query 则把匹配片段用 <mark> 包起来
 * （先整体转义再对转义后的文本做大小写不敏感匹配——query 先转义保证不破坏标签）。
 */
export function renderLogHtml(lines, { query = '' } = {}) {
  const q = String(query || '').trim();
  const qe = escHtml(q);
  return lines.map(l => {
    let body = escHtml(l);
    if (qe) {
      const low = body.toLowerCase();
      const ql = qe.toLowerCase();
      let out = '';
      let i = 0;
      while (i < body.length) {
        const at = low.indexOf(ql, i);
        if (at < 0) { out += body.slice(i); break; }
        out += body.slice(i, at) + '<mark>' + body.slice(at, at + qe.length) + '</mark>';
        i = at + qe.length;
      }
      body = out;
    }
    return '<div class="lline' + (isErrLine(l) ? ' lerr' : '') + '">' + body + '</div>';
  }).join('');
}

/** 错误行数（给页签显示计数）。 */
export function countErrLines(text) {
  return String(text || '').split(/\r?\n/).filter(l => l && isErrLine(l)).length;
}
