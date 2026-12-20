import './styles.css';
import './live.css';
import { startConstellation } from './stars.js';
import { invoke } from '@tauri-apps/api/core';
import { liveCounts, liveGroupsHtml } from './live-ui.js';
import { exportDiagram } from './export.js';

/* ---------- tiny dom helpers ---------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CHEV = '<svg class="chev" width="9" height="9" viewBox="0 0 10 10"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const isTauri = !!window.__TAURI_INTERNALS__;
const IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent || '');

const STATUS = {
  triage: ['待分诊', '◇'], todo: ['待办', '○'], scheduled: ['已排期', '◔'], ready: ['就绪', '▶'],
  running: ['执行中', '●'], blocked: ['阻塞', '⊘'], review: ['待审', '◎'], done: ['已完成', '✓'], archived: ['已归档', '⊟']
};

/* ---------- state ---------- */
let D = null, NM = new Map(), ACT = null;
let boards = [], projects = [];
let rev = null, lastSyncAt = 0;
const st = {
  board: null, project: null, hidden: new Set(['archived']), q: '', selected: null, collapseDone: true, expandedRuns: new Set(),
  tab: 'overview', k: 1, tx: 0, ty: 0, theme: 'light', mode: 'window'
};
let LIVE = null, liveSig = '', livePolling = false;
let L = { w: 0, h: 0, pos: {}, mode: 'chain' };
const els = new Map();
const edgeEls = new Map();
let menuEl = null;

const nowS = () => Date.now() / 1000;

/* ---------- format helpers ---------- */
function fmtDur(sec) {
  if (sec == null || !isFinite(sec)) return '';
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return sec + 's';
  if (sec < 3600) return Math.round(sec / 60) + 'm';
  if (sec < 86400) { const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return m ? h + 'h ' + m + 'm' : h + 'h'; }
  return (sec / 86400).toFixed(1) + 'd';
}
function fmtClock(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = n => String(n).padStart(2, '0');
  return p(h) + ':' + p(m) + ':' + p(s);
}
function rel(ts) {
  if (!ts) return '';
  const d = nowS() - ts;
  if (d < 60) return '刚刚';
  if (d < 3600) return Math.round(d / 60) + ' 分钟前';
  if (d < 86400) return Math.round(d / 3600) + ' 小时前';
  return Math.round(d / 86400) + ' 天前';
}
function abs(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000), p = n => String(n).padStart(2, '0');
  return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function itemDur(s) {
  if (s == null) return '';
  return s < 60 ? s.toFixed(1) + 's' : fmtDur(s);
}
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 3200);
}
function statusLabel(n) {
  if (n.orphan) return '异常运行中';
  return STATUS[n.status] ? STATUS[n.status][0] : n.status;
}

/* ---------- persistence ---------- */
function saveState() {
  try {
    localStorage.setItem('fl.v1', JSON.stringify({ board: st.board, project: st.project, theme: st.theme, hidden: Array.from(st.hidden), collapseDone: st.collapseDone }));
  } catch (e) { /* ignore */ }
}
function loadState() {
  try { return JSON.parse(localStorage.getItem('fl.v1') || '{}'); } catch (e) { return {}; }
}

/* ---------- theme ---------- */
function setTheme(t) {
  st.theme = t;
  document.documentElement.dataset.theme = t;
  $('#themeBtn').textContent = t === 'light' ? '☾' : '☀';
}

/* ---------- top bar ---------- */
function buildTop() {
  const p = D.project;
  $('#crumb').innerHTML =
    '<button class="sel" id="boardBtn" title="切换看板"><span class="k">看板</span><b>' + esc(D.board) + '</b>' + CHEV + '</button>' +
    '<span class="slash">/</span>' +
    '<button class="sel" id="projectBtn" title="切换项目"><span class="proj-dot"></span><b>' + esc(p.name) + '</b>' + CHEV + '</button>';
  $('#boardBtn').addEventListener('click', e => { e.stopPropagation(); openBoardMenu($('#boardBtn')); });
  $('#projectBtn').addEventListener('click', e => { e.stopPropagation(); openProjectMenu($('#projectBtn')); });

  const c = D.counts;
  const total = c.total - (c.archived || 0);
  const done = c.done || 0, running = c.running || 0;
  const pct = v => (total ? (v / total * 100) : 0).toFixed(1) + '%';
  const segs = ['done', 'running', 'blocked', 'review', 'todo'].filter(k => c[k]).map(k => '<i class="' + k + '" style="width:' + pct(c[k]) + '"></i>').join('');
  $('#overview').innerHTML =
    '<div class="obar" title="项目进度（不含归档）">' + segs + '</div>' +
    '<span class="otext"><b>' + done + '</b> / ' + total + ' 已完成</span>' +
    (running ? '<span class="runpill"><i></i>' + running + ' 执行中</span>' : '');
}

/* ---------- dropdown menus ---------- */
function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
function openMenu(anchor, title, items, onPick) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = '<div class="mhead">' + esc(title) + '</div>' + items.map((it, i) =>
    '<button data-i="' + i + '" class="' + (it.on ? 'on' : '') + '">' + it.html + '</button>').join('');
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 360)) + 'px';
  m.style.top = (r.bottom + 6) + 'px';
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const it = items[+b.dataset.i];
    closeMenu();
    onPick(it);
  });
  menuEl = m;
}
document.addEventListener('pointerdown', e => {
  if (menuEl && !menuEl.contains(e.target) && !e.target.closest('.sel')) closeMenu();
});
window.addEventListener('resize', closeMenu);

function boardTotal(b) { return b.statuses.reduce((a, s) => a + s.count, 0); }
function openBoardMenu(anchor) {
  openMenu(anchor, '切换看板', boards.map(b => ({
    html: '<b>' + esc(b.slug) + '</b><span class="cnt">' + boardTotal(b) + ' 任务</span>',
    on: b.slug === st.board, slug: b.slug
  })), it => { if (it.slug !== st.board) switchBoard(it.slug); });
}
function openProjectMenu(anchor) {
  const list = projects.length ? projects : [];
  if (!list.length) { toast('这个看板下没有注册项目'); return; }
  openMenu(anchor, '切换项目', list.map(p => ({
    html: '<b>' + esc(p.name) + '</b><span class="sub">' + esc(p.slug) + '</span>',
    on: p.id === st.project, id: p.id
  })), it => { if (it.id !== st.project) switchProject(it.id); });
}

/* ---------- chips ---------- */
function buildChips() {
  const order = ['done', 'running', 'review', 'blocked', 'scheduled', 'ready', 'todo', 'triage', 'archived'];
  const c = D.counts;
  const present = order.filter(k => c[k]);
  $('#chips').innerHTML = present.map(k => {
    const on = !st.hidden.has(k);
    const col = 'var(--st-' + k + ')';
    return '<button class="chip' + (on ? ' on' : '') + '" data-st="' + k + '" style="--c:' + col + '"><i class="cd"></i>' + STATUS[k][0] + ' <b>' + c[k] + '</b></button>';
  }).join('');
  $$('#chips .chip').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.st;
    if (st.hidden.has(k)) st.hidden.delete(k); else st.hidden.add(k);
    b.classList.toggle('on', !st.hidden.has(k));
    saveState();
    relayout(true);
  }));
  const cc = $('#collapseChip');
  if (cc) cc.addEventListener('click', () => {
    if (st.expandedRuns.size) st.expandedRuns.clear();
    else st.collapseDone = !st.collapseDone;
    saveState(); relayout(true);
  });
}

