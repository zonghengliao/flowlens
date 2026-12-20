import { fmtDur, toMs } from './insights.js';

// 整张流程图的 SVG 构建 + PNG 光栅化。
// buildDiagramSvg 是纯函数（不碰 DOM，measure 由调用方注入），可以在 Node 里直接测；
// exportPng 负责 DOM/Canvas 部分与 Tauri 保存调用。

const XML = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const FONT = "-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Segoe UI',system-ui,sans-serif";
const MONO = "ui-monospace,'SF Mono',SFMono-Regular,Menlo,Consolas,monospace";

function edgeD(s, d, mode) {
  if (mode === 'chain' && s.row === d.row && s.dir === d.dir) {
    if (s.dir === 1) {
      const x1 = s.x + s.w, y1 = s.y + s.h / 2, x2 = d.x, y2 = d.y + d.h / 2, dx = Math.max(14, (x2 - x1) * 0.5);
      return 'M' + x1 + ',' + y1 + ' C' + (x1 + dx) + ',' + y1 + ' ' + (x2 - dx) + ',' + y2 + ' ' + x2 + ',' + y2;
    }
    const x1 = s.x, y1 = s.y + s.h / 2, x2 = d.x + d.w, y2 = d.y + d.h / 2, dx = Math.max(14, (x1 - x2) * 0.5);
    return 'M' + x1 + ',' + y1 + ' C' + (x1 - dx) + ',' + y1 + ' ' + (x2 + dx) + ',' + y2 + ' ' + x2 + ',' + y2;
  }
  const x1 = s.x + s.w / 2, y1 = s.y + s.h, x2 = d.x + d.w / 2, y2 = d.y;
  const dy = Math.max(18, (y2 - y1) * 0.5);
  return 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + (y1 + dy) + ' ' + x2 + ',' + (y2 - dy) + ' ' + x2 + ',' + y2;
}

/** 截断到 maxW（超出加 …），依赖注入的 measure(text, font) */
function fit(text, font, maxW, measure) {
  text = String(text == null ? '' : text);
  if (measure(text, font) <= maxW) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(text.slice(0, mid) + '…', font) <= maxW) lo = mid; else hi = mid - 1;
  }
  return text.slice(0, lo).trimEnd() + '…';
}

