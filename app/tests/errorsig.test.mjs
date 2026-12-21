import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLine, sigOf, signatureOf, signatureOfField, pickErrorLine, pickErrorField,
  sigSummary, sigChipText, sigCopyText, sigOutcomeLabel, sigTotal, sigAgo,
} from '../src/errorsig.js';

test('归一化：时间戳 / 端口 / 耗时不同 → 同一串', () => {
  const a = normalizeLine('[2026-12-21T05:27:51Z] ERROR request failed: POST http://127.0.0.1:10100/v1/responses 400 in 1.2s');
  const b = normalizeLine('2026-12-21 05:28:02 error request failed: post http://127.0.0.1:10101/v1/responses 400 in 0.9s');
  assert.equal(a, b);
  assert.ok(a.includes('http://'));
  assert.ok(!a.includes('2026'));
});

test('归一化：pid / 任务 id / 路径 / hex 都归位', () => {
  const a = normalizeLine("pid 992508 exited with code 1 [managed worker lost: EOFError] Session: local-a6bcd8fa2ec8379f04dbc6f1f142513afbca37e4dda107fa");
  const b = normalizeLine("pid 991409 exited with code 1 [managed worker lost: EOFError] Session: local-501ed68339901def1363641167521d1d9b511861d7ab5b5");
  assert.equal(a, b);
  assert.ok(a.includes('pid # exited with code #'));
  assert.ok(a.includes('local-<id>'));
  const w = normalizeLine("workspace: task t_60d16398 worktree path '/opt/cloudpivot' is not inside a git repo");
  assert.ok(w.includes('t_<id>'));
  assert.ok(w.includes('<path>'));
});

test('指纹稳定性：同错不同数字同指纹，8 位十六进制', () => {
  const a = signatureOf('Error: worker 992508 crashed after 12s');
  const b = signatureOf('Error: worker 444444 crashed after 99s');
  assert.equal(a.sig, b.sig);
  assert.match(a.sig, /^[0-9a-f]{8}$/);
});

test('8 类真实错误 → 8 个互不相同的指纹', () => {
  const cases = [
    'HTTP 400: context length exceeded (maximum context length is 131072)',
    "OSError: [Errno 28] No space left on device: '/opt/cloudpivot/target'",
    "thread 'main' panicked at src/lib.rs:412: permission denied",
    'Timed out waiting for worker heartbeat after 120s',
    'Error: rate limit exceeded, retry after 30s',
    'fatal: not a git repository (or any of the parent directories): .git',
    'Worker exited with code 1 without calling kanban_complete',
    'Error: spawn ENOENT /opt/homebrew/bin/pnpm',
  ];
  const sigs = new Set(cases.map((c) => signatureOf(c).sig));
  assert.equal(sigs.size, 8);
});

test('取错误行：跳过 Session / 进度噪声，命中关键词行', () => {
  const text = 'Session: local-5f6c10e6\nbooting worker...\nok\nERROR: context needs 300000 bytes, past the 131072\nmore';
  assert.ok(pickErrorLine(text).startsWith('ERROR: context needs'));
  assert.equal(pickErrorLine('all good\nprogress 50%\ndone'), null);
  assert.equal(signatureOf('all good\nprogress 50%\ndone'), null);
});

test('Session 行与含 403 的 hex 不被当错误行', () => {
  const s = 'Session: local-6c0f6c40d868d4054df54032085b8e51cdeda6c51050d72ff0139c2';
  assert.equal(pickErrorLine(s), null);
  assert.ok(pickErrorLine('HTTP 403 Forbidden: permission denied'));
  assert.ok(signatureOf('ERROR: HTTP 403 Forbidden'));
});

test('结构化 error 无关键词也能归类（elapsed 超时）', () => {
  const a = signatureOfField('elapsed 7226s > limit 7200s');
  const b = signatureOfField('elapsed 7205s > limit 7200s');
  assert.equal(a.sig, b.sig);
  assert.equal(a.normalized, 'elapsed #s limit #s');
  assert.equal(pickErrorField('Session: local-abc\nprogress 3%'), 'progress 3%');
});

test('同一错误重复 3 次聚成 1 组、不同错误不合并（按函数行为模拟聚合）', () => {
  const errs = [
    'pid 1 exited with code 1 [managed worker lost: EOFError]',
    'pid 2 exited with code 1 [managed worker lost: EOFError]',
    'pid 3 exited with code 1 [managed worker lost: EOFError]',
    'Iteration budget exhausted (90/90)',
  ];
  const groups = new Map();
  for (const e of errs) {
    const r = signatureOfField(e);
    groups.set(r.sig, (groups.get(r.sig) || 0) + 1);
  }
  assert.equal(groups.size, 2);
  assert.equal([...groups.values()].sort((x, y) => y - x)[0], 3);
});

test('超长文本不拖慢：64KB 尾部里只挑第一条错误行', () => {
  const noise = 'progress line '.repeat(3000);
  const text = noise + '\nERROR: context needs 300000 bytes, past the 131072\n' + noise;
  const t0 = Date.now();
  const r = signatureOf(text);
  assert.ok(r && r.normalized.includes('context needs'));
  assert.ok(Date.now() - t0 < 200);
});

test('展示文案：摘要 / chip / 复制文本 / 空态', () => {
  const rep = {
    totalRuns: 4, groups: [
      { sig: 'aaa11111', normalized: 'managed worker lost eoferror', sample: 'pid 1 exited with code 1', count: 3, outcomes: ['crashed'], tasks: [{ taskId: 't_a' }, { taskId: 't_b' }] },
      { sig: 'bbb22222', normalized: 'iteration budget exhausted', sample: 'Iteration budget exhausted (90/90)', count: 1, outcomes: ['timed_out'], tasks: [{ taskId: 't_c' }] },
    ],
  };
  assert.equal(sigTotal(rep), 4);
  assert.equal(sigChipText(rep), '2 类失败指纹');
  assert.ok(sigSummary(rep).includes('2 类指纹'));
  const copy = sigCopyText(rep, 1);
  assert.ok(copy.includes('[aaa11111] ×3'));
  assert.ok(copy.includes('t_a、t_b'));
  assert.equal(sigOutcomeLabel(['crashed', 'reclaimed']), 'crashed / reclaimed');
  assert.equal(sigChipText({ groups: [] }), '');
  assert.ok(sigSummary({ groups: [] }).includes('暂无失败指纹'));
  assert.ok(sigSummary({ err: '远程模式' }).includes('远程模式'));
  assert.equal(sigCopyText(null), '');
  assert.equal(sigAgo(30), '刚刚');
  assert.equal(sigAgo(600), '10 分钟前');
  assert.equal(sigAgo(7200), '2 小时前');
});
