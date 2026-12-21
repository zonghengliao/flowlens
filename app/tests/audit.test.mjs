import test from 'node:test';
import assert from 'node:assert/strict';
import { auditTime, auditActLabel, auditRow, auditSummary, auditCsv, auditCsvName, AUDIT_MAX } from '../src/audit.js';

test('auditTime：本地 MM-DD HH:mm:ss，坏值给 —', () => {
  const d = new Date(2026, 11, 21, 9, 5, 7);
  assert.equal(auditTime(d.getTime()), '12-21 09:05:07');
  assert.equal(auditTime(0), '—');
  assert.equal(auditTime(null), '—');
  assert.equal(auditTime('abc'), '—');
});

test('auditActLabel：固定动作与 task_action 展开', () => {
  assert.equal(auditActLabel('create_task'), '新建任务');
  assert.equal(auditActLabel('notify_send'), '外发通知');
  assert.equal(auditActLabel('task_action:block'), '任务动作 · 标记阻塞');
  assert.equal(auditActLabel('task_action:complete'), '任务动作 · 完成');
  assert.equal(auditActLabel('task_action:wat'), '任务动作 · wat');
  assert.equal(auditActLabel(''), '—');
  assert.equal(auditActLabel('weird_act'), 'weird_act');
});

test('auditRow：字段清洗与成败文案', () => {
  const r = auditRow({ ts: new Date(2026, 11, 21, 15, 0, 0).getTime(), act: 'create_task', target: 'dev', ok: true, note: '修按钮' });
  assert.deepEqual(r, { time: '12-21 15:00:00', act: '新建任务', actRaw: 'create_task', target: 'dev', ok: true, result: '成功', note: '修按钮' });
  const f = auditRow({ act: 'task_link', ok: false });
  assert.equal(f.result, '失败');
  assert.equal(f.time, '—');
  assert.equal(f.note, '');
});

test('auditSummary：条数与失败数', () => {
  assert.equal(auditSummary([]), '共 0 条（最多保留 200 条）');
  assert.equal(auditSummary([{ ok: true }, { ok: false }]), '共 2 条 · 失败 1 条（最多保留 200 条）');
  assert.equal(auditSummary(null), '共 0 条（最多保留 200 条）');
  assert.equal(AUDIT_MAX, 200);
});

test('auditCsv：BOM + 表头 + 转义引号逗号', () => {
  const csv = auditCsv([
    { ts: new Date(2026, 0, 2, 3, 4, 5).getTime(), act: 'create_task', target: 'dev', ok: true, note: 'a,b' },
    { ts: 0, act: 'task_action:block', target: 'dev/t_1', ok: false, note: '说"不行"' },
  ]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const lines = csv.slice(1).trimEnd().split('\n');
  assert.equal(lines[0], '时间,动作,动作标识,对象,结果,摘要');
  assert.equal(lines[1], '01-02 03:04:05,新建任务,create_task,dev,成功,"a,b"');
  assert.equal(lines[2], '—,任务动作 · 标记阻塞,task_action:block,dev/t_1,失败,"说""不行"""');
  assert.equal(auditCsv(null).slice(1).trimEnd().split('\n').length, 1);
});

test('auditCsvName：带时间戳文件名', () => {
  assert.equal(auditCsvName(new Date(2026, 11, 21, 15, 7, 9)), 'flowlens-audit-20261221-150709.csv');
  assert.match(auditCsvName(), /^flowlens-audit-\d{8}-\d{6}\.csv$/);
});
