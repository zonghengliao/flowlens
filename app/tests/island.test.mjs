// 灵动岛摘要纯函数 + 接线契约单测：node --test tests/（全部虚构数据，不读真实看板）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ringPct, ringGeometry, islandSummary, trayTitle, islandAlerts, durText, RING_SMALL_R, RING_BIG_R
} from '../src/island-core.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

/* 虚构看板：5 个在范围内（done 2 / running 1 / blocked 1 / todo 1）+ archived 1 + boundary 1 + 僵尸(running+orphan) 1 */
function flowFixture() {
  return {
    board: 'dev',
    project: 'p1',
    nodes: [
      { id: 't_a', title: '完成 A', status: 'done', startedAt: 100, completedAt: 200 },
      { id: 't_b', title: '完成 B', status: 'done', startedAt: 110, completedAt: 210 },
      { id: 't_c', title: '正在跑 C', status: 'running', startedAt: 300, orphan: false },
      { id: 't_d', title: '阻塞 D', status: 'blocked', startedAt: 120 },
      { id: 't_e', title: '待办 E', status: 'todo' },
      { id: 't_x', title: '归档 X', status: 'archived' },
      { id: 'out', title: '项目外边界', status: 'running', boundary: true },
      { id: 't_z', title: '僵尸 Z', status: 'running', orphan: true, startedAt: 900 },
    ],
    edges: [],
  };
}

function liveFixture() {
  return {
    running: [
      { state: 'running', title: '会话一', profile: 'frontend-developer', source: 'kanban', taskId: 't_c', startedAt: 1000 },
      { state: 'running', title: '会话二', profile: 'backend-developer', source: 'local', startedAt: 900 },
    ],
    errors: [
      { state: 'failed', title: '挂了', profile: 'researcher', source: 'cron', activityAt: 500 },
    ],
  };
}

/* ---------------- ringPct ---------------- */

test('ringPct：0/0 无任务时是 0（不能是 NaN）', () => {
  assert.equal(ringPct(0, 0), 0);
  assert.equal(ringPct(0, 7), 0);
});

test('ringPct：半 / 满 / 常见分数', () => {
  assert.equal(ringPct(1, 2), 50);
  assert.equal(ringPct(3, 4), 75);
  assert.equal(ringPct(7, 7), 100);
  near(ringPct(3, 7), 300 / 7);
});

test('ringPct：done > total 夹紧到 100，不画超一圈', () => {
  assert.equal(ringPct(9, 7), 100);
  assert.equal(ringPct(1000, 1), 100);
});

test('ringPct：脏输入（负数 / 字符串 / null / NaN）', () => {
  assert.equal(ringPct(-1, 7), 0);
  assert.equal(ringPct(3, -7), 0);
  assert.equal(ringPct(3, 0), 0);
  assert.equal(ringPct('2', '4'), 50);       // 数字字符串照样能算
  assert.equal(ringPct(null, null), 0);
  assert.equal(ringPct(undefined, 10), 0);
  assert.equal(ringPct(NaN, 10), 0);
  assert.equal(ringPct(3, Infinity), 0);
});

/* ---------------- ringGeometry ---------------- */

test('ringGeometry：周长 = 2πr，offset 跟百分比互余', () => {
  const g0 = ringGeometry(0, RING_SMALL_R);
  const g50 = ringGeometry(50, RING_SMALL_R);
  const g100 = ringGeometry(100, RING_SMALL_R);
  near(g0.c, 2 * Math.PI * RING_SMALL_R);
  near(g0.offset, g0.c);                 // 0% → 整圈都藏在 offset 里
  near(g50.offset, g50.c / 2);
  near(g100.offset, 0);
  assert.equal(g0.c, g100.c);
});

test('ringGeometry：越界 / 脏输入夹紧，默认半径与自定义半径', () => {
  assert.equal(ringGeometry(150, RING_BIG_R).offset, 0);
  assert.equal(ringGeometry(-20, RING_BIG_R).offset, ringGeometry(0, RING_BIG_R).c);
  assert.equal(ringGeometry('abc', 10).offset, ringGeometry(0, 10).c);
  assert.equal(ringGeometry(NaN).offset, ringGeometry(0).c);
  near(ringGeometry(100, 12).c, 2 * Math.PI * 12);
  // 半径非法时退回默认半径
  near(ringGeometry(50, 0).c, 2 * Math.PI * RING_SMALL_R);
});

