// 抽屉「操作」区纯逻辑（app/src/task-actions.js）单测 + main.js / 后端契约核对
// 所有 fixture 都是虚构任务节点，不连 hermes、不写任何文件。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ACTION_IDS, ACTION_LABELS, STATUS_TEXT, BLOCK_KIND_OPTIONS, MODEL_CLEAR,
  REASON_MAX, MODEL_MAX, PROVIDER_MAX, PROFILE_MAX, PRIORITY_MIN, PRIORITY_MAX,
  gateFor, actionMatrix, checkReason, modelOptionValue, decodeModelChoice, modelSelectOptions,
  assigneeChoices, priorityChoices, priorityDefault, buildActionPayload, clip, kindLabel,
  priorityText, confirmText, actionDoneText,
  REVIEW_ACTION_IDS, REVIEW_ACTION_LABELS, gateForReview, reviewActionMatrix, verifyAfter
} from '../src/task-actions.js';

const node = (over = {}) => Object.assign({
  id: 't_ca558022', title: '【FlowLens-22】前端：抽屉「操作」区', status: 'todo',
  assignee: 'frontend-developer', priority: 1, orphan: false
}, over);

const okOf = (node_, action) => gateFor(action, node_).ok;
const offList = (node_) => actionMatrix(node_).filter(a => !a.ok).map(a => a.id);

/* ---------- 常量与固定顺序 ---------- */

test('常量：7 个 action 与后端一一对应，标签齐全，顺序固定', () => {
  assert.deepEqual(ACTION_IDS, ['unblock', 'promote', 'block', 'reassign', 'set_model', 'priority', 'archive']);
  for (const id of ACTION_IDS) assert.equal(typeof ACTION_LABELS[id], 'string');
  assert.equal(ACTION_LABELS.unblock, '解除阻塞');
  assert.equal(ACTION_LABELS.promote, '重试');
  assert.equal(ACTION_LABELS.archive, '归档');
  assert.equal(ACTION_LABELS.set_model, '改模型');
  assert.deepEqual(Object.keys(ACTION_LABELS).sort(), [...ACTION_IDS].sort());
});

test('常量与 Rust task_action.rs 同口径（上限 / 取值范围 / 阻塞类型 / 模型清空值）', () => {
  const rs = fs.readFileSync(new URL('../src-tauri/src/task_action.rs', import.meta.url), 'utf8');
  assert.ok(rs.includes('pub const REASON_MAX: usize = ' + REASON_MAX + ';'));
  assert.ok(rs.includes('pub const MODEL_MAX: usize = ' + MODEL_MAX + ';'));
  assert.ok(rs.includes('pub const PROVIDER_MAX: usize = ' + PROVIDER_MAX + ';'));
  assert.ok(rs.includes('pub const PROFILE_MAX: usize = ' + PROFILE_MAX + ';'));
  assert.ok(rs.includes('pub const PRIORITY_MIN: i64 = ' + PRIORITY_MIN + ';'));
  assert.ok(rs.includes('pub const PRIORITY_MAX: i64 = ' + PRIORITY_MAX + ';'));
  for (const k of BLOCK_KIND_OPTIONS.filter(o => o.value)) assert.ok(rs.includes('"' + k.value + '"'), k.value);
  assert.equal(MODEL_CLEAR, 'none');
});

test('STATUS_TEXT 与 main.js 的 STATUS 文案逐项一致', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const block = js.match(/const STATUS = \{([\s\S]*?)\};/);
  assert.ok(block, 'main.js 里应能定位 STATUS 表');
  const pairs = [...block[1].matchAll(/(\w+): \['([^']+)'/g)].map(m => [m[1], m[2]]);
  assert.ok(pairs.length >= 9);
  for (const [k, label] of pairs) assert.equal(STATUS_TEXT[k], label, k);
});

/* ---------- 可用性判定 ---------- */

test('done：只保留归档', () => {
  const n = node({ status: 'done' });
  assert.deepEqual(offList(n), ['unblock', 'promote', 'block', 'reassign', 'set_model', 'priority']);
  assert.equal(okOf(n, 'archive'), true);
  assert.match(gateFor('promote', n).title, /^不可用：已完成/);
  assert.match(gateFor('promote', n).title, /只保留「归档」/);
});

