// 卡死雷达前端纯函数（FlowLens-44）：摘要、文案、阈值偏好、恢复命令。
// 不碰 DOM、不引 Tauri；看板数据由后端 stall_scan（只读）给出，这里只做格式化与判定展示。

export const SLOW_DEFAULT_MIN = 10;
export const STALL_DEFAULT_MIN = 20;

export function fmtAge(secs) {
  const s = Math.max(0, Math.round(Number(secs) || 0));
  if (s < 60) return s + ' 秒';
  if (s < 3600) return Math.round(s / 60) + ' 分钟';
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h + ' 小时' + (m ? ' ' + m + ' 分' : '');
}

export function stallTone(level) {
  if (level === 'orphan' || level === 'stalled') return 'bad';
  if (level === 'slow') return 'warn';
  return 'ok';
}

export function stallLevelLabel(level) {
  return ({ orphan: '孤儿 run', stalled: '疑似卡死', slow: '偏慢', ok: '正常' })[level] || '正常';
}

/** 汇总：只统计真正需要看的（stalled/orphan/slow），items 可能带一条远程模式占位错误。 */
export function stallSummary(rep) {
  const items = (rep && Array.isArray(rep.items)) ? rep.items.filter(x => x && x.taskId) : [];
  const stalled = items.filter(x => x.level === 'orphan' || x.level === 'stalled').length;
  const slow = items.filter(x => x.level === 'slow').length;
  const total = items.length;
  const level = stalled ? 'bad' : (slow ? 'warn' : 'ok');
  return { stalled, slow, total, attention: stalled + slow, level, items };
}

/** 顶栏按钮文案：有卡死 → 「卡死 2」，只有偏慢 → 「偏慢 1」，都没有 → ''。 */
export function stallChipText(rep) {
  const s = stallSummary(rep);
  if (s.stalled) return '疑似卡死 ' + s.stalled;
  if (s.slow) return '偏慢 ' + s.slow;
  return '';
}

/** 一行明细的元信息：运行 / 空闲 / 日志 / pid。 */
export function stallMeta(item) {
  const parts = [];
  if (item.startedAt) parts.push('已运行 ' + fmtAge(item.runningSecs));
  parts.push('空闲 ' + fmtAge(item.idleSecs));
  if (item.logIdleSecs != null) parts.push('日志 ' + fmtAge(item.logIdleSecs) + '前');
  if (item.pidAlive === false) parts.push('pid ' + item.workerPid + ' 不在');
  else if (item.workerPid) parts.push('pid ' + item.workerPid + ' 在');
  if (item.assignee) parts.push(item.assignee);
  return parts.join(' · ');
}

/** 只复制不执行的恢复命令（本地模式；board 与任务号来自真实数据）。 */
export function stallRecoverCmd(board, item) {
  const b = String(board || '').trim();
  const id = String((item && item.taskId) || '').trim();
  if (!id) return '';
  const flag = b ? ' --board ' + b : '';
  if (item.level === 'orphan') {
    return 'hermes kanban' + flag + ' reclaim ' + id + ' --reason "孤儿 run：状态仍为执行中，但当前 run 已结束"';
  }
  if (item.level === 'stalled') {
    return 'hermes kanban' + flag + ' reclaim ' + id + ' --reason "疑似卡死：' + fmtAge(item.idleSecs) + '无事件且日志无增长"';
  }
  return 'hermes kanban' + flag + ' tail ' + id;
}

/** 阈值（分钟）→ 秒；slow 至少 1 分钟，stall 至少等于 slow。 */
export function normalizeStallMinutes(slowMin, stallMin) {
  let s = Math.round(Number(slowMin));
  let t = Math.round(Number(stallMin));
  if (!Number.isFinite(s) || s < 1) s = SLOW_DEFAULT_MIN;
  if (!Number.isFinite(t) || t < 1) t = STALL_DEFAULT_MIN;
  if (t < s) t = s;
  return { slowMin: s, stallMin: t };
}

export function stallPrefsGet(storage) {
  let raw = null;
  try { raw = (storage || globalThis.localStorage).getItem('fl.stall'); } catch (_) { raw = null; }
  let o = null;
  try { o = raw ? JSON.parse(raw) : null; } catch (_) { o = null; }
  const n = normalizeStallMinutes(o && o.slowMin, o && o.stallMin);
  return { slowMin: n.slowMin, stallMin: n.stallMin, slowSecs: n.slowMin * 60, stallSecs: n.stallMin * 60 };
}

export function stallPrefsSet(slowMin, stallMin, storage) {
  const n = normalizeStallMinutes(slowMin, stallMin);
  try { (storage || globalThis.localStorage).setItem('fl.stall', JSON.stringify(n)); } catch (_) { /* ignore */ }
  return { slowMin: n.slowMin, stallMin: n.stallMin, slowSecs: n.slowMin * 60, stallSecs: n.stallMin * 60 };
}

/** 自适应阈值开关（FlowLens-56）：本机键 fl.stall.auto，默认开。 */
export function stallAutoGet(storage) {
  let raw = null;
  try { raw = (storage || globalThis.localStorage).getItem('fl.stall.auto'); } catch (_) { raw = null; }
  return raw !== '0';
}

export function stallAutoSet(on, storage) {
  try { (storage || globalThis.localStorage).setItem('fl.stall.auto', on ? '1' : '0'); } catch (_) { /* ignore */ }
  return !!on;
}

/** 组装 stall_scan 参数（纯函数）：自适应时两个阈值都不传 → 后端按负责人历史 P90 判定。 */
export function stallScanArgs(board, prefs, auto) {
  const base = { board };
  if (auto) return base;
  return { board, slowSecs: prefs.slowSecs, stallSecs: prefs.stallSecs };
}
