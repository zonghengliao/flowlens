import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTemplates, upsertTemplate, removeTemplate, applyTemplate, TPL_MAX } from '../src/templates.js';

test('解析模板：去空、去重、截断', () => {
  const s = JSON.stringify([
    { name: '', title: 'x' },
    { name: '开发卡', title: '修 bug', body: '验收：测试全绿', assignee: 'manong' },
    { name: '开发卡', title: '重复的' },
    'oops',
    { name: '长文', title: 't', body: 'a'.repeat(5000) }
  ]);
  const list = parseTemplates(s);
  assert.equal(list.length, 2);
  assert.equal(list[0].assignee, 'manong');
  assert.equal(list[1].body.length, 4000);
  assert.deepEqual(parseTemplates('bad json'), []);
  assert.deepEqual(parseTemplates({}), []);
});
test('保存模板：同名覆盖，上限拦截', () => {
  let R = upsertTemplate([], { name: 'A', title: '第一个' });
  assert.equal(R.error, '');
  R = upsertTemplate(R.list, { name: 'A', title: '改写' });
  assert.equal(R.list.length, 1);
  assert.equal(R.list[0].title, '改写');
  for (let i = 1; i < TPL_MAX; i++) R = upsertTemplate(R.list, { name: 'T' + i, title: '标题' });
  assert.equal(R.list.length, TPL_MAX);
  R = upsertTemplate(R.list, { name: 'overflow', title: '放不下' });
  assert.match(R.error, /最多/);
  assert.equal(R.list.length, TPL_MAX);
});
test('应用与删除', () => {
  const A = applyTemplate({ title: ' 标题 ', body: '正文', assignee: ' manong ' });
  assert.deepEqual(A, { title: '标题', body: '正文', assignee: 'manong' });
  assert.equal(applyTemplate(null), null);
  const L = removeTemplate([{ name: 'A', title: 'a' }, { name: 'B', title: 'b' }], 'A');
  assert.equal(L.length, 1);
  assert.equal(L[0].name, 'B');
});
