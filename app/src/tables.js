// 表格视图纯函数（FlowLens-37）：把任务列表排成行，供主界面渲染只读表格（点击行定位流程图）。
const STATUS_ORDER = ['running', 'blocked', 'ready', 'todo', 'done', 'cancelled', 'archived'];
const STATUS_LABEL = {
  running: '执行中', blocked: '阻塞', ready: '就绪', todo: '待办',
  done: '已完成', cancelled: '已取消', archived: '已归档',
};

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtDurMs(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm' + (s % 60 ? ' ' + (s % 60) + 's' : '');
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  return Math.floor(h / 24) + 'd' + (h % 24 ? ' ' + (h % 24) + 'h' : '');
}

/** 任务列表 → 排序后的表格行：先按状态权重（执行中 → 阻塞 → 就绪 → …），同状态按创建时间新到旧。 */
export function buildTableRows(nodes, nowMs) {
  const now = nowMs || Date.now();
  const list = (nodes || []).filter(n => n && n.id).map(n => {
    const st = String(n.status || 'todo');
    let dur = null;
    if (n.startedAt && n.completedAt) dur = n.completedAt - n.startedAt;
    else if (n.status === 'running' && n.startedAt && !n.orphan) dur = now - n.startedAt;
    return {
      id: n.id,
      title: n.title || n.id,
      status: st,
      statusLabel: STATUS_LABEL[st] || st,
      assignee: n.assignee || '',
      priority: Number(n.priority) || 0,
      runCount: Number(n.runCount) || 0,
      failures: Number(n.failures) || 0,
      durMs: dur,
      createdAt: n.createdAt || 0,
      body: n.body || '',
      deleted: !!n.deleted,
    };
  });
  const w = s => { const i = STATUS_ORDER.indexOf(s); return i < 0 ? 99 : i; };
  list.sort((a, b) => w(a.status) - w(b.status) || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  return list;
}

/** 本地时间 MM-DD HH:mm（空值给 —）。 */
export function fmtShortTime(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** 渲染表格视图 HTML：表头 7 列 + 每行 data-jump；空列表给空态。 */
export function renderTableHtml(nodes, nowMs) {
  const rows = buildTableRows(nodes, nowMs);
  if (!rows.length) return '<div class="tblempty">当前项目没有任务</div>';
  const head = '<div class="trow thead" role="row">' +
    '<span role="columnheader">状态</span><span role="columnheader">编号</span>' +
    '<span role="columnheader">标题</span><span role="columnheader">责任人</span>' +
    '<span role="columnheader">优先级</span><span role="columnheader">次数</span>' +
    '<span role="columnheader">耗时</span><span role="columnheader">创建</span></div>';
  const body = rows.map(r =>
    '<button class="trow" role="row" data-jump="' + escHtml(r.id) + '" title="在流程图中定位 ' + escHtml(r.id) + '">' +
    '<span role="cell"><i class="tdot" style="--c:var(--st-' + escHtml(r.status) + ')"></i>' + escHtml(r.statusLabel) + '</span>' +
    '<span role="cell" class="tid">' + escHtml(r.id) + '</span>' +
    '<span role="cell" class="ttitle">' + escHtml(r.title) + '</span>' +
    '<span role="cell">' + escHtml(r.assignee || '—') + '</span>' +
    '<span role="cell">' + r.priority + '</span>' +
    '<span role="cell">' + r.runCount + (r.failures ? ' <em class="tfail">✕' + r.failures + '</em>' : '') + '</span>' +
    '<span role="cell">' + escHtml(fmtDurMs(r.durMs) || '—') + '</span>' +
    '<span role="cell" class="ttime">' + escHtml(fmtShortTime(r.createdAt)) + '</span>' +
    '</button>'
  ).join('');
  return head + body;
}
