// 抽屉「工作区」git 现场区块：只读展示后端 git_info（分支 / 短 hash / 最后一笔提交 / 未提交改动）。
// 纯函数模块，便于 node --test 单测；相对时间复用 alerts.js 的 fmtAgo，不另写。
import { fmtAgo } from './alerts.js';

/** 无 workspace 时的文案（不发起 git_info 调用） */
export const GIT_NO_WORKSPACE = '未绑定目录';
/** 加载中占位文案 */
export const GIT_LOADING = '正在读取工作区 git 信息…';
/** 不是 git 仓库 / 读取失败时的主文案 */
export const GIT_NOT_REPO = '不在 git 工作区';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/** 非负整数归一化：非法 / 负数 / NaN 一律记 0。 */
function nonNegInt(v) {
  const n = Number(v);
  if (!isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/** 把后端 git_info（camelCase）归一化成稳定结构；非对象输入返回 null。 */
export function normGitInfo(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return {
    ok: !!raw.ok,
    branch: String(raw.branch == null ? '' : raw.branch).trim(),
    head: String(raw.head == null ? '' : raw.head).trim(),
    subject: String(raw.subject == null ? '' : raw.subject).trim(),
    dirty: nonNegInt(raw.dirty),
    insertions: nonNegInt(raw.insertions),
    deletions: nonNegInt(raw.deletions),
    lastAt: nonNegInt(raw.lastAt),
    err: String(raw.err == null ? '' : raw.err).trim()
  };
}

/**
 * 生成「工作区」区块内容 HTML（不含外层标题）。
 * @param {object|null} info 后端 git_info 返回值；state 为 loading / no_workspace / error 时为 null
 * @param {{state?: 'loading'|'no_workspace'|'error'|'ready', err?: string, now?: number}} opts
 *   now 为毫秒时间戳（用于相对时间），缺省取 Date.now()
 */
export function gitSectionHtml(info, opts) {
  const o = opts || {};
  const state = o.state || 'ready';
  if (state === 'loading') return '<div class="gitnote">' + esc(GIT_LOADING) + '</div>';
  if (state === 'no_workspace') return '<div class="gitnote">' + esc(GIT_NO_WORKSPACE) + '</div>';
  if (state === 'error') {
    const why = String(o.err == null ? '' : o.err).trim();
    return '<div class="gitnote">git 信息读取失败' + (why ? '：' + esc(why) : '') + '</div>';
  }
  const g = normGitInfo(info);
  if (!g || !g.ok) {
    const why = g ? g.err : '';
    return '<div class="gitnote">' + esc(GIT_NOT_REPO) + (why ? '：' + esc(why) : '') + '</div>';
  }
  const now = o.now == null ? Date.now() : o.now;
  let h = '<div class="githead">';
  if (g.branch) h += '<code class="gitbr" title="当前分支">' + esc(g.branch) + '</code>';
  if (g.head) h += '<code class="githash" title="HEAD 短哈希">' + esc(g.head) + '</code>';
  if (g.lastAt) h += '<span class="gitago" title="最后一笔提交时间">' + esc(fmtAgo(g.lastAt * 1000, now)) + '</span>';
  h += '</div>';
  if (g.subject) h += '<div class="gitsub" title="' + esc(g.subject) + '">' + esc(g.subject) + '</div>';
  h += '<div class="gitfoot">' +
    '<span class="gitdirty' + (g.dirty > 0 ? ' on' : '') + '">未提交 ' + g.dirty + ' 个文件</span>' +
    '<span class="gitchg" title="相对 HEAD 的增删行数"><b class="add">+' + g.insertions + '</b> <b class="del">−' + g.deletions + '</b></span>' +
    '</div>';
  return h;
}

/** 是否应发起 git_info 调用（workspace 去空白后非空才调用）。 */
export function hasWorkspace(ws) {
  return String(ws == null ? '' : ws).trim().length > 0;
}

/**
 * 关联提交列表 HTML（FlowLens-41）：按任务编号查到的提交（后端 git_commits 只读）。
 * @param {Array} list  [{hash,subject,at,files,insertions,deletions}]
 * @param {string} taskId
 */
export function commitsHtml(list, taskId) {
  const cs = Array.isArray(list) ? list.filter(c => c && c.hash) : [];
  const tid = String(taskId == null ? '' : taskId).trim();
  if (!cs.length) return '<div class="gitchap">没有匹配 ' + esc(tid || '该任务') + ' 的提交</div>';
  const rows = cs.map(c => {
    const st = (Number(c.files) || 0) ? (' · ' + c.files + ' 文件 <b class="add">+' + (Number(c.insertions) || 0) + '</b> <b class="del">−' + (Number(c.deletions) || 0) + '</b>') : '';
    const ago = c.at ? fmtAgo(Number(c.at) * 1000, Date.now()) : '';
    return '<div class="gcmt"><div class="gc1"><code title="完整哈希">' + esc(c.hash) + '</code><span class="gcsub" title="' + esc(c.subject || '') + '">' + esc(c.subject || '') + '</span></div>' +
      '<div class="gc2">' + esc(ago) + st + '</div></div>';
  }).join('');
  return '<div class="gitchap">关联提交 ' + cs.length + ' 笔（提交说明或正文含 ' + esc(tid) + '）<button class="sbtn" id="gitCmtsToggle">收起</button></div><div class="gccs" id="gitCmts">' + rows + '</div>';
}
