// AI 周报摘要（体检弹窗）单测：纯函数 + main.js 接线契约。
// prompt 拼装全部使用虚构 fixture，不含真实看板数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  AI_PROMPT_MAX, AI_MODEL_DEFAULT_LABEL, AI_TRUNCATED_MARK, AI_RECENT_DONE,
  buildAiPrompt, aiModelOptions, aiSummaryArgs, aiBriefAllowed
} from '../src/aibrief.js';

const NOW = 1_800_000_000_000;
const H = 3600_000;

/* 自建 flow（不动 frontend.test.mjs 的共享 fixture）：2 done + 1 running + 1 blocked + 1 ready + 归档 + 边界 */
function flow() {
  return {
    board: 'demo-board',
    project: { id: 'p_demo', slug: 'demo', name: '演示项目' },
    nodes: [
      { id: 't_a', title: '完成任务 A', status: 'done', assignee: 'dev-a', startedAt: NOW - 6 * H, completedAt: NOW - 3 * H, createdAt: NOW - 7 * H, events: [], runs: [], runCount: 1, failures: 0 },
      { id: 't_b', title: '完成任务 B', status: 'done', assignee: 'dev-a', startedAt: NOW - 8 * H, completedAt: NOW - 6 * H, createdAt: NOW - 9 * H, events: [], runs: [], runCount: 1, failures: 0 },
      { id: 't_c', title: '执行中 C', status: 'running', assignee: 'dev-b', startedAt: NOW - 2 * H, createdAt: NOW - 3 * H, events: [], runs: [], runCount: 2, failures: 0 },
      { id: 't_e', title: '阻塞任务 E', status: 'blocked', assignee: 'dev-b', createdAt: NOW - 4 * H, startedAt: NOW - 3 * H, events: [{ kind: 'blocked', label: '缺少上游', detail: '等待材料', tone: 'bad', ts: (NOW - H) / 1000 }], runs: [], runCount: 1, failures: 0 },
      { id: 't_f', title: '返工任务 F', status: 'ready', assignee: 'dev-a', createdAt: NOW - 2 * H, events: [], runs: [{ status: 'failed', error: 'boom | pipe' }, { status: 'failed', error: 'again' }], runCount: 3, failures: 2 },
      { id: 't_x', title: '已归档 X', status: 'archived', createdAt: NOW - 9 * H, events: [], runs: [], runCount: 0, failures: 0 },
      { id: 't_outer', title: '项目外任务', status: 'running', boundary: true, createdAt: NOW - 5 * H, startedAt: NOW - 5 * H, events: [], runs: [], runCount: 1, failures: 0 }
    ],
    edges: [{ source: 't_a', target: 't_c' }, { source: 't_e', target: 't_f' }]
  };
}

test('buildAiPrompt：包含看板/项目名、状态计数、关键路径、阻塞清单、瓶颈 Top、7/30 天趋势数、最近完成', () => {
  const p = buildAiPrompt(flow(), NOW);
  assert.ok(p.includes('看板：demo-board'), '看板名');
  assert.ok(p.includes('项目：演示项目'), '项目名');
  assert.ok(p.includes('状态计数：合计 5 个（不含归档、项目外）'), '状态合计口径');
  assert.ok(p.includes('完成 2') && p.includes('执行中 1') && p.includes('阻塞 1') && p.includes('就绪 1') && p.includes('待办 0'), '各状态计数');
  assert.ok(p.includes('完成率 40%'), '完成率与体检同口径');
  assert.ok(p.includes('另有归档 1 个、项目外 1 个，不计入'), '归档与边界单列');
  assert.ok(p.includes('关键路径（剩余最长链，共 2 步）：t_e 阻塞任务 E → t_f 返工任务 F'), '关键路径');
  assert.ok(p.includes('阻塞清单（共 1 个'), '阻塞清单标题');
  assert.ok(p.includes('- t_e 阻塞任务 E ｜ 原因：缺少上游：等待材料 ｜ 已卡 1h ｜ 影响 1 个下游'), '阻塞条目带原因/时长/影响');
  assert.ok(p.includes('瓶颈 · 阻塞原因 Top') && p.includes('等待材料 ×1 次，平均等待 1h'), '瓶颈 Top：阻塞原因聚合');
  assert.ok(p.includes('瓶颈 · 返工 Top') && p.includes('- t_f 返工任务 F ｜ 运行 3 次 / 失败 2 次 ｜ 最近错误：again'), '瓶颈 Top：返工');
  assert.ok(p.includes('趋势：近 7 天完成 2 个 ｜ 近 30 天完成 2 个 ｜ 当前积压 3 个'), '7/30 天趋势数 + 当前积压');
  assert.ok(p.includes('最近完成 2 条（按完成时间倒序）'), '最近完成标题');
  assert.ok(p.includes('- t_a 完成任务 A ｜ 负责人 dev-a ｜ 用时 3h ｜ 完成于 '), '最近完成条目带负责人/用时/时间');
});

