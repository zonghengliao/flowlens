// 布局纯函数单测：node --test tests/（全部虚构 fixture）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeLayout, edgePath, normalizeLayoutMode,
  LAYOUT_MODES, LAYOUT_LABELS, NODE_W, NODE_H
} from '../src/layout.js';

/* 双宽度节点：模拟「执行中 288px / 普通 216px」的真实尺寸差异 */
const N = (id, status, w = NODE_W, h = NODE_H) => ({ id, status, _w: w, _h: h });

/* 菱形 + 长链 fixture：a → b,c → d → e → f，另加 a → f
   依赖深度：a=0，b,c=1，d=2，e=3，f=4 */
function fixture() {
  const nodes = [
    N('a', 'running', 288),
    N('b', 'ready'),
    N('c', 'todo'),
    N('d', 'done', 208),
    N('e', 'blocked'),
    N('f', 'done')
  ];
  const edges = [
    { source: 'a', target: 'b' }, { source: 'a', target: 'c' },
    { source: 'b', target: 'd' }, { source: 'c', target: 'd' },
    { source: 'd', target: 'e' }, { source: 'e', target: 'f' },
    { source: 'a', target: 'f' }
  ];
  return { nodes, edges };
}

/* 线性链：只有一个入边链，用于锁定链式布局的原有算法 */
function linear(n) {
  const nodes = [];
  for (let i = 0; i < n; i++) nodes.push(N('n' + i, i === 0 ? 'done' : 'ready'));
  const edges = [];
  for (let i = 0; i < n - 1; i++) edges.push({ source: 'n' + i, target: 'n' + (i + 1) });
  return { nodes, edges };
}

function bboxOverlap(p, q) {
  return p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
}

function assertAllCoords(L, nodes, label) {
  assert.equal(Object.keys(L.pos).length, nodes.length, label + '：坐标数量应等于节点数');
  for (const n of nodes) {
    const p = L.pos[n.id];
    assert.ok(p, label + '：缺少节点坐标 ' + n.id);
    for (const k of ['x', 'y', 'w', 'h']) assert.ok(Number.isFinite(p[k]), label + '：' + n.id + '.' + k + ' 应为有限数');
    assert.ok(p.x >= 0 && p.y >= 0, label + '：坐标应为正数（画布内边距内）');
  }
  assert.ok(L.w > 0 && L.h > 0, label + '：画布宽高应大于 0');
  // 两两坐标不重合（同 x 同 y 视为重合）
  const seen = new Map();
  for (const n of nodes) {
    const key = L.pos[n.id].x + ',' + L.pos[n.id].y;
    assert.ok(!seen.has(key), label + '：' + n.id + ' 与 ' + seen.get(key) + ' 坐标重合 ' + key);
    seen.set(key, n.id);
  }
  // 更强的检查：节点外框两两不重叠（同层 / 相邻环都不压在一起）
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const p = L.pos[nodes[i].id], q = L.pos[nodes[j].id];
      assert.ok(!bboxOverlap(p, q), label + '：' + nodes[i].id + ' 与 ' + nodes[j].id + ' 外框重叠');
    }
  }
  for (const n of nodes) {
    const p = L.pos[n.id];
    assert.ok(p.x + p.w <= L.w && p.y + p.h <= L.h, label + '：' + n.id + ' 超出画布边界');
  }
}

test('空输入不崩：[] / null / undefined / 非数组圆括号', () => {
  for (const mode of LAYOUT_MODES) {
    for (const bad of [[], null, undefined, 'x', 42, {}]) {
      const L = computeLayout(bad, bad, { mode, width: 1200, height: 800 });
      assert.deepEqual(L.pos, {});
      assert.equal(L.w, 0);
      assert.equal(L.h, 0);
      assert.equal(L.mode, mode);
    }
    // 只有节点没有边
    const L2 = computeLayout([{ id: 'only' }], undefined, { mode });
    assert.ok(L2.pos.only, mode + '：单节点也要有坐标');
    assert.ok(Number.isFinite(L2.pos.only.x) && Number.isFinite(L2.pos.only.y));
  }
  // opts 缺省（opts = undefined / {}）不应报错，默认链式
  assert.equal(computeLayout([], [], undefined).mode, 'chain');
  assert.equal(computeLayout([{ id: 'x' }], [], {}).mode, 'chain');
});

