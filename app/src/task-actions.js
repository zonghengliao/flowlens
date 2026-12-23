/* 抽屉「操作」区（任务轻操作）的纯逻辑：按任务状态判定可用项、表单校验、payload 组装、确认文案。
 * 契约对应后端 app/src-tauri/src/task_action.rs 的 build_args（action 名与 payload 字段必须一致）：
 *   unblock   { reason? }
 *   promote   { reason? }
 *   block     { reason(必填), kind? }
 *   reassign  { to, reason? }
 *   set_model { model | 'none', provider? }
 *   priority  { value(整数) }
 *   archive   {}
 * 纯函数，不碰 DOM、不发 invoke；单测见 tests/task-actions.test.mjs。 */

/* 固定展示顺序（7 种 action 与后端一一对应） */
export const ACTION_IDS = ['unblock', 'promote', 'block', 'reassign', 'set_model', 'priority', 'archive'];

export const ACTION_LABELS = {
  unblock: '解除阻塞',
  promote: '重试',
  block: '标记阻塞',
  reassign: '改派',
  set_model: '改模型',
  priority: '改优先级',
  archive: '归档'
};

/* 与后端 task_action.rs 的常量保持一致 */
export const REASON_MAX = 500;
export const MODEL_MAX = 160;
export const PROVIDER_MAX = 80;
export const PROFILE_MAX = 64;
export const PRIORITY_MIN = -1000;
export const PRIORITY_MAX = 1000;

export const MODEL_CLEAR = 'none';

/* 与 main.js 的 STATUS 文案一致：用于禁用提示里的「当前：执行中」 */
export const STATUS_TEXT = {
  triage: '待分诊', todo: '待办', scheduled: '已排期', ready: '就绪', running: '执行中',
  blocked: '阻塞', review: '待审', done: '已完成', cancelled: '已取消', archived: '已归档'
};

export const BLOCK_KIND_OPTIONS = [
  { value: '', label: '不指定（普通阻塞）' },
  { value: 'needs_input', label: 'needs_input · 等人工输入' },
  { value: 'capability', label: 'capability · 能力 / 权限不足' },
  { value: 'dependency', label: 'dependency · 上游未完成' },
  { value: 'transient', label: 'transient · 临时故障，可重试' }
];

/* ---------- 可用性判定 ---------- */

const NO = reason => ({ ok: false, title: '不可用：' + reason });
const YES = note => ({ ok: true, title: note });

/* 单个操作在某状态下的可用性：{ ok, title }（title 既做悬停说明，也做禁用时的理由） */
export function gateFor(action, node) {
  const n = node || {};
  const st = n.status ? String(n.status) : '';
  const text = STATUS_TEXT[st] || st || '未知状态';
  const orphan = !!n.orphan;

  /* 归档：只有「已归档」不适用；其余状态（含已完成）都允许 */
  if (action === 'archive') {
    if (st === 'archived') return NO('已归档的任务无需再操作');
    return YES('归档：移出默认视图（可恢复，不是永久删除）（archive）');
  }
  if (st === 'archived') return NO('已归档：不再支持其它操作');
  /* 已完成：只留归档 */
  if (st === 'done') return NO('已完成的任务只保留「归档」');
  if (st === 'cancelled') return NO('已取消的任务只保留「归档」');

  switch (action) {
    case 'unblock':
      if (st === 'blocked' || st === 'scheduled') return YES('解除阻塞：把任务恢复为阻塞前的状态，重新进入调度（unblock）');
      return NO('只有「阻塞 / 已排期」能解除阻塞（当前：' + text + '）');
    case 'promote':
      if (st === 'todo' || st === 'blocked') return YES('重试：把任务提升为「就绪」等调度（promote；上游未完成会被拒）');
      if (st === 'running') {
        return NO(orphan
          ? '执行中（认领已过期）：重试只对「待办 / 阻塞」生效'
          : '执行中：不给重试，等本轮 run 结束（重试只对「待办 / 阻塞」生效）');
      }
      return NO('只有「待办 / 阻塞」能重试（当前：' + text + '）');
    case 'block':
      if (st === 'blocked') return NO('已经是阻塞状态，无需重复标记');
      if (st === 'running') return YES('标记阻塞：把执行中的任务标为 blocked 并写原因（block）');
      return YES('标记阻塞：把任务标为 blocked 并写原因（block）');
    case 'reassign':
      if (st === 'running') {
        return NO(orphan
          ? '执行中（认领已过期）：改派要先释放租约，这里不提供'
          : '执行中：不给改派（改派要先释放租约，等本轮 run 结束）');
      }
      return YES('改派：换负责人 profile（reassign）');
    case 'set_model':
      return YES('改模型：只对这个任务覆盖模型，下次调度生效（set-model）');
    case 'priority':
      return YES('改优先级：数值越大越优先（edit --priority）');
    default:
      return NO('未知操作');
  }
}

