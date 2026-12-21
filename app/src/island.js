import './island.css';
import './live.css';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { liveGroupsHtml, esc } from './live-ui.js';
import { islandSummary, ringGeometry, trayTitle, RING_SMALL_R, RING_BIG_R } from './island-core.js';
import { stallPrefsGet, stallAutoGet, stallScanArgs } from './stall.js';

/* FlowLens 灵动岛：置顶悬浮小条 + 展开面板
 * · 胶囊：完成进度环（done/total）+ 执行中数量 + 当前执行任务标题 + 阻塞 / 报错小圆点
 * · 面板：顶部项目进度摘要 + 活动会话列表（live-ui.js，与主窗口侧栏同一套口径）
 * 数据源：list_live（活动会话，原有）+ get_flow（看板，跟随主窗口 fl.v1 里的当前看板 / 项目）
 */

const $ = s => document.querySelector(s);
const $wrap = $('#wrap'), $sum = $('#sum'), $body = $('#liveBody'), $pill = $('#pill');
const $alerts = $('#alerts');
const $ring = $('#ring'), $ringFill = $('#ringFill'), $prog = $('#prog');
const $phead = $('#progHead'), $ringBig = $('#ringBig'), $ringFillBig = $('#ringFillBig'), $phText = $('#phText');
const W_COLLAPSED = 348; // 含 14px 外边距（留给投影）
const W_EXPANDED = 408;

let expanded = false;
let active = false;
let data = null;        // list_live 返回（活动会话）
let flow = null;        // get_flow 返回（当前看板 / 项目）
let stall = null; /* stall_scan 报告（卡死雷达） */
let sel = null;         // { board, project } 当前跟随的看板 / 项目
let selFor = null;      // sel 按哪份 fl.v1 选择（board|project）解析来的；null = 尚未解析成功（下拍重试）
let polling = false;
let selfMove = false;
let lastSig = '';
let lastH = 0;
let pollTimer = 0;
let settleT = 0;

/* 位置记忆（FlowLens-54）：按显示器分开记 —— byDisplay[显示器 key] = { x, y, snap }，
   x/y 是相对该显示器工作区左上角的逻辑像素（Rust 返回）。顶层 x/y/snap/display 保留最近一次，
   兼容旧版单显示器格式（旧数据没有 byDisplay → 归到 '' 兜底键，首次落位后迁到真实显示器 key）。 */
function loadPos() {
  const empty = { byDisplay: {}, display: '', x: null, y: null, snap: true };
  try {
    const p = JSON.parse(localStorage.getItem('fl.island') || 'null');
    if (!p || typeof p !== 'object') return empty;
    const out = {
      byDisplay: {}, display: typeof p.display === 'string' ? p.display : '',
      x: p.x ?? null, y: p.y ?? null, snap: p.snap !== false,
    };
    if (p.byDisplay && typeof p.byDisplay === 'object') {
      for (const [k, v] of Object.entries(p.byDisplay)) {
        if (v && typeof v === 'object') out.byDisplay[k] = { x: v.x ?? null, y: v.y ?? null, snap: v.snap !== false };
      }
    } else if (p.snap === false && p.x != null && p.y != null) {
      out.byDisplay[''] = { x: p.x, y: p.y, snap: false }; // 旧格式：单个自由位置
    }
    return out;
  } catch (e) { return empty; }
}
let pos = loadPos();
let curDisplay = ''; // 已经落过位的显示器 key（首轮定位后才知道）
function savePos() {
  try { localStorage.setItem('fl.island', JSON.stringify(pos)); } catch (e) { /* ignore */ }
}
/* 当前显示器记住的位置：本屏记录优先，旧格式 '' 兜底 */
function memFor(d) {
  if (!d) return null;
  return pos.byDisplay[d] || pos.byDisplay[''] || null;
}
/* 记住 Rust 返回的摆放结果（按显示器分开存；旧 '' 兜底键迁走） */
function remember(r) {
  const d = (r && r.display) || curDisplay || '';
  const rec = { x: r ? r.x : null, y: r ? r.y : null, snap: r ? r.snap !== false : true };
  const by = { ...pos.byDisplay, [d]: rec };
  if (d && by['']) delete by[''];
  pos = { byDisplay: by, display: d, x: rec.x, y: rec.y, snap: rec.snap };
  if (d) curDisplay = d;
  savePos();
}