test('buildAiPrompt：要求输出中文 Markdown 周报（进展 / 风险 / 下一步建议）且限定只依据数据', () => {
  const p = buildAiPrompt(flow(), NOW);
  assert.ok(p.includes('中文 Markdown 周报'), '明确要中文 Markdown');
  for (const h of ['## 本周进展', '## 风险与阻塞', '## 下一步建议']) assert.ok(p.includes(h), h);
  assert.ok(p.includes('只依据给定数据、不要编造'), '防编造约束');
  assert.ok(p.startsWith('你是一位项目管理助手'), '指令在最前（不以 - 开头，后端 validate_prompt 才放行）');
  assert.ok(!p.startsWith('-') && !/^\s/.test(p), 'prompt 不能以 - 或空白开头');
});

test('buildAiPrompt：总长 ≤ 4000 字；超长时指令保留、数据按整行截断并加提示', () => {
  assert.equal(AI_PROMPT_MAX, 4000);
  const normal = buildAiPrompt(flow(), NOW);
  assert.ok([...normal].length <= AI_PROMPT_MAX);
  assert.ok(!normal.includes(AI_TRUNCATED_MARK), '正常长度不应出现截断提示');

  /* 超长看板名会被先裁短，不会撑爆 prompt */
  const big = flow();
  big.board = '超长看板名'.repeat(1200);
  const pb = buildAiPrompt(big, NOW);
  assert.ok([...pb].length <= AI_PROMPT_MAX, '超长看板名也不超上限：' + [...pb].length);
  assert.ok(pb.includes('看板：超长看板名超长看板名'), '看板名保留前段');

  /* 收紧上限验证截断分支：指令全文保留 + 按整行截断 + 加提示 + 总长 ≤ 上限 */
  const limit = 700;
  const p = buildAiPrompt(flow(), NOW, limit);
  assert.ok([...p].length <= limit, '截断后必须 ≤ 上限：' + [...p].length);
  assert.ok(p.includes(AI_TRUNCATED_MARK), '截断要留提示');
  assert.ok(p.startsWith('你是一位项目管理助手') && p.includes('## 下一步建议'), '指令全文必须完整保留');
  const marker = '--- FlowLens 项目数据 ---';
  const data = p.slice(p.indexOf(marker) + marker.length).trim();
  assert.ok(data.startsWith('看板：demo-board'), '第一条数据保留');
  const lines = data.split('\n').filter(l => l && l !== AI_TRUNCATED_MARK.trim());
  assert.ok(lines.length >= 2, '还能装下多行数据');
  assert.ok(!data.includes('undefined') && !data.includes('NaN'));
  /* 截断必须是完整行：与完整版逐行前缀一致，不能出现半截行 */
  const fullLines = normal.slice(normal.indexOf(marker) + marker.length).trim().split('\n');
  assert.deepEqual(lines, fullLines.slice(0, lines.length), '按整行截断、顺序不变');
  /* 极端上限（连指令都装不下）也必须 ≤ 上限，不崩 */
  for (const tiny of [10, 100, 300]) {
    const pt = buildAiPrompt(flow(), NOW, tiny);
    assert.ok([...pt].length <= tiny, '极上限 ' + tiny + ' → ' + [...pt].length);
  }

  /* 就算节点再多，标题 / 列表都有上限，长度仍然收敛在上限内 */
  const many = { board: 'b', project: { name: 'p' }, nodes: [], edges: [] };
  for (let i = 0; i < 300; i++) {
    many.nodes.push({
      id: 't_' + i, title: '长标题'.repeat(30), status: i % 4 === 0 ? 'blocked' : 'ready', assignee: 'dev-' + i,
      createdAt: NOW - i * H, events: i % 4 === 0 ? [{ kind: 'blocked', label: '等', detail: '说明', tone: 'bad', ts: NOW - H }] : [],
      runs: i % 9 === 0 ? [{ status: 'failed', error: 'e'.repeat(200) }] : [], runCount: 1 + (i % 9), failures: i % 9 === 0 ? 1 : 0
    });
  }
  assert.ok([...buildAiPrompt(many, NOW)].length <= AI_PROMPT_MAX, '大量节点也不超上限');
});