test('normalizeLayoutMode：非法 / 空值回落 chain，四种合法值原样返回', () => {
  assert.deepEqual(LAYOUT_MODES, ['chain', 'tree', 'lanes', 'radial']);
  for (const m of LAYOUT_MODES) assert.equal(normalizeLayoutMode(m), m);
  for (const bad of [null, undefined, '', 'CHAIN', 'layered', 'force', 7, {}]) {
    assert.equal(normalizeLayoutMode(bad), 'chain');
  }
  assert.equal(computeLayout([{ id: 'x' }], [], { mode: 'nope' }).mode, 'chain');
  assert.deepEqual(LAYOUT_LABELS, { chain: '链式', tree: '分层', lanes: '泳道', radial: '径向' });
});

test('四种模式都返回全部节点坐标，且两两不重合、不越界', () => {
  const { nodes, edges } = fixture();
  for (const mode of LAYOUT_MODES) {
    const L = computeLayout(nodes, edges, { mode, width: 1400, height: 900 });
    // chain 模式在非单链图上返回细分值 'layered'（沿用旧算法），其余模式原样
    const allowed = LAYOUT_MODES.concat(['layered']);
    assert.ok(allowed.includes(L.mode), mode + ' 返回了未知 mode：' + L.mode);
    if (mode === 'chain') assert.equal(L.mode, 'layered');
    assertAllCoords(L, nodes, mode);
  }
  // 同 id 重复输入只算一次（坐标不互相覆盖）
  const dup = computeLayout([N('a', 'todo'), N('a', 'done'), N('b', 'done')], [{ source: 'a', target: 'b' }], { mode: 'tree' });
  assert.deepEqual(Object.keys(dup.pos).sort(), ['a', 'b']);
});

test('chain：原有算法照搬（线性链每行 6 个蛇形折行，坐标与旧常量一致）', () => {
  const { nodes, edges } = linear(8);
  const L = computeLayout(nodes, edges, { mode: 'chain', width: 1400, height: 900 });
  assert.equal(L.mode, 'chain');
  const PX = 46, PY = 40, GX = 26, GY = 56, W = NODE_W;
  // 第 0 行：n0..n5 从左到右，y = PY
  for (let i = 0; i < 6; i++) {
    assert.equal(L.pos['n' + i].x, PX + i * (W + GX));
    assert.equal(L.pos['n' + i].y, PY);
    assert.equal(L.pos['n' + i].row, 0);
    assert.equal(L.pos['n' + i].dir, 1);
  }
  // 第 1 行：n6,n7 反向从右往左（从第 6 列开始），y = PY + h + GY
  assert.equal(L.pos.n6.y, PY + NODE_H + GY);
  assert.equal(L.pos.n6.x, PX + 5 * (W + GX));
  assert.equal(L.pos.n7.x, PX + 4 * (W + GX));
  assert.equal(L.pos.n7.dir, -1);
  assert.equal(L.w, PX + 6 * (W + GX) - GX + PX);
  assert.equal(L.h, PY + NODE_H * 2 + GY + PY);
  // 非单链（菱形）时退回原分层 fallback：自顶向下、同为 30px 水平间距
  const f = fixture();
  const L2 = computeLayout(f.nodes, f.edges, { mode: 'chain', width: 1400 });
  assert.equal(L2.mode, 'layered');
  assert.equal(L2.pos.a.x, 46);
  assert.equal(L2.pos.a.y, 40);
  assert.equal(L2.pos.b.y, 40 + L2.pos.a.h + 64);
  assert.equal(L2.pos.b.x, 46);
  assert.equal(L2.pos.c.x, 46 + L2.pos.b.w + 30);
});

test('chain：以链为主的分叉图也蛇形折行（不再塌成一条单列），明显宽分叉才退回分层', () => {
  // 第 0 层两个根节点 → 合并成一条长链：层数 10，单节点层 9/10 ≥ 75% → 蛇形
  const nodes = [N('r1', 'todo'), N('r2', 'todo')];
  const edges = [];
  for (let i = 0; i < 7; i++) {
    nodes.push(N('c' + i, 'ready'));
    if (i === 0) edges.push({ source: 'r1', target: 'c0' }, { source: 'r2', target: 'c0' });
    else edges.push({ source: 'c' + (i - 1), target: 'c' + i });
  }
  const L = computeLayout(nodes, edges, { mode: 'chain', width: 1400, height: 900 });
  assert.equal(L.mode, 'chain', '以链为主的图应仍走链式蛇形');
  const row0 = nodes.filter(n => L.pos[n.id].y === L.pos.r1.y);
  assert.equal(row0.length, 6, '第一行应排满 6 个');
  assert.equal(L.pos.r1.row, 0);
  assert.equal(L.pos.r2.row, 0);
  assert.ok(L.pos.r1.x < L.pos.r2.x, '同层节点保持相邻且按序从左到右');
  const next = nodes.map(n => L.pos[n.id]).filter(p => p.row === 1);
  assert.equal(next.length, 3);
  assert.equal(next[0].dir, -1, '第二行反向（蛇形）');
  assert.ok(L.h < 400, '8 层链应压成 2 行，高度别再上千：' + L.h);
  assert.ok(L.w > 1200, '宽度应用起来：' + L.w);
});

