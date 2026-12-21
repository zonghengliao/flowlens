// 告警外发（webhook）前端纯函数单测：node --test tests/（全部虚构数据，不碰网络 / localStorage）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTIFY_SENT_KEY, NOTIFY_TITLE, NOTIFY_TEST_TEXT, MAX_PUSH_PER_BATCH, MAX_SENT_KEYS, DEFAULT_NOTIFY,
  NOTIFY_KINDS, NOTIFY_KIND_LABELS,
  normalizeKind, normalizeHHMM, hhmmToMin, minuteOfDay, inQuietRange, normalizeNotify,
  notifyCfgFromForm, parseSent, pruneSent, collectPushes, alertNotifyText
} from '../src/notify.js';

/* 本地时间构造（不依赖运行环境时区）：年, 月(1-12), 日, 时, 分 */
const at = (mo, d, h, mi) => new Date(2026, mo - 1, d, h, mi, 0, 0).getTime();

const alert = (key, text = '阻塞：任务 ' + key, extra = {}) => Object.assign({
  key, kind: 'blocked', id: 't_' + key, assignee: 'dev-a', title: '任务 ' + key, text, ts: 0, tone: 'bad'
}, extra);

const ON = { enabled: true, url: 'https://open.feishu.cn/open-apis/bot/v2/hook/fake', kind: 'feishu', quietStart: '', quietEnd: '', minIntervalSec: 300 };

test('常量口径：key / 标题 / 渠道白名单', () => {
  assert.equal(NOTIFY_SENT_KEY, 'fl.notify.sent');
  assert.equal(NOTIFY_TITLE, 'FlowLens 告警');
  assert.equal(NOTIFY_TEST_TEXT, 'FlowLens 测试通知');
  assert.deepEqual(DEFAULT_NOTIFY, { enabled: false, url: '', kind: 'feishu', quietStart: '', quietEnd: '', minIntervalSec: 300 });
  assert.deepEqual(NOTIFY_KINDS.map(k => k.id), ['feishu', 'dingtalk', 'generic']);
  assert.deepEqual(NOTIFY_KINDS.map(k => k.label), ['飞书', '钉钉', '通用 JSON']);
  assert.equal(NOTIFY_KIND_LABELS.generic, '通用');
  assert.equal(MAX_PUSH_PER_BATCH, 3);
});

test('normalizeKind：与后端同规则（feishu|lark|空→feishu，dingtalk|ding→dingtalk，其它→generic）', () => {
  for (const v of ['feishu', 'FEISHU', ' lark ', '', null, undefined, '  ']) assert.equal(normalizeKind(v), 'feishu', String(v));
  for (const v of ['dingtalk', 'DingTalk', 'ding', ' Ding ']) assert.equal(normalizeKind(v), 'dingtalk', String(v));
  for (const v of ['generic', 'webhook', 'slack', 123]) assert.equal(normalizeKind(v), 'generic', String(v));
});

test('normalizeHHMM：留空合法；补零；越界 / 乱写报中文错', () => {
  assert.deepEqual(normalizeHHMM(''), { ok: true, value: '', error: '' });
  assert.deepEqual(normalizeHHMM(null), { ok: true, value: '', error: '' });
  assert.deepEqual(normalizeHHMM('   '), { ok: true, value: '', error: '' });
  assert.equal(normalizeHHMM('9:5').value, '09:05');
  assert.equal(normalizeHHMM(' 22:00 ').value, '22:00');
  assert.equal(normalizeHHMM('0:0').value, '00:00');
  assert.equal(normalizeHHMM('23:59').value, '23:59');
  for (const bad of ['25:00', '12:60', '12', '12:5:0', 'abc', '12:aa', '-1:00', '12.5:00', '：12']) {
    const r = normalizeHHMM(bad);
    assert.equal(r.ok, false, bad);
    assert.equal(r.value, '');
    assert.equal(r.error, '静默时间格式应为 HH:MM（例如 22:00）');
  }
});

test('hhmmToMin：留空 / 非法 → null', () => {
  assert.equal(hhmmToMin('00:00'), 0);
  assert.equal(hhmmToMin('9:5'), 9 * 60 + 5);
  assert.equal(hhmmToMin('23:59'), 1439);
  assert.equal(hhmmToMin(''), null);
  assert.equal(hhmmToMin('25:00'), null);
  assert.equal(hhmmToMin(null), null);
});