/* 抽屉操作区按钮清单（固定顺序；每项带 ok / title） */
export function actionMatrix(node) {
  return ACTION_IDS.map(id => Object.assign({ id, label: ACTION_LABELS[id] }, gateFor(id, node)));
}

/* 验收区动作（阶段 2：抽屉「待审」区 + 收件箱行内）：契约对应后端 task_action.rs：
 *   complete        { result?, summary? }   —— 通过验收，任务转 done（绝不带 --force）
 *   request_changes { reason(必填) }         —— 打回，任务退回待办
 *   comment         { text(必填) }           —— 纯评论，不改状态
 * 与上面 7 个基础动作分开列出，避免影响既有 ACTION_IDS 的固定顺序测试。 */
export const REVIEW_ACTION_IDS = ['complete', 'request_changes', 'comment'];

export const REVIEW_ACTION_LABELS = {
  complete: '通过验收',
  request_changes: '打回',
  comment: '评论'
};

/* 验收动作可用性（与 gateFor 同形：{ ok, title }） */
export function gateForReview(action, node) {
  const n = node || {};
  const st = n.status ? String(n.status) : '';
  const text = STATUS_TEXT[st] || st || '未知状态';
  if (action === 'complete') {
    if (st === 'review') return YES('通过验收：任务转「已完成」并写摘要（complete）');
    return NO('只有「待审」能通过验收（当前：' + text + '）');
  }
  if (action === 'request_changes') {
    if (st === 'review') return YES('打回：退回「待办」并写清原因（reopen-review）');
    return NO('只有「待审」能打回（当前：' + text + '）');
  }
  if (action === 'comment') {
    if (st === 'archived') return NO('已归档：不再支持评论');
    return YES('评论：只记一条事件，不改状态（comment）');
  }
  return NO('未知操作');
}

/* 抽屉验收区按钮清单（每项带 ok / title） */
export function reviewActionMatrix(node) {
  return REVIEW_ACTION_IDS.map(id => Object.assign({ id, label: REVIEW_ACTION_LABELS[id] }, gateForReview(id, node)));
}

/* ---------- 表单校验 ---------- */

const CTRL_RE = /[\u0000-\u0009\u000b-\u001f\u007f]/;

/* 原因校验（与后端 clean_text 同口径）：去首尾空白；必填时空着报错；拒绝过长 / 以 - 开头 / 控制字符 */
export function checkReason(raw, opts) {
  const required = !!(opts && opts.required);
  const label = (opts && opts.label) || '原因';
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return required ? { ok: false, error: label + '不能为空' } : { ok: true, value: '' };
  if ([...s].length > REASON_MAX) return { ok: false, error: label + '太长（最多 ' + REASON_MAX + ' 字）' };
  if (s.charAt(0) === '-') return { ok: false, error: label + '不能以 - 开头（会被命令行当成选项）' };
  if (CTRL_RE.test(s)) return { ok: false, error: label + '不能包含控制字符' };
  return { ok: true, value: s };
}

