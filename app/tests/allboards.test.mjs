// 跨看板总览单测：纯函数（allboards.js）+ 源码契约（index.html / main.js / styles.css）
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { boardDisplayName, statusCounts, allBoardsRows, allBoardsHtml, BOARD_STATUS_ORDER, BOARD_STATUS_LABEL } from '../src/allboards.js';

const BOARDS = [
  {
    slug: 'flowlens', path: '/tmp/kanban/boards/flowlens/kanban.db',
    statuses: [
      { status: 'done', count: 12 }, { status: 'running', count: 2 },
      { status: 'blocked', count: 1 }, { status: 'todo', count: 3 }
    ]
  },
  {
    slug: 'ops-hub', path: '/tmp/kanban/boards/ops-hub/kanban.db',
    statuses: [
      { status: 'todo', count: 1 }, { status: 'running', count: 4 },
      { status: 'strange_new', count: 2 }, { status: 'zero_status', count: 0 }
    ]
  },
  { slug: 'empty-board', path: '/tmp/kanban/boards/empty-board/kanban.db', statuses: [] }
];

test('boardDisplayName：有名称用名称，缺省按 slug 转 Title Case（与后端 create_board 同口径）', () => {
  assert.equal(boardDisplayName('flowlens', 'FlowLens'), 'FlowLens');
  assert.equal(boardDisplayName('ops-hub', '  '), 'Ops Hub');
  assert.equal(boardDisplayName('ops-hub', null), 'Ops Hub');
  assert.equal(boardDisplayName('stock-analysis', undefined), 'Stock Analysis');
  assert.equal(boardDisplayName('', ''), '');
  assert.equal(boardDisplayName('a--b', ''), 'A B');
});

test('statusCounts：只留 count>0，重复状态累加，脏数据不炸', () => {
  const m = statusCounts([
    { status: 'done', count: 2 }, { status: 'done', count: 3 },
    { status: 'todo', count: 0 }, { status: 'bad', count: -4 },
    { status: null, count: 9 }, null, { count: 1 }
  ]);
  assert.equal(m.get('done'), 5);
  assert.equal(m.has('todo'), false);
  assert.equal(m.has('bad'), false);
  assert.equal(m.size, 1);
  assert.equal(statusCounts(null).size, 0);
  assert.equal(statusCounts('oops').size, 0);
});

test('allBoardsRows：每行带 slug / 名称 / 项目数 / 各状态计数 chips，当前看板打标', () => {
  const counts = { flowlens: 3, 'ops-hub': 0, 'empty-board': null };
  const rows = allBoardsRows(BOARDS, counts, 'flowlens');
  assert.equal(rows.length, 3, '看板顺序保持后端返回顺序');

  const r0 = rows[0];
  assert.equal(r0.slug, 'flowlens');
  assert.equal(r0.name, 'Flowlens', '本地 BoardInfo 没有 name 时回落到 slug 的 Title Case');
  assert.equal(r0.path, BOARDS[0].path);
  assert.equal(r0.current, true);
  assert.equal(r0.projects, 3);
  assert.equal(r0.total, 18);
  assert.equal(r0.running, 2);
  assert.equal(r0.blocked, 1);
  assert.equal(r0.todo, 3);
  assert.equal(r0.done, 12);
  assert.deepEqual(r0.chips.map(c => c.key), ['running', 'blocked', 'todo', 'done'], 'chips 按固定展示顺序');
  assert.deepEqual(r0.chips.map(c => c.label), ['执行中', '阻塞', '待办', '已完成']);
  assert.deepEqual(r0.chips.map(c => c.count), [2, 1, 3, 12]);

  const r1 = rows[1];
  assert.equal(r1.name, 'Ops Hub');
  assert.equal(r1.current, false);
  assert.equal(r1.projects, 0, '0 个项目是合法值，不是缺省');
  assert.equal(r1.total, 7);
  assert.deepEqual(r1.chips.map(c => c.key), ['running', 'todo', 'strange_new'], '未知状态补在后面，count=0 的不显示');
  assert.equal(r1.chips[2].label, 'strange_new', '未知状态直接用原始 key 当标签');

  const r2 = rows[2];
  assert.equal(r2.projects, null, '项目数读取失败（null）保持 null');
  assert.equal(r2.total, 0);
  assert.equal(r2.chips.length, 0);
  assert.equal(r2.done, 0);
});

