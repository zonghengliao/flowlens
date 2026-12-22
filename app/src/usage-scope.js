/* 用量口径纯函数：当前项目 / 当前看板 / 本机全部。 */

export const USAGE_SCOPES = [
  ['project', '当前项目'],
  ['board', '当前看板'],
  ['machine', '本机全部'],
];

export function normalizeUsageScope(v) {
  return USAGE_SCOPES.some(([id]) => id === v) ? v : 'project';
}

export function usageScopeKey(board, project, scope) {
  return (board || '') + '|' + (project || '') + '|' + normalizeUsageScope(scope);
}

export function usageScopeNote(scope, ctx) {
  const c = ctx || {};
  const sc = normalizeUsageScope(scope);
  const sessions = c.sessionsText != null ? String(c.sessionsText) : String(Number(c.sessions) || 0);
  if (sc === 'machine') {
    const extra = `（${Number(c.attributed) || 0} 个归属看板任务 · ${Number(c.unattributed) || 0} 个未归属）`;
    return `口径：本机全部 profile · ${sessions} 个会话${c.unattributed != null ? extra : ''} · 按会话 started_at 归日`;
  }
  if (sc === 'board') {
    return `口径：当前看板 ${c.board || ''} 的已归属会话 · ${sessions} 个会话 · 按会话 started_at 归日`;
  }
  return `口径：当前项目 ${c.project || ''} 的已归属会话 · ${sessions} 个会话 · 按会话 started_at 归日`;
}

export function cacheWriteText(total, reported, fmt) {
  const n = Number(total) || 0;
  if (n > 0 || reported) return fmt(n);
  return '未上报（提供方未返回）';
}

export function usageErrText(err) {
  if (err === 'remote') return '远程模式暂不支持按天模型用量统计；切回本机可查看。';
  if (err === 'local') return '浏览器预览没有本机用量数据；桌面本机模式可查看。';
  return '每日 tokens 读取失败：' + err;
}
