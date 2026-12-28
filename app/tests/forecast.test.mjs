import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { remainingCount, buildDaily, forecastEta, regressScan, buildForecast, FORECAST_INPUT_DAYS, ETA_WINDOW_DAYS, REG_RECENT_DAYS, REG_BASE_DAYS, REG_MIN_BASE_DAYS } from '../src/forecast.js';

const NOW = new Date(2026, 11, 21, 12, 0, 0).getTime(); // 2026-12-21 12:00 本地

function days(n, f) {
  const out = [];
  const d = new Date(NOW); d.setHours(0, 0, 0, 0);
  for (let p = 0; p < n; p++) {
    const ms = d.getTime() - (n - 1 - p) * 86400000;
    const x = new Date(ms);
    const key = x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
    out.push({ key, label: key.slice(5), ...f(p, key) });
  }
  return out;
}

test('remainingCount：只数未完成的真实任务', () => {
  const flow = { nodes: [
    { id: 'a', status: 'running' }, { id: 'b', status: 'ready' }, { id: 'c', status: 'blocked' },
    { id: 'd', status: 'done' }, { id: 'e', status: 'cancelled' }, { id: 'f', status: 'archived' },
    { id: 'g', status: 'done', boundary: true }, { id: 'h', status: 'ready', boundary: true },
  ] };
  assert.equal(remainingCount(flow), 3);
  assert.equal(remainingCount(null), 0);
});

test('buildDaily：按天合成 done / open / 完成时长 P90', () => {
  const day0 = new Date(NOW); day0.setHours(0, 0, 0, 0);
  const t0 = day0.getTime() - 2 * 86400000 + 3600000;      // 两天前 01:00
  const flow = { nodes: [
    { id: 'n1', status: 'done', createdAt: t0 - 1000, startedAt: t0, completedAt: t0 + 60000 },
    { id: 'n2', status: 'done', createdAt: t0 - 1000, startedAt: t0, completedAt: t0 + 120000 },
    { id: 'n3', status: 'done', startedAt: null, completedAt: t0 + 5000 }, // 缺开始时间 → 不算 p90
    { id: 'n4', status: 'ready', createdAt: t0 },            // 未完成不计入 done
    { id: 'x', status: 'done', boundary: true, startedAt: t0, completedAt: t0 + 999 },
  ] };
  const T = { buckets: [{ key: '2026-12-19', label: '12-19', count: 3 }, { key: '2026-12-20', label: '12-20', count: 0 }, { key: '2026-12-21', label: '12-21', count: 0 }] };
  const BL = [{ day: '2026-12-19', open: 4 }, { day: '2026-12-20', open: 2 }, { day: '2026-12-21', open: 1 }];
  const d = buildDaily(flow, T, BL);
  assert.equal(d.length, 3);
  assert.deepEqual(d[0], { key: '2026-12-19', label: '12-19', done: 3, open: 4, p90Ms: 120000, samples: 2 });
  assert.equal(d[1].open, 2);
  assert.equal(d[1].p90Ms, null);
});

test('forecastEta：按最近 7 个完整日（不含今天）算速率与区间', () => {
  // 7 个完整日每天完成 2 个，今天 0 个（未过完不参与）
  const daily = days(8, (i, k) => ({ done: i === 7 ? 0 : 2 }));
  const e = forecastEta(14, daily, NOW);
  assert.equal(e.rate, 2);
  assert.equal(e.days, 7);
  assert.equal(e.hours, 168);       // 14 ÷ 2/天 × 24
  assert.equal(e.lowHours, 134.4);  // 乐观 ×1.25
  assert.equal(e.highHours, 224);   // 悲观 ×0.75
  // 没有完成样本 → null（不编 ETA）
  assert.equal(forecastEta(5, days(8, () => ({ done: 0 })), NOW), null);
  // 剩余 0 → 全 0
  assert.deepEqual(forecastEta(0, daily, NOW), { remaining: 0, rate: 0, days: 0, hours: 0, lowHours: 0, highHours: 0 });
});

test('regressScan：吞吐下降 / 周期 P90 变长 / 积压上升三条独立告警', () => {
  // 10 个完整日 + 今天：前 7 天 done=5、p90=60s、open=1；近 3 天 done=2、p90=120s、open=5
  const daily = days(11, i => (i >= 7 && i < 10 ? { done: 2, open: 5, p90Ms: 120000, samples: 2 }
    : i === 10 ? { done: 2, open: 5, p90Ms: 120000, samples: 2 }
      : { done: 5, open: 1, p90Ms: 60000, samples: 2 }));
  const r = regressScan(daily, NOW);
  const names = r.map(x => x.metric);
  assert.deepEqual(names, ['throughput', 'cycle_p90', 'backlog']);
  assert.match(r[0].text, /吞吐下降 60%/);
  assert.match(r[1].text, /完成周期 P90 变长 100%/);
  assert.match(r[2].text, /积压上升 \+4\.0 个/);
  // 样本基线不足 4 天 → 不下结论
  assert.deepEqual(regressScan(days(5, () => ({ done: 2, open: 5, p90Ms: 120000, samples: 1 })), NOW), []);
  // 指标正常 → 空
  assert.deepEqual(regressScan(days(11, () => ({ done: 3, open: 2, p90Ms: 60000, samples: 2 })), NOW), []);
});

test('forecastEta：7 桶只剩 6 个完整日，30 桶才能按完整 7 日估算', () => {
  // 最近 7 个完整日里，最早一天完成 10 个、其余 6 天各 2 个；今天未过完不计。
  const full30 = days(30, i => ({ done: i === 29 ? 0 : i === 22 ? 10 : 2 }));
  const from7 = forecastEta(14, full30.slice(-7), NOW);
  assert.equal(from7.days, 6, '7 桶含今天，去掉今天只剩 6 个完整日');
  assert.equal(from7.rate, 2);
  assert.equal(from7.hours, 168);

  const from30 = forecastEta(14, full30, NOW);
  assert.equal(from30.days, 7, '30 桶去掉今天后足够取满最近 7 个完整日');
  assert.equal(from30.rate, 3.14);
  assert.equal(from30.hours, 106.9);
});

