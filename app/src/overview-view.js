// 任务抽屉「概览」页签 + 用量块 + AI 诊断条（复评 P2-4 继续拆 main.js）。
// 纯字符串拼接：不碰 DOM / invoke / localStorage / fetch；时间格式、状态名、运行时数据由调用方注入。
import { escHtml as esc } from './inbox-view.js';
import { gitSectionHtml } from './gitinfo.js';

/* 任务用量块：这个任务的 token 与费用（后端 Node.usage 只读汇总；无 usage 时调用方不会渲染） */
export function taskUsageHtml(u, { fmtTokens, fmtCost } = {}) {
  if (!u) return '';
  const model = String(u.model == null ? '' : u.model).trim();
  const shortModel = model.split('/').slice(-1)[0] || model;
  const parts = [
    '输入 ' + fmtTokens(u.inputTokens),
    '输出 ' + fmtTokens(u.outputTokens),
    '缓存读 ' + fmtTokens(u.cacheReadTokens) + ' token'
  ];
  if ((u.cacheWriteTokens || 0) > 0) parts.push('缓存写 ' + fmtTokens(u.cacheWriteTokens));
  if ((u.reasoningTokens || 0) > 0) parts.push('推理 ' + fmtTokens(u.reasoningTokens));
  return '<div class="sec usagesec"><h4>用量' +
    (shortModel ? '<em title="' + esc(model) + '">' + esc(shortModel) + '</em>' : '') + '</h4>' +
    '<div class="usageline">' +
    parts.map(p => '<span>' + esc(p) + '</span>').join('<i>·</i>') +
    '<i>·</i><span>费用 <b>' + fmtCost(u.costUsd, 4) + '</b></span>' +
    '</div></div>';
}

/* 单卡 AI 诊断（本机模式 · 手动触发 · 不落盘） */
export function taskDiagHtml(n, { isTauri = false, curMode = '', diag = null } = {}) {
  if (!isTauri) return '<div class="diagtip">AI 诊断只在桌面应用里可用。</div>';
  if (curMode === 'remote') return '<div class="diagtip">远程模式只读，不发起 AI 诊断。</div>';
  const d = diag || { taskId: null, busy: false, text: '', err: '' };
  const mine = d.taskId === n.id;
  let h = '<div class="diagbar"><button class="btn" id="dDiagGo"' + (mine && d.busy ? ' disabled' : '') + '>' +
    (mine && d.busy ? '诊断中…（本机模型可能需要几十秒）' : (mine && d.text ? '重新诊断' : 'AI 诊断这张卡')) + '</button>' +
    '<span class="diagtip">只读采集任务 / 运行 / 事件 / 日志尾部后交给本机 Hermes 问答，不写入任何文件</span></div>';
  if (mine && d.err) h += '<div class="diagerr">' + esc(d.err) + '</div>';
  if (mine && d.text) h += '<div class="diagout">' + esc(d.text) + '</div>';
  return h;
}

/* 抽屉「概览」页签正文。ctx 由 main.js 传入运行时上下文：
 * now / fmtClock / fmtDur / statusLabel / abs / rel / fmtTokens / fmtCost /
 * isTauri / curMode / diag / act / lightHtml / depHtml。 */