test('minuteOfDay：按本地时间取当天分钟', () => {
  assert.equal(minuteOfDay(at(12, 21, 0, 0)), 0);
  assert.equal(minuteOfDay(at(12, 21, 22, 30)), 22 * 60 + 30);
  assert.equal(minuteOfDay(at(12, 21, 23, 59)), 1439);
});

test('inQuietRange：同日区间左闭右开，边界 08:00 已不静默', () => {
  // 09:00..18:00
  assert.equal(inQuietRange(8 * 60 + 59, '09:00', '18:00'), false);
  assert.equal(inQuietRange(9 * 60, '09:00', '18:00'), true);
  assert.equal(inQuietRange(12 * 60, '09:00', '18:00'), true);
  assert.equal(inQuietRange(17 * 60 + 59, '09:00', '18:00'), true);
  assert.equal(inQuietRange(18 * 60, '09:00', '18:00'), false);
  assert.equal(inQuietRange(23 * 60, '09:00', '18:00'), false);
});

test('inQuietRange：跨午夜 22:00..08:00（前后半夜都静默，08:00 整点解除）', () => {
  const q = (h, m) => inQuietRange(h * 60 + m, '22:00', '08:00');
  assert.equal(q(21, 59), false);
  assert.equal(q(22, 0), true);
  assert.equal(q(23, 30), true);
  assert.equal(q(0, 0), true);
  assert.equal(q(3, 15), true);
  assert.equal(q(7, 59), true);
  assert.equal(q(8, 0), false);
  assert.equal(q(12, 0), false);
  // 只填一端 → 不静默
  assert.equal(inQuietRange(23 * 60, '22:00', ''), false);
  assert.equal(inQuietRange(23 * 60, '', '08:00'), false);
  // 留空 / 非法 → 不静默
  assert.equal(inQuietRange(23 * 60, '', ''), false);
  assert.equal(inQuietRange(23 * 60, '25:00', '08:00'), false);
  // 起止相同 → 视为没有静默时段（避免被理解成全天静默）
  assert.equal(inQuietRange(12 * 60, '22:00', '22:00'), false);
  assert.equal(inQuietRange(22 * 60, '22:00', '22:00'), false);
  // 未补零也认
  assert.equal(inQuietRange(22 * 60 + 30, '22:0', '8:0'), true);
});

test('normalizeNotify：缺字段取默认、渠道归一、间隔夹到 >=0、非法时间原样保留', () => {
  assert.deepEqual(normalizeNotify(null), DEFAULT_NOTIFY);
  assert.deepEqual(normalizeNotify({}), DEFAULT_NOTIFY);
  const c = normalizeNotify({ enabled: 1, url: '  https://a.b/c  ', kind: 'DING', quietStart: '9:5', quietEnd: ' 08:00 ', minIntervalSec: '600' });
  assert.deepEqual(c, { enabled: true, url: 'https://a.b/c', kind: 'dingtalk', quietStart: '09:05', quietEnd: '08:00', minIntervalSec: 600 });
  assert.equal(normalizeNotify({ minIntervalSec: -5 }).minIntervalSec, 300);
  assert.equal(normalizeNotify({ minIntervalSec: 0 }).minIntervalSec, 0);
  assert.equal(normalizeNotify({ minIntervalSec: '' }).minIntervalSec, 300);
  assert.equal(normalizeNotify({ minIntervalSec: 'abc' }).minIntervalSec, 300);
  assert.equal(normalizeNotify({ quietStart: '25:00' }).quietStart, '25:00'); // 留原样，界面看得出填错
});

test('notifyCfgFromForm：合法草稿 → cfg；时间 / 间隔不合法 → 中文 error + cfg=null', () => {
  const ok = notifyCfgFromForm({ enabled: true, url: ' https://x.y/hook ', kind: 'lark', quietStart: '9:5', quietEnd: '', minIntervalSec: '0' });
  assert.equal(ok.error, '');
  assert.deepEqual(ok.cfg, { enabled: true, url: 'https://x.y/hook', kind: 'feishu', quietStart: '09:05', quietEnd: '', minIntervalSec: 0 });
  assert.equal(typeof ok.cfg.minIntervalSec, 'number');

  const badTime = notifyCfgFromForm({ quietStart: '25:00', quietEnd: '08:00', minIntervalSec: '300' });
  assert.equal(badTime.cfg, null);
  assert.equal(badTime.error, '静默时间格式应为 HH:MM（例如 22:00）');

  const badEnd = notifyCfgFromForm({ quietStart: '22:00', quietEnd: '8点', minIntervalSec: '300' });
  assert.equal(badEnd.cfg, null);
  assert.equal(badEnd.error, '静默时间格式应为 HH:MM（例如 22:00）');

  for (const v of ['', null, undefined]) {
    const r = notifyCfgFromForm({ quietStart: '', quietEnd: '', minIntervalSec: v });
    assert.equal(r.cfg, null);
    assert.equal(r.error, '请填写最小重复间隔（秒），0 表示不限制');
  }
  for (const v of ['-1', '30.5', 'abc', -5, NaN]) {
    const r = notifyCfgFromForm({ minIntervalSec: v });
    assert.equal(r.cfg, null, String(v));
    assert.equal(r.error, '最小重复间隔应为不小于 0 的整数（秒）');
  }
  // 禁用的空地址草稿：前端放行（地址是否合法交给后端）
  const off = notifyCfgFromForm({ enabled: false, url: '', minIntervalSec: 300 });
  assert.equal(off.error, '');
  assert.equal(off.cfg.enabled, false);
});

