// 用量口径纯函数单测
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  USAGE_SCOPES, normalizeUsageScope, usageScopeKey, usageScopeNote,
  cacheWriteText, usageErrText,
} from '../src/usage-scope.js';

test('normalizeUsageScope / usageScopeKey：非法值回落 project', () => {
  assert.deepEqual(USAGE_SCOPES.map(([id]) => id), ['project', 'board', 'machine']);
  assert.equal(normalizeUsageScope('machine'), 'machine');
  assert.equal(normalizeUsageScope('weird'), 'project');
  assert.equal(normalizeUsageScope(undefined), 'project');
  assert.equal(usageScopeKey('dev', 'p1', 'board'), 'dev|p1|board');
  assert.equal(usageScopeKey('dev', 'p1', 'weird'), 'dev|p1|project');
});

test('usageScopeNote：三档口径写清 session 归属与归日依据', () => {
  const machine = usageScopeNote('machine', { sessions: 155, attributed: 101, unattributed: 54 });
  assert.match(machine, /本机全部 profile/);
  assert.match(machine, /155 个会话/);
  assert.match(machine, /101 个归属看板任务/);
  assert.match(machine, /54 个未归属/);
  assert.match(machine, /started_at/);
  const board = usageScopeNote('board', { board: 'dev', sessions: 101 });
  assert.match(board, /当前看板 dev/);
  assert.match(board, /101 个会话/);
  const project = usageScopeNote('project', { project: 'p1', sessions: 56 });
  assert.match(project, /当前项目 p1/);
  assert.match(project, /56 个会话/);
});

test('cacheWriteText：0 且未上报不伪装成 0；usageErrText 区分 remote/local', () => {
  const fmt = n => String(n);
  assert.equal(cacheWriteText(0, false, fmt), '未上报（提供方未返回）');
  assert.equal(cacheWriteText(0, true, fmt), '0');
  assert.equal(cacheWriteText(1234, false, fmt), '1234');
  assert.match(usageErrText('remote'), /远程模式暂不支持/);
  assert.match(usageErrText('local'), /浏览器预览/);
  assert.match(usageErrText('boom'), /读取失败：boom/);
});