test('archived：全部不可用（含归档）', () => {
  const n = node({ status: 'archived' });
  assert.deepEqual(offList(n), ACTION_IDS);
  assert.match(gateFor('archive', n).title, /已归档/);
  assert.equal(okOf(n, 'unblock'), false);
});

test('running：不给重试 / 改派 / 解除阻塞，其余保留', () => {
  const n = node({ status: 'running' });
  assert.deepEqual(offList(n), ['unblock', 'promote', 'reassign']);
  for (const a of ['block', 'set_model', 'priority', 'archive']) assert.equal(okOf(n, a), true, a);
  assert.match(gateFor('promote', n).title, /执行中：不给重试/);
  assert.match(gateFor('reassign', n).title, /执行中：不给改派/);
  assert.match(gateFor('promote', n).title, /当前：执行中|执行中：/);
});

test('running + orphan（认领已过期）：仍是执行中口径，但提示语点明认领已过期', () => {
  const n = node({ status: 'running', orphan: true });
  assert.deepEqual(offList(n), ['unblock', 'promote', 'reassign']);
  assert.match(gateFor('promote', n).title, /认领已过期/);
  assert.match(gateFor('reassign', n).title, /认领已过期/);
});

test('blocked：给解除阻塞 / 重试，不再给「标记阻塞」', () => {
  const n = node({ status: 'blocked' });
  assert.equal(okOf(n, 'unblock'), true);
  assert.equal(okOf(n, 'promote'), true);
  assert.equal(okOf(n, 'block'), false);
  assert.match(gateFor('block', n).title, /已经是阻塞状态/);
  assert.deepEqual(offList(n), ['block']);
});

test('todo：给重试、不给解除阻塞', () => {
  const n = node({ status: 'todo' });
  assert.equal(okOf(n, 'promote'), true);
  assert.equal(okOf(n, 'unblock'), false);
  assert.match(gateFor('unblock', n).title, /当前：待办/);
  assert.deepEqual(offList(n), ['unblock']);
});

test('ready：只能标记阻塞 / 改派 / 改模型 / 改优先级 / 归档', () => {
  const n = node({ status: 'ready' });
  assert.deepEqual(offList(n), ['unblock', 'promote']);
  assert.match(gateFor('promote', n).title, /当前：就绪/);
});

test('scheduled：给解除阻塞，不给重试（promote 只对 待办 / 阻塞）', () => {
  const n = node({ status: 'scheduled' });
  assert.equal(okOf(n, 'unblock'), true);
  assert.equal(okOf(n, 'promote'), false);
  assert.match(gateFor('promote', n).title, /当前：已排期/);
  assert.deepEqual(offList(n), ['promote']);
});

test('review / triage：不给解除阻塞与重试，其余可用', () => {
  for (const status of ['review', 'triage']) {
    const n = node({ status });
    assert.deepEqual(offList(n), ['unblock', 'promote'], status);
  }
});

test('actionMatrix：顺序固定、每项都带 label / ok / title；禁用项 title 以「不可用：」开头，可用项不带', () => {
  for (const status of ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'archived']) {
    const rows = actionMatrix(node({ status }));
    assert.deepEqual(rows.map(r => r.id), ACTION_IDS, status);
    for (const r of rows) {
      assert.equal(r.label, ACTION_LABELS[r.id]);
      assert.equal(typeof r.title, 'string');
      assert.ok(r.title.length > 4, status + '/' + r.id);
      assert.equal(r.title.startsWith('不可用：'), !r.ok, status + '/' + r.id);
    }
  }
});

test('gateFor：未知 action 不可用；空节点不抛错', () => {
  assert.equal(gateFor('bogus', node()).ok, false);
  assert.match(gateFor('bogus', node()).title, /未知操作/);
  const empty = actionMatrix(null);
  assert.equal(empty.find(a => a.id === 'archive').ok, true);
  assert.equal(empty.find(a => a.id === 'unblock').ok, false);
  assert.equal(empty.find(a => a.id === 'block').ok, true);
});

/* ---------- 原因校验 ---------- */

