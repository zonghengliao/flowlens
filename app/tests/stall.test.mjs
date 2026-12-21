import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fmtAge, stallTone, stallLevelLabel, stallSummary, stallChipText, stallMeta,
  stallRecoverCmd, normalizeStallMinutes, stallPrefsGet, stallPrefsSet,
  stallAutoGet, stallAutoSet, stallScanArgs,
  SLOW_DEFAULT_MIN, STALL_DEFAULT_MIN
} from '../src/stall.js';

const rep = (items) => ({ at: 100, slowSecs: 600, stallSecs: 1200, stalled: 0, slow: 0, items });

test('fmtAge：秒/分钟/小时', () => {
  assert.equal(fmtAge(0), '0 秒');
  assert.equal(fmtAge(45), '45 秒');
  assert.equal(fmtAge(120), '2 分钟');
  assert.equal(fmtAge(3600), '1 小时');
  assert.equal(fmtAge(3600 + 300), '1 小时 5 分');
  assert.equal(fmtAge(-9), '0 秒');
  assert.equal(fmtAge('x'), '0 秒');
});

test('stallTone / stallLevelLabel', () => {
  assert.equal(stallTone('orphan'), 'bad');
  assert.equal(stallTone('stalled'), 'bad');
  assert.equal(stallTone('slow'), 'warn');
  assert.equal(stallTone('ok'), 'ok');
  assert.equal(stallLevelLabel('orphan'), '孤儿 run');
  assert.equal(stallLevelLabel('stalled'), '疑似卡死');
  assert.equal(stallLevelLabel('slow'), '偏慢');
  assert.equal(stallLevelLabel('zzz'), '正常');
});

test('stallSummary：只数真实任务；卡死压过偏慢', () => {
  const r = rep([
    { taskId: 't_a', level: 'stalled', idleSecs: 1500 },
    { taskId: 't_b', level: 'orphan', idleSecs: 10 },
    { taskId: 't_c', level: 'slow', idleSecs: 700 },
    { taskId: 't_d', level: 'ok', idleSecs: 5 },
  ]);
  const s = stallSummary(r);
  assert.equal(s.stalled, 2);
  assert.equal(s.slow, 1);
  assert.equal(s.total, 4);
  assert.equal(s.attention, 3);
  assert.equal(s.level, 'bad');
  // 远程模式占位（空 taskId）不计
  const e = stallSummary(rep([{ taskId: '', level: 'ok', title: '远程模式' }]));
  assert.equal(e.total, 0);
  assert.equal(e.level, 'ok');
  assert.equal(stallSummary(null).total, 0);
});

test('stallChipText：卡死优先，纯偏慢次之，正常为空', () => {
  assert.equal(stallChipText(rep([{ taskId: 'a', level: 'stalled', idleSecs: 1 }])), '疑似卡死 1');
  assert.equal(stallChipText(rep([{ taskId: 'a', level: 'stalled' }, { taskId: 'b', level: 'slow' }])), '疑似卡死 1');
  assert.equal(stallChipText(rep([{ taskId: 'a', level: 'slow' }])), '偏慢 1');
  assert.equal(stallChipText(rep([{ taskId: 'a', level: 'ok' }])), '');
  assert.equal(stallChipText(rep([])), '');
  assert.equal(stallChipText(null), '');
});

test('stallMeta：运行/空闲/日志/pid/负责人', () => {
  const m = stallMeta({ startedAt: 1, runningSecs: 1800, idleSecs: 1500, logIdleSecs: 1400, workerPid: 4321, pidAlive: true, assignee: 'manong' });
  assert.equal(m, '已运行 30 分钟 · 空闲 25 分钟 · 日志 23 分钟前 · pid 4321 在 · manong');
  const dead = stallMeta({ startedAt: null, runningSecs: 0, idleSecs: 900, logIdleSecs: null, workerPid: 99, pidAlive: false, assignee: '' });
  assert.equal(dead, '空闲 15 分钟 · pid 99 不在');
  const noLog = stallMeta({ startedAt: 1, runningSecs: 60, idleSecs: 30, logIdleSecs: null, pidAlive: null });
  assert.equal(noLog, '已运行 1 分钟 · 空闲 30 秒');
});