/* ---------- node DOM ---------- */
function liveRow() {
  if (!ACT || !ACT.session || ACT.session.ended) return '';
  const since = ACT.session.lastActivityAt;
  const desc = (ACT.session.lastActivityDesc || '').toLowerCase();
  const text = desc.indexOf('receiving') >= 0 ? '模型响应生成中…' : (desc.indexOf('tool') >= 0 ? '正在执行工具…' : '等待模型响应…');
  return '<div class="fi running live"><span class="ic"><span class="spin"></span></span><span class="tx">' + esc(text) + '</span><span class="dur" data-live="' + since + '">' + fmtClock(nowS() - since) + '</span></div>';
}
function fiRow(it) {
  if (it.kind === 'note') {
    return '<div class="fi note"><span class="ic">❝</span><span class="tx">' + esc(it.text) + '</span></div>';
  }
  const ic = it.status === 'ok' ? '✓' : (it.status === 'failed' ? '✕' : '<span class="spin"></span>');
  let extra = '';
  if (it.tool === 'patch' && it.info && (it.info.added || it.info.removed)) {
    extra = '<span class="add">+' + it.info.added + '</span><span class="rem">−' + it.info.removed + '</span>';
  }
  const mono = it.kind === 'tool' ? ' mono' : '';
  return '<div class="fi ' + it.status + '"><span class="ic">' + ic + '</span><span class="tx' + mono + '">' + esc(it.summary || it.tool) + '</span>' + extra +
    (it.dur != null ? '<span class="dur">' + itemDur(it.dur) + '</span>' : '') + '</div>';
}
function nodeHTML(n) {
  const lbl = statusLabel(n);
  const run = n.status === 'running' && !n.orphan;
  let dur = '';
  if (run && n.startedAt) dur = fmtClock(nowS() - n.startedAt);
  else if (n.startedAt && n.completedAt) dur = fmtDur(n.completedAt - n.startedAt);

  let meta = '<span class="who">' + esc(n.assignee || '—') + '</span><span>·</span><span>' + (n.runCount ? ('run #' + n.runCount) : '未运行') + '</span>';
  if (n.failures) meta += '<span class="fail" title="失败 / 回收的 run 次数">⚠ ' + n.failures + '</span>';
  if (n.boundary) meta += '<span class="bdg">项目外</span>';

  let feed = '', more = '';
  if (run && ACT && ACT.taskId === n.id) {
    const tail = ACT.items.slice(-5);
    feed = '<div class="feed">' + tail.map(fiRow).join('') + liveRow() + '</div>';
    more = '<div class="nmore"><span>共 ' + ACT.total + ' 条执行记录</span><b>查看全部 →</b></div>';
  }
  return '<div class="nh"><span class="pill"><i class="pdot"></i>' + esc(lbl) + '</span><span class="nid">' + esc(n.id) + '</span>' +
    (dur ? '<span class="ndur" data-since="' + (run ? n.startedAt : '') + '" data-until="' + (run ? '' : (n.completedAt || '')) + '">' + dur + '</span>' : '') + '</div>' +
    '<div class="ntitle">' + esc(n.title) + '</div>' +
    '<div class="nmeta">' + meta + '</div>' + feed + more;
}
function buildNodes() {
  const layer = $('#nodes');
  layer.innerHTML = '';
  els.clear();
  for (const n of D.nodes) {
    const el = document.createElement('article');
    el.className = 'node st-' + n.status + (n.boundary ? ' boundary' : '') + (n.status === 'running' ? ' running' : '') + (n.orphan ? ' orphan' : '');
    el.dataset.id = n.id;
    el.innerHTML = nodeHTML(n);
    el.addEventListener('click', ev => { ev.stopPropagation(); selectNode(n.id); });
    layer.appendChild(el);
    els.set(n.id, el);
  }
}