/** 按宽度折行，最多 maxLines 行，末行超宽截断加 … */
function wrap(text, font, maxW, maxLines, measure) {
  const words = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().split('');
  const lines = [];
  let cur = '';
  for (const ch of words) {
    const next = cur + ch;
    if (cur && measure(next, font) > maxW) {
      lines.push(cur);
      cur = ch;
      if (lines.length === maxLines) break;
    } else cur = next;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  else if (lines.length === maxLines && cur) {
    // 末行已满仍有剩余：把最后一行截断加 …（若还有未消费字符）
    lines[maxLines - 1] = fit(lines[maxLines - 1] + cur, font, maxW, measure);
  }
  return lines;
}

/**
 * opts: { W, H, pos, mode, nodes, edges, labels, toast? , C: colors, project, board, exportedAt, measure, headerH, footerH }
 * nodes: 已过滤可见节点；每个带 _dur（时长文本）、_feed（行数组或 null）
 */
export function buildDiagramSvg(opts) {
  const { pos, mode, nodes, edges, labels, C, project, board, exportedAt, measure } = opts;
  const dy = 54, footer = 30, W = Math.max(opts.W, 560), H = opts.H + dy + footer;

  const st = s => ({ c: C['st-' + s] || C['st-done'], i: C['st-' + s + '-ink'] || C.text2 });
  const p0 = {}; nodes.forEach(n => { const p = pos[n.id]; if (p) p0[n.id] = { x: p.x, y: p.y + dy, w: p.w, h: p.h, row: p.row, dir: p.dir }; });

  let out = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" font-family="' + XML(FONT) + '">';
  out += '<defs>' +
    '<pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1.2" cy="1.2" r="1" fill="' + C.dot + '"/></pattern>' +
    '<filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="2" stdDeviation="3.2" flood-color="#000" flood-opacity="' + (C.shadowOpacity || 0.12) + '"/></filter>' +
    '<marker id="mb" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8" fill="none" stroke="' + C.edge + '" stroke-width="1.2"/></marker>' +
    '<marker id="ma" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8" fill="none" stroke="' + C['st-running'] + '" stroke-width="1.2"/></marker>' +
    '<marker id="mm" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8" fill="none" stroke="' + C.edge + '" stroke-width="1.2" opacity="0.55"/></marker>' +
    '</defs>';

  // 背景 + 点阵
  out += '<rect width="' + W + '" height="' + H + '" fill="' + C.canvas + '"/>';
  out += '<rect width="' + W + '" height="' + H + '" fill="url(#dots)"/>';

  // 页眉
  out += '<text x="24" y="27" font-size="14" font-weight="700" fill="' + C.text + '">FlowLens</text>';
  out += '<text x="92" y="27" font-size="12" fill="' + C.text2 + '">' + XML(board) + ' / ' + XML(project) + '</text>';
  out += '<text x="' + (W - 24) + '" y="27" font-size="10.5" text-anchor="end" fill="' + C.text3 + '" font-family="' + XML(MONO) + '">' + XML(exportedAt) + '</text>';
  out += '<line x1="0" y1="44" x2="' + W + '" y2="44" stroke="' + C.border + '" stroke-width="1"/>';

  // 边
  const nm = new Map(nodes.map(n => [n.id, n]));
  for (const e of edges) {
    const s = p0[e.source], d = p0[e.target], tn = nm.get(e.target);
    if (!s || !d || !tn) continue;
    const run = tn.status === 'running' && !tn.orphan;
    let color = C.edge, mk = 'mb', w = 1.5, op = 1;
    if (run) { color = C['st-running']; mk = 'ma'; }
    else if (['todo', 'scheduled', 'triage', 'archived'].indexOf(tn.status) >= 0) { mk = 'mm'; op = 0.55; }
    else if (tn.status === 'done') { color = C.edge; }
    if (e.boundary) { op = Math.min(op, 0.6); if (tn.status === 'done') mk = 'mm'; }
    out += '<path d="' + edgeD(s, d, mode) + '" fill="none" stroke="' + color + '" stroke-width="' + (run ? 2 : w) + '" opacity="' + op + '"' + (e.boundary ? ' stroke-dasharray="5 4"' : '') + ' marker-end="url(#' + mk + ')"' + '/>';
  }

  // 节点
  let idx = 0;
  for (const n of nodes) {
    const p = p0[n.id]; if (!p) continue;
    const sc = n.orphan ? st('archived') : st(n.status);
    const x = p.x, y = p.y, w = p.w, h = p.h;
    const padded = n.boundary || n.orphan;
    out += '<g>';
    out += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="12" fill="' + C.node + '"' + (padded ? ' fill-opacity="0.78"' : '') + ' filter="url(#sh)"/>';
    out += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="12" fill="none" stroke="' + (padded ? C.border : (n.status === 'running' && !n.orphan ? sc.c : C.border)) + '" stroke-width="1"' + (padded ? ' stroke-dasharray="4 3"' : '') + '/>';
    // 左侧色条（左圆角）
    const cid = 'clip' + (idx++);
    out += '<clipPath id="' + cid + '"><rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="12"/></clipPath>';
    out += '<rect x="' + x + '" y="' + y + '" width="4" height="' + h + '" fill="' + sc.c + '" clip-path="url(#' + cid + ')"' + (padded ? ' opacity="0.55"' : '') + '/>';

    const left = x + 15, right = x + w - 11;
    // 状态胶囊
    const lbl = labels[n.id] || n.status;
    const pillFont = '650 11px ' + FONT;
    const pillW = 9 + 4.4 + 4 + measure(lbl, pillFont) + 9;
    const py = y + 9, ph = 20;
    out += '<rect x="' + left + '" y="' + py + '" width="' + pillW.toFixed(1) + '" height="' + ph + '" rx="10" fill="' + sc.c + '" fill-opacity="0.13"/>';
    out += '<circle cx="' + (left + 9) + '" cy="' + (py + 10) + '" r="2.2" fill="' + sc.c + '"/>';
    out += '<text x="' + (left + 17.4).toFixed(1) + '" y="' + (py + 14.2) + '" font-size="11" font-weight="650" fill="' + sc.i + '">' + XML(lbl) + '</text>';
    // id（聚合节点显示 +N）
    const idTxt = n.agg ? ('+' + n.count) : n.id;
    out += '<text x="' + (left + pillW + 7).toFixed(1) + '" y="' + (py + 14) + '" font-size="10.5" font-family="' + XML(MONO) + '" fill="' + C.text3 + '">' + XML(fit(idTxt, '10.5px ' + MONO, Math.max(20, w - pillW - 90), measure)) + '</text>';
    // 时长
    if (n._dur) {
      out += '<text x="' + right + '" y="' + (py + 14) + '" font-size="10.5" font-family="' + XML(MONO) + '" text-anchor="end" fill="' + (n.status === 'running' && !n.orphan ? sc.i : C.text3) + '"' + (n.status === 'running' && !n.orphan ? ' font-weight="650"' : '') + '>' + XML(n._dur) + '</text>';
    }
    // 标题（最多两行）
    const tf = '600 12.5px ' + FONT;
    const lines = wrap(n.title, tf, w - 26, 2, measure);
    lines.forEach((ln, i) => {
      out += '<text x="' + left + '" y="' + (y + 9 + 20 + 5 + 12.5 * 1.38 * 0.78 + i * (12.5 * 1.38)).toFixed(1) + '" font-size="12.5" font-weight="600" fill="' + C.text + '">' + XML(ln) + '</text>';
    });

    // 底部 meta
    const metaFont = '10.5px ' + FONT;
    const my = y + h - 11;
    if (n.agg) {
      out += '<text x="' + left + '" y="' + (h > 90 ? my : y + 9 + 20 + 5 + 12.5 * 1.38 * 2 + 4 + 10) + '" font-size="10.5" fill="' + C.text3 + '">点击展开这 ' + n.count + ' 个任务</text>';
    } else {
      const who = fit(n.assignee || '—', metaFont, (w - 26) * 0.42, measure);
      out += '<text x="' + left + '" y="' + (h > 90 ? my : y + 9 + 20 + 5 + 12.5 * 1.38 * 2 + 4 + 10) + '" font-size="10.5" fill="' + C.text3 + '">' +
        '<tspan fill="' + C.text2 + '">' + XML(who) + '</tspan><tspan dx="3">·</tspan><tspan dx="3">' + XML(n.runCount ? ('run #' + n.runCount) : '未运行') + '</tspan>' +
        (n.failures ? '<tspan dx="4" fill="' + (C['st-blocked-ink'] || C['st-blocked']) + '" font-weight="650">⚠ ' + n.failures + '</tspan>' : '') + '</text>';
    }
    if (n.boundary) {
      out += '<rect x="' + (right - 38) + '" y="' + (my - 11) + '" width="38" height="14" rx="4" fill="none" stroke="' + C.border + '"/>';
      out += '<text x="' + (right - 19) + '" y="' + (my - 1) + '" font-size="9.5" text-anchor="middle" fill="' + C.text3 + '">项目外</text>';
    }

    // 执行流（running 节点）
    if (n._feed && n._feed.length && h > 120) {
      const rows = n._feed;
      const rowH = 21, blockH = rows.length * rowH + 16;
      const fy = y + h - blockH - 4;
      out += '<line x1="' + (left - 4) + '" y1="' + fy + '" x2="' + (right + 4) + '" y2="' + fy + '" stroke="' + C.border + '" stroke-width="1" stroke-dasharray="3 3"/>';
      rows.forEach((r, i) => {
        const ry = fy + 8 + i * rowH;
        const icColor = r.kind === 'ok' ? (C['ac-ok'] || C['st-done']) : (r.kind === 'failed' ? (C['ac-fail'] || C['st-blocked']) : (r.kind === 'running' ? (C['ac-run'] || C['st-running']) : C.text3));
        const ic = r.kind === 'ok' ? '✓' : (r.kind === 'failed' ? '✕' : (r.kind === 'running' ? '◌' : (r.note ? '❝' : '·')));
        out += '<text x="' + (left + 2) + '" y="' + (ry + 14) + '" font-size="10.5" font-weight="700" fill="' + icColor + '">' + ic + '</text>';
        const durW = r.dur ? measure(r.dur, '10px ' + MONO) + 8 : 0;
        const sf = r.mono ? '10px ' + MONO : '10.5px ' + FONT;
        const tx = fit(r.text || '', sf, w - 26 - 16 - durW, measure);
        out += '<text x="' + (left + 18) + '" y="' + (ry + 14) + '" font-size="' + (r.mono ? 10 : 10.5) + '"' + (r.mono ? ' font-family="' + XML(MONO) + '" letter-spacing="-0.15"' : '') + ' fill="' + C.text2 + '">' + XML(tx) + '</text>';
        if (r.dur) out += '<text x="' + right + '" y="' + (ry + 14) + '" font-size="10" font-family="' + XML(MONO) + '" text-anchor="end" fill="' + C.text3 + '">' + XML(r.dur) + '</text>';
      });
    }
    out += '</g>';
  }

  // 页脚
  out += '<text x="24" y="' + (H - 11) + '" font-size="10.5" fill="' + C.text3 + '">FlowLens · 只读流程图导出 · ' + nodes.length + ' 个节点 / ' + edges.length + ' 条依赖</text>';
  out += '</svg>';
  return out;
}

/* ---------- 浏览器 / WebView 侧：DOM 量测 + 光栅化 + 保存 ---------- */

function measureFactory() {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  return (text, font) => { ctx.font = font; return ctx.measureText(String(text)).width; };
}

export function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const g = n => cs.getPropertyValue(n).trim() || '#888';
  const C = {
    canvas: g('--canvas'), node: g('--node'), border: g('--border'), text: g('--text'), text2: g('--text-2'),
    text3: g('--text-3'), edge: g('--edge'), dot: g('--dot'), shadowOpacity: document.documentElement.dataset.theme === 'dark' ? 0.45 : 0.12
  };
  for (const s of ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'archived']) {
    C['st-' + s] = g('--st-' + s); C['st-' + s + '-ink'] = g('--st-' + s + '-ink');
  }
  for (const k of ['ac-run', 'ac-ok', 'ac-fail']) C[k] = g('--' + k);
  return C;
}