test('tree：按 longest-path 深度分层，层间垂直、层内水平均布', () => {
  const { nodes, edges } = fixture();
  const L = computeLayout(nodes, edges, { mode: 'tree', width: 1400, height: 900 });
  assert.equal(L.mode, 'tree');
  // 深度：a=0；b,c=1；d=2；e=3；f=4
  assert.equal(L.pos.a.row, 0);
  assert.equal(L.pos.b.row, 1);
  assert.equal(L.pos.c.row, 1);
  assert.equal(L.pos.d.row, 2);
  assert.equal(L.pos.e.row, 3);
  assert.equal(L.pos.f.row, 4);
  // 同层同一 y，且越深 y 越大
  assert.equal(L.pos.b.y, L.pos.c.y);
  assert.ok(L.pos.a.y < L.pos.b.y && L.pos.b.y < L.pos.d.y && L.pos.d.y < L.pos.e.y && L.pos.e.y < L.pos.f.y);
  // 同层从左到右（按输入顺序），层内水平均布
  assert.ok(L.pos.b.x < L.pos.c.x);
  // 单节点层水平居中于可用宽度
  const row1Mid = (L.pos.b.x + L.pos.b.w / 2 + L.pos.c.x + L.pos.c.w / 2) / 2;
  assert.ok(Math.abs(row1Mid - L.pos.a.x - L.pos.a.w / 2) < 1.5, '层内应围绕画布中线均布');
  // 三节点层：间距相等（均布）
  const g = computeLayout([
    N('r', 'todo'), N('b', 'todo'), N('c', 'todo'), N('d', 'todo'),
    N('e1', 'todo'), N('e2', 'todo'), N('e3', 'todo')
  ], [{ source: 'r', target: 'b' }, { source: 'r', target: 'c' }, { source: 'r', target: 'd' },
    { source: 'b', target: 'e1' }, { source: 'c', target: 'e2' }, { source: 'd', target: 'e3' }],
  { mode: 'tree', width: 1400 });
  const gap1 = g.pos.e2.x - (g.pos.e1.x + g.pos.e1.w);
  const gap2 = g.pos.e3.x - (g.pos.e2.x + g.pos.e2.w);
  assert.ok(Math.abs(gap1 - gap2) <= 1, '同层相邻间距应相等（' + gap1 + ' vs ' + gap2 + '）');
  // 画布宽度足够窄时退回最小间距，不挤在一起
  const narrow = computeLayout(nodes, edges, { mode: 'tree', width: 300 });
  assert.ok(narrow.pos.b.x + narrow.pos.b.w <= narrow.pos.c.x, '过窄时仍保持最小间距');
});

test('lanes：按 status 分列，列顺序跟状态流转，列内自上而下', () => {
  const { nodes, edges } = fixture();
  const L = computeLayout(nodes, edges, { mode: 'lanes', width: 1400, height: 900 });
  assert.equal(L.mode, 'lanes');
  // 列顺序：todo(c) → ready(b) → running(a) → blocked(e) → done(d,f)
  assert.ok(L.pos.c.x < L.pos.b.x && L.pos.b.x < L.pos.a.x && L.pos.a.x < L.pos.e.x && L.pos.e.x < L.pos.d.x);
  // 同状态同列同 x（done 两个节点一列）且上下排布
  assert.equal(L.pos.d.x, L.pos.f.x);
  assert.ok(L.pos.f.y > L.pos.d.y);
  assert.equal(L.pos.d.row, L.pos.f.row);
  // 列的左右边界互不侵入
  assert.ok(L.pos.c.x + L.pos.c.w <= L.pos.b.x, 'todo 列不得压到 ready 列');
  assert.ok(L.pos.a.x + L.pos.a.w <= L.pos.e.x, 'running 列（288 宽）不得压到 blocked 列');
  // 未知状态排在已知状态之后，不丢节点
  const U = computeLayout([N('x', 'weird'), N('y', 'todo'), N('z', 'done')], [], { mode: 'lanes', width: 900 });
  assert.ok(U.pos.y.x < U.pos.z.x && U.pos.z.x < U.pos.x.x, '未知状态列排最后');
  assert.equal(Object.keys(U.pos).length, 3);
  // 缺 status 的节点按 todo 归列
  const M = computeLayout([{ id: 'p' }, { id: 'q', status: 'done' }], [], { mode: 'lanes', width: 900 });
  assert.ok(M.pos.p.x < M.pos.q.x);
});

