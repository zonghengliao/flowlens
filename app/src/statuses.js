// 状态字典单一源（复评 P1-1 / P2-4）：所有模块的中文名、图标、顺序、终态判定都从这里取。
// 以前 main.js / allboards.js / brief.js / dashboard.js / export.js / replay.js / tables.js /
// task-actions.js / aibrief.js 各写一份，漏了 cancelled 才靠测试兜。新增/改名只改这个文件。

export const STATUS_KEYS = Object.freeze([
  'triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'cancelled', 'archived',
]);

export const STATUS_LABEL = Object.freeze({
  triage: '待分诊', todo: '待办', scheduled: '已排期', ready: '就绪', running: '执行中',
  blocked: '阻塞', review: '待审', done: '已完成', cancelled: '已取消', archived: '已归档',
});

export const STATUS_ICON = Object.freeze({
  triage: '◇', todo: '○', scheduled: '◔', ready: '▶', running: '●',
  blocked: '⊘', review: '◎', done: '✓', cancelled: '✕', archived: '⊟',
});

/* 终态：不再推进的状态（看板/预测/排期都按这一组判定，别各写一串 !==）。 */
export const TERMINAL_STATUS = Object.freeze(['done', 'cancelled', 'archived']);

export function statusLabel(s) {
  return STATUS_LABEL[s] || String(s == null ? '' : s);
}

export function isTerminal(s) {
  return TERMINAL_STATUS.includes(s);
}

/** 状态名拼进 CSS 变量 / 类名前先收紧为安全键：正常状态原样，其它字符回落 unknown（防样式注入）。 */
export function statusCssKey(s) {
  const k = String(s == null ? '' : s).trim();
  return /^[A-Za-z0-9_-]+$/.test(k) ? k : 'unknown';
}

/* ---- 各视图展示顺序（集中在此，避免漂移） ---- */

// 跨看板总览：先看「正在发生的事」，再看待办与已完成
export const BOARD_STATUS_ORDER = Object.freeze([
  'running', 'blocked', 'todo', 'ready', 'review', 'done', 'cancelled', 'archived', 'triage', 'scheduled',
]);

// 指挥中心首页
export const DASH_ORDER = Object.freeze([
  'done', 'cancelled', 'running', 'review', 'blocked', 'scheduled', 'ready', 'todo', 'triage', 'archived',
]);

// 文字简报
export const BRIEF_STATUS_ORDER = Object.freeze([
  'blocked', 'running', 'review', 'ready', 'scheduled', 'todo', 'triage', 'done', 'cancelled',
]);

// Markdown / HTML 报告
export const REPORT_STATUS_ORDER = Object.freeze([
  'running', 'blocked', 'review', 'ready', 'todo', 'scheduled', 'triage', 'done', 'cancelled',
]);

// 排期推演（回放）
export const REPLAY_STATUS_ORDER = Object.freeze([
  'running', 'blocked', 'ready', 'todo', 'review', 'done', 'cancelled', 'archived',
]);

// 表格视图（只列常用状态）
export const TABLE_STATUS_ORDER = Object.freeze([
  'running', 'blocked', 'ready', 'todo', 'done', 'cancelled', 'archived',
]);

// 搜索操作符 status: 可取的值
export const SEARCH_STATUS = Object.freeze([
  'running', 'blocked', 'ready', 'todo', 'done', 'cancelled', 'scheduled', 'archived',
]);

// AI 周报的状态计数展示顺序
export const AIBRIEF_STATUS_ORDER = Object.freeze([
  'done', 'running', 'blocked', 'review', 'ready', 'todo', 'scheduled', 'triage', 'cancelled',
]);
