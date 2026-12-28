// 任务抽屉的纯 HTML 片段（复评 P2-4）：把「轻干预 / 依赖关系 / 命令 / Runs / 事件行」的字符串拼接
// 从 main.js 抽出来，只收数据和格式化函数，不碰 DOM / invoke / window / localStorage，
// 可被 node --test 直接 import 做行为断言。状态名一律走 statuses.js，转义一律走 inbox-view.js。
import { escHtml as esc } from './inbox-view.js';
import { statusCssKey } from './statuses.js';

/* 本地文件链接（工作区按钮用）：
 * - Unix 绝对路径：逐段 encodeURIComponent，保持原有 file:///tmp/... 行为；
 * - Windows 盘符路径 C:\work\repo（或 C:/work/repo）→ file:///C:/work/repo（盘符冒号保留，不编码成 %3A）；
 * - Windows UNC 路径 \\server\share\dir → file://server/share/dir；
 * - 空格 / 中文 / # 等仍逐段 encodeURIComponent，避免把 URL 撕开。 */
export function fileUrl(p) {
  const raw = String(p || '');
  if (!raw) return 'file://';
  if (raw.startsWith('\\\\')) {
    const parts = raw.slice(2).split(/[\\/]+/).filter(Boolean).map(encodeURIComponent);
    const host = encodeURIComponent(parts.shift() || '');
    return 'file://' + host + (parts.length ? '/' + parts.join('/') : '');
  }
  if (/^[A-Za-z]:(?:[\\/]|$)/.test(raw)) {
    const drive = raw.slice(0, 2);
    const rest = raw.slice(2).replace(/\\/g, '/').replace(/^\/+/, '');
    return 'file:///' + drive + '/' + rest.split('/').map(encodeURIComponent).join('/');
  }
  return 'file://' + raw.split('/').map(encodeURIComponent).join('/');
}

/* run 结局 → [样式类, 中文标签]：未知结局落 s-bad，不给「看起来正常」的假象 */
export function spillCls(outcome) {
  if (outcome === 'completed') return ['s-ok', '完成'];
  if (outcome === 'running') return ['s-run', '执行中'];
  if (outcome === 'review_requested') return ['s-warn', '待审'];
  if (['rate_limited', 'blocked', 'reclaimed', 'scheduled'].indexOf(outcome) >= 0) return ['s-warn', outcome];
  return ['s-bad', outcome || '失败'];
}

/* 轻干预：只给「复制命令 / 打开链接」按钮，不在页面上直接跑任何命令。
 * board 由调用方给（D.board || st.board || 'default'），这里只做字符白名单清洗。 */
export function lightSectionHtml(n, { connMode, board }) {
  const safe = String(board || 'default').replace(/[^A-Za-z0-9._-]/g, '');
  const bid = safe || 'default';
  const cmds = [
    { label: '查看任务', cmd: 'hermes kanban --board ' + bid + ' show ' + n.id },
    { label: '跟随日志', cmd: 'hermes kanban --board ' + bid + ' tail ' + n.id }
  ];
  if (n.status === 'running' || n.orphan) cmds.push({ label: '解除占用', cmd: 'hermes kanban --board ' + bid + ' reclaim ' + n.id });
  let h = '<div class="sec lightsec"><h4>轻干预 <em>只复制命令 / 打开链接，不自动执行</em></h4><div class="lcmds">' +
    cmds.map(c => '<button class="lbtn" data-cmd="' + esc(c.cmd) + '" title="' + esc(c.cmd) + '">复制 · ' + esc(c.label) + '</button>').join('') +
    '</div><div class="llinks">';
  if (connMode === 'local' && n.workspace) h += '<button class="lbtn link" data-open="' + esc(fileUrl(n.workspace)) + '" title="' + esc(n.workspace) + '">打开工作区</button>';
  h += '<button class="lbtn link" data-open="https://hermes-agent.nousresearch.com/docs">Hermes 文档</button></div></div>';
  return h;
}

/* 依赖关系区块：阻塞/僵死先给「卡点」原因，否则有未完成上游就报「等待上游」；再加上下游 chip 行 */
export function depSectionHtml(n, { edges, nm, rel, statusLabel }) {
  const ins = [], outs = [];
  for (const e of (edges || [])) {
    if (e.target === n.id) { const x = nm.get(e.source); if (x) ins.push(x); }
    if (e.source === n.id) { const x = nm.get(e.target); if (x) outs.push(x); }
  }
  const pending = ins.filter(x => x.status !== 'done' && x.status !== 'archived');
  let h = '';
  if (n.orphan || n.status === 'blocked') {
    const bad = (n.events || []).filter(e => e && (e.tone === 'bad' || /block|gave_up|crash|fail|timeout|lost|reclaim/i.test(e.kind || '')));
    const ev = bad.length ? bad[bad.length - 1] : null;
    const reason = ev ? ((ev.label || ev.kind || '阻塞') + (ev.detail ? '：' + ev.detail : '')) : (n.orphan ? '任务仍显示执行中，但当前 run 已结束（僵尸认领）' : '等待处理');
    const ts = ev ? ev.ts : (n.startedAt || n.createdAt);
    h += '<div class="sec"><h4>卡点</h4><div class="quote" style="border-left-color:var(--st-blocked)">' + esc(reason) +
      (ts ? ' <span style="color:var(--text-3);font-size:11px">· ' + rel(ts) + '</span>' : '') + '</div></div>';
  } else if (pending.length) {
    h += '<div class="sec"><h4>等待上游</h4><div class="quote" style="border-left-color:var(--st-running)">还有 ' + pending.length +
      ' 个上游任务未完成：' + pending.map(x => esc(x.id)).join('、') + '</div></div>';
  }
  if (ins.length || outs.length) {
    h += '<div class="sec"><h4>依赖关系</h4>';
    if (ins.length) h += depRowHtml('上游', ins, { statusLabel });
    if (outs.length) h += depRowHtml('下游', outs, { statusLabel });
    h += '</div>';
  }
  return h;
}