test('checkReason：可选留空通过，必填留空报错；首尾空白被去掉', () => {
  assert.deepEqual(checkReason('  ', { required: false, label: '原因' }), { ok: true, value: '' });
  const miss = checkReason('', { required: true, label: '阻塞原因' });
  assert.equal(miss.ok, false);
  assert.equal(miss.error, '阻塞原因不能为空');
  assert.deepEqual(checkReason('  人工确认已处理  ', { required: true, label: '阻塞原因' }), { ok: true, value: '人工确认已处理' });
});

test('checkReason：长度按字符数算（500 通过 / 501 报错），拒绝 - 开头与控制字符，允许换行', () => {
  assert.equal(checkReason('长'.repeat(REASON_MAX), {}).ok, true);
  const long = checkReason('长'.repeat(REASON_MAX + 1), { label: '阻塞原因' });
  assert.equal(long.ok, false);
  assert.match(long.error, /太长/);
  const dash = checkReason('-rf 全删', {});
  assert.equal(dash.ok, false);
  assert.match(dash.error, /不能以 - 开头/);
  const ctrl = checkReason('abc\u0007def', {});
  assert.equal(ctrl.ok, false);
  assert.match(ctrl.error, /控制字符/);
  assert.deepEqual(checkReason('第一行\n第二行', {}), { ok: true, value: '第一行\n第二行' });
});

/* ---------- 模型下拉 ---------- */

test('modelOptionValue / decodeModelChoice：provider\\u0001id 往返；空 → 未选择；none → 清空', () => {
  const v = modelOptionValue({ provider: 'deepseek', id: 'deepseek-flash' });
  assert.equal(v, 'deepseek\u0001deepseek-flash');
  assert.deepEqual(decodeModelChoice(v), { model: 'deepseek-flash', provider: 'deepseek' });
  assert.deepEqual(decodeModelChoice(''), { model: '', provider: '' });
  assert.deepEqual(decodeModelChoice(null), { model: '', provider: '' });
  assert.deepEqual(decodeModelChoice('none'), { model: 'none', provider: '' });
  assert.deepEqual(decodeModelChoice('gpt-5'), { model: 'gpt-5', provider: '' });
  assert.deepEqual(decodeModelChoice(modelOptionValue({ provider: '', id: 'gpt-5' })), { model: 'gpt-5', provider: '' });
});

test('modelSelectOptions：占位在首、清空在末、无 id 的条目跳过、带 provider 的标签', () => {
  const opts = modelSelectOptions([
    { provider: 'deepseek', id: 'deepseek-flash', label: 'DeepSeek Flash' },
    { provider: 'anthropic', id: 'claude-sonnet-4' },
    { provider: 'x', id: '' },
    null
  ]);
  assert.deepEqual(opts[0], { value: '', label: '请选择模型…' });
  assert.equal(opts.length, 4);
  assert.deepEqual(opts[1], { value: 'deepseek\u0001deepseek-flash', label: 'DeepSeek Flash · deepseek' });
  assert.deepEqual(opts[2], { value: 'anthropic\u0001claude-sonnet-4', label: 'claude-sonnet-4 · anthropic' });
  assert.deepEqual(opts[3], { value: 'none', label: '清空模型覆盖（按负责人默认）' });
  assert.equal(modelSelectOptions(null).length, 2);
});

/* ---------- 改派下拉 ---------- */

test('assigneeChoices：已知 ∪ 当前，去重排序，当前标注（当前），末项 none', () => {
  const opts = assigneeChoices(['manong', 'backend-developer', 'frontend-developer', 'manong'], 'frontend-developer');
  assert.deepEqual(opts.map(o => o.value), ['backend-developer', 'frontend-developer', 'manong', 'none']);
  assert.equal(opts.find(o => o.value === 'frontend-developer').label, 'frontend-developer（当前）');
  assert.equal(opts[opts.length - 1].label, '（取消指派 none）');
  /* 当前负责人不在已知名单里也要出现 */
  const extra = assigneeChoices(['manong'], 'qa-guest');
  assert.deepEqual(extra.map(o => o.value), ['manong', 'qa-guest', 'none']);
  assert.deepEqual(assigneeChoices(null, '').map(o => o.value), ['none']);
});

/* ---------- 优先级 ---------- */

