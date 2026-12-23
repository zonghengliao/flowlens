/* 失败指纹（FlowLens-46）HTML 渲染：纯字符串拼接，不碰 DOM / invoke / localStorage，可被 node --test 直接 import。
 * 聚类结果来自后端 failure_signatures（只读）；事件绑定与「聚焦 / 复制 / 踩坑草稿」动作留在 main.js。 */
import { sigSummary, sigOutcomeLabel, sigAgo } from './errorsig.js';
import { escHtml as esc } from './inbox-view.js';

/** 不可用时给一句人话；可用时返回 ''。 */
export function failsigEmptyHint({ tauri = false, mode = '' } = {}) {
  if (!tauri) return '失败指纹需要本机 Hermes 看板（当前在浏览器预览里）';
  if (mode === 'remote') return '失败指纹只在本机模式可用（远程模式只读看板概览）';
  return '';
}

/** 指纹清单（最多 8 组，每组给样例、涉及任务 chips 与三个动作按钮）。opts.now 传毫秒时间戳便于单测。 */
export function failsigInnerHtml(result, opts = {}) {
  const hint = failsigEmptyHint(opts);
  if (hint) return '<div class="iempty">' + esc(hint) + '</div>';
  const R = result;
  if (!R) return '<div class="iempty">正在聚类…</div>';
  if (R.err) return '<div class="iempty">' + esc(R.err) + '</div>';
  const gs = R.groups || [];
  if (!gs.length) return '<div class="iempty">暂无失败指纹（失败 run ' + (R.totalRuns || 0) + ' 条）</div>';
  const now = opts.now == null ? Date.now() : Number(opts.now);
  const nowS = Math.floor(now / 1000);
  let h = '<div class="fsmeta">' + esc(sigSummary(R)) + (R.unparsed ? ' · ' + R.unparsed + ' 条没找到错误行' : '') + '</div>';
  gs.slice(0, 8).forEach(g => {
    const chips = (g.tasks || []).slice(0, 8).map(t => '<button class="fchip" data-fjump="' + esc(t.taskId) + '" title="' + esc(t.title || t.taskId) + '">' + esc(t.taskId) + '</button>').join('');
    h += '<div class="fsrow" data-fsig="' + esc(g.sig) + '">' +
      '<div class="fshead"><span class="fsig">' + esc(g.sig) + '</span><span class="fscnt">×' + g.count + '</span>' +
      '<span class="fsout">' + esc(sigOutcomeLabel(g.outcomes)) + '</span><span class="fstime">最近 ' + esc(sigAgo(Math.max(0, nowS - (g.lastSeen || 0)))) + '</span></div>' +
      '<div class="fssample" title="' + esc(g.sample) + '">' + esc(g.sample) + '</div>' +
      '<div class="fsacts"><button class="sbtn fsgo" data-ffocus="' + esc(g.sig) + '">聚焦这组任务</button>' +
      '<button class="sbtn" data-fcopy="' + esc(g.sig) + '">复制给 AI</button>' +
      '<button class="sbtn" data-fpit="' + esc(g.sig) + '" title="按这组指纹生成可编辑的踩坑条目草稿（不自动保存）">生成踩坑草稿</button>' +
      '<span class="fschips">' + chips + ((g.tasks || []).length > 8 ? '<span class="fsmore">等 ' + g.tasks.length + ' 个</span>' : '') + '</span></div></div>';
  });
  return h;
}

/** 体检面板里的一整块（标题 + 复制 Top5 / 重新聚类按钮 + #fsBox 容器）。 */
export function failsigSectionHtml(result, opts = {}) {
  const hint = failsigEmptyHint(opts);
  if (hint) return '';
  return '<div class="isec fssec"><h4>失败指纹 <em>同错归并 · 点指纹聚焦看板</em>' +
    '<button class="sbtn" id="fsCopyAll" title="复制前 5 类指纹 + 样例 + 涉及任务给 AI 诊断">复制 Top5</button>' +
    '<button class="sbtn" id="fsRefresh" title="重新扫描失败 run">重新聚类</button></h4>' +
    '<div id="fsBox">' + failsigInnerHtml(result, opts) + '</div></div>';
}
