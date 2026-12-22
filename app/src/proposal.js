/* 需求对话 → 可编辑任务提案（纯前端解析/拼提示词；不写库）
 * 流程：用户在「需求对话」里写需求 → ai_summary 让模型输出严格 JSON 提案 →
 * 解析成 {title, body, assignee} 填进可编辑提案表单 → 可带补充要求再改一版 →
 * 确认后才走确定性 create_task 创建。模型输出永不被直接用来建卡。 */

export const PROPOSAL_TITLE_MAX = 200;
export const PROPOSAL_BODY_MAX = 4000;
export const PROPOSAL_REQ_MAX = 2000;
export const PROPOSAL_FEEDBACK_MAX = 1000;

/* 拼给模型的提示词：要求严格 JSON，字段固定；带上一版提案 + 新要求用于迭代修改。
 * 提示词必须以非 '-' 字符开头（CLI 会把以 - 开头的内容当选项）。 */
export function proposalPrompt({ req, prev, assignees, board, project } = {}) {
  const need = String(req == null ? '' : req).trim();
  const who = (Array.isArray(assignees) ? assignees : []).filter(Boolean).join('、') || '（无）';
  const lines = [
    '你是 FlowLens 的任务提案助手。根据用户需求起草一张 kanban 任务卡提案，只输出严格 JSON（不要 Markdown 代码块、不要解释）。',
    'JSON 字段：title（标题，≤200 字，一句话说清要做什么）、body（说明，可含背景/验收标准/相关文件，≤4000 字）、assignee（负责人，只能从给定名单选；不确定给空字符串）、rationale（一句话说明为什么这样拟）。',
    '看板：' + String(board || '').trim(),
    '项目：' + String(project || '').trim(),
    '可选负责人：' + who,
    '用户需求：' + need,
  ];
  if (prev && (prev.title || prev.body)) {
    lines.push('上一版提案：' + JSON.stringify({ title: prev.title || '', body: prev.body || '', assignee: prev.assignee || '' }));
    lines.push('请按上面的用户需求（含补充要求）在这一版基础上修改，仍只输出严格 JSON。');
  }
  return lines.join('\n');
}

/* 从模型输出里抠出第一段平衡的 {...}（跳过代码块围栏/前后说明文字） */
function extractJson(text) {
  const s = String(text == null ? '' : text);
  const start = s.indexOf('{');
  if (start < 0) return '';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return s.slice(start, i + 1); }
  }
  return '';
}

/* 解析提案：解析失败/缺标题返回 {ok:false, error}，由 UI 兜底让用户手填；
 * assignee 不在白名单时丢弃（回落到表单当前选择），不拿模型给的字符串乱指派。 */
export function parseProposal(text, allowed) {
  const raw = extractJson(text);
  if (!raw) return { ok: false, error: '模型没有返回 JSON 提案，请重试或直接在表单里填写' };
  let obj;
  try { obj = JSON.parse(raw); } catch (e) { return { ok: false, error: '提案 JSON 解析失败，请重试或直接在表单里填写' }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: '提案格式不对（不是对象），请重试' };
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, PROPOSAL_TITLE_MAX) : '';
  if (!title) return { ok: false, error: '提案缺少标题，请重试或直接在表单里填写' };
  const body = typeof obj.body === 'string' ? obj.body.trim().slice(0, PROPOSAL_BODY_MAX) : '';
  const allow = new Set((Array.isArray(allowed) ? allowed : []).map(String));
  const rawA = typeof obj.assignee === 'string' ? obj.assignee.trim() : '';
  const assignee = rawA && allow.has(rawA) ? rawA : '';
  const rationale = typeof obj.rationale === 'string' ? obj.rationale.trim().slice(0, 300) : '';
  return { ok: true, prop: { title, body, assignee, rationale } };
}