test('regressScan：7 桶（仅 6 个完整日）无基线返回空，30 桶能检出三项回归', () => {
  // 30 桶含今天：完整日 29 个；近 3 天（p26-28）变差，之前 7 天（p19-25）为基线。
  const full30 = days(30, i => {
    if (i >= 26 && i <= 28) return { done: 2, open: 5, p90Ms: 120000, samples: 2 };
    if (i === 29) return { done: 2, open: 5, p90Ms: 120000, samples: 2 }; // 今天不参与
    return { done: 5, open: 1, p90Ms: 60000, samples: 2 };
  });

  // 展示窗口只有 7 桶时：去掉今天仅 6 个完整日，近 3 天之前只剩 3 天 < 4 天基线最低要求。
  assert.deepEqual(regressScan(full30.slice(-7), NOW), []);

  const from30 = regressScan(full30, NOW);
  assert.deepEqual(from30.map(x => x.metric), ['throughput', 'cycle_p90', 'backlog']);
  assert.match(from30[0].text, /吞吐下降 60%/);
  assert.match(from30[1].text, /完成周期 P90 变长 100%/);
  assert.match(from30[2].text, /积压上升 \+4\.0 个/);

  // 独立窗口至少 30 桶含今天，排除今天后仍覆盖 ETA 7 天与回归 3 + 7 天。
  assert.equal(FORECAST_INPUT_DAYS, 30);
  assert.ok(FORECAST_INPUT_DAYS - 1 >= ETA_WINDOW_DAYS);
  assert.ok(FORECAST_INPUT_DAYS - 1 >= REG_RECENT_DAYS + REG_BASE_DAYS);
  assert.equal(REG_MIN_BASE_DAYS, 4);
});


test('buildForecast：整条 flow → 30 桶 → ETA/三项回归，不随趋势 7 天展示窗口缩水', () => {
  // 构造真实形状的 flow（camelCase 时间字段）：今天 2026-12-21，完整日 -29..-1。
  // 近 3 个完整日（-3..-1）吞吐 1/天、时长 2h、积压 5；之前 7 个完整日（-10..-4）吞吐 5/天、时长 1h、积压 1。
  const base = new Date(NOW); base.setHours(0, 0, 0, 0);
  const at = (offset, hour) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, hour, 0, 0).getTime();
  const nodes = [];
  let seq = 0;
  const addDone = (offset, n, durHours) => {
    for (let i = 0; i < n; i++) {
      nodes.push({
        id: 't_done_' + (++seq), status: 'done', boundary: false,
        createdAt: at(offset, 7), startedAt: at(offset, 8), completedAt: at(offset, 8 + durHours),
      });
    }
  };
  for (let off = -29; off <= -11; off++) addDone(off, 3, 1); // 更早的填充日，不影响近 3 vs 前 7
  for (let off = -10; off <= -4; off++) addDone(off, 5, 1); // 基线 7 天
  for (let off = -3; off <= -1; off++) addDone(off, 1, 2);  // 最近 3 天：吞吐下降 80%、P90 变长 100%
  // 积压：1 张长期未完成 + 最近 3 天新冒出的 4 张未完成 → 近 3 天 5 vs 基线 1，上升 +4。
  nodes.push({ id: 't_open_old', status: 'todo', boundary: false, createdAt: at(-40, 9) });
  for (let i = 0; i < 4; i++) nodes.push({ id: 't_open_new_' + i, status: 'todo', boundary: false, createdAt: at(-3, 9) });
  const flow = { nodes, edges: [] };

  const fc = buildForecast(flow, NOW);
  assert.equal(fc.windowDays, 30);
  assert.equal(fc.daily.length, 30);
  assert.equal(fc.eta.days, 7, 'ETA 取满最近 7 个完整日');
  assert.ok(fc.eta.rate > 0 && fc.eta.hours > 0);
  assert.equal(fc.eta.remaining, 5);
  assert.deepEqual(fc.regressions.map(x => x.metric), ['throughput', 'cycle_p90', 'backlog']);
  assert.match(fc.regressions[0].text, /吞吐下降 80%/);
  assert.match(fc.regressions[1].text, /完成周期 P90 变长 100%/);
  assert.match(fc.regressions[2].text, /积压上升 \+4\.0 个/);

  // 反证：若按展示用的 7 桶（去掉今天仅 6 个完整日）去算，回归基线只剩 3 天 → 样本不足，全部漏报。
  const T7 = { buckets: fc.daily.slice(-7).map(d => ({ key: d.key, label: d.label, count: d.done })) };
  const BL7 = fc.daily.slice(-7).map(d => ({ day: d.key, open: d.open }));
  assert.deepEqual(regressScan(buildDaily(flow, T7, BL7), NOW), []);
});

test('main.js 接线：预测区块统一走 buildForecast（独立 30 桶），不再拿展示窗口的 T/BL 算', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const i = js.indexOf('function forecastSectionHtml(flow, nowMs) {');
  assert.ok(i >= 0, '缺少 forecastSectionHtml');
  const block = js.slice(i, js.indexOf('\n}', i) + 2);
  assert.ok(block.includes('buildForecast(flow, nowMs)'), '应调用 buildForecast(flow, nowMs)');
  assert.ok(!block.includes('computeTrends(') && !block.includes('backlogSeries('), '页面不再自行拼趋势窗口');
});
