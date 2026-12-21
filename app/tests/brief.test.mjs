// 每日 / 每周简报（app/src/brief.js）纯函数单测：全部虚构 fixture，固定「现在」= 2026-12-21 15:00（周一）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRIEF_KEY, BRIEF_LAST_KEY, BRIEF_TITLE, BRIEF_PUSH_LIMIT, DEFAULT_BRIEF, BRIEF_FREQ_LABELS,
  normalizeBrief, parseBrief, briefCfgFromForm,
  briefDayKey, briefWeekKey, briefFileStamp, briefFileName, briefSlotKey, briefScheduledMs,
  parseBriefLast, isBriefDue, recordBrief, briefLastText, briefPushText, buildBrief
} from '../src/brief.js';
import { computeInsights, computeBottlenecks } from '../src/insights.js';
import { computeTrends, cycleStats } from '../src/trends.js';

const NOW = new Date(2026, 11, 21, 15, 0, 0, 0).getTime(); // 周一 15:00
const at = (day, hour = 0, min = 0) => new Date(2026, 11, day, hour, min, 0, 0).getTime();
const H = 3600_000;

/* ---------- 配置 ---------- */

test('常量：localStorage 键、标题、推送上限、默认配置', () => {
  assert.equal(BRIEF_KEY, 'fl.brief');
  assert.equal(BRIEF_LAST_KEY, 'fl.brief.last');
  assert.equal(BRIEF_TITLE, 'FlowLens 简报');
  assert.equal(BRIEF_PUSH_LIMIT, 3000);
  assert.deepEqual({ ...DEFAULT_BRIEF }, { enabled: false, freq: 'daily', time: '09:00', push: false });
  assert.deepEqual({ ...BRIEF_FREQ_LABELS }, { daily: '每日', weekly: '每周一' });
});

test('normalizeBrief / parseBrief：坏输入回落默认，时间补零，未知频率回落 daily', () => {
  assert.deepEqual(normalizeBrief(null), { ...DEFAULT_BRIEF });
  assert.deepEqual(normalizeBrief('nonsense'), { ...DEFAULT_BRIEF });
  assert.deepEqual(normalizeBrief([]), { ...DEFAULT_BRIEF });
  assert.deepEqual(normalizeBrief({ enabled: 1, freq: 'weekly', time: '7:5', push: 'x' }),
    { enabled: true, freq: 'weekly', time: '07:05', push: true });
  // 时间非法 → 回落默认 09:00（配置层面兜底，不抛错）
  assert.equal(normalizeBrief({ time: '25:00' }).time, '09:00');
  assert.equal(normalizeBrief({ time: '' }).time, '09:00');
  assert.equal(normalizeBrief({ freq: 'monthly' }).freq, 'daily');
  assert.equal(normalizeBrief({ push: 0 }).push, false);
  // 原始字符串（localStorage / storage 事件）
  assert.deepEqual(parseBrief('{"enabled":true,"freq":"weekly","time":"08:30","push":true}'),
    { enabled: true, freq: 'weekly', time: '08:30', push: true });
  assert.deepEqual(parseBrief('{bad json'), { ...DEFAULT_BRIEF });
  assert.deepEqual(parseBrief(''), { ...DEFAULT_BRIEF });
  assert.deepEqual(parseBrief(null), { ...DEFAULT_BRIEF });
});

test('briefCfgFromForm：时间必填且要合法，其余字段规整', () => {
  const ok = briefCfgFromForm({ enabled: true, freq: 'weekly', time: '9:5', push: true });
  assert.equal(ok.error, '');
  assert.deepEqual(ok.cfg, { enabled: true, freq: 'weekly', time: '09:05', push: true });
  const empty = briefCfgFromForm({ enabled: true, freq: 'daily', time: '', push: false });
  assert.equal(empty.cfg, null);
  assert.ok(empty.error.includes('请填写简报时间'));
  for (const bad of ['25:00', '09:60', 'abc', '9点']) {
    const r = briefCfgFromForm({ time: bad });
    assert.equal(r.cfg, null, bad);
    assert.ok(r.error.includes('HH:MM'), bad);
  }
  const loose = briefCfgFromForm({ time: '06:00', freq: 'hourly' });
  assert.deepEqual(loose.cfg, { enabled: false, freq: 'daily', time: '06:00', push: false });
  assert.equal(briefCfgFromForm(null).cfg, null);
});