test('radial：按依赖深度同心环，第 0 层居中，层越深半径越大', () => {
  const { nodes, edges } = fixture();
  const L = computeLayout(nodes, edges, { mode: 'radial', width: 1400, height: 900 });
  assert.equal(L.mode, 'radial');
  const centerOf = id => { const p = L.pos[id]; return { cx: p.x + p.w / 2, cy: p.y + p.h / 2 }; };
  const dist = (a, b) => Math.hypot(a.cx - b.cx, a.cy - b.cy);
  const O = centerOf('a'); // 第 0 层唯一节点即圆心
  assert.equal(L.pos.a.row, 0);
  // 第 1 层两个节点到圆心等距，且围绕圆心分布
  assert.ok(Math.abs(dist(centerOf('b'), O) - dist(centerOf('c'), O)) < 0.6, '同层应在同一环上');
  assert.ok(dist(centerOf('b'), O) > 100);
  // 层越深半径越大
  const r = id => dist(centerOf(id), O);
  assert.ok(r('b') < r('d') && r('d') < r('e') && r('e') < r('f'), '半径应随依赖深度递增');
  // 各层 row 正确
  assert.deepEqual([L.pos.b.row, L.pos.c.row, L.pos.d.row, L.pos.e.row, L.pos.f.row], [1, 1, 2, 3, 4]);
  // 多个顶层节点（无入边）不再是一个圆心：排成一行且都算第 0 层
  const T = computeLayout([N('r1', 'todo'), N('r2', 'todo'), N('c', 'done')], [{ source: 'r1', target: 'c' }, { source: 'r2', target: 'c' }], { mode: 'radial' });
  assert.equal(T.pos.r1.row, 0);
  assert.equal(T.pos.r2.row, 0);
  assert.equal(T.pos.r1.y, T.pos.r2.y);
  assert.ok(T.pos.r1.x < T.pos.r2.x);
  assert.ok(T.pos.c.y < T.pos.r1.y, '下一层在上方环线上');
});

test('有环依赖图不崩：环上节点按第 0 层处理，四种模式坐标齐全', () => {
  const nodes = [N('a', 'todo'), N('b', 'running'), N('c', 'done'), N('d', 'ready')];
  const edges = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'a' }, { source: 'c', target: 'd' }];
  for (const mode of LAYOUT_MODES) {
    const L = computeLayout(nodes, edges, { mode, width: 1200, height: 800 });
    assertAllCoords(L, nodes, mode + '(环)');
  }
});

test('节点尺寸兜底：无 _w/_h 时用默认常量，非法的 0/负值 / NaN 也回落默认', () => {
  const nodes = [{ id: 'a' }, { id: 'b', _w: 0, _h: -5 }, { id: 'c', _w: NaN, _h: 'x' }];
  for (const mode of LAYOUT_MODES) {
    const L = computeLayout(nodes, [], { mode, width: 1000 });
    for (const id of ['a', 'b', 'c']) {
      assert.equal(L.pos[id].w, NODE_W, mode + '：' + id + ' 宽兜底');
      assert.equal(L.pos[id].h, NODE_H, mode + '：' + id + ' 高兜底');
    }
  }
});

