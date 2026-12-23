// AI 周报摘要（体检弹窗）：纯函数 —— 从当前 Flow 数据拼 prompt、模型下拉选项、invoke 参数与本机模式判定。
// 不碰 DOM、不发请求、不落盘；真正的 invoke('ai_summary') 只由 main.js 在用户点「生成周报」时触发。
import { toMs, fmtDur, computeInsights, computeBottlenecks } from './insights.js';
import { computeTrends, backlogSeries } from './trends.js';
import { modelOptionValue, decodeModelChoice } from './task-actions.js';

/* prompt 总长上限（按 Unicode 字符算）。后端 ai_brief::PROMPT_MAX 是 8000，前端收得更紧。 */
export const AI_PROMPT_MAX = 4000;
export const AI_MODEL_DEFAULT_LABEL = 'Hermes 默认（不指定模型）';
export const AI_TRUNCATED_MARK = '\n…（数据过长，已截断）';
export const AI_RECENT_DONE = 5;
export const AI_MAX_BLOCKED = 8;
export const AI_MAX_BOTTLENECK = 5;
export const AI_MAX_REWORK = 3;
export const AI_MAX_CRIT_STEPS = 12;

const TITLE_MAX = 36, REASON_MAX = 60, ERR_MAX = 80;

/* 状态展示顺序（与体检 / 概览同一组状态；未知状态排在后面按字典序） */
const STATUS_ORDER = [
  ['done', '完成'], ['running', '执行中'], ['blocked', '阻塞'], ['review', '待审'],
  ['ready', '就绪'], ['todo', '待办'], ['scheduled', '已排期'], ['triage', '待分诊'],
  ['cancelled', '已取消']
];

