// 抽屉事件分页状态机（drawer-events.js）单测：游标、合并去重、底部提示语义。
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV_PAGE, newEventState, syncEvents, mergeOlderPage, olderCursor, evFooter } from '../src/drawer-events.js';
import { EVENT_BATCH } from '../src/perf.js';

const mk = (id) => ({ id, ts: 1_700_000_000 + id, label: 'e' + id, tone: '', detail: '', st: '', kind: 'x' });

test('EV_PAGE 一页 100 条；EVENT_BATCH 一批 200 条', () => {
  assert.equal(EV_PAGE, 100);
  assert.equal(EVENT_BATCH, 200);
});

test('新任务：最新事件倒序成列表，按批铺开，先给「加载更多」', () => {
  const ev = newEventState();
  // flow 里 events 是旧→新；eventTotal 是全量总数
  const ok = syncEvents(ev, { id: 'T1', events: [mk(3), mk(4), mk(5)], eventTotal: 10 }, 2);
  assert.equal(ok, true);
  assert.equal(ev.task, 'T1');
  assert.deepEqual(ev.list.map(e => e.id), [5, 4, 3]);
  assert.equal(ev.total, 10);
  assert.equal(ev.hasMore, true);
  assert.equal(ev.shown, 2);
  assert.deepEqual(evFooter(ev, 2), { kind: 'more', label: '加载更多（已加载 2 / 共 10）', id: 'evMoreBtn' });
});

test('全部铺完且还有更早 → 「加载更早事件」+ 游标 = 最旧一条 id', () => {
  const ev = newEventState();
  syncEvents(ev, { id: 'T1', events: [mk(3), mk(4), mk(5)], eventTotal: 10 }, 2);
  ev.shown = ev.list.length;
  assert.deepEqual(evFooter(ev, 2), { kind: 'older', label: '加载更早事件（已加载 3 / 共 10）', id: 'evOlderBtn' });
  assert.deepEqual(olderCursor(ev), { ok: true, cursor: 3 });
});

test('合并更早一页：按 id 去重、追加到尾部、返回新增条数；到底后不再提示加载更早', () => {
  const ev = newEventState();
  syncEvents(ev, { id: 'T1', events: [mk(3), mk(4), mk(5)], eventTotal: 5 }, 10);
  ev.shown = ev.list.length;
  const add = mergeOlderPage(ev, { events: [mk(3), mk(2), mk(1)], total: 5, hasMore: false });
  assert.equal(add, 2);
  assert.deepEqual(ev.list.map(e => e.id), [5, 4, 3, 2, 1]);
  assert.equal(ev.total, 5);
  assert.equal(ev.hasMore, false);
  assert.equal(ev.shown, 5);
  // 重复合并同一页不增条目
  assert.equal(mergeOlderPage(ev, { events: [mk(2), mk(1)], total: 5, hasMore: false }), 0);
  assert.deepEqual(olderCursor(ev), { ok: false, reason: 'no-more' });
  assert.equal(evFooter(ev, 2).kind, 'end');
  assert.equal(evFooter(ev, 2).label, '已加载 5 / 共 5 条事件');
});

test('同一任务再同步：保留已分页加载的更早事件，只把新的插到前面', () => {
  const ev = newEventState();
  syncEvents(ev, { id: 'T1', events: [mk(3), mk(4), mk(5)], eventTotal: 10 }, 10);
  mergeOlderPage(ev, { events: [mk(2), mk(1)], total: 10, hasMore: true });
  assert.deepEqual(ev.list.map(e => e.id), [5, 4, 3, 2, 1]);
  syncEvents(ev, { id: 'T1', events: [mk(5), mk(6)], eventTotal: 10 }, 10);
  assert.deepEqual(ev.list.map(e => e.id), [6, 5, 4, 3, 2, 1]);
  assert.equal(ev.total, 10);
  assert.equal(ev.hasMore, true);
});

test('切换到另一个任务：状态重置，不混上一条的事件', () => {
  const ev = newEventState();
  syncEvents(ev, { id: 'T1', events: [mk(1), mk(2)], eventTotal: 2 }, 10);
  assert.equal(syncEvents(ev, { id: 'T2', events: [mk(9)], eventTotal: 1 }, 10), true);
  assert.equal(ev.task, 'T2');
  assert.deepEqual(ev.list.map(e => e.id), [9]);
  assert.equal(ev.hasMore, false);
  assert.equal(ev.shown, 1);
  assert.equal(ev.loading, false);
});

test('没有事件的任务返回 false，且不清掉上一次状态（由调用方决定显示空态）', () => {
  const ev = newEventState();
  syncEvents(ev, { id: 'T1', events: [mk(1)], eventTotal: 1 }, 10);
  assert.equal(syncEvents(ev, { id: 'T2', events: [], eventTotal: 0 }, 10), false);
  assert.equal(ev.task, 'T1');
  assert.deepEqual(ev.list.map(e => e.id), [1]);
});

test('总数有但列表为空：提示「加载更早」，但没有游标时不发请求', () => {
  const ev = newEventState();
  assert.equal(syncEvents(ev, { id: 'T1', events: [], eventTotal: 5 }, 10), true);
  assert.equal(ev.hasMore, true);
  assert.equal(evFooter(ev, 10).kind, 'older');
  assert.deepEqual(olderCursor(ev), { ok: false, reason: 'no-cursor' });
});

test('加载中：底部显示「正在加载更早事件…」且不给按钮', () => {
  const ev = newEventState();
  syncEvents(ev, { id: 'T1', events: [mk(3), mk(4)], eventTotal: 10 }, 10);
  ev.loading = true;
  assert.deepEqual(evFooter(ev, 10), { kind: 'loading', label: '正在加载更早事件…', id: '' });
});

test('小列表到底：显示「共 N 条事件」', () => {
  const ev = newEventState();
  syncEvents(ev, { id: 'T1', events: [mk(1), mk(2)], eventTotal: 2 }, 200);
  assert.deepEqual(evFooter(ev, 200), { kind: 'end', label: '共 2 条事件', id: '' });
});