/* ---------- 下拉选项 ---------- */

/* 模型下拉的选项值编码：provider\u0001id（与新建任务弹窗同一套写法） */
export function modelOptionValue(m) {
  const o = m || {};
  return String(o.provider == null ? '' : o.provider) + '\u0001' + String(o.id == null ? '' : o.id);
}

/* 解码模型下拉的值：'' → 未选择；'none' → 清空覆盖；其它 → 真实 model + provider */
export function decodeModelChoice(v) {
  const raw = String(v == null ? '' : v);
  if (!raw) return { model: '', provider: '' };
  if (raw === MODEL_CLEAR) return { model: MODEL_CLEAR, provider: '' };
  const i = raw.indexOf('\u0001');
  if (i < 0) return { model: raw, provider: '' };
  return { model: raw.slice(i + 1), provider: raw.slice(0, i) };
}

/* 改模型下拉：请选择占位 + list_models 的模型 + 末项「清空模型覆盖」 */
export function modelSelectOptions(list) {
  const opts = [{ value: '', label: '请选择模型…' }];
  for (const m of (Array.isArray(list) ? list : [])) {
    const id = String((m && m.id) || '');
    if (!id) continue;
    opts.push({ value: modelOptionValue(m), label: String(m.label || id) + (m.provider ? ' · ' + m.provider : '') });
  }
  opts.push({ value: MODEL_CLEAR, label: '清空模型覆盖（按负责人默认）' });
  return opts;
}

/* 改派下拉：已知负责人 ∪ 当前负责人，末尾加「取消指派 none」 */
export function assigneeChoices(known, current) {
  const set = new Set();
  for (const a of (Array.isArray(known) ? known : [])) if (a) set.add(String(a));
  const cur = String(current == null ? '' : current).trim();
  if (cur) set.add(cur);
  const opts = [...set].sort().map(a => ({ value: a, label: a + (a === cur ? '（当前）' : '') }));
  opts.push({ value: 'none', label: '（取消指派 none）' });
  return opts;
}

/* 优先级下拉：0 低 / 1 中 / 2 高；当前值不在 0~2（比如 7）时额外给一个「保持当前」选项防止误降级 */
export function priorityChoices(current) {
  const raw = Number(current);
  const cur = Number.isFinite(raw) ? Math.trunc(raw) : 0;
  const base = [
    { value: 0, label: '低 (0)' },
    { value: 1, label: '中 (1)' },
    { value: 2, label: '高 (2)' }
  ];
  if (base.some(o => o.value === cur)) return base;
  return [{ value: cur, label: '保持当前 (' + cur + ')' }].concat(base);
}

/* 优先级下拉的默认选中值（数字） */
export function priorityDefault(current) {
  const raw = Number(current);
  return Number.isFinite(raw) ? Math.trunc(raw) : 0;
}

/* ---------- payload 组装 ---------- */