/* 主窗口的持久状态（fl.v1）：主题 + 当前看板 / 项目。灵动岛只读，不写。 */
function readState() {
  try {
    const s = JSON.parse(localStorage.getItem('fl.v1') || '{}');
    if (s && typeof s === 'object') return s;
  } catch (e) { /* ignore */ }
  return {};
}

function syncTheme() {
  const s = readState();
  document.documentElement.setAttribute('data-theme', s.theme === 'dark' ? 'dark' : 'light');
}

/* 解析要跟随的看板 / 项目：fl.v1 里的选择优先（与主窗口一致）；
   没有记录或已经失效时退回默认：dev 看板 → 第一个项目（与 main.js boot 的兜底一致） */
async function resolveSel(want) {
  try {
    const boards = await invoke('list_boards');
    const list = Array.isArray(boards) ? boards.filter(b => b && b.slug) : [];
    if (!list.length) return null;
    let board = want.board;
    if (!board || !list.some(b => b.slug === board)) {
      board = list.some(b => b.slug === 'dev') ? 'dev' : list[0].slug;
    }
    const projects = await invoke('list_projects', { board });
    const ps = Array.isArray(projects) ? projects.filter(p => p && (p.id || p.slug)) : [];
    if (!ps.length) return null;
    let project = want.project;
    if (!project || !ps.some(p => p.id === project)) project = ps[0].id || ps[0].slug;
    return { board, project };
  } catch (e) {
    return null;
  }
}

/* 把 DOM 自然高度 / 目标宽度交给 Rust 摆位（顶部居中吸附 or 记住的 x/y） */
async function applyLayout() {
  const W = expanded ? W_EXPANDED : W_COLLAPSED;
  document.documentElement.style.width = W + 'px';
  document.body.style.width = W + 'px';
  $wrap.classList.toggle('expanded', expanded);
  const h = Math.max(40, Math.ceil($wrap.getBoundingClientRect().height));
  selfMove = true;
  try {
    let r = null;
    if (!curDisplay) {
      // 还不知道在哪块屏：先原样摆一次（不移动窗口）拿到显示器 key
      r = await invoke('island_layout', { width: W, height: h, snap: false, x: null, y: null });
      const d = (r && r.display) || '';
      curDisplay = d;
      const m = memFor(d);
      if (m) {
        r = await invoke('island_layout', {
          width: W, height: h, snap: m.snap !== false,
          x: m.snap === false ? m.x : null, y: m.snap === false ? m.y : null,
        });
      } else {
        // 这块屏第一次来：默认吸顶居中（菜单栏 / 刘海下方）
        r = await invoke('island_layout', { width: W, height: h, snap: true, x: null, y: null });
      }
    } else {
      // 已知在哪块屏：按该屏记住的位置摆（宽度变了重算居中 / 夹回工作区）
      const m = memFor(curDisplay) || { snap: pos.snap, x: pos.x, y: pos.y };
      const sn = m.snap !== false;
      r = await invoke('island_layout', {
        width: W, height: h, snap: sn,
        x: sn ? null : m.x, y: sn ? null : m.y,
      });
    }
    if (r) { remember(r); lastH = h; }
  } catch (e) {
    /* 窗口还没显示时可能拿不到显示器，等真正显示后 setActive 会再摆一次 */
  }
  setTimeout(() => { selfMove = false; }, 420);
}

async function setExpanded(v) {
  if (expanded === v) return;
  expanded = v;
  await applyLayout();
  if (expanded) refresh();
  setTimeout(measureGrow, 60);
}
function measureGrow() {
  if (!expanded) return;
  const h = Math.max(40, Math.ceil($wrap.getBoundingClientRect().height));
  if (Math.abs(h - lastH) > 1) applyLayout();
}

