/* 抽屉「事件」页签的分页状态机（纯逻辑；DOM 渲染留在 main.js）。
 * flow 只带每个任务最新 60 条事件（eventTotal 是总数）；更早的按游标向后端 task_events
 * 分页取（每页 EV_PAGE 条），DOM 再按 EVENT_BATCH 分批铺，不一次把上千条塞进页面。
 * 抽出来是把「游标怎么算、合并怎么去重、底部提示什么」的规则锁进单测。 */
import { EVENT_BATCH } from './perf.js';

export const EV_PAGE = 100;

export function newEventState() {
  return { task: '', list: [], shown: 0, total: 0, hasMore: false, loading: false };
}

/** 同步 flow 带来的最新事件（保留已分页加载的更早部分）。返回 false = 该任务没有事件可显示。 */
export function syncEvents(ev, n, batch = EVENT_BATCH) {
  const fresh = (n.events || []).slice().reverse();
  const totalFromFlow = Number(n.eventTotal || 0);
  if (!fresh.length && !(totalFromFlow > 0)) return false;
  if (ev.task !== n.id) {
    ev.task = n.id; ev.shown = 0; ev.loading = false;
    ev.list = fresh;
    ev.total = Math.max(totalFromFlow, fresh.length);
    ev.hasMore = fresh.length < ev.total;
  } else {
    const ids = fresh.filter(e => e.id != null).map(e => e.id);
    const minId = ids.length ? Math.min(...ids) : null;
    if (minId != null) {
      const older = ev.list.filter(e => e.id != null && e.id < minId);
      ev.list = fresh.concat(older);
    } else ev.list = fresh;
    ev.total = Math.max(totalFromFlow, ev.list.length);
    ev.hasMore = ev.list.length < ev.total;
    if (ev.shown) ev.shown = Math.min(ev.list.length, Math.max(ev.shown, Math.min(batch, fresh.length)));
  }
  if (!ev.shown) ev.shown = Math.min(batch, ev.list.length);
  return true;
}

/** 把 task_events 返回的一页并入状态（按 id 去重，追加到尾部 = 更早）；返回新增条数。 */
export function mergeOlderPage(ev, page) {
  const got = page && Array.isArray(page.events) ? page.events : [];
  const seen = new Set(ev.list.map(e => e.id).filter(x => x != null));
  const add = got.filter(e => e && !seen.has(e.id));
  ev.list = ev.list.concat(add);
  ev.total = Number(page && page.total) || Math.max(ev.total, ev.list.length);
  ev.hasMore = !!(page && page.hasMore);
  ev.shown = Math.min(ev.list.length, ev.shown + add.length);
  return add.length;
}

/** 能否请求更早一页：游标 = 列表最后一条事件的 id（null id = 没法向后端翻页）。 */
export function olderCursor(ev) {
  if (!ev.hasMore) return { ok: false, reason: 'no-more' };
  const oldest = ev.list[ev.list.length - 1];
  if (!oldest || oldest.id == null) return { ok: false, reason: 'no-cursor' };
  return { ok: true, cursor: oldest.id };
}

/** 底部提示条语义：{ kind: 'loading'|'more'|'older'|'end', label, id }（id = 按钮元素 id）。 */
export function evFooter(ev, batch = EVENT_BATCH) {
  const total = Math.max(ev.total || 0, ev.list.length);
  if (ev.loading) return { kind: 'loading', label: '正在加载更早事件…', id: '' };
  if (ev.shown < ev.list.length) {
    return { kind: 'more', label: '加载更多（已加载 ' + ev.shown + ' / 共 ' + total + '）', id: 'evMoreBtn' };
  }
  if (ev.hasMore) {
    return { kind: 'older', label: '加载更早事件（已加载 ' + ev.list.length + ' / 共 ' + total + '）', id: 'evOlderBtn' };
  }
  const label = ev.list.length > batch || total > ev.list.length
    ? '已加载 ' + ev.list.length + ' / 共 ' + total + ' 条事件'
    : '共 ' + total + ' 条事件';
  return { kind: 'end', label, id: '' };
}