/* ---------- layout ---------- */
function topoLayers(ids, es) {
  const deg = {}, layer = {}, adj = {};
  ids.forEach(i => { deg[i] = 0; });
  es.forEach(e => { if (deg[e.target] != null && deg[e.source] != null) { deg[e.target]++; (adj[e.source] = adj[e.source] || []).push(e.target); } });
  const q = ids.filter(i => deg[i] === 0);
  q.forEach(i => layer[i] = 0);
  const queue = q.slice();
  while (queue.length) {
    const u = queue.shift();
    for (const v of (adj[u] || [])) {
      layer[v] = Math.max(layer[v] == null ? 0 : layer[v], (layer[u] || 0) + 1);
      if (--deg[v] === 0) queue.push(v);
    }
  }
  ids.forEach(i => { if (layer[i] == null) layer[i] = 0; });
  return layer;
}
function computeLayout(vis, es) {
  const PER = 6, GX = 26, GY = 56, PX = 46, PY = 40;
  const layer = topoLayers(vis.map(n => n.id), es);
  const groups = new Map();
  vis.forEach(n => { const k = layer[n.id]; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); });
  const keys = Array.from(groups.keys()).sort((a, b) => a - b);
  const chain = keys.every(k => groups.get(k).length === 1);
  const pos = {};
  let W = 0, H = 0;

  if (chain) {
    const seq = keys.map(k => groups.get(k)[0]);
    const rows = [];
    for (let i = 0; i < seq.length; i += PER) rows.push(seq.slice(i, i + PER));
    const colW = Array(PER).fill(0);
    rows.forEach((row, ri) => {
      const odd = ri % 2 === 1, start = odd ? PER - row.length : 0;
      row.forEach((n, ci) => {
        const col = odd ? start + (row.length - 1 - ci) : ci;
        colW[col] = Math.max(colW[col], n._w);
      });
    });
    const colX = []; let x = PX;
    for (let c = 0; c < PER; c++) { colX[c] = x; x += colW[c] + GX; }
    W = x - GX + PX;
    let y = PY;
    rows.forEach((row, ri) => {
      const odd = ri % 2 === 1, start = odd ? PER - row.length : 0;
      const rowH = Math.max.apply(null, row.map(n => n._h));
      row.forEach((n, ci) => {
        const col = odd ? start + (row.length - 1 - ci) : ci;
        pos[n.id] = { x: colX[col], y: y, w: n._w, h: n._h, row: ri, dir: odd ? -1 : 1 };
      });
      y += rowH + GY;
    });
    H = y - GY + PY;
    return { w: W, h: H, pos: pos, mode: 'chain' };
  }

  // generic layered (top -> down)
  const GX2 = 30, GY2 = 64;
  let y = PY;
  keys.forEach(k => {
    const row = groups.get(k);
    const rowH = Math.max.apply(null, row.map(n => n._h));
    let x = PX;
    row.forEach(n => { pos[n.id] = { x: x, y: y, w: n._w, h: n._h, row: k, dir: 1 }; x += n._w + GX2; });
    W = Math.max(W, x - GX2 + PX);
    y += rowH + GY2;
  });
  H = y - GY2 + PY;
  return { w: W, h: H, pos: pos, mode: 'layered' };
}
function edgeD(s, d, mode) {
  if (mode === 'chain' && s.row === d.row && s.dir === d.dir) {
    if (s.dir === 1) {
      const x1 = s.x + s.w, y1 = s.y + s.h / 2, x2 = d.x, y2 = d.y + d.h / 2, dx = Math.max(14, (x2 - x1) * 0.5);
      return { d: 'M' + x1 + ',' + y1 + ' C' + (x1 + dx) + ',' + y1 + ' ' + (x2 - dx) + ',' + y2 + ' ' + x2 + ',' + y2, wrap: false };
    }
    const x1 = s.x, y1 = s.y + s.h / 2, x2 = d.x + d.w, y2 = d.y + d.h / 2, dx = Math.max(14, (x1 - x2) * 0.5);
    return { d: 'M' + x1 + ',' + y1 + ' C' + (x1 - dx) + ',' + y1 + ' ' + (x2 + dx) + ',' + y2 + ' ' + x2 + ',' + y2, wrap: false };
  }
  const x1 = s.x + s.w / 2, y1 = s.y + s.h, x2 = d.x + d.w / 2, y2 = d.y;
  const dy = Math.max(18, (y2 - y1) * 0.5);
  return { d: 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + (y1 + dy) + ' ' + x2 + ',' + (y2 - dy) + ' ' + x2 + ',' + y2, wrap: true };
}
function drawEdges(es) {
  const svg = $('#edges');
  svg.setAttribute('width', L.w); svg.setAttribute('height', L.h);
  svg.setAttribute('viewBox', '0 0 ' + L.w + ' ' + L.h);
  let html = '<defs>' +
    '<marker id="m-base" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8"/></marker>' +
    '<marker id="m-active" class="m-active" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8"/></marker>' +
    '<marker id="m-muted" class="m-muted" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8"/></marker>' +
    '</defs>';
  for (const e of es) {
    const s = L.pos[e.source], d = L.pos[e.target];
    if (!s || !d) continue;
    const tn = NM.get(e.target) || (e.target.startsWith('agg:') ? { status: 'done' } : null);
    if (!tn) continue;
    let cls = 'edge', m = 'm-base';
    if (tn.status === 'running' && !tn.orphan) { cls += ' active'; m = 'm-active'; }
    else if (['todo', 'scheduled', 'triage', 'archived'].indexOf(tn.status) >= 0) { cls += ' muted'; m = 'm-muted'; }
    else if (tn.status === 'done') { cls += ' done'; }
    if (e.boundary) { cls += ' bdry'; m = tn.status === 'done' ? 'm-muted' : m; }
    const g = edgeD(s, d, L.mode);
    html += '<path class="' + cls + '" d="' + g.d + '" marker-end="url(#' + m + ')" data-src="' + e.source + '" data-tgt="' + e.target + '"/>';
  }
  svg.innerHTML = html;
  edgeEls.clear();
  $$('#edges path').forEach(p => edgeEls.set(p.dataset.src + '>' + p.dataset.tgt, p));
}
/* ---------- 折叠已完成区段（仅线性链） ---------- */
// 线性链判定 + 连续 done 区段 → 聚合节点；点击聚合节点展开该段（st.expandedRuns）。
function collapseChain(vis, es) {
  if (!st.collapseDone || vis.length < 3 || es.length !== vis.length - 1) return null;
  const out = new Map(), inn = new Map();
  for (const e of es) {
    if (out.has(e.source) || inn.has(e.target)) return null;
    out.set(e.source, e.target); inn.set(e.target, e.source);
  }
  const head = vis.find(n => !inn.has(n.id));
  if (!head) return null;
  const order = []; let cur = head;
  while (cur) { order.push(cur); cur = out.has(cur.id) ? vis.find(n => n.id === out.get(cur.id)) : null; }
  if (order.length !== vis.length) return null;
  const items = [];
  let collapsed = 0;
  for (let i = 0; i < order.length;) {
    const n = order[i];
    if (n.status === 'done' && !n.boundary && !st.expandedRuns.has(n.id)) {
      let j = i;
      while (j < order.length && order[j].status === 'done' && !order[j].boundary && !st.expandedRuns.has(order[j].id)) j++;
      if (j - i >= 2) {
        const seg = order.slice(i, j);
        const first = seg[0].id, last = seg[seg.length - 1];
        items.push({
          agg: true, id: 'agg:' + first, firstId: first, count: seg.length,
          status: 'done', title: '✓ ' + seg.length + ' 张已完成', assignee: '',
          runCount: 0, failures: 0, boundary: false, orphan: false,
          startedAt: seg[0].startedAt, completedAt: last.completedAt, _agg: true,
          _aggIds: seg.map(x => x.id)
        });
        collapsed += seg.length; i = j; continue;
      }
    }
    items.push(n); i++;
  }
  if (!items.some(x => x.agg)) return null;
  const nes = [];
  for (let k = 1; k < items.length; k++) nes.push({ source: items[k - 1].id, target: items[k].id, _chain: true });
  return { nodes: items, edges: nes, collapsed: collapsed };
}
function aggHTML(n) {
  return '<div class="nh"><span class="pill"><i class="pdot"></i>已完成</span><span class="nid">+' + n.count + '</span></div>' +
    '<div class="ntitle">' + esc(n.title) + '</div><div class="nmeta"><span>点击展开这 ' + n.count + ' 个任务</span></div>';
}
function relayout(refit) {
  if (!D) return;
  const vis = D.nodes.filter(n => !st.hidden.has(n.status));
  const ids = new Set(vis.map(n => n.id));
  let es = D.edges.filter(e => ids.has(e.source) && ids.has(e.target));
  const col = collapseChain(vis, es);
  const rvis = col ? col.nodes : vis;
  if (col) es = col.edges;
  const rids = new Set(rvis.map(n => n.id));
  for (const [id, el] of Array.from(els)) {
    if (!rids.has(id)) { if (id.startsWith('agg:')) { el.remove(); els.delete(id); } else el.style.display = 'none'; }
  }
  for (const n of rvis) {
    let el = els.get(n.id);
    if (!el && n.agg) {
      el = document.createElement('article');
      el.className = 'node st-done agg';
      el.dataset.id = n.id;
      el.innerHTML = aggHTML(n);
      el.title = '展开 ' + n.count + ' 个已完成任务';
      const expand = ev => { ev.stopPropagation(); st.expandedRuns.add(n.firstId); relayout(true); };
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', '展开 ' + n.count + ' 个已完成任务');
      el.addEventListener('click', expand);
      el.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); expand(ev); } });
      $('#nodes').appendChild(el);
      els.set(n.id, el);
    }
    if (!el) continue;
    el.style.display = '';
    n._w = el.offsetWidth; n._h = el.offsetHeight;
  }
  L = computeLayout(rvis, es);
  L.vis = rvis; L.visEdges = es; L.collapsed = col ? col.collapsed : 0;
  for (const n of rvis) { const p = L.pos[n.id], el = els.get(n.id); if (!p || !el) continue; el.style.left = p.x + 'px'; el.style.top = p.y + 'px'; }
  // drawEdges 依赖 NM 查状态；聚合节点的状态也是 done
  drawEdges(es);
  updateCollapseChip();
  if (refit !== false) fit();
  if (st.selected) hotEdges(st.selected);
}
function updateCollapseChip() {
  const el = $('#collapseChip');
  if (!el) return;
  const exp = st.expandedRuns.size;
  if (!st.collapseDone) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = exp ? ('↺ 重新折叠已完成 (' + exp + ')') : ('✓ 已折叠 ' + ((L && L.collapsed) || 0) + ' 张已完成');
  el.title = exp ? '把展开的已完成区段重新折叠' : '连续已完成任务已折叠为聚合节点，点击聚合节点可展开';
}

