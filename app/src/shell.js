// 外壳导航（阶段 1）：页面注册表、路由归一化、侧栏偏好。纯函数，无 DOM / 无 Tauri。

export const PAGE_IDS = ['command', 'tasks', 'agents', 'inbox', 'insights', 'activity', 'settings'];

export const PAGE_LABELS = {
  command: '指挥中心',
  tasks: '任务',
  agents: 'Agent',
  inbox: '待我处理',
  insights: '洞察',
  activity: '动态',
  settings: '设置'
};

export const PAGE_HINTS = {
  command: '当前项目与运行态势总览',
  tasks: '流程图 / 时间线 / 表格',
  agents: 'Agent 架构与活动会话',
  inbox: '待审与阻塞任务',
  insights: '项目体检 · 趋势 · 费用 · 指纹',
  activity: '动态与提醒历史',
  settings: '连接 · Harness · 通知 · 简报 · 界面 · 审计 · 高级'
};

const SETTINGS_TABS = ['conn', 'harness', 'notify', 'brief', 'ui', 'audit', 'advanced'];

/** 页面 id 归一化；非法值回落到指挥中心（独立窗口一律落任务页）。 */
export function normalizePage(page, opts = {}) {
  if (opts.detached) return 'tasks';
  return PAGE_IDS.includes(page) ? page : 'command';
}

/** 快捷键语义保留：返回要去的页面；任务页专属键返回 null。 */
export function pageForKey(key) {
  const k = String(key || '');
  if (k === 'a' || k === 'A' || k === 'l' || k === 'L') return 'agents';
  if (k === 'i' || k === 'I') return 'insights';
  if (k === 'n' || k === 'N') return 'activity';
  if (k === 'o' || k === 'O') return 'command';
  if (k === 'w' || k === 'W' || k === 'r' || k === 'R') return 'tasks';
  return null;
}

/** 侧栏初始状态：显式偏好优先；没存过时窄窗口自动收起。 */
export function initialSidebarCollapsed(saved, width) {
  if (saved === '1') return true;
  if (saved === '0') return false;
  return Number(width) > 0 && Number(width) < 1280;
}

/** 页面标题（顶栏 / 文档标题用）。 */
export function pageTitle(page, projectName) {
  const label = PAGE_LABELS[page] || PAGE_LABELS.command;
  return projectName ? 'FlowLens · ' + projectName + ' · ' + label : 'FlowLens · ' + label;
}

/** 设置页签归一化（含新增的高级页签）。 */
export function normalizeSettingsTab(tab) {
  return SETTINGS_TABS.includes(tab) ? tab : 'conn';
}

export { SETTINGS_TABS };
