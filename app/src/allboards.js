// 跨看板总览：纯函数（数据整理 + HTML 渲染），不碰 DOM、不发 invoke。
// 数据来源：后端 list_boards() 的 BoardInfo（真实字段：slug / path / statuses[{status,count}]，
// 本地模式没有 name 字段）+ 逐看板 list_projects({ board }) 的项目数。

// 状态展示顺序：先看「正在发生的事」，再看待办与已完成
export const BOARD_STATUS_ORDER = ['running', 'blocked', 'todo', 'ready', 'review', 'done', 'cancelled', 'archived', 'triage', 'scheduled'];
export const BOARD_STATUS_LABEL = {
  running: '执行中', blocked: '阻塞', todo: '待办', ready: '就绪', review: '待审',
  done: '已完成', cancelled: '已取消', archived: '已归档', triage: '待分诊', scheduled: '已排期'
};

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// 平手比较用自写 cmpStr，避免 localeCompare 受 ICU 影响
const cmpStr = (a, b) => (a < b ? -1 : (a > b ? 1 : 0));

// 看板显示名：有 name 用 name；否则按后端 board_add::parse_created 同口径把 slug 转 Title Case（ops-hub → Ops Hub）
export function boardDisplayName(slug, name) {
  const n = String(name == null ? '' : name).trim();
  if (n) return n;
  return String(slug == null ? '' : slug)
    .split('-')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// statuses[{status, count}] → Map<status, count>（只留 count > 0，重复状态累加）
export function statusCounts(statuses) {
  const m = new Map();
  for (const s of Array.isArray(statuses) ? statuses : []) {
    if (!s || s.status == null) continue;
    const k = String(s.status);
    const c = Number(s.count) || 0;
    if (c > 0) m.set(k, (m.get(k) || 0) + c);
  }
  return m;
}

// 组装总览行：看板顺序保持后端返回顺序（默认看板在前 + 其余按 slug 排序）
// projectCounts: { [slug]: number | null }，null / 缺省 = 项目数读取失败，界面显示「—」
export function allBoardsRows(boards, projectCounts, currentSlug) {
  const counts = projectCounts && typeof projectCounts === 'object' ? projectCounts : {};
  const list = Array.isArray(boards) ? boards : [];
  return list.map(b => {
    const slug = String((b && b.slug) || '');
    const raw = statusCounts(b && b.statuses);
    const rest = new Map(raw);
    const chips = [];
    for (const k of BOARD_STATUS_ORDER) {
      const c = raw.get(k) || 0;
      if (c > 0) { chips.push({ key: k, label: BOARD_STATUS_LABEL[k], count: c }); rest.delete(k); }
    }
    // 后端新增 / 自定义状态：按名字排序补在后面，不丢数据
    for (const k of [...rest.keys()].sort(cmpStr)) chips.push({ key: k, label: k, count: rest.get(k) });
    const total = chips.reduce((a, c) => a + c.count, 0);
    const pc = counts[slug];
    const projects = (typeof pc === 'number' && Number.isFinite(pc) && pc >= 0) ? pc : null;
    return {
      slug,
      name: boardDisplayName(slug, b && b.name),
      path: String((b && b.path) || ''),
      current: !!slug && slug === currentSlug,
      projects,
      total,
      running: raw.get('running') || 0,
      blocked: raw.get('blocked') || 0,
      todo: raw.get('todo') || 0,
      done: raw.get('done') || 0,
      chips
    };
  });
}

function rowHtml(r) {
  const chips = r.chips.length
    ? r.chips.map(c => {
        // 已知状态用主题色；后端新增/自定义状态不写 --c，样式里回落到中性色
        const col = BOARD_STATUS_ORDER.includes(c.key) ? ' style="--c:var(--st-' + esc(c.key) + ')"' : '';
        return '<span class="abchip"' + col + ' title="' + esc(c.label) + ' ' + c.count + '">' +
          '<i></i>' + esc(c.label) + ' <b>' + c.count + '</b></span>';
      }).join('')
    : '<span class="abchip none">暂无任务</span>';
  const proj = r.projects == null
    ? '<span class="abproj na" title="项目数读取失败"><b>—</b><span>项目</span></span>'
    : '<span class="abproj" title="该看板已注册项目数"><b>' + r.projects + '</b><span>项目</span></span>';
  const tip = '切换到看板 ' + r.name + '（' + r.slug + '）' +
    (r.total ? ' · 共 ' + r.total + ' 个任务' : ' · 暂无任务');
  return '<button type="button" class="abrow' + (r.current ? ' cur' : '') + '" data-slug="' + esc(r.slug) + '"' +
    (r.current ? ' aria-current="true"' : '') + ' title="' + esc(tip) + '">' +
    '<span class="abname"><b>' + esc(r.name) + '</b>' +
      '<span class="abslug">' + esc(r.slug) + '</span>' +
      (r.current ? '<span class="abtag">当前</span>' : '') + '</span>' +
    proj +
    '<span class="abchips">' + chips + '</span>' +
    '<span class="abgo" aria-hidden="true">›</span>' +
    '</button>';
}

// 三态：loading / error / ready（ready 且 rows 为空 → 空态文案）
export function allBoardsHtml(state) {
  const s = state || {};
  if (s.phase === 'loading') return '<div class="abstate">正在读取看板列表…</div>';
  if (s.phase === 'error') return '<div class="abstate bad">读取看板失败：' + esc(s.err || '未知错误') + '</div>';
  const rows = Array.isArray(s.rows) ? s.rows : [];
  if (!rows.length) return '<div class="abstate">还没有任何看板</div>';
  return '<div class="ablist">' + rows.map(rowHtml).join('') + '</div>';
}
