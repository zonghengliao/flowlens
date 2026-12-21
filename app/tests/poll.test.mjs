// 刷新频率纯函数 + 调度器单测：node --test tests/（全部虚构，无真实看板数据）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POLL_KEY, DEFAULT_POLL_MS, POLL_OPTIONS, POLL_VALUES,
  normalizePollMs, isPollPaused, pollOption, pollLabel, pollButtonText, pollTitle,
  pollMenuItems, createPoller
} from '../src/poll.js';

/* 刷微任务：让 async run 里的 await 链走完（不需要真实计时器） */
async function flush(n = 30) { for (let i = 0; i < n; i++) await Promise.resolve(); }

/* 假时钟：只用注入的 setTimer/clearTimer，Node 里零真实等待；
   到点的回调不 await（run 可能故意被卡住），只刷一段微任务让它跑到下一个 await */
function makeClock() {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
    setTimer(fn, delay) { const id = ++seq; timers.set(id, { at: now + delay, fn }); return id; },
    clearTimer(id) { timers.delete(id); },
    now: () => now,
    pending: () => timers.size,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let best = null;
        for (const [id, t] of timers) {
          if (t.at > end) continue;
          if (!best || t.at < best.t.at) best = { id, t };
        }
        if (!best) break;
        timers.delete(best.id);
        now = best.t.at;
        best.t.fn();
        await flush();
      }
      now = end;
    }
  };
}

/* 一个可手动卡住的 run：用来验证「正在跑时」的并发 / 改间隔行为 */
function gatedRun() {
  let calls = 0, gates = [];
  const run = () => {
    calls++;
    return new Promise(res => gates.push(res));
  };
  return {
    run,
    calls: () => calls,
    release: () => { const g = gates; gates = []; g.forEach(r => r()); }
  };
}

test('normalizePollMs：只接受 1500/5000/15000/30000/0，其余回默认 1500', () => {
  assert.equal(DEFAULT_POLL_MS, 1500);
  assert.deepEqual(POLL_VALUES, [1500, 5000, 15000, 30000, 0]);
  assert.equal(POLL_KEY, 'fl.poll');
  for (const v of [1500, 5000, 15000, 30000, 0]) {
    assert.equal(normalizePollMs(v), v, '数字 ' + v);
    assert.equal(normalizePollMs(String(v)), v, '字符串 ' + v);
  }
  assert.equal(normalizePollMs('0'), 0, 'localStorage 里的 "0" 必须当暂停，不能掉回默认');
  assert.equal(normalizePollMs(null), 1500, '未设置 → 默认');
  assert.equal(normalizePollMs(undefined), 1500);
  assert.equal(normalizePollMs(''), 1500);
  assert.equal(normalizePollMs('abc'), 1500);
  assert.equal(normalizePollMs('2000'), 1500, '非枚举间隔不接受');
  assert.equal(normalizePollMs(-1), 1500);
  assert.equal(normalizePollMs(1500.5), 1500);
  assert.equal(normalizePollMs(' 5000 '), 5000, '带空格字符串容错');
  assert.equal(normalizePollMs(NaN), 1500);
});

test('暂停判定与中文文案：暂停时按钮写「刷新已暂停」', () => {
  assert.equal(isPollPaused(0), true);
  assert.equal(isPollPaused('0'), true);
  assert.equal(isPollPaused(1500), false);
  assert.equal(isPollPaused(null), false, '未设置不是暂停');

  assert.equal(pollLabel(0), '刷新已暂停');
  assert.equal(pollLabel(1500), '1.5 秒');
  assert.equal(pollLabel(5000), '5 秒');
  assert.equal(pollLabel(15000), '15 秒');
  assert.equal(pollLabel(30000), '30 秒');

  assert.equal(pollButtonText(1500), '刷新 1.5s');
  assert.equal(pollButtonText(5000), '刷新 5s');
  assert.equal(pollButtonText(15000), '刷新 15s');
  assert.equal(pollButtonText(30000), '刷新 30s');
  assert.equal(pollButtonText(0), '刷新已暂停', '暂停时顶栏按钮必须可见地写出「刷新已暂停」');

  assert.match(pollTitle(1500), /1\.5 秒/);
  assert.match(pollTitle(0), /已暂停/);
  assert.match(pollTitle(1500), /fl\.poll/, 'title 里点明持久化键');
  assert.equal(pollOption(99999).ms, 1500, '脏值落到默认档');
});

