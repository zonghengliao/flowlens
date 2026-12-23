/* 设置弹窗（连接 / Harness / 简报 / 审计）里三个动态区块的纯 HTML 渲染（复评 P2-4 收尾）。
 * 不碰 DOM / invoke / storage：数据由 main.js 取好传进来，返回值直接塞 innerHTML；
 * 事件绑定与写回仍在 main.js。字段一律转义后再拼标签。 */
import { escHtml as esc } from './inbox-view.js';
import { auditRow } from './audit.js';
import { briefHistText, BRIEF_HIST_MAX } from './weekcmp.js';

/** Harness 适配器状态文案：未启用 / 检测中 / 适配器给的 detail。 */
export function hStateText(a, on) {
  if (!on) return '未启用';
  if (!a) return '检测中…';
  return a.detail || '';
}

/** Harness 适配器状态色：off / ok / warn。 */
export function hStateCls(a, on) {
  if (!on) return 'off';
  return a && a.ok ? 'ok' : 'warn';
}

/** Harness 面板：四张卡（Codex / DeepSeek / 本地模型 / Hermes）；draft 为空给检测中占位。 */
export function harnessListHtml(draft, adapters) {
  if (!draft) return '<div class="hempty">正在检测适配器…</div>';
  const find = id => (Array.isArray(adapters) ? adapters.find(a => a && a.id === id) : null);
  const c = find('codex'), d = find('deepseek'), l = find('local'), hm = find('hermes');
  const st = (id, a, on) => '<span class="hst ' + hStateCls(a, on) + '" data-hst="' + id + '">' + esc(hStateText(a, on)) + '</span>';
  const chk = on => (on ? ' checked' : '');
  return '<div class="hcard">' +
      '<div class="hrow"><label class="hsw"><input type="checkbox" id="hCodexEn"' + chk(draft.codexEnabled) + '><b>Codex / OpenAI</b></label>' +
      st('codex', c, draft.codexEnabled) + '</div>' +
      '<div class="hdesc">' + esc(c ? c.rules : '') + '</div>' +
      '<div class="hfield"><span>会话目录</span><input id="hCodexDir" value="' + esc(draft.codexDir || '') + '" placeholder="~/.codex/sessions（留空用默认）" spellcheck="false" autocomplete="off"></div>' +
      '<div class="hpath" title="' + esc(c ? c.path : '') + '">来源：' + esc(c ? c.path : '') + '</div>' +
    '</div>' +
    '<div class="hcard">' +
      '<div class="hrow"><label class="hsw"><input type="checkbox" id="hDeepEn"' + chk(draft.deepseekEnabled) + '><b>DeepSeek</b></label>' +
      st('deepseek', d, draft.deepseekEnabled) + '</div>' +
      '<div class="hdesc">' + esc(d ? d.rules : '') + '</div>' +
      '<div class="hfield"><span>模型关键词</span><input id="hDeepKeys" value="' + esc(draft.deepseekKeywords || '') + '" placeholder="deepseek（逗号分隔）" spellcheck="false" autocomplete="off"></div>' +
    '</div>' +
    '<div class="hcard slim">' +
      '<div class="hrow"><label class="hsw"><input type="checkbox" id="hLocalEn"' + chk(draft.localEnabled) + '><b>本地模型</b></label>' +
      st('local', l, draft.localEnabled) + '</div>' +
      '<div class="hdesc">' + esc(l ? l.rules : '') + '</div>' +
    '</div>' +
    '<div class="hcard slim">' +
      '<div class="hrow"><label class="hsw"><input type="checkbox" checked disabled><b>Hermes</b></label>' +
      st('hermes', hm, true) + '</div>' +
      '<div class="hdesc">' + esc(hm ? hm.rules : '') + '</div>' +
    '</div>';
}

/** 操作审计表格：最近 limit 条（默认 50），失败行带 bad 类；note 同时做 title 与正文。 */
export function auditRowsHtml(list, limit = 50) {
  const arr = Array.isArray(list) ? list : [];
  return arr.slice(0, limit).map(e => {
    const r = auditRow(e);
    return '<tr class="' + (r.ok ? '' : 'bad') + '">' +
      '<td class="t">' + esc(r.time) + '</td>' +
      '<td>' + esc(r.act) + '</td>' +
      '<td class="tg">' + esc(r.target) + '</td>' +
      '<td class="r">' + esc(r.result) + '</td>' +
      '<td class="n" title="' + esc(r.note) + '">' + esc(r.note) + '</td></tr>';
  }).join('');
}

/** 简报历史：空列表给占位文案；有正文的可展开（details/bhitem），没有的只给一行 span。 */
export function briefHistHtml(hist) {
  const arr = Array.isArray(hist) ? hist : [];
  if (!arr.length) return '<span class="iempty">还没有简报历史（每次生成会记一条，最多 ' + BRIEF_HIST_MAX + ' 条）</span>';
  const where = r => (r.board || '') + ' / ' + (r.project || '') + (r.path ? ' · ' + r.path : '');
  return '<span>历史</span>' + arr.map(r => r.text
    ? '<details class="bhitem"><summary title="' + esc(where(r)) + '">' + esc(briefHistText(r)) + '</summary><pre>' + esc(r.text) + '</pre></details>'
    : '<span class="shitem" title="' + esc(where(r)) + '">' + esc(briefHistText(r)) + '</span>').join('');
}
