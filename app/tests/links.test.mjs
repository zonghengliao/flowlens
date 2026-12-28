// 画布拖拽连边（app/src/links.js）纯逻辑单测 + main.js / index.html / styles.css 接线核对
// 所有图都是虚构任务 id，不连 hermes、不写任何文件。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  LINK_BAD, linkKey, edgeList, hasEdge, reachable, wouldCycle, validateLink, validateUnlink,
  linkBlockedReason, linkAllowed, clipTitle, draftPath, linkConfirm, unlinkConfirm,
  linkDoneText, unlinkDoneText
} from '../src/links.js';

/* a → b → c 链；x 是独立节点；m 的边数据故意带脏值 */
const CHAIN = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }];
const N = (id, title) => ({ id, title });

test('wouldCycle：链 a→b→c 上再加 c→a 会成环；加 a→c / c→b 不会', () => {
  assert.equal(wouldCycle(CHAIN, 'c', 'a'), true, 'c→a 让 a→b→c→a 首尾相接');
  assert.equal(wouldCycle(CHAIN, 'c', 'b'), true, 'c→b 构成 b↔c 二元环');
  assert.equal(wouldCycle(CHAIN, 'b', 'a'), true, 'b→a 构成 a↔b 二元环');
  assert.equal(wouldCycle(CHAIN, 'a', 'c'), false, 'a→c 只是给已有的间接依赖补一条直连');
  assert.equal(wouldCycle(CHAIN, 'x', 'a'), false, '独立节点当父节点不成环');
  assert.equal(wouldCycle(CHAIN, 'c', 'x'), false, '独立节点当子节点不成环');
});

test('wouldCycle：空边 / 独立节点 / 长链 / 菱形图 / 自环', () => {
  assert.equal(wouldCycle([], 'a', 'b'), false, '空图怎么连都不成环');
  assert.equal(wouldCycle([{ source: 'a', target: 'b' }, { source: 'c', target: 'd' }], 'c', 'a'), false, '两个不相连的组件');
  const long = [{ source: 'n1', target: 'n2' }, { source: 'n2', target: 'n3' }, { source: 'n3', target: 'n4' }, { source: 'n4', target: 'n5' }];
  assert.equal(wouldCycle(long, 'n5', 'n1'), true, '五级链首尾相接要拦住');
  assert.equal(wouldCycle(long, 'n1', 'n5'), false, '下游补直连不算环');
  const diamond = [{ source: 'r', target: 'l' }, { source: 'r', target: 'rr' }, { source: 'l', target: 's' }, { source: 'rr', target: 's' }];
  assert.equal(wouldCycle(diamond, 's', 'r'), true, '菱形汇合点连回根要拦住');
  assert.equal(wouldCycle(diamond, 's', 'l'), true, '汇合点连回中间节点也要拦住');
  assert.equal(wouldCycle(diamond, 'l', 'rr'), false, '同一层横向连不成环');
  assert.equal(wouldCycle(CHAIN, 'a', 'a'), true, '自连按成环算（validateLink 先挡成 self）');
  assert.equal(wouldCycle(CHAIN, null, 'a'), false, '缺端点不成环，交给 validateLink 报缺端点');
});

test('图里已有环时 reachable / wouldCycle 不会死循环', () => {
  const loop = [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }, { source: 'b', target: 'c' }];
  assert.equal(reachable(loop, 'a', 'c'), true);
  assert.equal(reachable(loop, 'c', 'a'), false);
  assert.equal(wouldCycle(loop, 'c', 'a'), true);
  assert.equal(wouldCycle(loop, 'x', 'c'), false);
});

test('reachable：零步可达 / 未知节点 / 脏边数据不炸', () => {
  assert.equal(reachable(CHAIN, 'a', 'a'), true, '零步可达算可达');
  assert.equal(reachable(CHAIN, 'a', 'zzz'), false);
  assert.equal(reachable(CHAIN, 'zzz', 'a'), false);
  assert.equal(reachable(null, 'a', 'b'), false, 'edges 为 null 当空图');
  assert.equal(reachable([null, {}, { source: 'a' }, { source: 'a', target: 'b' }], 'a', 'b'), true, '缺 source/target 的脏边被跳过');
  assert.deepEqual(edgeList(null), []);
  assert.equal(hasEdge(CHAIN, 'a', 'b'), true);
  assert.equal(hasEdge(CHAIN, 'b', 'a'), false, '方向相反不算同一条边');
  assert.equal(linkKey('t_1', 't_2'), 't_1>t_2', '与 edgeEls 的 key 口径一致');
});