test('pollMenuItems：立即刷新 + 5 档，当前档标「当前」，暂停档为 0', () => {
  const items = pollMenuItems(1500);
  assert.equal(items.length, POLL_OPTIONS.length + 1);
  assert.equal(items[0].refresh, true);
  assert.match(items[0].html, /立即刷新/);
  const opts = items.slice(1);
  assert.deepEqual(opts.map(i => i.ms), [1500, 5000, 15000, 30000, 0]);
  assert.deepEqual(opts.map(i => !!i.on), [true, false, false, false, false]);
  assert.ok(opts[0].html.includes('当前'));
  assert.ok(opts.every(i => !i.refresh), '间隔项不带 refresh 标记');
  assert.match(opts[4].html, /暂停/, '0 档文案写暂停');
  assert.match(opts[4].html, /立即刷新/, '暂停档说明仍可手动刷新');

  const paused = pollMenuItems(0);
  assert.equal(paused[5].on, true);
  assert.ok(paused[5].html.includes('当前'));
  assert.ok(!paused[1].html.includes('当前'));

  const bad = pollMenuItems('垃圾');
  assert.equal(bad[1].on, true, '脏值菜单仍指出默认档');
});

test('调度器：默认按间隔链式轮询，跑完按间隔续下一拍（不是固定 setInterval）', async () => {
  const clk = makeClock();
  let runs = 0;
  const p = createPoller({ run: () => { runs++; }, setTimer: clk.setTimer, clearTimer: clk.clearTimer });
  p.configure(1500, { refresh: false });
  assert.equal(runs, 0, 'refresh:false 不立刻跑');
  assert.equal(p.armed(), true);
  await clk.advance(1499);
  assert.equal(runs, 0);
  await clk.advance(1);
  assert.equal(runs, 1, '1500ms 到点跑第一次');
  await clk.advance(1500);
  assert.equal(runs, 2, '再 1500ms 跑第二次');
  await clk.advance(4500);
  assert.equal(runs, 5, '连续 3 拍');
  assert.equal(p.interval(), 1500);
});

test('调度器：暂停立即生效（待发定时器被清掉，之后长时间不再跑）', async () => {
  const clk = makeClock();
  let runs = 0;
  const p = createPoller({ run: () => { runs++; }, setTimer: clk.setTimer, clearTimer: clk.clearTimer });
  p.configure(1500, { refresh: false });
  await clk.advance(1500);
  assert.equal(runs, 1);
  assert.equal(clk.pending(), 1, '已排下一拍');
  p.configure(0);
  assert.equal(clk.pending(), 0, '暂停立刻清掉待发定时器');
  assert.equal(p.armed(), false);
  await clk.advance(60_000);
  assert.equal(runs, 1, '暂停后 60 秒一次都没跑');
});

test('调度器：暂停时 trigger() 手动跑一次、不重开自动刷新', async () => {
  const clk = makeClock();
  const seen = [];
  const p = createPoller({ run: () => { seen.push(clk.now()); }, setTimer: clk.setTimer, clearTimer: clk.clearTimer });
  p.configure(0);
  assert.equal(clk.pending(), 0);
  await p.trigger();
  assert.deepEqual(seen, [0], '手动立即刷新照跑');
  assert.equal(clk.pending(), 0, '暂停时手动跑完不排下一拍');
  await clk.advance(60_000);
  assert.deepEqual(seen, [0], '仍未恢复自动刷新');
});

test('调度器：改间隔 / 从暂停恢复 → 立刻刷一次，并按新间隔续拍', async () => {
  const clk = makeClock();
  const seen = [];
  const p = createPoller({ run: () => { seen.push(clk.now()); }, setTimer: clk.setTimer, clearTimer: clk.clearTimer });

  p.configure(1500, { refresh: false });
  await clk.advance(1500);
  assert.deepEqual(seen, [1500]);

  p.configure(5000); /* 默认 refresh:true，改间隔 */
  await Promise.resolve();
  assert.deepEqual(seen, [1500, 1500], '改间隔马上刷一次');
  assert.equal(clk.pending(), 1);
  await clk.advance(4999);
  assert.deepEqual(seen, [1500, 1500], '新间隔 5s 未到');
  await clk.advance(1);
  assert.deepEqual(seen, [1500, 1500, 6500], '到 5s 才跑下一拍');

  p.configure(0);
  await clk.advance(20_000);
  assert.equal(seen.length, 3);

  p.configure(15_000); /* 暂停 → 恢复 */
  await Promise.resolve();
  assert.equal(seen.length, 4, '恢复后马上刷一次');
  await clk.advance(15_000);
  assert.equal(seen.length, 5, '恢复后按 15s 续拍');
});