/* SVG 环：0..100% → stroke-dasharray / stroke-dashoffset（圆头端点，0% 时藏起来免得露一个点） */
function paintRing(fill, host, pct, radius) {
  const g = ringGeometry(pct, radius);
  fill.setAttribute('stroke-dasharray', g.c.toFixed(2));
  fill.setAttribute('stroke-dashoffset', g.offset.toFixed(2));
  fill.style.opacity = pct > 0 ? '' : '0';
  host.classList.toggle('full', pct >= 100);
}

/* 胶囊：进度环 + 「3/7」 + 当前执行任务标题 + 执行中数量 + 阻塞 / 报错小圆点 */
function renderPill(s) {
  $ring.hidden = !s.hasFlow;
  $prog.hidden = !s.hasFlow;
  if (s.hasFlow) {
    const pctTxt = Math.round(s.pct);
    paintRing($ringFill, $ring, s.pct, RING_SMALL_R);
    $ring.setAttribute('title', '完成 ' + s.done + ' / 总 ' + s.total + '（' + pctTxt + '%）');
    $prog.innerHTML = '<b>' + s.done + '</b><span class="of">/' + s.total + '</span>';
    $prog.setAttribute('title', '完成 ' + s.done + ' 个 / 共 ' + s.total + ' 个（' + pctTxt + '%）');
  }
  const parts = [];
  if (s.hasFlow && s.running > 0) {
    parts.push('<span class="cnt" title="看板里 ' + s.running + ' 个任务执行中"><i class="ld run pulse"></i><b>' + s.running + '</b><span class="run-t">执行中</span></span>');
  } else if (s.runningLive > 0) {
    // 看板没取到、或看板里没有 running 任务时，退回活动会话口径（灵动岛原有显示）
    parts.push('<span class="cnt" title="' + s.runningLive + ' 个活动会话运行中"><i class="ld run pulse"></i><b>' + s.runningLive + '</b><span class="run-t">运行中</span></span>');
  }
  if (s.blocked > 0) parts.push('<span class="cnt blk" title="' + s.blocked + ' 个任务阻塞，等人工处理"><i class="bd"></i><b>' + s.blocked + '</b></span>');
  if (s.stuck > 0) parts.push('<span class="cnt stk" title="' + s.stuck + ' 个任务疑似卡死 / 孤儿 run（卡死雷达）"><span class="warn-ic">⏱</span><b>' + s.stuck + '</b></span>');
  if (s.err > 0) parts.push('<span class="cnt errc" title="' + s.err + ' 个活动会话报错"><span class="bang">!</span><b>' + s.err + '</b></span>');
  let head;
  if (s.alert) {
    // 优先显示卡死 / 阻塞项（FlowLens-54）：第一项告警顶掉「当前执行」标题
    const a = s.alert;
    const ic = a.kind === 'stuck' ? '⏱' : '⛔';
    const lb = a.kind === 'stuck' ? '卡死' : '阻塞';
    const tip = lb + '优先：' + (a.title || a.id) + (a.detail ? '（' + a.detail + '）' : '') + ' · 展开后点击直达主窗';
    head = '<span class="alert-t ' + (a.kind === 'stuck' ? 'stk' : 'blk') + '" title="' + esc(tip) + '">'
      + ic + ' ' + lb + ' · ' + esc(a.title || a.id) + '</span>';
  } else if (s.curTitle) {
    head = '<span class="cur-t" title="当前执行：' + esc(s.curTitle) + '">' + esc(s.curTitle) + '</span>';
  } else if (!parts.length) {
    head = '<span class="idle-t"><i class="ld idle"></i>' + (s.hasFlow ? '空闲 · 无执行中任务' : '空闲 · 无运行中会话') + '</span>';
  } else {
    head = '<span class="cur-t"></span>'; // 占位：把计数推到右侧，紧挨展开箭头
  }
  $sum.innerHTML = head + parts.join('');
}

