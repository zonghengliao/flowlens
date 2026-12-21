import test from 'node:test';
import assert from 'node:assert/strict';
import { weekStart, weekBounds, weekCompare, parseBriefHist, pushBriefHist, briefHistText, BRIEF_HIST_MAX, BRIEF_TEXT_MAX } from '../src/weekcmp.js';

const WED = new Date(2026, 11, 23, 12, 0, 0).getTime(); // 2026-12-23 周三 12:00 本地时间
const MON = new Date(2026, 11, 21, 0, 0, 0).getTime();   // 本周一 00:00
const LAST_MON = new Date(2026, 11, 14, 0, 0, 0).getTime();
const LAST_SUN = new Date(2026, 11, 20, 23, 59, 59, 999).getTime();

test('weekStart：周三落在本周一 00:00，周日算上一周', () => {
  assert.equal(weekStart(WED), MON);
  assert.equal(weekStart(new Date(2026, 11, 21, 0, 0, 0).getTime()), MON); // 周一当天
  assert.equal(weekStart(new Date(2026, 11, 27, 23, 59, 0).getTime()), MON); // 周日
  assert.equal(weekStart(new Date(2026, 11, 28, 0, 0, 0).getTime()), new Date(2026, 11, 28, 0, 0, 0).getTime()); // 下周一
});

test('weekBounds：本周 [周一 00:00, now]、上周 [上周一, 本周一-1ms]', () => {
  const b = weekBounds(WED);
  assert.equal(b.thisFrom, MON);
  assert.equal(b.lastFrom, LAST_MON);
  assert.equal(b.lastTo, LAST_SUN);
  assert.equal(b.now, WED);
});

test('weekCompare：吞吐 / 积压 / 成本三项及增量', () => {
  const H = 3600000;
  const nodes = [
    // 本周完成 2 个：成本 0.5 + 0.25
    { id: 'a', status: 'done', createdAt: MON - 50 * H, completedAt: MON + 2 * H, usage: { costUsd: 0.5 } },
    { id: 'b', status: 'done', createdAt: MON - 40 * H, completedAt: WED - H, usage: { costUsd: 0.25 } },
    // 上周完成 1 个：成本 1.0
    { id: 'c', status: 'done', createdAt: LAST_MON - 3 * H, completedAt: LAST_MON + 5 * H, usage: { costUsd: 1 } },
    // 更早完成：不进任何窗口
    { id: 'd', status: 'done', createdAt: LAST_MON - 200 * H, completedAt: LAST_MON - 10 * H, usage: { costUsd: 9 } },
    // 开放任务：上周之前创建仍开着（上周积压 +1、本周积压 +1）
    { id: 'e', status: 'running', createdAt: LAST_MON - 10 * H, completedAt: null },
    // 本周创建仍未完成（仅本周积压 +1）
    { id: 'f', status: 'todo', createdAt: MON + 1 * H },
    // 本周完成之后又来的任务，仍开着（本周积压 +1）
    { id: 'g', status: 'blocked', createdAt: WED - 2 * H },
    // 归档 / 边界伪节点：两者都不计
    { id: 'h', status: 'archived', createdAt: LAST_MON - 100 * H, completedAt: null },
    { id: 'i', status: 'done', boundary: true, createdAt: MON, completedAt: MON + H, usage: { costUsd: 7 } }
  ];
  const r = weekCompare(nodes, WED);
  assert.deepEqual(r.throughput, { cur: 2, prev: 1, delta: 1 });
  assert.deepEqual(r.cost, { cur: 0.75, prev: 1, delta: -0.25 });
  // 上周日结束时的未完成：a/b 上周就创建、本周才完成，当时仍开着 → a + b + e = 3（h/i 不计）；
  // 当前未完成：a、b 已完成，剩 e + f + g → 3
  assert.deepEqual(r.backlog, { cur: 3, prev: 3, delta: 0 });
});

