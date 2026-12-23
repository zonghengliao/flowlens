/* 设置页可单测的纯逻辑：开机自启控件状态、「关于」版本行（复评 P2-4 拆分、P2-7 构建号）。
 * 不碰 DOM / invoke / storage；取数与绘制留在 main.js。 */

/** 开机自启控件状态：{ checked, disabled, note }（extra = 操作后的附加说明，如「已开启」）。 */
export function autostartView(st, extra) {
  const ok = !!(st && st.supported);
  const base = ok
    ? (st.note || '登录后静默启动 FlowLens') + (st.path ? ' · ' + st.path : '')
    : ((st && st.note) || '当前平台暂不支持开机自启');
  return {
    checked: !!(st && st.enabled),
    disabled: !ok,
    note: base + (extra ? ' · ' + extra : ''),
  };
}

/** 「关于」一行：`FlowLens v0.1.0 · build 57 · 4d5fc2a · 2026-12-23 04:21:00 UTC`；缺字段自动跳过。 */
export function versionLine(v) {
  const parts = [];
  if (v && v.version) parts.push('v' + v.version);
  if (v && v.buildNo) parts.push('build ' + v.buildNo);
  if (v && v.sha) parts.push(String(v.sha).slice(0, 12));
  if (v && v.builtAt) parts.push(String(v.builtAt) + ' UTC');
  return 'FlowLens' + (parts.length ? ' ' + parts.join(' · ') : '');
}