/* 展开面板顶部：大环 + 「3 完成 / 7 总 · 43%」+ 执行中 / 阻塞 / 僵尸 / 报错 / 会话摘要 */
function renderPhead(s) {
  $phead.hidden = !s.hasFlow;
  if (!s.hasFlow) return;
  paintRing($ringFillBig, $ringBig, s.pct, RING_BIG_R);
  const bits = [];
  if (s.running > 0) bits.push('<span class="run">执行中 ' + s.running + '</span>');
  if (s.blocked > 0) bits.push('<span class="warn">阻塞 ' + s.blocked + '</span>');
  if (s.zombie > 0) bits.push('<span class="warn">僵尸认领 ' + s.zombie + '</span>');
  if (s.err > 0) bits.push('<span class="warn">报错会话 ' + s.err + '</span>');
  if (s.stuck > 0) bits.push('<span class="warn">疑似卡死 ' + s.stuck + '</span>');
  if (s.slow > 0) bits.push('<span class="warn">偏慢 ' + s.slow + '</span>');
  if (s.runningLive > 0) bits.push('<span>活动会话 ' + s.runningLive + '</span>');
  if (!bits.length) bits.push('<span>空闲 · 无执行中任务</span>');
  $phText.innerHTML =
    '<div class="phead-l1"><b>' + s.done + '</b> 完成 <span class="of">/ ' + s.total + ' 总</span><span class="pct">' + Math.round(s.pct) + '%</span></div>' +
    '<div class="phead-l2">' + bits.join('<i class="dsep">·</i>') + '</div>';
}

/* 托盘标题跟随看板里执行中数量（同口径，`▶ N` / 空串）；失败静默 */
function syncTrayTitle() {
  try { invoke('set_tray_title', { text: trayTitle(flow) }).catch(() => {}); } catch (e) { /* ignore */ }
}

/* 面板告警区（FlowLens-54）：卡死 / 阻塞优先列前 5 项，点条目 → 主窗定位并打开抽屉 */
function renderAlerts(s) {
  if (!$alerts) return;
  const all = Array.isArray(s.alerts) ? s.alerts : [];
  const list = all.slice(0, 5);
  if (!list.length) { $alerts.hidden = true; $alerts.innerHTML = ''; return; }
  $alerts.hidden = false;
  $alerts.innerHTML = '<div class="al-hd">需要处理<em>' + (all.length > 5 ? '前 5 / 共 ' + all.length + ' 项' : all.length + ' 项') + '</em></div>'
    + list.map(a => '<button class="alit ' + (a.kind === 'stuck' ? 'stk' : 'blk') + '" data-id="' + esc(a.id) + '" title="点击直达主窗抽屉">'
      + '<span class="al-ic">' + (a.kind === 'stuck' ? '⏱' : '⛔') + '</span>'
      + '<span class="al-t">' + esc(a.title || a.id) + '</span>'
      + '<span class="al-d">' + esc(a.detail || '') + '</span>'
      + '<span class="al-go">↗</span></button>').join('');
}

/* 点击告警项 → 主窗定位该任务并打开抽屉（后端隐藏岛、显示主窗并发 fl:locate） */
async function openTask(id) {
  if (!id) return;
  try { localStorage.setItem('fl.mode', 'window'); } catch (e) { /* ignore */ }
  setActive(false);
  try {
    await invoke('island_open_task', { id: String(id) });
  } catch (e) {
    try { await invoke('set_mode', { mode: 'window' }); } catch (e2) { /* ignore */ }
  }
}

function render(s) {
  s = s || islandSummary(flow, data, stall);
  renderPill(s);
  renderPhead(s);
  renderAlerts(s);
  syncTrayTitle();
  $body.innerHTML = liveGroupsHtml(data || { running: [], errors: [] }, { showEmptyErr: true });
  if (expanded) setTimeout(measureGrow, 0);
}

/* 帧签名：摘要数字 / 标题 / 会话列表任一变化才重绘（不用把整份 flow 序列化，太大） */
function sigOf(s) {
  return [
    s.hasFlow, s.done, s.total, s.running, s.runningLive, s.blocked, s.zombie, s.err, s.stuck, s.slow,
    s.curTitle, s.curId, JSON.stringify(data || {}),
    (s.alerts || []).length, (s.alerts || []).slice(0, 6).map(a => a.kind + ':' + a.id + ':' + a.detail).join(',')
  ].join('|');
}