/* ---------- view ---------- */
function applyView() {
  const vp = $('#viewport');
  vp.style.transform = 'translate(' + st.tx + 'px,' + st.ty + 'px) scale(' + st.k + ')';
  const c = $('#canvas');
  c.style.backgroundSize = (22 * st.k) + 'px ' + (22 * st.k) + 'px';
  c.style.backgroundPosition = st.tx + 'px ' + st.ty + 'px';
  $('#zoomPct').textContent = Math.round(st.k * 100) + '%';
}
function fit() {
  const c = $('#canvas'), cw = c.clientWidth, ch = c.clientHeight, pad = 26, off = livePad();
  const aw = Math.max(320, cw - off);
  if (!L.w || !L.h) return;
  const k = Math.min((aw - pad * 2) / L.w, (ch - pad * 2) / L.h, 1.05);
  st.k = Math.max(0.3, k);
  st.tx = off + (aw - L.w * st.k) / 2;
  st.ty = (ch - L.h * st.k) / 2;
  applyView();
}
function centerOn(n, targetK) {
  const p = L.pos[n.id]; if (!p) return;
  const c = $('#canvas'), off = livePad();
  if (targetK) st.k = targetK;
  st.tx = off + (c.clientWidth - off) / 2 - (p.x + p.w / 2) * st.k;
  st.ty = c.clientHeight / 2 - (p.y + p.h / 2) * st.k;
  const vp = $('#viewport');
  vp.classList.add('anim'); applyView();
  setTimeout(() => vp.classList.remove('anim'), 320);
}
function zoomAt(cx, cy, factor) {
  const k2 = Math.min(2, Math.max(0.25, st.k * factor));
  st.tx = cx - (cx - st.tx) * (k2 / st.k);
  st.ty = cy - (cy - st.ty) * (k2 / st.k);
  st.k = k2; applyView();
}