/* ---------------- islandSummary ---------------- */

test('islandSummary：统计口径与体检一致（不含 archived / boundary；orphan 不算执行中）', () => {
  const s = islandSummary(flowFixture(), liveFixture());
  assert.equal(s.hasFlow, true);
  assert.equal(s.total, 6);           // done 2 + running 1 + blocked 1 + todo 1 + 僵尸 1（archived / boundary 不算）
  assert.equal(s.done, 2);
  assert.equal(s.running, 1);         // 只算 t_c；t_z 是僵尸、out 是边界
  assert.equal(s.blocked, 1);
  assert.equal(s.zombie, 1);
  assert.equal(s.runningLive, 2);
  assert.equal(s.err, 1);
  near(s.pct, ringPct(2, 6));
  assert.equal(Math.round(s.pct), 33);
});

test('islandSummary：当前执行任务标题取最近开始的 running 任务', () => {
  const f = flowFixture();
  f.nodes.push({ id: 't_new', title: '新任务  ', status: 'running', startedAt: 500 });
  const s = islandSummary(f, liveFixture());
  assert.equal(s.curTitle, '新任务');  // 空白被压平
  assert.equal(s.curId, 't_new');
  assert.equal(s.running, 2);
});

test('islandSummary：看板没有 running 时标题退回活动会话；两者都没数据为空串', () => {
  const f = flowFixture();
  f.nodes = f.nodes.filter(n => n.id !== 't_c');
  const s = islandSummary(f, liveFixture());
  assert.equal(s.running, 0);
  assert.equal(s.curTitle, '会话一');
  assert.equal(s.curId, 't_c');

  const none = islandSummary({ nodes: [] }, { running: [], errors: [] });
  assert.equal(none.curTitle, '');
  assert.equal(none.curId, '');
  assert.equal(none.total, 0);
  near(none.pct, 0);
});

test('islandSummary：flow 为 null（还没取到 / 读取失败）时退回活动会话口径', () => {
  const s = islandSummary(null, liveFixture());
  assert.equal(s.hasFlow, false);
  assert.equal(s.total, 0);
  assert.equal(s.done, 0);
  assert.equal(s.pct, 0);
  assert.equal(s.running, 0);
  assert.equal(s.runningLive, 2);
  assert.equal(s.err, 1);
  assert.equal(s.curTitle, '会话一');
});

test('islandSummary：live 为 null 也能只靠看板出数', () => {
  const s = islandSummary(flowFixture(), null);
  assert.equal(s.hasFlow, true);
  assert.equal(s.done, 2);
  assert.equal(s.runningLive, 0);
  assert.equal(s.err, 0);
  assert.equal(s.curTitle, '正在跑 C');  // 看板自己就有标题
  assert.equal(s.curId, 't_c');
});

test('islandSummary：脏数据不抛（nodes 里混 null / 缺 status）', () => {
  const s = islandSummary({ nodes: [null, { id: 'a' }, { id: 'b', status: 'done' }] }, undefined);
  assert.equal(s.hasFlow, true);
  assert.equal(s.total, 2);
  assert.equal(s.done, 1);
  assert.equal(ringPct(s.done, s.total), 50);
  // flow 不是对象但带 nodes（坏数据）→ hasFlow=false，不崩
  assert.equal(islandSummary({}, null).hasFlow, false);
  assert.equal(islandSummary({ nodes: 'x' }, null).hasFlow, false);
});

/* ---------------- 接线契约（不跑 Tauri，只查源码有没有接上） ---------------- */