test('weekCompare：空数据 / 缺 usage / 缺 createdAt 都不炸', () => {
  const r = weekCompare([{ id: 'x', status: 'done', completedAt: WED - 1000 }], WED);
  assert.deepEqual(r.throughput, { cur: 1, prev: 0, delta: 1 });
  assert.equal(r.cost.cur, 0);
  assert.deepEqual(r.backlog, { cur: 0, prev: 0, delta: 0 });
  const e = weekCompare(null, WED);
  assert.deepEqual(e.throughput, { cur: 0, prev: 0, delta: 0 });
  // 没有 createdAt 的开放任务无法判断是否已存在 → 不计积压
  assert.deepEqual(weekCompare([{ id: 'y', status: 'todo' }], WED).backlog, { cur: 0, prev: 0, delta: 0 });
});

test('parseBriefHist：坏数据当空、按时间倒序、超上限截断', () => {
  assert.deepEqual(parseBriefHist(null), []);
  assert.deepEqual(parseBriefHist('not json'), []);
  assert.deepEqual(parseBriefHist('{"a":1}'), []);
  assert.deepEqual(parseBriefHist('[{"at":0}]'), []);
  const base = new Date(2026, 11, 1, 9, 0, 0).getTime();
  const arr = [];
  for (let i = 0; i < BRIEF_HIST_MAX + 5; i++) arr.push({ at: base + i * 60000, freq: 'weekly', trigger: 'manual', done: i, total: 10 });
  const out = parseBriefHist(arr);
  assert.equal(out.length, BRIEF_HIST_MAX);
  assert.equal(out[0].at, base + (BRIEF_HIST_MAX + 4) * 60000);
  assert.equal(out[0].freq, 'weekly');
  assert.equal(out[0].trigger, 'manual');
});

test('pushBriefHist：最新在前、非法记录不写、超上限截尾', () => {
  const b2 = new Date(2026, 11, 1, 9, 0, 0).getTime();
  let list = [];
  list = pushBriefHist(list, { at: b2, done: 1, total: 2 });
  list = pushBriefHist(list, { at: b2 + 4000, done: 2, total: 2 });
  assert.equal(list[0].at, b2 + 4000);
  assert.equal(list[1].at, b2);
  assert.equal(list.length, 2);
  list = pushBriefHist(list, { at: 0 });
  assert.equal(list.length, 2);
  for (let i = 0; i < BRIEF_HIST_MAX + 3; i++) list = pushBriefHist(list, { at: b2 + 10000 + i * 1000 });
  assert.equal(list.length, BRIEF_HIST_MAX);
  assert.equal(list[0].at, b2 + 10000 + (BRIEF_HIST_MAX + 2) * 1000);
});

test('briefHistText：日期/频率/触发/完成数/成本', () => {
  const at = new Date(2026, 11, 21, 9, 5, 0).getTime();
  const t = briefHistText({ at, freq: 'daily', trigger: 'auto', done: 3, total: 8, costUsd: 0.125 });
  assert.equal(t, '12-21 09:05 · 每日 · 定时 · 3/8 完成（¥0.13）');
  const t2 = briefHistText({ at, freq: 'weekly', trigger: 'manual', done: 1, total: 1, costUsd: 0 });
  assert.equal(t2, '12-21 09:05 · 每周 · 手动 · 1/1 完成');
});

test('parseBriefHist：简报正文归档保留、超长截到 BRIEF_TEXT_MAX、缺省为空串', () => {
  const base = new Date(2026, 11, 21, 9, 0, 0).getTime();
  const long = 'x'.repeat(BRIEF_TEXT_MAX + 200);
  const out = parseBriefHist([
    { at: base, text: '# 简报\n正文', done: 1, total: 2 },
    { at: base - 60000, text: long },
    { at: base - 120000 }
  ]);
  assert.equal(out[0].text, '# 简报\n正文');
  assert.equal(out[1].text.length, BRIEF_TEXT_MAX);
  assert.equal(out[2].text, '');
});