/* ---------- 日期 / 文件名 ---------- */

test('日期键：本地日期 / 本周一 / 日期戳 / 文件名（FlowLens-简报-YYYYMMDD.md）', () => {
  assert.equal(briefDayKey(NOW), '2026-12-21');
  assert.equal(briefWeekKey(NOW), '2026-12-21');            // 周一
  assert.equal(briefWeekKey(at(27, 23, 59)), '2026-12-21'); // 周日算本周
  assert.equal(briefWeekKey(at(28, 0, 1)), '2026-12-28');   // 下周一
  assert.equal(briefWeekKey(at(23, 12)), '2026-12-21');     // 周三
  assert.equal(briefFileStamp(NOW), '20261221');
  assert.equal(briefFileName(NOW), 'FlowLens-简报-20261221.md');
  assert.equal(briefFileName(at(5, 8)), 'FlowLens-简报-20261205.md');
  // 槽位键：每日 = 当天，每周 = 本周一
  assert.equal(briefSlotKey({ freq: 'daily' }, NOW), '2026-12-21');
  assert.equal(briefSlotKey({ freq: 'weekly' }, at(24, 9)), '2026-12-21');
  // 设定时刻：每日今天 HH:MM；每周本周一 HH:MM
  assert.equal(briefScheduledMs({ freq: 'daily', time: '09:00' }, NOW), at(21, 9, 0));
  assert.equal(briefScheduledMs({ freq: 'weekly', time: '08:30' }, at(24, 10)), at(21, 8, 30));
});

/* ---------- 到点判定 ---------- */

test('isBriefDue：每日 —— 开关、时刻、当天已生成三个条件都要满足', () => {
  const cfg = { enabled: false, freq: 'daily', time: '09:00', push: false };
  assert.equal(isBriefDue(cfg, at(21, 9, 0), null), false, '没开开关不生成');
  const on = { ...cfg, enabled: true };
  assert.equal(isBriefDue(on, at(21, 8, 59), null), false, '到点前不生成');
  assert.equal(isBriefDue(on, at(21, 9, 0), null), true, '正好到点要生成');
  assert.equal(isBriefDue(on, at(21, 15, 0), null), true, '过点补一份');
  const done = recordBrief(null, on, at(21, 9, 0));
  assert.equal(isBriefDue(on, at(21, 9, 1), done), false, '今天已生成过不再生成');
  assert.equal(isBriefDue(on, at(21, 23, 59), done), false);
  assert.equal(isBriefDue(on, at(22, 8, 59), done), false, '第二天到点前不生成');
  assert.equal(isBriefDue(on, at(22, 9, 0), done), true, '第二天到点重新生成');
  // 过点后打开应用只补一次（生成后当天不再触发）
  const catchup = recordBrief(null, on, at(21, 14, 0));
  assert.equal(catchup.daily, '2026-12-21');
  assert.equal(isBriefDue(on, at(21, 14, 1), catchup), false);
  // 坏 nowMs 不生成
  for (const bad of [NaN, 0, -1, undefined, null, 'x']) assert.equal(isBriefDue(on, bad, null), false);
});

