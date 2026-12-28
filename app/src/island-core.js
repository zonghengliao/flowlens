/* 灵动岛摘要纯函数：进度环百分比 / 环形几何 / 看板 + 活动会话聚合。
 * 不碰 DOM、不引 Tauri，方便 node --test tests/ 直接 import。
 *
 * 统计口径（与主窗口「项目体检 computeInsights / 顶栏进度」一致，避免两处数字打架）：
 *   · 范围：项目内任务，不含 archived（已归档）与 boundary（项目外）节点
 *   · 完成：status === 'done'；总数：范围内全部任务
 *   · 完成率 = done / total。阻塞（blocked）仍留在分母里：阻塞只是卡住、并没有完成，
 *     从分母剔掉会出现「越堵完成率越高」的假象
 *   · 执行中：status === 'running' 且非 orphan（僵尸认领：状态还挂着 running，
 *     但当前 run 已结束，不算真在执行 —— 与体检口径一致）
 *   · 阻塞：status === 'blocked'
 *   · 报错：list_live 的 errors 数量（活动会话里 24h 内失败的 run，灵动岛原有口径）
 */

export const RING_SMALL_R = 7.5;   // 胶囊小环半径（viewBox 18×18）
export const RING_BIG_R = 12;      // 展开面板大环半径（viewBox 30×30）

/**
 * 完成率（百分比，0..100 的浮点数；展示时再 Math.round）。
 * 边界：total <= 0 或 done <= 0 → 0；done > total（脏数据）→ 夹紧到 100，不画超一圈。
 * @param {number} done 已完成数
 * @param {number} total 总数
 * @returns {number} 0..100
 */
export function ringPct(done, total) {
  const d = Number(done), t = Number(total);
  if (!Number.isFinite(d) || !Number.isFinite(t) || t <= 0 || d <= 0) return 0;
  const p = (d / t) * 100;
  return p > 100 ? 100 : p;
}

/**
 * SVG circle 的 stroke-dasharray / stroke-dashoffset：环从 12 点方向顺时针画到 pct%。
 * @param {number} pct 0..100（越界自动夹紧，NaN 当 0）
 * @param {number} [radius] 环半径（px）
 * @returns {{c:number, offset:number}} c 为周长（dasharray），offset 为未画出的部分
 */
export function ringGeometry(pct, radius = RING_SMALL_R) {
  const r = Number(radius) > 0 ? Number(radius) : RING_SMALL_R;
  const c = 2 * Math.PI * r;
  const p = Number.isFinite(Number(pct)) ? Math.max(0, Math.min(100, Number(pct))) : 0;
  return { c, offset: c * (1 - p / 100) };
}

/** 标题清洗：压空白、切到 80 字，空标题退回 id（与主窗标题口径一致，避免岛被撑爆） */
function cleanTitle(t, id) {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  if (!s) return String(id || '');
  return s.length > 80 ? s.slice(0, 79) + '…' : s;
}

/** 秒 → 人话时长（卡死 / 停滞展示用） */
export function durText(secs) {
  if (secs == null || secs === '') return '';
  const n = Number(secs);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 60) return n + ' 秒';
  if (n < 3600) return Math.round(n / 60) + ' 分钟';
  if (n < 86400) return (n / 3600).toFixed(1) + ' 小时';
  return (n / 86400).toFixed(1) + ' 天';
}

/**
 * 需要优先显示的告警项（FlowLens-54）：卡死（孤儿 run 最急，其次停滞，同级按空闲时长降序）在前，
 * 阻塞（blocked，等人工处理）在后。只认看板范围内的任务，与 stats 同口径。
 * @param {any[]} scope 看板范围内的任务节点（已去掉 archived / boundary）
 * @param {any} stall stall_scan 报告（可能为 null）
 * @returns {{kind:'stuck'|'blocked', id:string, title:string, detail:string, level?:string}[]}
 */
export function islandAlerts(scope, stall) {
  const sItems = (stall && Array.isArray(stall.items)) ? stall.items : [];
  // Rust StallItem 序列化为 camelCase（taskId / idleSecs）；兼容旧夹具或旧缓存的 snake_case。
  const pick = (o, camel, snake) => (o && o[camel] != null ? o[camel] : (o ? o[snake] : undefined));
  const stuck = sItems
    .filter(x => x && (x.level === 'orphan' || x.level === 'stalled'))
    .map(x => {
      const orphan = x.level === 'orphan';
      const taskId = pick(x, 'taskId', 'task_id');
      const idleRaw = Number(pick(x, 'idleSecs', 'idle_secs'));
      const idle = Number.isFinite(idleRaw) && idleRaw > 0 ? idleRaw : 0;
      return {
        orphan, idle,
        item: {
          kind: 'stuck',
          level: x.level,
          id: String(taskId || ''),
          title: cleanTitle(x.title, taskId),
          detail: orphan ? '孤儿认领' : ('停滞 ' + durText(idle)),
        },
      };
    })
    .sort((a, b) => (a.orphan === b.orphan ? b.idle - a.idle : (a.orphan ? -1 : 1)))
    .map(o => o.item);
  const arr = Array.isArray(scope) ? scope : [];
  const blocked = arr
    .filter(n => n && n.status === 'blocked')
    .map(n => ({
      kind: 'blocked',
      id: String(n.id != null ? n.id : ''),
      title: cleanTitle(n.title, n.id),
      detail: '等人工处理',
    }));
  return stuck.concat(blocked);
}

