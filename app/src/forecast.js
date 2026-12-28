// FlowLens-57：交付预测（ETA）与指标回归检测——纯函数，只读 trends 数据，不写任何东西。
// 口径：
//   - 「完整日」= 排除今天（未过完，样本偏少会吓人）。
//   - 计算窗口独立于体检趋势的 7/30 天展示开关：至少输入最近 30 个日桶（含今天），
//     排除今天后仍有 29 个完整日，足够 ETA 取满最近 7 日、回归取最近 3 日 + 之前 7 日。
//   - ETA：剩余未完成数 ÷ 最近 7 个完整日的日均完成速率 → 小时；乐观 = 速率 ×1.25，悲观 = 速率 ×0.75。
//   - 回归：最近 3 个完整日 vs 之前最多 7 个完整日（之前至少 4 天且非零才判）。
//     吞吐下降 ≥40%、完成周期 P90 上升 ≥50%、积压均值上升 ≥3 个 → 各报一条 warn。
import { toMs } from './alerts.js';
import { computeTrends, backlogSeries } from './trends.js';

/// 预测 / 回归区块自身请求的日桶数（含今天）；不要传展示用的 TREND_DAYS。
export const FORECAST_INPUT_DAYS = 30;
export const ETA_WINDOW_DAYS = 7;
export const REG_MIN_BASE_DAYS = 4;
export const REG_RECENT_DAYS = 3;
export const REG_BASE_DAYS = 7;

function pad(n) { return n < 10 ? '0' + n : String(n); }
function dayKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function p90(v) {
  if (!v || !v.length) return null;
  const s = v.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(0.9 * s.length) - 1))];
}

/** 剩余未完成任务数（排除边界伪节点 / 归档 / 已取消 / 已完成）。 */
export function remainingCount(flow) {
  const nodes = (flow && flow.nodes) || [];
  let n = 0;
  for (const x of nodes) {
    if (!x || x.boundary) continue;
    const st = x.status;
    if (st === 'done' || st === 'cancelled' || st === 'archived') continue;
    n++;
  }
  return n;
}

/**
 * 把 trends 的窗口数据合成按天序列：
 * `{ key, label, done, open, p90Ms, samples }`；p90Ms 取当天完成任务的「开始→完成」时长 P90。
 */
export function buildDaily(flow, T, BL) {
  const nodes = ((flow && flow.nodes) || []).filter(x => x && !x.boundary && x.status !== 'archived');
  const buckets = (T && T.buckets) || [];
  const idx = new Map(buckets.map((b, i) => [b.key, i]));
  const openBy = new Map((BL || []).map(x => [x.day, x.open]));
  const durs = buckets.map(() => []);
  for (const n of nodes) {
    if (n.status !== 'done') continue;
    const done = toMs(n.completedAt != null ? n.completedAt : n.completed_at);
    const start = toMs(n.startedAt != null ? n.startedAt : n.started_at);
    if (!done || !start) continue;
    const i = idx.get(dayKey(done));
    if (i == null) continue;
    const ms = done - start;
    if (ms >= 0) durs[i].push(ms);
  }
  return buckets.map((b, i) => ({
    key: b.key,
    label: b.label,
    done: Number(b.count) || 0,
    open: openBy.has(b.key) ? openBy.get(b.key) : null,
    p90Ms: p90(durs[i]),
    samples: durs[i].length,
  }));
}

/**
 * 交付预测 + 回归检测的完整口径入口（纯函数）：固定取 `FORECAST_INPUT_DAYS`（30，含今天）
 * 个日桶，独立于体检趋势的 7/30 天展示切换；返回 daily / eta / regressions。
 * 页面只负责渲染，测试可直接喂虚构 flow 验证 7 桶展示窗口不会缩水回归样本。
 */
export function buildForecast(flow, nowMs = Date.now()) {
  const T = computeTrends(flow, nowMs, FORECAST_INPUT_DAYS);
  const BL = backlogSeries((flow && flow.nodes) || [], FORECAST_INPUT_DAYS, nowMs);
  const daily = buildDaily(flow, T, BL);
  return {
    windowDays: FORECAST_INPUT_DAYS,
    daily,
    eta: forecastEta(remainingCount(flow), daily, nowMs),
    regressions: regressScan(daily, nowMs),
  };
}