test('回归：灵动岛进度环 / 执行中数量 / 阻塞红点 接线', () => {
  const html = fs.readFileSync(new URL('../island.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/island.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/island.css', import.meta.url), 'utf8');
  const core = fs.readFileSync(new URL('../src/island-core.js', import.meta.url), 'utf8');
  // 纯函数模块不引 Tauri / DOM，Node 可直接 import
  assert.ok(!/from '@tauri-apps/.test(core) && !/document\./.test(core), 'island-core.js 保持纯函数（无 Tauri / DOM）');
  // 数据：继续轮询 list_live，新增 get_flow（跟着 fl.v1 的当前看板项目）
  assert.ok(js.includes("invoke('list_live')"), '保留活动会话轮询');
  assert.ok(js.includes("invoke('get_flow'"), '新增 get_flow 取看板数据');
  assert.ok(js.includes("invoke('list_boards')") && js.includes("invoke('list_projects'"), '无 fl.v1 选择时按 list_boards / list_projects 兜底');
  assert.ok(js.includes("localStorage.getItem('fl.v1')"), '跟随主窗口当前看板 / 项目（fl.v1）');
  assert.ok(js.includes('setInterval(refresh, 1500)'), '轮询节奏不变（1.5s）');
  // 进度环：SVG circle + ringGeometry 写 dasharray/dashoffset
  assert.ok(html.includes('id="ringFill"') && html.includes('id="ringFillBig"'), '胶囊小环 + 面板大环都有 SVG fill 圆');
  assert.ok(html.includes('class="ring-bg"') && html.includes('class="ring-fg"') && html.includes('viewBox="0 0 18 18"') && html.includes('viewBox="0 0 30 30"'),
    '进度环用 SVG circle（底环 + 进度环，两套尺寸）');
  assert.ok(js.includes("setAttribute('stroke-dasharray'") && js.includes("setAttribute('stroke-dashoffset'"), '用 stroke-dasharray / dashoffset 画进度');
  assert.ok(js.includes('ringGeometry(') && js.includes('islandSummary('), 'island.js 用纯函数算百分比与摘要');
  // 数字与文案
  assert.ok(html.includes('id="prog"') && js.includes('class="of"') && css.includes('.prog'), '胶囊有「3/7」完成/总数');
  assert.ok(js.includes('完成 ') && js.includes('总 '), '展开面板用中文语义「N 完成 / M 总」');
  assert.ok(js.includes('执行中') && js.includes('class="bd"'), '执行中数量 + 阻塞红点');
  assert.ok(js.includes('class="bang"'), '报错会话红色徽标');
  assert.ok(js.includes('cur-t') && js.includes('esc(s.curTitle)'), '当前执行任务标题（转义后输出，超长省略）');
  assert.ok(js.includes('空闲 · 无执行中任务') && js.includes('空闲 · 无运行中会话'), '看板空态与原活动会话空态文案都在');
  // 样式：新组件都落到 island.css，并用主题变量
  for (const k of ['.ring{', '.ring.full', '.ring.big', '.prog{', '.sum .cur-t', '.sum .cnt', '.sum .bd', '.sum .bang', '.phead{', '.phead-l1', '.phead-l2']) {
    assert.ok(css.includes(k), 'island.css 有 ' + k);
  }
  assert.ok(css.includes('var(--ok)') && css.includes('--ok:#4E9A6B') && css.includes('--ok:#5FB07F'), '完成率 100% 变绿，亮 / 暗主题都有 --ok');
  assert.ok(css.includes('[hidden]{display:none !important}'), 'hidden 能压过 .ring / .phead 的 display');
  // 不破坏原有窗口尺寸 / 拖动 / 点击行为
  assert.ok(js.includes('const W_COLLAPSED = 348') && js.includes('const W_EXPANDED = 408'), '折叠 / 展开宽度不动');
  assert.ok(html.includes('data-tauri-drag-region') && html.includes('id="chevBtn"') && html.includes('id="winBtn"') && html.includes('id="quitBtn"'), '拖动区与三个按钮都保留');
  assert.ok(html.includes('id="liveBody"'), '活动会话面板保留（liveGroupsHtml 照旧渲染）');
  assert.ok(js.includes('liveGroupsHtml(data || { running: [], errors: [] }, { showEmptyErr: true })'), '展开面板仍是同一套 live-ui 渲染');
  assert.ok(js.includes("$wrap.classList.toggle('expanded', expanded)") && js.includes("invoke('island_layout'") && js.includes("invoke('island_after_move')"),
    '展开逻辑 / 窗口摆位 / 拖动吸附都未动');
});

/* ---------------- 托盘标题文案（FlowLens-20） ---------------- */

test('trayTitle：执行中数量 → `▶ N`，0 / 无数据 → 空串', () => {
  assert.equal(trayTitle(flowFixture()), '▶ 1'); // 只有 t_c 算执行中（boundary / orphan / archived 都不算）
  const two = flowFixture();
  two.nodes.push({ id: 't_f', title: '又在跑 F', status: 'running', startedAt: 400, orphan: false });
  assert.equal(trayTitle(two), '▶ 2');
  assert.equal(trayTitle({ nodes: [{ id: 'a', title: '完成', status: 'done' }, { id: 'b', title: '待办', status: 'todo' }] }), '');
  // 只认真执行：僵尸认领 / 项目外边界 / 归档都不计入
  assert.equal(trayTitle({ nodes: [{ id: 'z', title: '僵尸', status: 'running', orphan: true }] }), '');
  assert.equal(trayTitle({ nodes: [{ id: 'o', title: '项目外', status: 'running', boundary: true }] }), '');
  assert.equal(trayTitle({ nodes: [{ id: 'x', title: '归档', status: 'archived' }] }), '');
  // 脏数据不崩
  assert.equal(trayTitle(null), '');
  assert.equal(trayTitle(undefined), '');
  assert.equal(trayTitle({ nodes: 'x' }), '');
  assert.equal(trayTitle({ nodes: [null, 3, { status: 'running', id: 'ok' }] }), '▶ 1');
  // 与灵动岛同一个 running 口径
  const f = flowFixture();
  assert.equal(islandSummary(f, null).running, 1);
  assert.equal(trayTitle(f), '▶ ' + islandSummary(f, null).running);
});

test('接线：托盘标题命令 set_tray_title 在主窗口 / 灵动岛轮询后更新（0 为空串）', () => {
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const island = fs.readFileSync(new URL('../src/island.js', import.meta.url), 'utf8');
  for (const [name, src] of [['main.js', main], ['island.js', island]]) {
    assert.ok(src.includes("invoke('set_tray_title'"), name + " 应调用 set_tray_title");
    assert.ok(src.includes('trayTitle('), name + ' 应复用 trayTitle 纯函数');
    assert.ok(/\{ text: trayTitle\([^)]*\) \}/.test(src), name + ' 参数名为 text');
  }
  // main.js：apply() 末尾与空看板分支都同步；独立窗口与浏览器预览不写
  const applyFn = main.slice(main.indexOf('function apply(d, refit)'), main.indexOf('async function loadFlow(refit)'));
  assert.ok(applyFn.includes('syncTrayTitle();'), 'apply() 每轮重绘后同步托盘标题');
  assert.ok(main.includes('if (!isTauri || DET.detached) return;'), '独立窗口 / 非 Tauri 不写托盘标题');
  const emptyFn = main.slice(main.indexOf('function showEmptyBoard(slug)'), main.indexOf('/* ---------- 活动会话'));
  assert.ok(emptyFn.includes('syncTrayTitle();'), '空看板也把执行中数量清零');
  // island.js：只在重绘（sig 变化）时同步，避免每 1.5s 无谓调用
  const renderFn = island.slice(island.indexOf('function render(s)'), island.indexOf('function sigOf(s)'));
  assert.ok(renderFn.includes('syncTrayTitle();'), '灵动岛重绘时同步托盘标题');
  // 失败静默：两处都 catch
  assert.ok(main.includes("invoke('set_tray_title', { text: trayTitle(D) }).catch(() => {})"));
  assert.ok(island.includes("invoke('set_tray_title', { text: trayTitle(flow) }).catch(() => {})"));
});

