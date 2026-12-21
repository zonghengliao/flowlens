// 时间线 / 甘特视图：纯函数，不碰 DOM，方便 Node 单测。
// 输入 get_flow 的节点数组与当前毫秒时间戳，输出按开始时间排序的区间行与整体跨度。

// 项目惯例：后端时间戳是秒（~1.7e9），前端 Date.now() 是毫秒；统一成毫秒再算。
export function toMs(ts) {
  const n = Number(ts);
  if (!isFinite(n) || n <= 0) return 0;
  return n > 1e11 ? n : n * 1000;
}

// 兼容 camelCase（前端实际拿到的 Node 字段）与 snake_case（卡片/数据库口径）。
function pick(n, camel, snake) {
  if (!n) return undefined;
  return n[camel] != null ? n[camel] : n[snake];
}

/**
 * 构建时间线。
 * @param {any[]} nodes 任务节点数组
 * @param {number} nowMs 当前毫秒时间戳（进行中任务的结束时间）
 * @returns {{rows: {id:string,title:string,assignee:string,status:string,start:number,end:number,ms:number}[], min:number, max:number}}
 */
export function buildTimeline(nodes, nowMs) {
  const now = toMs(nowMs) || Date.now();
  const list = Array.isArray(nodes) ? nodes : [];
  const rows = [];
  for (const n of list) {
    if (!n) continue;
    const start = toMs(pick(n, 'startedAt', 'started_at')) || toMs(pick(n, 'createdAt', 'created_at'));
    if (!start) continue; // 没有开始时间的节点跳过
    const end = toMs(pick(n, 'completedAt', 'completed_at')) || now; // 未完成 → 延伸到 now
    rows.push({
      id: n.id,
      title: n.title || '',
      assignee: n.assignee || '',
      status: n.status || '',
      start: start,
      end: end,
      ms: end - start
    });
  }
  rows.sort((a, b) => a.start - b.start);
  if (!rows.length) return { rows: rows, min: 0, max: 0 };
  let min = rows[0].start, max = rows[0].end;
  for (const r of rows) {
    if (r.start < min) min = r.start;
    if (r.end > max) max = r.end;
  }
  if (max < min) max = min; // 异常数据（end < start）退化为零跨度
  return { rows: rows, min: min, max: max };
}

/**
 * 单根横条在 min..max 区间里的百分比位置（left / width，0~100）。
 * 跨度退化为 0（只有一个时间点或空数据）时按整条轨道 0~100% 画。
 */
export function barPct(row, min, max) {
  const span = (Number(max) || 0) - (Number(min) || 0);
  if (!(span > 0)) return { left: 0, width: 100 };
  const clamp = v => Math.min(100, Math.max(0, v));
  const left = clamp(((row.start - min) / span) * 100);
  const right = clamp(((row.end - min) / span) * 100);
  return { left: left, width: Math.max(0, right - left) };
}
