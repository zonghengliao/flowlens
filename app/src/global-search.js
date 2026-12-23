/* 全局搜索纯函数：模式判定 / 结果归一化 / 文案。DOM 与 invoke 留在 main.js，便于单测。 */

export function globalSearchNative(env) {
  const e = env || {};
  const btn = e.remoteBtn;
  const remoteBtn = !!(btn && btn.classList && btn.classList.contains('remote'));
  return !!(e.isTauri && e.mode !== 'remote' && !remoteBtn);
}

export function globalSearchSubtitle(native) {
  return native
    ? '全部看板 · 含归档任务 · 匹配标题 / 编号 / 责任人 / 正文 / 评论 / 事件 / 运行记录'
    : '当前看板内所有项目 · 匹配标题 / 编号 / 责任人（远程模式不含归档）';
}

export function nativeHitRow(h) {
  const x = h || {};
  const archived = !!x.archived || x.status === 'archived';
  return {
    board: x.board || '',
    project: x.project || '',
    projectName: x.projectName || x.project || '未归属项目',
    archived,
    matchedIn: Array.isArray(x.matchedIn) ? x.matchedIn : [],
    snippet: x.snippet || '',
    node: {
      id: x.id || '',
      title: x.title || '',
      status: x.status || (archived ? 'archived' : ''),
      assignee: x.assignee || '',
    },
  };
}

export function globalSearchLoadingText(native) {
  return native ? '正在检索全部看板（含归档）…' : '正在读取当前看板的项目任务…';
}

export function globalSearchEmptyText(native, projectCount, indexedCount) {
  return native
    ? '输入关键词搜索全部看板的全部任务（含已归档），匹配标题 / 编号 / 责任人 / 正文 / 评论 / 事件 / 运行记录；最多返回 80 条，编号完全匹配优先，标题与责任人优先于正文。'
    : `输入关键词搜索当前看板 ${Number(projectCount) || 0} 个项目的任务（标题 / 编号 / 责任人 / 评论 / 事件 / 运行记录）。共索引 ${Number(indexedCount) || 0} 个任务。`;
}

export function globalSearchNoMatchText(q, native) {
  return `没有匹配「${q}」的任务${native ? '（已检索全部看板，含归档）' : ''}。`;
}