test('priorityChoices / priorityDefault：0/1/2 三档；超范围当前值给「保持当前」防止误降级', () => {
  assert.deepEqual(priorityChoices(0).map(o => o.value), [0, 1, 2]);
  assert.deepEqual(priorityChoices(2).map(o => o.value), [0, 1, 2]);
  assert.deepEqual(priorityChoices(1).map(o => o.label), ['低 (0)', '中 (1)', '高 (2)']);
  const off = priorityChoices(7);
  assert.deepEqual(off.map(o => o.value), [7, 0, 1, 2]);
  assert.equal(off[0].label, '保持当前 (7)');
  assert.deepEqual(priorityChoices(null).map(o => o.value), [0, 1, 2]);
  assert.equal(priorityDefault(7), 7);
  assert.equal(priorityDefault('2'), 2);
  assert.equal(priorityDefault(undefined), 0);
  assert.equal(priorityDefault('abc'), 0);
});

/* ---------- payload 组装 ---------- */

test('unblock / promote / archive：原因可留空（留空不带 reason 字段），自动去空白', () => {
  assert.deepEqual(buildActionPayload('unblock', {}), { ok: true, payload: {} });
  assert.deepEqual(buildActionPayload('unblock', { reason: '   ' }), { ok: true, payload: {} });
  assert.deepEqual(buildActionPayload('unblock', { reason: '  人工已处理  ' }), { ok: true, payload: { reason: '人工已处理' } });
  assert.deepEqual(buildActionPayload('promote', { reason: ' 重试一次 ' }), { ok: true, payload: { reason: '重试一次' } });
  assert.deepEqual(buildActionPayload('promote', null), { ok: true, payload: {} });
  assert.deepEqual(buildActionPayload('archive', { reason: '忽略' }), { ok: true, payload: {} });
});

