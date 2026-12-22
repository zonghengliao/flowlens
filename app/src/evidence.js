// 验收证据包（纯函数）：把一张任务卡的「要求 + 交付结果 + 提交 + 事件 + 日志 + 走查结论」
// 聚成一份可导出 Markdown 的只读报告。不写库、不调用模型、不自动下结论。
// 缺失的段落明确写「未取得」，不编造。

function fmtTime(ms) {
  if (!ms) return '';
  const n = Number(ms);
  try { return new Date(n > 1e11 ? n : n * 1000).toLocaleString('zh-CN', { hour12: false }); } catch (_) { return String(ms); }
}

function block(text, max) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return '（空）';
  return t.length > max ? t.slice(0, max) + '\n…（已截断，原长 ' + t.length + ' 字符）' : t;
}

function line(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

/** @param {{task:object, board?:string, project?:string, body?:string, bodyErr?:string, events?:Array, logText?:string, logErr?:string, commits?:Array, gitErr?:string, remote?:boolean, generatedAt?:number}} o */
export function buildEvidenceReport(o) {
  const o2 = o || {};
  const t = o2.task || {};
  const now = o2.generatedAt || Date.now();
  const body = o2.body != null && String(o2.body).trim() ? String(o2.body) : (t.body || '');
  const events = (o2.events || t.events || []).slice(0, 30);
  const commits = o2.commits || [];
  const lines = [];
  lines.push('# 验收证据包 · ' + (t.id || '未知任务'));
  lines.push('');
  lines.push('- 任务：' + line(t.title || '（无标题）'));
  lines.push('- 看板 / 项目：' + [o2.board || '', o2.project || ''].filter(Boolean).join(' / '));
  lines.push('- 状态：' + (t.status || '—') + ' · 负责人：' + (t.assignee || '—') + ' · 优先级：' + (t.priority || '—'));
  lines.push('- 创建 / 开始 / 完成：' + [fmtTime(t.createdAt), fmtTime(t.startedAt), fmtTime(t.completedAt)].map(x => x || '—').join(' / '));
  lines.push('- 运行次数 / 失败次数：' + (t.runCount != null ? t.runCount : (t.runs || []).length) + ' / ' + (t.failures != null ? t.failures : '—'));
  if (o2.remote) lines.push('- 说明：远程只读模式，完整正文与本地日志/提交不可取得，以下为流程快照。');
  lines.push('- 生成时间：' + fmtTime(now));
  lines.push('');

  lines.push('## 1. 任务要求（正文）');
  lines.push('');
  if (o2.bodyErr) lines.push('> 完整正文读取失败：' + line(o2.bodyErr) + '（以下为列表快照，可能被截断）');
  lines.push(block(body, 8000));
  lines.push('');

  lines.push('## 2. 最新结果 / 交付说明');
  lines.push('');
  const result = t.result || t.summary || '';
  lines.push(block(result || '（任务未填写结果或摘要）', 4000));
  lines.push('');

  lines.push('## 3. 关联提交与改动统计');
  lines.push('');
  if (o2.gitErr) lines.push('> 读取提交失败：' + line(o2.gitErr));
  if (!commits.length) {
    lines.push(o2.remote ? '（远程模式不可读取工作区提交）' : (t.workspace ? '（未找到与该任务关联的提交）' : '（任务未绑定工作区，无关联提交）'));
  } else {
    for (const c of commits) {
      const files = c.files != null ? c.files : (Array.isArray(c.fileList) ? c.fileList.length : '—');
      lines.push('- `' + String(c.hash || c.sha || '').slice(0, 10) + '` ' + line(c.subject || c.message || '') +
        ' ｜ +' + (c.insertions != null ? c.insertions : '?') + ' / -' + (c.deletions != null ? c.deletions : '?') +
        ' ｜ ' + files + ' 个文件' + (c.at ? ' ｜ ' + fmtTime(c.at) : ''));
    }
  }
  lines.push('');

  lines.push('## 4. 关键事件');
  lines.push('');
  if (!events.length) lines.push('（没有事件记录）');
  else for (const e of events) {
    lines.push('- ' + (fmtTime(e.ts) || '—') + ' ｜ ' + (e.kind || '') + (e.label ? ' · ' + line(e.label) : '') + (e.detail ? '：' + line(e.detail) : ''));
  }
  lines.push('');

  lines.push('## 5. 运行日志尾部');
  lines.push('');
  if (o2.logErr) lines.push('> ' + line(o2.logErr));
  const logText = String(o2.logText || '');
  if (logText.trim()) {
    lines.push('```');
    lines.push(logText.trim().slice(-4000));
    lines.push('```');
  } else {
    lines.push('（没有可读取的日志）');
  }
  lines.push('');

  lines.push('## 6. 单测 / 界面走查结论');
  lines.push('');
  lines.push('（自填：本次交付运行了哪些单测、界面走查或人工验收？结果如何？）');
  lines.push('- 单测：');
  lines.push('- 界面走查：');
  lines.push('- 未覆盖 / 已知偏差：');
  lines.push('');
  return lines.join('\n');
}

/** 把报告转成可读的 HTML 预览（保留等宽与换行）。 */
export function evidencePreviewHtml(report) {
  return '<pre class="evpreview">' + String(report || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) + '</pre>';
}
