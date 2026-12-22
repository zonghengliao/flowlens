// Agent 架构视图的纯渲染 / 数据整形函数（无 DOM、无 Tauri 依赖，Node 单测直接跑）。
// 数据来自后端 agents_overview（只读）：每个 Agent 的团队 / 角色 / 是否在工作 /
// 当前任务 / 最近命令，以及全局命令流。

export const AGENT_TEAMS = [
  { key: 'dev', label: '开发团队', color: '#41606F', glyph: '⚙' },
  { key: 'stock', label: '股票团队', color: '#44705A', glyph: '◈' },
  { key: 'writing', label: '写作团队', color: '#6B5E80', glyph: '✎' },
  { key: 'other', label: '独立 / 辅助', color: '#8A7868', glyph: '✦' }
];

export const ROOT_COLOR = '#8C6D3F';

export function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function teamMeta(key) {
  return AGENT_TEAMS.find(t => t.key === key) || AGENT_TEAMS[AGENT_TEAMS.length - 1];
}

/** Agent → 颜色（root 金色，其余按团队色；未知归 other）。 */
export function agentColor(a) {
  if (!a) return AGENT_TEAMS[3].color;
  if (a.root) return ROOT_COLOR;
  return teamMeta(a.team).color;
}

/** 头像缩写：英文名取前两位大写，中文取首字。 */
export function agentInitial(name) {
  const n = String(name || '').trim();
  if (!n) return '?';
  if (/^[a-zA-Z]/.test(n)) return n.replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase();
  return n.slice(0, 1);
}

/** 团队编组：根节点 laoliu 单独放顶层，其余按 dev/stock/writing/other 归队；
 *  每队取 lead（lead=true）当总管，成员里工作中的排前面。空队（other 无成员时）不显示。 */
export function buildArchitecture(data) {
  const agents = (data && data.agents) || [];
  const root = agents.find(a => a.root) || null;
  const rest = agents.filter(a => !a.root);
  const known = new Set(AGENT_TEAMS.map(t => t.key));
  const teams = AGENT_TEAMS.map(t => {
    const list = rest.filter(a => (known.has(a.team) ? a.team === t.key : t.key === 'other'));
    const lead = list.find(a => a.lead) || null;
    const members = list
      .filter(a => a !== lead)
      .slice()
      .sort((a, b) => (Number(b.working) - Number(a.working)) || String(a.name).localeCompare(String(b.name)));
    return {
      ...t,
      lead,
      members,
      total: list.length,
      working: list.filter(a => a.working).length
    };
  }).filter(t => t.total > 0);
  return {
    root,
    teams,
    working: agents.filter(a => a.working).length,
    total: agents.length,
    commands: (data && data.commands) || []
  };
}

/** 持续时长的人话：刚刚 / N 秒 / N 分钟 / N 小时。 */
export function fmtElapsed(sec, nowSec) {
  const d = Math.max(0, Math.floor((nowSec || 0) - (sec || 0)));
  if (!sec) return '';
  if (d < 5) return '刚刚';
  if (d < 60) return d + ' 秒';
  if (d < 3600) return Math.floor(d / 60) + ' 分钟';
  if (d < 86400) return Math.floor(d / 3600) + ' 小时';
  return Math.floor(d / 86400) + ' 天';
}