/* ---------- selection & drawer ---------- */
function hotEdges(id) {
  $$('#edges path.hot').forEach(p => p.classList.remove('hot'));
  for (const [key, p] of edgeEls) {
    const [s, t] = key.split('>');
    if (s === id || t === id) p.classList.add('hot');
  }
}
function selectNode(id) {
  st.selected = id;
  for (const [nid, el] of els) el.classList.toggle('sel', nid === id);
  hotEdges(id);
  st.tab = 'overview';
  renderDrawer();
  $('#drawer').classList.add('open');
  document.body.classList.add('drawer-open');
}
function closeDrawer() {
  st.selected = null;
  for (const [, el] of els) el.classList.remove('sel');
  $$('#edges path.hot').forEach(p => p.classList.remove('hot'));
  $('#drawer').classList.remove('open');
  document.body.classList.remove('drawer-open');
}
function spillCls(outcome) {
  if (outcome === 'completed') return ['s-ok', '完成'];
  if (outcome === 'running') return ['s-run', '执行中'];
  if (outcome === 'review_requested') return ['s-warn', '待审'];
  if (['rate_limited', 'blocked', 'reclaimed', 'scheduled'].indexOf(outcome) >= 0) return ['s-warn', outcome];
  return ['s-bad', outcome || '失败'];
}
function renderDrawer() {
  const n = NM.get(st.selected); if (!n) return;
  const dr = $('#drawer');
  const lbl = statusLabel(n);
  const cls = n.orphan ? 'archived' : n.status;
  const hasAct = !!(ACT && ACT.taskId === n.id && !n.orphan);
  const tabs = [{ k: 'overview', label: '概览', c: '' }];
  if (hasAct) tabs.push({ k: 'commands', label: '命令', c: String(ACT.total) });
  tabs.push({ k: 'runs', label: 'Runs', c: String(n.runs.length) });
  tabs.push({ k: 'events', label: '事件', c: String(n.events.length) });
  if (!hasAct && st.tab === 'commands') st.tab = 'overview';

  const html = '<div class="dhead">' +
    '<div class="drow"><span class="pill" style="--sc:var(--st-' + cls + ');--si:var(--st-' + cls + '-ink)"><i class="pdot"></i>' + esc(lbl) + '</span>' +
    '<span class="nid">' + esc(n.id) + '</span>' + (n.boundary ? '<span class="nmeta" style="margin:0"><span class="bdg" style="margin:0">项目外</span></span>' : '') +
    '<button class="x" id="dClose" title="关闭 (Esc)">✕</button></div>' +
    '<div class="dtitle">' + esc(n.title) + '</div>' +
    '<div class="dsub"><span><b>' + esc(n.assignee || '—') + '</b></span><span>·</span><span>创建 ' + rel(n.createdAt) + '</span></div>' +
    '</div>' +
    '<div class="tabs" id="dTabs">' + tabs.map(t => '<button class="tab' + (t.k === st.tab ? ' on' : '') + '" data-k="' + t.k + '">' + t.label + (t.c ? '<em>' + t.c + '</em>' : '') + '</button>').join('') + '</div>' +
    '<div class="dbody" id="dBody"></div>';
  dr.innerHTML = html;
  $('#dClose').addEventListener('click', closeDrawer);
  $$('#dTabs .tab').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.k; renderDrawer(); }));
  $('#dBody').innerHTML = st.tab === 'overview' ? tabOverview(n) : (st.tab === 'commands' ? tabCommands() : (st.tab === 'runs' ? tabRuns(n) : tabEvents(n)));
}
function tabOverview(n) {
  const now = nowS();
  const dur = n.status === 'running' && !n.orphan && n.startedAt ? ('已运行 ' + fmtClock(now - n.startedAt)) : (n.startedAt && n.completedAt ? fmtDur(n.completedAt - n.startedAt) : '—');
  let h = '<div class="kv">' +
    '<div><label>状态</label><b>' + esc(statusLabel(n)) + '</b></div>' +
    '<div><label>责任人</label><b>' + esc(n.assignee || '—') + '</b></div>' +
    '<div><label>运行次数</label><b>' + n.runCount + ' 次' + (n.failures ? ' <span style="color:var(--st-blocked-ink)">· 失败 ' + n.failures + '</span>' : '') + '</b></div>' +
    '<div><label>耗时</label><b>' + esc(dur) + '</b></div>' +
    '<div><label>创建</label><b>' + abs(n.createdAt) + '<span style="color:var(--text-3);font-weight:400"> · ' + rel(n.createdAt) + '</span></b></div>' +
    '<div><label>开始</label><b>' + (n.startedAt ? abs(n.startedAt) : '—') + '</b></div>' +
    '<div><label>完成</label><b>' + (n.completedAt ? abs(n.completedAt) : '—') + '</b></div>' +
    '<div><label>当前 run</label><b>' + (n.currentRunId ? ('#' + n.currentRunId) : '—') + '</b></div>' +
    (n.branch ? '<div class="full"><label>分支</label><code>' + esc(n.branch) + '</code></div>' : '') +
    (n.workspace ? '<div class="full"><label>工作区</label><code>' + esc(n.workspace) + '</code></div>' : '') +
    '</div>';
  if (n.orphan) h += '<div class="sec"><div class="quote" style="border-left-color:var(--st-blocked)">任务状态仍是 running，但当前 run 已经结束（僵尸 claim）。不显示实时执行流；dispatcher 清理后会恢复。</div></div>';
  if (n.summary) h += '<div class="sec"><h4>最近总结</h4><div class="quote">' + esc(n.summary) + '</div></div>';
  if (n.boundary) h += '<div class="sec"><div class="quote" style="border-left-color:var(--text-3)">该任务属于其它项目（project_id 为空），是因为与项目任务存在父子依赖而被带入本图的边界节点。</div></div>';
  if (ACT && ACT.taskId === n.id && !n.orphan) {
    const s = ACT.stats;
    h += '<div class="sec"><h4>本次 run 执行统计</h4><div style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<span class="spill s-ok"><i></i>成功 ' + s.ok + '</span>' +
      '<span class="spill s-bad"><i></i>失败 ' + s.failed + '</span>' +
      '<span class="spill s-run"><i></i>进行中 ' + s.running + '</span>' +
      '<span class="spill" style="--c:var(--text-3);--ci:var(--text-2)"><i></i>说明 ' + s.note + '</span></div></div>';
    if (ACT.session) {
      const m = String(ACT.session.model || '');
      const shortModel = m.split('/').slice(-1)[0] || m;
      h += '<div class="sec"><h4>worker 会话</h4><div class="kv">' +
        '<div><label>消息 / 工具调用</label><b>' + ACT.session.messageCount + ' / ' + ACT.session.toolCallCount + '</b></div>' +
        '<div><label>最近活动</label><b>' + esc(rel(ACT.session.lastActivityAt)) + '</b></div>' +
        (shortModel ? '<div class="full"><label>模型</label><code>' + esc(shortModel) + '</code></div>' : '') +
        '<div class="full"><label>当前活动</label><b style="font-weight:500">' + esc(ACT.session.lastActivityDesc || '—') + '</b></div>' +
        '</div></div>';
    }
  }
  if (n.body) h += '<div class="sec"><h4>任务说明</h4><div class="bodytext">' + esc(n.body) + '</div></div>';
  if (n.comments && n.comments.length) {
    h += '<div class="sec"><h4>评论 ' + n.comments.length + '</h4>' + n.comments.slice(-4).reverse().map(c =>
      '<div class="cmt"><div class="avatar">' + esc((c.author || '?').slice(0, 1)) + '</div><div style="min-width:0"><div class="meta"><b>' + esc(c.author) + '</b>' + abs(c.ts) + ' · ' + rel(c.ts) + '</div><div class="txt">' + esc(c.body) + '</div></div></div>').join('') + '</div>';
  }
  return h;
}
function tabCommands() {
  const items = ACT.items.slice().reverse();
  let h = '<div style="font-size:11px;color:var(--text-3);margin-bottom:8px">run #' + ACT.runId + ' · 来自 worker 会话（' + String(ACT.db || '').split('/').slice(-3, -1).join('/') + '/state.db）· 倒序 · 实时刷新</div>';
  h += items.map(it => {
    if (it.kind === 'note') {
      return '<div class="cmd note"><div class="crow"><span class="cic">❝</span><span class="csum">工作说明</span><span class="cdur">' + abs(it.ts) + '</span></div><div class="ntext">' + esc(it.full || it.text) + '</div></div>';
    }
    const ic = it.status === 'ok' ? '✓' : (it.status === 'failed' ? '✕' : '<span class="spin"></span>');
    let tail = '';
    if (it.info && it.info.tail) tail = '<pre>'+ esc(it.info.tail) + '</pre>';
    else if (it.tool === 'patch' && it.info && (it.info.added || it.info.removed)) {
      tail = '<div class="cfold" style="padding-left:21px;display:block;margin-top:3px"><span class="add" style="color:var(--ac-ok-ink)">+' + it.info.added + '</span> <span class="rem" style="color:var(--ac-fail-ink)">−' + it.info.removed + '</span> <span style="color:var(--text-3)">行</span></div>';
    }
    return '<div class="cmd ' + it.status + '"><div class="crow"><span class="cic">' + ic + '</span><span class="csum' + (it.kind === 'tool' ? ' mono' : '') + '">' + esc(it.summary || it.tool) + '</span>' +
      (it.dur != null ? '<span class="cdur">' + itemDur(it.dur) + '</span>' : '') + '</div>' + tail + '</div>';
  }).join('');
  return h;
}
function tabRuns(n) {
  if (!n.runs.length) return '<div class="empty">这个任务还没有 run 记录</div>';
  const now = nowS();
  return n.runs.slice().reverse().map(r => {
    const [cls, lab] = spillCls(r.outcome || r.status);
    const dur = (r.startedAt && r.endedAt) ? fmtDur(r.endedAt - r.startedAt) : (r.startedAt ? '已运行 ' + fmtClock(now - r.startedAt) : '');
    return '<div class="runlog"><div class="rrow"><span class="roid">#' + r.id + '</span><span class="spill ' + cls + '"><i></i>' + esc(lab) + '</span><span class="rdur">' + esc(dur) + '</span></div>' +
      (r.summary ? '<div class="rsum">' + esc(r.summary) + '</div>' : '') +
      (r.error ? '<div class="rsum err">' + esc(r.error) + '</div>' : '') +
      '<div class="rtime">' + (r.startedAt ? abs(r.startedAt) : '') + (r.endedAt ? (' → ' + abs(r.endedAt)) : '') + '</div></div>';
  }).join('');
}
function tabEvents(n) {
  if (!n.events.length) return '<div class="empty">暂无事件</div>';
  return n.events.slice().reverse().map(e =>
    '<div class="ev t-' + e.tone + '"><span class="edot"></span><span><span class="elab">' + esc(e.label) + '</span>' +
    (e.detail ? '<span class="edet">' + esc(e.detail) + '</span>' : '') + (e.runId ? '<span class="edet">run #' + e.runId + '</span>' : '') + '</span>' +
    '<span class="ets" title="' + abs(e.ts) + '">' + rel(e.ts) + '</span></div>').join('');
}

