// 失败指纹视图（failsig-view.js）单测：空态文案 / 清单 HTML 转义与按钮 / 区块包裹。
import test from 'node:test';
import assert from 'node:assert/strict';
import { failsigEmptyHint, failsigInnerHtml, failsigSectionHtml } from '../src/failsig-view.js';

const NOW = 1_700_000_000_000;
const opts = { tauri: true, mode: 'local', now: NOW };

const result = {
  totalRuns: 3,
  unparsed: 1,
  groups: [
    {
      normalized: 'managed_worker_failed <timeout>',
      sig: 'managed_worker_failed <timeout>',
      count: 3,
      outcomes: ['gave_up', 'blocked'],
      lastSeen: Math.floor(NOW / 1000) - 120,
      sample: 'error: timeout <after 600s>',
      tasks: [
        { taskId: 'T1', title: '卡一 <x>' },
        { taskId: 'T2', title: '卡二' }
      ]
    }
  ]
};

test('failsigEmptyHint：非 Tauri / 远程模式 的空态文案', () => {
  assert.match(failsigEmptyHint({ tauri: false, mode: 'local' }), /需要本机 Hermes 看板/);
  assert.match(failsigEmptyHint({ tauri: true, mode: 'remote' }), /远程模式只读看板概览/);
  assert.equal(failsigEmptyHint({ tauri: true, mode: 'local' }), '');
});

test('failsigInnerHtml：未加载 / 出错 / 无分组 三种空态', () => {
  assert.match(failsigInnerHtml(null, opts), /正在聚类/);
  assert.match(failsigInnerHtml({ err: 'db 不可读 <e>' }, opts), /db 不可读 &lt;e&gt;/);
  assert.match(failsigInnerHtml({ totalRuns: 0, groups: [] }, opts), /暂无失败指纹（失败 run 0 条）/);
});

test('failsigInnerHtml：渲染分组、转义样例与任务标题、带三个动作按钮', () => {
  const h = failsigInnerHtml(result, opts);
  assert.match(h, /data-fsig="managed_worker_failed &lt;timeout&gt;"/);
  assert.match(h, /×3/);
  assert.match(h, /最近 2 分钟前/);
  assert.match(h, /gave_up \/ blocked/);
  assert.match(h, /data-ffocus="managed_worker_failed &lt;timeout&gt;"/);
  assert.match(h, /data-fcopy=/);
  assert.match(h, /data-fpit=/);
  assert.match(h, /data-fjump="T1" title="卡一 &lt;x&gt;"/);
  assert.match(h, /data-fjump="T2"/);
  assert.ok(!h.includes('<x>') && !h.includes('<after'), '样例与标题必须转义');
  assert.match(h, /1 条没找到错误行/);
});

test('failsigInnerHtml：最多 8 组，任务 chips 超过 8 个给「等 N 个」', () => {
  const groups = [];
  for (let i = 0; i < 10; i++) {
    const tasks = [];
    for (let j = 0; j < 10; j++) tasks.push({ taskId: 'G' + i + 'T' + j, title: '' });
    groups.push({ sig: 'sig' + i, count: i + 1, outcomes: {}, lastSeen: 0, sample: 'x', tasks });
  }
  const h = failsigInnerHtml({ totalRuns: 20, groups }, opts);
  assert.equal((h.match(/class="fsrow"/g) || []).length, 8);
  assert.equal((h.match(/class="fchip"/g) || []).length, 64);
  assert.match(h, /等 10 个/);
});

test('failsigSectionHtml：不可用时整块不渲染；可用时带两个按钮和 #fsBox', () => {
  assert.equal(failsigSectionHtml(result, { tauri: false, mode: 'local' }), '');
  const h = failsigSectionHtml(result, opts);
  assert.match(h, /id="fsCopyAll"/);
  assert.match(h, /id="fsRefresh"/);
  assert.match(h, /<div id="fsBox">.*data-fsig=/);
});
