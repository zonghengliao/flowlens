import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDetached, boardWindowPayload, detachedTitle, detachHint } from '../src/windows.js';

test('parseDetached：主窗口（无查询串）不是独立窗口', () => {
  assert.deepEqual(parseDetached(''), { detached: false, board: '', project: '' });
  assert.deepEqual(parseDetached(undefined), { detached: false, board: '', project: '' });
  assert.deepEqual(parseDetached('?board=dev&project=p1'), { detached: false, board: 'dev', project: 'p1' });
  assert.deepEqual(parseDetached('?detached=0&board=dev'), { detached: false, board: 'dev', project: '' });
});

test('parseDetached：detached=1 带看板与项目', () => {
  assert.deepEqual(parseDetached('?board=dev&project=p_123&detached=1'), { detached: true, board: 'dev', project: 'p_123' });
  // project 为空 = 打开整个看板
  assert.deepEqual(parseDetached('?board=dev&project=&detached=1'), { detached: true, board: 'dev', project: '' });
  // 参数顺序无关、百分号编码正常解出、首尾空格被裁掉
  assert.deepEqual(
    parseDetached('?detached=1&project=%20p_9%20&board=%20%E7%9C%8B%E6%9D%BF%20'),
    { detached: true, board: '看板', project: 'p_9' }
  );
});

test('parseDetached：奇怪输入不炸', () => {
  assert.deepEqual(parseDetached('?'), { detached: false, board: '', project: '' });
  // 不带 `?` 也认（URLSearchParams 宽容解析）
  assert.deepEqual(parseDetached('detached=1'), { detached: true, board: '', project: '' });
  assert.equal(parseDetached('?%E0%A4%A&detached=1').detached, true);
});

test('boardWindowPayload：项目为空传 null，看板/项目两端裁空格', () => {
  assert.deepEqual(boardWindowPayload('dev', 'p_1'), { board: 'dev', project: 'p_1' });
  assert.deepEqual(boardWindowPayload(' dev ', '  '), { board: 'dev', project: null });
  assert.deepEqual(boardWindowPayload('dev', null), { board: 'dev', project: null });
  assert.deepEqual(boardWindowPayload('dev', undefined), { board: 'dev', project: null });
  assert.deepEqual(boardWindowPayload(null, 'p_1'), { board: '', project: 'p_1' });
});

test('detachedTitle：带项目 / 不带项目 / 空看板', () => {
  assert.equal(detachedTitle('dev', '云枢'), 'FlowLens · dev · 云枢（独立窗口）');
  assert.equal(detachedTitle('dev', ''), 'FlowLens · dev（独立窗口）');
  assert.equal(detachedTitle('', ''), 'FlowLens · 未命名看板（独立窗口）');
});

test('detachHint：有目标名字时拼上，空则只给动作', () => {
  assert.equal(detachHint('dev'), '在新窗口打开 dev');
  assert.equal(detachHint('  '), '在新窗口打开');
  assert.equal(detachHint(null), '在新窗口打开');
});