async function rasterize(svg, W, H) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.src = url;
    await Promise.race([img.decode(), new Promise((_, rej) => setTimeout(() => rej(new Error('流程图光栅化超时')), 8000))]);
    const scale = Math.min(2, 12000 / Math.max(W, H));
    const cv = document.createElement('canvas');
    cv.width = Math.round(W * scale); cv.height = Math.round(H * scale);
    const ctx = cv.getContext('2d');
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, W, H);
    return await new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('无法生成 PNG')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

function b64(buf) {
  const u8 = new Uint8Array(buf); let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(s);
}

/**
 * 导出当前整张流程图。opts 同 buildDiagramSvg，另需 fileName、invoke（Tauri 保存）、toast。
 */
export async function exportDiagram(opts) {
  const o = Object.assign({}, opts, { C: opts.C || readColors(), measure: opts.measure || measureFactory() });
  const svg = buildDiagramSvg(o);
  const W = Math.max(o.W, 560), H = o.H + 54 + 30;
  const blob = await rasterize(svg, W, H);
  if (opts.invoke) {
    const path = await opts.invoke('save_png_export', { pngBase64: b64(await blob.arrayBuffer()), fileName: opts.fileName });
    opts.toast('已导出 PNG：' + path);
    return path;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = opts.fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  opts.toast('已导出 PNG：' + opts.fileName);
  return opts.fileName;
}


/* ---------- Markdown 项目快照（纯函数，便于单测） ---------- */

const STATUS_ORDER = ['running', 'blocked', 'review', 'ready', 'todo', 'scheduled', 'triage', 'done'];

function mdEsc(s) {
  return String(s == null ? '' : s).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

/**
 * opts: { board, project, exportedAt, nodes, edges, labels, now }
 * nodes 传完整任务集（不按筛选/折叠裁剪），统计口径 = 项目内非归档任务。
 */
export function buildMarkdown(opts) {
  const nodes = (opts.nodes || []).filter(n => n && n.status !== 'archived');
  const edges = opts.edges || [];
  const labels = opts.labels || {};
  const nowMs = toMs(opts.now || Date.now()) || Date.now();
  const scope = nodes.filter(n => !n.boundary);
  const count = s => scope.filter(n => n.status === s).length;
  const total = scope.length, done = count('done');
  const pct = total ? Math.round((done / total) * 100) : 0;
  const lines = [];
  lines.push('# FlowLens 项目快照', '');
  lines.push('- **看板**：' + mdEsc(opts.board || '—'));
  lines.push('- **项目**：' + mdEsc(opts.project || '—'));
  lines.push('- **导出时间**：' + mdEsc(opts.exportedAt || ''));
  lines.push('- **进度**：' + done + ' / ' + total + ' 已完成（' + pct + '%）· 执行中 ' + count('running') + ' · 阻塞 ' + count('blocked') + ' · 待审 ' + count('review') + ' · 就绪 ' + count('ready'));
  lines.push('');

  const byStatus = s => scope.filter(n => n.status === s);
  const item = (n, extra) => {
    const label = labels[n.id] || n.status;
    const who = n.assignee ? ' — @' + mdEsc(n.assignee) : '';
    return '- **' + mdEsc(n.id) + '** `' + mdEsc(label) + '` ' + mdEsc(n.title) + who + (extra ? ' · ' + extra : '');
  };

  const running = byStatus('running');
  lines.push('## 执行中', '');
  if (!running.length) lines.push('_无_');
  for (const n of running) {
    const el = n.startedAt ? Math.max(0, nowMs - toMs(n.startedAt)) : null;
    lines.push(item(n, '已运行 ' + (fmtDur(el) || '—') + ' · run #' + (n.runCount || 0) + (n.orphan ? ' · ⚠ 僵尸认领' : '')));
  }
  lines.push('');

  lines.push('## 阻塞 / 需要处理', '');
  const blocked = byStatus('blocked');
  if (!blocked.length) lines.push('_无_');
  for (const n of blocked) {
    const bad = (n.events || []).filter(e => e && (e.tone === 'bad' || /block|gave_up|crash|fail|timeout|lost|reclaim/i.test(e.kind || '')));
    const last = bad.length ? bad[bad.length - 1] : null;
    const why = last ? ((last.label || last.kind || '阻塞') + (last.detail ? '：' + last.detail : '')) : '';
    const sinceTs = toMs(last ? last.ts : (n.startedAt || n.createdAt));
    const since = sinceTs && nowMs > sinceTs && nowMs - sinceTs < 400 * 24 * 3600 * 1000 ? '已卡 ' + fmtDur(nowMs - sinceTs) : '';
    lines.push(item(n, [why ? mdEsc(why) : '等待处理', since].filter(Boolean).join(' · ')));
  }
  lines.push('');

  const incoming = new Map();
  for (const e of edges) {
    if (!e || !e.target) continue;
    if (!incoming.has(e.target)) incoming.set(e.target, []);
    incoming.get(e.target).push(e.source);
  }
  const idStatus = new Map(nodes.map(n => [n.id, n.status]));
  const pendingOf = n => (incoming.get(n.id) || []).filter(id => idStatus.has(id) && idStatus.get(id) !== 'done');
  const next = scope.filter(n => ['ready', 'todo', 'scheduled'].includes(n.status));
  lines.push('## 下一步', '');
  if (!next.length) lines.push('_无_');
  for (const n of next) {
    const pend = pendingOf(n);
    const extra = pend.length ? '等 ' + pend.length + ' 个上游：' + pend.join('、') : '上游已满足';
    lines.push(item(n, extra + ' · 状态 ' + n.status));
  }
  lines.push('');

  lines.push('## 全部任务', '');
  lines.push('| 任务 | 状态 | 责任人 | 耗时 | run | 失败 | 标题 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  const sorted = nodes.slice().sort((a, b) => {
    const ia = STATUS_ORDER.indexOf(a.status), ib = STATUS_ORDER.indexOf(b.status);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || (b.id > a.id ? 1 : -1);
  });
  for (const n of sorted) {
    let dur = '';
    if (n.status === 'running' && n.startedAt) dur = fmtDur(Math.max(0, nowMs - toMs(n.startedAt)));
    else if (n.status === 'done' && n.startedAt && n.completedAt && toMs(n.completedAt) >= toMs(n.startedAt)) dur = fmtDur(toMs(n.completedAt) - toMs(n.startedAt));
    const title = mdEsc(n.title) + (n.boundary ? '（项目外）' : '');
    lines.push('| ' + mdEsc(n.id) + ' | ' + mdEsc(labels[n.id] || n.status) + ' | ' + mdEsc(n.assignee || '—') +
      ' | ' + (dur || '—') + ' | ' + (n.runCount ? '#' + n.runCount : '—') + ' | ' + (n.failures ? '⚠' + n.failures : '—') + ' | ' + title + ' |');
  }
  lines.push('');
  lines.push('_由 FlowLens 生成 · ' + nodes.length + ' 个节点 / ' + edges.length + ' 条依赖_');
  lines.push('');
  return lines.join('\n');
}

function downloadText(text, fileName, mime) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 导出矢量 SVG（与 PNG 同源，文字可编辑、可无损放大）。 */
export async function exportSvg(opts) {
  const o = Object.assign({}, opts, { C: opts.C || readColors(), measure: opts.measure || measureFactory() });
  const svg = buildDiagramSvg(o);
  if (opts.invoke) {
    const path = await opts.invoke('save_text_export', { text: svg, fileName: opts.fileName });
    opts.toast('已导出 SVG：' + path);
    return path;
  }
  downloadText(svg, opts.fileName, 'image/svg+xml;charset=utf-8');
  opts.toast('已导出 SVG：' + opts.fileName);
  return opts.fileName;
}

/** 导出 Markdown 项目快照（直接可贴进工单 / 飞书 / 复盘文档）。 */
export async function exportMarkdown(opts) {
  const md = buildMarkdown(opts);
  if (opts.invoke) {
    const path = await opts.invoke('save_text_export', { text: md, fileName: opts.fileName });
    opts.toast('已导出 Markdown：' + path);
    return path;
  }
  downloadText(md, opts.fileName, 'text/markdown;charset=utf-8');
  opts.toast('已导出 Markdown：' + opts.fileName);
  return opts.fileName;
}

/* ---------- Mermaid 流程源码导出 ---------- */
function mmEsc(s) {
  return String(s == null ? '' : s)
    .replace(/#/g, '#35;')
    .replace(/"/g, '#quot;')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\[\]{}()<>|]/g, ' ');
}
function mmId(id) { return 'n_' + String(id == null ? '' : id).replace(/[^A-Za-z0-9_]/g, '_'); }

/** 生成可直接贴进 GitHub / Obsidian / Mermaid Live 的 flowchart 源码。 */
export function buildMermaid(opts) {
  const nodes = (opts.nodes || []).filter(n => n && n.status !== 'archived');
  const labels = opts.labels || {};
  const ids = new Set(nodes.map(n => n.id));
  const lines = ['flowchart LR'];
  lines.push('  %% FlowLens 导出 · 看板 ' + String(opts.board || '—').replace(/[\r\n%]+/g, ' ') + ' / 项目 ' + String(opts.project || '—').replace(/[\r\n%]+/g, ' '));
  for (const n of nodes) {
    let text = n.id + ' ' + (n.title || '');
    if (text.length > 42) text = text.slice(0, 41) + '…';
    const cls = n.boundary ? 'boundary' : (n.status || 'todo').replace(/[^a-z]/g, '') || 'todo';
    lines.push('  ' + mmId(n.id) + '["' + mmEsc(text) + '"]:::' + cls);
  }
  for (const e of opts.edges || []) {
    if (!e || !ids.has(e.source) || !ids.has(e.target)) continue;
    lines.push('  ' + mmId(e.source) + ' --> ' + mmId(e.target));
  }
  const palette = {
    done: '#2f7d5b', running: '#3b78b8', blocked: '#c0564a', review: '#a57a3a',
    ready: '#5a7fa8', todo: '#7d8794', scheduled: '#7c6aa8', triage: '#9a8c7a',
    archived: '#9aa0a6', boundary: '#d8d8d2'
  };
  for (const [k, col] of Object.entries(palette)) {
    if (k === 'boundary') lines.push('  classDef boundary fill:#f6f6f2,stroke:#b8b8b0,stroke-dasharray:4 3,color:#6b6b66');
    else lines.push('  classDef ' + k + ' fill:' + col + ',stroke:' + col + ',color:#ffffff');
  }
  return lines.join('\n') + '\n';
}

export async function exportMermaid(opts) {
  const text = buildMermaid(opts);
  if (opts.invoke) {
    const path = await opts.invoke('save_text_export', { text, fileName: opts.fileName });
    opts.toast('已导出 Mermaid：' + path);
    return path;
  }
  downloadText(text, opts.fileName, 'text/plain;charset=utf-8');
  opts.toast('已导出 Mermaid：' + opts.fileName);
  return opts.fileName;
}

/* ---------- CSV 任务明细导出 ---------- */
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function isoTime(ts) {
  const ms = toMs(ts);
  return ms ? new Date(ms).toISOString() : '';
}

/** 全部任务明细（不含项目外上下文节点）：一行一任务，UTF-8 BOM 方便 Excel 直接打开。 */
export function buildCsv(opts) {
  const nodes = (opts.nodes || []).filter(n => n && !n.boundary);
  const labels = opts.labels || {};
  const upstream = new Map();
  for (const e of opts.edges || []) {
    if (!e || !e.source || !e.target) continue;
    if (!upstream.has(e.target)) upstream.set(e.target, []);
    upstream.get(e.target).push(e.source);
  }
  const header = ['编号', '标题', '状态', '责任人', '优先级', '创建时间', '开始时间', '完成时间', '运行耗时（秒）', '失败次数', '阻塞原因', '上游依赖'];
  const lines = [header.map(csvCell).join(',')];
  for (const n of nodes) {
    const a = toMs(n.startedAt), b = toMs(n.completedAt);
    const dur = (n.status === 'done' && a && b && b >= a) ? Math.round((b - a) / 1000) : '';
    const evs = (n.events || []).filter(e => e && (e.tone === 'bad' || ['blocked', 'error', 'failed', 'zombie'].includes(e.kind)));
    const last = evs[evs.length - 1];
    const reason = last ? ((last.label || last.kind || '阻塞') + (last.detail ? '：' + last.detail : '')) : '';
    lines.push([
      n.id, n.title || '', labels[n.id] || n.status || '', n.assignee || '', n.priority != null ? n.priority : '',
      isoTime(n.createdAt), isoTime(n.startedAt), isoTime(n.completedAt), dur, n.failures || 0, reason,
      (upstream.get(n.id) || []).join(' ')
    ].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export async function exportCsv(opts) {
  const text = buildCsv(opts);
  if (opts.invoke) {
    const path = await opts.invoke('save_text_export', { text, fileName: opts.fileName });
    opts.toast('已导出 CSV：' + path);
    return path;
  }
  downloadText(text, opts.fileName, 'text/csv;charset=utf-8');
  opts.toast('已导出 CSV：' + opts.fileName);
  return opts.fileName;
}