test('buildAiPrompt：最近完成只取 5 条，按完成时间倒序（同时间按 id 稳定）', () => {
  const nodes = [];
  for (let i = 0; i < 7; i++) {
    nodes.push({
      id: 'd_' + i, title: '完成 ' + i, status: 'done', assignee: 'dev', startedAt: NOW - (i + 2) * H,
      completedAt: NOW - (i + 1) * H, createdAt: NOW - (i + 3) * H, events: [], runs: [], runCount: 1, failures: 0
    });
  }
  /* 两条同完成时间：按 id 字典序 */
  nodes.push({ id: 'd_z', title: '同刻 Z', status: 'done', startedAt: NOW - 2 * H, completedAt: NOW - H, createdAt: NOW - 3 * H, events: [], runs: [], runCount: 1, failures: 0 });
  const p = buildAiPrompt({ board: 'b', project: { name: 'p' }, nodes, edges: [] }, NOW);
  const seg = p.slice(p.indexOf('最近完成'));
  assert.ok(seg.includes('最近完成 ' + AI_RECENT_DONE + ' 条'), '只列 5 条');
  const ids = seg.split('\n').filter(l => l.startsWith('- ')).map(l => l.split(' ')[1]);
  assert.deepEqual(ids, ['d_0', 'd_z', 'd_1', 'd_2', 'd_3'], '完成时间倒序 + 同刻按 id 字典序');
  assert.ok(!seg.includes('d_4') && !seg.includes('d_6'), '第 6 条之后不进 prompt');
});

test('buildAiPrompt：空数据 / null flow 不抛错，给出 0 与「无」占位', () => {
  for (const f of [null, undefined, {}, { nodes: null, edges: null }, { nodes: [], edges: [] }]) {
    const p = buildAiPrompt(f, NOW);
    assert.equal(typeof p, 'string');
    assert.ok([...p].length > 0 && [...p].length <= AI_PROMPT_MAX);
    assert.ok(p.includes('状态计数：合计 0 个'), '合计 0');
    assert.ok(p.includes('关键路径（剩余最长链）：无'), '关键路径无');
    assert.ok(p.includes('阻塞清单：无'), '阻塞无');
    assert.ok(p.includes('瓶颈 · 阻塞原因：无') && p.includes('瓶颈 · 返工：无'), '瓶颈无');
    assert.ok(p.includes('近 7 天完成 0 个 ｜ 近 30 天完成 0 个'), '趋势 0');
    assert.ok(p.includes('最近完成：暂无已完成任务'), '最近完成占位');
    assert.ok(p.includes('项目：全部项目'), '缺项目名时兜底');
  }
});

test('buildAiPrompt：缺标题/负责人/起始时间的节点不炸，字段缺失用占位', () => {
  const f = {
    board: 'b', project: { id: 'p' },
    nodes: [
      { id: 'n1', status: 'blocked' },
      { id: 'n2', status: 'done', completedAt: NOW - H },
      { id: 'n3', status: 'weird_status', title: '怪状态' }
    ],
    edges: []
  };
  const p = buildAiPrompt(f, NOW);
  assert.ok(p.includes('- n1'), '无标题阻塞项仍列出');
  assert.ok(p.includes('weird_status 1'), '未知状态按字典序追加');
  assert.ok(p.includes('- n2 ｜ 完成于 ') || p.includes('- n2 '), '无标题完成任务仍列出');
  assert.ok(p.includes('项目：p'), '项目名缺失回退到 id');
  assert.ok(!p.includes('undefined') && !p.includes('NaN'), '不能出现 undefined / NaN');
});