test('validateLink：缺端点 / 聚合节点 / 自连 / 重复边 / 成环 各有中文原因，合法时 ok', () => {
  const miss = validateLink(CHAIN, '', 'b');
  assert.equal(miss.ok, false); assert.equal(miss.code, 'missing'); assert.equal(miss.reason, LINK_BAD.missing);
  const aggFrom = validateLink(CHAIN, 'agg:p1', 'b');
  assert.equal(aggFrom.code, 'agg');
  const aggTo = validateLink(CHAIN, 'a', 'agg:p1');
  assert.equal(aggTo.code, 'agg');
  assert.match(aggFrom.reason, /聚合/);

  const self = validateLink(CHAIN, 'a', 'a');
  assert.equal(self.code, 'self');
  assert.match(self.reason, /不能把任务连到自己/);

  const dup = validateLink(CHAIN, 'a', 'b');
  assert.equal(dup.code, 'dup');
  assert.match(dup.reason, /已经存在/);
  assert.match(dup.reason, /a 已经是 b 的父任务/);
  assert.equal(validateLink(CHAIN, 'b', 'a').code, 'cycle', '反向边是成环不是重复');

  const cyc = validateLink(CHAIN, 'c', 'a');
  assert.equal(cyc.code, 'cycle');
  assert.match(cyc.reason, /依赖环/);
  assert.match(cyc.reason, /c 已经（直接或间接）依赖 a/);
  assert.match(cyc.reason, /不能再把 c 设为 a 的父任务/);

  assert.deepEqual(validateLink(CHAIN, 'a', 'c'), { ok: true, code: '', reason: '' }, '下游补直连放行');
  assert.deepEqual(validateLink([], 'a', 'b'), { ok: true, code: '', reason: '' }, '空图连第一条边放行');
  assert.equal(validateLink(null, 'a', 'b').ok, true, 'edges 为 null 不炸');
});

test('validateUnlink：边在才放行，缺端点 / 边已不存在给中文原因', () => {
  assert.deepEqual(validateUnlink(CHAIN, 'a', 'b'), { ok: true, code: '', reason: '' });
  const absent = validateUnlink(CHAIN, 'b', 'a');
  assert.equal(absent.ok, false); assert.equal(absent.code, 'absent'); assert.equal(absent.reason, LINK_BAD.absent);
  assert.equal(validateUnlink(CHAIN, 'a', '').code, 'missing');
  assert.equal(validateUnlink([], 'a', 'b').code, 'absent', '空图里没有可删的边');
});

test('linkBlockedReason：浏览器预览 / 远程模式 / 独立窗口都禁用并给中文提示，主窗口本机放行', () => {
  assert.equal(linkAllowed({ tauri: true, mode: 'local' }), true, '本机模式允许连边');
  assert.equal(linkAllowed({ tauri: true, mode: 'local', remote: false, detached: false }), true);
  assert.equal(linkBlockedReason({ tauri: true, mode: 'local' }), '');
  const preview = linkBlockedReason({ tauri: false, mode: 'local' });
  assert.match(preview, /仅|需要桌面端本机模式/);
  const remote = linkBlockedReason({ tauri: true, mode: 'remote' });
  assert.match(remote, /远程模式/);
  assert.match(remote, /仅本机模式/);
  assert.equal(linkAllowed({ tauri: true, mode: 'local', remote: true }), false, '#connBtn 挂着 remote 类也要挡');
  assert.match(linkBlockedReason({}), /本机模式/, '不传参按不可用处理，绝不默认放开');
  // 独立窗口只读：即使本机模式也禁用连边 / 删边，提示回主窗口操作
  const detached = linkBlockedReason({ tauri: true, mode: 'local', remote: false, detached: true });
  assert.match(detached, /独立窗口只读/);
  assert.match(detached, /主窗口/);
  assert.equal(linkAllowed({ tauri: true, mode: 'local', detached: true }), false, '独立窗口不允许改依赖');
});

test('clipTitle：长标题截断带省略号、空白压成单空格、空值不炸', () => {
  assert.equal(clipTitle('短标题'), '短标题');
  assert.equal(clipTitle('  多  个   空格  '), '多 个 空格');
  assert.equal(clipTitle('abcdefghijklmnopqrstuvwxyz', 10), 'abcdefghi…');
  assert.equal(clipTitle('abcdefghijklmnopqrstuvwxyz', 10).length, 10, '截断后总长不超过上限');
  assert.equal(clipTitle('x'.repeat(20), 20), 'x'.repeat(20), '刚好等于上限不截');
  assert.equal(clipTitle(null), '');
  assert.equal(clipTitle(undefined, 5), '');
});

