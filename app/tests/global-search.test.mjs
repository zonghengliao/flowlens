// 全局搜索纯函数单测（虚构数据，不连 hermes）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  globalSearchNative, globalSearchSubtitle, nativeHitRow,
  globalSearchLoadingText, globalSearchEmptyText, globalSearchNoMatchText,
} from '../src/global-search.js';

test('globalSearchNative：仅 Tauri 且非远程返回 true', () => {
  assert.equal(globalSearchNative({ isTauri: true, mode: 'local' }), true);
  assert.equal(globalSearchNative({ isTauri: true, mode: 'remote' }), false);
  assert.equal(globalSearchNative({ isTauri: false, mode: 'local' }), false);
  const btn = { classList: { contains: c => c === 'remote' } };
  assert.equal(globalSearchNative({ isTauri: true, mode: 'local', remoteBtn: btn }), false);
  assert.equal(globalSearchNative(null), false);
});

test('nativeHitRow：归一化归档 / 命中字段 / 项目名与节点', () => {
  const row = nativeHitRow({
    board: 'dev', project: 'p1', projectName: '云枢', id: 't_1', title: '修复',
    status: 'archived', assignee: 'manong', matchedIn: ['标题', '评论'], snippet: '片段',
  });
  assert.equal(row.archived, true);
  assert.equal(row.projectName, '云枢');
  assert.deepEqual(row.matchedIn, ['标题', '评论']);
  assert.equal(row.node.status, 'archived');
  assert.equal(row.node.id, 't_1');
  const row2 = nativeHitRow({ project: 'p2', id: 't_2', title: 'x' });
  assert.equal(row2.archived, false);
  assert.equal(row2.projectName, 'p2');
  assert.equal(row2.node.status, '');
  assert.equal(nativeHitRow(null).projectName, '未归属项目');
});

test('搜索文案区分本机与远程，远程明示范围', () => {
  assert.match(globalSearchSubtitle(true), /全部看板.*含归档/);
  assert.match(globalSearchSubtitle(false), /当前看板.*不含归档/);
  assert.match(globalSearchLoadingText(true), /全部看板/);
  assert.match(globalSearchEmptyText(false, 3, 42), /3 个项目.*42 个任务/);
  assert.match(globalSearchNoMatchText('foo', true), /全部看板，含归档/);
  assert.doesNotMatch(globalSearchNoMatchText('foo', false), /全部看板/);
});
