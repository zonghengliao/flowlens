import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorDigest } from '../src/digest.js';

test('FlowLens-60 体检摘要：健康分 + 异常清单 + na 不计分', () => {
  const rep = {
    score: 72, at: 1, items: [
      { id: 'disk', label: '磁盘空间', level: 'bad', detail: '剩余 3%', hint: '清理 target' },
      { id: 'queue', label: '任务队列', level: 'warn', detail: '有 2 个阻塞任务', hint: '看板处理' },
      { id: 'db', label: '看板数据库', level: 'ok', detail: 'kanban.db 3MB', hint: '' },
      { id: 'gw', label: 'Gateway', level: 'na', detail: '远程不可用', hint: '' },
    ],
  };
  const d = doctorDigest(rep);
  assert.equal(d.title, '流镜体检 · 健康分 72/100');
  assert.deepEqual([d.bad, d.warn, d.ok, d.na], [1, 1, 1, 1]);
  assert.match(d.text, /坏 1 \/ 注意 1/);
  assert.match(d.text, /1\. \[严重\] 磁盘空间：剩余 3% → 清理 target/);
  assert.match(d.text, /2\. \[注意\] 任务队列：有 2 个阻塞任务 → 看板处理/);
  assert.match(d.text, /正常 1 项 · 远程不可用 1 项不计分/);
  assert.doesNotMatch(d.text, /Gateway/, 'na 项不列异常');
});

test('FlowLens-60 体检摘要：远程轻量口径 / 全正常 / 超 5 条折叠 / 长 detail 截断', () => {
  const lite = doctorDigest({ score: 92, lite: true, items: [{ label: '队列', level: 'warn', detail: '有阻塞', hint: '' }, { label: 'x', level: 'na', detail: '' }] });
  assert.equal(lite.title, '流镜体检 · 轻量健康分 92/100');
  assert.match(lite.text, /远程轻量 · 仅远程可读项计分/);
  assert.match(lite.text, /远程不可用 1 项不计分/);

  const clean = doctorDigest({ score: 100, items: [{ label: 'a', level: 'ok', detail: '' }] });
  assert.match(clean.text, /异常：无/);
  assert.match(clean.text, /正常 1 项/);

  const many = doctorDigest({ score: 10, items: Array.from({ length: 8 }, (_, i) => ({ label: 'L' + i, level: 'warn', detail: 'd'.repeat(300) })) });
  assert.equal((many.text.match(/^\d+\. /gm) || []).length, 5);
  assert.match(many.text, /另有 3 项/);
  assert.ok(many.text.split('\n')[2].length < 240, '长 detail 要截断');
  // 空输入不炸
  assert.match(doctorDigest(null).title, /健康分 0\/100/);
});
