// 操作审计的纯展示层（FlowLens-50）——时间格式化 / 动作中文名 / 行数据 / CSV。
// 数据来自 audit.jsonl（Rust audit.rs 写），字段 {ts, act, target, ok, note}。

export const AUDIT_MAX = 200;

const ACT_LABELS = {
  create_task: '新建任务',
  create_board: '新建看板',
  create_project: '新建项目',
  agent_create: 'AI 建卡',
  task_link: '建父子依赖',
  task_unlink: '删父子依赖',
  notify_send: '外发通知',
  ai_summary: 'AI 摘要',
};
const ACTION_LABELS = {
  approve: '审批通过', reject: '驳回', block: '标记阻塞', unblock: '解除阻塞',
  complete: '完成', cancel: '取消', archive: '归档', reclaim: '回收', priority: '改优先级',
  comment: '评论', assign: '改负责人', reopen: '重开', ready: '置为就绪', start: '开始',
};

/** 毫秒时间戳 → 本地 "MM-DD HH:mm:ss"；无效给 "—"。 */
export function auditTime(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const d = new Date(n);
  const p = (x) => String(x).padStart(2, '0');
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

/** 动作标识 → 中文名（task_action:xxx 展开成「动作 · xxx」）。 */
export function auditActLabel(act) {
  const a = String(act || '');
  if (ACT_LABELS[a]) return ACT_LABELS[a];
  if (a.startsWith('task_action:')) {
    const k = a.slice('task_action:'.length);
    return '任务动作 · ' + (ACTION_LABELS[k] || k || '未知');
  }
  return a || '—';
}

/** 一条审计 → 表格行（字段已清洗成字符串）。 */
export function auditRow(e) {
  return {
    time: auditTime(e && e.ts),
    act: auditActLabel(e && e.act),
    actRaw: String((e && e.act) || ''),
    target: String((e && e.target) || ''),
    ok: !!(e && e.ok),
    result: e && e.ok ? '成功' : '失败',
    note: String((e && e.note) || ''),
  };
}

/** 列表统计一行字：「共 N 条 · 失败 M 条（最多保留 200 条）」。 */
export function auditSummary(list) {
  const arr = Array.isArray(list) ? list : [];
  const bad = arr.filter(e => e && !e.ok).length;
  return '共 ' + arr.length + ' 条' + (bad ? ' · 失败 ' + bad + ' 条' : '') + '（最多保留 ' + AUDIT_MAX + ' 条）';
}

function csvCell(v) {
  const s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
  return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** 审计列表 → CSV 文本（带 BOM 方便 Excel）。 */
export function auditCsv(list) {
  const rows = (Array.isArray(list) ? list : []).map(auditRow);
  const head = ['时间', '动作', '动作标识', '对象', '结果', '摘要'];
  const lines = [head.join(',')];
  for (const r of rows) lines.push([r.time, r.act, r.actRaw, r.target, r.result, r.note].map(csvCell).join(','));
  return '\ufeff' + lines.join('\n') + '\n';
}

/** CSV 文件名：flowlens-audit-YYYYMMDD-HHmmss.csv（按本机时间）。 */
export function auditCsvName(d) {
  const t = d instanceof Date ? d : new Date();
  const p = (x) => String(x).padStart(2, '0');
  return 'flowlens-audit-' + t.getFullYear() + p(t.getMonth() + 1) + p(t.getDate()) + '-' + p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds()) + '.csv';
}