/* ---------- interactions ---------- */
function bind() {
  const canvas = $('#canvas');
  let drag = null;
  canvas.addEventListener('pointerdown', e => {
    if (e.target.closest('.node')) return;
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, tx: st.tx, ty: st.ty, moved: false };
    canvas.classList.add('grabbing');
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    st.tx = drag.tx + dx; st.ty = drag.ty + dy; applyView();
  });
  canvas.addEventListener('pointerup', e => {
    if (!drag) return;
    const moved = drag.moved; drag = null; canvas.classList.remove('grabbing');
    if (!moved && !e.target.closest('.node')) closeDrawer();
  });
  canvas.addEventListener('pointercancel', () => { drag = null; canvas.classList.remove('grabbing'); });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const r = canvas.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.012));
    } else {
      st.tx -= e.deltaX; st.ty -= e.deltaY; applyView();
    }
  }, { passive: false });
  canvas.addEventListener('dblclick', e => {
    const node = e.target.closest('.node');
    if (node) { const n = NM.get(node.dataset.id); if (n) centerOn(n, Math.max(1, st.k)); }
    else fit();
  });

  $('#zIn').addEventListener('click', () => { const c = canvas.getBoundingClientRect(); zoomAt(c.width / 2, c.height / 2, 1.18); });
  $('#zOut').addEventListener('click', () => { const c = canvas.getBoundingClientRect(); zoomAt(c.width / 2, c.height / 2, 1 / 1.18); });
  $('#zFit').addEventListener('click', fit);
  $('#themeBtn').addEventListener('click', () => { setTheme(st.theme === 'light' ? 'dark' : 'light'); saveState(); });
  $('#connBtn').addEventListener('click', openConn);
  $('#connX').addEventListener('click', closeConn);
  $('#connCancel').addEventListener('click', closeConn);
  $('#connMask').addEventListener('pointerdown', e => { if (e.target === $('#connMask')) closeConn(); });
  document.querySelectorAll('#connModal .mode').forEach(b => b.addEventListener('click', () => { connMode = b.dataset.mode === 'remote' ? 'remote' : 'local'; syncConnMode(); }));
  $('#connTestBtn').addEventListener('click', testConn);
  $('#connSave').addEventListener('click', saveConn);
  $('#connUrl').addEventListener('keydown', e => { if (e.key === 'Enter') $('#connToken').focus(); });
  $('#connToken').addEventListener('keydown', e => { if (e.key === 'Enter') testConn(); });
  $('#liveBtn').addEventListener('click', () => toggleLive());
  $('#liveClose').addEventListener('click', () => toggleLive(false));
  $('#islandBtn').addEventListener('click', enterIsland);
  $('#liveBody').addEventListener('click', e => {
    const c = e.target.closest('.lv-card[data-task]');
    if (c) openLiveTask(c.dataset.task);
  });
  if (!isTauri) $('#islandBtn').style.display = 'none';
  $('#focusRun').addEventListener('click', focusRunning);
  const eb = $('#exportBtn');
  if (eb) eb.addEventListener('click', exportPng);
  $('#q').addEventListener('input', e => {
    st.q = e.target.value.trim().toLowerCase();
    applySearch();
  });
  window.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') { if (e.key === 'Escape') { e.target.blur(); } return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') { if (!$('#connMask').hidden) closeConn(); else if (menuEl) closeMenu(); else closeDrawer(); }
    else if (e.key === 'f' || e.key === 'F') { fit(); }
    else if (e.key === 'r' || e.key === 'R') { focusRunning(); }
    else if (e.key === 'l' || e.key === 'L') { toggleLive(); }
    else if (e.key === '+' || e.key === '=') { const c = canvas.getBoundingClientRect(); zoomAt(c.width / 2, c.height / 2, 1.18); }
    else if (e.key === '-' || e.key === '_') { const c = canvas.getBoundingClientRect(); zoomAt(c.width / 2, c.height / 2, 1 / 1.18); }
    else if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
    else if (e.key === 'e' || e.key === 'E') { exportPng(); }
  });
  window.addEventListener('resize', () => { applyView(); });
  window.addEventListener('focus', () => { poll(true); pollLive(); });
}
function applySearch() {
  for (const [id, el] of els) {
    const n = NM.get(id);
    if (!n) continue;
    const hit = !st.q || (n.title || '').toLowerCase().includes(st.q) || n.id.includes(st.q);
    el.classList.toggle('dim', !hit);
  }
}
function focusRunning() {
  const n = D && D.nodes.find(x => x.status === 'running' && !x.orphan);
  if (!n) { toast('当前没有执行中的任务'); return; }
  if (st.hidden.has('running')) { st.hidden.delete('running'); buildChips(); relayout(false); }
  centerOn(n, Math.max(st.k, 0.95));
  selectNode(n.id);
}

/* ---------- ticking ---------- */
function tick() {
  if (!D) return;
  const now = nowS();
  for (const n of D.nodes) {
    if (n.status !== 'running' || n.orphan || !n.startedAt) continue;
    const el = els.get(n.id); if (!el) continue;
    const d = el.querySelector('.ndur');
    if (d) d.textContent = fmtClock(now - n.startedAt);
  }
  const live = document.querySelector('.fi.live .dur');
  if (live) {
    const since = parseFloat(live.dataset.live);
    if (isFinite(since)) live.textContent = fmtClock(now - since);
  }
  const sync = $('#syncTxt');
  if (sync) {
    const age = Math.max(0, now - lastSyncAt);
    sync.textContent = age < 5 ? '刚刚同步' : (age < 60 ? Math.round(age) + ' 秒前' : new Date(lastSyncAt * 1000).toTimeString().slice(0, 8));
  }
}

/* ---------- legend ---------- */
function buildLegend() {
  const c = D.counts;
  const items = [];
  if (c.done) items.push('<span><i class="lg-dot" style="background:var(--st-done)"></i>已完成 ' + c.done + '</span>');
  if (c.running) items.push('<span><i class="lg-dot" style="background:var(--st-running)"></i>执行中 ' + c.running + '</span>');
  if (c.todo) items.push('<span><i class="lg-dot" style="background:var(--st-todo)"></i>待办 ' + c.todo + '</span>');
  if (c.archived) items.push('<span><i class="lg-dot" style="background:var(--st-archived)"></i>已归档 ' + c.archived + '</span>');
  items.push('<span><i class="lg-line"></i>执行中依赖</span>');
  items.push('<span><i class="lg-dot" style="background:transparent;border:1.5px dashed var(--text-3)"></i>项目外</span>');
  $('#legend').innerHTML = items.join('');
}

/* ---------- data flow ---------- */
function recount() {
  const c = { total: 0 };
  for (const n of D.nodes) { c.total++; c[n.status] = (c[n.status] || 0) + 1; }
  return c;
}
async function switchBoard(slug) {
  st.board = slug;
  try { projects = await invoke('list_projects', { board: slug }); } catch (e) { projects = []; }
  st.project = projects.length ? projects[0].id : null;
  st.selected = null; closeDrawer();
  saveState();
  if (!st.project) { showFatal('看板 ' + slug + ' 下没有注册项目（profiles/*/projects.db）'); return; }
  await loadFlow(true);
}
async function switchProject(id) {
  st.project = id;
  st.selected = null; closeDrawer();
  saveState();
  await loadFlow(true);
}
function apply(d, refit) {
  D = d;
  NM = new Map(D.nodes.map(n => [n.id, n]));
  D.counts = recount();
  ACT = D.activity;
  buildTop(); buildChips(); buildNodes(); buildLegend();
  relayout(refit);
  if (st.selected && NM.has(st.selected)) {
    for (const [nid, el] of els) el.classList.toggle('sel', nid === st.selected);
    const sc = $('#dBody') ? $('#dBody').scrollTop : 0;
    renderDrawer();
    const nb = $('#dBody'); if (nb) nb.scrollTop = sc;
  } else if (st.selected) {
    closeDrawer();
  }
  applySearch();
  lastSyncAt = nowS();
  $('#syncTxt').textContent = '刚刚同步';
}
async function loadFlow(refit) {
  if (!st.board || !st.project) return;
  try {
    const d = await invoke('get_flow', { board: st.board, project: st.project });
    apply(d, refit);
    rev = await invoke('flow_rev', { board: st.board, project: st.project });
  } catch (e) {
    toast('读取数据失败：' + String(e && e.message ? e.message : e));
  }
}
let polling = false;
async function poll(force) {
  if (polling || !st.board || !st.project) return;
  polling = true;
  try {
    const r = await invoke('flow_rev', { board: st.board, project: st.project });
    if (force || r !== rev) {
      rev = r;
      const d = await invoke('get_flow', { board: st.board, project: st.project });
      apply(d, false);
      rev = await invoke('flow_rev', { board: st.board, project: st.project });
    }
  } catch (e) {
    /* keep last good frame; show a quiet hint */
    const sync = $('#syncTxt');
    if (sync) sync.textContent = '刷新失败';
  } finally {
    polling = false;
  }
}