test('block：原因必填、kind 只能取 4 个合法值（空则不带）', () => {
  const miss = buildActionPayload('block', { reason: '  ' });
  assert.equal(miss.ok, false);
  assert.equal(miss.error, '阻塞原因不能为空');
  assert.deepEqual(buildActionPayload('block', { reason: ' 等产品确认 ', kind: '' }), { ok: true, payload: { reason: '等产品确认' } });
  assert.deepEqual(buildActionPayload('block', { reason: '等老大拍板', kind: 'needs_input' }),
    { ok: true, payload: { reason: '等老大拍板', kind: 'needs_input' } });
  for (const k of ['capability', 'dependency', 'transient']) {
    assert.equal(buildActionPayload('block', { reason: 'r', kind: k }).payload.kind, k);
  }
  const bad = buildActionPayload('block', { reason: 'r', kind: 'bogus' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /阻塞类型不合法/);
});

test('reassign：目标必填、只允许 字母数字/-/_ 或 none；原因可选', () => {
  assert.deepEqual(buildActionPayload('reassign', { to: 'backend-developer' }), { ok: true, payload: { to: 'backend-developer' } });
  assert.deepEqual(buildActionPayload('reassign', { to: ' backend-developer ', reason: ' 换人 ' }),
    { ok: true, payload: { to: 'backend-developer', reason: '换人' } });
  assert.deepEqual(buildActionPayload('reassign', { to: 'none' }), { ok: true, payload: { to: 'none' } });
  assert.equal(buildActionPayload('reassign', { to: '' }).ok, false);
  assert.match(buildActionPayload('reassign', { to: '' }).error, /请选择改派目标/);
  for (const bad of ['-x', 'lao liu', 'a;b', '林', 'a'.repeat(PROFILE_MAX + 1)]) {
    const r = buildActionPayload('reassign', { to: bad });
    assert.equal(r.ok, false, bad);
    assert.match(r.error, /改派目标不合法/);
  }
  assert.equal(buildActionPayload('reassign', { to: 'a'.repeat(PROFILE_MAX) }).ok, true);
  assert.equal(buildActionPayload('reassign', { to: 'manong', reason: 'x'.repeat(REASON_MAX + 1) }).ok, false);
});

test('set_model：未选择报错、none 清空、带 provider 拆分、非法模型 / 提供方报错', () => {
  const miss = buildActionPayload('set_model', { modelKey: '' });
  assert.equal(miss.ok, false);
  assert.match(miss.error, /请选择模型/);
  assert.deepEqual(buildActionPayload('set_model', { modelKey: 'none' }), { ok: true, payload: { model: 'none' } });
  assert.deepEqual(buildActionPayload('set_model', { modelKey: modelOptionValue({ provider: 'deepseek', id: 'deepseek-flash' }) }),
    { ok: true, payload: { model: 'deepseek-flash', provider: 'deepseek' } });
  assert.deepEqual(buildActionPayload('set_model', { modelKey: modelOptionValue({ provider: '', id: 'gpt-5' }) }),
    { ok: true, payload: { model: 'gpt-5' } });
  assert.equal(buildActionPayload('set_model', { modelKey: 'a b' }).ok, false);
  assert.equal(buildActionPayload('set_model', { modelKey: '-x' }).ok, false);
  assert.match(buildActionPayload('set_model', { modelKey: 'x'.repeat(MODEL_MAX + 1) }).error, /模型标识不合法/);
  assert.match(buildActionPayload('set_model', { modelKey: 'bad provider\u0001m' }).error, /模型提供方不合法/);
  assert.match(buildActionPayload('set_model', { modelKey: '-p\u0001m' }).error, /模型提供方不合法/);
  assert.equal(buildActionPayload('set_model', { modelKey: 'openrouter\u0001' + 'm'.repeat(MODEL_MAX + 1) }).ok, false);
  assert.equal(buildActionPayload('set_model', { modelKey: 'openrouter.ai\u0001vendor/model-1' }).ok, true);
});

test('priority：只收整数（数字或整数字符串），范围 -1000 ~ 1000；空串 / 布尔 / 小数 / 越界都报错', () => {
  assert.deepEqual(buildActionPayload('priority', { priority: 0 }), { ok: true, payload: { value: 0 } });
  assert.deepEqual(buildActionPayload('priority', { priority: 2 }), { ok: true, payload: { value: 2 } });
  assert.deepEqual(buildActionPayload('priority', { priority: '1' }), { ok: true, payload: { value: 1 } });
  assert.deepEqual(buildActionPayload('priority', { priority: '7' }), { ok: true, payload: { value: 7 } });
  for (const bad of ['', null, undefined, true, 1.5, '1.5', 'abc', {}, NaN]) {
    const r = buildActionPayload('priority', { priority: bad });
    assert.equal(r.ok, false, String(bad));
    assert.match(r.error, /整数/, String(bad));
  }
  assert.equal(buildActionPayload('priority', { priority: PRIORITY_MAX }).ok, true);
  assert.equal(buildActionPayload('priority', { priority: PRIORITY_MIN }).ok, true);
  assert.match(buildActionPayload('priority', { priority: PRIORITY_MAX + 1 }).error, /超出范围/);
  assert.match(buildActionPayload('priority', { priority: PRIORITY_MIN - 1 }).error, /超出范围/);
});

test('未知 action 报错（中文，可直接显示）', () => {
  const r = buildActionPayload('fly', {});
  assert.equal(r.ok, false);
  assert.match(r.error, /未知的操作：fly/);
  assert.match(buildActionPayload(null, {}).error, /未知的操作/);
});

/* ---------- 文案 ---------- */

test('confirmText：包含任务 id 与标题，各动作带上关键参数，标题过长截断', () => {
  const n = node({ title: '【FlowLens-99】一个特别特别长的任务标题用来测试确认文案里的截断逻辑是否生效' });
  assert.ok(confirmText('unblock', n, {}).includes('t_ca558022'));
  assert.ok(confirmText('unblock', n, {}).includes('解除阻塞'));
  assert.ok(confirmText('unblock', n, { reason: '上游已处理' }).includes('上游已处理'));
  assert.ok(!confirmText('unblock', { id: 't_x' }, {}) .includes('「'));
  const short = node();
  assert.equal(confirmText('promote', short, {}), '确认重试：t_ca558022「【FlowLens-22】前端：抽屉「操作」区」 → 提升为「就绪」(ready)？');
  assert.match(confirmText('block', short, { reason: '等确认', kind: 'needs_input' }), /needs_input · 等人工输入/);
  assert.match(confirmText('block', short, { reason: '等确认' }), /普通阻塞/);
  assert.match(confirmText('reassign', short, { to: 'backend-developer' }), /frontend-developer → backend-developer/);
  assert.match(confirmText('reassign', short, { to: 'none' }), /（取消指派）/);
  assert.match(confirmText('set_model', short, { model: 'deepseek-flash', provider: 'deepseek' }), /deepseek \/ deepseek-flash/);
  assert.match(confirmText('set_model', short, { model: 'none' }), /清空任务级模型覆盖/);
  assert.match(confirmText('priority', short, { value: 2 }), /1 → 2（高）/);
  assert.match(confirmText('archive', short, {}), /归档/);
  const long = confirmText('archive', n, {});
  assert.ok(long.length < 120, '长标题应被截断');
  assert.ok(long.includes('…'));
  assert.match(confirmText('whatever', short, {}), /确认执行 whatever/);
});

test('actionDoneText：带 ✓ 与动作名，stdout 摘要压成一行并截断；空摘要不留冒号', () => {
  assert.equal(actionDoneText('unblock', 'unblocked t_x (was blocked)'), '✓ 解除阻塞 成功：unblocked t_x (was blocked)');
  assert.equal(actionDoneText('priority', ''), '✓ 改优先级 成功');
  assert.equal(actionDoneText('priority', null), '✓ 改优先级 成功');
  const multi = actionDoneText('archive', 'line1\n  line2\ttab');
  assert.equal(multi, '✓ 归档 成功：line1 line2 tab');
  const long = actionDoneText('reassign', 'x'.repeat(400));
  assert.ok([...long].length <= 120);
  assert.ok(long.endsWith('…'));
});

test('clip / kindLabel / priorityText 小工具', () => {
  assert.equal(clip('abcdef', 4), 'abc…');
  assert.equal(clip('abc', 4), 'abc');
  assert.equal(clip(null, 4), '');
  assert.equal(clip('长'.repeat(10), 5), '长长长长…');
  assert.equal(kindLabel(''), '');
  assert.equal(kindLabel('dependency'), 'dependency · 上游未完成');
  assert.equal(kindLabel('weird'), 'weird');
  assert.equal(priorityText(2), '高');
  assert.equal(priorityText(5), '高');
  assert.equal(priorityText(1), '中');
  assert.equal(priorityText(0), '低');
  assert.equal(priorityText(-3), '低');
  assert.equal(priorityText('abc'), '—');
});

/* ---------- main.js 接线契约（读源码断言，防止以后改丢） ---------- */

test('main.js：导入 task-actions，抽屉底部有操作区容器，且只在本机模式输出', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(js.includes("from './task-actions.js'"));
  assert.ok(js.includes("'<div class=\"dbody\" id=\"dBody\"></div>' +\n    opsFootHtml(n);"), '操作区应接在 dBody 之后的抽屉底部');
  assert.ok(js.includes("function drawerActionsAllowed()"));
  assert.ok(js.includes("if (!drawerActionsAllowed()) return '';"), '远程模式必须整块不渲染');
  assert.ok(js.includes("if (CUR_MODE === 'remote') return false;"));
  assert.ok(js.includes("bindOps(n);"));
  /* 换任务 / 关抽屉都要丢掉未提交的表单 */
  assert.ok(js.includes("if (OP && OP.taskId !== n.id) OP = null;"));
  assert.ok(/function closeDrawer\(\) \{\n  st\.selected = null;\n  OP = null;/.test(js));
});

test('main.js：提交走 invoke(task_action)、二次确认 + busy 防重 + 成功后强制刷新', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(js.includes("invoke('task_action', { board: st.board, taskId: job.taskId, action: job.action, payload: job.payload || {} })"));
  assert.ok(js.includes("if (!OP || OP.busy || OP.phase !== 'confirm') return;"), '必须先到 confirm 阶段才写入，且 busy 防重复');
  assert.ok(js.includes("job.busy = true; job.err = '';"));
  assert.ok(js.includes("(op.busy ? ' disabled' : '')"), 'busy 时确认按钮要禁用');
  assert.ok(js.includes("out = await invoke('task_action'"));
  assert.ok(js.includes("job.err = msgOf(e);"), '失败要把后端错误文本显示出来');
  assert.ok(js.includes("let ok = await poll(true);"), '成功后复用 poll(true) 立刻刷新流程');
  assert.ok(js.includes("toast(actionDoneText(job.action, out));"));
  /* 操作表单在 confirm 之前不得直接 invoke */
  const run = js.slice(js.indexOf('async function opRun()'), js.indexOf('/* 工作区 git 现场区块'));
  assert.ok(run.indexOf("invoke('task_action'") > 0);
  assert.ok(!js.slice(js.indexOf('function opNext'), js.indexOf('function opBack')).includes('invoke('));
});

