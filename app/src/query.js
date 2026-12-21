/* FlowLens-48 只读查询台 —— 纯函数层（展示 / CSV / 模板 / 轻量提示）。
   真正的安全校验与执行在 Rust `query.rs`：单条 SELECT、禁 PRAGMA/ATTACH/写关键字、
   只读连接、200 行硬上限、2 秒看门狗。前端这里不做「以为能拦住」的假校验。 */

export const QUERY_MAX_ROWS = 200;

/** 两个数据源（顺序即下拉顺序）。 */
export const QUERY_TARGETS = [
  { value: 'board', label: '看板库 · 当前看板 kanban.db' },
  { value: 'projects', label: '项目库 · profiles/laoliu/projects.db' },
];

/** 一键填入的示例 SQL（每源 3 条，都是真表真列）。 */
export const QUERY_TEMPLATES = {
  board: [
    { name: '各状态任务数', sql: 'select status, count(*) as n from tasks group by status order by n desc' },
    { name: '最近更新的 20 个任务', sql: 'select id, title, assignee, status, priority from tasks order by created_at desc limit 20' },
    { name: '最近 30 条阻塞/失败事件', sql: "select task_id, kind, created_at from task_events where kind in ('blocked','crashed','gave_up','timed_out') order by id desc limit 30" },
  ],
  projects: [
    { name: '项目一览', sql: 'select id, slug, name, board_slug, archived from projects order by created_at desc limit 20' },
    { name: '每个看板有多少项目', sql: 'select board_slug, count(*) as n from projects group by board_slug order by n desc' },
    { name: '文件夹最多的项目', sql: 'select project_id, count(*) as n from project_folders group by project_id order by n desc limit 10' },
  ],
};

export function queryTargetLabel(target) {
  const t = QUERY_TARGETS.find(x => x.value === target);
  return t ? t.label : String(target || '');
}

export function queryTemplate(target, idx) {
  const list = QUERY_TEMPLATES[target] || QUERY_TEMPLATES.board;
  return (list[idx] || list[0]).sql;
}

/** 示例列表（给 UI 渲染按钮用）。 */
export function queryTemplates(target) {
  return (QUERY_TEMPLATES[target] || QUERY_TEMPLATES.board).slice();
}

/** 结果行数文案：`12 行 · 8 ms` / `已截断到 200 行 · 31 ms` / `0 行 · 3 ms`。 */
export function querySummary(res) {
  if (!res) return '';
  if (res.err) return '失败 · ' + (res.elapsedMs || 0) + ' ms';
  const n = Number(res.rowCount || (res.rows ? res.rows.length : 0));
  const ms = Number(res.elapsedMs || 0);
  const head = res.truncated ? `已截断到 ${n} 行（上限 ${QUERY_MAX_ROWS}）` : `${n} 行`;
  return `${head} · ${ms} ms`;
}

/** 错误文案统一前缀，避免空白错误框。 */
export function queryErrorText(res) {
  const e = res && res.err ? String(res.err) : '';
  return e || '执行失败（未知错误）';
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** 结果 → CSV 文本（RFC 4180：逗号/引号/换行加引号并双写引号）。 */
export function queryCsv(res) {
  if (!res || res.err) return '';
  const cols = res.columns || [];
  const rows = res.rows || [];
  const lines = [cols.map(csvCell).join(',')];
  for (const r of rows) lines.push((r || []).map(csvCell).join(','));
  return lines.join('\n') + '\n';
}

/** 导出文件名：flowlens-query-<源>-<看板|projects>-<YYYYMMDD-HHMM>.csv */
export function queryCsvName(target, board, d) {
  const dt = d instanceof Date ? d : new Date(d || Date.now());
  const p2 = n => String(n).padStart(2, '0');
  const stamp = `${dt.getFullYear()}${p2(dt.getMonth() + 1)}${p2(dt.getDate())}-${p2(dt.getHours())}${p2(dt.getMinutes())}`;
  const src = target === 'board' ? 'board-' + (board || 'default') : 'projects';
  return `flowlens-query-${src}-${stamp}.csv`.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/** 轻量提示（不做拦截，只帮用户少按一次执行）：空 SQL / 没写 select。 */
export function queryHint(sql) {
  const s = String(sql || '').trim();
  if (!s) return '输入一条 SELECT，例如：select status, count(*) as n from tasks group by status';
  if (!/^select\b/i.test(s)) return '只允许单条 SELECT（后端会拒绝其它语句）';
  if (s.includes(';')) return '只允许单条 SELECT，不要带分号';
  return '';
}

/** 列数很多时表格的最大宽度提示：用等宽字体 + 横向滚动即可，这里只给列宽类别。 */
export function queryColKind(cols, rows) {
  const out = [];
  const cs = cols || [];
  for (let i = 0; i < cs.length; i++) {
    let w = String(cs[i] || '').length;
    let num = true;
    for (const r of rows || []) {
      const v = r && r[i] !== undefined && r[i] !== null ? String(r[i]) : '';
      if (v.length > w) w = Math.min(v.length, 60);
      if (v !== '' && !/^-?\d+(\.\d+)?$/.test(v)) num = false;
    }
    out.push({ num: num && w > 0, wide: w > 24 });
  }
  return out;
}

/** 查询历史（最多 8 条，去重，最新在前）。 */
export function queryHistAdd(list, sql, max = 8) {
  const s = String(sql || '').trim();
  if (!s) return (list || []).slice(0, max);
  const rest = (list || []).filter(x => x !== s);
  return [s, ...rest].slice(0, max);
}
