// 收件箱视图（inbox-view.js）单测：范围筛选 / 类型计数 / 条目 HTML（写按钮只在允许写时出现）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { IB_KINDS, ibKindLabel, ibWaitText, ibScopedItems, ibFilterItems, ibCounts, ibItemHtml, ibPendingHtml } from '../src/inbox-view.js';

const items = [
  { id: 'T1', board: 'dev', project: 'p1', kind: 'review', title: '等审的卡', assignee: 'manong', since: 1_699_999_875 },
  { id: 'T2', board: 'dev', project: 'p1', kind: 'blocked', title: '被阻塞的卡', assignee: '', since: 0 },
  { id: 'T3', board: 'dev', project: '', kind: 'stalled', title: '疑似卡死', assignee: 'laoliu', workerPid: 4242, since: 0 },
  { id: 'T4', board: 'ops', project: 'p2', kind: 'orphan', title: '僵尸认领', assignee: 'jiucai', since: 0 },
  { id: 'T5', board: 'dev', project: 'p1', kind: 'review', title: '另一张待审', assignee: 'coder', since: 0 }
];

test('IB_KINDS：顺序与文案固定（全部 → 待审 → 阻塞 → 疑似卡死 → 僵尸认领）', () => {
  assert.deepEqual(IB_KINDS.map(([k]) => k), ['all', 'review', 'blocked', 'stalled', 'orphan']);
  assert.deepEqual(IB_KINDS.map(([, l]) => l), ['全部', '待审', '阻塞', '疑似卡死', '僵尸认领']);
  assert.equal(ibKindLabel('review'), '待审');
  assert.equal(ibKindLabel('orphan'), '僵尸认领');
  assert.equal(ibKindLabel('weird'), 'weird');
  assert.equal(ibKindLabel(''), '');
});

test('ibWaitText：since 秒/毫秒都认，未来时间不显示', () => {
  const now = 1_700_000_000_000;
  // since 是秒：约 2m 5s 前
  assert.equal(ibWaitText({ since: 1_699_999_875 }, now), '已等待 2m 5s');
  // since 是毫秒
  assert.equal(ibWaitText({ since: now - 45_000 }, now), '已等待 45s');
  assert.equal(ibWaitText({ since: 0 }, now), '');
  assert.equal(ibWaitText({ since: now / 1000 + 100 }, now), '');
  assert.equal(ibWaitText(null, now), '');
});

test('ibScopedItems：全部看板 vs 当前看板当前项目（项目为空只留无项目任务）', () => {
  const list = ibScopedItems(items, { scope: 'all', board: 'dev', project: 'p1' });
  assert.equal(list.length, 5);
  const p1 = ibScopedItems(items, { scope: 'project', board: 'dev', project: 'p1' });
  assert.deepEqual(p1.map(i => i.id), ['T1', 'T2', 'T5']);
  const none = ibScopedItems(items, { scope: 'project', board: 'dev', project: '' });
  assert.deepEqual(none.map(i => i.id), ['T3']);
  assert.deepEqual(ibScopedItems(null, { scope: 'all' }), []);
  // 不修改原数组
  assert.equal(items.length, 5);
});

test('ibFilterItems + ibCounts：按类型筛、计数含 all', () => {
  assert.equal(ibFilterItems(items, 'all').length, 5);
  assert.deepEqual(ibFilterItems(items, 'review').map(i => i.id), ['T1', 'T5']);
  assert.deepEqual(ibFilterItems(items, 'stalled').map(i => i.id), ['T3']);
  assert.deepEqual(ibCounts(items), { all: 5, review: 2, blocked: 1, stalled: 1, orphan: 1 });
  assert.deepEqual(ibCounts([]), { all: 0, review: 0, blocked: 0, stalled: 0, orphan: 0 });
});

test('ibItemHtml：只读模式不出写按钮，但有「打开」', () => {
  const h = ibItemHtml(items[0], { w: false, now: 1_700_000_000_000 });
  assert.ok(h.includes('data-ia="open"'));
  assert.ok(!h.includes('data-ia="complete"'));
  assert.ok(!h.includes('data-ia="unblock"'));
  assert.ok(h.includes('等审的卡'));
  assert.ok(h.includes('负责 manong'.replace('负责', '负责人')));
  assert.ok(h.includes('已等待 2m 5s'), h);
  assert.ok(h.includes('dev / p1'));
});

test('ibItemHtml：可写时待审给 通过/打回/改派/评论，阻塞给 解阻塞/改派', () => {
  const r = ibItemHtml(items[0], { w: true, now: 1_700_000_000_000 });
  for (const a of ['complete', 'request_changes', 'reassign', 'comment', 'open']) {
    assert.ok(r.includes('data-ia="' + a + '"'), '缺按钮 ' + a);
  }
  const b = ibItemHtml(items[1], { w: true, now: 1_700_000_000_000 });
  assert.ok(b.includes('data-ia="unblock"'));
  assert.ok(b.includes('data-ia="reassign"'));
  assert.ok(!b.includes('data-ia="complete"'));
  assert.ok(b.includes('未分配'));
  // 疑似卡死 / 僵尸认领只给打开（不做猜测性写动作）
  const s = ibItemHtml(items[2], { w: true, now: 1_700_000_000_000 });
  assert.ok(s.includes('data-ia="open"'));
  assert.ok(!s.includes('data-ia="unblock"'));
  assert.ok(s.includes('pid 4242'));
});

test('ibItemHtml：当前正在填表单的条目高亮 on；标题里的 HTML 被转义', () => {
  const x = { id: 'T9', board: 'dev', kind: 'review', title: '<img src=x onerror=alert(1)>', reason: 'a\n  b' };
  const h = ibItemHtml(x, { w: true, activeId: 'T9', now: 1_700_000_000_000 });
  assert.ok(h.includes('inbox-item on'));
  assert.ok(!h.includes('<img'));
  assert.ok(h.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(h.includes('>a b<'));
  const h2 = ibItemHtml(x, { w: false, activeId: 'other', now: 1_700_000_000_000 });
  assert.ok(!h2.includes('inbox-item on'));
});

test('ibPendingHtml：只读兜底的待关注项，三类标签 + 时间 + 转义', () => {
  const now = 1_700_000_000_000;
  const r = ibPendingHtml({ id: 'T1', kind: 'review', title: '待审卡', assignee: 'manong', since: 1_699_999_940 }, now);
  assert.ok(r.includes('data-inbox="T1"'));
  assert.ok(r.includes('>待审<'));
  assert.ok(r.includes('负责人 manong'));
  assert.ok(r.includes('已等待 1m'));
  assert.ok(ibPendingHtml({ id: 'T2', kind: 'zombie', title: 'x' }, now).includes('>僵尸认领<'));
  assert.ok(ibPendingHtml({ id: 'T3', kind: 'blocked', title: 'x' }, now).includes('>阻塞<'));
  assert.ok(ibPendingHtml({ id: 'T4', kind: 'blocked', title: '<b>x</b>' }, now).includes('&lt;b&gt;x&lt;/b&gt;'));
});
