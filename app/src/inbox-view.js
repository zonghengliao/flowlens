/* 收件箱（待我处理）视图的纯逻辑 + HTML 渲染（不碰 DOM / invoke / localStorage，可被 node --test 直接 import）。
 * 数据来自 main.js 的 invoke('inbox_scan')（只读扫全部看板：待审 / 阻塞 / 疑似卡死 / 僵尸认领）。
 * DOM 挂载、写动作表单（走官方 CLI + 二次确认 + 写后回读）留在 main.js；这里只管「筛哪些、怎么画」。 */
import { fmtDur } from './insights.js';

export function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fsDur(ms) { return fmtDur(ms) || '0s'; }

export const IB_KINDS = [
  ['all', '全部'], ['review', '待审'], ['blocked', '阻塞'], ['stalled', '疑似卡死'], ['orphan', '僵尸认领']
];

export function ibKindLabel(k) {
  return { review: '待审', blocked: '阻塞', stalled: '疑似卡死', orphan: '僵尸认领' }[k] || k || '';
}

/** 「已等待 X」文案；since 秒 / 毫秒都吃，now 传进来便于单测。 */
export function ibWaitText(it, now = Date.now()) {
  const s = Number(it && it.since) || 0;
  if (!s) return '';
  const ms = now - (s > 1e11 ? s : s * 1000);
  return ms > 0 ? '已等待 ' + fsDur(ms) : '';
}

/** 范围筛选：'all' = 全部看板；'project' = 当前看板当前项目（project 为空时只留无项目任务，与界面口径一致）。 */
export function ibScopedItems(items, { scope = 'all', board = '', project = '' } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (scope !== 'project') return list.slice();
  return list.filter(i => i.board === board && (project ? (i.project || '') === project : !i.project));
}

export function ibFilterItems(items, kind = 'all') {
  const list = Array.isArray(items) ? items : [];
  return kind === 'all' ? list.slice() : list.filter(i => i.kind === kind);
}

export function ibCounts(items) {
  const counts = { all: 0, review: 0, blocked: 0, stalled: 0, orphan: 0 };
  for (const it of Array.isArray(items) ? items : []) {
    counts.all += 1;
    counts[it.kind] = (counts[it.kind] || 0) + 1;
  }
  return counts;
}

/** 一条收件箱条目。w = 允许写动作（仅本机模式）；activeId = 正在填表单的那条（高亮）。 */
export function ibItemHtml(it, { w = false, activeId = '', now = Date.now() } = {}) {
  const acts = [];
  const id = escHtml(it.id);
  if (w) {
    if (it.kind === 'review') {
      acts.push('<button type="button" class="ibbtn pri" data-ia="complete" data-id="' + id + '">通过</button>');
      acts.push('<button type="button" class="ibbtn" data-ia="request_changes" data-id="' + id + '">打回</button>');
      acts.push('<button type="button" class="ibbtn" data-ia="reassign" data-id="' + id + '">改派</button>');
      acts.push('<button type="button" class="ibbtn" data-ia="comment" data-id="' + id + '">评论</button>');
    } else if (it.kind === 'blocked') {
      acts.push('<button type="button" class="ibbtn pri" data-ia="unblock" data-id="' + id + '">解阻塞</button>');
      acts.push('<button type="button" class="ibbtn" data-ia="reassign" data-id="' + id + '">改派</button>');
    }
  }
  acts.push('<button type="button" class="ibbtn" data-ia="open" data-id="' + id + '">打开 →</button>');
  const meta = [
    it.board + (it.project_name || it.project ? ' / ' + (it.project_name || it.project) : ''),
    it.assignee ? '负责人 ' + it.assignee : '未分配',
    ibWaitText(it, now),
    it.workerPid ? 'pid ' + it.workerPid : ''
  ].filter(Boolean).join(' · ');
  const reason = String(it.reason || '').replace(/\s+/g, ' ').trim();
  return '<div class="inbox-item' + (activeId && activeId === it.id ? ' on' : '') + '" data-row="' + id + '">' +
    '<span class="ibk ' + escHtml(it.kind) + '">' + escHtml(ibKindLabel(it.kind)) + '</span>' +
    '<span class="ibm"><span class="ibt">' + escHtml(it.title || it.id) + '</span>' +
    '<span class="ibs">' + escHtml(it.id + ' · ' + meta) + '</span>' +
    (reason ? '<span class="ibr">' + escHtml(reason) + '</span>' : '') + '</span>' +
    '<span class="ibacts">' + acts.join('') + '</span></div>';
}

/** 只读兜底（远程 / 浏览器预览）里的一条待关注项：来自 dashboard 的 pending。 */
export function ibPendingHtml(p, now = Date.now()) {
  const label = p.kind === 'review' ? '待审' : (p.kind === 'zombie' ? '僵尸认领' : '阻塞');
  const s = Number(p.since) || 0;
  const age = s ? fsDur(Math.max(0, now - (s > 1e11 ? s : s * 1000))) : '';
  return '<button type="button" class="inbox-item" data-inbox="' + escHtml(p.id) + '"><span class="ibk ' + escHtml(p.kind) + '">' + label + '</span>' +
    '<span class="ibm"><span class="ibt">' + escHtml(p.title || p.id) + '</span><span class="ibs">' +
    escHtml(p.id + (p.assignee ? ' · 负责人 ' + p.assignee : '') + (age ? ' · 已等待 ' + age : '')) + '</span></span>' +
    '<span class="ibact">查看任务 →</span></button>';
}
