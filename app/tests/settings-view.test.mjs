// 设置页纯逻辑（settings-view.js）单测：开机自启控件状态 + 「关于」版本行。
import test from 'node:test';
import assert from 'node:assert/strict';
import { autostartView, versionLine } from '../src/settings-view.js';

test('autostartView：支持且已开启 → checked，note 带路径', () => {
  const v = autostartView({ supported: true, enabled: true, note: '登录后静默启动 FlowLens', path: '/Users/x/Library/LaunchAgents/dev.laoliu.flowlens.plist' });
  assert.equal(v.checked, true);
  assert.equal(v.disabled, false);
  assert.ok(v.note.includes('登录后静默启动 FlowLens'));
  assert.ok(v.note.includes('LaunchAgents/dev.laoliu.flowlens.plist'));
});

test('autostartView：支持但关闭 → 不勾可选；不支持 → 勾不掉且置灰', () => {
  const off = autostartView({ supported: true, enabled: false, note: '' });
  assert.equal(off.checked, false);
  assert.equal(off.disabled, false);
  assert.ok(off.note.includes('登录后静默启动 FlowLens'));
  const no = autostartView({ supported: false, enabled: true, note: 'Windows 暂不支持' });
  assert.equal(no.checked, true);
  assert.equal(no.disabled, true);
  assert.equal(no.note, 'Windows 暂不支持');
  // 空 / null：按「不支持」处理，不崩
  assert.equal(autostartView(null).disabled, true);
  assert.equal(autostartView(null).checked, false);
  assert.ok(autostartView(null).note.includes('暂不支持'));
});

test('autostartView：extra 追加在末尾（操作回执）', () => {
  const v = autostartView({ supported: true, enabled: true, path: '/x/y.plist' }, '已开启');
  assert.equal(v.note, '登录后静默启动 FlowLens · /x/y.plist · 已开启');
});

test('versionLine：版本 · 构建号 · 短哈希 · 构建时间（UTC）', () => {
  assert.equal(
    versionLine({ version: '0.1.0', buildNo: '57', sha: '4d5fc2a', builtAt: '2026-12-23 04:21:00' }),
    'FlowLens v0.1.0 · build 57 · 4d5fc2a · 2026-12-23 04:21:00 UTC'
  );
  // 缺字段自动跳过
  assert.equal(versionLine({ version: '0.1.0' }), 'FlowLens v0.1.0');
  assert.equal(versionLine({ version: '0.1.0', sha: 'abcdef1234567' }), 'FlowLens v0.1.0 · abcdef123456');
  // 一个都没有：只写应用名，不出现裸分隔符
  assert.equal(versionLine(null), 'FlowLens');
  assert.equal(versionLine({}), 'FlowLens');
});