/* 表单草稿 → 后端 payload：{ ok:true, payload } | { ok:false, error }（error 为中文，直接显示在表单里） */
export function buildActionPayload(action, draft) {
  const d = draft || {};
  const a = String(action == null ? '' : action).trim();
  switch (a) {
    case 'unblock': {
      const r = checkReason(d.reason, { required: false, label: '解除阻塞原因' });
      if (!r.ok) return r;
      return { ok: true, payload: r.value ? { reason: r.value } : {} };
    }
    case 'promote': {
      const r = checkReason(d.reason, { required: false, label: '重试原因' });
      if (!r.ok) return r;
      return { ok: true, payload: r.value ? { reason: r.value } : {} };
    }
    case 'block': {
      const r = checkReason(d.reason, { required: true, label: '阻塞原因' });
      if (!r.ok) return r;
      const payload = { reason: r.value };
      const kind = String(d.kind == null ? '' : d.kind).trim();
      if (kind) {
        if (!BLOCK_KIND_OPTIONS.some(o => o.value === kind)) {
          return { ok: false, error: '阻塞类型不合法（capability / dependency / needs_input / transient）' };
        }
        payload.kind = kind;
      }
      return { ok: true, payload };
    }
    case 'reassign': {
      const to = String(d.to == null ? '' : d.to).trim();
      if (!to) return { ok: false, error: '请选择改派目标' };
      if (to.length > PROFILE_MAX || to.charAt(0) === '-' || !/^[A-Za-z0-9_-]+$/.test(to)) {
        return { ok: false, error: '改派目标不合法（只能填负责人名称，或 none 取消指派）' };
      }
      const r = checkReason(d.reason, { required: false, label: '改派原因' });
      if (!r.ok) return r;
      const payload = { to };
      if (r.value) payload.reason = r.value;
      return { ok: true, payload };
    }
    case 'set_model': {
      const pk = decodeModelChoice(d.modelKey);
      if (!pk.model) return { ok: false, error: '请选择模型（或选「清空模型覆盖」）' };
      if (pk.model === MODEL_CLEAR) return { ok: true, payload: { model: MODEL_CLEAR } };
      if ([...pk.model].length > MODEL_MAX || pk.model.charAt(0) === '-' || /[\s\u0000-\u001f\u007f]/.test(pk.model)) {
        return { ok: false, error: '模型标识不合法' };
      }
      const payload = { model: pk.model };
      if (pk.provider) {
        if (pk.provider.length > PROVIDER_MAX || pk.provider.charAt(0) === '-' || !/^[A-Za-z0-9\-_:.]+$/.test(pk.provider)) {
          return { ok: false, error: '模型提供方不合法' };
        }
        payload.provider = pk.provider;
      }
      return { ok: true, payload };
    }
    case 'priority': {
      const rawP = d.priority;
      if (rawP === '' || rawP == null || typeof rawP === 'boolean') return { ok: false, error: '优先级必须是整数' };
      const n = Number(rawP);
      if (!Number.isInteger(n)) return { ok: false, error: '优先级必须是整数' };
      if (n < PRIORITY_MIN || n > PRIORITY_MAX) {
        return { ok: false, error: '优先级超出范围（' + PRIORITY_MIN + ' ~ ' + PRIORITY_MAX + '）' };
      }
      return { ok: true, payload: { value: n } };
    }
    case 'archive':
      return { ok: true, payload: {} };
    case 'complete': {
      const r = checkReason(d.result, { required: false, label: '验收结论' });
      if (!r.ok) return r;
      const s = checkReason(d.summary, { required: false, label: '完成总结' });
      if (!s.ok) return s;
      const payload = {};
      if (r.value) payload.result = r.value;
      if (s.value) payload.summary = s.value;
      return { ok: true, payload };
    }
    case 'request_changes': {
      const r = checkReason(d.reason, { required: true, label: '打回原因' });
      if (!r.ok) return r;
      return { ok: true, payload: { reason: r.value } };
    }
    case 'comment': {
      const r = checkReason(d.text, { required: true, label: '评论内容' });
      if (!r.ok) return r;
      return { ok: true, payload: { text: r.value } };
    }
    default:
      return { ok: false, error: '未知的操作：' + (a || '(空)') };
  }
}

/* ---------- 文案 ---------- */

export function clip(s, max) {
  const arr = [...String(s == null ? '' : s)];
  const n = Math.max(1, Math.trunc(max) || 1);
  return arr.length > n ? arr.slice(0, n - 1).join('') + '…' : arr.join('');
}

export function kindLabel(kind) {
  const k = String(kind == null ? '' : kind);
  if (!k) return '';
  const o = BLOCK_KIND_OPTIONS.find(x => x.value === k);
  return o ? o.label : k;
}

export function priorityText(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 2) return '高';
  if (n === 1) return '中';
  if (n <= 0) return '低';
  return '—';
}