test('main.js：改模型复用 list_models；改派用 KNOWN_ASSIGNEES；不适用项用 aria-disabled + title 说明', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(js.includes("invoke('list_models')"));
  assert.ok(js.includes('assigneeChoices(KNOWN_ASSIGNEES, n.assignee)'));
  assert.ok(js.includes("(a.ok ? '' : ' aria-disabled=\"true\"')"));
  assert.ok(js.includes("title=\"' + esc(a.title) + '\""));
  assert.ok(js.includes('if (!gate.ok) { toast(String(gate.title || \'\').replace(/^不可用：/, \'\')); return; }'));
});

test('样式：抽屉操作区类名齐全（dfoot / opbtn / opform / operr / opcfm / disabled 态）', () => {
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  for (const sel of ['.dfoot{', '.opshead{', '.opsbtns{', '.opbtn{', '.opbtn[aria-disabled="true"]{', '.opform{', '.opfield input,.opfield select{', '.ophint{', '.operr{', '.opcfm{', '.oprow{']) {
    assert.ok(css.includes(sel), sel);
  }
  assert.ok(css.includes('color:var(--err)'), '错误文本用错误色');
});

test('后端契约：lib.rs 注册了 task_action 且仅本机模式放行；7 个 action 名都在 build_args 分支里', () => {
  const rs = fs.readFileSync(new URL('../src-tauri/src/task_action.rs', import.meta.url), 'utf8');
  for (const a of ACTION_IDS) assert.ok(rs.includes('"' + a + '" =>'), 'task_action.rs 缺少 action 分支：' + a);
  for (const k of ['"reason"', '"kind"', '"to"', '"model"', '"provider"', '"value"']) assert.ok(rs.includes(k), k);
  const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.ok(lib.includes('fn task_action('));
  assert.ok(lib.includes('仅本机模式支持写入'), '远程模式要拒绝写入');
});

