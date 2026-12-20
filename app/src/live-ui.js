/* 「活动会话」共享渲染：主窗口侧栏 + 灵动岛展开面板都用这一套，保证两处口径一致。 */

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ESC_MAP[c]);

export const SRC_LABEL = {
  local: '对话', kanban: '看板', cron: '定时', a2a: 'A2A', telegram: 'Telegram', codex: 'Codex',
  feishu: '飞书', cli: 'CLI', webhook: 'Webhook', api: 'API', desktop: '桌面'
};
export const srcLabel = s => SRC_LABEL[s] || (s || '会话');

export function fmtElapsed(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  if (sec < 60) return sec + 's';
  if (sec < 3600) return Math.floor(sec / 60) + 'm';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (h < 24) return m ? h + 'h ' + m + 'm' : h + 'h';
  return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
}

export function relAgo(ts) {
  if (!ts) return '';
  const d = Math.max(0, Date.now() / 1000 - ts);
  if (d < 60) return '刚刚';
  if (d < 3600) return Math.round(d / 60) + ' 分钟前';
  if (d < 86400) return Math.round(d / 3600) + ' 小时前';
  return Math.round(d / 86400) + ' 天前';
}

export function liveCounts(d) {
  return { run: d && d.running ? d.running.length : 0, err: d && d.errors ? d.errors.length : 0 };
}

function cardHtml(it) {
  const isRun = it.state === 'running';
  const now = Date.now() / 1000;
  const time = isRun
    ? '已运行 ' + fmtElapsed(now - (it.startedAt || now))
    : relAgo(it.activityAt);
  const title = (it.title || '').trim() || '（未命名会话）';
  const har = it.harnessLabel ? '<span class="lv-har" title="' + esc((it.provider || it.harnessLabel) + ' · ' + (it.model || '')) + '">' + esc(it.harnessLabel) + '</span>' : '';
  const attr = it.taskId ? ' data-task="' + esc(it.taskId) + '"' : '';
  const clickable = it.taskId ? ' link' : '';
  return '<article class="lv-card ' + (isRun ? 'run' : 'err') + clickable + '"' + attr + '>' +
    '<div class="lv-r1">' +
      '<span class="lv-pf">' + esc(it.profile) + '</span>' +
      '<span class="lv-src">' + esc(srcLabel(it.source)) + '</span>' +
      har +
      '<span class="lv-time">' + esc(time) + '</span>' +
    '</div>' +
    '<div class="lv-ttl" title="' + esc(title) + '">' + esc(title) + '</div>' +
    '<div class="lv-det">' +
      (isRun ? '<span class="lv-spin"></span>' : '<span class="lv-bang">!</span>') +
      '<span class="lv-det-t" title="' + esc(it.detail || '') + '">' + esc(it.detail || (isRun ? '运行中…' : '运行失败')) + '</span>' +
    '</div>' +
  '</article>';
}

/** 渲染分组列表。opts.only 可限定只渲染某组（'run'|'err'）。 */
export function liveGroupsHtml(d, opts = {}) {
  const run = (d && d.running) || [];
  const err = (d && d.errors) || [];
  const note = opts.remoteNote || (d && d.errorsNote) || '';
  let h = '';
  if (!run.length && !err.length) {
    return '<div class="lv-empty"><span class="lv-empty-ic">◌</span><div>当前没有运行中或报错的会话</div><em>' + esc(note || '已完成的会话不在这里显示') + '</em></div>';
  }
  if (run.length && opts.only !== 'err') {
    h += '<section class="lv-sec"><div class="lv-h"><i class="lv-dot run"></i>运行中<b>' + run.length + '</b></div>' +
      run.map(cardHtml).join('') + '</section>';
  }
  if (err.length && opts.only !== 'run') {
    h += '<section class="lv-sec err"><div class="lv-h"><i class="lv-dot err"></i>报错<b>' + err.length + '</b></div>' +
      err.map(cardHtml).join('') + '</section>';
  }
  if (!err.length && (opts.showEmptyErr || note) && run.length) {
    h += '<div class="lv-none"><i class="lv-dot ok"></i>' + esc(note || '没有报错的会话') + '</div>';
  }
  return h;
}