test('allBoardsRows：入参容错（空看板列表 / 缺 projectCounts / 缺 statuses）', () => {
  assert.deepEqual(allBoardsRows(null, {}, 'x'), []);
  const rows = allBoardsRows([{ slug: 'solo' }], undefined, 'other');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].projects, null);
  assert.equal(rows[0].total, 0);
  assert.equal(rows[0].current, false);
  assert.deepEqual(rows[0].chips, []);
  // 非法项目数（负数 / NaN / 字符串）一律当作未知
  const bad = allBoardsRows([{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }], { a: -1, b: NaN, c: '2' }, 'a');
  assert.deepEqual(bad.map(r => r.projects), [null, null, null]);
});

test('allBoardsHtml：加载中 / 空 / 错误三态中文文案', () => {
  const loading = allBoardsHtml({ phase: 'loading' });
  assert.ok(loading.includes('正在读取看板列表'));
  const err = allBoardsHtml({ phase: 'error', err: '连接被拒绝 <timeout>' });
  assert.ok(err.includes('读取看板失败'));
  assert.ok(err.includes('连接被拒绝 &lt;timeout&gt;'), '错误文案要转义');
  assert.ok(err.includes('class="abstate bad"'));
  const empty = allBoardsHtml({ phase: 'ready', rows: [] });
  assert.ok(empty.includes('还没有任何看板'));
  assert.ok(!empty.includes('ablist'));
});

test('allBoardsHtml：ready 渲染行（当前看板高亮 / 项目数 / chips / 转义）', () => {
  const rows = allBoardsRows(BOARDS, { flowlens: 3, 'ops-hub': 0, 'empty-board': null }, 'flowlens');
  const html = allBoardsHtml({ phase: 'ready', rows });
  assert.ok(html.includes('class="ablist"'));
  assert.ok(html.includes('class="abrow cur" data-slug="flowlens" aria-current="true"'), '当前看板要高亮 + aria-current');
  assert.ok(html.includes('class="abrow" data-slug="ops-hub"'), '非当前看板不加 cur / aria-current');
  assert.ok(!html.includes('data-slug="ops-hub" aria-current'));
  assert.ok(html.includes('<span class="abtag">当前</span>'));
  assert.ok(html.includes('<span class="abslug">flowlens</span>'));
  assert.ok(html.includes('<b>Flowlens</b>'));
  assert.ok(html.includes('<span class="abproj" title="该看板已注册项目数"><b>3</b><span>项目</span></span>'));
  assert.ok(html.includes('<span class="abproj na" title="项目数读取失败"><b>—</b><span>项目</span></span>'));
  assert.ok(html.includes('style="--c:var(--st-running)"') && html.includes('style="--c:var(--st-done)"'));
  assert.ok(html.includes('执行中 <b>2</b>'));
  assert.ok(html.includes('已完成 <b>12</b>'));
  assert.ok(html.includes('class="abchip none">暂无任务'), '无任务看板给「暂无任务」');
  // 未知状态不写 --st- 主题色（否则 CSS 变量解析失败会掉色），回落中性色
  assert.ok(html.includes('class="abchip" title="strange_new 2"><i></i>strange_new <b>2</b></span>'));
  assert.ok(!html.includes('--c:var(--st-strange_new)'));
  // 计数与文案对得上：每个状态恰好一个 chip
  assert.equal((html.match(/class="abchip"/g) || []).length, rows.reduce((a, r) => a + r.chips.length, 0));
});

