/* 多窗口（独立窗口）：解析 detached 查询串 / 生成命令参数 / 窗口标题。
   纯函数，不依赖 DOM 与 Tauri，单测见 tests/windows.test.mjs。
   约定：Rust 端 open_board_window 建窗时把 `?board=<看板>&project=<项目id或空>&detached=1`
   拼进 URL；独立窗口只读这份查询串定位看板/项目，不写 fl.v1，避免和主窗口互踩。 */

/** 解析 location.search → { detached, board, project }；`detached` 仅在 detached=1 时为真。 */
export function parseDetached(search) {
  let q;
  try { q = new URLSearchParams(String(search == null ? '' : search)); } catch (e) { q = new URLSearchParams(''); }
  const detached = q.get('detached') === '1';
  return {
    detached,
    board: String(q.get('board') || '').trim(),
    project: String(q.get('project') || '').trim()
  };
}

/** 调 open_board_window 的参数：project 为空表示整个看板（Rust 侧 Option<String> → null）。 */
export function boardWindowPayload(board, project) {
  const b = String(board == null ? '' : board).trim();
  const p = String(project == null ? '' : project).trim();
  return { board: b, project: p ? p : null };
}

/** 独立窗口页面标题：FlowLens · 看板 [· 项目]（独立窗口）。 */
export function detachedTitle(board, projectName) {
  const b = String(board == null ? '' : board).trim() || '未命名看板';
  const p = String(projectName == null ? '' : projectName).trim();
  return 'FlowLens · ' + b + (p ? ' · ' + p : '') + '（独立窗口）';
}

/** 看板/项目菜单「在新窗口打开」的小按钮文案（⧉ 在部分字体下不齐，用统一标题兜底）。 */
export function detachHint(what) {
  const w = String(what == null ? '' : what).trim();
  return w ? '在新窗口打开 ' + w : '在新窗口打开';
}