/* 二次确认文案：说清楚「对哪个任务做什么」，并带上原因 / 目标等关键参数 */
export function confirmText(action, node, payload) {
  const n = node || {};
  const id = String(n.id || '');
  const title = clip(String(n.title || '').replace(/\s+/g, ' ').trim(), 36);
  const head = id + (title ? '「' + title + '」' : '');
  const p = payload || {};
  switch (action) {
    case 'unblock':
      return '确认解除阻塞：' + head + (p.reason ? '（原因：' + clip(p.reason, 60) + '）' : '') +
        '？任务会恢复为阻塞前的状态，重新进入调度。';
    case 'promote':
      return '确认重试：' + head + ' → 提升为「就绪」(ready)' + (p.reason ? '，原因：' + clip(p.reason, 60) : '') + '？';
    case 'block':
      return '确认标记阻塞：' + head + '（' + (kindLabel(p.kind) || '普通阻塞') + '），原因：' + clip(p.reason || '', 60) + '。';
    case 'reassign':
      return '确认改派：' + head + ' 负责人 ' + (n.assignee || '未指派') + ' → ' +
        (p.to === 'none' ? '（取消指派）' : p.to) + (p.reason ? '，原因：' + clip(p.reason, 60) : '') + '？';
    case 'set_model':
      if (p.model === MODEL_CLEAR) return '确认改模型：' + head + ' 清空任务级模型覆盖（改回按负责人默认模型）？';
      return '确认改模型：' + head + ' → ' + (p.provider ? p.provider + ' / ' : '') + p.model + '（下次调度生效）？';
    case 'priority':
      return '确认改优先级：' + head + ' ' + priorityDefault(n.priority) + ' → ' + p.value + '（' + priorityText(p.value) + '）？';
    case 'archive':
      return '确认归档：' + head + '？归档后不在默认视图显示（可恢复，不是永久删除）。';
    case 'complete':
      return '确认通过验收：' + head + ' → 已完成（done）' +
        (p.result ? '，结论：' + clip(p.result, 60) : '') +
        (p.summary ? '，总结：' + clip(p.summary, 60) : '') + '？';
    case 'request_changes':
      return '确认打回：' + head + ' → 待办（todo），原因：' + clip(p.reason || '', 60) + '？';
    case 'comment':
      return '确认评论：' + head + ' ← ' + clip(p.text || '', 60) + '？';
    default:
      return '确认执行 ' + action + '：' + head + '？';
  }
}

/* 写后回读核验：动作执行完重新读流程，按动作应得的状态核对。返回 { ok: true|false|null, expect }
 * ok=null 表示该动作不强制改状态（评论 / 改派 / 改模型 / 改优先级），只报执行成功。 */
export function verifyAfter(action, status) {
  const st = String(status == null ? '' : status);
  switch (action) {
    case 'complete': return { ok: st === 'done', expect: '已完成（done）' };
    case 'request_changes': return { ok: ['todo', 'ready', 'scheduled'].includes(st), expect: '待办（todo）' };
    case 'unblock': return { ok: st !== 'blocked' && st !== 'scheduled', expect: '非阻塞' };
    case 'promote': return { ok: ['ready', 'running', 'review', 'done'].includes(st), expect: '就绪 / 执行中' };
    case 'block': return { ok: st === 'blocked', expect: '阻塞（blocked）' };
    case 'archive': return { ok: st === 'archived', expect: '已归档（archived）' };
    default: return { ok: null, expect: '' };
  }
}

/* 成功提示（toast）：动作名 + 后端返回的 stdout 摘要（压成一行、截断） */
export function actionDoneText(action, out) {
  const label = ACTION_LABELS[action] || REVIEW_ACTION_LABELS[action] || String(action || '操作');
  const s = String(out == null ? '' : out).replace(/\s+/g, ' ').trim();
  return '✓ ' + label + ' 成功' + (s ? '：' + clip(s, 110) : '');
}
