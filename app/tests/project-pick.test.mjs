// 新建任务 / 自然语言建卡的项目输入匹配（project-pick.js）行为单测（复评 P2-5）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { projectMatch, projectFieldLabel } from '../src/project-pick.js';

const LIST = [
  { id: 'proj-1', slug: 'cloudpivot', name: '云枢' },
  { id: 'proj-2', slug: 'flowlens', name: 'FlowLens' },
];

test('projectMatch：按 id / slug / name 命中，忽略大小写与首尾空白', () => {
  assert.equal(projectMatch('proj-1', LIST).name, '云枢');
  assert.equal(projectMatch('  CloudPivot ', LIST).name, '云枢');
  assert.equal(projectMatch('flowlens', LIST).id, 'proj-2');
  assert.equal(projectMatch(' 云枢  ', LIST).id, 'proj-1');
});

test('projectMatch：空输入 / 不命中 / 脏列表都返回 null，不抛错', () => {
  assert.equal(projectMatch('', LIST), null);
  assert.equal(projectMatch('   ', LIST), null);
  assert.equal(projectMatch(null, LIST), null);
  assert.equal(projectMatch('不存在', LIST), null);
  assert.equal(projectMatch('云枢', null), null);
  assert.equal(projectMatch('proj-1', [null, {}, { id: 'PROJ-1' }]).id, 'PROJ-1');
});

test('projectFieldLabel：命中显示项目名；未命中提示提交时新建；空输入「不关联」', () => {
  assert.equal(projectFieldLabel('云枢', LIST), '云枢');
  assert.equal(projectFieldLabel('flowlens', LIST), 'FlowLens');
  assert.equal(projectFieldLabel('新项目X', LIST), '新项目X（新项目，提交时新建）');
  assert.equal(projectFieldLabel('  新项目X ', LIST), '新项目X（新项目，提交时新建）');
  assert.equal(projectFieldLabel('', LIST), '不关联');
  assert.equal(projectFieldLabel('   ', LIST), '不关联');
});
