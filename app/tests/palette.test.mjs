// ⌘K 命令面板单测：纯函数（palette.js）+ 源码契约（index.html / main.js / styles.css）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { filterPalette, paletteHtml, PALETTE_LIMIT } from '../src/palette.js';

function mk(id, label, hint, keywords) {
  return { id, label, hint: hint || '', keywords: keywords || [], run: () => id };
}

const ITEMS = [
  mk('insight', '打开项目体检', '当前项目的进度 / 瓶颈 / 趋势', ['体检', 'insights']),
  mk('allboards', '跨看板总览', '一屏查看所有看板', ['看板', 'boards']),
  mk('timeline', '切到时间线视图', '甘特图：按开始时间排布', ['时间线', 'timeline', 'gantt']),
  mk('flow', '切到流程图视图', '节点依赖流程图', ['流程图', 'flow']),
  mk('fit', '适应画布', '把所有节点缩放到可见范围', ['适应', 'fit', 'zoom']),
  mk('board-dev', '切到看板：Dev', 'dev', ['看板', 'board', 'switch']),
  mk('board-flowlens', '切到看板：FlowLens', 'flowlens', ['看板', 'board', 'switch']),
  mk('settings', '打开设置', '连接 Hermes · Harness 接入', ['设置', 'settings', 'config'])
];

test('filterPalette：空 query 原样返回前 12 项（不重排、不截断顺序）', () => {
  const out = filterPalette(ITEMS, '');
  assert.deepEqual(out.map(x => x.id), ITEMS.map(x => x.id));
  // 超过 12 项只取原列表前 12 项
  const many = Array.from({ length: 20 }, (_, i) => mk('c' + i, '命令 ' + i));
  const top = filterPalette(many, '');
  assert.equal(PALETTE_LIMIT, 12);
  assert.equal(top.length, 12);
  assert.deepEqual(top.map(x => x.id), many.slice(0, 12).map(x => x.id));
  // null / undefined / 纯空白 query 同样按空处理
  assert.deepEqual(filterPalette(ITEMS, null).map(x => x.id), ITEMS.map(x => x.id));
  assert.deepEqual(filterPalette(ITEMS, undefined).map(x => x.id), ITEMS.map(x => x.id));
  assert.deepEqual(filterPalette(ITEMS, '   ').map(x => x.id), ITEMS.map(x => x.id));
  // 非数组输入不抛错
  assert.deepEqual(filterPalette(null, '看板'), []);
  assert.deepEqual(filterPalette(undefined, ''), []);
});

test('filterPalette：先 label 前缀，再 label 子串，再 keywords；同档保持原顺序且不重复', () => {
  const ord = [
    mk('kw-only', '打开告警中心', '', ['看板']),          // 仅 keywords 命中
    mk('sub', '切换到看板', '', []),                      // label 子串
    mk('pre', '看板切换', '', []),                        // label 前缀
    mk('pre2', '看板总览', '', ['看板']),                 // label 前缀 + keywords 也命中，只能出现一次
    mk('sub2', '我的看板', '', []),                       // label 子串
    mk('kw2', '随便什么', '', ['kanban 看板'])            // 仅 keywords 命中（字符串数组里的词）
  ];
  const out = filterPalette(ord, '看板');
  assert.deepEqual(out.map(x => x.id), ['pre', 'pre2', 'sub', 'sub2', 'kw-only', 'kw2']);
  assert.equal(new Set(out.map(x => x.id)).size, out.length, '同一项不得在两个档里重复出现');
});

test('filterPalette：不区分大小写、忽略首尾空白；keywords 支持字符串', () => {
  const ci = [
    mk('a', 'Open FlowLens', '', []),
    mk('b', '切换 flow', '', []),
    mk('c', 'Gantt', '', ['FLOW']),
    mk('d', '某某', '', 'alpha BETA')
  ];
  // a / b 同为 label 子串（原顺序），c 仅 keywords 命中排后
  assert.deepEqual(filterPalette(ci, 'flow').map(x => x.id), ['a', 'b', 'c']);
  assert.deepEqual(filterPalette(ci, '  FLOW  ').map(x => x.id), ['a', 'b', 'c']);
  // 大写查询同样命中大写 label 前缀（Open 前缀）
  assert.deepEqual(filterPalette(ci, 'OPEN').map(x => x.id), ['a']);
  // keywords 为空白分隔字符串
  assert.deepEqual(filterPalette(ci, 'beta').map(x => x.id), ['d']);
  assert.deepEqual(filterPalette(ci, 'ALPHA').map(x => x.id), ['d']);
});

test('filterPalette：无命中返回空数组；结果最多 12 项，截断发生在排序之后', () => {
  assert.deepEqual(filterPalette(ITEMS, '不存在的词zzz'), []);
  // 15 项里，靠前的 10 项是 keywords 命中，最后 5 项是 label 前缀命中：前缀档必须先输出
  const mixed = [];
  for (let i = 0; i < 10; i++) mixed.push(mk('kw' + i, '命令' + i, '', ['fuzz']));
  for (let i = 0; i < 5; i++) mixed.push(mk('pre' + i, 'fuzz 命令' + i, '', []));
  const out = filterPalette(mixed, 'fuzz');
  assert.equal(out.length, 12);
  assert.deepEqual(out.slice(0, 5).map(x => x.id), ['pre0', 'pre1', 'pre2', 'pre3', 'pre4']);
  assert.deepEqual(out.slice(5).map(x => x.id), ['kw0', 'kw1', 'kw2', 'kw3', 'kw4', 'kw5', 'kw6']);
});