/**
 * 预计交付时间（纯函数）。剩余为 0 → 全 0；近 7 个完整日无完成样本 → null（不算假 ETA）。
 * @returns {{remaining:number, rate:number, days:number, hours:number, lowHours:number, highHours:number}|null}
 */
export function forecastEta(remaining, daily, nowMs = Date.now()) {
  remaining = Number(remaining) || 0;
  if (remaining <= 0) return { remaining: 0, rate: 0, days: 0, hours: 0, lowHours: 0, highHours: 0 };
  const today = dayKey(toMs(nowMs) || Date.now());
  const complete = (daily || []).filter(d => d && d.key !== today).slice(-ETA_WINDOW_DAYS);
  if (!complete.length) return null;
  const sum = complete.reduce((a, d) => a + (Number(d.done) || 0), 0);
  if (sum <= 0) return null;
  const rate = sum / complete.length;
  const hrs = r => Math.round((remaining / (r / 24)) * 10) / 10;
  return {
    remaining,
    rate: Math.round(rate * 100) / 100,
    days: complete.length,
    hours: hrs(rate),
    lowHours: hrs(rate * 1.25),
    highHours: hrs(rate * 0.75),
  };
}

function meanOf(xs, f) {
  const v = xs.map(f).filter(x => x != null && isFinite(x));
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

/**
 * 指标回归检测（纯函数）：最近 3 个完整日 vs 之前最多 7 个完整日。
 * 之前样本 < 4 天 → 直接空数组（样本不足不下结论）。
 * @returns {{metric:string, level:string, ratio:number, text:string}[]}
 */
export function regressScan(daily, nowMs = Date.now()) {
  const out = [];
  const today = dayKey(toMs(nowMs) || Date.now());
  const complete = (daily || []).filter(d => d && d.key !== today);
  const recent = complete.slice(-REG_RECENT_DAYS);
  const prior = complete.slice(-(REG_RECENT_DAYS + REG_BASE_DAYS), -REG_RECENT_DAYS);
  if (prior.length < REG_MIN_BASE_DAYS || !recent.length) return out;

  const rc = meanOf(recent, d => Number(d.done) || 0);
  const pc = meanOf(prior, d => Number(d.done) || 0);
  if (pc > 0 && rc <= pc * 0.6) {
    out.push({
      metric: 'throughput', level: 'warn', ratio: rc / pc,
      text: '吞吐下降 ' + Math.round((1 - rc / pc) * 100) + '%（近 ' + recent.length + ' 天均 ' + rc.toFixed(1) + ' 个/天，之前 ' + prior.length + ' 天均 ' + pc.toFixed(1) + ' 个/天）',
    });
  }

  const rp = meanOf(recent.filter(d => d.samples > 0), d => d.p90Ms);
  const pp = meanOf(prior.filter(d => d.samples > 0), d => d.p90Ms);
  if (rp != null && pp != null && pp > 0 && rp > pp * 1.5) {
    out.push({
      metric: 'cycle_p90', level: 'warn', ratio: rp / pp,
      text: '完成周期 P90 变长 ' + Math.round((rp / pp - 1) * 100) + '%（近均 ' + Math.round(rp / 60000) + ' 分钟，之前 ' + Math.round(pp / 60000) + ' 分钟）',
    });
  }

  const ro = meanOf(recent, d => d.open);
  const po = meanOf(prior, d => d.open);
  if (ro != null && po != null && ro - po >= 3) {
    out.push({
      metric: 'backlog', level: 'warn', ratio: ro / Math.max(po, 1),
      text: '积压上升 +' + (ro - po).toFixed(1) + ' 个（近 ' + recent.length + ' 天日均 ' + ro.toFixed(1) + ' 个，之前 ' + po.toFixed(1) + ' 个）',
    });
  }
  return out;
}
