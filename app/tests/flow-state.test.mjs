// 流程拉取过期响应判定（app/src/flow-state.js）纯函数单测。
// 场景：切看板 / 切项目 / 重连 / 新轮询后，旧请求的响应晚到，不能覆盖新目标页面状态。
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isFlowRequestCurrent, flowTargetKey } from '../src/flow-state.js';

test('isFlowRequestCurrent：序号与目标都匹配才是当前请求；旧序号 / 旧目标一律丢弃', () => {
  const req = { gen: 7, board: 'dev', project: 'p_1' };
  assert.equal(isFlowRequestCurrent(req, 7, 'dev', 'p_1'), true, '序号 + 看板 + 项目全匹配 → 当前请求');
  // 旧序号：期间又发了 loadFlow / poll / 切目标，即使目标字符串相同也要丢弃
  assert.equal(isFlowRequestCurrent(req, 8, 'dev', 'p_1'), false, '旧序号响应');
  // 旧目标：看板或项目任一已切换都要丢弃（避免旧看板数据写进新看板）
  assert.equal(isFlowRequestCurrent(req, 7, 'ops', 'p_1'), false, '旧看板响应');
  assert.equal(isFlowRequestCurrent(req, 7, 'dev', 'p_2'), false, '旧项目响应');
  assert.equal(isFlowRequestCurrent(req, 8, 'ops', 'p_2'), false, '序号与目标都过期');
  // 缺失 / 脏请求按过期处理，不抛错
  assert.equal(isFlowRequestCurrent(null, 7, 'dev', 'p_1'), false);
  assert.equal(isFlowRequestCurrent(undefined, 7, 'dev', 'p_1'), false);
  assert.equal(isFlowRequestCurrent({}, 0, undefined, undefined), false, '缺 gen / 目标的脏请求不得命中');
  // 空看板 / 空项目是合法目标值：显式 null 与 null 匹配，与被替换成别的值不匹配
  const empty = { gen: 1, board: null, project: null };
  assert.equal(isFlowRequestCurrent(empty, 1, null, null), true);
  assert.equal(isFlowRequestCurrent(req, 7, undefined, 'p_1'), false);
  // 字符串 id 不做隐式类型转换：数字同一性不同也算旧目标
  assert.equal(isFlowRequestCurrent({ gen: 2, board: 'dev', project: 1 }, 2, 'dev', '1'), false);
});

test('flowTargetKey：看板 + 项目合成唯一目标键，空值归一且不会跨字段混淆', () => {
  assert.equal(flowTargetKey('dev', 'p_1'), flowTargetKey('dev', 'p_1'));
  assert.notEqual(flowTargetKey('dev', 'p_1'), flowTargetKey('dev', 'p_2'));
  assert.notEqual(flowTargetKey('dev', 'p_1'), flowTargetKey('ops', 'p_1'));
  // 空值归一：null / undefined / '' 等价，不会拼出 'null' / 'undefined'
  assert.equal(flowTargetKey(null, undefined), flowTargetKey('', ''));
  // 看板 / 项目 id 里常见的 '|' 不是分隔符：不会把 ('a|b','c') 和 ('a','b|c') 混成同一个键
  assert.notEqual(flowTargetKey('a|b', 'c'), flowTargetKey('a', 'b|c'));
});


test('异步竞态：切看板后晚到的旧响应被丢弃，新目标状态不被覆盖', async () => {
  let gen = 0, board = 'dev', project = 'p1';
  let state = null;
  const deferred = () => {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
  };
  const load = async (b, p, gate) => {
    const req = { gen: ++gen, board: b, project: p };
    const data = await gate.promise;
    if (!isFlowRequestCurrent(req, gen, board, project)) return false;
    state = data;
    return true;
  };

  const oldGate = deferred();
  const oldReq = load('dev', 'p1', oldGate); // 旧看板请求在途
  // 用户切到 ops/p2：switchBoard/switchProject 会立即递增 flowGen 作废旧请求
  board = 'ops'; project = 'p2'; gen++;
  const newGate = deferred();
  const newReq = load('ops', 'p2', newGate);

  newGate.resolve({ board: 'ops', project: 'p2', nodes: ['new'] });
  assert.equal(await newReq, true);
  assert.deepEqual(state, { board: 'ops', project: 'p2', nodes: ['new'] });

  // 旧响应更晚返回：序号与目标都已过期，不得覆盖当前页面状态
  oldGate.resolve({ board: 'dev', project: 'p1', nodes: ['old'] });
  assert.equal(await oldReq, false);
  assert.deepEqual(state, { board: 'ops', project: 'p2', nodes: ['new'] });
});

test('main.js 接线：loadFlow/poll 在每次 await 后校验 isFlowRequestCurrent，切板/切项目/重连递增 flowGen', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(js.includes("import { isFlowRequestCurrent } from './flow-state.js';"));
  const loadBlock = js.slice(js.indexOf('async function loadFlow(refit) {'), js.indexOf('let polling = false;'));
  const pollBlock = js.slice(js.indexOf('async function poll(force) {'), js.indexOf('/* ---------- Agent 架构视图'));
  for (const [name, block] of [['loadFlow', loadBlock], ['poll', pollBlock]]) {
    assert.ok(block.includes('const req = { gen: ++flowGen, board: st.board, project: st.project };'), name + ' 应带请求代数与目标快照');
    assert.ok(block.includes('const current = () => isFlowRequestCurrent(req, flowGen, st.board, st.project);'), name + ' 应以纯函数判定是否仍是当前请求');
    const awaits = block.match(/await invoke\(/g) || [];
    const checks = block.match(/if \(!current\(\)\) return false;/g) || [];
    assert.ok(awaits.length >= 2, name + ' 应有多次异步状态拉取');
    assert.ok(checks.length >= awaits.length, name + ' 每个 await 之后都要校验，过期响应一律丢弃（' + checks.length + '/' + awaits.length + '）');
  }
  for (const [start, end] of [
    ['async function switchBoard(slug) {', 'async function switchProject(id) {'],
    ['async function switchProject(id) {', 'function apply('],
    ['function showEmptyBoard(slug) {', 'async function loadAllBoards()'],
    ['async function reconnect() {', '/* ---------- 外壳路由'],
  ]) {
    const i = js.indexOf(start), j = js.indexOf(end, i);
    assert.ok(i >= 0 && j > i, '找不到片段：' + start);
    assert.ok(js.slice(i, j).includes('flowGen++'), start + ' 应作废旧请求');
  }
});