test('islandSummary：卡死雷达 stuck / slow 计数（FlowLens-51）', async () => {
  const { islandSummary } = await import('../src/island-core.js');
  const stall = { items: [{ level: 'stalled' }, { level: 'orphan' }, { level: 'slow' }, { level: 'slow' }, { level: 'ok' }] };
  const s = islandSummary(flowFixture(), liveFixture(), stall);
  assert.equal(s.stuck, 2);
  assert.equal(s.slow, 2);
  const none = islandSummary(flowFixture(), liveFixture());
  assert.equal(none.stuck, 0);
  assert.equal(none.slow, 0);
  const bad = islandSummary(flowFixture(), liveFixture(), { items: 'x' });
  assert.equal(bad.stuck, 0);
});

/* ---------------- FlowLens-54 灵动岛 2.0 ---------------- */

test('durText：秒 → 秒 / 分钟 / 小时 / 天，脏输入空串', () => {
  assert.equal(durText(0), '0 秒');
  assert.equal(durText(45), '45 秒');
  assert.equal(durText(60), '1 分钟');
  assert.equal(durText(600), '10 分钟');
  assert.equal(durText(3600), '1.0 小时');
  assert.equal(durText(90000), '1.0 天');
  assert.equal(durText(-1), '');
  assert.equal(durText('x'), '');
  assert.equal(durText(null), '');
});

