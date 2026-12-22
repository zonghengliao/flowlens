// 踩坑条目草稿（纯函数）：把失败指纹聚类里的高频组写成可编辑 Markdown 草稿。
// 只生成文本，不写库、不落盘；保存由用户确认后走既有导出命令。

function fmtTime(ms) {
  if (!ms) return '';
  try { return new Date(Number(ms)).toLocaleString('zh-CN', { hour12: false }); } catch (_) { return String(ms); }
}

function cleanName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'pitfall';
}

export function pitfallFileName(sig) {
  return '踩坑草稿-' + cleanName(sig) + '.md';
}

/** 确定性模板：不依赖模型，离线也能落到一份结构完整的草稿。 */
export function buildPitfallTemplate(group, now = Date.now()) {
  const g = group || {};
  const tasks = (g.tasks || []).slice(0, 8);
  const outcomes = g.outcomes && typeof g.outcomes === 'object'
    ? Object.entries(g.outcomes).map(([k, v]) => k + '×' + v).join('、') : '';
  const lines = [
    '# 踩坑条目草稿（请人工核对后保存）',
    '',
    '- 指纹：`' + String(g.sig || '') + '`',
    '- 出现次数：' + (g.count || 0) + ' 次' + (outcomes ? '（结果：' + outcomes + '）' : ''),
    '- 首次 / 最近：' + (fmtTime(g.firstSeen) || '—') + ' / ' + (fmtTime(g.lastSeen) || '—'),
    '- 涉及任务：' + (tasks.length ? tasks.map(t => t.taskId + (t.assignee ? '(' + t.assignee + ')' : '')).join('、') : '—'),
    '- 归一化样本：`' + String(g.normalized || '') + '`',
    '- 原始样例：',
    '```',
    String(g.sample || '（无样例）').slice(0, 1200),
    '```',
    '',
    '## 现象',
    '（描述报错时看到的现象）',
    '',
    '## 根因',
    '（为什么会触发这条错误）',
    '',
    '## 处理办法',
    '1. ',
    '2. ',
    '',
    '## 验证方式',
    '- 重跑相关任务，确认该指纹不再出现。',
    '',
    '## 草稿信息',
    '- 生成时间：' + fmtTime(now),
    '- 来源：FlowLens 失败指纹聚类（只读）'
  ];
  return lines.join('\n');
}

/** 让本机模型补全「现象/根因/处理办法」的提示词（只含这一组的脱敏样本）。 */
export function buildPitfallPrompt(group, now = Date.now()) {
  const g = group || {};
  const tasks = (g.tasks || []).slice(0, 8).map(t => t.taskId + (t.title ? ' ' + t.title : '') + (t.assignee ? ' @' + t.assignee : ''));
  const base = buildPitfallTemplate(g, now);
  const instructions = [
    '你是一位工程排障助手。下面是一组在运行监控里反复出现的失败日志指纹，请基于给定信息写一条中文 Markdown 踩坑条目。',
    '要求：只依据给出的样本和任务，不要编造未出现的报错、文件或命令；不确定的地方写「待确认」。',
    '结构固定为：# 标题 / ## 现象 / ## 根因（可能的原因，分行列出并标注确定度）/ ## 处理办法（可执行步骤）/ ## 验证方式。',
    '控制在 600 字以内。直接输出 Markdown，不要代码块包裹全文。'
  ].join('\n');
  const data = '\n\n--- 失败指纹数据 ---\n' + base;
  return (instructions + data).slice(0, 3800);
}

/** 从 ai_summary 返回值里取出可放进编辑框的文本（兼容字符串 / {text} / {markdown}）。 */
export function extractDraftText(out) {
  if (typeof out === 'string') return out.trim();
  if (out && typeof out === 'object') {
    for (const k of ['text', 'markdown', 'content', 'result']) {
      if (typeof out[k] === 'string' && out[k].trim()) return out[k].trim();
    }
  }
  return '';
}