/* ---------- 阶段 2：验收区动作（complete / request_changes / comment） ---------- */

test('验收动作：3 个 id 固定，标签齐全，与原 7 个基础动作不交集', () => {
  assert.deepEqual(REVIEW_ACTION_IDS, ['complete', 'request_changes', 'comment']);
  for (const id of REVIEW_ACTION_IDS) assert.equal(typeof REVIEW_ACTION_LABELS[id], 'string');
  for (const id of REVIEW_ACTION_IDS) assert.ok(!ACTION_IDS.includes(id), '不要混进 ACTION_IDS 固定顺序：' + id);
  assert.equal(REVIEW_ACTION_LABELS.complete, '通过验收');
  assert.equal(REVIEW_ACTION_LABELS.request_changes, '打回');
  assert.equal(REVIEW_ACTION_LABELS.comment, '评论');
});

test('验收门禁：通过/打回只在待审开放，评论不开放给已归档', () => {
  assert.equal(gateForReview('complete', node({ status: 'review' })).ok, true);
  assert.equal(gateForReview('request_changes', node({ status: 'review' })).ok, true);
  for (const st of ['todo', 'ready', 'running', 'blocked', 'done', 'archived']) {
    assert.equal(gateForReview('complete', node({ status: st })).ok, false, 'complete 不该开放给 ' + st);
    assert.equal(gateForReview('request_changes', node({ status: st })).ok, false, 'request_changes 不该开放给 ' + st);
  }
  assert.equal(gateForReview('comment', node({ status: 'review' })).ok, true);
  assert.equal(gateForReview('comment', node({ status: 'done' })).ok, true);
  assert.equal(gateForReview('comment', node({ status: 'archived' })).ok, false);
  const mReview = reviewActionMatrix(node({ status: 'review' }));
  assert.equal(mReview.length, 3);
  assert.ok(mReview.every(a => a.ok && typeof a.title === 'string' && a.title.length > 0));
  const mTodo = reviewActionMatrix(node({ status: 'todo' }));
  assert.equal(mTodo.find(a => a.id === 'complete').ok, false);
  assert.equal(mTodo.find(a => a.id === 'request_changes').ok, false);
  assert.equal(mTodo.find(a => a.id === 'comment').ok, true, '评论不挑待审状态');
});