/** 本地时区 HH:MM:SS（入参为 unix 秒）。 */
export function fmtClock(sec) {
  const d = new Date((sec || 0) * 1000);
  const p = n => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

/** 工具名 → 命令流里的前缀符号。 */
export function toolPrefix(tool) {
  switch (String(tool || '')) {
    case 'terminal': case 'bash': case 'shell': case 'run_command': case 'execute_code':
      return '$';
    case 'read_file': case 'view_file': return '▸';
    case 'write_file': case 'create_file': case 'patch': case 'edit_file': case 'str_replace':
      return '✎';
    case 'search_files': case 'grep': return '⌕';
    case 'web_search': case 'web_fetch': return '↗';
    default: return '▪';
  }
}

function eqHtml() {
  return '<span class="ag-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
}

function marqueeHtml(text, cls) {
  const t = escHtml(text || '等待下一条命令…');
  return '<div class="ag-marq ' + (cls || '') + '"><div class="ag-mq">' +
    '<span>' + t + '</span><span aria-hidden="true">' + t + '</span></div></div>';
}

/** 单个 Agent 卡片：空闲 = 紧凑一行；工作中 = 发光 + 任务 + 当前活动 + 滚动命令。 */
export function nodeHtml(a, opts) {
  const o = opts || {};
  if (!a) return '';
  const color = agentColor(a);
  const working = !!a.working;
  const cls = ['ag-node', working ? 'working' : 'idle'];
  if (a.lead) cls.push('lead');
  if (o.big) cls.push('big');
  if (a.root) cls.push('root');
  const tag = a.root ? '<i class="ag-chip rootchip">主协调</i>' : (a.lead ? '<i class="ag-chip leadchip">总管</i>' : '');
  let h = '<div class="' + cls.join(' ') + '" data-agent="' + escHtml(a.name) + '" style="--tc:' + color + '">' +
    '<div class="ag-ava"><span>' + escHtml(agentInitial(a.name)) + '</span></div>' +
    '<div class="ag-info">' +
      '<div class="ag-tl"><b class="ag-name" title="' + escHtml(a.name) + '">' + escHtml(a.name) + '</b>' + tag + '</div>' +
      '<div class="ag-role" title="' + escHtml(a.description || a.role) + '">' + escHtml(a.role || 'Agent') + '</div>';
  if (working) {
    const now = o.nowSec || Math.floor(Date.now() / 1000);
    const dur = a.startedAt ? fmtElapsed(a.startedAt, now) : '';
    const latest = (a.recent && a.recent.length) ? a.recent[a.recent.length - 1] : null;
    const cmdText = latest ? (toolPrefix(latest.tool) + ' ' + latest.text) : (a.activityDesc || '工作中…');
    h += '<div class="ag-state work"><i class="ag-dot"></i><span>工作中</span>' +
      (dur ? '<em>' + escHtml(dur) + '</em>' : '') + eqHtml() + '</div>' +
      '<div class="ag-task" title="' + escHtml(a.sessionTitle || '') + '"><span>▸</span>' + escHtml(a.sessionTitle || '执行会话') + '</div>' +
      (a.activityDesc ? '<div class="ag-act" title="' + escHtml(a.activityDesc) + '">' + escHtml(a.activityDesc) + '</div>' : '') +
      marqueeHtml(cmdText);
  } else {
    h += '<div class="ag-state idle"><i class="ag-dot"></i><span>待命</span></div>';
  }
  h += '</div></div>';
  return h;
}

/** 团队面板：队头（队名 / 人数 / 工作中数）+ 总管卡 + 成员列表。 */
export function teamHtml(t, nowSec) {
  let h = '<section class="ag-team' + (t.working ? ' hot' : '') + '" data-team="' + escHtml(t.key) + '" style="--tc:' + t.color + '">' +
    '<header class="ag-th"><span class="ag-glyph">' + t.glyph + '</span><b>' + escHtml(t.label) + '</b>' +
    '<span class="ag-tstat">' + (t.working ? '<i class="ag-live"></i><b>' + t.working + '</b> 工作中 · ' : '') + t.total + ' 人</span></header>';
  if (t.lead) h += '<div class="ag-lead">' + nodeHtml(t.lead, { nowSec }) + '</div>';
  h += '<div class="ag-members">' + t.members.map(a => nodeHtml(a, { nowSec })).join('') + '</div>';
  h += '</section>';
  return h;
}

/** 顶层根节点卡：laoliu（老六）主协调。 */
export function rootHtml(root, nowSec) {
  if (!root) return '';
  return '<div class="ag-top"><div class="ag-rootwrap">' +
    '<div class="ag-rootlabel">调度中枢 · 主助手</div>' +
    nodeHtml(root, { nowSec, big: true }) +
    '</div></div>';
}

/** 命令流单行。 */
export function feedLineHtml(c, color, isNew) {
  const col = color || AGENT_TEAMS[3].color;
  return '<div class="ag-fl' + (isNew ? ' new' : '') + '" data-agent="' + escHtml(c.agent) + '" data-id="' + escHtml(c.id) + '">' +
    '<span class="ag-ft">' + fmtClock(c.ts) + '</span>' +
    '<span class="ag-fa" style="--tc:' + col + '" title="' + escHtml(c.agent) + '">' + escHtml(c.agent) + '</span>' +
    '<span class="ag-fp" title="' + escHtml(c.tool) + '">' + toolPrefix(c.tool) + '</span>' +
    '<span class="ag-fx" title="' + escHtml(c.text) + '">' + escHtml(c.text) + '</span></div>';
}

/** 对比上一轮已知 id 集合，返回本轮新出现的命令（按原顺序）。 */
export function diffCommands(prevIds, commands) {
  const set = prevIds instanceof Set ? prevIds : new Set(prevIds || []);
  const added = [];
  for (const c of (commands || [])) if (!set.has(c.id)) added.push(c);
  return added;
}

/** 合并两批命令：按 id 去重，按 (ts, id) 升序，保留最新 limit 条。 */
export function mergeCommands(prev, incoming, limit) {
  const map = new Map();
  for (const c of (prev || [])) map.set(c.id, c);
  for (const c of (incoming || [])) map.set(c.id, c);
  const out = Array.from(map.values()).sort((a, b) => (a.ts - b.ts) || String(a.id).localeCompare(String(b.id)));
  const cap = limit || 300;
  return out.length > cap ? out.slice(out.length - cap) : out;
}

/** 命令流空态。 */
export function feedEmptyHtml() {
  return '<div class="ag-fempty">最近 30 分钟没有命令记录。<br>Agent 开始跑任务后，这里会滚动显示正在执行的命令。</div>';
}
