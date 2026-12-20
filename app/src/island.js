import './island.css';
import './live.css';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { liveCounts, liveGroupsHtml } from './live-ui.js';

/* Hermes Flow 灵动岛：置顶悬浮小条 + 展开面板（共用主窗口的「活动会话」口径） */

const $ = s => document.querySelector(s);
const $wrap = $('#wrap'), $sum = $('#sum'), $body = $('#liveBody'), $pill = $('#pill');
const W_COLLAPSED = 348; // 含 14px 外边距（留给投影）
const W_EXPANDED = 408;

let expanded = false;
let active = false;
let data = null;
let polling = false;
let selfMove = false;
let lastSig = '';
let lastH = 0;
let pollTimer = 0;
let settleT = 0;

function loadPos() {
  try {
    const p = JSON.parse(localStorage.getItem('hf.island') || 'null');
    if (p && typeof p === 'object') return { x: p.x ?? null, y: p.y ?? null, snap: p.snap !== false };
  } catch (e) { /* ignore */ }
  return { x: null, y: null, snap: true };
}
let pos = loadPos();
function savePos() {
  try { localStorage.setItem('hf.island', JSON.stringify(pos)); } catch (e) { /* ignore */ }
}

function syncTheme() {
  try {
    const s = JSON.parse(localStorage.getItem('hf.v1') || '{}');
    document.documentElement.setAttribute('data-theme', s.theme === 'dark' ? 'dark' : 'light');
  } catch (e) { /* ignore */ }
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
    const r = await invoke('island_layout', {
      width: W, height: h, snap: pos.snap,
      x: pos.snap ? null : pos.x, y: pos.snap ? null : pos.y
    });
    if (r) { pos = { x: r.x, y: r.y, snap: r.snap }; savePos(); }
    lastH = h;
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

function render() {
  const c = liveCounts(data);
  let s;
  if (!c.run && !c.err) {
    s = '<span class="ld idle"></span><span class="idle-t">空闲 · 无运行中会话</span>';
  } else {
    const parts = [];
    if (c.run) parts.push('<i class="ld run pulse"></i><b>' + c.run + '</b><span class="run-t">运行中</span>');
    if (c.err) parts.push('<i class="ld err"></i><b>' + c.err + '</b><span class="err-t">报错</span>');
    s = parts.join('<span class="sep"></span>');
  }
  $sum.innerHTML = s;
  $body.innerHTML = liveGroupsHtml(data || { running: [], errors: [] }, { showEmptyErr: true });
  lastSig = JSON.stringify(data || {});
  if (expanded) setTimeout(measureGrow, 0);
}

async function refresh() {
  if (!active || polling) return;
  polling = true;
  try {
    const d = await invoke('list_live');
    const sig = JSON.stringify(d);
    if (sig !== lastSig) { data = d; render(); }
  } catch (e) { /* 保留上一帧 */ }
  finally { polling = false; }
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
    if (r) { pos = { x: r.x, y: r.y, snap: r.snap }; savePos(); }
  } catch (e) { /* ignore */ }
  setTimeout(() => { selfMove = false; }, 420);
}

function wire() {
  $('#chevBtn').addEventListener('click', e => { e.stopPropagation(); setExpanded(!expanded); });
  $('#winBtn').addEventListener('click', async () => {
    localStorage.setItem('hf.mode', 'window');
    setActive(false);
    try { await invoke('set_mode', { mode: 'window' }); } catch (e) { /* ignore */ }
  });
  $('#quitBtn').addEventListener('click', () => invoke('quit_app'));

  window.addEventListener('storage', e => {
    if (e.key === 'hf.mode') setActive(e.newValue === 'island');
    else if (e.key === 'hf.v1') syncTheme();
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
  active = vis || localStorage.getItem('hf.mode') === 'island';
  if (vis) { try { localStorage.setItem('hf.mode', 'island'); } catch (e) { /* ignore */ } }
  await applyLayout();
  pollTimer = setInterval(refresh, 1500);
  if (active) refresh();
  window.__island = {
    get data() { return data; }, get pos() { return pos; }, get expanded() { return expanded; },
    setExpanded, applyLayout, refresh
  };
}
boot();