test('allBoardsHtml：slug / 名称里的特殊字符必须转义', () => {
  const rows = allBoardsRows([{ slug: 'x"y<script>', statuses: [{ status: 'done', count: 1 }] }], { 'x"y<script>': 1 }, 'x"y<script>');
  const html = allBoardsHtml({ phase: 'ready', rows });
  assert.ok(html.includes('data-slug="x&quot;y&lt;script&gt;"'));
  assert.ok(html.includes('title="切换到看板 X&quot;y&lt;script&gt;（x&quot;y&lt;script&gt;） · 共 1 个任务"'));
  assert.ok(!html.includes('<script>'));
  // 状态标签表与展示顺序一致，防止有人加了顺序忘了文案
  for (const k of BOARD_STATUS_ORDER) assert.equal(typeof BOARD_STATUS_LABEL[k], 'string');
});

test('接入契约：index.html 弹窗结构 + main.js 入口/数据/点击切换 + styles.css 样式', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

  // 1) 弹窗骨架：id / role / aria-modal / aria-labelledby
  assert.ok(html.includes('id="allBoardsMask"'));
  assert.ok(/class="modal allboards"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="abTitle"/.test(html));
  for (const id of ['abTitle', 'abSub', 'abBody', 'abX', 'abReload']) assert.ok(html.includes('id="' + id + '"'), '缺少 #' + id);

  // 2) 菜单入口：「看板总览…」插在「新建看板…」之前，走 openMenu 的 items
  assert.ok(js.includes('看板总览…'));
  assert.ok(js.includes('看板总览…') && js.indexOf("'<b>看板总览…</b>") < js.indexOf("'<b>＋ 新建看板…</b>"));
  assert.ok(js.includes("if (it.overview) { openAllBoards(); return; }"));

  // 3) 数据只读：list_boards + 已有 list_projects({ board })；不碰写命令
  assert.ok(js.includes('async function openAllBoards()') && js.includes('async function loadAllBoards()'));
  assert.ok(js.includes("invoke('list_boards')"));
  assert.ok(js.includes("invoke('list_projects', { board: b.slug })"));
  const fnBody = js.slice(js.indexOf('async function loadAllBoards()'), js.indexOf('/* ---------- 新建看板'));
  assert.ok(fnBody.length > 200 && fnBody.includes('allBoardsRows(list, counts, st.board)'));
  for (const w of ['create_', 'delete_', 'update_', 'move_', 'save_']) assert.ok(!fnBody.includes("invoke('" + w), '总览不得调用写入命令：' + w);

  // 4) 点击行关窗并 switchBoard；当前看板行不重切（避免项目被重置成第一个）
  assert.ok(js.includes("const row = e.target.closest('.abrow')"));
  assert.ok(js.includes("const slug = row.dataset.slug || ''"));
  assert.ok(js.includes('closeAllBoards();'));
  assert.ok(js.includes('if (slug && slug !== st.board) switchBoard(slug);'));

  // 5) Esc 关闭：全局快捷键链 + 弹窗内 keydown + 点遮罩关闭
  assert.ok(js.includes("if (!$('#allBoardsMask').hidden) closeAllBoards();"));
  assert.ok(js.includes("$('#allBoardsMask .modal').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeAllBoards(); } })"));
  assert.ok(js.includes("$('#allBoardsMask').addEventListener('pointerdown', e => { if (e.target === $('#allBoardsMask')) closeAllBoards(); })"));
  // 关窗要作废在途请求，避免晚到的返回值写进已关闭的弹窗
  assert.ok(js.includes('abTok++') && js.includes('if (tok !== abTok) return;'));

  // 6) 样式：弹窗宽度 / 行网格 / 当前高亮 / chips / 三态
  for (const sel of ['.modal.allboards', '.abrow', '.abrow.cur', '.abchip', '.abchip.none', '.abstate', '.abstate.bad', '.abproj.na']) {
    assert.ok(css.includes(sel), 'styles.css 缺少 ' + sel);
  }
  assert.ok(css.includes('background:var(--c,var(--text-3))'), '未知状态色点要回落中性色');
});