/**
 * 把 get_flow（看板）与 list_live（活动会话）两份数据聚合成胶囊 / 面板要显示的数字。
 * 两者都可能为 null（还没取到 / 读取失败），此时 hasFlow=false，界面退回原来的活动会话口径。
 * @param {any} flow get_flow 返回的 Flow（可能为 null）
 * @param {any} live list_live 返回的 LiveData（可能为 null）
 * @param {any} stall stall_scan 返回的卡死雷达报告（FlowLens-51，可能为 null / 未扫）
 */
export function islandSummary(flow, live, stall) {
  const hasFlow = !!(flow && Array.isArray(flow.nodes));
  const all = hasFlow ? flow.nodes.filter(n => n && typeof n === 'object') : [];
  // 与 computeInsights 完全一致的统计范围：项目内任务，不含归档与「项目外」边界节点
  const scope = all.filter(n => n.status !== 'archived' && !n.boundary);
  const total = scope.length;
  const done = scope.filter(n => n.status === 'done').length;
  const runningNodes = scope.filter(n => n.status === 'running' && !n.orphan);
  const blocked = scope.filter(n => n.status === 'blocked').length;
  const zombie = scope.filter(n => n.orphan).length;
  const pct = ringPct(done, total);

  // 卡死雷达口径（与 stallSummary 一致）：orphan / stalled 都算卡死，slow 算偏慢；
  // stall 为 null（没扫、远程模式、读取失败）时两个数都是 0，胶囊不显示卡死徽标。
  const sItems = (stall && Array.isArray(stall.items)) ? stall.items : [];
  const stuck = sItems.filter(x => x && (x.level === 'orphan' || x.level === 'stalled')).length;
  const slow = sItems.filter(x => x && x.level === 'slow').length;

  // 卡死 / 阻塞优先列表（FlowLens-54）：胶囊优先显示第一项，面板列出前几项可点击直达主窗抽屉
  const alerts = islandAlerts(scope, stall);

  const lr = (live && Array.isArray(live.running)) ? live.running : [];
  const le = (live && Array.isArray(live.errors)) ? live.errors : [];
  const runningLive = lr.length;
  const err = le.length;

  // 当前执行任务标题：看板里 running 任务中最近开始的那个（和主窗口「正在执行」取最新的口径一致）；
  // 看板没 running 任务时退回活动会话的标题（灵动岛原有数据源）。
  const curNode = runningNodes
    .slice()
    .sort((a, b) => (Number(b.startedAt) || 0) - (Number(a.startedAt) || 0))[0] || null;
  const curLive = lr.find(s => s && s.state === 'running') || lr[0] || null;
  const curTitle = String((curNode && curNode.title) || (curLive && curLive.title) || '')
    .replace(/\s+/g, ' ').trim();

  return {
    hasFlow,
    total, done, pct,
    running: hasFlow ? runningNodes.length : 0, // 看板里真在执行的任务数
    runningLive,                                 // 活动会话里运行中的会话数
    blocked,                                     // 看板里 blocked 的任务数
    zombie,                                      // 僵尸认领（running 但 run 已结束）
    err,                                         // 活动会话里报错的会话数
    stuck,                                       // 疑似卡死 / 孤儿 run 数（卡死雷达）
    slow,                                        // 偏慢数（卡死雷达）
    alerts,                                      // 卡死 / 阻塞优先列表（FlowLens-54）
    alert: alerts[0] || null,                    // 最该看的一条：胶囊优先显示它
    curTitle,
    curId: curNode && curNode.id != null ? String(curNode.id) : (curLive && curLive.taskId ? String(curLive.taskId) : ''),
  };
}

/**
 * 托盘标题文案（macOS 菜单栏图标旁的文字）：执行中数量 > 0 → `▶ N`（如 `▶ 1`）；
 * 0 / 还没取到看板 → 空串（只留图标，不占菜单栏宽度）。
 * 口径与 islandSummary().running 完全一致：项目内 running 且非 orphan，不含 archived / boundary。
 * @param {any} flow get_flow 返回的 Flow（可能为 null / 脏数据）
 * @returns {string}
 */
export function trayTitle(flow) {
  const n = islandSummary(flow, null).running;
  return n > 0 ? '▶ ' + n : '';
}