function depRowHtml(label, arr, { statusLabel }) {
  return '<div class="deprow"><label>' + label + ' <b>' + arr.length + '</b></label><div class="deps">' + arr.map(x =>
    '<button class="depchip" data-dep="' + esc(x.id) + '" style="--dc:var(--st-' + esc(statusCssKey(x.orphan ? 'archived' : x.status)) + ')" title="' + esc(x.title) + '">' +
    '<i></i><b>' + (label === '上游' ? '↑ ' : '↓ ') + esc(x.id) + '</b><span>' + esc(statusLabel(x)) + '</span></button>'
  ).join('') + '</div></div>';
}

/* 命令页签：worker 会话的工具调用 / 工作说明，倒序；工具调用带耗时与输出尾巴（已转义） */
export function tabCommandsHtml(act, { abs, itemDur }) {
  const items = act.items.slice().reverse();
  /* act.db 来自后端会话元数据，插入 innerHTML 前必须转义（防数据库路径里的标签注入） */
  const dbDir = String(act.db || '').split('/').slice(-3, -1).join('/');
  let h = '<div style="font-size:11px;color:var(--text-3);margin-bottom:8px">run #' + esc(act.runId) + ' · 来自 worker 会话（' + esc(dbDir) + '/state.db）· 倒序 · 实时刷新</div>';
  h += items.map(it => {
    if (it.kind === 'note') {
      return '<div class="cmd note"><div class="crow"><span class="cic">❝</span><span class="csum">工作说明</span><span class="cdur">' + abs(it.ts) + '</span></div><div class="ntext">' + esc(it.full || it.text) + '</div></div>';
    }
    const ic = it.status === 'ok' ? '✓' : (it.status === 'failed' ? '✕' : '<span class="spin"></span>');
    let tail = '';
    if (it.info && it.info.tail) tail = '<pre>' + esc(it.info.tail) + '</pre>';
    else if (it.tool === 'patch' && it.info && (it.info.added || it.info.removed)) {
      tail = '<div class="cfold" style="padding-left:21px;display:block;margin-top:3px"><span class="add" style="color:var(--ac-ok-ink)">+' + it.info.added + '</span> <span class="rem" style="color:var(--ac-fail-ink)">−' + it.info.removed + '</span> <span style="color:var(--text-3)">行</span></div>';
    }
    return '<div class="cmd ' + esc(it.status) + '"><div class="crow"><span class="cic">' + ic + '</span><span class="csum' + (it.kind === 'tool' ? ' mono' : '') + '">' + esc(it.summary || it.tool) + '</span>' +
      (it.dur != null ? '<span class="cdur">' + itemDur(it.dur) + '</span>' : '') + '</div>' + tail + '</div>';
  }).join('');
  return h;
}

/* Runs 页签：倒序列出每次 run 的结局、耗时、总结与报错行 */
export function tabRunsHtml(n, { nowS, abs, fmtDur, fmtClock }) {
  if (!n.runs.length) return '<div class="empty">这个任务还没有 run 记录</div>';
  const now = nowS();
  return n.runs.slice().reverse().map(r => {
    const [cls, lab] = spillCls(r.outcome || r.status);
    const dur = (r.startedAt && r.endedAt) ? fmtDur(r.endedAt - r.startedAt) : (r.startedAt ? '已运行 ' + fmtClock(now - r.startedAt) : '');
    return '<div class="runlog"><div class="rrow"><span class="roid">#' + r.id + '</span><span class="spill ' + cls + '"><i></i>' + esc(lab) + '</span><span class="rdur">' + esc(dur) + '</span></div>' +
      (r.summary ? '<div class="rsum">' + esc(r.summary) + '</div>' : '') +
      (r.error ? '<div class="rsum err">' + esc(r.error) + '</div>' : '') +
      '<div class="rtime">' + (r.startedAt ? abs(r.startedAt) : '') + (r.endedAt ? (' → ' + abs(r.endedAt)) : '') + '</div></div>';
  }).join('');
}

/* 事件单行（事件页签分批铺 DOM 时用） */
export function evRowHtml(e, { abs, rel }) {
  return '<div class="ev t-' + e.tone + '"><span class="edot"></span><span><span class="elab">' + esc(e.label) + '</span>' +
    (e.detail ? '<span class="edet">' + esc(e.detail) + '</span>' : '') + (e.runId ? '<span class="edet">run #' + e.runId + '</span>' : '') + '</span>' +
    '<span class="ets" title="' + abs(e.ts) + '">' + rel(e.ts) + '</span></div>';
}
