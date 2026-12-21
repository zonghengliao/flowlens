// 刷新频率：纯函数 + 可注入定时器的统一调度器（node --test 可直接测）
// 合法值 1500 / 5000 / 15000 / 30000 / 0（0 = 暂停）；默认 1500ms（与原有 flow 轮询间隔一致）

export const POLL_KEY = 'fl.poll';
export const DEFAULT_POLL_MS = 1500;

export const POLL_OPTIONS = [
  { ms: 1500, label: '1.5 秒', short: '1.5s', sub: '最灵敏（默认，与原来一致）' },
  { ms: 5000, label: '5 秒', short: '5s', sub: '折中：变化稍晚一点看到' },
  { ms: 15000, label: '15 秒', short: '15s', sub: '省心：开销低' },
  { ms: 30000, label: '30 秒', short: '30s', sub: '省电：几乎不占资源' },
  { ms: 0, label: '暂停', short: '已暂停', sub: '停止自动刷新，仍可手动「立即刷新」' }
];
export const POLL_VALUES = POLL_OPTIONS.map(o => o.ms);

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* localStorage 里是字符串（getItem 可能是 null / '0' / '1500' / 脏数据）：只有合法值被接受，其余回默认 */
export function normalizePollMs(v) {
  if (v == null || v === '') return DEFAULT_POLL_MS;
  const n = Number(v);
  return POLL_VALUES.indexOf(n) >= 0 ? n : DEFAULT_POLL_MS;
}

export function isPollPaused(v) { return normalizePollMs(v) === 0; }

export function pollOption(ms) {
  const v = normalizePollMs(ms);
  return POLL_OPTIONS.find(o => o.ms === v) || POLL_OPTIONS[0];
}

/* 间隔的中文名；暂停时给明确状态词，避免只显示「0」让人猜 */
export function pollLabel(ms) {
  const o = pollOption(ms);
  return o.ms === 0 ? '刷新已暂停' : o.label;
}

/* 顶栏按钮文字：暂停时写「刷新已暂停」（界面可见标识），否则「刷新 1.5s」 */
export function pollButtonText(ms) {
  const o = pollOption(ms);
  return o.ms === 0 ? '刷新已暂停' : '刷新 ' + o.short;
}

export function pollTitle(ms) {
  const o = pollOption(ms);
  return (o.ms === 0
    ? '自动刷新已暂停（点击选择间隔或「立即刷新」'
    : '刷新频率：' + o.label + '（点击修改 / 暂停') + '，存本机 fl.poll）';
}

/* 下拉菜单项（结构同 layout 菜单：html / on / 附加字段）：
   refresh=true → 立即刷新；ms → 选中的间隔（0 = 暂停） */
export function pollMenuItems(current) {
  const cur = normalizePollMs(current);
  const items = [{
    html: '<div class="mwrap"><b>⟳ 立即刷新</b><span class="msub">现在拉一次流程与活动会话，不影响自动刷新频率</span></div>' +
      '<span class="kbd">立即</span>',
    refresh: true, cls: 'pollnow'
  }];
  for (const o of POLL_OPTIONS) {
    items.push({
      html: '<div class="mwrap"><b>' + escHtml(o.ms === 0 ? '⏸ 暂停自动刷新' : o.label) + '</b><span class="msub">' + escHtml(o.sub) + '</span></div>' +
        '<span class="kbd">' + (o.ms === cur ? '当前' : '') + '</span>',
      on: o.ms === cur, ms: o.ms
    });
  }
  return items;
}

/* 统一调度器：setTimeout 链（不是 setInterval），暂停 = 立刻 clearTimeout，正在等的那一拍也不会再跑。
   - configure(ms, {refresh})：改间隔 / 恢复 / 暂停。refresh 且间隔变化时马上跑一次，跑完按新间隔续下一拍；
   - trigger()：立即刷新一次；暂停时只跑这一次、不排下一拍；非暂停时跑完从现在起重新计时；
   - run 串行：正在跑时再被触发只排队补一次，不并发、不丢最后一次。
   注：ms 由调用方保证是合法值（main.js 走 normalizePollMs）；调度器只把非正数当暂停，便于测试用短间隔。 */
export function createPoller({ run, setTimer, clearTimer } = {}) {
  const setT = setTimer || ((fn, delay) => setTimeout(fn, delay));
  const clearT = clearTimer || (h => clearTimeout(h));
  let ms = 0, timer = null, gen = 0, busy = false, queued = false;

  function clear() { if (timer != null) { clearT(timer); timer = null; } }
  /* 代数 +1：已排但还没跑的回调一律作废（暂停 / 重排 / 改间隔都靠它保证「立即生效」） */
  function disarm() { gen++; clear(); }
  function arm(delay) {
    disarm();
    if (!(ms > 0)) return;
    const my = gen;
    timer = setT(() => {
      timer = null;
      if (my !== gen) return;
      return exec();
    }, delay);
  }
  async function exec() {
    if (busy) { queued = true; return; }
    busy = true;
    try { if (run) await run(); } catch (_) { /* 单次失败不能停掉后续轮询 */ }
    busy = false;
    if (queued) { queued = false; return exec(); }
    arm(ms);
  }
  function configure(next, opts) {
    const refresh = !opts || opts.refresh !== false;
    const n = Number(next);
    const nextMs = Number.isFinite(n) && n > 0 ? n : 0;
    const changed = nextMs !== ms;
    ms = nextMs;
    disarm();
    if (ms === 0) return;
    if (refresh && changed) { exec(); return; }
    arm(ms);
  }
  function trigger() { disarm(); return exec(); }
  function stop() { ms = 0; disarm(); }
  return {
    configure, trigger, stop,
    interval: () => ms,
    armed: () => timer != null,
    busy: () => busy
  };
}