test('isBriefDue：每周一 —— 本周一没生成过且过了周一 HH:MM 才生成（错过周一补发一次）', () => {
  const on = { enabled: true, freq: 'weekly', time: '09:00', push: false };
  assert.equal(new Date(2026, 11, 21).getDay(), 1, 'fixture 前提：2026-12-21 是周一');
  assert.equal(isBriefDue(on, at(21, 8, 59), null), false);
  assert.equal(isBriefDue(on, at(21, 9, 0), null), true);
  const done = recordBrief(null, on, at(21, 9, 0));
  assert.equal(done.weekly, '2026-12-21');
  assert.equal(done.daily, '', '每周简报不占每日槽位');
  assert.equal(isBriefDue(on, at(21, 23, 0), done), false);
  assert.equal(isBriefDue(on, at(22, 10, 0), done), false, '本周已生成过');
  assert.equal(isBriefDue(on, at(27, 23, 0), done), false, '周日仍属本周');
  assert.equal(isBriefDue(on, at(28, 8, 59), done), false, '下周一到点前');
  assert.equal(isBriefDue(on, at(28, 9, 0), done), true, '下周一到点');
  // 周一整天没打开应用，周二打开：按本周一槽位补一份
  assert.equal(isBriefDue(on, at(22, 10, 0), null), true);
  const late = recordBrief(null, on, at(22, 10, 0));
  assert.equal(late.weekly, '2026-12-21');
  assert.equal(isBriefDue(on, at(22, 10, 1), late), false);
  // 每天模式不受影响
  const daily = recordBrief(null, { ...on, freq: 'daily' }, at(21, 9, 0));
  assert.equal(daily.daily, '2026-12-21');
  assert.equal(daily.weekly, '');
});

test('recordBrief / parseBriefLast / briefLastText：记录合并、坏数据当空、文案带文件名', () => {
  const cfg = { enabled: true, freq: 'daily', time: '09:00', push: false };
  const r1 = recordBrief(null, cfg, at(21, 9, 5), { path: '/Users/x/Downloads/FlowLens-简报-20261221.md' });
  assert.deepEqual(r1, { daily: '2026-12-21', weekly: '', at: at(21, 9, 5), path: '/Users/x/Downloads/FlowLens-简报-20261221.md' });
  // 再记一次不会抹掉另一频率的槽位
  const r2 = recordBrief(r1, { ...cfg, freq: 'weekly' }, at(21, 10, 0), { path: '/tmp/a.md' });
  assert.equal(r2.daily, '2026-12-21');
  assert.equal(r2.weekly, '2026-12-21');
  assert.equal(r2.path, '/tmp/a.md');
  // 落盘失败（没 path）时 path 清空但时间戳保留
  const r3 = recordBrief(r2, cfg, at(22, 9, 0));
  assert.equal(r3.path, '');
  assert.equal(r3.at, at(22, 9, 0));
  // 坏数据
  for (const bad of [null, undefined, '', 'not json', '[]', 42, { daily: 'x', weekly: 7, at: -1, path: 5 }]) {
    const p = parseBriefLast(bad);
    assert.equal(p.daily, '', String(bad));
    assert.equal(p.weekly, '', String(bad));
    assert.equal(p.at, 0, String(bad));
    assert.equal(p.path, '', String(bad));
  }
  assert.equal(parseBriefLast(JSON.stringify(r1)).daily, '2026-12-21');
  assert.equal(briefLastText(null), '还没有生成过简报');
  assert.equal(briefLastText(''), '还没有生成过简报');
  assert.equal(briefLastText(r1), '上次生成：2026-12-21 09:05（FlowLens-简报-20261221.md）');
});

test('briefPushText：整篇截到 3000 字符', () => {
  const md = '甲'.repeat(4500);
  const p = briefPushText(md);
  assert.equal(p.length, 3000);
  assert.equal(p, md.slice(0, 3000));
  assert.equal(briefPushText('短文本'), '短文本');
  assert.equal(briefPushText(null), '');
});

/* ---------- buildBrief ---------- */