function showFatal(msg, detail) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'fatal';
  el.innerHTML = '<div><div>' + esc(msg) + '</div>' + (detail ? '<code>' + esc(detail) + '</code>' : '') + '</div>';
  $('#canvas').appendChild(el);
  document.querySelectorAll('.fatal').forEach((x, i, a) => { if (i < a.length - 1) x.remove(); });
}

/* ---------- 活动会话（运行中 / 报错，仅 Tauri） ---------- */
function livePad() {
  const el = $('#live');
  return (el && el.classList.contains('open')) ? el.offsetWidth : 0;
}
function toggleLive(force) {
  const el = $('#live'); if (!el) return;
  const want = force == null ? !el.classList.contains('open') : !!force;
  el.classList.toggle('open', want);
  const btn = $('#liveBtn'); if (btn) btn.classList.toggle('active', want);
  try { localStorage.setItem('fl.liveOn', want ? '1' : '0'); } catch (e) { /* ignore */ }
  if (D && L.w) fit();
}
function renderLive() {
  const el = $('#liveBody'); if (!el) return;
  el.innerHTML = liveGroupsHtml(LIVE || { running: [], errors: [] }, { showEmptyErr: true });
  const c = liveCounts(LIVE);
  const r = $('#lvRun'), e = $('#lvErr');
  if (r) r.textContent = c.run;
  if (e) e.textContent = c.err;
  const b = $('#liveBtn');
  if (b) { b.classList.toggle('has-run', c.run > 0); b.classList.toggle('has-err', c.err > 0); }
}
async function pollLive() {
  if (!isTauri || st.mode !== 'window' || livePolling) return;
  livePolling = true;
  try {
    const d = await invoke('list_live');
    const sig = JSON.stringify(d);
    if (sig !== liveSig) { liveSig = sig; LIVE = d; renderLive(); }
  } catch (e) { /* 保留上一帧 */ }
  finally { livePolling = false; }
}
function openLiveTask(id) {
  const n = NM.get(id);
  if (!n) { toast('这个任务不在当前项目流程图中'); return; }
  if (st.hidden.has(n.status)) { st.hidden.delete(n.status); buildChips(); relayout(false); }
  centerOn(n, Math.max(st.k, 0.95));
  selectNode(id);
}
async function enterIsland() {
  if (!isTauri) return;
  try {
    st.mode = 'island';
    try { localStorage.setItem('fl.mode', 'island'); } catch (e) { /* ignore */ }
    await invoke('set_mode', { mode: 'island' });
  } catch (e) {
    st.mode = 'window';
    toast('切换灵动岛失败：' + String(e));
  }
}

/* ---------- 连接设置（本地 / 远程 Hermes） ---------- */
let connMode = 'local';
function msgOf(e) { return String(e && e.message ? e.message : e); }
function openConn() {
  if (!isTauri) return;
  invoke('get_settings').then(s => {
    connMode = s.mode === 'remote' ? 'remote' : 'local';
    $('#connUrl').value = s.url || '';
    $('#connToken').value = '';
    $('#connToken').placeholder = s.hasToken ? '已保存 · 留空则沿用现有令牌' : 'Dashboard session token';
    $('#connTokHint').textContent = s.hasToken ? '（已保存，留空不改）' : '';
    $('#connTest').hidden = true;
    $('#connTest').className = 'testres';
    $('#connSave').disabled = false;
    syncConnMode();
    $('#connMask').hidden = false;
    setTimeout(() => { if (connMode === 'remote') $('#connUrl').focus(); }, 40);
  }).catch(e => toast('读取连接设置失败：' + msgOf(e)));
}
function closeConn() { $('#connMask').hidden = true; }
function syncConnMode() {
  document.querySelectorAll('#connModal .mode').forEach(b => b.classList.toggle('on', b.dataset.mode === connMode));
  $('#connFields').style.display = connMode === 'remote' ? '' : 'none';
  $('#connTestBtn').style.display = connMode === 'remote' ? '' : 'none';
  $('#connTest').hidden = true;
}
function connTestLine(ok, msg) {
  const el = $('#connTest');
  el.hidden = false; el.className = 'testres ' + (ok === null ? '' : (ok ? 'ok' : 'bad'));
  el.textContent = msg;
}
async function testConn() {
  if (connMode !== 'remote') return;
  const url = $('#connUrl').value.trim(), token = $('#connToken').value.trim();
  if (!url) { connTestLine(false, '先填地址，例如 http://192.168.1.10:59894'); return; }
  connTestLine(null, '正在测试连接…');
  $('#connTestBtn').disabled = true;
  try {
    const r = await invoke('test_connection', { url, token: token || null });
    connTestLine(true, '✓ ' + r.detail);
  } catch (e) { connTestLine(false, '✗ ' + msgOf(e)); }
  finally { $('#connTestBtn').disabled = false; }
}
async function saveConn() {
  const url = $('#connUrl').value.trim(), token = $('#connToken').value.trim();
  if (connMode === 'remote' && !url) { connTestLine(false, '远程模式必须填写地址，例如 http://192.168.1.10:59894'); return; }
  $('#connSave').disabled = true;
  try {
    const s = await invoke('save_settings', { mode: connMode, url: connMode === 'remote' ? url : '', token: token || null });
    closeConn();
    const ok = await reconnect();
    if (ok) toast(connMode === 'remote' ? '已切换到远程 Hermes：' + s.url : '已切换到本地 Hermes（只读直读）');
  } catch (e) { connTestLine(false, '✗ ' + msgOf(e)); }
  finally { $('#connSave').disabled = false; }
}
function renderConnBadge(mode) {
  const b = $('#connTxt'), btn = $('#connBtn'), src = $('#srcTxt');
  const remote = mode === 'remote';
  if (b) b.textContent = remote ? '远程' : '本地';
  if (btn) {
    btn.classList.toggle('remote', remote);
    btn.title = remote ? '连接设置 · 当前：远程 Hermes（HTTP API）' : '连接设置 · 当前：本地 Hermes（只读直读）';
  }
  if (src) src.textContent = remote ? '远程 API · 只读' : '本地只读';
}