test('islandAlerts：卡死优先（孤儿 > 停滞，同级按空闲时长降序）→ 阻塞项在后', () => {
  const flow = flowFixture();
  // 真实后端 StallItem 是 camelCase（taskId / idleSecs）；这里必须用真实序列化形状。
  const stall = { items: [
    { taskId: 's_slow', level: 'slow', idleSecs: 999 },
    { taskId: 's_st', title: '停滞 1', level: 'stalled', idleSecs: 120 },
    { taskId: 's_or', title: '  孤儿   任务  ', level: 'orphan', idleSecs: 30 },
    { taskId: 's_st2', title: '', level: 'stalled', idleSecs: 900 },
    { taskId: 's_ok', level: 'ok' },
  ] };
  const a = islandAlerts(flow.nodes.filter(n => n.status !== 'archived' && !n.boundary), stall);
  assert.deepEqual(a.map(x => x.kind + ':' + x.id), ['stuck:s_or', 'stuck:s_st2', 'stuck:s_st', 'blocked:t_d']);
  assert.ok(a.every(x => x.id), '每条告警都要带非空 id：点击告警项靠它定位任务（空 id 会被 openTask 直接丢弃）');
  // 孤儿 run 的说明 / 标题清洗 / 空标题退回 id / 阻塞说明
  assert.equal(a[0].detail, '孤儿认领');
  assert.equal(a[0].title, '孤儿 任务');
  assert.equal(a[1].detail, '停滞 15 分钟');
  assert.equal(a[1].title, 's_st2');
  assert.equal(a[2].detail, '停滞 2 分钟');
  assert.equal(a[3].title, '阻塞 D');
  assert.equal(a[3].detail, '等人工处理');
  // 摘要里 alert = 第一项；没告警时 alert 为 null
  const s = islandSummary(flow, null, stall);
  assert.equal(s.alert.kind, 'stuck');
  assert.equal(s.alert.id, 's_or');
  assert.equal(s.alerts.length, 4);
  const clean = islandSummary({ nodes: [{ id: 'a', title: 'A', status: 'todo' }] }, null, null);
  assert.deepEqual(clean.alerts, []);
  assert.equal(clean.alert, null);
  // 脏数据不崩
  assert.deepEqual(islandAlerts(null, { items: 'x' }), []);
  assert.deepEqual(islandAlerts([{ id: 'b', status: 'blocked', title: 'x'.repeat(200) }], null)[0].title.length, 80);
  // 兼容旧 snake_case 夹具 / 旧缓存：id 与 idle 仍然能取到
  const legacyShape = islandAlerts(flow.nodes.filter(n => n.status !== 'archived' && !n.boundary), { items: [{ task_id: 's_legacy', title: '旧形状', level: 'stalled', idle_secs: 600 }] });
  assert.equal(legacyShape[0].id, 's_legacy');
  assert.equal(legacyShape[0].detail, '停滞 10 分钟');
  assert.ok(legacyShape[0].id, '旧 snake_case 形状同样要有可点击的非空 id');
});