test('edgePath：四种布局走线不同（链式横向 / 径向直线 / 分层-泳道竖向或侧向 / fallback 竖曲线）', () => {
  const s = { x: 0, y: 0, w: 200, h: 100, row: 0, dir: 1 };
  const dRight = { x: 300, y: 0, w: 200, h: 100, row: 0, dir: 1 };
  // 链式同排：从右边中点到左边中点（横向 C 曲线）
  const c = edgePath(s, dRight, 'chain');
  assert.ok(c.startsWith('M200,50 C') && c.endsWith('300,50'), 'chain 应横向连接：' + c);
  // 径向：圆心到圆心直线
  const r = edgePath({ x: 0, y: 0, w: 200, h: 100 }, { x: 300, y: 200, w: 200, h: 100 }, 'radial');
  assert.match(r, /^M100,50 L400,250$/);
  // 分层：目标在下方 → 底中到顶中
  const below = edgePath(s, { x: 100, y: 300, w: 200, h: 100 }, 'tree');
  assert.ok(below.startsWith('M100,100 C100,') && below.endsWith('200,300'), 'tree 下方应竖向：' + below);
  // 分层：目标在右方同排 → 侧边到侧边
  const side = edgePath(s, { x: 400, y: 10, w: 200, h: 100 }, 'tree');
  assert.ok(side.startsWith('M200,50 C') && side.endsWith('400,60'), 'tree 同排应侧向：' + side);
  // 泳道：目标在左侧同排 → 左边到右边
  const left = edgePath({ x: 400, y: 10, w: 200, h: 100 }, s, 'lanes');
  assert.ok(left.startsWith('M400,60 C') && left.endsWith('200,50'), 'lanes 反向应侧向：' + left);
  // fallback（layered）：沿用原来的竖曲线
  const fb = edgePath(s, { x: 100, y: 300, w: 200, h: 100 }, 'layered');
  assert.ok(fb.startsWith('M100,100 C100,200 200,200 200,300'), fb);
  // 缺参数不崩
  assert.equal(edgePath(null, s, 'tree'), '');
  assert.equal(edgePath(s, null, 'radial'), '');
});

test('接入契约：main.js 改用 layout.js 的 computeLayout，工具栏有布局按钮，持久化 fl.layout', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const exp = fs.readFileSync(new URL('../src/export.js', import.meta.url), 'utf8');
  // 1) main.js：import 布局模块，旧实现已移走（不再有本地 topoLayers / computeLayout 定义）
  assert.ok(js.includes("import { computeLayout, edgePath, LAYOUT_MODES, LAYOUT_LABELS, normalizeLayoutMode } from './layout.js'"));
  assert.ok(!/function computeLayout\s*\(/.test(js), 'main.js 不应再保留本地 computeLayout');
  assert.ok(!/function topoLayers\s*\(/.test(js), 'main.js 不应再保留本地 topoLayers');
  // 2) 重排时传入 st.layout 与画布尺寸
  assert.ok(/L = computeLayout\(rvis, es, Object\.assign\(\{ mode: st\.layout \}, layoutAvail\(\)\)\)/.test(js));
  // 3) 切换流程：写 localStorage fl.layout → 改标签 → relayout(true)
  const setFn = js.slice(js.indexOf('function setLayout(mode)'), js.indexOf('function openLayoutMenu()'));
  assert.ok(setFn.includes("localStorage.setItem('fl.layout', next)"));
  assert.ok(setFn.includes('applyLayoutLabel()'));
  assert.ok(setFn.includes('relayout(true)'));
  assert.ok(setFn.includes('st.layout = next'));
  // 4) 启动读取 + storage 同步
  assert.ok(js.includes("st.layout = normalizeLayoutMode(localStorage.getItem('fl.layout'))"));
  assert.ok(js.includes("e.key === 'fl.layout'"));
  // 5) 按钮接线与菜单四项
  assert.ok(js.includes("$('#layoutBtn')") && js.includes('openLayoutMenu()'));
  const menuFn = js.slice(js.indexOf('function openLayoutMenu()'), js.indexOf('/* 连线路径统一在 layout.js'));
  assert.ok(menuFn.includes('LAYOUT_MODES.map'), '布局菜单应遍历四种模式');
  assert.ok(menuFn.includes('openMenu(anchor'), '布局菜单应复用 openMenu');
  assert.ok(js.includes('setLayout: setLayout'), '__flow 调试句柄应暴露 setLayout');
  // 6) 画布与导出共用 edgePath
  assert.ok(js.includes('function edgeD(s, d, mode) { return { d: edgePath(s, d, mode) }; }'));
  assert.ok(exp.includes("import { edgePath } from './layout.js'"));
  assert.ok(!/function edgeD\s*\(/.test(exp), 'export.js 应改用共享 edgePath');
  assert.ok(exp.includes('edgePath(s, d, mode)'));
  // 7) index.html：工具栏按钮 + 帮助行
  assert.ok(html.includes('id="layoutBtn"'));
  assert.ok(html.includes('布局：链式'));
  assert.ok(html.includes('布局：…'));
  // 8) 样式
  assert.ok(css.includes('.filterbar .layoutbtn'));
  // 9) 不新增写入：布局切换只在本地，不调后端 invoke
  assert.ok(!setFn.includes('invoke('), 'setLayout 不应调用后端 invoke');
  // 10) 默认值仍为 chain
  assert.ok(js.includes("view: 'flow', layout: 'chain'"));
});