function fixture() {
  const nodes = [
    { id: 't_done1', title: '写简报模块', status: 'done', assignee: 'frontend-developer', startedAt: at(21, 9, 0), completedAt: at(21, 10, 30), createdAt: at(20, 9) },
    { id: 't_done2', title: '补既有单测', status: 'done', assignee: 'frontend-developer', startedAt: at(20, 9, 0), completedAt: at(20, 11, 0), createdAt: at(19, 9) },
    { id: 't_run', title: '跑完整验收', status: 'running', assignee: 'backend-dev', startedAt: at(21, 14, 30), createdAt: at(21, 9) },
    { id: 't_blk', title: '等接口', status: 'blocked', assignee: 'backend-dev', createdAt: at(21, 8),
      events: [{ kind: 'blocked', label: '等待依赖', detail: '等后端返回', ts: at(21, 13) }] },
    { id: 't_ready', title: '补单测', status: 'ready', assignee: 'frontend-developer', createdAt: at(21, 9) },
    { id: 't_todo1', title: '写文档', status: 'todo', assignee: 'frontend-developer', createdAt: at(21, 9, 30) },
    { id: 't_todo2', title: '清理日志', status: 'todo', assignee: 'frontend-developer', createdAt: at(21, 10, 0) },
    { id: 't_todo3', title: '改样式', status: 'todo', assignee: 'frontend-developer', createdAt: at(21, 10, 10) },
    { id: 't_todo4', title: '补 README', status: 'todo', assignee: 'frontend-developer', createdAt: at(21, 10, 20) },
    { id: 't_rw', title: '返工任务', status: 'review', assignee: 'backend-dev', runCount: 2, failures: 1, createdAt: at(21, 9),
      runs: [{ status: 'failed', error: '测试挂了' }, { status: 'running' }] },
    { id: 't_arch', title: '归档的', status: 'archived', createdAt: at(1, 9) },
    { id: 't_bnd', title: '项目外', status: 'todo', boundary: true, createdAt: at(1, 9) }
  ];
  const edges = [
    { source: 't_blk', target: 't_ready' },
    { source: 't_ready', target: 't_todo1' }
  ];
  const flow = { nodes, edges };
  const I = computeInsights(flow, NOW);
  const B = computeBottlenecks(flow, NOW);
  const T = Object.assign({}, computeTrends(flow, NOW, 7), cycleStats(nodes, 7, NOW));
  return { flow, I, B, T };
}