test('parseSent：坏 JSON / 非对象 / 非法值都被清掉', () => {
  assert.deepEqual(parseSent(''), {});
  assert.deepEqual(parseSent(null), {});
  assert.deepEqual(parseSent(undefined), {});
  assert.deepEqual(parseSent('not json'), {});
  assert.deepEqual(parseSent('[]'), {});
  assert.deepEqual(parseSent('123'), {});
  assert.deepEqual(parseSent('"x"'), {});
  assert.deepEqual(parseSent({ a: 1 }), { a: 1 }); // 也接受已解析对象
  assert.deepEqual(parseSent('{"k1":1700000000000,"k2":0,"k3":-1,"k4":"abc","k5":null,"":5,"k6":"1700000000001"}'),
    { k1: 1700000000000, k6: 1700000000001 });
});

test('pruneSent：丢掉超过保留窗口的旧条目，按新的优先截断到 MAX_SENT_KEYS', () => {
  const now = 1_800_000_000_000;
  const raw = { old: now - 90000 * 1000, fresh: now - 1000, edge: now - 86400 * 1000 };
  assert.deepEqual(Object.keys(pruneSent(raw, now, 300)).sort(), ['edge', 'fresh']); // 保留窗口 = max(1 天, 间隔)
  const big = {};
  for (let i = 0; i < MAX_SENT_KEYS + 50; i++) big['k' + i] = now - (i + 1) * 1000;
  const out = pruneSent(big, now, 300);
  assert.equal(Object.keys(out).length, MAX_SENT_KEYS);
  assert.equal(out.k0, now - 1000); // 最新的留着
  assert.equal(out['k' + (MAX_SENT_KEYS + 49)], undefined); // 最旧的被丢
  // 间隔大于 1 天时保留窗口跟着放大
  const longCfg = pruneSent({ a: now - 5 * 86400 * 1000 }, now, 10 * 86400);
  assert.deepEqual(Object.keys(longCfg), ['a']);
});

test('collectPushes：未启用 → 一条都不推，不写已推记录', () => {
  const now = at(12, 21, 12, 0);
  const off = Object.assign({}, ON, { enabled: false });
  const r = collectPushes([alert('a'), alert('b')], off, now, {});
  assert.deepEqual(r.push, []);
  assert.equal(r.quiet, false);
  assert.equal(r.skipped.disabled, 2);
  assert.deepEqual(r.sent, {});
});

test('collectPushes：新告警放行，且已推记录写入 {key: now}', () => {
  const now = at(12, 21, 12, 0);
  const r = collectPushes([alert('a')], ON, now, {});
  assert.equal(r.push.length, 1);
  assert.equal(r.push[0].key, 'a');
  assert.deepEqual(r.skipped, { disabled: 0, quiet: 0, interval: 0, batch: 0 });
  assert.deepEqual(r.sent, { a: now });
  // 输入 sent 不被就地改动（纯函数）
  const src = {};
  collectPushes([alert('a')], ON, now, src);
  assert.deepEqual(src, {});
});