async function refresh() {
  if (!active || polling) return;
  polling = true;
  try {
    // 主窗口切了看板 / 项目 → 跟随重解析；旧 flow 立刻作废，等新数据回来
    const st = readState();
    const want = { board: st.board || '', project: st.project || '' };
    const wantKey = want.board + '|' + want.project;
    if (selFor !== wantKey) {
      const got = await resolveSel(want);
      sel = got;
      selFor = got ? wantKey : null;
      flow = null;
    }
    const [liveRes, flowRes] = await Promise.all([
      invoke('list_live').catch(() => undefined),
      sel ? invoke('get_flow', { board: sel.board, project: sel.project }).catch(() => undefined)
          : Promise.resolve(undefined),
    ]);
    if (liveRes != null) data = liveRes;
    if (flowRes != null) flow = flowRes;
    /* 卡死雷达（FlowLens-51）：灵动岛胶囊显示卡死数；远程模式不扫（main 窗口会写 fl.remote），失败保留上一帧 */
    if (sel && localStorage.getItem('fl.remote') !== '1') {
      const P = stallPrefsGet();
      try { stall = await invoke('stall_scan', stallScanArgs(sel.board, P, stallAutoGet())).catch(() => stall); }
      catch (e) { /* 保留上一帧 */ }
    } else if (sel) { stall = null; }
    const s = islandSummary(flow, data, stall);
    const sig = sigOf(s);
    if (sig !== lastSig) { lastSig = sig; render(s); }
  } catch (e) {
    /* 保留上一帧 */
  } finally {
    polling = false;
  }
}

function setActive(v) {
  if (active === v) return;
  active = v;
  if (v) {
    syncTheme();
    applyLayout();
    refresh();
  } else {
    expanded = false;
    $wrap.classList.remove('expanded');
  }
}

/* 拖完停稳 → Rust 判断是否吸附顶部居中（避开刘海）/ 夹回工作区 */
async function settle() {
  if (selfMove) return;
  selfMove = true;
  try {
    const r = await invoke('island_after_move');
    if (r) remember(r);
  } catch (e) { /* ignore */ }
  setTimeout(() => { selfMove = false; }, 420);
}

function wire() {
  $('#chevBtn').addEventListener('click', e => { e.stopPropagation(); setExpanded(!expanded); });
  $('#winBtn').addEventListener('click', async () => {
    localStorage.setItem('fl.mode', 'window');
    setActive(false);
    try { await invoke('set_mode', { mode: 'window' }); } catch (e) { /* ignore */ }
  });
  $('#quitBtn').addEventListener('click', () => invoke('quit_app'));
  if ($alerts) $alerts.addEventListener('click', e => {
    const b = e.target && e.target.closest ? e.target.closest('.alit') : null;
    if (!b) return;
    e.stopPropagation();
    openTask(b.getAttribute('data-id'));
  });

  window.addEventListener('storage', e => {
    if (e.key === 'fl.mode') setActive(e.newValue === 'island');
    else if (e.key === 'fl.v1') { syncTheme(); refresh(); } // 主题 / 当前看板项目都在这份状态里
  });
  window.addEventListener('blur', () => { if (expanded) setExpanded(false); });
  window.addEventListener('focus', refresh);

  getCurrentWindow().onMoved(() => {
    clearTimeout(settleT);
    settleT = setTimeout(settle, 300);
  }).catch(e => console.warn('onMoved unavailable', e));
}

async function boot() {
  syncTheme();
  wire();
  let vis = false;
  try { vis = await invoke('island_visible'); } catch (e) { /* ignore */ }
  active = vis || localStorage.getItem('fl.mode') === 'island';
  if (vis) { try { localStorage.setItem('fl.mode', 'island'); } catch (e) { /* ignore */ } }
  await applyLayout();
  pollTimer = setInterval(refresh, 1500);
  if (active) refresh();
  window.__island = {
    get data() { return data; }, get flow() { return flow; }, get sel() { return sel; },
    get summary() { return islandSummary(flow, data); },
    get pos() { return pos; }, get expanded() { return expanded; }, get display() { return curDisplay; },
    setExpanded, applyLayout, refresh, openTask
  };
}
boot();
