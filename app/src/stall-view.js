/* 卡死雷达 HTML 渲染（FlowLens-44）：纯字符串拼接，不碰 DOM / invoke / localStorage，可被 node --test 直接 import。
 * 数据来自后端 stall_scan（只读）；元素绑定、轮询调度与弹窗动作留在 main.js。 */
import { stallSummary, stallTone, stallLevelLabel, stallMeta, stallRecoverCmd, fmtAge } from './stall.js';
import { escHtml as esc } from './inbox-view.js';

/** 不可用时给一句人话（本机 / 远程）；可用且已有数据时返回 ''。 */
export function stallEmptyHint({ tauri = false, mode = '', data = null } = {}) {
  if (!tauri || mode === 'remote') return '<div class="iempty">卡死雷达只在本机模式可用</div>';
  if (!data) return '<div class="iempty">正在扫描…</div>';
  return '';
}

/** 摘要行：pill + 执行中数量 + 当前阈值（自适应 / 固定）。 */
export function stallHeadHtml(data) {
  const S = stallSummary(data);
  const slow = Math.round(((data && data.slowSecs) || 0) / 60);
  const st = Math.round(((data && data.stallSecs) || 0) / 60);
  const ad = !!(data && data.adaptive);
  const thr = ad
    ? '自适应阈值（按负责人历史 P90，样本不足回默认 ' + slow + '/' + st + ' 分）'
    : '阈值 偏慢 ≥' + slow + ' 分 / 卡死 ≥' + st + ' 分';
  const pill = S.stalled ? '疑似卡死 ' + S.stalled : (S.slow ? '偏慢 ' + S.slow : '全部正常');
  return '<div class="stallhead"><span class="stpill ' + S.level + '">' + esc(pill) + '</span>' +
    '<span>执行中 ' + S.total + ' 个 · ' + thr +
    (S.attention ? ' · 正常 ' + (S.total - S.attention) + ' 个' : '') + '</span></div>';
}

/** 体检面板里的精简清单（最多 6 条，其余提示去弹窗看全部）。 */
export function stallInnerHtml(data, opts = {}) {
  const e = stallEmptyHint({ ...opts, data }); if (e) return e;
  const S = stallSummary(data);
  let h = stallHeadHtml(data);
  if (!S.total) return h + '<div class="iempty">当前没有执行中的任务</div>';
  if (!S.attention) return h + '<div class="iempty">' + S.total + ' 个执行中任务心跳正常 ✓</div>';
  h += S.items.filter(x => stallTone(x.level) !== 'ok').slice(0, 6).map(x =>
    '<button class="irow" data-jump="' + esc(x.taskId) + '" title="' + esc(x.reason || '') + '"><span class="idot" style="--ic:var(--st-' + (stallTone(x.level) === 'bad' ? 'blocked' : 'running') + ')"></span><span class="iid">' + esc(x.taskId) + '</span><span class="ititle">' + esc(x.title || '（无标题）') + '</span><span class="ierr">' + esc(stallLevelLabel(x.level) + '：' + (x.reason || '')) + '</span><span class="imeta">' + esc('空闲 ' + fmtAge(x.idleSecs)) + '</span></button>').join('');
  if (S.attention > 6) h += '<div class="iempty">另有 ' + (S.attention - 6) + ' 个，点右上「打开雷达」看全部</div>';
  return h;
}

/** 弹窗里的一行：级别标签 + 任务号/标题/元信息/原因 + 操作按钮（恢复命令只复制不执行）。 */
export function stallRowHtml(it, board = '') {
  const tone = stallTone(it.level);
  const cmd = stallRecoverCmd(board, it);
  let h = '<div class="strow ' + tone + '"><span class="sttag">' + esc(stallLevelLabel(it.level)) + '</span><div class="stmain">';
  h += '<div class="stid">' + esc(it.taskId) + '</div><div class="sttitle" title="' + esc(it.title || '') + '">' + esc(it.title || '（无标题）') + '</div>';
  h += '<div class="stmeta">' + esc(stallMeta(it)) + '</div>';
  if (it.reason) h += '<div class="stwhy">' + esc(it.reason) + '</div>';
  h += '<div class="stacts"><button class="btn" data-sact="logs" data-id="' + esc(it.taskId) + '">看日志</button>' +
    '<button class="btn" data-sact="diag" data-id="' + esc(it.taskId) + '">AI 诊断</button>' +
    (cmd ? '<button class="btn" data-sact="cmd" data-id="' + esc(it.taskId) + '" title="只复制到剪贴板，不会自动执行">复制恢复命令</button>' : '') +
    '</div></div></div>';
  return h;
}

/** 弹窗完整清单：全部需要注意的任务 + 判定依据说明。 */
export function stallModalInnerHtml(data, opts = {}) {
  const e = stallEmptyHint({ ...opts, data }); if (e) return e;
  const S = stallSummary(data);
  let h = stallHeadHtml(data);
  if (!S.total) return h + '<div class="iempty">当前没有执行中的任务</div>';
  const att = S.items.filter(x => stallTone(x.level) !== 'ok');
  if (!att.length) return h + '<div class="iempty">' + S.total + ' 个执行中任务心跳正常，日志也在写 ✓</div>';
  h += att.map(it => stallRowHtml(it, opts.board || '')).join('');
  h += '<div class="stallnote">判定依据：最近事件/心跳时间、日志文件最后写入时间、worker pid 是否存活、当前 run 是否已结束（孤儿）。命令只复制不执行；看日志 / AI 诊断会打开任务抽屉。</div>';
  return h;
}