test('buildBrief：标题 / 概览 / 今天完成 / 阻塞 / 瓶颈 / 关键路径 / 趋势 / 下一步 全部小节与数字', () => {
  const { flow, I, B, T } = fixture();
  const md = buildBrief({
    board: 'flowlens', project: 'flowlens 主项目', nodes: flow.nodes,
    insights: I, trends: T, bottlenecks: B, nowMs: NOW, freq: 'daily'
  });

  // 标题（看板 / 项目 / 日期）
  assert.ok(md.startsWith('# FlowLens 简报 · flowlens / flowlens 主项目\n'), md.slice(0, 60));
  assert.ok(md.includes('> 日期：2026-12-21（周一）15:00 · 每日简报 · 本机时间'));

  // 概览：总数（不含归档 / 项目外）+ 各状态 + 执行中 + 阻塞 + 完成率
  assert.ok(md.includes('## 概览'));
  assert.ok(md.includes('- 任务总数：10 个（不含归档与项目外）'));
  assert.ok(md.includes('- 各状态：阻塞 1 · 执行中 1 · 待审 1 · 就绪 1 · 待办 4 · 已完成 2'));
  assert.ok(md.includes('- 执行中：1 个（最长已运行 30m）'));
  assert.ok(md.includes('- 阻塞：1 个'));
  assert.ok(md.includes('- 完成率：20%（2 / 10）'));
  assert.ok(!md.includes('t_arch') && !md.includes('t_bnd'), '归档与项目外节点不进简报');

  // 今天完成的任务：只有今天完成的，带用时
  assert.ok(md.includes('## 今天完成的任务（1 个）'));
  assert.ok(md.includes('- `t_done1` 写简报模块 · 10:30（用时 1h 30m）'));
  assert.ok(!md.includes('t_done2'), '昨天完成的不算今天');

  // 阻塞清单（原因 + 已卡时长）
  assert.ok(md.includes('## 阻塞清单（1 个）'));
  assert.ok(md.includes('- [ ] `t_blk` 等接口 — 原因：等待依赖：等后端返回（已卡 2h）'));

  // 瓶颈 Top + 返工
  assert.ok(md.includes('## 瓶颈 Top'));
  assert.ok(md.includes('1. 等后端返回 ×1 次，平均等待 2h'));
  assert.ok(md.includes('返工最多的任务：'));
  assert.ok(md.includes('- `t_rw` 返工任务（运行 2 次，失败 1 次）：测试挂了'));

  // 关键路径剩余（3 步链：t_blk → t_ready → t_todo1）
  assert.ok(md.includes('## 关键路径剩余'));
  assert.ok(md.includes('共 3 步：'));
  assert.ok(md.includes('1. `t_blk` 等接口（阻塞）'));
  assert.ok(md.includes('2. `t_ready` 补单测（就绪）'));
  assert.ok(md.includes('3. `t_todo1` 写文档（待办）'));

  // 趋势：7 天完成数 / 周期中位数 / 按天
  assert.ok(md.includes('## 趋势（近 7 天）'));
  assert.ok(md.includes('- 完成：2 个'));
  assert.ok(md.includes('- 完成周期中位数：1h 45m（P90 2h，样本 2 个）'));
  assert.ok(md.includes('- 按天完成：12-15 0 · 12-16 0 · 12-17 0 · 12-18 0 · 12-19 0 · 12-20 1 · 12-21 1'));

  // 下一步建议：todo / ready 前 5 条（就绪优先；带待解上游数）
  assert.ok(md.includes('## 下一步建议（todo / ready 前 5 条）'));
  assert.ok(md.includes('1. `t_ready` 补单测（就绪 · 还等 1 个上游）'));
  assert.ok(md.includes('2. `t_todo2` 清理日志（待办 · 上游已满足）'));
  assert.ok(md.includes('4. `t_todo4` 补 README（待办 · 上游已满足）'));
  assert.ok(md.includes('5. `t_todo1` 写文档（待办 · 还等 1 个上游）'), '有未完成上游的排最后');
  assert.ok(!md.includes('6. '), '最多 5 条');
  assert.ok(!/\n- `.+\n\d+\. `t_run`/.test(md));
});

test('buildBrief：缺数据 / 空项目时降级不抛错，各小节仍在', () => {
  for (const input of [undefined, null, {}, { nodes: [] }]) {
    const md = buildBrief(input);
    assert.equal(typeof md, 'string');
    for (const h of ['# FlowLens 简报 · 未命名看板 / 未命名项目', '## 概览', '## 今天完成的任务（0 个）',
      '## 阻塞清单（0 个）', '## 瓶颈 Top', '## 关键路径剩余', '## 趋势（近 7 天）', '## 下一步建议（todo / ready 前 5 条）']) {
      assert.ok(md.includes(h), h);
    }
    assert.ok(md.includes('- 各状态：暂无任务'));
    assert.ok(md.includes('- 完成率：0%（0 / 0）'));
    assert.ok(md.includes('- 今天还没有完成的任务'));
    assert.ok(md.includes('- 没有阻塞任务 ✓'));
    assert.ok(md.includes('- 暂无阻塞瓶颈记录'));
    assert.ok(md.includes('- 暂无可计算的关键路径数据'));
    assert.ok(md.includes('- 完成周期中位数：暂无样本'));
    assert.ok(md.includes('- 没有待办 / 就绪任务，当前队列已清空 ✓'));
  }
});

test('buildBrief：没有 insights 时阻塞清单从节点兜底；阻塞超过 20 条只列前 20 条', () => {
  const nodes = [
    { id: 't_b1', title: '卡住的任务', status: 'blocked', createdAt: at(21, 9) },
    { id: 't_b2', title: '另一个卡点', status: 'blocked', createdAt: at(21, 9) }
  ];
  const md = buildBrief({ board: 'b', project: 'p', nodes, nowMs: NOW });
  assert.ok(md.includes('## 阻塞清单（2 个）'));
  assert.ok(md.includes('- [ ] `t_b1` 卡住的任务 — 原因：等待处理'));
  assert.ok(md.includes('- 阻塞：2 个'));

  const many = Array.from({ length: 22 }, (_, i) => ({
    id: 't_x' + i, title: '阻塞' + i, status: 'blocked', createdAt: at(21, 9)
  }));
  const m2 = buildBrief({ board: 'b', project: 'p', nodes: many, nowMs: NOW });
  assert.ok(m2.includes('## 阻塞清单（22 个）'));
  assert.ok(m2.includes('`t_x19`'));
  assert.ok(!m2.includes('`t_x20`'), '第 21 条起折叠');
  assert.ok(m2.includes('- …另有 2 个阻塞任务（见应用内「体检」）'));
});

test('buildBrief：insights.next 未覆盖满 5 条时用节点补足；只挑 todo / ready', () => {
  const nodes = [
    { id: 't_s', title: '已排期', status: 'scheduled', createdAt: at(21, 8) },
    { id: 't_r1', title: '就绪一', status: 'ready', createdAt: at(21, 9) },
    { id: 't_t1', title: '待办一', status: 'todo', createdAt: at(21, 10) },
    { id: 't_t2', title: '待办二', status: 'todo', createdAt: at(21, 11) },
    { id: 't_t3', title: '待办三', status: 'todo', createdAt: at(21, 12) },
    { id: 't_t4', title: '待办四', status: 'todo', createdAt: at(21, 13) },
    { id: 't_t5', title: '待办五', status: 'todo', createdAt: at(21, 14) },
    { id: 't_run', title: '在跑', status: 'running', createdAt: at(21, 8) }
  ];
  // insights.next 只给了 2 条（例如体检截断），其余应从节点按 createdAt 补到 5 条
  const insights = {
    next: [
      { id: 't_r1', title: '就绪一', status: 'ready', pending: [] },
      { id: 't_s', title: '已排期', status: 'scheduled', pending: [] }
    ]
  };
  const md = buildBrief({ board: 'b', project: 'p', nodes, insights, nowMs: NOW });
  assert.ok(md.includes('1. `t_r1` 就绪一（就绪 · 上游已满足）'));
  assert.ok(md.includes('2. `t_t1` 待办一（待办）'));
  assert.ok(md.includes('5. `t_t4` 待办四（待办）'));
  assert.ok(!md.includes('t_t5'), '最多 5 条');
  assert.ok(!md.includes('t_s'), '已排期不进下一步建议');
  assert.ok(!md.includes('t_run'));
  // 一条 todo/ready 都没有 → 清空提示
  const empty = buildBrief({ board: 'b', project: 'p', nodes: [{ id: 'd', title: '完了', status: 'done', completedAt: at(20, 9) }], nowMs: NOW });
  assert.ok(empty.includes('- 没有待办 / 就绪任务，当前队列已清空 ✓'));
});

test('buildBrief：标题里的换行 / 反引号被压平，每周频率标在日期行', () => {
  const nodes = [
    { id: 't_a', title: '第一行\n第二行`带反引号`', status: 'todo', createdAt: at(21, 9) }
  ];
  const md = buildBrief({ board: '看板\nA', project: '项目`B', nodes, nowMs: NOW, freq: 'weekly' });
  assert.ok(md.includes('# FlowLens 简报 · 看板 A / 项目\'B'));
  assert.ok(md.includes('· 每周一简报 · 本机时间'), 'weekly 频率标签');
  const line = md.split('\n').find(l => l.includes('t_a') && l.includes('第一行'));
  assert.ok(line && line.includes("第一行 第二行'带反引号'"), line);
  assert.ok(!md.includes('\n\n第二行'), '标题换行被压平，不破坏 Markdown 结构');
});

test('buildBrief：趋势缺 medianMs / buckets 时给出兜底文案；关键路径为空时说已清空', () => {
  const md = buildBrief({
    board: 'b', project: 'p', nodes: [], nowMs: NOW,
    trends: { days: 7, medianMs: 3600_000, p90Ms: null, completed: 3 },
    insights: { critical: { length: 0, ids: [] } }
  });
  assert.ok(md.includes('- 完成：0 个'));
  assert.ok(md.includes('- 完成周期中位数：1h（样本 3 个）'));
  assert.ok(md.includes('- 没有剩余关键路径（相关任务都已完成）✓'));
});