test('linkConfirm：确认文案是「把 A 设为 B 的父任务？」的口径，带任务标题与后果说明', () => {
  const t = linkConfirm(N('t_bbb', '子任务标题'), N('t_aaa', '父任务标题'));
  // 注意：拖拽起手是父任务 A，落点是子任务 B → 问句写成 把 A 设为 B 的父任务？
  const p = linkConfirm(N('t_aaa', '父任务标题'), N('t_bbb', '子任务标题'));
  assert.match(p.title, /^把 t_aaa「父任务标题」设为 t_bbb「子任务标题」的父任务？$/);
  assert.match(p.note, /t_bbb 要等 t_aaa 完成/);
  assert.equal(p.ok, '确认设为父任务');
  assert.equal(p.cancel, '取消');
  assert.ok(t.title.includes('t_bbb'), '缺参数不抛错');
  const long = linkConfirm(N('t_aaa', '长'.repeat(40)), N('t_bbb', '短'));
  assert.ok(long.title.length < 90, '超长标题被截断，弹层不被撑爆');
  assert.ok(long.title.includes('…'));
  const empty = linkConfirm(null, undefined);
  assert.equal(typeof empty.title, 'string');
});

test('unlinkConfirm：删除确认文案写明删哪条边、只删依赖不动任务', () => {
  const u = unlinkConfirm(N('t_aaa', '父'), N('t_bbb', '子'));
  assert.equal(u.title, '删除依赖：t_aaa → t_bbb？');
  assert.match(u.note, /只删这条依赖/);
  assert.equal(u.ok, '确认删除依赖');
  assert.equal(u.cancel, '取消');
});

test('成功提示：把后端返回文本接在括号里；空 / 多空白也不难看', () => {
  assert.equal(linkDoneText('a', 'b', 'Linked a -> b'), '已建立依赖：a → b（Linked a -> b）');
  assert.equal(linkDoneText('a', 'b', ''), '已建立依赖：a → b');
  assert.equal(linkDoneText('a', 'b', null), '已建立依赖：a → b');
  assert.equal(unlinkDoneText('a', 'b', '  Unlinked a -> b  '), '已删除依赖：a → b（Unlinked a -> b）');
  assert.equal(unlinkDoneText('a', 'b', undefined), '已删除依赖：a → b');
});

test('draftPath：拖拽临时虚线是三次贝塞尔，反向拖也给出合法路径', () => {
  const f = draftPath(100, 50, 300, 120);
  assert.match(f, /^M100,50 C.+ 300,120$/);
  assert.ok(f.includes('C'), '用贝塞尔不用直线');
  const back = draftPath(300, 120, 100, 50);
  assert.match(back, /^M300,120 C.+ 100,50$/);
  assert.equal(typeof draftPath(0, 0, 0, 0), 'string');
  assert.match(draftPath(0, 0, 0, 0), /^M0,0 C/);
});