/* 切换连接 / 首次加载数据：boards → projects → flow */
async function initData(first) {
  document.querySelectorAll('.fatal').forEach(x => x.remove());
  try { const s = await invoke('get_settings'); renderConnBadge(s.mode); } catch (e) { /* ignore */ }
  const saved = loadState();
  try {
    boards = await invoke('list_boards');
  } catch (e) {
    showFatal('连接 Hermes 失败', msgOf(e));
    openConn();
    return false;
  }
  if (!boards.length) {
    showFatal('没有找到任何 Kanban 看板', st.board ? '' : '~/.hermes/kanban/boards/<slug>/kanban.db');
    return false;
  }
  const board = (st.board && boards.some(b => b.slug === st.board)) ? st.board
    : (saved.board && boards.some(b => b.slug === saved.board)) ? saved.board
    : (boards.some(b => b.slug === 'dev') ? 'dev' : boards[0].slug);
  st.board = board;
  try { projects = await invoke('list_projects', { board }); } catch (e) { projects = []; }
  if (!projects.length) {
    showFatal('看板 ' + board + ' 下没有注册项目', '在 Hermes 工作区里注册项目（profiles/<profile>/projects.db）后会出现在这里');
    return false;
  }
  const wantProject = st.project || saved.project;
  st.project = projects.some(p => p.id === wantProject) ? wantProject : projects[0].id;
  await loadFlow(true);
  if (first) {
    setInterval(tick, 1000);
    setTimeout(() => poll(false), 600);
    setInterval(() => poll(false), 1500);
  }
  return true;
}
async function reconnect() {
  closeMenu(); closeDrawer();
  D = null; NM = new Map(); ACT = null; rev = ''; liveSig = '';
  LIVE = { running: [], errors: [] }; renderLive();
  st.selected = null;
  const ok = await initData(false);
  setTimeout(pollLive, 200);
  return ok;
}

/* ---------- boot ---------- */
async function boot() {
  if (isTauri) document.body.classList.add('tauri');
  if (isTauri && IS_MAC) document.body.classList.add('mac');
  const saved = loadState();
  setTheme(saved.theme === 'dark' ? 'dark' : 'light');
  if (Array.isArray(saved.hidden)) st.hidden = new Set(saved.hidden);
  if (typeof saved.collapseDone === 'boolean') st.collapseDone = saved.collapseDone;
  st.mode = (localStorage.getItem('fl.mode') === 'island') ? 'island' : 'window';
  const liveWant = localStorage.getItem('fl.liveOn') !== '0';
  bind();
  renderLive();
  toggleLive(liveWant);
  startConstellation(document.querySelector('.stage'));

  // Dock 图标 / reopen 把隐藏的主窗调出来时：从灵动岛形态切回窗口形态，保持状态一致
  window.addEventListener('focus', () => {
    if (!isTauri || st.mode !== 'island') return;
    st.mode = 'window';
    try { localStorage.setItem('fl.mode', 'window'); } catch (e) { /* ignore */ }
    invoke('set_mode', { mode: 'window' }).catch(() => { /* ignore */ });
    pollLive();
  });
  window.addEventListener('storage', e => {
    if (e.key === 'fl.mode') {
      st.mode = e.newValue === 'island' ? 'island' : 'window';
      if (st.mode === 'window') pollLive();
    } else if (e.key === 'fl.v1') {
      try {
        const s = JSON.parse(e.newValue || '{}');
        if (s.theme && s.theme !== st.theme) setTheme(s.theme);
      } catch (x) { /* ignore */ }
    }
  });
  if (window.__HF_DEBUG) window.__liveDebug = { pad: livePad, selected: () => st.selected, live: () => LIVE, mode: () => st.mode };
  setInterval(pollLive, 2000);
  setTimeout(pollLive, 300);
  if (st.mode === 'island') invoke('set_mode', { mode: 'island' }).catch(() => { st.mode = 'window'; });

  if (!isTauri) {
    showFatal('这个页面要跑在 FlowLens 桌面应用里（Tauri 运行时不可用）。');
    return;
  }
  await initData(true);
}

/* ---------- 导出整张流程图 PNG ---------- */
function exportFeed(n) {
  if (!(n.status === 'running' && !n.orphan && ACT && ACT.taskId === n.id)) return null;
  const rows = ACT.items.slice(-5).map(it => {
    if (it.kind === 'note') return { kind: 'note', note: true, text: it.text, dur: null, mono: false };
    return { kind: it.status === 'ok' ? 'ok' : (it.status === 'failed' ? 'failed' : 'running'), text: it.summary || it.tool, mono: it.kind === 'tool', dur: it.dur != null ? itemDur(it.dur) : null };
  });
  if (ACT.session && !ACT.session.ended) {
    const desc = String(ACT.session.lastActivityDesc || '').toLowerCase();
    const text = desc.indexOf('receiving') >= 0 ? '模型响应生成中…' : (desc.indexOf('tool') >= 0 ? '正在执行工具…' : '等待模型响应…');
    rows.push({ kind: 'running', text: text, dur: ACT.session.lastActivityAt ? fmtClock(nowS() - ACT.session.lastActivityAt) : null, mono: false });
  }
  return rows.length ? rows : null;
}
function exportPng() {
  try { exportPngInner(); } catch (e) { toast('导出失败：' + msgOf(e)); }
}
function exportPngInner() {
  if (!D || !L || !L.w) { toast('还没有可导出的流程图'); return; }
  const vis = (L.vis || D.nodes).filter(n => L.pos[n.id]);
  if (!vis.length) { toast('当前没有可导出的节点'); return; }
  const ids = new Set(vis.map(n => n.id));
  const es = (L.visEdges || D.edges).filter(e => ids.has(e.source) && ids.has(e.target));
  const labels = {}, feed = {};
  for (const n of vis) {
    labels[n.id] = n.agg ? '已完成' : statusLabel(n);
    const run = n.status === 'running' && !n.orphan;
    let dur = '';
    if (n.agg) dur = '';
    else if (run && n.startedAt) dur = fmtClock(nowS() - n.startedAt);
    else if (n.startedAt && n.completedAt) dur = fmtDur(n.completedAt - n.startedAt);
    n._dur = dur;
    n._feed = n.agg ? null : exportFeed(n);
  }
  const d = new Date(), p2 = x => String(x).padStart(2, '0');
  const stamp = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes());
  const safe = s => String(s || '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'flow';
  const fileName = 'FlowLens_' + safe((D.project && D.project.name) || st.project) + '_' + stamp + '.png';
  exportDiagram({
    W: L.w, H: L.h, pos: L.pos, mode: L.mode, nodes: vis, edges: es, labels: labels,
    board: D.board || st.board || '', project: (D.project && D.project.name) || st.project || '',
    exportedAt: d.toLocaleString('zh-CN', { hour12: false }),
    fileName: fileName, invoke: isTauri ? invoke : null, toast: toast
  }).catch(e => toast('导出失败：' + msgOf(e)));
}

window.addEventListener('error', ev => { try { toast('脚本错误：' + (ev.message || ev.error) + ' @' + (ev.filename || '').split('/').pop() + ':' + ev.lineno); } catch (_) {} });
window.addEventListener('unhandledrejection', ev => { try { toast('异步错误：' + (ev.reason && (ev.reason.message || ev.reason) || '')); } catch (_) {} });
window.__flow = { st: st, L: () => L, fit: fit, selectNode: selectNode, relayout: relayout, focusRunning: focusRunning, poll: poll, exportPng: exportPng, get data() { return D; } };
boot();
