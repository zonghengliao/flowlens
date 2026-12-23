// 卡死雷达视图（stall-view.js）单测：空态文案 / 摘要 pill / 列表条数上限 / 转义与按钮。
import test from 'node:test';
import assert from 'node:assert/strict';
import { stallEmptyHint, stallHeadHtml, stallInnerHtml, stallRowHtml, stallModalInnerHtml } from '../src/stall-view.js';

const okItem = { taskId: 'T1', title: '正常任务', level: 'ok', idleSecs: 12, workerPid: 100, pidAlive: true, logIdleSecs: 3, reason: '' };
const slowItem = { taskId: 'T2', title: '偏慢 <b>任务</b>', level: 'slow', idleSecs: 700, workerPid: 101, pidAlive: true, logIdleSecs: 690, reason: '12m 没有新事件' };
const badItem = { taskId: 'T3', title: '卡死任务', level: 'stalled', idleSecs: 1800, workerPid: 102, pidAlive: false, logIdleSecs: 1800, reason: 'worker 进程已退出' };

const scan = (items, extra = {}) => ({ slowSecs: 600, stallSecs: 1200, adaptive: false, items, ...extra });
const opts = { tauri: true, mode: 'local' };

test('stallEmptyHint：非 Tauri / 远程模式 / 无数据 三种空态', () => {
  assert.match(stallEmptyHint({ tauri: false, mode: 'local', data: scan([]) }), /只在本机模式可用/);
  assert.match(stallEmptyHint({ tauri: true, mode: 'remote', data: scan([]) }), /只在本机模式可用/);
  assert.match(stallEmptyHint({ tauri: true, mode: 'local', data: null }), /正在扫描/);
  assert.equal(stallEmptyHint({ tauri: true, mode: 'local', data: scan([okItem]) }), '');
});

test('stallHeadHtml：固定阈值文案与 pill 级别', () => {
  const h = stallHeadHtml(scan([okItem]));
  assert.match(h, /全部正常/);
  assert.match(h, /执行中 1 个/);
  assert.match(h, /阈值 偏慢 ≥10 分 \/ 卡死 ≥20 分/);
  assert.match(h, /stpill ok/);
  const bad = stallHeadHtml(scan([okItem, slowItem, badItem]));
  assert.match(bad, /疑似卡死 1/);
  assert.match(bad, /stpill bad/);
  assert.match(bad, /正常 1 个/);
});

test('stallHeadHtml：自适应阈值走「按负责人历史 P90」文案', () => {
  const h = stallHeadHtml(scan([okItem], { adaptive: true, slowSecs: 300, stallSecs: 900 }));
  assert.match(h, /自适应阈值（按负责人历史 P90，样本不足回默认 5\/15 分）/);
});

test('stallInnerHtml：全部正常 / 无任务 两种空态', () => {
  assert.match(stallInnerHtml(scan([]), opts), /当前没有执行中的任务/);
  assert.match(stallInnerHtml(scan([okItem]), opts), /1 个执行中任务心跳正常/);
});

test('stallInnerHtml：最多列 6 条并提示剩余数量，非 ok 项带 reason', () => {
  const items = [];
  for (let i = 0; i < 9; i++) items.push({ ...slowItem, taskId: 'T' + i });
  const h = stallInnerHtml(scan(items), opts);
  assert.equal((h.match(/class="irow"/g) || []).length, 6);
  assert.match(h, /另有 3 个，点右上「打开雷达」看全部/);
  assert.ok(!h.includes('<b>'), '标题里的尖括号必须被转义');
  assert.match(h, /偏慢：12m 没有新事件/);
});

test('stallRowHtml：级别标签 + 恢复命令按钮（只复制不执行）', () => {
  const h = stallRowHtml(badItem, 'dev');
  assert.match(h, /strow bad/);
  assert.match(h, /data-sact="logs" data-id="T3"/);
  assert.match(h, /data-sact="diag" data-id="T3"/);
  assert.match(h, /data-sact="cmd" data-id="T3"/);
  assert.match(h, /只复制到剪贴板，不会自动执行/);
  assert.match(h, /worker 进程已退出/);
  assert.match(h, /pid 102 不在/);
  // 恢复命令不进 HTML：按钮只带 data-id，点击时由 main.js 现算（避免把命令塞进属性里被误当可执行链接）
  assert.ok(!h.includes('hermes kanban'));
});

test('stallModalInnerHtml：无注意项直接报正常，有则逐行列出并带判定依据', () => {
  assert.match(stallModalInnerHtml(scan([okItem]), opts), /心跳正常，日志也在写/);
  const h = stallModalInnerHtml(scan([okItem, slowItem, badItem]), { ...opts, board: 'dev' });
  assert.equal((h.match(/class="strow /g) || []).length, 2);
  assert.match(h, /判定依据：/);
  assert.match(h, /data-id="T2"/);
  assert.match(h, /data-id="T3"/);
});