test('filterPalette：缺字段 / 坏数据不抛错，且不修改入参', () => {
  const messy = [null, undefined, { id: 'nolabel' }, { id: 'ok', label: '打开设置', keywords: null }];
  const out = filterPalette(messy, '设置');
  assert.deepEqual(out.map(x => x.id), ['ok']);
  const arr = [mk('x', '体检', '', ['体检'])];
  const snap = JSON.stringify(arr);
  filterPalette(arr, '体检');
  assert.equal(JSON.stringify(arr), snap);
});

test('paletteHtml：当前项 .on + aria-selected，序号从 1 起；active 越界自动夹紧', () => {
  const h = paletteHtml(ITEMS.slice(0, 3), 1, '');
  assert.equal((h.match(/class="palrow on"/g) || []).length, 1);
  assert.equal((h.match(/aria-selected="true"/g) || []).length, 1);
  assert.ok(h.includes('id="palRow1" aria-selected="true" data-i="1"'));
  assert.ok(h.includes('<span class="palidx">1</span>') && h.includes('<span class="palidx">3</span>'));
  assert.ok(h.includes('role="option"'));
  // 越界夹紧：99 → 最后一项，-3 → 第一项
  assert.ok(paletteHtml(ITEMS.slice(0, 3), 99, '').includes('id="palRow2" aria-selected="true"'));
  assert.ok(paletteHtml(ITEMS.slice(0, 3), -3, '').includes('id="palRow0" aria-selected="true"'));
  // NaN / 非数字当 0
  assert.ok(paletteHtml(ITEMS.slice(0, 3), 'x', '').includes('id="palRow0" aria-selected="true"'));
});

test('paletteHtml：label 命中处高亮（不区分大小写），未命中不高亮', () => {
  const h = paletteHtml([mk('insight', '打开项目体检', 'hint', ['体检'])], 0, '体检');
  assert.ok(h.includes('<span class="pallabel">打开项目<mark>体检</mark></span>'));
  const h2 = paletteHtml([mk('a', 'Open FlowLens', '', [])], 0, 'FLOW');
  assert.ok(h2.includes('Open <mark>Flow</mark>Lens'));
  // 只有 keywords 命中时 label 不加 mark
  const h3 = paletteHtml([mk('b', '打开提醒中心', '动态', ['告警'])], 0, '告警');
  assert.ok(h3.includes('<span class="pallabel">打开提醒中心</span>'));
  assert.ok(!h3.includes('<mark>'));
});

test('paletteHtml：文案里的特殊字符必须转义（label / hint / 空态回显 query）', () => {
  const evil = { id: 'x', label: '<img src=x onerror=1>', hint: '"><script>alert(1)</script>', keywords: [] };
  const h = paletteHtml([evil], 0, '');
  assert.ok(!h.includes('<img') && !h.includes('<script>'));
  assert.ok(h.includes('&lt;img src=x onerror=1&gt;'));
  assert.ok(h.includes('title="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"'));
  // 空结果：含 query 回显，同样转义
  const e = paletteHtml([], 0, '<b>x');
  assert.ok(e.includes('class="palempty"'));
  assert.ok(e.includes('&lt;b&gt;x') && !e.includes('<b>x'));
  assert.ok(paletteHtml([], 0, 'abc').includes('没有匹配「abc」'));
  assert.ok(paletteHtml([], 0, '   ').includes('暂无可用的命令'));
});