test('调度器：改同一间隔不重复立刻刷；refresh:false 仅重排定时器', async () => {
  const clk = makeClock();
  let runs = 0;
  const p = createPoller({ run: () => { runs++; }, setTimer: clk.setTimer, clearTimer: clk.clearTimer });
  p.configure(5000, { refresh: false });
  await clk.advance(4000);
  assert.equal(runs, 0);
  p.configure(5000, { refresh: false }); /* 同间隔重排：从现在起算 5s */
  await clk.advance(4000);
  assert.equal(runs, 0, '重排后 4s 未到点');
  await clk.advance(1000);
  assert.equal(runs, 1);
  assert.equal(clk.pending(), 1, '同一时刻只有一拍在等');
});

test('调度器：非暂停时手动 trigger() 从现在起重新计时，不叠拍', async () => {
  const clk = makeClock();
  const seen = [];
  const p = createPoller({ run: () => { seen.push(clk.now()); }, setTimer: clk.setTimer, clearTimer: clk.clearTimer });
  p.configure(1500, { refresh: false });
  await clk.advance(1000);
  await p.trigger();
  assert.deepEqual(seen, [1000]);
  assert.equal(clk.pending(), 1, '旧定时器已清，只有新的一拍');
  await clk.advance(1499);
  assert.deepEqual(seen, [1000], '下一次从手动刷新时刻起算');
  await clk.advance(1);
  assert.deepEqual(seen, [1000, 2500]);
});

test('调度器：run 抛错不会停掉后续轮询', async () => {
  const clk = makeClock();
  let runs = 0;
  const p = createPoller({
    run: () => { runs++; if (runs === 1) throw new Error('网络抖了'); },
    setTimer: clk.setTimer, clearTimer: clk.clearTimer
  });
  p.configure(1500, { refresh: false });
  await clk.advance(1500);
  assert.equal(runs, 1);
  await clk.advance(1500);
  assert.equal(runs, 2, '出错后照样排下一拍');
  await clk.advance(1500);
  assert.equal(runs, 3);
});

test('调度器：正在跑时被 trigger / 改间隔 → 不并发，串行补一次，按最新间隔排', async () => {
  const clk = makeClock();
  const g = gatedRun();
  const p = createPoller({ run: g.run, setTimer: clk.setTimer, clearTimer: clk.clearTimer });
  p.configure(1500, { refresh: false });
  await clk.advance(1500); /* 第一次 run 卡住未返回 */
  assert.equal(g.calls(), 1);
  assert.equal(p.busy(), true);

  await p.trigger();       /* 正在跑：只排队 */
  assert.equal(g.calls(), 1, '不并发起第二次');
  g.release();             /* 放行第一次 → 排队的那次接着跑 */
  await flush();
  assert.equal(g.calls(), 2, '排队的那一次补上了');
  g.release();
  await flush();
  assert.equal(clk.pending(), 1, '跑完后只留一拍定时器');
  await clk.advance(1500);
  assert.equal(g.calls(), 3);
  g.release();
  await flush();

  /* 跑的过程中改间隔：跑完按新间隔排 */
  await clk.advance(1500);
  assert.equal(g.calls(), 4);
  p.configure(30_000);
  assert.equal(g.calls(), 4, '在跑时改间隔不并发');
  g.release();
  await flush();
  assert.equal(g.calls(), 5, '改间隔触发的刷新补跑一次');
  g.release();
  await flush();
  await clk.advance(29_999);
  assert.equal(g.calls(), 5, '按新间隔 30s 计');
  await clk.advance(1);
  assert.equal(g.calls(), 6);
  g.release();
  await flush();
});

test('调度器：stop() 彻底停掉；configure(0) 后已排回调作废', async () => {
  const clk = makeClock();
  let runs = 0;
  const p = createPoller({ run: () => { runs++; }, setTimer: clk.setTimer, clearTimer: clk.clearTimer });
  p.configure(1500, { refresh: false });
  p.stop();
  assert.equal(clk.pending(), 0);
  assert.equal(p.interval(), 0);
  await clk.advance(30_000);
  assert.equal(runs, 0);
});