test('collectPushes：静默时段内（含跨午夜）→ 不推、不记已推记录', () => {
  const quietCfg = Object.assign({}, ON, { quietStart: '22:00', quietEnd: '08:00' });
  const night = at(12, 21, 23, 30), early = at(12, 22, 7, 59), day = at(12, 22, 8, 0);
  const rNight = collectPushes([alert('a')], quietCfg, night, {});
  assert.deepEqual(rNight.push, []);
  assert.equal(rNight.quiet, true);
  assert.equal(rNight.skipped.quiet, 1);
  assert.deepEqual(rNight.sent, {}); // 静默结束同键仍可推
  const rEarly = collectPushes([alert('a')], quietCfg, early, {});
  assert.deepEqual(rEarly.push, []);
  assert.equal(rEarly.quiet, true);
  // 08:00 整点解除静默 → 放行
  const rDay = collectPushes([alert('a')], quietCfg, day, {});
  assert.equal(rDay.quiet, false);
  assert.equal(rDay.push.length, 1);
  assert.deepEqual(rDay.sent, { a: day });
  // 静默结束后同键能补推（因为静默期没记 sent）
  const rAfter = collectPushes([alert('a')], quietCfg, day, rNight.sent);
  assert.equal(rAfter.push.length, 1);
});

test('collectPushes：同一告警键在 min_interval_sec 内 → 抑制；到点后放行', () => {
  const now = at(12, 21, 12, 0);
  const cfg = Object.assign({}, ON, { minIntervalSec: 300 });
  const prev = now - 120 * 1000;
  const r1 = collectPushes([alert('a')], cfg, now, { a: prev });
  assert.deepEqual(r1.push, []);
  assert.equal(r1.skipped.interval, 1);
  assert.equal(r1.sent.a, prev); // 未推 → 记录不改
  // 刚好到 300s：now - prev === 间隔 → 放行
  const r2 = collectPushes([alert('a')], cfg, now, { a: now - 300 * 1000 });
  assert.equal(r2.push.length, 1);
  assert.equal(r2.sent.a, now);
  // 别的键不受影响
  const r3 = collectPushes([alert('b')], cfg, now, { a: prev });
  assert.equal(r3.push.length, 1);
  assert.deepEqual(r3.sent, { a: prev, b: now });
  // 间隔 0 = 不限制
  const noLimit = Object.assign({}, ON, { minIntervalSec: 0 });
  const r4 = collectPushes([alert('a')], noLimit, now, { a: now - 1 });
  assert.equal(r4.push.length, 1);
});

test('collectPushes：一批里超过上限的其余告警记 skipped.batch，不写 sent', () => {
  const now = at(12, 21, 12, 0);
  const list = [alert('a'), alert('b'), alert('c'), alert('d'), alert('e')];
  const r = collectPushes(list, ON, now, {});
  assert.deepEqual(r.push.map(a => a.key), ['a', 'b', 'c']);
  assert.equal(r.skipped.batch, 2);
  assert.deepEqual(Object.keys(r.sent).sort(), ['a', 'b', 'c']);
  // opts.max 可调
  const r2 = collectPushes(list, ON, now, {}, { max: 1 });
  assert.deepEqual(r2.push.map(a => a.key), ['a']);
  assert.equal(r2.skipped.batch, 4);
});

test('collectPushes：同批重复键只推一次；缺 key 的条目被忽略；空列表直接返回', () => {
  const now = at(12, 21, 12, 0);
  const dup = collectPushes([alert('a'), alert('a')], ON, now, {});
  assert.equal(dup.push.length, 1);
  assert.equal(dup.skipped.interval, 1);
  const noLimit = Object.assign({}, ON, { minIntervalSec: 0 });
  const dup0 = collectPushes([alert('a'), alert('a')], noLimit, now, {});
  assert.equal(dup0.push.length, 1); // 间隔 0 时同批重复也不推两次
  const junk = collectPushes([null, {}, { key: '' }, alert('a')], ON, now, {});
  assert.deepEqual(junk.push.map(a => a.key), ['a']);
  const empty = collectPushes([], ON, now, { a: now - 1000 });
  assert.deepEqual(empty.push, []);
  assert.deepEqual(empty.sent, { a: now - 1000 }); // 窗口内的旧记录原样保留
  assert.equal(collectPushes(null, ON, now, {}).push.length, 0);
});

test('alertNotifyText：告警原文 + 负责人 + 任务 id；缺字段不补空串', () => {
  assert.equal(alertNotifyText(alert('a', '阻塞：任务 A（缺少上游）', { assignee: 'manong', id: 't_a' })),
    '阻塞：任务 A（缺少上游） · 负责人 manong · 任务 t_a');
  assert.equal(alertNotifyText({ key: 'k', text: '已完成：X' }), '已完成：X');
  assert.equal(alertNotifyText({ key: 'k', title: '只有标题' }), '只有标题');
  assert.equal(alertNotifyText({ key: 'k', text: '  ', title: '标题兜底' }), '标题兜底');
  assert.equal(alertNotifyText(null), '');
  assert.equal(alertNotifyText({}), '');
});