test('接入契约：index.html 弹窗结构 + main.js ⌘K 入口/命令/交互 + styles.css 样式', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

  // 1) 弹窗骨架：遮罩 #palMask + 搜索 input + 结果列表 + role/aria
  assert.ok(html.includes('id="palMask"'));
  assert.ok(/class="modal palette"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="palTitle"/.test(html));
  for (const id of ['palTitle', 'palQ', 'palList', 'palX', 'palCount']) assert.ok(html.includes('id="' + id + '"'), '缺少 #' + id);
  assert.ok(html.includes('id="palList" role="listbox"'));
  // 帮助弹窗里能查到 ⌘K
  assert.ok(html.includes('<kbd>⌘K</kbd>'));

  // 2) main.js：纯函数来自 palette.js
  assert.ok(js.includes("from './palette.js'"));
  assert.ok(js.includes('filterPalette(PAL_ITEMS, q)'));
  assert.ok(js.includes('paletteHtml(PAL_HITS, PAL_SEL, q)'));

  // 3) ⌘K / Ctrl+K 入口在全局 keydown 里，且在「输入框早退」之前（输入框聚焦也能开）
  const kd = js.slice(js.indexOf("window.addEventListener('keydown', e => {"));
  const kLine = kd.indexOf("e.key === 'k' || e.key === 'K'");
  const inputGuard = kd.indexOf("if (tag === 'input' || tag === 'textarea')");
  assert.ok(kLine > 0 && inputGuard > kLine, '⌘K 判定必须写在输入框早退之前');
  assert.ok(kd.slice(0, kLine).includes('(e.metaKey || e.ctrlKey)'));
  assert.ok(kd.includes('togglePalette()'));
  assert.ok(kd.includes('if (paletteOpen()) {'), '面板开着时要拦住背后快捷键');
  assert.ok(kd.includes("if (!$('#palMask').hidden) closePalette();"));

  // 4) 命令项：规格要求的所有入口都挂在命令表里，各用已有函数（不依赖未合入功能）
  const pStart = js.indexOf('function paletteCommands()');
  const pEnd = js.indexOf('function openPalette()');
  assert.ok(pStart > 0 && pEnd > pStart, '找不到 paletteCommands()');
  const body = js.slice(pStart, pEnd);
  for (const call of [
    'switchBoard(b.slug)', 'switchProject(p.id)', "openInsights('health')", 'openAllBoards()', 'openAlerts()',
    'openWatch()', 'openGlobalSearch()', 'openConn()', 'openHelp()', 'openExportMenu()',
    "setView('flow')", "setView('timeline')", "setView('table')", 'openConn(\'ui\')', 'focusRunning()', 'fit()'
  ]) assert.ok(body.includes(call), '命令表缺少入口：' + call);
  // 固定入口排在看板 / 项目之前：空 query 时前 12 条正好把固定命令看全（看板 / 项目靠输入筛选）
  assert.ok(body.indexOf("id: 'view:flow'") > 0 && body.indexOf("id: 'view:flow'") < body.indexOf('for (const b of boards)'));
  assert.ok(body.indexOf('for (const b of boards)') < body.indexOf('for (const p of projects)'));
  assert.equal((body.match(/\{ id: '/g) || []).length, 27, '固定命令 27 条（原 15 + 洞察六页签新增 5 + 页面导航 3 + 设置页签 4）');
  // 「切到各看板 / 各项目」是按当前数据现算的，不是写死的
  assert.ok(body.includes('for (const b of boards)') && body.includes('for (const p of projects)'));
  // 每项都有 { id, label, hint, keywords, run }
  assert.ok(body.includes('run: () =>'));
  // 纯本地导航：命令表不调 invoke（不新增写入，远程模式同样可用）
  assert.ok(!body.includes('invoke('), '命令表不得直接调用后端 invoke');
  assert.ok(!/setLayout|layoutMode|toggleLayout/.test(body), '不能依赖尚未合入的布局切换');

  // 5) 交互：输入过滤 / ↑↓ / Enter / Esc / 点击执行 / 点遮罩关闭 / 打开清空并 autofocus
  assert.ok(js.includes("$('#palQ').addEventListener('input'"));
  assert.ok(js.includes("e.key === 'ArrowDown'") && js.includes('palMove(1)') && js.includes('palMove(-1)'));
  assert.ok(js.includes("else if (e.key === 'Enter') { e.preventDefault(); palRun(); }"));
  assert.ok(js.includes("e.key === 'Escape') { e.stopPropagation(); closePalette(); }"));
  assert.ok(js.includes("$('#palList').addEventListener('click'"));
  assert.ok(js.includes("$('#palMask').addEventListener('pointerdown', e => { if (e.target === $('#palMask')) closePalette(); })"));
  const openFn = js.slice(pEnd, js.indexOf('function closePalette()'));
  assert.ok(openFn.includes("inp.value = ''") && openFn.includes('inp.focus()'), '打开时要清空并 autofocus');
  // 关闭后清空命中，避免 Enter 误触旧结果
  const closeFn = js.slice(js.indexOf('function closePalette()'), js.indexOf('function togglePalette()'));
  assert.ok(closeFn.includes('PAL_HITS = []'));

  // 6) 样式
  for (const sel of ['.modal.palette', '.palrow', '.palrow.on', '.palempty', '.pallabel mark', '.palhint']) {
    assert.ok(css.includes(sel), 'styles.css 缺少 ' + sel);
  }
});

test('接入契约：既有快捷键判定没被改坏（字母键仍走原有分支，未被 ⌘K 抢）', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const kd = js.slice(js.indexOf("window.addEventListener('keydown', e => {"));
  // ⌘K 只认 meta/ctrl + k 单个字母；无修饰键的 k 不触发面板
  assert.ok(kd.includes("(e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')"));
  // 原有单键快捷键仍在
  for (const k of ["e.key === '?'", "e.key === 'g' || e.key === 'G'", "e.key === 'w' || e.key === 'W'", "e.key === 'o' || e.key === 'O'", "e.key === 'i' || e.key === 'I'", "e.key === 'f' || e.key === 'F'"]) {
    assert.ok(kd.includes(k), '原有快捷键丢失：' + k);
  }
  // 原有 Esc 链首项仍是关闭总览弹窗（链尾顺序未被破坏）
  assert.ok(kd.includes("if (!$('#allBoardsMask').hidden) closeAllBoards();"));
});