test('buildAiPrompt：时间戳兼容秒与毫秒，幂等', () => {
  const a = buildAiPrompt(flow(), NOW);
  const b = buildAiPrompt(flow(), NOW);
  assert.equal(a, b, '同 flow + now 结果一致');
  /* 秒级时间戳（真实后端返回的是秒） */
  const sec = flow();
  for (const n of sec.nodes) {
    for (const k of ['startedAt', 'completedAt', 'createdAt']) if (n[k] != null) n[k] = n[k] / 1000;
  }
  const pSec = buildAiPrompt(sec, NOW);
  assert.ok(pSec.includes('用时 3h'), '秒级时间戳也能算出耗时');
  assert.ok(pSec.includes('已卡 1h'), '秒级事件 ts 也能算等待时长');
});

/* ---------- 模型下拉 / invoke 参数 / 本机模式判定 ---------- */

test('aiModelOptions：首项 Hermes 默认，其余与 list_models 条目一致（value 编码同新建任务弹窗）', () => {
  const list = [
    { id: 'deepseek-flash', label: 'deepseek-flash · Hermes 默认', provider: 'deepseek', isDefault: true },
    { id: 'qwen3', label: 'qwen3 · 本地', provider: 'magnitude' },
    { id: '', label: '无 id 应跳过' },
    { id: 'deepseek-flash', label: '重复项', provider: 'deepseek' }
  ];
  const opts = aiModelOptions(list);
  assert.equal(opts[0].value, '');
  assert.equal(opts[0].label, AI_MODEL_DEFAULT_LABEL);
  assert.ok(opts[0].label.includes('Hermes 默认'));
  assert.deepEqual(opts.map(o => o.value), ['', 'deepseek\u0001deepseek-flash', 'magnitude\u0001qwen3']);
  assert.equal(opts[1].label, 'deepseek-flash · Hermes 默认', '标签已含 provider 就不重复追加');
  assert.equal(opts[2].label, 'qwen3 · 本地 · magnitude');
  assert.deepEqual(aiModelOptions(null), [{ value: '', label: AI_MODEL_DEFAULT_LABEL }]);
});

test('aiSummaryArgs：默认不传 model/provider；选了模型带 provider；只给 model 时 provider 为 null', () => {
  const base = aiSummaryArgs(flow(), NOW, '');
  assert.equal(base.model, null);
  assert.equal(base.provider, null);
  assert.equal(base.prompt, buildAiPrompt(flow(), NOW), 'prompt 与 buildAiPrompt 一致');
  for (const v of [null, undefined, '   ', 'none']) {
    const a = aiSummaryArgs(flow(), NOW, v);
    assert.equal(a.model, null, String(v));
    assert.equal(a.provider, null, String(v));
  }
  const pick = aiSummaryArgs(flow(), NOW, 'deepseek\u0001deepseek-flash');
  assert.equal(pick.model, 'deepseek-flash');
  assert.equal(pick.provider, 'deepseek');
  const onlyModel = aiSummaryArgs(flow(), NOW, 'gpt-5');
  assert.equal(onlyModel.model, 'gpt-5');
  assert.equal(onlyModel.provider, null, '后端拒绝只传 provider，缺 provider 时送 null');
  const onlyModel2 = aiSummaryArgs(flow(), NOW, '\u0001m1');
  assert.equal(onlyModel2.model, 'm1');
  assert.equal(onlyModel2.provider, null);
  assert.ok([...pick.prompt].length <= AI_PROMPT_MAX);
});

test('aiBriefAllowed：只有本机 Tauri 模式放行（远程 / 浏览器预览 / 缺参一律不显示）', () => {
  assert.equal(aiBriefAllowed({ tauri: true, mode: 'local' }), true);
  assert.equal(aiBriefAllowed({ tauri: true, mode: 'local', remote: false }), true);
  assert.equal(aiBriefAllowed({ tauri: true, mode: 'remote' }), false, '远程模式隐藏');
  assert.equal(aiBriefAllowed({ tauri: true, mode: 'local', remote: true }), false, '#connBtn.remote 时隐藏');
  assert.equal(aiBriefAllowed({ tauri: false, mode: 'local' }), false, '浏览器预览不显示');
  assert.equal(aiBriefAllowed({}), false, '缺参默认不放开');
  assert.equal(aiBriefAllowed(), false);
});

