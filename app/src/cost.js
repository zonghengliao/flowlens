/* 费用归因（FlowLens-45）纯函数：体检「费用归因」区块的排版/CSV/校验。
 * 数据来自后端只读命令 cost_attr → { at, days, total, byAssignee, byModel, byProject, waste, err }。
 * 单测见 tests/cost.test.mjs。 */

export function fmtUsd(v) {
  const n = Number(v) || 0;
  if (Math.abs(n) < 0.00005) return '$0';
  return '$' + n.toFixed(4);
}

// token 完整数值显示：千分位分隔的完整整数，不做 k / M 缩写；负数与非法输入按 0。
export function fmtTok(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '0';
  return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function costDimRows(report, dim) {
  if (!report) return [];
  const map = { assignee: report.byAssignee, model: report.byModel, project: report.byProject };
  return Array.isArray(map[dim]) ? map[dim] : [];
}

/** 合计/各维是否对得平（各维求和 = 合计）。返回 { ok, sums } */
export function costCheck(report) {
  const t = report && report.total ? report.total : { costUsd: 0, inputTokens: 0, outputTokens: 0, sessions: 0 };
  const sum = rows => rows.reduce((a, r) => a + (Number(r.costUsd) || 0), 0);
  const sums = {
    assignee: sum(report && report.byAssignee || []),
    model: sum(report && report.byModel || []),
    project: sum(report && report.byProject || []),
  };
  const ok = ['assignee', 'model', 'project'].every(k => Math.abs(sums[k] - (Number(t.costUsd) || 0)) < 0.0001);
  return { ok, sums };
}

export function costHeadline(report) {
  if (!report || !report.total) return '暂无费用数据';
  const t = report.total;
  if (!t.sessions) return '近 ' + (report.days || 30) + ' 天没有会话成本记录';
  let s = '近 ' + (report.days || 30) + ' 天合计 ' + fmtUsd(t.costUsd) + ' · ' + t.sessions + ' 个会话 · 入 ' + fmtTok(t.inputTokens) + ' / 出 ' + fmtTok(t.outputTokens) + ' tokens';
  s += ' · ' + (t.tasks || 0) + ' 张卡（完成 ' + (t.doneTasks || 0) + '）';
  if (t.costPerDone != null) s += ' · 每完成一卡 ' + fmtUsd(t.costPerDone);
  return s;
}

export function costDimHint(dim) {
  if (dim === 'assignee') return '谁在烧钱：按负责人汇总，附每完成一卡成本与失败 run';
  if (dim === 'model') return '哪个模型在烧钱：按 sessions.model 汇总';
  if (dim === 'project') return '哪个项目在烧钱：任务未挂项目计入「(未归属项目)」';
  return '';
}

export function wasteEmptyText(report) {
  if (!report) return '暂无数据';
  if (report.err) return report.err;
  return '没有产生成本的未完成任务 ✓';
}

/** 导出 CSV：四段（合计 / 按负责人 / 按模型 / 按项目）+ 无效开销 Top 10。 */
export function costCsv(report) {
  const q = v => {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const num = (v, d) => (v == null || !isFinite(Number(v)) ? '' : (d ? Number(v).toFixed(d) : String(v)));
  const head = ['维度', '名称', '成本USD', '输入tokens', '输出tokens', '会话数', '任务数', '完成任务', '每完成卡成本', '失败run'];
  const lines = [head.join(',')];
  const rowOf = (dimLabel, r) => [
    dimLabel, r.key, num(r.costUsd, 6), r.inputTokens || 0, r.outputTokens || 0, r.sessions || 0,
    r.tasks || 0, r.doneTasks || 0, num(r.costPerDone, 6), r.failedRuns == null ? '' : r.failedRuns,
  ].map(q).join(',');
  if (report && report.total) lines.push(rowOf('合计', { ...report.total, key: '合计' }));
  for (const [dim, label] of [['assignee', '按负责人'], ['model', '按模型'], ['project', '按项目']]) {
    for (const r of costDimRows(report, dim)) lines.push(rowOf(label, r));
  }
  lines.push('');
  lines.push(['无效开销排行', '任务ID', '标题', '负责人', '状态', '成本USD', '输入tokens', '输出tokens', '会话数', '失败run'].join(','));
  for (const w of (report && report.waste) || []) {
    lines.push(['无效开销', w.taskId, w.title, w.assignee, w.status, num(w.costUsd, 6), w.inputTokens || 0, w.outputTokens || 0, w.sessions || 0, w.failedRuns || 0].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}