test('stallRecoverCmd：孤儿→reclaim 孤儿原因；卡死→reclaim 卡死原因；偏慢→tail；空 id→空串', () => {
  const orphan = stallRecoverCmd('dev', { taskId: 't_1', level: 'orphan', idleSecs: 30 });
  assert.match(orphan, /^hermes kanban --board dev reclaim t_1 --reason "/);
  assert.match(orphan, /孤儿 run/);
  const stalled = stallRecoverCmd('dev', { taskId: 't_2', level: 'stalled', idleSecs: 1500 });
  assert.match(stalled, /^hermes kanban --board dev reclaim t_2 --reason "疑似卡死：25 分钟/);
  assert.equal(stallRecoverCmd('flowlens', { taskId: 't_3', level: 'slow', idleSecs: 700 }), 'hermes kanban --board flowlens tail t_3');
  assert.equal(stallRecoverCmd('dev', { taskId: '', level: 'stalled' }), '');
  assert.equal(stallRecoverCmd('', { taskId: 't_4', level: 'slow' }), 'hermes kanban tail t_4');
  // 只生成命令文本，绝不含 shell 串联
  assert.equal(/[;&|`$]/.test(stalled.replace(/[^\x00-\x7f]/g, '')), false);
});

test('normalizeStallMinutes：缺省/非法回默认，stall 不得小于 slow', () => {
  assert.deepEqual(normalizeStallMinutes(undefined, undefined), { slowMin: SLOW_DEFAULT_MIN, stallMin: STALL_DEFAULT_MIN });
  assert.deepEqual(normalizeStallMinutes(0, -3), { slowMin: SLOW_DEFAULT_MIN, stallMin: STALL_DEFAULT_MIN });
  assert.deepEqual(normalizeStallMinutes('abc', 'xyz'), { slowMin: SLOW_DEFAULT_MIN, stallMin: STALL_DEFAULT_MIN });
  assert.deepEqual(normalizeStallMinutes(15, 5), { slowMin: 15, stallMin: 15 });
  assert.deepEqual(normalizeStallMinutes('5', '12'), { slowMin: 5, stallMin: 12 });
  assert.deepEqual(normalizeStallMinutes(2.6, 9.2), { slowMin: 3, stallMin: 9 });
});

test('stallPrefsGet / stallPrefsSet：读写 fl.stall，坏 JSON 回默认', () => {
  const mem = new Map();
  const st = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  assert.deepEqual(stallPrefsGet(st), { slowMin: 10, stallMin: 20, slowSecs: 600, stallSecs: 1200 });
  const saved = stallPrefsSet(5, 15, st);
  assert.deepEqual(saved, { slowMin: 5, stallMin: 15, slowSecs: 300, stallSecs: 900 });
  assert.equal(mem.get('fl.stall'), '{"slowMin":5,"stallMin":15}');
  assert.deepEqual(stallPrefsGet(st), { slowMin: 5, stallMin: 15, slowSecs: 300, stallSecs: 900 });
  mem.set('fl.stall', '{bad');
  assert.deepEqual(stallPrefsGet(st), { slowMin: 10, stallMin: 20, slowSecs: 600, stallSecs: 1200 });
  // 保存时 stall < slow 会被抬到等于 slow
  assert.deepEqual(stallPrefsSet(30, 10, st), { slowMin: 30, stallMin: 30, slowSecs: 1800, stallSecs: 1800 });
});

test('FlowLens-56 自适应开关：默认开，存 fl.stall.auto；开时 stall_scan 不传阈值', () => {
  const m = new Map();
  const st = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  assert.equal(stallAutoGet(st), true);
  assert.equal(stallAutoSet(false, st), false);
  assert.equal(stallAutoGet(st), false);
  assert.equal(st.getItem('fl.stall.auto'), '0');
  assert.equal(stallAutoSet(true, st), true);
  assert.equal(stallAutoGet(st), true);
  const P = stallPrefsSet(5, 15, st);
  // 自适应：只传 board，阈值交给后端按负责人历史 P90
  assert.deepEqual(stallScanArgs('dev', P, true), { board: 'dev' });
  // 关掉自适应：按手调分钟传两个阈值
  assert.deepEqual(stallScanArgs('dev', P, false), { board: 'dev', slowSecs: 300, stallSecs: 900 });
});