/* ---------- main.js / styles.css 接线契约（读源码断言，防止以后改丢） ---------- */

function mainSrc() { return fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'); }
/* 去掉注释后再数调用次数：注释里提到 invoke('ai_summary') 不算调用点 */
function codeOnly(js) {
  return js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}
function aiBlock(js) {
  /* AI 周报区块止于成本区块注释（openInsights 之前还夹着成本/卡死雷达/失败指纹等无关函数） */
  const end = js.indexOf('/* ---------- 成本趋势');
  return js.slice(js.indexOf('const AI = {'), end > 0 ? end : js.indexOf('function openInsights(tab)'));
}

test('main.js：导入 aibrief，体检弹窗接上 AI 周报区块，远程模式整块不渲染', () => {
  const js = mainSrc();
  assert.ok(js.includes("from './aibrief.js'"), '导入纯函数模块');
  assert.ok(js.includes('resetAiBriefIfMoved();'), '打开体检先按看板/项目重置状态');
  assert.ok(js.includes("h += aiBriefSectionHtml();"), '区块接进体检渲染');
  assert.ok(js.includes("if (!aiBriefVisible()) return '';"), '不允许时整块不渲染');
  assert.ok(js.includes("aiBriefAllowed({ tauri: isTauri, mode: CUR_MODE, remote: !!(cb && cb.classList.contains('remote')) })"), '本机模式口径与抽屉操作区一致');
  assert.ok(js.includes('bindAiBrief();'), '渲染后绑定事件');
  const open = js.slice(js.indexOf('function openInsights(tab)'), js.indexOf('function insightsSummaryText'));
  assert.ok(open.includes('h += aiBriefSectionHtml();'), 'AI 周报在体检弹窗内');
  assert.ok(open.includes('bindAiBrief();'));
});

test('main.js：只有用户点按钮才 invoke(ai_summary)；busy 防重入、过期回包丢弃、错误文本展示', () => {
  const js = mainSrc();
  const block = aiBlock(js);
  const hits = codeOnly(js).split("invoke('ai_summary'").length - 1;
  assert.equal(hits, 3, "invoke('ai_summary') 只允许三处：runAiBrief、需求对话 generateProposal、踩坑草稿模型补全（均由点击触发）");
  const pit = js.slice(js.indexOf("$('#pitAi').addEventListener"), js.indexOf('function openTaskTab('));
  assert.ok(pit.includes("await invoke('ai_summary'") && !pit.includes('addEventListener(\'load'), '踩坑草稿只在点按钮后调用模型');
  const gen = js.slice(js.indexOf('async function generateProposal('), js.indexOf('/* 确认创建：只读提案表单当前值'));
  assert.ok(gen.includes("await invoke('ai_summary'"), '需求对话用 ai_summary 起草提案');
  assert.ok(!js.slice(js.indexOf('function renderCommandCenter('), js.indexOf('function openInsights(tab)')).includes('generateProposal('), '渲染路径不触发提案生成');
  assert.ok(block.includes("const out = await invoke('ai_summary', args);"), '带 aiSummaryArgs 组好的参数调用');
  assert.ok(block.includes('if (AI.busy) return;'), 'busy 防重入');
  assert.ok(block.includes('if (AI.tok !== tok) return;'), '过期回包丢弃');
  assert.ok(block.includes("AI.err = '生成失败：' + msgOf(e);"), '错误显示后端文本');
  assert.ok(block.includes("AI.err = 'AI 返回了空内容，请重试或换一个模型';"), '空返回也提示');
  assert.ok(block.includes("if (go) go.addEventListener('click', runAiBrief);"), '只由点击触发');
  assert.ok(block.includes('(AI.busy ? \' disabled\' : \'\')'), 'busy 时按钮禁用');
  assert.ok(block.includes("AI.busy ? '生成中…' : '生成周报'"), 'loading 文案');
  assert.ok(block.includes('aiWaitText()'), 'loading 显示已等待秒数');
  assert.ok(block.includes('stopAiTimer();'), '完成/重置时清计时器');
  /* 自动触发的路径（打开体检 / 切 7·30 天 / 列表渲染）不得调用 ai_summary 或 runAiBrief */
  const open = js.slice(js.indexOf('function openInsights(tab)'), js.indexOf('function insightsSummaryText'));
  assert.ok(!open.includes("invoke('ai_summary'") && !open.includes('runAiBrief'), '打开弹窗不自动调用');
  const html = block.slice(block.indexOf('function aiBriefSectionHtml'), block.indexOf('function paintAiBrief'));
  assert.ok(!html.includes('runAiBrief') && !html.includes('ai_summary'), '渲染区块不触发调用');
  const models = block.slice(block.indexOf('function ensureAiModels'), block.indexOf('function aiModelSelectHtml'));
  assert.ok(!models.includes('runAiBrief') && !models.includes('ai_summary'), '拉模型清单不触发调用');
});

test('main.js：结果 pre-wrap 展示 + 复制 + 保留换行；不写日志 / 不落盘 / 不写仓库', () => {
  const js = mainSrc();
  const block = aiBlock(js);
  assert.ok(block.includes('<pre class="aiout" id="aiOut"'), '结果用 pre 展示（保留换行）');
  assert.ok(block.includes("esc(AI.result)"), '结果必须转义后插入');
  assert.ok(block.includes("if (cp) cp.addEventListener('click'"), '复制按钮绑点击');
  assert.ok(block.includes('copyText(AI.result)'), '复制按钮复用 copyText');
  assert.ok(block.includes("toast('周报已复制到剪贴板')"));
  assert.ok(block.includes('setInterval(') && block.includes('clearInterval('), '等待计时器要能清掉');
  /* 结果只在内存：AI 区块里没有 localStorage / sessionStorage / console / 文件写入 / 网络请求 */
  assert.ok(!block.includes('localStorage'), 'AI 周报不写本机偏好 / 不落盘');
  assert.ok(!block.includes('sessionStorage'));
  assert.ok(!/console\.(log|debug|info|warn|error)/.test(block), '结果不进日志');
  assert.ok(!block.includes('save_text_export') && !block.includes('write_text_file'), '不写文件');
  const state = block.slice(block.indexOf('const AI = {'), block.indexOf('function aiBriefVisible'));
  assert.ok(!state.includes('result') || state.includes("result: ''"), '结果仅在内存状态里，初始为空');
});

test('main.js：模型下拉复用 list_models（操作区已拉过就复用 OPS_MODELS），选项走 aiModelOptions', () => {
  const js = mainSrc();
  const block = aiBlock(js);
  assert.ok(block.includes("invoke('list_models')"), '复用 list_models 命令');
  assert.ok(block.includes('if (OPS_MODELS != null) { AI_MODELS = OPS_MODELS; AI_MODELS_ERR = OPS_MODELS_ERR; return; }'), '已拉过就复用同一份缓存');
  assert.ok(block.includes('const opts = aiModelOptions(AI_MODELS);'), '选项由纯函数生成');
  assert.ok(block.includes('读取模型清单失败：'), '拉取失败给出中文提示');
  assert.ok(block.includes('仍可用 Hermes 默认生成'), '失败时仍可用默认模型');
  assert.ok(block.includes("'<select id=\"aiModel\""), '下拉 id');
  assert.ok(block.includes("'<button class=\"btn primary aigo\" id=\"aiGo\""), '生成按钮 id');
});

test('样式：AI 周报区块类名齐全（pre-wrap 保留换行 / 错误色 / 结果滚动）', () => {
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  for (const sel of ['.aisec .airow{', '.aisec .aifield{', '.aisec .aifield select{', '.aisec .aigo{', '.aisec .aiwait{', '.aisec .aierr{', '.aisec .aioutw{', '.aisec .aiouthead{', '.aisec .aiout{']) {
    assert.ok(css.includes(sel), sel);
  }
  assert.ok(css.includes('white-space:pre-wrap'), '结果保留换行');
  assert.ok(css.includes('color:var(--err)'), '错误文本用错误色');
  assert.ok(css.includes('max-height:38vh') && css.includes('overflow:auto'), '长结果可滚动');
});
