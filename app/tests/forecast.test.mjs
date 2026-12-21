import test from 'node:test';
import assert from 'node:assert/strict';
import { remainingCount, buildDaily, forecastEta, regressScan } from '../src/forecast.js';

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