test('main.js 接线：连接点起手 / 临时虚线 / 校验 / 确认弹层 / invoke 契约 / 删除按钮 / 远程守卫', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(js.includes("from './links.js'"), '纯逻辑从 links.js 引入');
  for (const name of ['validateLink', 'validateUnlink', 'linkBlockedReason', 'linkConfirm', 'unlinkConfirm', 'linkDoneText', 'unlinkDoneText', 'draftPath']) {
    assert.ok(js.includes(name), '缺少引入：' + name);
  }
  /* 连接点把手：节点模板里有 .lkdot，pointerdown 起手，且拦住冒泡别触发选中 */
  assert.ok(js.includes('class="lkdot'), '节点卡片上要有连接点');
  assert.ok(js.includes("dot.addEventListener('pointerdown', ev => { ev.stopPropagation(); ev.preventDefault(); beginLink(n.id, ev); });"));
  assert.ok(js.includes('function beginLink(fromId, ev) {'));
  assert.ok(js.includes("window.addEventListener('pointermove', onLinkMove);"));
  assert.ok(js.includes("window.addEventListener('pointerup', onLinkUp);"));
  assert.ok(js.includes("window.addEventListener('pointercancel', onLinkCancel);"));
  assert.ok(js.includes("window.addEventListener('click', swallowLinkClick, true);"), '吞掉手势补发的 click，别误开抽屉');
  assert.ok(js.includes("setTimeout(() => window.removeEventListener('click', swallowLinkClick, true), 0);"));
  /* 临时 SVG 虚线（层在 index.html，路径在 main.js 里按鼠标更新） */
  assert.ok(js.includes("svg.innerHTML = '<path class=\"lktmp\" d=\"' + draftPath(a.x, a.y, p.x, p.y) + '\"/>';"));
  /* 落点校验 → 确认 → invoke */
  assert.ok(js.includes('function linkDropTargetAt(cx, cy)'));
  assert.ok(js.includes("const v = validateLink((D && D.edges) || [], job.from, tgt);"));
  assert.ok(js.includes("openLkPop('link', job.from, tgt, ev.clientX, ev.clientY);"));
  assert.ok(js.includes("invoke('task_link', { board: st.board, parent: job.parent, child: job.child })"), 'task_link 调用契约');
  assert.ok(js.includes("invoke('task_unlink', { board: st.board, parent: job.parent, child: job.child })"), 'task_unlink 调用契约');
  assert.ok(js.includes("job.err = msgOf(e);"), '失败原样显示后端错误');
  /* 边 hover × 删除 */
  assert.ok(js.includes('function placeEdgeDeletes()'));
  assert.ok(js.includes("del.setAttribute('class', 'edel');"));
  assert.ok(js.includes("del.innerHTML = '<title>删除依赖：' + esc(src) + ' → ' + esc(tgt) + '</title><circle r=\"9\"/><path d=\"M-3.2-3.2 3.2 3.2M3.2-3.2-3.2 3.2\"/>';"));
  assert.ok(js.includes("openLkPop('unlink', del.dataset.src, del.dataset.tgt, e.clientX, e.clientY);"));
  assert.ok(js.includes('<path class="edgehit" d="'), '透明宽命中区让细边好悬停');
  assert.ok(js.includes("if (g.classList.contains('noedit')) return;"), '聚合 / 折叠边不给删');
  /* 远程 / 浏览器预览禁用 */
  assert.ok(js.includes('function linkLockReason()'));
  assert.ok(js.includes("return linkBlockedReason({ tauri: isTauri, mode: CUR_MODE, remote: !!(cb && cb.classList.contains('remote')), detached: DET.detached });"), 'linkLockReason 必须把独立窗口传给 links.js 判定');
  assert.ok(js.includes('function linkEditsAllowed() { return linkLockReason() === \'\'; }'));
  /* 不破坏既有画布交互：原有的 pointerdown 早退（.node）与画布平移逻辑原样保留 */
  assert.ok(js.includes("if (e.target.closest('.node')) return;"), '节点上的起手仍归节点 / 连接点');
  assert.ok(js.includes("canvas.addEventListener('pointerdown'"));
  /* 切换看板 / 清空看板时把拖拽与弹层收掉 */
  assert.ok(js.includes('cancelLink(); hideLkPop();'));
  assert.ok(js.includes('if (LKC) closeLkPop();') && js.includes("else if (!$('#palMask').hidden) closePalette();"), 'Esc 先关依赖确认弹层');
});

test('index.html / styles.css：临时虚线层、确认弹层、连接点与 × 的样式都在', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(/<svg[^>]*id="lkSvg"[^>]*aria-hidden="true"[^>]*><\/svg>/.test(html), 'index.html 有临时连线层 #lkSvg');
  assert.ok(/<div[^>]*id="lkPop"[^>]*hidden[^>]*>[^<]*<\/div>/.test(html), 'index.html 有依赖确认弹层 #lkPop（默认 hidden）');
  assert.ok(html.indexOf('id="lkSvg"') < html.indexOf('id="nodes"'), '临时连线层在节点层下面，不挡落点命中');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  for (const sel of [
    '#lkSvg{', '.lktmp{', '.node .lkdot{', '.node:hover .lkdot,', '.node.lksrc .lkdot{', '.node.lktgt{',
    '#edges .edgehit{', '#edges .edel{', '#edges .edgeg:hover .edel{', '.lkpop{', '.lkpop[hidden]{',
    '.lkpop .lkq{', '.lkpop .lkerr{', '.lkpop .lkrow{', '.lg-lk{'
  ]) {
    assert.ok(css.includes(sel), '缺少样式：' + sel);
  }
  assert.ok(css.includes('pointer-events:stroke'), '边命中区要能接鼠标事件');
  assert.ok(css.includes('.canvas.linking{cursor:crosshair}'), '拖拽时给十字光标');
});