function oneLine(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

/* 按 Unicode 字符截断（不劈开代理对），超长补省略号 */
function clip(s, n) {
  const a = Array.from(oneLine(s));
  return a.length > n ? a.slice(0, n).join('') + '…' : a.join('');
}

/* 平手比较不用 localeCompare（ICU 版本会漂移） */
function cmpStr(a, b) { const x = String(a), y = String(b); return x < y ? -1 : x > y ? 1 : 0; }
function pad2(n) { return n < 10 ? '0' + n : String(n); }
function stamp(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
    pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function nodeTs(n, camel, snake) {
  const v = n[camel] != null ? n[camel] : n[snake];
  return toMs(v);
}
/* 文案里的耗时：fmtDur 对空/负数返回 ''，这里兜底成 0s */
function durText(ms) { return fmtDur(ms) || '0s'; }

/* 给模型的固定指令：要求输出中文 Markdown 周报，三段二级标题 */
const INSTRUCTION = [
  '你是一位项目管理助手。请根据下面的 FlowLens 项目数据，写一份中文 Markdown 周报（600 字以内）。',
  '严格使用下面三个二级标题，只依据给定数据、不要编造；某项没有数据就写「暂无」：',
  '## 本周进展',
  '## 风险与阻塞',
  '## 下一步建议',
  '每节 2~4 条要点，用「- 」开头；不要输出开场白或结尾客套话。',
  '',
  '--- FlowLens 项目数据 ---'
].join('\n');

/**
 * 由当前 Flow 数据拼 AI 周报 prompt（纯函数，幂等；同一 flow + now 结果一致）。
 * 覆盖：看板/项目名、各状态计数、关键路径、阻塞清单、瓶颈 Top、7/30 天趋势数、最近完成 5 条；
 * 总长严格 ≤ AI_PROMPT_MAX 字符，超出时保留指令全文、数据按整行截断并加提示。
 * @param {{board?:string, project?:{name?:string,slug?:string,id?:string}, nodes?:any[], edges?:any[]}|null} flow
 * @param {number} [nowMs] 当前毫秒时间戳
 * @param {number} [maxChars] 总长上限（默认 AI_PROMPT_MAX；测试用更小值验证截断分支）
 * @returns {string}
 */
export function buildAiPrompt(flow, nowMs = Date.now(), maxChars = AI_PROMPT_MAX) {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : AI_PROMPT_MAX;
  const now = toMs(nowMs) || Date.now();
  const f = (flow && typeof flow === 'object') ? flow : {};
  const nodes = Array.isArray(f.nodes) ? f.nodes : [];
  const edges = Array.isArray(f.edges) ? f.edges : [];
  const byId = new Map(nodes.filter(n => n && n.id != null).map(n => [n.id, n]));
  const I = computeInsights({ nodes, edges, project: f.project }, now);
  const B = computeBottlenecks({ nodes, edges }, now);

  const board = clip(f.board, 60) || '（未标注看板）';
  const proj = clip((f.project && (f.project.name || f.project.slug || f.project.id)) || f.projectName, 60) || '全部项目';

  const lines = [];
  lines.push('看板：' + board + ' ｜ 项目：' + proj + ' ｜ 生成时间：' + stamp(now));

  /* 各状态计数（口径同体检：scope 去掉归档与项目外边界节点） */
  const scope = nodes.filter(n => n && n.status !== 'archived' && !n.boundary);
  const counts = new Map();
  for (const n of scope) {
    const s = String(n.status || 'unknown');
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  const parts = STATUS_ORDER.map(([k, label]) => label + ' ' + (counts.get(k) || 0));
  for (const k of Array.from(counts.keys()).sort(cmpStr)) {
    if (!STATUS_ORDER.some(x => x[0] === k)) parts.push(k + ' ' + counts.get(k));
  }
  const archived = nodes.filter(n => n && n.status === 'archived').length;
  const boundary = nodes.filter(n => n && n.boundary).length;
  const extra = [];
  if (archived) extra.push('归档 ' + archived + ' 个');
  if (boundary) extra.push('项目外 ' + boundary + ' 个');
  lines.push('状态计数：合计 ' + scope.length + ' 个（不含归档、项目外）｜ ' + parts.join(' ｜ ') +
    ' ｜ 完成率 ' + I.pct + '%' + (extra.length ? '（另有' + extra.join('、') + '，不计入）' : ''));

  /* 关键路径（与体检弹窗同一口径 criticalPathSet） */
  const critIds = I.critical.ids;
  if (critIds.length) {
    const steps = critIds.slice(0, AI_MAX_CRIT_STEPS).map(id => {
      const n = byId.get(id);
      return id + ' ' + clip((n && n.title) || '', 24);
    });
    lines.push('关键路径（剩余最长链，共 ' + critIds.length + ' 步）：' + steps.join(' → ') +
      (critIds.length > AI_MAX_CRIT_STEPS ? ' → …（只列前 ' + AI_MAX_CRIT_STEPS + ' 步）' : ''));
  } else {
    lines.push('关键路径（剩余最长链）：无（没有未完成的任务）');
  }

  /* 阻塞清单（按影响面排序，同体检） */
  if (!I.blocked.length) {
    lines.push('阻塞清单：无');
  } else {
    lines.push('阻塞清单（共 ' + I.blocked.length + ' 个，按影响面排序' +
      (I.blocked.length > AI_MAX_BLOCKED ? '，只列前 ' + AI_MAX_BLOCKED + ' 个' : '') + '）：');
    for (const n of I.blocked.slice(0, AI_MAX_BLOCKED)) {
      const bits = ['- ' + n.id + ' ' + clip(n.title || '', TITLE_MAX), '原因：' + clip(n.reason || '等待处理', REASON_MAX)];
      if (n.since != null) bits.push('已卡 ' + durText(n.since));
      if (n.impact) bits.push('影响 ' + n.impact + ' 个下游');
      lines.push(bits.join(' ｜ '));
    }
  }

  /* 瓶颈 Top（阻塞原因聚合 + 返工任务） */
  if (B.blocked.length) {
    lines.push('瓶颈 · 阻塞原因 Top' + (B.blocked.length > AI_MAX_BOTTLENECK ? '（只列前 ' + AI_MAX_BOTTLENECK + ' 类）' : '') + '：');
    for (const b of B.blocked.slice(0, AI_MAX_BOTTLENECK)) {
      lines.push('- ' + clip(b.reason, REASON_MAX) + ' ×' + b.count + ' 次，平均等待 ' + durText(b.avgWaitMs));
    }
  } else {
    lines.push('瓶颈 · 阻塞原因：无');
  }
  if (B.reworks.length) {
    lines.push('瓶颈 · 返工 Top' + (B.reworks.length > AI_MAX_REWORK ? '（只列前 ' + AI_MAX_REWORK + ' 个）' : '') + '：');
    for (const r of B.reworks.slice(0, AI_MAX_REWORK)) {
      lines.push('- ' + r.id + ' ' + clip(r.title || '', TITLE_MAX) + ' ｜ 运行 ' + r.runs + ' 次 / 失败 ' + r.failures + ' 次' +
        (r.topErr ? ' ｜ 最近错误：' + clip(r.topErr, ERR_MAX) : ''));
    }
  } else {
    lines.push('瓶颈 · 返工：无');
  }

  /* 7 / 30 天趋势数 + 当前积压 */
  const t7 = computeTrends({ nodes }, now, 7);
  const t30 = computeTrends({ nodes }, now, 30);
  const bl = backlogSeries(nodes, 7, now);
  const openNow = bl.length ? bl[bl.length - 1].open : 0;
  lines.push('趋势：近 7 天完成 ' + t7.totalDone + ' 个 ｜ 近 30 天完成 ' + t30.totalDone + ' 个 ｜ 当前积压 ' + openNow + ' 个（未完成）');

  /* 最近完成 5 条（按完成时间倒序；同时间按 id 字典序，保证稳定） */
  const doneRows = nodes
    .filter(n => n && n.status === 'done' && !n.boundary)
    .map(n => ({ n, ms: nodeTs(n, 'completedAt', 'completed_at') }))
    .sort((a, b) => (b.ms - a.ms) || cmpStr(a.n.id, b.n.id))
    .slice(0, AI_RECENT_DONE);
  if (!doneRows.length) {
    lines.push('最近完成：暂无已完成任务');
  } else {
    lines.push('最近完成 ' + doneRows.length + ' 条（按完成时间倒序）：');
    for (const { n, ms } of doneRows) {
      const start = nodeTs(n, 'startedAt', 'started_at');
      const dur = (start && ms && ms >= start) ? fmtDur(ms - start) : '';
      const bits = ['- ' + n.id + ' ' + clip(n.title || '', TITLE_MAX)];
      if (n.assignee) bits.push('负责人 ' + clip(n.assignee, 20));
      if (dur) bits.push('用时 ' + dur);
      if (ms) bits.push('完成于 ' + stamp(ms));
      lines.push(bits.join(' ｜ '));
    }
  }

  const dataText = lines.join('\n');
  const full = INSTRUCTION + '\n' + dataText;
  if (Array.from(full).length <= limit) return full;

  /* 超长：指令全文保留，数据按整行装到预算为止，末尾加截断提示（总长 ≤ limit） */
  const insLen = Array.from(INSTRUCTION).length;
  const markLen = Array.from(AI_TRUNCATED_MARK).length;
  const budget = limit - insLen - 1 - markLen;
  if (budget <= 0) {
    /* 上限连指令都装不下：只保证不超限（正常调用永远不会走到，默认上限 4000 足够） */
    return Array.from(INSTRUCTION + '\n' + AI_TRUNCATED_MARK).slice(0, limit).join('');
  }
  const keep = [];
  let used = 0;
  for (const ln of lines) {
    const len = Array.from(ln).length + (keep.length ? 1 : 0);
    if (used + len > budget) break;
    keep.push(ln);
    used += len;
  }
  return INSTRUCTION + '\n' + keep.join('\n') + AI_TRUNCATED_MARK;
}

/**
 * AI 周报模型下拉选项：首项「Hermes 默认（不指定模型）」(value '') + list_models 的条目。
 * value 编码与新建任务弹窗 / 改模型下拉一致（provider\u0001id，见 modelOptionValue）。
 * @param {any[]|null} list list_models 返回值
 * @returns {{value:string,label:string}[]}
 */
export function aiModelOptions(list) {
  const opts = [{ value: '', label: AI_MODEL_DEFAULT_LABEL }];
  const seen = new Set(['']);
  for (const m of (Array.isArray(list) ? list : [])) {
    const id = String((m && m.id) || '').trim();
    if (!id) continue;
    const value = modelOptionValue({ provider: m.provider, id });
    if (seen.has(value)) continue;
    seen.add(value);
    const label = String((m && m.label) || id).trim() || id;
    const prov = String((m && m.provider) || '').trim();
    /* 标签里已有 provider（如「deepseek-reasoner · DeepSeek」）就不重复追加 */
    const hasProv = prov && label.toLowerCase().indexOf(prov.toLowerCase()) >= 0;
    opts.push({ value, label: prov && !hasProv ? label + ' · ' + prov : label });
  }
  return opts;
}

/**
 * invoke('ai_summary', args) 的参数：{ prompt, model, provider }。
 * 后端契约（ai_brief::ask）：model / provider 可省或 null → 用本机 Hermes 默认模型；
 * provider 只能和 model 一起传（只传 provider 后端会报错），所以没选模型时两者都送 null。
 * @param {any} flow 当前 Flow 数据
 * @param {number} nowMs 当前毫秒时间戳
 * @param {string} [modelValue] 模型下拉的 value（'' = Hermes 默认；provider\u0001id = 指定模型）
 * @returns {{prompt:string, model:string|null, provider:string|null}}
 */
export function aiSummaryArgs(flow, nowMs = Date.now(), modelValue = '') {
  const raw = String(modelValue == null ? '' : modelValue).trim();
  const pick = decodeModelChoice(raw);
  let model = String(pick.model || '').trim();
  let provider = String(pick.provider || '').trim();
  if (model === 'none') model = '';
  if (!model) provider = '';
  return {
    prompt: buildAiPrompt(flow, nowMs),
    model: model || null,
    provider: model && provider ? provider : null
  };
}

/**
 * 是否显示 / 允许「AI 周报」区块：仅本机模式（Tauri 且非远程只读）。
 * 口径与抽屉操作区 drawerActionsAllowed 一致；不传参按不可用处理，绝不默认放开。
 * @param {{tauri?:boolean, mode?:string, remote?:boolean}} [ctx]
 * @returns {boolean}
 */
export function aiBriefAllowed(ctx) {
  const c = ctx || {};
  if (!c.tauri) return false;
  if (c.mode === 'remote') return false;
  if (c.remote) return false;
  return true;
}