export function overviewHtml(n, ctx = {}) {
  const { now = 0, fmtClock, fmtDur, statusLabel, abs, rel } = ctx;
  const dur = n.status === 'running' && !n.orphan && n.startedAt ? ('已运行 ' + fmtClock(now - n.startedAt)) : (n.startedAt && n.completedAt ? fmtDur(n.completedAt - n.startedAt) : '—');
  let h = '<div class="kv">' +
    '<div><label>状态</label><b>' + esc(statusLabel(n)) + '</b></div>' +
    '<div><label>责任人</label><b>' + esc(n.assignee || '—') + '</b></div>' +
    '<div><label>运行次数</label><b>' + n.runCount + ' 次' + (n.failures ? ' <span style="color:var(--st-blocked-ink)">· 失败 ' + n.failures + '</span>' : '') + '</b></div>' +
    '<div><label>耗时</label><b>' + esc(dur) + '</b></div>' +
    '<div><label>创建</label><b>' + abs(n.createdAt) + '<span style="color:var(--text-3);font-weight:400"> · ' + rel(n.createdAt) + '</span></b></div>' +
    '<div><label>开始</label><b>' + (n.startedAt ? abs(n.startedAt) : '—') + '</b></div>' +
    '<div><label>完成</label><b>' + (n.completedAt ? abs(n.completedAt) : '—') + '</b></div>' +
    '<div><label>当前 run</label><b>' + (n.currentRunId ? ('#' + n.currentRunId) : '—') + '</b></div>' +
    (n.branch ? '<div class="full"><label>分支</label><code>' + esc(n.branch) + '</code></div>' : '') +
    (n.workspace ? '<div class="full"><label>工作区</label><code>' + esc(n.workspace) + '</code></div>' : '') +
    '</div>';
  if (n.usage) h += taskUsageHtml(n.usage, { fmtTokens: ctx.fmtTokens, fmtCost: ctx.fmtCost });
  /* 工作区 git 现场：占位由 loadGitSection 异步填充（见 renderDrawer 末尾）；标题区别于上方「工作区」路径行 */
  h += '<div class="sec gitsec"><h4>工作区 git 现场</h4><div id="dGit">' + gitSectionHtml(null, { state: 'loading' }) + '</div><div id="dCommits" class="gitcommits"></div></div>';
  h += ctx.lightHtml || '';
  h += ctx.depHtml || '';
  h += '<div class="sec diagsec"><h4>AI 诊断</h4><div id="dDiag">' + taskDiagHtml(n, { isTauri: ctx.isTauri, curMode: ctx.curMode, diag: ctx.diag }) + '</div></div>';
  if (n.orphan) h += '<div class="sec"><div class="quote" style="border-left-color:var(--st-blocked)">任务状态仍是 running，但当前 run 已经结束（僵尸 claim）。不显示实时执行流；dispatcher 清理后会恢复。</div></div>';
  if (n.status === 'done' || n.result) {
    h += '<div class="sec"><h4>完成总结</h4><div class="kv">' +
      '<div class="full"><label>验收结论（result）</label><b style="font-weight:500">' + (n.result ? esc(n.result) : '—') + '</b></div>' +
      '<div class="full"><label>最近总结（run summary）</label><b style="font-weight:500">' + (n.summary ? esc(n.summary) : '—') + '</b></div>' +
      (n.completedAt ? '<div><label>完成时间</label><b>' + abs(n.completedAt) + ' · ' + rel(n.completedAt) + '</b></div>' : '') +
      '</div></div>';
  } else if (n.summary) h += '<div class="sec"><h4>最近总结</h4><div class="quote">' + esc(n.summary) + '</div></div>';
  if (n.boundary) h += '<div class="sec"><div class="quote" style="border-left-color:var(--text-3)">该任务属于其它项目（project_id 为空），是因为与项目任务存在父子依赖而被带入本图的边界节点。</div></div>';
  const ACT = ctx.act;
  if (ACT && ACT.taskId === n.id && !n.orphan) {
    const s = ACT.stats;
    h += '<div class="sec"><h4>本次 run 执行统计</h4><div style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<span class="spill s-ok"><i></i>成功 ' + s.ok + '</span>' +
      '<span class="spill s-bad"><i></i>失败 ' + s.failed + '</span>' +
      '<span class="spill s-run"><i></i>进行中 ' + s.running + '</span>' +
      '<span class="spill" style="--c:var(--text-3);--ci:var(--text-2)"><i></i>说明 ' + s.note + '</span></div></div>';
    if (ACT.session) {
      const m = String(ACT.session.model || '');
      const shortModel = m.split('/').slice(-1)[0] || m;
      h += '<div class="sec"><h4>worker 会话</h4><div class="kv">' +
        '<div><label>消息 / 工具调用</label><b>' + ACT.session.messageCount + ' / ' + ACT.session.toolCallCount + '</b></div>' +
        '<div><label>最近活动</label><b>' + esc(rel(ACT.session.lastActivityAt)) + '</b></div>' +
        (shortModel ? '<div class="full"><label>模型</label><code>' + esc(shortModel) + '</code></div>' : '') +
        '<div class="full"><label>当前活动</label><b style="font-weight:500">' + esc(ACT.session.lastActivityDesc || '—') + '</b></div>' +
        '</div></div>';
    }
  }
  if (n.body) h += '<div class="sec"><h4>任务说明</h4><div class="bodytext">' + esc(n.body) + '</div></div>';
  if (n.comments && n.comments.length) {
    h += '<div class="sec"><h4>评论 ' + n.comments.length + '</h4>' + n.comments.slice(-4).reverse().map(c =>
      '<div class="cmt"><div class="avatar">' + esc((c.author || '?').slice(0, 1)) + '</div><div style="min-width:0"><div class="meta"><b>' + esc(c.author) + '</b>' + abs(c.ts) + ' · ' + rel(c.ts) + '</div><div class="txt">' + esc(c.body) + '</div></div></div>').join('') + '</div>';
  }
  return h;
}