test('接线（FlowLens-54）：胶囊优先显示告警 + 面板告警项点击直达主窗抽屉 + 按显示器记位置', () => {
  const html = fs.readFileSync(new URL('../island.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/island.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/island.css', import.meta.url), 'utf8');
  const rs = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  // 胶囊：告警优先于当前执行标题
  const pill = js.slice(js.indexOf('function renderPill(s)'), js.indexOf('function renderPhead(s)'));
  assert.ok(pill.includes('if (s.alert)') && pill.indexOf('if (s.alert)') < pill.indexOf('else if (s.curTitle)'), '胶囊先判 s.alert 再退回 curTitle');
  assert.ok(pill.includes('卡死') && pill.includes('阻塞') && pill.includes('class="alert-t'), '胶囊告警标题带卡死 / 阻塞语义');
  // 面板：告警列表 + 点击直达主窗抽屉
  assert.ok(html.includes('id="alerts"') && html.indexOf('id="alerts"') < html.indexOf('id="liveBody"'), '面板告警区在活动会话列表之前');
  assert.ok(js.includes('function renderAlerts(s)') && js.includes('data-id="') && js.includes("closest('.alit')"), '告警项带 data-id 并监听点击');
  assert.ok(js.includes(`data-id="' + esc(a.id) + '"`), 'data-id 直接取告警项的 id（camelCase taskId / 旧 task_id 都要能取到）');
  assert.ok(js.includes('if (!id) return;'), 'openTask 对空 id 早退：告警 id 必须非空，否则点击不生效');
  assert.ok(js.includes("invoke('island_open_task', { id: String(id) })") && js.includes("setActive(false)"), '点击隐藏岛并调 island_open_task');
  assert.ok(/function render\(s\)[\s\S]*renderAlerts\(s\);/.test(js), '每轮重绘都刷新告警区');
  assert.ok(js.includes("s.alerts || []") && js.includes('a.detail'), '告警内容进帧签名，变化才重绘');
  assert.ok(css.includes('.sum .alert-t') && css.includes('.alit') && css.includes('.alit.stk') && css.includes('.alit.blk'), '告警胶囊 / 列表样式在 island.css');
  // 后端：直达主窗 + fl:locate（与通知点击同口径）
  const cmd = rs.slice(rs.indexOf('fn island_open_task('), rs.indexOf('fn island_visible('));
  assert.ok(rs.includes('#[tauri::command]\nfn island_open_task('), '注册 island_open_task 命令');
  assert.ok(cmd.includes('island') && cmd.includes('hide()'), '先藏灵动岛');
  assert.ok(cmd.includes('main.show()') && cmd.includes('set_focus()'), '显示并聚焦主窗');
  assert.ok(cmd.includes('app.emit("fl:locate", id)'), '发 fl:locate 让主窗开抽屉');
  // 多显示器位置记忆：后端返回 display + 相对坐标；前端 byDisplay 分开存
  assert.ok(rs.includes('fn display_key(') && rs.includes('display: String'), 'IslandRect 带 display，显示器 key 纯函数');
  assert.ok(rs.includes('rect_of(win, snap, &wa)') && rs.includes('(p.x as f64 - wa.x) / scale'), 'rect x/y 相对当前显示器工作区');
  const gen = rs.slice(rs.indexOf('generate_handler!['), rs.indexOf('generate_handler![') + 4000);
  assert.ok(/island_open_task/.test(gen), 'island_open_task 在 generate_handler 里');
  assert.ok(js.includes('byDisplay') && js.includes('function remember(r)') && js.includes('function memFor(d)'), '前端按显示器分别记位置');
  assert.ok(js.includes("invoke('island_layout', { width: W, height: h, snap: false, x: null, y: null })") && js.includes('!curDisplay'), '首轮先拿显示器 key 再按该屏记忆落位');
  assert.ok(js.includes("const m = memFor(curDisplay) ||") && js.includes("snap: true, x: null, y: null"), '新屏无记忆默认吸顶居中');
  assert.ok(js.includes('if (r) remember(r);') && js.includes("pos.byDisplay['']"), '拖动落稳后记住并按屏存储 / 兼容旧格式');
});