test('验收载荷：complete 只要非空字段、打回/评论必填且 trim、超长被截断', () => {
  let r = buildActionPayload('complete', { result: '  走查全绿  ', summary: '  两句话  ', force: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.payload, { result: '走查全绿', summary: '两句话' });
  assert.equal('force' in r.payload, false, '绝不把 force 交给后端');
  assert.deepEqual(buildActionPayload('complete', {}).payload, {}, '两个字段都可选，空就不带');
  r = buildActionPayload('request_changes', { reason: '  缺回归  ', force: true });
  assert.deepEqual(r.payload, { reason: '缺回归' });
  assert.equal('force' in r.payload, false);
  assert.equal(buildActionPayload('request_changes', {}).ok, false, '打回必须给原因');
  assert.equal(buildActionPayload('request_changes', { reason: '   ' }).ok, false, '纯空白不算');
  r = buildActionPayload('comment', { text: ' 看过  ' });
  assert.deepEqual(r.payload, { text: '看过' });
  assert.equal(buildActionPayload('comment', { text: '' }).ok, false, '评论不能空');
  assert.equal(buildActionPayload('comment', { text: 'x'.repeat(REASON_MAX + 50) }).ok, false, '超长要拒绝，不悄悄截断');
});

test('验收确认文案：三个动作都写明对象与去向', () => {
  const n = node({ id: 't_1', title: '【FlowLens】某任务', status: 'review' });
  assert.match(confirmText('complete', n, { result: '通过', summary: '绿' }), /已完成/);
  assert.match(confirmText('request_changes', n, { reason: '缺回归' }), /打回.*待办.*缺回归/);
  assert.match(confirmText('comment', n, { text: '看过了' }), /评论.*看过了/);
  assert.match(actionDoneText('complete', 'x'), /通过验收/);
  assert.match(actionDoneText('request_changes', 'x'), /打回/);
  assert.match(actionDoneText('comment', 'x'), /评论/);
});

test('写后回读核验：按动作核对状态，非状态动作返回 null', () => {
  assert.equal(verifyAfter('complete', 'done').ok, true);
  assert.equal(verifyAfter('complete', 'review').ok, false);
  assert.equal(verifyAfter('request_changes', 'todo').ok, true);
  assert.equal(verifyAfter('request_changes', 'review').ok, false);
  assert.equal(verifyAfter('unblock', 'todo').ok, true);
  assert.equal(verifyAfter('unblock', 'blocked').ok, false);
  assert.equal(verifyAfter('block', 'blocked').ok, true);
  assert.equal(verifyAfter('archive', 'archived').ok, true);
  for (const a of ['comment', 'reassign', 'set_model', 'priority']) assert.equal(verifyAfter(a, '').ok, null, a);
  assert.ok(verifyAfter('complete', '').expect.includes('done'));
});

test('后端契约（阶段 2）：task_action.rs 有 complete / request_changes / comment 分支，且 complete 不带 --force', () => {
  const rs = fs.readFileSync(new URL('../src-tauri/src/task_action.rs', import.meta.url), 'utf8');
  for (const a of REVIEW_ACTION_IDS) assert.ok(rs.includes('"' + a + '" =>'), 'task_action.rs 缺少分支：' + a);
  assert.ok(rs.includes('"--result"') && rs.includes('"--summary"'), 'complete 要带 --result / --summary');
  assert.ok(rs.includes('"reopen-review"'), '打回映射到 CLI 的 reopen-review 子命令（人工审阅打回）');
  assert.ok(rs.includes('"--reason"'), '打回原因走 --reason 选项');
  assert.ok(!rs.includes('"--force"'), 'task_action.rs 里不该有 --force 开关');
});
