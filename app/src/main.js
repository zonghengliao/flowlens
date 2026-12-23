import './styles.css';
import './shell.css';
import './live.css';
import './pages.css';
import { startConstellation } from './stars.js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { liveCounts, liveGroupsHtml } from './live-ui.js';
import { buildArchitecture, rootHtml, teamHtml, feedLineHtml, feedEmptyHtml, diffCommands, mergeCommands, agentColor, fmtClock as fmtAgentClock } from './agents.js';
import { exportDiagram, exportSvg, exportMarkdown, exportMermaid, exportCsv, exportHtml, htmlFileName } from './export.js';
import { computeInsights, computeBottlenecks, fmtDur as fmtDurMs, aggregateUsage, fmtTokens, fmtCost, fmtChipCost, sumCostUsd, criticalPathSet } from './insights.js';
import { diffAlerts, mergeAlerts, fmtAgo, filterAlerts, parseAcks, pruneAcks, ackKey, isAcked, ACKS_KEY } from './alerts.js';
import { fmtUsd, fmtTok, costDimRows, costCheck, costHeadline, costCsv as buildCostCsv, wasteEmptyText } from './cost.js';
import { gitSectionHtml, hasWorkspace, commitsHtml } from './gitinfo.js';
import { computeTrends, cycleStats, backlogSeries, makeSnapshot, parseSnapshots, pushSnapshot, snapshotsFor, diffSnapshot, sameMetrics, SNAPSHOTS_KEY, TREND_DAY_OPTIONS } from './trends.js';
import { buildDaily, remainingCount, forecastEta, regressScan, REG_BASE_DAYS } from './forecast.js';
import { doctorDigest } from './digest.js';
import { RULES_KEY, parseRules, upsertRule, removeRule, matchRules, ruleText } from './rules.js';
import { collapseChain as foldChain, aggExpandIds } from './fold.js';
import { bigBoardAgg, chunkList, EVENT_BATCH } from './perf.js';
import { proposalPrompt, parseProposal, PROPOSAL_REQ_MAX } from './proposal.js';
import { VIEWS_KEY, WATCH_KEY, parseViews, cleanView, viewSummary, watchKey, parseWatch, cleanWatch, flattenRows, searchRows, upsertWatch, removeWatch } from './views.js';
import { buildTimeline, barPct } from './timeline.js';
import { allBoardsRows, allBoardsHtml, boardDisplayName } from './allboards.js';
import { trayTitle } from './island-core.js';
import { filterPalette, paletteHtml } from './palette.js';
import { computeLayout, edgePath, LAYOUT_MODES, LAYOUT_LABELS, normalizeLayoutMode } from './layout.js';
import { filterLogLines, renderLogHtml, countErrLines, mergeLogChunk } from './logs.js';
import { analyzeChains } from './chains.js';
import { renderTableHtml, buildTableRows } from './tables.js';
import { cleanUiPrefs, loadUiPrefs, saveUiPrefs, applyUiPrefs, DENSITY_OPTS, FONT_OPTS, VIEW_OPTS, budgetGet, budgetSet, budgetAlerted, budgetMarkAlerted } from './uiprefs.js';
import { applyFilters, matchFilter, normalizeFilter, isFilterActive, filterCount, filterSummary, filterEq, PRIORITY_OPTIONS, DAY_OPTIONS, FAILURE_OPTIONS } from './filters.js';
import { parseDetached, boardWindowPayload, detachedTitle, detachHint } from './windows.js';
import { POLL_KEY, DEFAULT_POLL_MS, normalizePollMs, isPollPaused, pollLabel, pollButtonText, pollTitle, pollMenuItems, createPoller } from './poll.js';
import { NOTIFY_SENT_KEY, NOTIFY_TITLE, NOTIFY_TEST_TEXT, normalizeNotify, notifyCfgFromForm, parseSent, collectPushes, alertNotifyText } from './notify.js';
import {
  BRIEF_KEY, BRIEF_LAST_KEY, BRIEF_TITLE, normalizeBrief, parseBrief, briefCfgFromForm,
  briefFileName, parseBriefLast, isBriefDue, recordBrief, briefLastText, briefPushText, buildBrief
} from './brief.js';
import {
  ACTION_LABELS, BLOCK_KIND_OPTIONS, actionMatrix, gateFor, buildActionPayload, confirmText,
  priorityChoices, priorityDefault, assigneeChoices, modelSelectOptions, actionDoneText,
  REVIEW_ACTION_LABELS, REVIEW_ACTION_IDS, reviewActionMatrix, gateForReview, verifyAfter
} from './task-actions.js';
import {
  validateLink, validateUnlink, linkBlockedReason,
  linkConfirm, unlinkConfirm, linkDoneText, unlinkDoneText, draftPath
} from './links.js';
import { aiModelOptions, aiSummaryArgs, aiBriefAllowed } from './aibrief.js';
import { stallSummary, stallChipText, stallTone, stallLevelLabel, stallMeta, stallRecoverCmd, stallPrefsGet, stallPrefsSet, stallAutoGet, stallAutoSet, stallScanArgs, fmtAge } from './stall.js';
import { sigSummary, sigCopyText, sigOutcomeLabel, sigAgo } from './errorsig.js';
import { buildTimeline as buildReplayTimeline, replayRange, snapshotAt, recentAt, replaySummary, nextSpeed, fmtClock as fmtReplayClock, tToPos, posToT, blockedEdges as replayBlockedEdges } from './replay.js';
import { QUERY_TARGETS, queryTemplates, queryTemplate, querySummary, queryErrorText, queryCsv, queryCsvName, queryHint, queryColKind, queryHistAdd } from './query.js';
import { parseSearch, matchSearch, searchSummary, searchSuggest } from './searchops.js';
import { auditSummary, auditRow, auditCsv, auditCsvName } from './audit.js';
import { parseHits, appendHits, hitRuleLabel, repushText, HITS_KEY } from './rulehist.js';
import { BRIEF_HIST_KEY, BRIEF_HIST_MAX, BRIEF_TEXT_MAX, weekCompare, parseBriefHist, pushBriefHist, briefHistText } from './weekcmp.js';
import { buildUsageBreakdown } from './usageinsight.js';
import { parseTemplates, upsertTemplate, removeTemplate, applyTemplate } from './templates.js';
import { PAGE_IDS, PAGE_LABELS, normalizePage, pageForKey, initialSidebarCollapsed, pageTitle, normalizeSettingsTab } from './shell.js';
import { buildDashboard, portfolioSummary, DASH_LABELS, tokenDaySeries } from './dashboard.js';
import { buildEvidenceReport, evidencePreviewHtml } from './evidence.js';
import { buildDispatchAdvice } from './dispatch.js';
import { buildPitfallTemplate, buildPitfallPrompt, extractDraftText, pitfallFileName } from './pitfall.js';
import { mountPageBackdrop } from './backdrop.js';
import { globalSearchNative as detectGlobalSearchNative, globalSearchSubtitle, nativeHitRow, globalSearchLoadingText, globalSearchEmptyText, globalSearchNoMatchText } from './global-search.js';
import { USAGE_SCOPES, normalizeUsageScope, usageScopeKey, usageScopeNote, cacheWriteText, usageErrText } from './usage-scope.js';

/* ---------- tiny dom helpers ---------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CHEV = '<svg class="chev" width="9" height="9" viewBox="0 0 10 10"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const isTauri = !!window.__TAURI_INTERNALS__;
const IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent || '');
/* 多窗口：URL 带 `?board=…&project=…&detached=1` 进来的是独立窗口（由 Rust open_board_window 建窗）。
   独立窗口只看查询串定位看板/项目，绝不写 fl.v1，避免和主窗口互相覆盖。 */
const DET = parseDetached(location.search);

const STATUS = {
  triage: ['待分诊', '◇'], todo: ['待办', '○'], scheduled: ['已排期', '◔'], ready: ['就绪', '▶'],
  running: ['执行中', '●'], blocked: ['阻塞', '⊘'], review: ['待审', '◎'], done: ['已完成', '✓'],
  cancelled: ['已取消', '✕'], archived: ['已归档', '⊟']
};

/* ---------- state ---------- */
let D = null, NM = new Map(), ACT = null;
let UI = loadUiPrefs(); /* 界面偏好：紧凑度/字号/默认视图 */
let LOGS = null; /* 抽屉日志页签缓存 {taskId, text, size, truncated, err, loading, q, errOnly} */
let DOCTOR = null; /* 环境巡检结果缓存（体检面板内手动刷新） */
let COSTDAYS = []; /* 近 30 天成本趋势缓存 */
let COSTREPORT = null; /* FlowLens-45 费用归因报告缓存 */
let COSTTAB = 'trend'; /* trend | assignee | model | project */
let AUDIT_LIST = []; /* 操作审计缓存（FlowLens-50，设置 → 审计页） */
try { const _ct = localStorage.getItem('fl.costTab'); if (['trend', 'assignee', 'model', 'project'].includes(_ct)) COSTTAB = _ct; } catch (_) { /* 忽略 */ }
let ALERT_Q = '', ALERT_KIND = ''; /* 提醒筛选：关键字 + 类型 */
let DIAG = { taskId: '', busy: false, text: '', err: '' }; /* 单卡 AI 诊断（不落盘，切换任务即失效） */
let GITC = { key: '', list: null, loading: false }; /* 关联提交缓存：key = 任务号 + 工作区 */
let EVD = { key: '', loading: false, report: '', err: '' }; /* 验收证据包缓存（只读聚合） */
let PIT = { sig: '', group: null, text: '', busy: false, err: '' }; /* 踩坑草稿编辑态 */
let boards = [], projects = [];
let rev = null, lastSyncAt = 0;
/* ---------- 外壳页面状态（阶段 1）：侧栏 6+1 页面、指挥中心范围、关注虚拟视图 ---------- */
let currentPage = 'command';
let returnPage = 'tasks';
let cmdScope = 'project';
let cmdPortTimer = 0;
let cmdPortSeq = 0;
let cmdPortCache = { key: '', data: null, at: 0 };
/* 近 7 天活动标签：任务量 / 每天消耗 tokens；token 按天数据来自各 profile state.db 的真实会话用量 */
let cmdActivityTab = 'tasks';
/* 用量口径：当前项目 / 当前看板 / 本机全部（持久化本机偏好，只影响近 7 天 tokens 口径） */
let cmdUsageScope = 'project';
try { cmdUsageScope = normalizeUsageScope(localStorage.getItem('fl.usageScope')); } catch (_) {}
let cmdTokCache = { key: '', at: 0, rows: [], err: '', meta: null };
let cmdTokLoading = '';
let cmdTokSeq = 0;
function ensureCmdTokens(force) {
  const sc = normalizeUsageScope(cmdUsageScope);
  const key = usageScopeKey(st.board, st.project, sc);
  if (!force && cmdTokCache.key === key && Date.now() - cmdTokCache.at < 30000) return;
  if (!force && cmdTokLoading === key) return;
  if (!isTauri || CUR_MODE === 'remote') {
    cmdTokCache = { key, at: Date.now(), rows: [], err: CUR_MODE === 'remote' ? 'remote' : 'local', meta: null };
    return;
  }
  cmdTokLoading = key;
  const seq = ++cmdTokSeq;
  const done = (rows, meta) => {
    if (seq !== cmdTokSeq) return;
    cmdTokCache = { key, at: Date.now(), rows: Array.isArray(rows) ? rows : [], err: '', meta: meta || null };
    cmdTokLoading = '';
    if (currentPage === 'command' && cmdScope === 'project' && usageScopeKey(st.board, st.project, sc) === key) renderCommandCenter();
  };
  const fail = e => {
    if (seq !== cmdTokSeq) return;
    cmdTokCache = { key, at: Date.now(), rows: [], err: msgOf(e), meta: null };
    cmdTokLoading = '';
    if (currentPage === 'command' && cmdScope === 'project' && usageScopeKey(st.board, st.project, sc) === key) renderCommandCenter();
  };
  if (sc === 'machine') {
    invoke('usage_machine', { days: 7 }).then(res => done(res && res.rows, res ? {
      sessions: res.sessions, attributed: res.attributedSessions, unattributed: res.unattributedSessions,
      cacheWriteReported: !!res.cacheWriteReported
    } : null)).catch(fail);
  } else if (sc === 'board') {
    invoke('usage_daily', { board: st.board, days: 7 }).then(rows => done(rows, null)).catch(fail);
  } else {
    invoke('usage_daily_project', { board: st.board, project: st.project, days: 7 }).then(rows => done(rows, null)).catch(fail);
  }
}
const st = {
  board: null, project: null, hidden: new Set(['archived']), q: '', selected: null, collapseDone: true, expandedRuns: new Set(),
  tab: 'overview', k: 1, tx: 0, ty: 0, theme: 'light', mode: 'window', view: 'flow', layout: 'chain',
  crit: true /* 画布常显关键路径高亮，默认开，存本机 fl.crit */,
  filter: normalizeFilter({}) /* 条件筛选：负责人 / 优先级 / 创建时间 / 失败次数，存本机 fl.v1 */,
  pollMs: DEFAULT_POLL_MS, /* 自动刷新间隔（1500/5000/15000/30000，0=暂停），存本机 fl.poll */
  watchOnly: false /* 任务页「★ 关注」虚拟视图：只看当前项目已关注任务，不写入 fl.v1 */
};
let LIVE = null, liveSig = '', livePolling = false;
let gitTok = 0; /* 工作区 git 现场请求序号：丢弃过期返回 */
/* 体检趋势时间窗口：7 / 30 天可切，本机偏好存 fl.trendDays，默认 7 天 */
let TREND_DAYS = 7;
try { if (Number(localStorage.getItem('fl.trendDays')) === 30) TREND_DAYS = 30; } catch (_) {}
function setTrendDays(d) {
  TREND_DAYS = Number(d) === 30 ? 30 : 7;
  try { localStorage.setItem('fl.trendDays', String(TREND_DAYS)); } catch (_) {}
}
/* ---------- 保存视图 / 关注任务 / 跨项目搜索（全在本机，不写 Hermes） ---------- */
let VIEWS = [], WATCH = [], GS_ROWS = [], GS_HITS = [], gsLoading = false, gsCache = null, gsToken = 0;
let RULES = [], SNAPS = [];
let HITS = []; /* 规则命中历史（FlowLens-51，本机 localStorage，最多 200 条） */
try { RULES = parseRules(localStorage.getItem(RULES_KEY) || '[]'); } catch (e) { RULES = []; }
try { HITS = parseHits(localStorage.getItem(HITS_KEY) || '[]'); } catch (e) { HITS = []; }
try { SNAPS = parseSnapshots(localStorage.getItem(SNAPSHOTS_KEY) || '[]'); } catch (e) { SNAPS = []; }
try { VIEWS = parseViews(localStorage.getItem(VIEWS_KEY) || '[]'); } catch (e) { VIEWS = []; }
try { WATCH = parseWatch(localStorage.getItem(WATCH_KEY) || '[]'); } catch (e) { WATCH = []; }
let L = { w: 0, h: 0, pos: {}, mode: 'chain' };
const els = new Map();
const edgeEls = new Map();
let menuEl = null;
/* 画布拖拽连边：LK = 正在拖的临时连线；LKC = 待确认的依赖弹层（新建 / 删除共用） */
let LK = null, LKC = null;

/* ---------- 动态提醒（纯本地存储，不写 Hermes） ---------- */
let ALERTS = [], alertUnread = 0, alertsEnabled = true, alertStaleMin = 60;
/* FlowLens-59：告警确认表（key → 到期 ms，确认后 2 小时内同一条不再提醒；存本机） */
let ALERT_ACKS = (() => { try { return parseAcks(localStorage.getItem(ACKS_KEY) || '', Date.now()); } catch (_) { return {}; } })();
function saveAcks() { try { localStorage.setItem(ACKS_KEY, JSON.stringify(pruneAcks(ALERT_ACKS, Date.now()))); } catch (_) {} }
try {
  const a = JSON.parse(localStorage.getItem('fl.alerts.v1') || '{}');
  if (Array.isArray(a.items)) ALERTS = a.items.filter(x => x && x.key).slice(0, 80);
  alertUnread = Math.max(0, +a.unread || 0);
  alertsEnabled = a.enabled !== false;
  alertStaleMin = [30, 60, 120, 240].includes(+a.staleMin) ? +a.staleMin : 60;
} catch (_) {}
function saveAlerts() {
  try { localStorage.setItem('fl.alerts.v1', JSON.stringify({ items: ALERTS.slice(0, 80), unread: alertUnread, enabled: alertsEnabled, staleMin: alertStaleMin })); } catch (_) {}
}
const ALERT_KINDS = { running: '开始执行', blocked: '阻塞', zombie: '僵尸认领', done: '已完成', retry: '返工', stale: '运行超时' };
function updateBell() {
  const b = $('#alertCnt'); if (!b) return;
  b.textContent = alertUnread > 99 ? '99+' : String(alertUnread);
  b.hidden = alertUnread <= 0;
  const btn = $('#alertBtn'); if (btn) btn.classList.toggle('hasunread', alertUnread > 0);
}
function saveRules() { try { localStorage.setItem(RULES_KEY, JSON.stringify(RULES)); } catch (_) {} }
function saveSnaps() { try { localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(SNAPS.slice(0, 60))); } catch (_) {} }
function renderRules() {
  const box = $('#ruleList'); if (!box) return;
  if (!RULES.length) {
    box.innerHTML = '<span class="rhint">例如「manong + 阻塞」：命中时即使应用在前台也发系统通知（本机规则，不写 Hermes）</span>';
    return;
  }
  box.innerHTML = RULES.map(r =>
    '<span class="rchip' + (r.enabled ? ' on' : '') + '">' +
    '<button class="rtog" data-tog="' + esc(r.id) + '" title="' + (r.enabled ? '点击暂停' : '点击启用') + '">' + (r.enabled ? '✓' : '○') + '</button>' +
    '<span class="rtxt">' + esc(r.assignee || '任意负责人') + ' · ' + esc(ALERT_KINDS[r.kind] || r.kind) + '</span>' +
    '<button class="rdel" data-rdel="' + esc(r.id) + '" title="删除规则">×</button></span>'
  ).join('');
}
function addRuleFromForm() {
  const who = $('#ruleWho'), kind = $('#ruleKind');
  if (!who || !kind) return;
  const rule = { assignee: who.value, kind: kind.value };
  RULES = upsertRule(RULES, rule);
  saveRules(); renderRules(); who.value = ''; who.focus();
  toast('已添加规则：' + ruleText(rule));
}
/* ---------- 告警外发（webhook）：前端做静默时段 + 最小间隔抑制，Rust 侧负责真正发 HTTP ---------- */
let NOTIFY_CFG = normalizeNotify(null); /* 通知配置只在内存（url 属凭据，不写 localStorage） */
let CUR_MODE = 'local';                 /* 当前数据源模式：'remote' 只读（不外发，设置里不显示通知区块） */
function readSentRaw() { try { return localStorage.getItem(NOTIFY_SENT_KEY) || ''; } catch (_) { return ''; } }
function saveSentMap(map) { try { localStorage.setItem(NOTIFY_SENT_KEY, JSON.stringify(map)); } catch (_) {} }
/* 只对新告警考虑外发；失败静默（warn 里不带 url / 配置） */
function pushNotifyFor(newOnes) {
  if (!isTauri || DET.detached) return;  /* 独立窗口只读展示，外发由主窗口负责，避免同一条告警推两遍 */
  if (CUR_MODE === 'remote') return;     /* 远程模式只读：不外发 */
  if (!NOTIFY_CFG || !NOTIFY_CFG.enabled) return;
  try {
    const r = collectPushes(newOnes, NOTIFY_CFG, Date.now(), parseSent(readSentRaw()));
    if (!r.push.length) return;
    saveSentMap(r.sent);
    for (const a of r.push) {
      const text = alertNotifyText(a);
      if (!text) continue;
      invoke('notify_send', { title: NOTIFY_TITLE, text }).catch(e => console.warn('通知外发失败：' + msgOf(e)));
    }
  } catch (e) { console.warn('通知外发跳过：' + msgOf(e)); }
}
function processAlerts(prevNodes, nextNodes, prevAtMs, nowMs) {
  const fresh = diffAlerts(prevNodes, nextNodes, { now: nowMs, prevNow: prevAtMs || nowMs, staleMinutes: alertStaleMin });
  if (!fresh.length) return;
  const known = new Set(ALERTS.map(a => a.key));
  // 已确认且在 2 小时抑制期内的告警：仍进历史，但不再提醒/外发
  const newOnes = fresh.filter(a => !known.has(a.key) && !isAcked(ALERT_ACKS, a.key, nowMs));
  ALERTS = mergeAlerts(ALERTS, fresh, 80);
  if (!newOnes.length) { saveAlerts(); return; }
  alertUnread += newOnes.length;
  saveAlerts(); updateBell();
  pushNotifyFor(newOnes); /* webhook 外发有自己的开关，不受下面「系统通知」开关影响 */
  if (!alertsEnabled) return;
  const hits = matchRules(newOnes, RULES);
  if (hits.length) { HITS = appendHits(HITS, hits, nowMs); saveHits(); const hm = $('#alertMask'); if (hm && !hm.hidden) renderHits(); }
  const hitKeys = new Set(hits.map(h => h.alert.key));
  hits.slice(0, 3).forEach(h => invoke('system_notify', {
    title: 'FlowLens 规则 · ' + (h.rule.assignee || '任意') + ' · ' + (ALERT_KINDS[h.rule.kind] || h.rule.kind),
    body: h.alert.text,
    id: h.alert.id || ''
  }).catch(() => {}));
  const rest = newOnes.filter(a => !hitKeys.has(a.key));
  if (document.hasFocus()) {
    const first = hits.length ? hits[0].alert : newOnes[0];
    const n = newOnes.length;
    toast((hits.length ? '规则命中 ' : '新动态 ') + (n > 1 ? n + ' 条：' : '') + first.text + (n > 1 ? ' 等' : ''));
  } else {
    rest.slice(0, 3).forEach(a => invoke('system_notify', { title: 'FlowLens · ' + (ALERT_KINDS[a.kind] || '动态'), body: a.text, id: a.id || '' }).catch(() => {}));
    if (rest.length > 3) invoke('system_notify', { title: 'FlowLens', body: '另有 ' + (rest.length - 3) + ' 条新动态' }).catch(() => {});
  }
}
function renderAlerts() {
  const body = $('#alertBody'); if (!body) return;
  if (!ALERTS.length) { body.innerHTML = '<div class="iempty">还没有动态。任务开始、阻塞、完成或运行超时时会记录在这里。</div>'; return; }
  const shown = filterAlerts(ALERTS, { q: ALERT_Q, kind: ALERT_KIND });
  if (!shown.length) { body.innerHTML = '<div class="iempty">没有匹配「' + esc(String(ALERT_Q || '').trim() || ALERT_KINDS[ALERT_KIND] || '') + '」的动态。</div>'; return; }
  const nowA = Date.now();
  body.innerHTML = shown.map(a => {
    const i = ALERTS.indexOf(a);
    const acked = isAcked(ALERT_ACKS, a.key, nowA);
    return '<div class="aroww' + (acked ? ' acked' : '') + '">' +
      '<button class="arow tone-' + esc(a.tone || '') + '" data-i="' + i + '" title="定位到任务 ' + esc(a.id || '') + '">' +
      '<i></i><div><div class="atxt">' + esc(a.text || '') + '</div><div class="ameta">' + esc(ALERT_KINDS[a.kind] || a.kind || '动态') + (a.id ? ' · ' + esc(a.id) : '') + ' · ' + fmtAgo(a.ts, nowA) + (acked ? ' · 已确认（2 小时内不再提醒）' : '') + '</div></div></button>' +
      '<button class="aack" data-ai="' + i + '" title="' + (acked ? '延长确认 2 小时' : '已知晓：2 小时内同一条告警不再重复提醒') + '">' + (acked ? '已确认' : '知晓') + '</button></div>';
  }).join('');
  $$('#alertBody .arow').forEach(b => b.addEventListener('click', () => {
    const a = ALERTS[+b.dataset.i]; if (!a) return;
    if (a.id) { closeAlerts(true); openTaskAnywhere(a.id); }
    else { closeAlerts(); toast('这条动态没有关联任务号'); }
  }));
  $$('#alertBody .aack').forEach(b => b.addEventListener('click', ev => {
    ev.stopPropagation();
    const a = ALERTS[+b.dataset.ai]; if (!a) return;
    ALERT_ACKS = ackKey(ALERT_ACKS, a.key, Date.now());
    saveAcks(); renderAlerts();
    toast('已确认，2 小时内不再重复提醒这一条');
  }));
}
function saveHits() { try { localStorage.setItem(HITS_KEY, JSON.stringify(HITS)); } catch (_) {} }
function hitTime(ts) {
  const d = new Date(Number(ts) || 0); const p = x => String(x).padStart(2, '0');
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function renderHits() {
  const sub = $('#hitSub'); if (sub) sub.textContent = '规则命中历史 · 共 ' + HITS.length + ' 条（最多保留 200 条）';
  const box = $('#hitList'); if (!box) return;
  if (!HITS.length) { box.innerHTML = '<div class="ahempty">还没有命中：自定义规则（上方）命中新动态时会在这里留一条，可重推和定位。</div>'; return; }
  box.innerHTML = HITS.slice(0, 30).map((h, i) =>
    '<div class="ahrow"><span class="aht">' + esc(hitTime(h.ts)) + '</span>' +
    '<span class="ahk">' + esc(hitRuleLabel(h)) + '</span>' +
    '<span class="ahtxt" title="' + esc(h.text) + '">' + esc(h.text) + '</span>' +
    '<button class="btn sm" data-hrep="' + i + '" title="再发一次系统通知">重推</button>' +
    '<button class="btn sm" data-hloc="' + i + '" title="定位到该任务">定位</button></div>'
  ).join('');
}
function openAlerts() {
  closeMenu();
  alertUnread = 0; saveAlerts(); updateBell();
  const cb = $('#alertSys'); if (cb) cb.checked = alertsEnabled;
  const sel = $('#alertStale'); if (sel) sel.value = String(alertStaleMin);
  // 类型下拉始终列出全部预定义类型（不只当前出现过的），避免数据里只有一种时下拉只剩一项
  const ak = $('#alertKind');
  if (ak) {
    ak.innerHTML = '<option value="">全部类型</option>' + Object.keys(ALERT_KINDS).map(k => '<option value="' + esc(k) + '">' + esc(ALERT_KINDS[k]) + '</option>').join('');
    ak.value = ALERT_KINDS[ALERT_KIND] ? ALERT_KIND : '';
    if (!ALERT_KINDS[ALERT_KIND]) ALERT_KIND = '';
  }
  const as = $('#alertSearch'); if (as) as.value = ALERT_Q;
  const sub = $('#alertSub');
  if (sub) sub.textContent = '最近的任务状态变化（保存在本机） · 共 ' + ALERTS.length + ' 条';
  renderAlerts();
  renderRules();
  renderHits();
  $('#alertMask').hidden = false;
  showPage('activity');
  const rw = $('#ruleWho'); if (rw) setTimeout(() => rw.focus(), 0);
}
function closeAlerts(stay) { const m = $('#alertMask'); if (m) m.hidden = true; if (!stay) backFromPage('activity'); }

/* ---------- 项目总览（跨项目，已并入指挥中心「项目总览」范围；弹窗保留兼容） ---------- */
let portLoading = false;
function closePortfolio() { const m = $('#portMask'); if (m) m.hidden = true; }
async function openPortfolio() {
  closeMenu();
  cmdScope = 'portfolio';
  if (currentPage === 'command') renderCommandCenter();
  else navigate('command', { scope: 'portfolio' });
}
async function loadPortfolio() {
  if (portLoading) return;
  portLoading = true;
  const body = $('#portBody');
  body.innerHTML = '<div class="iempty">正在读取 ' + projects.length + ' 个项目…</div>';
  try {
    const rows = await Promise.all(projects.map(async p => {
      try { return { p, d: await invoke('get_flow', { board: st.board, project: p.id }) }; }
      catch (e) { return { p, err: String(e && e.message ? e.message : e) }; }
    }));
    let tot = 0, sumDone = 0, sumRun = 0, sumBlk = 0, sumRev = 0, fail = 0;
    for (const r of rows) {
      if (r.err) { fail++; continue; }
      for (const n of (r.d.nodes || [])) {
        if (n.boundary || n.status === 'archived') continue;
        tot++;
        if (n.status === 'done') sumDone++;
        else if (n.status === 'running') sumRun++;
        else if (n.status === 'blocked') sumBlk++;
        else if (n.status === 'review') sumRev++;
      }
    }
    body.innerHTML = '<div class="psum"><b>合计</b> 完成 ' + sumDone + '/' + tot + '（' + Math.round(tot ? sumDone / tot * 100 : 0) + '%） · 执行中 ' + sumRun + ' · 阻塞 ' + sumBlk + ' · 待审 ' + sumRev + (fail ? ' · 读取失败 ' + fail + ' 个项目' : '') + '</div>' +
      rows.map(({ p, d, err }) => {
      if (err) return '<div class="prow"><div class="pname"><b>' + esc(p.name) + '</b><span>' + esc(p.slug || p.id) + '</span></div><span class="perr">读取失败：' + esc(err) + '</span></div>';
      const ns = (d.nodes || []).filter(n => !n.boundary);
      const c = {};
      for (const n of ns) c[n.status] = (c[n.status] || 0) + 1;
      const arch = c.archived || 0;
      const total = ns.length - arch;
      const done = c.done || 0, run = c.running || 0, blk = c.blocked || 0, rev = c.review || 0;
      const pend = (c.ready || 0) + (c.todo || 0) + (c.scheduled || 0) + (c.triage || 0);
      const pct = v => (total ? (v / total * 100) : 0).toFixed(1) + '%';
      const segs = ['done', 'cancelled', 'running', 'blocked', 'review', 'ready', 'todo', 'scheduled', 'triage'].filter(k => c[k]).map(k => '<i class="' + k + '" style="width:' + pct(c[k]) + '"></i>').join('');
      const tags = [];
      if (run) tags.push(run + ' 执行中');
      if (blk) tags.push(blk + ' 阻塞');
      if (rev) tags.push(rev + ' 待审');
      if (pend) tags.push(pend + ' 待办');
      const cur = p.id === st.project;
      return '<button class="prow' + (cur ? ' cur' : '') + '" data-pid="' + esc(p.id) + '">' +
        '<div class="pname"><b>' + esc(p.name) + '</b><span>' + esc(p.slug || p.id) + '</span></div>' +
        '<div class="pprog"><div class="obar">' + segs + '</div><span class="pmeta">' + done + '/' + total + ' · ' + Math.round(total ? done / total * 100 : 0) + '%</span></div>' +
        '<span class="pmeta">' + esc(tags.join(' · ') || '—') + '</span>' +
        (cur ? '<span class="ptag">当前</span>' : '') + '</button>';
    }).join('') || '<div class="iempty">这个看板下没有注册项目</div>';
    $$('#portBody .prow[data-pid]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.pid;
      closePortfolio();
      if (id !== st.project) switchProject(id);
    }));
  } catch (e) {
    body.innerHTML = '<div class="iempty">读取失败：' + esc(String(e && e.message ? e.message : e)) + '</div>';
  } finally { portLoading = false; }
}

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
  // 独立窗口不写 fl.v1：看板/项目由查询串决定，写回会覆盖主窗口的当前选择
  if (DET.detached) return;
  try {
    localStorage.setItem('fl.v1', JSON.stringify({ board: st.board, project: st.project, theme: st.theme, hidden: Array.from(st.hidden), collapseDone: st.collapseDone, filter: normalizeFilter(st.filter) }));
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
  if (DET.detached) document.title = detachedTitle(D.board, p && p.name);
  $('#crumb').innerHTML =
    '<button class="sel" id="boardBtn" title="切换看板"><span class="k">看板</span><b>' + esc(D.board) + '</b>' + CHEV + '</button>' +
    '<span class="slash">/</span>' +
    '<button class="sel" id="projectBtn" title="切换项目"><span class="proj-dot"></span><b>' + esc(p.name) + '</b>' + CHEV + '</button>' +
    (DET.detached ? '<span class="dettag" title="独立窗口：按本窗口的看板/项目只读展示，不写主窗口的当前选择">独立窗口</span>' : '');
  $('#boardBtn').addEventListener('click', e => { e.stopPropagation(); openBoardMenu($('#boardBtn')); });
  $('#projectBtn').addEventListener('click', e => { e.stopPropagation(); openProjectMenu($('#projectBtn')); });

  const c = D.counts;
  const total = c.total - (c.archived || 0);
  const done = c.done || 0, running = c.running || 0;
  const pct = v => (total ? (v / total * 100) : 0).toFixed(1) + '%';
  const segs = ['done', 'cancelled', 'running', 'blocked', 'review', 'ready', 'scheduled', 'todo', 'triage'].filter(k => c[k]).map(k => '<i class="' + k + '" style="width:' + pct(c[k]) + '"></i>').join('');
  $('#overview').innerHTML =
    '<div class="obar" title="项目进度（不含归档）">' + segs + '</div>' +
    '<span class="otext"><b>' + done + '</b> / ' + total + ' 已完成</span>' +
    (running ? '<span class="runpill"><i></i>' + running + ' 执行中</span>' : '');
  renderCostChip();
}

/* 顶栏费用 chip：本看板任务累计 token 成本（只读，随 get_flow 每次刷新更新；没有任何 usage 数据时隐藏） */
function renderCostChip() {
  const el = $('#costChip');
  if (!el) return;
  const s = sumCostUsd((D && D.nodes) || []);
  if (!s.has) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.textContent = fmtChipCost(s.total);
  el.title = '本看板任务累计 token 成本：$' + s.total.toFixed(4) + '（只读汇总各 profile 的会话用量，不写回 Hermes）';
}

/* ---------- dropdown menus ---------- */
function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
function openMenu(anchor, title, items, onPick) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = '<div class="mhead">' + esc(title) + '</div>' + items.map((it, i) => {
    const cls = (it.on ? 'on' : '') + (it.cls ? ' ' + it.cls : '');
    const main = '<button data-i="' + i + '" class="' + cls + '">' + it.html + '</button>';
    // 带附加动作（如「在新窗口打开」）的项：主按钮 + 右侧小按钮并排（button 不能套 button）
    return it.act
      ? '<div class="mrow">' + main + '<button class="mact" data-act="' + i + '" title="' + esc(it.act.title || '') + '" aria-label="' + esc(it.act.title || '') + '">⧉</button></div>'
      : main;
  }).join('');
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 360)) + 'px';
  m.style.top = (r.bottom + 6) + 'px';
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act != null) {
      // 附加动作不切当前看板 / 项目：只弹新窗口，不动主窗口状态
      e.stopPropagation();
      const it = items[+b.dataset.act];
      closeMenu();
      if (it && it.act && it.act.run) it.act.run(it);
      return;
    }
    const it = items[+b.dataset.i];
    closeMenu();
    onPick(it);
  });
  menuEl = m;
}
document.addEventListener('pointerdown', e => {
  if (menuEl && !menuEl.contains(e.target) && !e.target.closest('.sel')) closeMenu();
  const fp = $('#filterPop');
  if (fp && !fp.hidden && !fp.contains(e.target) && !e.target.closest('#filterBtn')) closeFilterPop();
});
window.addEventListener('resize', () => { closeMenu(); closeFilterPop(); });

function boardTotal(b) { return b.statuses.reduce((a, s) => a + s.count, 0); }
function openBoardMenu(anchor) {
  const items = boards.map(b => ({
    html: '<b>' + esc(b.slug) + '</b><span class="cnt">' + boardTotal(b) + ' 任务</span>',
    on: b.slug === st.board, slug: b.slug,
    // ⧉：把该看板弹成独立窗口，不切当前看板
    act: isTauri ? { title: detachHint(b.slug), run: () => openBoardWindow(b.slug, null) } : undefined
  }));
  items.push({ html: '<b>看板总览…</b><span class="cnt">' + boards.length + ' 个看板</span>', cls: 'allboards', overview: true });
  items.push({ html: '<b>＋ 新建看板…</b><span class="cnt">创建后切换</span>', cls: 'newboard', newBoard: true });
  openMenu(anchor, '切换看板', items, it => {
    if (it.overview) { openAllBoards(); return; }
    if (it.newBoard) { openNewBoard(); return; }
    if (it.slug !== st.board) switchBoard(it.slug);
  });
}
function openProjectMenu(anchor) {
  const list = projects.length ? projects : [];
  const items = [{ html: '<b>项目总览</b><span class="sub">O</span>', all: true }];
  /* 当前项目弹独立窗口（看板 + 项目一起带过去），多屏常驻用 */
  if (isTauri && st.project) {
    const cur = list.find(p => p.id === st.project);
    items.push({
      html: '<b>⧉ 在新窗口打开当前项目</b><span class="sub">' + esc((cur ? cur.name : st.project) + ' · 独立窗口') + '</span>',
      detachCur: true, cls: 'detachcur'
    });
  }
  if (list.length) {
    list.forEach(p => items.push({
      html: '<b>' + esc(p.name) + '</b><span class="sub">' + esc(p.slug) + '</span>',
      on: p.id === st.project, id: p.id,
      act: isTauri ? { title: detachHint(p.name), run: () => openBoardWindow(st.board, p.id) } : undefined
    }));
  } else {
    items.push({ html: '<span class="sub">这个看板下还没有注册项目</span>', empty: true });
  }
  items.push({ html: '<b>＋ 新建项目…</b><span class="cnt">创建后切换</span>', cls: 'newproject', newProject: true });
  openMenu(anchor, '切换项目', items, it => {
    if (it.empty) return;
    if (it.detachCur) { openBoardWindow(st.board, st.project); return; }
    if (it.newProject) { openNewProject(); return; }
    if (it.all) openPortfolio(); else if (it.id !== st.project) switchProject(it.id);
  });
}

/* ---------- 多窗口：把某个看板 / 项目弹成独立窗口（Rust 建窗，全程只读，不写 Hermes） ---------- */
async function openBoardWindow(board, project) {
  if (!isTauri) { toast('独立窗口只在桌面应用里可用'); return; }
  const payload = boardWindowPayload(board, project);
  if (!payload.board) { toast('没有可打开的看板'); return; }
  try {
    await invoke('open_board_window', payload);
    toast('已在新窗口打开 ' + payload.board + (payload.project ? '（当前项目）' : ''));
  } catch (e) {
    toast('打开独立窗口失败：' + msgOf(e));
  }
}

/* ---------- chips ---------- */
function buildChips() {
  const order = ['done', 'cancelled', 'running', 'review', 'blocked', 'scheduled', 'ready', 'todo', 'triage', 'archived'];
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
    if (!st.collapseDone) { st.collapseDone = true; st.expandedRuns.clear(); }
    else if (st.expandedRuns.size) st.expandedRuns.clear();
    else { st.collapseDone = false; st.expandedRuns.clear(); }
    saveState(); relayout(true);
  });
  updateFilterUi();
}

/* ---------- 条件筛选：负责人 / 优先级 / 创建时间 / 失败次数（可组合，本机） ---------- */
// 画布与时间线的可见节点 = 先过条件筛选，再过状态 chip；D.nodes 本体不动，
// 所以体检、CSV / Markdown / Mermaid 导出仍是全量数据（与状态 chip 口径一致），
// PNG / SVG 导出反映当前画布（L.vis）。
function filteredNodes() {
  if (!D) return [];
  return applyFilters(D.nodes, st.filter, Date.now())
    .filter(n => !st.hidden.has(n.status))
    .filter(n => !st.watchOnly || isWatched(st.board, st.project, n.id));
}
function nodeHiddenByFilter(n) {
  if (!n) return false;
  if (st.watchOnly && !isWatched(st.board, st.project, n.id)) return true;
  return !st.hidden.has(n.status) && isFilterActive(st.filter) && !matchFilter(n, st.filter, Date.now());
}
let filterAssigneesSig = '';
function fillFilterOptions() {
  const a = $('#fAssignee');
  if (a) {
    const seen = new Set(KNOWN_ASSIGNEES);
    for (const n of ((D && D.nodes) || [])) if (n.assignee) seen.add(n.assignee);
    if (st.filter.assignee) seen.add(st.filter.assignee);
    const list = Array.from(seen).sort();
    const sig = list.join('\u0001');
    if (!a.options.length || sig !== filterAssigneesSig) {
      filterAssigneesSig = sig;
      a.innerHTML = '<option value="">全部</option>' + list.map(x => '<option value="' + esc(x) + '">' + esc(x) + '</option>').join('');
    }
  }
  const p = $('#fPriority');
  if (p && !p.options.length) p.innerHTML = PRIORITY_OPTIONS.map(o => '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>').join('');
  const d = $('#fDays');
  if (d && !d.options.length) d.innerHTML = DAY_OPTIONS.map(o => '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>').join('');
  const f = $('#fFailures');
  if (f && !f.options.length) f.innerHTML = FAILURE_OPTIONS.map(o => '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>').join('');
  syncFilterControls();
}
function syncFilterControls() {
  const v = normalizeFilter(st.filter);
  const a = $('#fAssignee'); if (a) a.value = v.assignee;
  const p = $('#fPriority'); if (p) p.value = v.priority;
  const d = $('#fDays'); if (d) d.value = String(v.days);
  const f = $('#fFailures'); if (f) f.value = v.failures;
  const tip = $('#filterPopTip');
  if (tip) tip.textContent = isFilterActive(v)
    ? '已生效：' + filterSummary(v) + '（只影响画布与时间线显示）'
    : '未设置条件：显示全部节点。条件只影响画布与时间线显示，不改体检与导出数据口径';
}
function updateFilterUi() {
  const v = normalizeFilter(st.filter);
  const n = filterCount(v);
  const btn = $('#filterBtn');
  if (btn) {
    btn.classList.toggle('on', n > 0);
    btn.title = n > 0 ? ('筛选（' + n + ' 项生效）：' + filterSummary(v)) : '筛选：负责人 / 优先级 / 创建时间 / 失败次数（可组合，本机）';
  }
  const cnt = $('#filterCnt');
  if (cnt) { cnt.textContent = String(n); cnt.hidden = n === 0; }
  const chip = $('#filterChip');
  const txt = $('#filterTxt');
  if (txt) txt.textContent = n ? filterSummary(v) : '';
  if (chip) chip.hidden = n === 0;
  fillFilterOptions();
}
function openFilterPop() {
  const pop = $('#filterPop'), btn = $('#filterBtn');
  if (!pop || !btn) return;
  closeMenu();
  fillFilterOptions();
  pop.hidden = false;
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth || 330, h = pop.offsetHeight || 190;
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  pop.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - h - 8)) + 'px';
}
function closeFilterPop() { const p = $('#filterPop'); if (p) p.hidden = true; }
// 过滤条件变化：只重算当前视图与概要 chip，不重新拉数据（刷新仍按全量数据口径）
function applyFilterChange() {
  updateFilterUi();
  relayout(true);
  applySearch();
}
function setFilterField(key, value) {
  st.filter = normalizeFilter(Object.assign({}, st.filter, { [key]: value }));
  saveState();
  applyFilterChange();
}
function clearFilter() {
  if (!isFilterActive(st.filter)) { syncFilterControls(); return; }
  st.filter = normalizeFilter({});
  saveState();
  applyFilterChange();
  toast('已清空筛选条件');
}

/* ---------- node DOM ---------- */
function liveRow() {
  if (!ACT || !ACT.session || ACT.session.ended) return '';
  const since = ACT.session.lastActivityAt;
  const desc = (ACT.session.lastActivityDesc || '').toLowerCase();
  const text = desc.indexOf('receiving') >= 0 ? '模型响应生成中…' : (desc.indexOf('tool') >= 0 ? '正在执行工具…' : '等待模型响应…');
  // 注意：类名不能用 live —— 会撞上左侧活动会话侧栏的 .live（position:absolute/width:292px）样式
  return '<div class="fi running cur"><span class="ic"><span class="spin"></span></span><span class="tx">' + esc(text) + '</span><span class="dur" data-live="' + since + '">' + fmtClock(nowS() - since) + '</span></div>';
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
  /* 连接点：hover 显示的圆点，按住拖到另一个节点上建立依赖（本机模式；远程模式置灰并给提示） */
  const lkWhy = linkLockReason();
  const dot = '<div class="lkdot' + (lkWhy ? ' off' : '') + '" title="' + esc(lkWhy || '按住拖到另一个节点：把当前任务设为对方的父任务') + '" aria-hidden="true"></div>';
  return '<div class="nh"><span class="pill"><i class="pdot"></i>' + esc(lbl) + '</span><span class="nid">' + esc(n.id) + '</span>' +
    (dur ? '<span class="ndur" data-since="' + (run ? n.startedAt : '') + '" data-until="' + (run ? '' : (n.completedAt || '')) + '">' + dur + '</span>' : '') + '</div>' +
    '<div class="ntitle">' + esc(n.title) + '</div>' +
    '<div class="nmeta">' + meta + '</div>' + feed + more + dot;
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
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', statusLabel(n) + ' ' + n.id + ' ' + n.title);
    el.addEventListener('click', ev => { ev.stopPropagation(); selectNode(n.id); });
    /* 连接点：pointerdown 起手拖连线，拦住冒泡（别触发选中 / 画布平移），click 也别让节点收走 */
    const dot = el.querySelector('.lkdot');
    if (dot) {
      dot.addEventListener('pointerdown', ev => { ev.stopPropagation(); ev.preventDefault(); beginLink(n.id, ev); });
      dot.addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); });
    }
    el.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); jumpToNode(n.id); }
      else if (ev.key === 'Escape') { closeDrawer(); }
    });
    layer.appendChild(el);
    els.set(n.id, el);
  }
}

/* ---------- layout（坐标计算在 layout.js，这里只负责连线与重排） ---------- */
/* 布局切换：链式 / 分层 / 泳道 / 径向，选择存本机 fl.layout */
function layoutAvail() {
  const c = $('#canvas');
  const cw = (c && c.clientWidth) || 0, ch = (c && c.clientHeight) || 0;
  return { width: Math.max(900, cw || 0), height: Math.max(600, ch || 0) };
}
function applyLayoutLabel() {
  const b = $('#layoutBtn');
  if (!b) return;
  b.textContent = '布局：' + (LAYOUT_LABELS[st.layout] || LAYOUT_LABELS.chain);
  b.title = '流程布局：链式 / 分层 / 泳道 / 径向（点击选择，存本机 fl.layout）';
}
function setLayout(mode) {
  const next = normalizeLayoutMode(mode);
  st.layout = next;
  try { localStorage.setItem('fl.layout', next); } catch (_) { /* ignore */ }
  applyLayoutLabel();
  if (D) relayout(true);
  else renderMinimap();
  toast('已切换布局：' + (LAYOUT_LABELS[next] || next));
}
function openLayoutMenu() {
  const anchor = $('#layoutBtn');
  if (!anchor) return;
  const desc = { chain: '按依赖顺序单链折行（默认）', tree: '按依赖深度分层，层内均布', lanes: '按状态分列，一列一个状态', radial: '按依赖深度同心环，起点居中' };
  const items = LAYOUT_MODES.map(m => ({
    html: '<div class="mwrap"><b>' + esc(LAYOUT_LABELS[m]) + '</b><span class="msub">' + esc(desc[m]) + '</span></div>' +
      '<span class="kbd">' + (st.layout === m ? '当前' : '') + '</span>',
    on: st.layout === m, mode: m
  }));
  openMenu(anchor, '流程布局', items, it => {
    if (!it || !it.mode) return;
    if (it.mode === st.layout) { toast('已经是「' + LAYOUT_LABELS[it.mode] + '」布局'); return; }
    setLayout(it.mode);
  });
}
/* 关键路径高亮：复用体检同一口径 criticalPathSet，筛选条 chip 开关存本机 fl.crit */
function critSets() {
  if (!st.crit || !D) return { nodes: new Set(), edges: new Set() };
  return criticalPathSet(D.nodes || [], D.edges || []);
}
function applyCritChip() {
  const el = $('#critChip');
  if (!el) return;
  el.classList.toggle('on', !!st.crit);
  el.setAttribute('aria-pressed', st.crit ? 'true' : 'false');
  el.title = (st.crit ? '关键路径高亮：开' : '关键路径高亮：关') + '（点击切换，存本机 fl.crit）· 剩余未完成任务的最长依赖链';
}
function applyCrit() {
  const cp = critSets();
  for (const [id, el] of els) {
    if (id.startsWith('agg:')) { el.classList.remove('crit'); continue; }
    el.classList.toggle('crit', cp.nodes.has(id));
  }
  for (const [key, p] of edgeEls) p.classList.toggle('critEdge', cp.edges.has(key));
}
function setCrit(on) {
  st.crit = !!on;
  try { localStorage.setItem('fl.crit', st.crit ? '1' : '0'); } catch (_) { /* ignore */ }
  applyCritChip();
  applyCrit();
}
/* 连线路径统一在 layout.js 的 edgePath（画布与导出共用同一份走线规则） */
function edgeD(s, d, mode) { return { d: edgePath(s, d, mode) }; }
function drawEdges(es) {
  const svg = $('#edges');
  svg.setAttribute('width', L.w); svg.setAttribute('height', L.h);
  svg.setAttribute('viewBox', '0 0 ' + L.w + ' ' + L.h);
  let html = '<defs>' +
    '<marker id="m-base" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8"/></marker>' +
    '<marker id="m-active" class="m-active" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8"/></marker>' +
    '<marker id="m-muted" class="m-muted" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.2 1.2 6.6 4 1.2 6.8"/></marker>' +
    '</defs>';
  const canEdit = linkEditsAllowed();
  for (const e of es) {
    const s = L.pos[e.source], d = L.pos[e.target];
    if (!s || !d) continue;
    const tn = NM.get(e.target) || (e.target.startsWith('agg:') ? { status: e.target.indexOf('archived') >= 0 ? 'archived' : 'done' } : null);
    if (!tn) continue;
    let cls = 'edge', m = 'm-base';
    if (tn.status === 'running' && !tn.orphan) { cls += ' active'; m = 'm-active'; }
    else if (['todo', 'scheduled', 'triage', 'archived'].indexOf(tn.status) >= 0) { cls += ' muted'; m = 'm-muted'; }
    else if (tn.status === 'done') { cls += ' done'; }
    if (e.boundary) { cls += ' bdry'; m = tn.status === 'done' ? 'm-muted' : m; }
    const g = edgeD(s, d, L.mode);
    /* 本机模式：给真实任务之间的边加一条透明宽命中区，hover 时浮出 × 删除按钮；聚合节点/折叠边不给删 */
    const liveEnds = !String(e.source).startsWith('agg:') && !String(e.target).startsWith('agg:') && NM.has(e.source) && NM.has(e.target);
    const hit = canEdit && liveEnds ? '<path class="edgehit" d="' + g.d + '"/>' : '';
    html += '<g class="edgeg' + (hit ? '' : ' noedit') + '" data-src="' + e.source + '" data-tgt="' + e.target + '">' + hit +
      '<path class="' + cls + '" d="' + g.d + '" marker-end="url(#' + m + ')" data-src="' + e.source + '" data-tgt="' + e.target + '"/></g>';
  }
  svg.innerHTML = html;
  edgeEls.clear();
  $$('#edges path.edge').forEach(p => edgeEls.set(p.dataset.src + '>' + p.dataset.tgt, p));
  if (canEdit) placeEdgeDeletes();
}
/* 给每条可删的边在路径中点挂一个 × 按钮（SVG 的 getPointAtLength 拿真实曲线中点，不走形） */
function placeEdgeDeletes() {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  $$('#edges .edgeg').forEach(g => {
    if (g.classList.contains('noedit')) return;
    const p = g.querySelector('path.edge');
    if (!p || !p.getTotalLength) return;
    let x = 0, y = 0;
    try {
      const len = p.getTotalLength();
      const pt = p.getPointAtLength(len / 2);
      x = pt.x; y = pt.y;
    } catch (_) { return; }
    const src = g.dataset.src, tgt = g.dataset.tgt;
    const del = document.createElementNS(SVG_NS, 'g');
    del.setAttribute('class', 'edel');
    del.setAttribute('data-src', src);
    del.setAttribute('data-tgt', tgt);
    del.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ')');
    del.setAttribute('aria-label', '删除依赖 ' + src + ' → ' + tgt);
    del.innerHTML = '<title>删除依赖：' + esc(src) + ' → ' + esc(tgt) + '</title><circle r="9"/><path d="M-3.2-3.2 3.2 3.2M3.2-3.2-3.2 3.2"/>';
    g.appendChild(del);
  });
}
/* ---------- 折叠已完成区段（仅线性链） ---------- */
function collapseChain(vis, es) {
  return foldChain(vis, es, { enabled: st.collapseDone, expanded: st.expandedRuns });
}
function aggHTML(n) {
  const label = n.status === 'archived' ? '已归档' : '已完成';
  return '<div class="nh"><span class="pill"><i class="pdot"></i>' + label + '</span><span class="nid">+' + n.count + '</span></div>' +
    '<div class="ntitle">' + esc(n.title) + '</div><div class="nmeta"><span>点击展开这 ' + n.count + ' 个任务</span></div>';
}
function relayout(refit) {
  if (!D) return;
  const vis = filteredNodes();
  const ids = new Set(vis.map(n => n.id));
  let es = D.edges.filter(e => ids.has(e.source) && ids.has(e.target));
  const col = collapseChain(vis, es);
  let rvis = col ? col.nodes : vis;
  if (col) es = col.edges;
  // 大看板（>400 节点）：折叠链不适用时，把已完成/已归档的老任务聚成簇（FlowLens-52）
  const big = col ? null : bigBoardAgg(rvis, es, { expanded: st.expandedRuns });
  if (big) { rvis = big.nodes; es = big.edges; }
  const rids = new Set(rvis.map(n => n.id));
  for (const [id, el] of Array.from(els)) {
    if (!rids.has(id)) { if (id.startsWith('agg:')) { el.remove(); els.delete(id); } else el.style.display = 'none'; }
  }
  for (const n of rvis) {
    let el = els.get(n.id);
    if (!el && n.agg) {
      const label = n.status === 'archived' ? '已归档' : '已完成';
      el = document.createElement('article');
      el.className = 'node st-' + (n.status === 'archived' ? 'archived' : 'done') + ' agg';
      el.dataset.id = n.id;
      el.innerHTML = aggHTML(n);
      el.title = '展开 ' + n.count + ' 个' + label + '任务';
      const expand = ev => { ev.stopPropagation(); for (const id of aggExpandIds(n)) st.expandedRuns.add(id); relayout(true); };
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', '展开 ' + n.count + ' 个' + label + '任务');
      el.addEventListener('click', expand);
      el.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); expand(ev); } });
      $('#nodes').appendChild(el);
      els.set(n.id, el);
    }
    if (!el) continue;
    el.style.display = '';
    n._w = el.offsetWidth; n._h = el.offsetHeight;
  }
  L = computeLayout(rvis, es, Object.assign({ mode: st.layout }, layoutAvail()));
  // L.mode 取 computeLayout 的返回值（chain / layered / tree / lanes / radial），画布与导出都按它选走线；当前布局模式看 st.layout
  L.vis = rvis; L.visEdges = es; L.collapsed = col ? col.collapsed : 0; L.bigAgg = big ? big.collapsed : 0;
  for (const n of rvis) { const p = L.pos[n.id], el = els.get(n.id); if (!p || !el) continue; el.style.left = p.x + 'px'; el.style.top = p.y + 'px'; }
  // drawEdges 依赖 NM 查状态；聚合节点的状态也是 done
  drawEdges(es);
  applyCrit();
  updateCollapseChip();
  if (refit !== false) fit();
  if (st.selected) hotEdges(st.selected);
  applySearch();
  renderMinimap();
  updateFilterEmpty(rvis.length);
  if (RP.on) replayPaint();
}
// 条件筛选把节点全筛掉时给个空态提示（画布上没有任何节点，容易以为数据丢了）
function updateFilterEmpty(shown) {
  const box = $('#filterEmpty');
  if (!box) return;
  const show = !!D && shown === 0 && isFilterActive(st.filter);
  box.hidden = !show;
  if (!show) return;
  const sub = $('#filterEmptySub');
  if (sub) sub.textContent = '全部 ' + D.nodes.length + ' 个任务都被当前条件筛掉，状态 chip 与条件筛选可叠加';
  // 在「没被活动会话面板挡住」的区域里居中
  const stage = document.querySelector('.stage'), live = $('#live');
  if (stage) {
    const sr = stage.getBoundingClientRect();
    if (sr.width) {
      let left = sr.width / 2;
      if (live && !live.hidden && live.offsetWidth) {
        const lr = live.getBoundingClientRect();
        if (lr.right > sr.left && lr.right < sr.right) left = lr.right - sr.left + (sr.right - lr.right) / 2;
      }
      box.style.left = Math.round(left) + 'px';
    }
  }
}
function updateCollapseChip() {
  const el = $('#collapseChip');
  if (!el) return;
  el.hidden = false;
  const big = (L && L.bigAgg) || 0;
  if (!st.collapseDone && !big) {
    el.classList.remove('on');
    el.innerHTML = '折叠已完成：关';
    el.title = '点击开启：连续已完成任务折叠为一个聚合节点';
    return;
  }
  el.classList.add('on');
  const n = (L && L.collapsed) || 0;
  if (big) {
    el.innerHTML = st.expandedRuns.size ? '↺ 重新折叠已完成' : ('✓ 已折叠 ' + (n + big) + ' 张（大看板聚合）');
    el.title = '节点超过 400：已完成/已归档老任务自动聚合成簇，点击簇可展开';
    return;
  }
  el.innerHTML = st.expandedRuns.size ? '↺ 重新折叠已完成' : (n ? ('✓ 已折叠 ' + n + ' 张已完成') : '折叠已完成：开');
  el.title = st.expandedRuns.size ? '把展开的已完成区段重新折叠' : '连续已完成任务已折叠为聚合节点，点击聚合节点可整段展开';
}

/* ---------- view ---------- */
function applyView() {
  const vp = $('#viewport');
  vp.style.transform = 'translate(' + st.tx + 'px,' + st.ty + 'px) scale(' + st.k + ')';
  const c = $('#canvas');
  c.style.backgroundSize = (22 * st.k) + 'px ' + (22 * st.k) + 'px';
  c.style.backgroundPosition = st.tx + 'px ' + st.ty + 'px';
  $('#zoomPct').textContent = Math.round(st.k * 100) + '%';
  updateMinimapView();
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
  const dr = document.body.classList.contains('drawer-open') ? 390 : 0;
  const aw = Math.max(180, c.clientWidth - off - dr);
  if (targetK) st.k = targetK;
  st.tx = off + aw / 2 - (p.x + p.w / 2) * st.k;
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

/* ---------- 视图切换：流程图 / 时间线（甘特） ---------- */
// 只切换覆盖层与按钮状态；流程图 DOM/布局保持在下面不销毁，切回时原样继续用。
function setView(v) {
  const next = (v === 'timeline' || v === 'table') ? v : 'flow';
  st.view = next;
  try { localStorage.setItem('fl.view', next); } catch (_) { /* ignore */ }
  if (next !== 'flow') closeDrawer();
  if (next === 'timeline') renderTimeline();
  if (next === 'table') renderTableView();
  applyViewMode();
}
function applyViewMode() {
  const tl = st.view === 'timeline', tb = st.view === 'table';
  document.body.classList.toggle('view-timeline', tl);
  document.body.classList.toggle('view-table', tb);
  const box = $('#timeline'); if (box) box.hidden = !tl;
  const tbox = $('#tableview'); if (tbox) tbox.hidden = !tb;
  const bf = $('#viewFlowBtn'), bt = $('#viewTimelineBtn'), bx = $('#viewTableBtn');
  if (bf) { bf.classList.toggle('on', !tl && !tb); bf.setAttribute('aria-pressed', String(!tl && !tb)); }
  if (bt) { bt.classList.toggle('on', tl); bt.setAttribute('aria-pressed', String(tl)); }
  if (bx) { bx.classList.toggle('on', tb); bx.setAttribute('aria-pressed', String(tb)); }
  if (!tl && !tb) applyView();
}
/* 表格视图：渲染当前筛选后的任务（与画布可见口径一致）；点行在流程图中定位。 */
function renderTableView() {
  const box = $('#tableview'); if (!box || !D) return;
  box.innerHTML = '<div class="twrap" role="table" aria-label="任务表格">' + renderTableHtml(filteredNodes(), Date.now()) + '</div>';
}
function fmtTs(ms) {
  if (!ms) return '';
  const d = new Date(ms), p = n => String(n).padStart(2, '0');
  return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function fmtClockMs(ms) {
  const d = new Date(ms), p = n => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes());
}
function tlTicks(min, max) {
  // 同一天只显示 HH:mm（刻度密一些也不挤）；跨天显示 MM-DD HH:mm 并把刻度降到 3 个，避免窄屏标签重叠
  const sameDay = new Date(min).toDateString() === new Date(max).toDateString();
  const n = sameDay ? 5 : 3;
  let h = '';
  for (let i = 0; i < n; i++) {
    const t = min + ((max - min) * i) / (n - 1);
    const pos = (i * 100) / (n - 1);
    h += '<span class="tl-tick" style="left:' + pos + '%">' + esc(sameDay ? fmtClockMs(t) : fmtTs(t)) + '</span>';
  }
  return h;
}
function renderTimeline() {
  const box = $('#timeline');
  if (!box) return;
  box.classList.toggle('live-open', !!livePad());
  if (!D) { box.innerHTML = '<div class="tl-empty">暂无任务时间线</div>'; return; }
  // 沿用筛选条的状态过滤、条件筛选与搜索词：隐藏状态与不符合条件的节点不出现，搜索不命中变淡
  const vis = filteredNodes();
  const T = buildTimeline(vis, Date.now());
  if (!T.rows.length) { box.innerHTML = '<div class="tl-empty">' + (isFilterActive(st.filter) && D.nodes.length ? '当前筛选条件下没有任务（筛选：' + esc(filterSummary(st.filter)) + '）' : '暂无任务时间线') + '</div>'; return; }
  const q = st.q;
  const rows = T.rows.map(r => {
    const n = NM.get(r.id) || {};
    const stName = n.status || r.status || 'todo';
    const lbl = STATUS[stName] ? STATUS[stName][0] : stName;
    const openEnded = !(n.completedAt != null ? n.completedAt : n.completed_at);
    const ongoing = openEnded && stName === 'running';
    const p = barPct(r, T.min, T.max);
    const hit = !q || matchNode(n, q);
    const tip = (r.title || r.id) + '\n' + lbl + ' · ' + (r.assignee || '未指派') +
      '\n开始 ' + fmtTs(r.start) + (ongoing ? ' · 进行中（截至 ' + fmtTs(r.end) + '）' : openEnded ? ' · 未完成（截至 ' + fmtTs(r.end) + '）' : ' · 结束 ' + fmtTs(r.end)) +
      '\n时长 ' + (fmtDurMs(r.ms) || '—');
    return '<button class="tl-row' + (hit ? '' : ' dim') + (st.selected === r.id ? ' sel' : '') + '" data-tl="' + esc(r.id) + '" title="' + esc(tip) + '">' +
      '<span class="tl-info"><span class="tl-name">' + esc(r.title || r.id) + '</span>' +
      '<span class="tl-meta"><b>' + esc(r.assignee || '未指派') + '</b> · ' + esc(lbl) + '</span></span>' +
      '<span class="tl-track"><i class="tl-bar st-' + esc(stName) + (ongoing ? ' ongoing' : openEnded ? ' open' : '') + '" style="left:' + p.left.toFixed(2) + '%;width:' + p.width.toFixed(2) + '%"></i></span>' +
      '<span class="tl-dur">' + esc(fmtDurMs(r.ms) || '—') + '</span></button>';
  }).join('');
  box.innerHTML =
    '<div class="tl-head"><div class="tl-title">任务时间线<span>共 ' + T.rows.length + ' 个任务 · 按开始时间排序 · 跨度 ' + esc(fmtDurMs(T.max - T.min) || '0s') + '</span></div>' +
    '<div class="tl-range">' + esc(fmtTs(T.min)) + ' → ' + esc(fmtTs(T.max)) + '</div></div>' +
    '<div class="tl-axisrow"><span class="tl-axlbl">任务 / 负责人</span><div class="tl-ticks">' + tlTicks(T.min, T.max) + '</div><span class="tl-dur">时长</span></div>' +
    '<div class="tl-body">' + rows + '</div>';
  $$('#timeline .tl-row').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.tl;
    setView('flow');
    jumpToNode(id);
  }));
}

/* ---------- 画布拖拽连边（改任务依赖，仅本机模式） ---------- */
/* 本机 / 远程写入口径与抽屉「操作」区一致：isTauri 且非远程；远程模式禁用并给中文提示 */
function linkLockReason() {
  const cb = $('#connBtn');
  return linkBlockedReason({ tauri: isTauri, mode: CUR_MODE, remote: !!(cb && cb.classList.contains('remote')) });
}
function linkEditsAllowed() { return linkLockReason() === ''; }
/* 屏幕坐标 → 世界坐标（#viewport 的 translate/scale 反算） */
function worldXY(clientX, clientY) {
  const r = $('#canvas').getBoundingClientRect();
  return { x: (clientX - r.left - st.tx) / st.k, y: (clientY - r.top - st.ty) / st.k };
}
/* 起点锚点：节点右侧中点（连接点圆心的位置）；优先用 DOM 实际尺寸（执行中卡片更宽、聚合卡片更窄） */
function linkAnchor(id) {
  const p = L.pos[id], el = els.get(id);
  const w = el && el.offsetWidth ? el.offsetWidth : (p && p.w != null ? p.w : 216);
  const h = el && el.offsetHeight ? el.offsetHeight : (p && p.h != null ? p.h : 104);
  return { x: p.x + w, y: p.y + h / 2 };
}
function linkDropTargetAt(cx, cy) {
  const el = document.elementFromPoint(cx, cy);
  const n = el && el.closest ? el.closest('.node') : null;
  return n && n.dataset.id ? n.dataset.id : '';
}
/* 连边手势收尾时浏览器还会补发一个 click（按在圆点上、松在同一张卡片里就会命中节点 → 误开抽屉）：
 * 在捕获阶段吞掉这一次，pointerup 之后的下一个 tick 自动卸掉 */
function swallowLinkClick(e) {
  e.stopPropagation();
  e.preventDefault();
  window.removeEventListener('click', swallowLinkClick, true);
}
function beginLink(fromId, ev) {
  if (ev && ev.button != null && ev.button !== 0) return;
  const why = linkLockReason();
  if (why) { toast(why); return; }
  if (!D || !NM.get(fromId) || !L.pos[fromId]) return;
  closeLkPop();
  cancelLink();
  const a = linkAnchor(fromId), p = worldXY(ev.clientX, ev.clientY);
  LK = { from: fromId, x: p.x, y: p.y, x0: ev.clientX, y0: ev.clientY, moved: false };
  const svg = $('#lkSvg');
  if (svg) {
    svg.setAttribute('width', L.w); svg.setAttribute('height', L.h);
    svg.setAttribute('viewBox', '0 0 ' + L.w + ' ' + L.h);
    svg.innerHTML = '<path class="lktmp" d="' + draftPath(a.x, a.y, p.x, p.y) + '"/>';
  }
  const src = els.get(fromId); if (src) src.classList.add('lksrc');
  const cv = $('#canvas'); if (cv) cv.classList.add('linking');
  window.addEventListener('pointermove', onLinkMove);
  window.addEventListener('pointerup', onLinkUp);
  window.addEventListener('pointercancel', onLinkCancel);
  window.addEventListener('blur', onLinkCancel);
  window.addEventListener('click', swallowLinkClick, true);
}
function onLinkMove(ev) {
  if (!LK) return;
  const p = worldXY(ev.clientX, ev.clientY);
  LK.x = p.x; LK.y = p.y;
  if (Math.abs(ev.clientX - LK.x0) + Math.abs(ev.clientY - LK.y0) > 3) LK.moved = true;
  const a = linkAnchor(LK.from);
  const path = $('#lkSvg path.lktmp');
  if (path) path.setAttribute('d', draftPath(a.x, a.y, p.x, p.y));
  const tgt = linkDropTargetAt(ev.clientX, ev.clientY);
  for (const [nid, el] of els) el.classList.toggle('lktgt', !!tgt && nid === tgt && nid !== LK.from);
}
function endLink() {
  window.removeEventListener('pointermove', onLinkMove);
  window.removeEventListener('pointerup', onLinkUp);
  window.removeEventListener('pointercancel', onLinkCancel);
  window.removeEventListener('blur', onLinkCancel);
  setTimeout(() => window.removeEventListener('click', swallowLinkClick, true), 0);
  LK = null;
  const svg = $('#lkSvg'); if (svg) svg.innerHTML = '';
  const cv = $('#canvas'); if (cv) cv.classList.remove('linking');
  for (const [, el] of els) el.classList.remove('lksrc', 'lktgt');
}
function cancelLink() { if (LK) endLink(); }
function onLinkCancel() { if (LK) endLink(); }
function onLinkUp(ev) {
  if (!LK) return;
  const job = LK;
  const tgt = linkDropTargetAt(ev.clientX, ev.clientY);
  endLink();
  if (!tgt) {
    toast(job.moved ? '已取消连线：没有落在另一个节点上' : '按住节点右侧的圆点，拖到另一个节点上松开即可建立依赖');
    return;
  }
  const v = validateLink((D && D.edges) || [], job.from, tgt);
  if (!v.ok) { toast(v.reason); return; }
  openLkPop('link', job.from, tgt, ev.clientX, ev.clientY);
}
/* 依赖确认弹层：新建（把 A 设为 B 的父任务）与删除（删 A→B 这条边）共用 */
function openLkPop(kind, parentId, childId, cx, cy) {
  const pn = NM.get(parentId) || { id: parentId, title: '' };
  const cn = NM.get(childId) || { id: childId, title: '' };
  const txt = kind === 'unlink' ? unlinkConfirm(pn, cn) : linkConfirm(pn, cn);
  LKC = { kind: kind, parent: parentId, child: childId, err: '', busy: false, x: cx, y: cy, txt: txt };
  renderLkPop();
}
function renderLkPop() {
  const box = $('#lkPop'); if (!box) return;
  if (!LKC) { box.hidden = true; box.innerHTML = ''; return; }
  const t = LKC.txt;
  box.dataset.kind = LKC.kind;
  box.innerHTML = '<div class="lkq">' + esc(t.title) + '</div><div class="lksub">' + esc(t.note) + '</div>' +
    (LKC.err ? '<div class="lkerr" role="alert">' + esc(LKC.err) + '</div>' : '') +
    '<div class="lkrow"><button class="btn primary" id="lkOk"' + (LKC.busy ? ' disabled' : '') + '>' + esc(LKC.busy ? '写入中…' : t.ok) + '</button>' +
    '<button class="btn" id="lkCancel"' + (LKC.busy ? ' disabled' : '') + '>' + esc(t.cancel) + '</button></div>';
  box.hidden = false;
  const bw = box.offsetWidth, bh = box.offsetHeight;
  const vw = window.innerWidth, vh = window.innerHeight;
  const left = Math.min(Math.max(8, LKC.x + 14), Math.max(8, vw - bw - 8));
  const top = Math.min(Math.max(8, LKC.y + 12), Math.max(8, vh - bh - 8));
  box.style.left = Math.round(left) + 'px'; box.style.top = Math.round(top) + 'px';
  const ok = $('#lkOk'); if (ok) ok.addEventListener('click', lkConfirmRun);
  const cc = $('#lkCancel'); if (cc) cc.addEventListener('click', closeLkPop);
  if (ok && !LKC.busy) ok.focus();
}
function hideLkPop() {
  LKC = null;
  const box = $('#lkPop'); if (box) { box.hidden = true; box.innerHTML = ''; }
}
function closeLkPop() {
  if (LKC && LKC.busy) return;   /* 写入中不关弹层，避免用户以为没生效 */
  hideLkPop();
}
/* 确认后真正写入：先本地再校验一遍（弹层停留期间数据可能变了），再 invoke，失败原样显示后端错误 */
async function lkConfirmRun() {
  if (!LKC || LKC.busy) return;
  const job = LKC;
  const why = linkLockReason();
  if (why) { job.err = why; renderLkPop(); return; }
  if (!NM.get(job.parent) || !NM.get(job.child)) { job.err = '节点已不在当前画布（可能刚切了看板或被筛掉）'; renderLkPop(); return; }
  const v = job.kind === 'unlink'
    ? validateUnlink((D && D.edges) || [], job.parent, job.child)
    : validateLink((D && D.edges) || [], job.parent, job.child);
  if (!v.ok) { job.err = v.reason; renderLkPop(); return; }
  job.busy = true; job.err = '';
  renderLkPop();
  let out = '';
  try {
    out = job.kind === 'unlink'
      ? await invoke('task_unlink', { board: st.board, parent: job.parent, child: job.child })
      : await invoke('task_link', { board: st.board, parent: job.parent, child: job.child });
  } catch (e) {
    if (LKC === job) { job.busy = false; job.err = msgOf(e); renderLkPop(); }
    return;
  }
  if (LKC === job) hideLkPop();
  toast(job.kind === 'unlink' ? unlinkDoneText(job.parent, job.child, out) : linkDoneText(job.parent, job.child, out));
  let ok = await poll(true);
  if (!ok && polling) { await new Promise(r => setTimeout(r, 350)); ok = await poll(true); }
  await pollLive();
  if (!ok) toast('依赖已写入，但画布刷新失败：稍后会自动刷新，或点 ⟳ 立即刷新');
}

/* ---------- 验收证据包（抽屉页签，只读聚合，不写库） ---------- */
function evidenceKey(n) { return String(st.board || '') + '|' + String(n && n.id || ''); }
function ensureEvidence(n) {
  const key = evidenceKey(n);
  if (EVD.key === key && (EVD.loading || EVD.report || EVD.err)) return;
  EVD = { key, loading: true, report: '', err: '' };
  const remote = CUR_MODE === 'remote' || !isTauri;
  (async () => {
    let body = '', bodyErr = '', logText = '', logErr = '', commits = [], gitErr = '';
    if (!remote) {
      try { body = await invoke('task_body', { board: st.board, taskId: n.id }); } catch (e) { bodyErr = msgOf(e); }
      try {
        const lr = await invoke('task_log', { board: st.board, taskId: n.id, maxBytes: 32768 });
        logText = (lr && lr.text) || '';
        logErr = (lr && lr.err) || '';
      } catch (e) { logErr = msgOf(e); }
      if (n.workspace) {
        try { commits = await invoke('git_commits', { path: n.workspace, taskId: n.id }) || []; }
        catch (e) { gitErr = msgOf(e); }
      }
    }
    const report = buildEvidenceReport({
      task: n, board: st.board, project: st.project, body, bodyErr,
      events: n.events || [], logText, logErr, commits, gitErr, remote, generatedAt: Date.now()
    });
    if (EVD.key !== key) return;
    EVD = { key, loading: false, report, err: '' };
    if (st.selected === n.id && st.tab === 'evidence') renderDrawer();
  })();
}
function tabEvidence(n) {
  const remote = CUR_MODE === 'remote' || !isTauri;
  let h = '<div class="evwrap">';
  h += '<div class="evhead"><div><b>验收证据包</b><span>' + (remote ? '远程只读模式：仅流程快照（无完整正文/日志/提交）' : '只读聚合：任务要求 + 结果 + 提交与改动 + 事件 + 日志尾部 + 走查结论') + '</span></div>' +
    '<div class="evacts"><button class="sbtn" id="evRefresh">刷新</button><button class="sbtn" id="evCopy">复制</button><button class="sbtn primary" id="evSave">下载 Markdown</button></div></div>';
  if (EVD.loading) h += '<div class="evloading">正在汇总证据…</div>';
  else if (EVD.err) h += '<div class="everr">汇总失败：' + esc(EVD.err) + '</div>';
  else if (EVD.report) h += evidencePreviewHtml(EVD.report);
  else h += '<div class="evloading">暂无内容</div>';
  h += '<div class="evhint">第 6 节「单测 / 界面走查结论」由交付人自填，证据包不会自动生成验收结论。</div></div>';
  return h;
}
function bindEvidence(n) {
  const key = evidenceKey(n);
  const rf = $('#evRefresh'); if (rf) rf.addEventListener('click', () => { EVD = { key: '', loading: false, report: '', err: '' }; renderDrawer(); });
  const cp = $('#evCopy'); if (cp) cp.addEventListener('click', () => {
    if (EVD.key !== key || !EVD.report) return;
    copyText(EVD.report).then(() => toast('证据包已复制')).catch(e => toast('复制失败：' + msgOf(e)));
  });
  const sv = $('#evSave'); if (sv) sv.addEventListener('click', async () => {
    if (EVD.key !== key || !EVD.report) return;
    const name = '验收证据包-' + String(n.id || 'task').replace(/[\\/:*?"<>|\s]+/g, '-') + '.md';
    if (!isTauri || CUR_MODE === 'remote') {
      copyText(EVD.report).then(() => toast('已复制 Markdown（远程/预览模式不写文件）')).catch(e => toast('复制失败：' + msgOf(e)));
      return;
    }
    try {
      const path = await invoke('save_text_export', { text: EVD.report, fileName: name });
      toast('已保存到下载目录：' + (path || name));
    } catch (e) { toast('保存失败：' + msgOf(e)); }
  });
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
  OP = null;   /* 关闭抽屉：未提交的操作表单一起丢掉 */
  gitTok++; /* 作废在途的工作区 git 请求 */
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
  if (OP && OP.taskId !== n.id) OP = null;          /* 换了任务：上一张卡的操作表单作废 */
  const keepFocus = opFocusSnapshot();              /* 轮询重画时保住操作表单里的输入焦点 */
  const dr = $('#drawer');
  const lbl = statusLabel(n);
  const cls = n.orphan ? 'archived' : n.status;
  const hasAct = !!(ACT && ACT.taskId === n.id && !n.orphan);
  const tabs = [{ k: 'overview', label: '概览', c: '' }];
  if (hasAct) tabs.push({ k: 'commands', label: '命令', c: String(ACT.total) });
  tabs.push({ k: 'runs', label: 'Runs', c: String(n.runs.length) });
  tabs.push({ k: 'events', label: '事件', c: String(n.eventTotal || n.events.length) });
  tabs.push({ k: 'logs', label: '日志', c: '' });
  tabs.push({ k: 'evidence', label: '证据包', c: '' });
  if (!hasAct && st.tab === 'commands') st.tab = 'overview';

  const html = '<div class="dhead">' +
    '<div class="drow"><span class="pill" style="--sc:var(--st-' + cls + ');--si:var(--st-' + cls + '-ink)"><i class="pdot"></i>' + esc(lbl) + '</span>' +
    '<span class="nid">' + esc(n.id) + '</span><button class="dcopy" id="dCopy" title="复制任务摘要（编号 / 标题 / 状态 / 责任人）">复制</button>' +
    (connMode === 'local' ? '<button class="dcopy" id="dClone" title="用这张卡预填「新建任务」表单（不写库，确认创建才走官方 CLI）">复制为新任务</button>' : '') +
    '<button class="dcopy' + (isWatched(st.board, st.project, n.id) ? ' on' : '') + '" id="dWatch" title="' + (isWatched(st.board, st.project, n.id) ? '取消关注这个任务' : '关注这个任务（在关注列表里跨项目查看）') + '">' + (isWatched(st.board, st.project, n.id) ? '★ 已关注' : '☆ 关注') + '</button>' + (n.boundary ? '<span class="nmeta" style="margin:0"><span class="bdg" style="margin:0">项目外</span></span>' : '') +
    '<button class="x" id="dClose" title="关闭 (Esc)">✕</button></div>' +
    '<div class="dtitle">' + esc(n.title) + '</div>' +
    '<div class="dsub"><span><b>' + esc(n.assignee || '—') + '</b></span><span>·</span><span>创建 ' + rel(n.createdAt) + '</span></div>' +
    '</div>' +
    '<div class="tabs" id="dTabs">' + tabs.map(t => '<button class="tab' + (t.k === st.tab ? ' on' : '') + '" data-k="' + t.k + '">' + t.label + (t.c ? '<em>' + t.c + '</em>' : '') + '</button>').join('') + '</div>' +
    '<div class="dbody" id="dBody"></div>' +
    opsFootHtml(n);
  dr.innerHTML = html;
  $('#dClose').addEventListener('click', closeDrawer);
  const dw = $('#dWatch');
  if (dw) dw.addEventListener('click', () => { toggleWatch(n); });
  const dcl = $('#dClone');
  if (dcl) dcl.addEventListener('click', async () => {
    if (dcl.disabled) return;
    const oldLabel = dcl.textContent;
    dcl.disabled = true; dcl.textContent = '读取正文…';
    let fullBody = String(n.body || '');
    try {
      fullBody = await invoke('task_body', { board: st.board, taskId: n.id });
    } catch (e) {
      toast('读取完整正文失败，已用当前摘要：' + msgOf(e));
    }
    dcl.disabled = false; dcl.textContent = oldLabel;
    if (st.selected !== n.id) return;   /* 期间换了任务/关了抽屉，别把旧卡开进表单 */
    openNewTask({ title: '副本·' + String(n.title || ''), body: fullBody, assignee: String(n.assignee || '') });
  });
  const dc = $('#dCopy');
  if (dc) dc.addEventListener('click', () => {
    copyText(n.id + ' ' + n.title + '（' + lbl + ' · ' + (n.assignee || '未分配') + '）')
      .then(() => toast('任务摘要已复制')).catch(e => toast('复制失败：' + msgOf(e)));
  });
  $$('#dTabs .tab').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.k; renderDrawer(); }));
  if (st.tab === 'evidence') ensureEvidence(n);
  $('#dBody').innerHTML = st.tab === 'overview' ? tabOverview(n) : (st.tab === 'commands' ? tabCommands() : (st.tab === 'runs' ? tabRuns(n) : (st.tab === 'logs' ? tabLogs(n) : (st.tab === 'evidence' ? tabEvidence(n) : tabEvents(n)))));
  if (st.tab === 'events') paintEvents(n);
  if (st.tab === 'evidence') bindEvidence(n);
  bindLogsUI(n);
  const dg = $('#dDiagGo'); if (dg) dg.addEventListener('click', () => runDiagnose(n));
  $$('#dBody .depchip').forEach(b => b.addEventListener('click', () => jumpToNode(b.dataset.dep)));
  $$('#dBody [data-cmd]').forEach(b => b.addEventListener('click', () => {
    copyText(b.dataset.cmd).then(() => {
      b.classList.add('on');
      toast('已复制命令（不会自动执行）');
      setTimeout(() => b.classList.remove('on'), 1200);
    }).catch(e => toast('复制失败：' + msgOf(e)));
  }));
  $$('#dBody [data-open]').forEach(b => b.addEventListener('click', () => {
    invoke('open_external_link', { url: b.dataset.open }).then(() => toast('已打开链接')).catch(e => toast('打开失败：' + msgOf(e)));
  }));
  loadGitSection(n);
  bindOps(n);
  opFocusRestore(keepFocus);
}
/* ---------- 抽屉「操作」区（任务轻操作；仅本机模式，远程模式整块隐藏） ----------
 * 写入通道：invoke('task_action', { board: st.board, taskId: n.id, action, payload })
 * → 后端只在本机模式放行，拼 argv 调本机 `hermes kanban` CLI（不碰 SQLite）。
 * 表单状态全放在 OP 里：轮询每轮 apply() 都会整体重画抽屉，重画后靠 OP 还原已填内容，
 * 并靠 opFocusSnapshot / opFocusRestore 保住正在输入的焦点。 */
let OP = null;              /* { taskId, action, draft, phase:'form'|'confirm', payload, confirm, busy, err } */
let OPS_MODELS = null;      /* list_models 结果（改模型下拉共用，首次打开时拉一次） */
let OPS_MODELS_ERR = '';
let opsModelsPending = false;
const OP_FIELD_IDS = ['opReason', 'opKind', 'opTo', 'opModel', 'opPriority', 'opSummary', 'opText'];

/* 是否允许显示操作区：非 Tauri（浏览器预览）没有 invoke；远程模式只读，整块不显示。
 * 与「新建任务」「通知区」同一口径：CUR_MODE 或顶栏连接徽标为远程都算远程。 */
function drawerActionsAllowed() {
  if (!isTauri) return false;
  if (CUR_MODE === 'remote') return false;
  const cb = $('#connBtn');
  if (cb && cb.classList.contains('remote')) return false;
  return true;
}
/* 操作区整块 HTML（含表单）；远程模式返回空串 → 抽屉里没有这块 */
function opsFootHtml(n) {
  if (!drawerActionsAllowed()) return '';
  const rows = actionMatrix(n);
  const cur = OP && OP.taskId === n.id ? OP.action : '';
  let h = '<div class="dfoot" id="dOps">' +
    '<div class="opshead"><h4>操作</h4><em>本机模式 · 直接写 hermes kanban</em>' +
    (cur ? '<button class="opx" data-opcancel="1" title="取消操作 (Esc)">✕</button>' : '') + '</div>' +
    '<div class="opsbtns">' + rows.map(a =>
      '<button class="opbtn' + (a.ok ? '' : ' dis') + (cur === a.id ? ' on' : '') + '" data-op="' + a.id + '"' +
      (a.ok ? '' : ' aria-disabled="true"') + ' title="' + esc(a.title) + '">' + esc(a.label) + '</button>').join('') +
    '</div>';
  /* 待审任务多一排「验收」按钮（通过验收 / 打回 / 评论）；与基础操作共用 OP 表单与二次确认 */
  if (String(n.status) === 'review') {
    const rv = reviewActionMatrix(n);
    h += '<div class="opsbtns opsrv">' + rv.map(a =>
      '<button class="opbtn rv' + (a.ok ? '' : ' dis') + (cur === a.id ? ' on' : '') + '" data-op="' + a.id + '"' +
      (a.ok ? '' : ' aria-disabled="true"') + ' title="' + esc(a.title) + '">' + esc(a.label) + '</button>').join('') +
    '</div>';
  }
  if (cur) h += opsFormHtml(n);
  h += '</div>';
  return h;
}
/* 操作表单：每个操作只给必要的小输入 / 下拉（原因、阻塞类型、负责人、模型、优先级） */
function opsFormHtml(n) {
  const op = OP, a = op.action;
  let h = '<div class="opform" id="opForm">' +
    '<div class="opfrow"><b>' + esc(ACTION_LABELS[a] || REVIEW_ACTION_LABELS[a] || a) + '</b><span class="opfmeta">' + esc(n.id) +
    (a === 'reassign' ? ' · 当前负责人 ' + esc(n.assignee || '未指派') : '') +
    (a === 'priority' ? ' · 当前优先级 ' + esc(String(priorityDefault(n.priority))) : '') + '</span></div>' +
    opFieldsHtml(n, a, op.draft);
  if (op.err) h += '<div class="operr" id="opErr" role="alert">' + esc(op.err) + '</div>';
  if (op.phase === 'confirm') {
    h += '<div class="opcfm" id="opCfm">' + esc(op.confirm || '') + '</div>' +
      '<div class="oprow"><button class="btn primary" id="opConfirm"' + (op.busy ? ' disabled' : '') + '>' + (op.busy ? '执行中…' : '确认执行') + '</button>' +
      '<button class="btn" id="opBack"' + (op.busy ? ' disabled' : '') + '>返回修改</button>' +
      (op.busy ? '<span class="opfmeta">正在调用 hermes kanban…</span>' : '') + '</div>';
  } else {
    h += '<div class="oprow"><button class="btn primary" id="opGo">下一步（确认）</button>' +
      '<button class="btn" id="opCancel" data-opcancel="1">取消</button></div>';
  }
  return h + '</div>';
}
/* 表单字段：data-opf 标明写回 OP.draft 的键 */
function opFieldsHtml(n, a, d) {
  const sel = (id, key, opts, cur) => '<select id="' + id + '" data-opf="' + key + '">' + opts.map(o =>
    '<option value="' + esc(o.value) + '"' + (String(o.value) === String(cur) ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>';
  const reason = ph => '<input id="opReason" data-opf="reason" type="text" maxlength="500" placeholder="' + esc(ph) + '" value="' + esc(d.reason || '') + '" autocomplete="off" spellcheck="false">';
  const field = (label, ctrl, hint) => '<label class="opfield"><span>' + esc(label) + '</span>' + ctrl + (hint ? '<em>' + esc(hint) + '</em>' : '') + '</label>';
  if (a === 'unblock') return field('原因（可选）', reason('例如：上游依赖已处理完'), '记进 kanban 事件');
  if (a === 'promote') return field('重试原因（可选）', reason('例如：人工确认上游已完成'));
  if (a === 'block') {
    return field('阻塞原因（必填）', reason('例如：等产品确认交互口径')) +
      field('阻塞类型（可选）', sel('opKind', 'kind', BLOCK_KIND_OPTIONS, d.kind || ''), 'needs_input / capability 停在 blocked；dependency 等上游');
  }
  if (a === 'reassign') {
    return field('改派给', sel('opTo', 'to', assigneeChoices(KNOWN_ASSIGNEES, n.assignee), d.to || ''), '包含全部已知负责人；none = 取消指派') +
      field('原因（可选）', reason('例如：这块归后端同事更合适'));
  }
  if (a === 'set_model') return field('模型', opsModelSelectHtml(d), '只对这个任务生效，下次调度生效');
  if (a === 'priority') {
    const opts = priorityChoices(n.priority).map(o => ({ value: String(o.value), label: o.label }));
    return field('优先级', sel('opPriority', 'priority', opts, String(d.priority)), '数值越大越优先（0 低 / 1 中 / 2 高）');
  }
  if (a === 'archive') return '<div class="ophint">归档后不在默认视图显示，可在「已归档」里找回；不是永久删除。</div>';
  if (a === 'complete') {
    return field('验收结论（可选）', reason('例如：走查 56/56，只读校验通过')) +
      field('完成总结（可选）', '<input id="opSummary" data-opf="summary" type="text" maxlength="500" placeholder="写进完成记录，一两句人话" value="' + esc(d.summary || '') + '" autocomplete="off" spellcheck="false">', '任务转「已完成」并带上这段总结');
  }
  if (a === 'request_changes') return field('打回原因（必填）', reason('例如：缺回归 / 验收点没覆盖'), '退回「待办」，原因写进事件');
  if (a === 'comment') return field('评论内容（必填）', '<input id="opText" data-opf="text" type="text" maxlength="500" placeholder="例如：看过了，注意边界条件" value="' + esc(d.text || '') + '" autocomplete="off" spellcheck="false">', '只记事件，不改任务状态');
  return '';
}
/* 改模型下拉：模型清单未拉到时先给占位并异步拉一次，拉到后原地重画抽屉 */
function opsModelSelectHtml(d) {
  const cur = d.modelKey || '';
  if (OPS_MODELS == null) {
    ensureOpsModels();
    return '<select id="opModel" data-opf="modelKey" disabled><option value="">读取可用模型…</option></select>';
  }
  const opts = modelSelectOptions(OPS_MODELS);
  return '<select id="opModel" data-opf="modelKey">' + opts.map(o =>
    '<option value="' + esc(o.value) + '"' + (o.value === cur ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>' +
    (OPS_MODELS_ERR ? '<em>' + esc('读取模型清单失败：' + OPS_MODELS_ERR) + '</em>' : '');
}
function ensureOpsModels() {
  if (OPS_MODELS != null || opsModelsPending) return;
  opsModelsPending = true;
  invoke('list_models').then(list => {
    OPS_MODELS = Array.isArray(list) ? list : [];
    OPS_MODELS_ERR = '';
  }).catch(e => {
    OPS_MODELS = [];
    OPS_MODELS_ERR = msgOf(e);
  }).then(() => {
    opsModelsPending = false;
    if (OP && OP.action === 'set_model' && OP.taskId === st.selected && $('#opModel')) renderDrawerKeepScroll();
  });
}
/* 操作区只改底部这块，不动 dBody 的滚动位置 */
function renderDrawerKeepScroll() {
  const b = $('#dBody');
  const sc = b ? b.scrollTop : 0;
  renderDrawer();
  const nb = $('#dBody');
  if (nb) nb.scrollTop = sc;
}
/* 轮询重画会整体替换 innerHTML：记下操作表单里正在输入的字段与光标，重画后还原 */
function opFocusSnapshot() {
  const el = document.activeElement;
  if (!el || !el.id || OP_FIELD_IDS.indexOf(el.id) < 0) return null;
  let a = null, b = null;
  if (el.setSelectionRange) { try { a = el.selectionStart; b = el.selectionEnd; } catch (_) { /* select 不支持 */ } }
  return { id: el.id, a, b };
}
function opFocusRestore(snap) {
  if (!snap) return;
  const el = $('#' + snap.id);
  if (!el || el.disabled) return;
  el.focus();
  if (snap.a != null && el.setSelectionRange) { try { el.setSelectionRange(snap.a, snap.b); } catch (_) { /* ignore */ } }
}
function focusFirstOpField() {
  const el = $('#opReason') || $('#opTo') || $('#opModel') || $('#opPriority') || $('#opKind') || $('#opConfirm');
  if (el && !el.disabled) el.focus();
}
function bindOps(n) {
  const box = $('#dOps');
  if (!box) return;
  $$('[data-op]', box).forEach(b => b.addEventListener('click', () => onOpClick(n.id, b.dataset.op)));
  $$('[data-opcancel]', box).forEach(b => b.addEventListener('click', () => { if (!OP || OP.busy) return; OP = null; renderDrawerKeepScroll(); }));
  $$('[data-opf]', box).forEach(el => {
    const key = el.dataset.opf;
    const write = () => {
      if (!OP || OP.taskId !== n.id || OP.busy) return;
      OP.draft[key] = el.value;
      if (OP.err) { OP.err = ''; const e = $('#opErr'); if (e) e.textContent = ''; }
    };
    el.addEventListener('change', write);
    if (el.tagName === 'INPUT') {
      el.addEventListener('input', write);
      el.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); opNext(n.id); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (OP && !OP.busy) { OP = null; renderDrawerKeepScroll(); } }
      });
    }
  });
  const go = $('#opGo'); if (go) go.addEventListener('click', () => opNext(n.id));
  const cf = $('#opConfirm'); if (cf) cf.addEventListener('click', opRun);
  const bk = $('#opBack'); if (bk) bk.addEventListener('click', opBack);
}
/* 点操作按钮：不适用项（aria-disabled）只提示原因，不开表单；再点同一项 = 收起表单 */
function onOpClick(taskId, action) {
  const n = NM.get(taskId);
  if (!n || (OP && OP.busy)) return;
  if (OP && OP.taskId === taskId && OP.action === action) { OP = null; renderDrawerKeepScroll(); return; }
  const gate = REVIEW_ACTION_IDS.includes(action) ? gateForReview(action, n) : gateFor(action, n);
  if (!gate.ok) { toast(String(gate.title || '').replace(/^不可用：/, '')); return; }
  let to = n.assignee || '';
  if (action === 'reassign') {
    const ch = assigneeChoices(KNOWN_ASSIGNEES, n.assignee);
    if (!ch.some(o => o.value === to)) to = ch.length ? ch[0].value : '';
  }
  OP = {
    taskId, action,
    draft: { reason: '', kind: '', to, modelKey: '', priority: priorityDefault(n.priority), result: '', summary: '', text: '' },
    phase: 'form', payload: null, confirm: '', busy: false, err: ''
  };
  if (action === 'set_model') ensureOpsModels();
  renderDrawerKeepScroll();
  focusFirstOpField();
}
/* 第一步：校验草稿 → 组装 payload → 进入二次确认（不直接写） */
function opNext(taskId) {
  if (!OP || OP.taskId !== taskId || OP.busy) return;
  const n = NM.get(taskId);
  if (!n) return;
  const r = buildActionPayload(OP.action, OP.draft);
  if (!r.ok) {
    OP.err = r.error;
    OP.phase = 'form';
    renderDrawerKeepScroll();
    focusFirstOpField();
    return;
  }
  OP.payload = r.payload;
  OP.err = '';
  OP.confirm = confirmText(OP.action, n, r.payload);
  OP.phase = 'confirm';
  renderDrawerKeepScroll();
  const btn = $('#opConfirm');
  if (btn) btn.focus();
}
function opBack() {
  if (!OP || OP.busy) return;
  OP.phase = 'form'; OP.err = ''; OP.confirm = '';
  renderDrawerKeepScroll();
  focusFirstOpField();
}
/* 第二步：确认后真正写入。busy 期间按钮禁用防重复；成功后立刻强制刷一次流程；失败原样显示后端错误文本 */
async function opRun() {
  if (!OP || OP.busy || OP.phase !== 'confirm') return;
  const job = OP;
  if (!NM.get(job.taskId)) { OP = null; renderDrawerKeepScroll(); return; }
  if (!drawerActionsAllowed()) {
    job.err = '远程模式下只读：抽屉操作只在本地模式可用';
    renderDrawerKeepScroll();
    return;
  }
  job.busy = true; job.err = '';
  renderDrawerKeepScroll();
  let out = '';
  try {
    out = await invoke('task_action', { board: st.board, taskId: job.taskId, action: job.action, payload: job.payload || {} });
  } catch (e) {
    if (OP === job) { job.busy = false; job.err = msgOf(e); renderDrawerKeepScroll(); }
    return;
  }
  if (OP === job) OP = null;
  toast(actionDoneText(job.action, out));
  let ok = await poll(true);
  if (!ok && polling) { await new Promise(r => setTimeout(r, 350)); ok = await poll(true); }
  await pollLive();
  if (!ok && st.selected && $('#drawer').classList.contains('open')) renderDrawerKeepScroll();
  verifyOpAfterMath(job.action, st.board, st.project, job.taskId, ok);
  refreshInboxIfOpen();
}

/* 写后回读核验（抽屉操作）：用最新流程状态核对动作应得的结果；不一致就明确提示，不假装成功 */
async function verifyOpAfterMath(action, board, project, taskId, polled) {
  const expect = verifyAfter(action, '');
  if (expect.ok === null) return;
  let status = '';
  const node = polled && NM.get(taskId);
  if (node) status = node.status;
  else {
    try {
      const d = await invoke('get_flow', { board, project });
      const n = (d.nodes || []).find(x => x.id === taskId);
      status = n ? n.status : '';
    } catch (e) { toast('⚠ 已执行，但回读核验失败：' + msgOf(e)); return; }
  }
  const v = verifyAfter(action, status);
  if (v.ok) toast('已核验：状态 → ' + (STATUS_TEXT_SHORT[status] || status || '未知'));
  else toast('⚠ 已执行，但读回状态是「' + (STATUS_TEXT_SHORT[status] || status || '读不到') + '」，期望 ' + v.expect + '，请手动核对');
}
const STATUS_TEXT_SHORT = { triage: '待分诊', todo: '待办', scheduled: '已排期', ready: '就绪', running: '执行中', blocked: '阻塞', review: '待审', done: '已完成', archived: '已归档' };
/* 收件箱页开着时，任何写操作成功后都刷新一次（跨看板聚合，和当前看板轮询无关） */
function refreshInboxIfOpen() {
  if (typeof document !== 'undefined' && document.body && document.body.dataset.page === 'inbox') loadInbox(true);
}
/* 工作区 git 现场区块：异步填充，不阻塞抽屉打开；每次渲染（打开 / 切回概览 / 数据刷新）都重新拉，
   不缓存旧值；无 workspace 不发起调用；出错只在区块内显示说明，不弹错。 */
function loadGitSection(n) {
  const box = $('#dGit');
  if (!box) return;
  const tok = ++gitTok;
  const ws = String(n.workspace || '').trim();
  if (!hasWorkspace(ws)) {
    box.innerHTML = gitSectionHtml(null, { state: 'no_workspace' });
    return;
  }
  box.innerHTML = gitSectionHtml(null, { state: 'loading' });
  invoke('git_info', { path: ws }).then(info => {
    if (tok !== gitTok || st.selected !== n.id) return;
    const el = $('#dGit'); if (!el) return;
    el.innerHTML = gitSectionHtml(info, { state: 'ready', now: Date.now() });
    loadGitCommits(n, ws, tok);
  }).catch(e => {
    if (tok !== gitTok || st.selected !== n.id) return;
    const el = $('#dGit'); if (!el) return;
    el.innerHTML = gitSectionHtml(null, { state: 'error', err: msgOf(e) });
  });
}
/* 关联提交（FlowLens-41）：按任务编号在提交说明/正文里 grep，只读，每个工作区只查一次 */
function paintGitCommits(n) {
  const box = $('#dCommits'); if (!box) return;
  if (GITC.key !== String(n.id) + '|' + String(n.workspace || '').trim()) return;
  if (GITC.loading) { box.innerHTML = '<div class="gitchap">正在查关联提交…</div>'; return; }
  box.innerHTML = commitsHtml(GITC.list || [], n.id);
  const tg = $('#gitCmtsToggle');
  if (tg) tg.addEventListener('click', () => {
    const c = $('#gitCmts'); if (!c) return;
    c.hidden = !c.hidden;
    tg.textContent = c.hidden ? '展开' : '收起';
  });
}
function loadGitCommits(n, ws, tok) {
  const key = String(n.id) + '|' + String(ws || '').trim();
  if (GITC.key === key && (GITC.loading || GITC.list)) { paintGitCommits(n); return; }
  GITC = { key: key, list: null, loading: true };
  paintGitCommits(n);
  invoke('git_commits', { path: ws, taskId: n.id }).then(list => {
    if (tok !== gitTok || st.selected !== n.id || GITC.key !== key) return;
    GITC = { key: key, list: Array.isArray(list) ? list : [], loading: false };
    paintGitCommits(n);
  }).catch(() => {
    if (tok !== gitTok || st.selected !== n.id || GITC.key !== key) return;
    GITC = { key: key, list: [], loading: false };
    paintGitCommits(n);
  });
}
/* 任务用量块：这个任务的 token 与费用（后端 Node.usage 只读汇总；无 usage 时调用方不会渲染） */
function usageSection(u) {
  if (!u) return '';
  const model = String(u.model == null ? '' : u.model).trim();
  const shortModel = model.split('/').slice(-1)[0] || model;
  const parts = [
    '输入 ' + fmtTokens(u.inputTokens),
    '输出 ' + fmtTokens(u.outputTokens),
    '缓存读 ' + fmtTokens(u.cacheReadTokens) + ' token'
  ];
  if ((u.cacheWriteTokens || 0) > 0) parts.push('缓存写 ' + fmtTokens(u.cacheWriteTokens));
  if ((u.reasoningTokens || 0) > 0) parts.push('推理 ' + fmtTokens(u.reasoningTokens));
  return '<div class="sec usagesec"><h4>用量' +
    (shortModel ? '<em title="' + esc(model) + '">' + esc(shortModel) + '</em>' : '') + '</h4>' +
    '<div class="usageline">' +
    parts.map(p => '<span>' + esc(p) + '</span>').join('<i>·</i>') +
    '<i>·</i><span>费用 <b>' + fmtCost(u.costUsd, 4) + '</b></span>' +
    '</div></div>';
}
/* ---------- 单卡 AI 诊断（本机模式 · 手动触发 · 不落盘） ---------- */
function diagHtml(n) {
  if (!isTauri) return '<div class="diagtip">AI 诊断只在桌面应用里可用。</div>';
  if (CUR_MODE === 'remote') return '<div class="diagtip">远程模式只读，不发起 AI 诊断。</div>';
  const mine = DIAG.taskId === n.id;
  let h = '<div class="diagbar"><button class="btn" id="dDiagGo"' + (mine && DIAG.busy ? ' disabled' : '') + '>' +
    (mine && DIAG.busy ? '诊断中…（本机模型可能需要几十秒）' : (mine && DIAG.text ? '重新诊断' : 'AI 诊断这张卡')) + '</button>' +
    '<span class="diagtip">只读采集任务 / 运行 / 事件 / 日志尾部后交给本机 Hermes 问答，不写入任何文件</span></div>';
  if (mine && DIAG.err) h += '<div class="diagerr">' + esc(DIAG.err) + '</div>';
  if (mine && DIAG.text) h += '<div class="diagout">' + esc(DIAG.text) + '</div>';
  return h;
}
async function runDiagnose(n) {
  if (!isTauri || DIAG.busy) return;
  DIAG = { taskId: n.id, busy: true, text: '', err: '' };
  const box = $('#dDiag'); if (box) box.innerHTML = diagHtml(n);
  try {
    const out = await invoke('diagnose_task', { board: st.board, taskId: n.id, model: null, provider: null });
    DIAG.busy = false; DIAG.text = String(out || '').trim();
    if (!DIAG.text) DIAG.err = '模型没有返回内容';
  } catch (e) {
    DIAG.busy = false; DIAG.err = msgOf(e);
  }
  const b2 = $('#dDiag');
  if (b2 && st.selected === n.id && st.tab === 'overview') {
    b2.innerHTML = diagHtml(n);
    const dg = $('#dDiagGo'); if (dg) dg.addEventListener('click', () => runDiagnose(n));
  }
}

/* ---------- 抽屉「日志」页签：只读读取任务运行日志尾部（最多 256KB） ---------- */
function tabLogs(n) {
  if (!isTauri) return '<div class="empty">日志只在桌面应用可用</div>';
  if (!LOGS || LOGS.taskId !== n.id) {
    LOGS = { taskId: n.id, text: '', size: 0, offset: 0, truncated: false, err: '', loading: true, q: '', errOnly: false };
    fetchLogs(n, LOGS);
  }
  return logsBodyHtml(n);
}
function logsBodyHtml(n) {
  const L = LOGS;
  if (!L || L.taskId !== n.id) return '';
  if (L.loading) return '<div class="empty">正在读取运行日志…</div>';
  if (L.err) return '<div class="empty">' + esc(L.err) + '</div>';
  const lines = filterLogLines(L.text, { errOnly: L.errOnly, query: L.q });
  const meta = logMetaText(L, lines);
  return '<div class="logsbar">' +
    '<input id="logQ" placeholder="搜索日志…" value="' + esc(L.q) + '" autocomplete="off" spellcheck="false">' +
    '<label class="logchk"><input type="checkbox" id="logErrOnly"' + (L.errOnly ? ' checked' : '') + '> 仅看错误</label>' +
    '<button class="btn" id="logCopy" title="复制当前筛选出的日志">复制</button>' +
    '<button class="btn" id="logReload">刷新</button></div>' +
    '<div class="logmeta" id="logMeta">' + esc(meta) + '</div>' +
    '<div class="logbox" id="logBox">' + (lines.length ? renderLogHtml(lines, { query: L.q }) : '<div class="empty">' + (L.text ? '没有匹配的日志行' : '这个任务还没有日志文件') + '</div>') + '</div>';
}
/** 日志统计行：总量 / 错误数 / 当前筛选命中行数（搜索与「仅看错误」改动后要一起更新）。 */
function logMetaText(L, lines) {
  const errs = countErrLines(L.text);
  return '共 ' + fmtBytes(L.size) + (L.truncated ? ' · 只显示尾部 ' + fmtBytes(new Blob([L.text]).size) + '（较早内容已省略）' : '') + ' · 错误 ' + errs + ' 行 · 筛选后 ' + lines.length + ' 行';
}
function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1048576) return (v / 1048576).toFixed(1) + 'MB';
  if (v >= 1024) return (v / 1024).toFixed(1) + 'KB';
  return v + 'B';
}
async function fetchLogs(n, L, opts) {
  const incremental = !!(opts && opts.incremental) && L.offset > 0;
  let r = null, err = '';
  try { r = await invoke('task_log', { board: st.board, taskId: n.id, maxBytes: 262144, fromOffset: incremental ? L.offset : null }); }
  catch (e) { err = msgOf(e); }
  if (LOGS !== L) return;
  L.loading = false;
  if (err) L.err = err;
  else if (!r || !r.ok) L.err = (r && r.err) ? r.err : '读取日志失败';
  else {
    const m = mergeLogChunk({ text: L.text, offset: L.offset, size: L.size, truncated: L.truncated }, r, incremental);
    L.text = m.text; L.size = m.size; L.offset = m.offset; L.truncated = m.truncated;
  }
  const box = $('#dBody');
  if (box && st.selected === n.id && st.tab === 'logs') { box.innerHTML = tabLogs(n); bindLogsUI(n); }
}
/* 日志页签打开时随轮询增量尾读：带 offset 只取新字节，避免每次重传 256KB（FlowLens-52） */
let logPolling = false;
async function pollLogs() {
  if (!isTauri || logPolling) return;
  const L = LOGS;
  if (!L || st.tab !== 'logs' || !L.taskId || L.loading || L.err || !(L.offset > 0) || st.selected !== L.taskId) return;
  logPolling = true;
  try {
    let r = null;
    try { r = await invoke('task_log', { board: st.board, taskId: L.taskId, maxBytes: 262144, fromOffset: L.offset }); }
    catch (e) { return; }
    if (LOGS !== L || !r || !r.ok) return;
    const m = mergeLogChunk({ text: L.text, offset: L.offset, size: L.size, truncated: L.truncated }, r, true);
    L.text = m.text; L.size = m.size; L.offset = m.offset; L.truncated = m.truncated;
    if ((m.changed || m.reset) && st.selected === L.taskId && st.tab === 'logs') {
      const ob = $('#logBox');
      const stick = ob ? (ob.scrollTop + ob.clientHeight >= ob.scrollHeight - 30) : false;
      repaintLogBox();
      const nb = $('#logBox');
      if (stick && nb) nb.scrollTop = nb.scrollHeight;
    }
  } finally { logPolling = false; }
}
function repaintLogBox() {
  const box = $('#logBox'); if (!box || !LOGS) return;
  const lines = filterLogLines(LOGS.text, { errOnly: LOGS.errOnly, query: LOGS.q });
  box.innerHTML = lines.length ? renderLogHtml(lines, { query: LOGS.q }) : '<div class="empty">没有匹配的日志行</div>';
  const meta = $('#logMeta'); if (meta) meta.textContent = logMetaText(LOGS, lines);
}
function bindLogsUI(n) {
  if (st.tab !== 'logs' || !LOGS || LOGS.taskId !== n.id) return;
  const q = $('#logQ');
  if (q) q.addEventListener('input', () => { LOGS.q = q.value; repaintLogBox(); });
  const eo = $('#logErrOnly');
  if (eo) eo.addEventListener('change', () => { LOGS.errOnly = eo.checked; repaintLogBox(); });
  const cp = $('#logCopy');
  if (cp) cp.addEventListener('click', () => {
    const lines = filterLogLines(LOGS.text, { errOnly: LOGS.errOnly, query: LOGS.q });
    copyText(lines.join('\n')).then(() => toast('已复制 ' + lines.length + ' 行日志')).catch(e => toast('复制失败：' + msgOf(e)));
  });
  const rl = $('#logReload');
  if (rl) rl.addEventListener('click', () => {
    LOGS.loading = true; LOGS.err = ''; LOGS.offset = 0;
    const box = $('#dBody'); if (box) box.innerHTML = logsBodyHtml(n);
    fetchLogs(n, LOGS);
  });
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
  if (n.usage) h += usageSection(n.usage);
  /* 工作区 git 现场：占位由 loadGitSection 异步填充（见 renderDrawer 末尾）；标题区别于上方「工作区」路径行 */
  h += '<div class="sec gitsec"><h4>工作区 git 现场</h4><div id="dGit">' + gitSectionHtml(null, { state: 'loading' }) + '</div><div id="dCommits" class="gitcommits"></div></div>';
  h += lightSection(n);
  h += depSection(n);
  h += '<div class="sec diagsec"><h4>AI 诊断</h4><div id="dDiag">' + diagHtml(n) + '</div></div>';
  if (n.orphan) h += '<div class="sec"><div class="quote" style="border-left-color:var(--st-blocked)">任务状态仍是 running，但当前 run 已经结束（僵尸 claim）。不显示实时执行流；dispatcher 清理后会恢复。</div></div>';
  if (n.status === 'done' || n.result) {
    h += '<div class="sec"><h4>完成总结</h4><div class="kv">' +
      '<div class="full"><label>验收结论（result）</label><b style="font-weight:500">' + (n.result ? esc(n.result) : '—') + '</b></div>' +
      '<div class="full"><label>最近总结（run summary）</label><b style="font-weight:500">' + (n.summary ? esc(n.summary) : '—') + '</b></div>' +
      (n.completedAt ? '<div><label>完成时间</label><b>' + abs(n.completedAt) + ' · ' + rel(n.completedAt) + '</b></div>' : '') +
      '</div></div>';
  } else if (n.summary) h += '<div class="sec"><h4>最近总结</h4><div class="quote">' + esc(n.summary) + '</div></div>';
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
function fileUrl(p) {
  return 'file://' + String(p || '').split('/').map(encodeURIComponent).join('/');
}
function lightSection(n) {
  const board = D.board || st.board || 'default';
  const safe = String(board).replace(/[^A-Za-z0-9._-]/g, '');
  const bid = safe || 'default';
  const cmds = [
    { label: '查看任务', cmd: 'hermes kanban --board ' + bid + ' show ' + n.id },
    { label: '跟随日志', cmd: 'hermes kanban --board ' + bid + ' tail ' + n.id }
  ];
  if (n.status === 'running' || n.orphan) cmds.push({ label: '解除占用', cmd: 'hermes kanban --board ' + bid + ' reclaim ' + n.id });
  let h = '<div class="sec lightsec"><h4>轻干预 <em>只复制命令 / 打开链接，不自动执行</em></h4><div class="lcmds">' +
    cmds.map(c => '<button class="lbtn" data-cmd="' + esc(c.cmd) + '" title="' + esc(c.cmd) + '">复制 · ' + esc(c.label) + '</button>').join('') +
    '</div><div class="llinks">';
  if (connMode === 'local' && n.workspace) h += '<button class="lbtn link" data-open="' + esc(fileUrl(n.workspace)) + '" title="' + esc(n.workspace) + '">打开工作区</button>';
  h += '<button class="lbtn link" data-open="https://hermes-agent.nousresearch.com/docs">Hermes 文档</button></div></div>';
  return h;
}
function depSection(n) {
  const ins = [], outs = [];
  for (const e of (D.edges || [])) {
    if (e.target === n.id) { const x = NM.get(e.source); if (x) ins.push(x); }
    if (e.source === n.id) { const x = NM.get(e.target); if (x) outs.push(x); }
  }
  const pending = ins.filter(x => x.status !== 'done' && x.status !== 'archived');
  let h = '';
  if (n.orphan || n.status === 'blocked') {
    const bad = (n.events || []).filter(e => e && (e.tone === 'bad' || /block|gave_up|crash|fail|timeout|lost|reclaim/i.test(e.kind || '')));
    const ev = bad.length ? bad[bad.length - 1] : null;
    const reason = ev ? ((ev.label || ev.kind || '阻塞') + (ev.detail ? '：' + ev.detail : '')) : (n.orphan ? '任务仍显示执行中，但当前 run 已结束（僵尸认领）' : '等待处理');
    const ts = ev ? ev.ts : (n.startedAt || n.createdAt);
    h += '<div class="sec"><h4>卡点</h4><div class="quote" style="border-left-color:var(--st-blocked)">' + esc(reason) +
      (ts ? ' <span style="color:var(--text-3);font-size:11px">· ' + rel(ts) + '</span>' : '') + '</div></div>';
  } else if (pending.length) {
    h += '<div class="sec"><h4>等待上游</h4><div class="quote" style="border-left-color:var(--st-running)">还有 ' + pending.length +
      ' 个上游任务未完成：' + pending.map(x => esc(x.id)).join('、') + '</div></div>';
  }
  if (ins.length || outs.length) {
    h += '<div class="sec"><h4>依赖关系</h4>';
    if (ins.length) h += depRow('上游', ins);
    if (outs.length) h += depRow('下游', outs);
    h += '</div>';
  }
  return h;
}
function depRow(label, arr) {
  return '<div class="deprow"><label>' + label + ' <b>' + arr.length + '</b></label><div class="deps">' + arr.map(x =>
    '<button class="depchip" data-dep="' + esc(x.id) + '" style="--dc:var(--st-' + (x.orphan ? 'archived' : x.status) + ')" title="' + esc(x.title) + '">' +
    '<i></i><b>' + (label === '上游' ? '↑ ' : '↓ ') + esc(x.id) + '</b><span>' + esc(statusLabel(x)) + '</span></button>'
  ).join('') + '</div></div>';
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
function evRowHtml(e) {
  return '<div class="ev t-' + e.tone + '"><span class="edot"></span><span><span class="elab">' + esc(e.label) + '</span>' +
    (e.detail ? '<span class="edet">' + esc(e.detail) + '</span>' : '') + (e.runId ? '<span class="edet">run #' + e.runId + '</span>' : '') + '</span>' +
    '<span class="ets" title="' + abs(e.ts) + '">' + rel(e.ts) + '</span></div>';
}
let EV_TOK = 0;
const EV = { task: '', list: [], shown: 0, total: 0, hasMore: false, loading: false };
/* 事件分页：flow 只带最新 60 条，更早的按游标向后端 task_events 分页取（每次 100 条）；
   DOM 仍按 EVENT_BATCH 分批铺，不一次性把上千条塞进页面 */
function tabEvents(n) {
  const fresh = (n.events || []).slice().reverse();
  const totalFromFlow = Number(n.eventTotal || 0);
  if (!fresh.length && !(totalFromFlow > 0)) return '<div class="empty">暂无事件</div>';
  if (EV.task !== n.id) {
    EV.task = n.id; EV.shown = 0; EV.loading = false;
    EV.list = fresh;
    EV.total = Math.max(totalFromFlow, fresh.length);
    EV.hasMore = fresh.length < EV.total;
  } else {
    const ids = fresh.filter(e => e.id != null).map(e => e.id);
    const minId = ids.length ? Math.min(...ids) : null;
    if (minId != null) {
      const older = EV.list.filter(e => e.id != null && e.id < minId);
      EV.list = fresh.concat(older);
    } else EV.list = fresh;
    EV.total = Math.max(totalFromFlow, EV.list.length);
    EV.hasMore = EV.list.length < EV.total;
    if (EV.shown) EV.shown = Math.min(EV.list.length, Math.max(EV.shown, Math.min(EVENT_BATCH, fresh.length)));
  }
  if (!EV.shown) EV.shown = Math.min(EVENT_BATCH, EV.list.length);
  return '<div id="evBox"></div><div class="evmore" id="evMore"></div>';
}
async function loadOlderEvents(n) {
  if (EV.loading || !EV.hasMore) return;
  const oldest = EV.list[EV.list.length - 1];
  if (!oldest || oldest.id == null) { toast('无法加载更早事件：缺少事件游标'); return; }
  EV.loading = true;
  paintEvents(n);
  try {
    const page = await invoke('task_events', { board: st.board, taskId: n.id, beforeId: oldest.id, limit: 100 });
    const got = (page && Array.isArray(page.events)) ? page.events : [];
    const seen = new Set(EV.list.map(e => e.id).filter(x => x != null));
    const add = got.filter(e => e && !seen.has(e.id));
    EV.list = EV.list.concat(add);
    EV.total = Number(page && page.total) || Math.max(EV.total, EV.list.length);
    EV.hasMore = !!(page && page.hasMore);
    EV.shown = Math.min(EV.list.length, EV.shown + add.length);
  } catch (e) {
    toast('加载更早事件失败：' + msgOf(e));
  } finally {
    EV.loading = false;
    paintEvents(n);
  }
}
function paintEvents(n) {
  const box = $('#evBox');
  if (!box) return;
  const tok = ++EV_TOK;
  const rows = EV.list.slice(0, EV.shown);
  const chunks = chunkList(rows, EVENT_BATCH);
  let i = 0;
  const paintMore = () => {
    if (tok !== EV_TOK) return;
    const m = $('#evMore');
    if (!m) return;
    const total = Math.max(EV.total || 0, EV.list.length);
    if (EV.loading) {
      m.textContent = '正在加载更早事件…';
    } else if (EV.shown < EV.list.length) {
      m.innerHTML = '<button type="button" class="btn" id="evMoreBtn">加载更多（已加载 ' + EV.shown + ' / 共 ' + total + '）</button>';
      const btn = $('#evMoreBtn');
      if (btn) btn.addEventListener('click', () => {
        EV.shown = Math.min(EV.list.length, EV.shown + EVENT_BATCH);
        paintEvents(n);
      });
    } else if (EV.hasMore) {
      m.innerHTML = '<button type="button" class="btn" id="evOlderBtn">加载更早事件（已加载 ' + EV.list.length + ' / 共 ' + total + '）</button>';
      const btn = $('#evOlderBtn');
      if (btn) btn.addEventListener('click', () => { loadOlderEvents(n); });
    } else {
      m.textContent = EV.list.length > EVENT_BATCH || total > EV.list.length ? '已加载 ' + EV.list.length + ' / 共 ' + total + ' 条事件' : '共 ' + total + ' 条事件';
    }
  };
  let b = box;
  let inserted = 0;
  const step = () => {
    if (tok !== EV_TOK) return;
    b = $('#evBox');
    if (!b) return;
    if (chunks[i]) { b.insertAdjacentHTML('beforeend', chunks[i].map(evRowHtml).join('')); inserted += chunks[i].length; }
    i++;
    const m = $('#evMore');
    if (i < chunks.length) {
      if (m) m.textContent = '已加载 ' + inserted + ' / 共 ' + EV.list.length + ' 条…';
      setTimeout(step, 0);
    } else paintMore();
  };
  step();
}

/* ---------- interactions ---------- */
/* ---------- 保存视图（搜索词 + 状态筛选，按看板存本机） ---------- */
function saveViews() { try { localStorage.setItem(VIEWS_KEY, JSON.stringify(VIEWS)); } catch (e) { /* ignore */ } }
function saveWatch() { try { localStorage.setItem(WATCH_KEY, JSON.stringify(WATCH)); } catch (e) { /* ignore */ } }
function boardViews() { return VIEWS.filter(v => v.board === st.board); }
function sameView(v) {
  if ((v.q || '') !== st.q) return false;
  const a = Array.from(new Set(v.hidden || [])).sort().join(','), b = Array.from(st.hidden).sort().join(',');
  if (a !== b) return false;
  return filterEq(v, st.filter); // 旧视图缺条件筛选字段 → normalizeFilter 按「全部」比
}
function viewMenu(anchor) {
  const list = boardViews();
  const items = list.map(v => ({
    html: '<b>' + esc(v.name) + '</b><span class="sub">' + esc(viewSummary(v)) + '</span>',
    on: sameView(v), view: v
  }));
  items.push({ html: '<b>＋ 保存当前视图…</b><span class="sub">搜索 + 状态 + 筛选</span>', save: true });
  if (list.length) items.push({ html: '<b>管理视图…</b><span class="sub">删除</span>', manage: true });
  openMenu(anchor, '视图（当前看板）', items, it => {
    if (it.save) openSaveView();
    else if (it.manage) openViewManage(anchor);
    else if (it.view) applySavedView(it.view);
  });
}
function openViewManage(anchor) {
  const list = boardViews();
  if (!list.length) { toast('还没有保存的视图'); return; }
  openMenu(anchor, '删除视图', list.map(v => ({
    html: '<b>' + esc(v.name) + '</b><span class="sub">删除</span>', view: v
  })), it => {
    VIEWS = VIEWS.filter(x => !(x.board === it.view.board && x.name === it.view.name));
    saveViews(); toast('已删除视图「' + it.view.name + '」');
  });
}
function openSaveView() {
  closeMenu();
  const input = $('#viewName');
  if (!input) return;
  const autoName = (() => {
    if (st.q) return ('搜索 ' + st.q).slice(0, 24);
    if (isFilterActive(st.filter)) {
      const full = '筛选 ' + filterSummary(st.filter);
      return full.length > 24 ? full.slice(0, 23).replace(/[\s·]+$/, '') + '…' : full;
    }
    return '视图 ' + (boardViews().length + 1);
  })();
  input.value = autoName;
  $('#viewMask').hidden = false;
  setTimeout(() => { input.focus(); input.select(); }, 30);
}
function closeSaveView() { const m = $('#viewMask'); if (m) m.hidden = true; }
function confirmSaveView() {
  const input = $('#viewName');
  const v = cleanView(Object.assign({ name: input ? input.value : '', board: st.board, q: st.q, hidden: Array.from(st.hidden), collapseDone: st.collapseDone }, normalizeFilter(st.filter)));
  if (!v) { toast('先给视图起个名字'); if (input) input.focus(); return; }
  VIEWS = VIEWS.filter(x => !(x.board === v.board && x.name === v.name));
  VIEWS.unshift(v);
  VIEWS = parseViews(VIEWS);
  saveViews(); closeSaveView();
  toast('已保存视图「' + v.name + '」（本机，只含当前看板）');
}
function applySavedView(v) {
  st.q = v.q || '';
  const q = $('#q'); if (q) q.value = st.q;
  st.hidden = new Set(v.hidden || []);
  st.collapseDone = v.collapseDone !== false;
  st.filter = normalizeFilter(v); // 旧保存视图没有条件筛选字段 → 全部
  saveState();
  buildChips(); relayout(true); applySearch();
  toast('已应用视图「' + v.name + '」');
}

/* ---------- 关注任务（本机记录，跨项目跳转） ---------- */
function isWatched(board, project, id) { return WATCH.some(w => watchKey(w.board, w.project, w.id) === watchKey(board, project, id)); }
function updateWatchBtn() {
  const c = $('#watchCnt');
  if (c) { c.textContent = String(WATCH.length); c.hidden = !WATCH.length; }
  const b = $('#watchBtn');
  if (b) {
    b.classList.toggle('has-watch', WATCH.length > 0);
    b.classList.toggle('on', !!st.watchOnly);
    b.setAttribute('aria-pressed', st.watchOnly ? 'true' : 'false');
    b.title = st.watchOnly ? '关注视图：只显示已关注任务（点击退出，W）' : '关注任务：只看当前项目里已关注的任务（W）';
  }
  const dw = $('#dWatch');
  if (dw && D && st.selected) {
    const on = isWatched(st.board, st.project, st.selected);
    dw.textContent = on ? '★ 已关注' : '☆ 关注';
    dw.classList.toggle('on', on);
    dw.title = on ? '取消关注这个任务' : '关注这个任务（在关注视图里只看已关注任务）';
  }
}
/* 关注虚拟视图（FlowLens-62）：任务页只看当前项目已关注节点；不写库、不改 fl.v1 */
function setWatchOnly(on) {
  const next = !!on;
  if (st.watchOnly === next) { updateWatchBtn(); return; }
  st.watchOnly = next;
  updateWatchBtn();
  if (D) {
    closeFocusIfWatchedGone();
    buildNodes();
    relayout(true);
    buildLegend();
    applySearch();
    if (st.view === 'timeline') renderTimeline();
    if (st.view === 'table') renderTableView();
  }
  toast(next ? (WATCH.length ? '关注视图：只显示已关注任务' : '关注视图：还没有关注任务，先在任务抽屉点「☆ 关注」') : '已退出关注视图');
}
function closeFocusIfWatchedGone() {
  if (!FOCUS) return;
  const any = D && D.nodes.some(n => FOCUS.ids.has(n.id) && !st.watchOnly || FOCUS.ids.has(n.id) && isWatched(st.board, st.project, n.id));
  if (!any) clearFocus();
}
function refreshWatchFromFlow() {
  if (!D || !st.board || !st.project) return;
  let changed = false;
  const pname = (D.project && D.project.name) || ((projects.find(p => p.id === st.project) || {}).name) || st.project;
  for (const w of WATCH) {
    if (w.board !== st.board || w.project !== st.project) continue;
    const n = NM.get(w.id);
    if (!n) continue;
    if (w.title !== n.title || w.status !== n.status || w.assignee !== (n.assignee || '') || w.projectName !== pname) {
      w.title = n.title; w.status = n.status; w.assignee = n.assignee || ''; w.projectName = pname; changed = true;
    }
  }
  if (changed) saveWatch();
}
function toggleWatch(n) {
  if (!n) return;
  const k = watchKey(st.board, st.project, n.id);
  const exists = WATCH.some(w => watchKey(w.board, w.project, w.id) === k);
  if (exists) { WATCH = removeWatch(WATCH, st.board, st.project, n.id); toast('已取消关注 ' + n.id); }
  else {
    const pname = (D && D.project && D.project.name) || ((projects.find(p => p.id === st.project) || {}).name) || st.project;
    WATCH = upsertWatch(WATCH, { board: st.board, project: st.project, projectName: pname, id: n.id, title: n.title, status: n.status, assignee: n.assignee || '' });
    toast('已关注 ' + n.id + '（顶部「关注」里查看）');
  }
  saveWatch(); updateWatchBtn();
}
function watchStatusText(w) {
  let n = null;
  if (D && st.board === w.board && st.project === w.project) n = NM.get(w.id);
  if (n) return { s: n.orphan ? 'archived' : n.status, t: statusLabel(n) };
  const s = STATUS[w.status] ? w.status : 'todo';
  return { s: s, t: STATUS[s][0] };
}
function openWatch() {
  /* 关注改为任务页虚拟视图（阶段 1）：只显示当前项目已关注任务，不再弹跨项目弹窗 */
  closeMenu();
  if (currentPage !== 'tasks') navigate('tasks');
  setWatchOnly(true);
  updateWatchBtn();
}
function closeWatch() { const m = $('#watchMask'); if (m) m.hidden = true; }
function renderWatch() {
  const body = $('#watchBody'), sub = $('#watchSub');
  if (sub) sub.textContent = '本机保存 ' + WATCH.length + ' 个 · 点击跳到对应项目的任务';
  if (!body) return;
  if (!WATCH.length) {
    body.innerHTML = '<div class="iempty">还没有关注任务。打开任意任务详情，点右上角「☆ 关注」，就能在这里跨项目追踪。</div>';
    return;
  }
  body.innerHTML = WATCH.map((w, i) => {
    const stt = watchStatusText(w);
    return '<div class="wrow">' +
      '<button class="irow" data-i="' + i + '" title="跳转到 ' + esc(w.projectName || w.project) + ' 的这个任务">' +
      '<span class="idot" style="--ic:var(--st-' + stt.s + ')"></span><span class="iid">' + esc(w.id) + '</span>' +
      '<span class="ititle">' + esc(w.title || '（任务已不在当前流程图）') + '</span>' +
      '<span class="imeta">' + esc(stt.t) + ' · ' + esc(w.projectName || w.project) + (w.assignee ? ' · ' + esc(w.assignee) : '') + '</span></button>' +
      '<button class="wx" data-del="' + i + '" title="取消关注">×</button></div>';
  }).join('');
}

/* ---------- 全局搜索：本机跨全部看板含归档；远程/浏览器预览退回当前看板未归档 ---------- */
let gsNative = false, gsQueryTimer = 0, gsErr = '';
function globalSearchNative() {
  return detectGlobalSearchNative({ isTauri: isTauri, mode: CUR_MODE, remoteBtn: $('#connBtn') });
}
function openGlobalSearch() {
  closeMenu();
  $('#gsMask').hidden = false;
  gsNative = globalSearchNative();
  const inp = $('#gsQ');
  if (inp) { if (!inp.value && st.q) inp.value = st.q; setTimeout(() => { inp.focus(); inp.select(); }, 30); }
  if (gsNative) {
    gsErr = '';
    GS_HITS = [];
    renderGlobalResults();
    const q = ((inp && inp.value) || '').trim();
    if (q) runNativeGlobalSearch(q);
  } else {
    ensureGlobalRows(false);
  }
}
function closeGlobalSearch() {
  const m = $('#gsMask'); if (m) m.hidden = true;
  gsToken++; gsLoading = false;
  clearTimeout(gsQueryTimer);
}
function onGlobalQueryInput() {
  if (!gsNative) { renderGlobalResults(); return; }
  clearTimeout(gsQueryTimer);
  const q = (($('#gsQ') && $('#gsQ').value) || '').trim();
  if (!q) {
    gsToken++; gsLoading = false; GS_HITS = []; gsErr = ''; renderGlobalResults(); return;
  }
  renderGlobalResults();
  gsQueryTimer = setTimeout(() => runNativeGlobalSearch(q), 160);
}
async function runNativeGlobalSearch(q) {
  if (!gsNative) return;
  const token = ++gsToken;
  gsLoading = true; gsErr = '';
  renderGlobalResults();
  try {
    const rows = await invoke('global_search', { q: q, limit: 80 });
    if (token !== gsToken) return;
    GS_HITS = (Array.isArray(rows) ? rows : []).map(nativeHitRow);
    gsLoading = false;
    renderGlobalResults();
  } catch (e) {
    if (token !== gsToken) return;
    GS_HITS = [];
    gsErr = msgOf(e);
    gsLoading = false;
    renderGlobalResults();
  }
}
async function ensureGlobalRows(force) {
  const now = Date.now();
  if (!force && gsCache && gsCache.board === st.board && now - gsCache.at < 15000 && !gsLoading) { renderGlobalResults(); return; }
  if (gsLoading) return;
  gsLoading = true;
  const token = ++gsToken, board = st.board, ps = (projects || []).slice();
  renderGlobalResults();
  const flows = {};
  await Promise.all(ps.map(async p => {
    try { flows[p.id] = await invoke('get_flow', { board: board, project: p.id }); } catch (e) { /* 单个项目读取失败不拖死全局搜索 */ }
  }));
  if (token !== gsToken) return;
  GS_ROWS = flattenRows(board, ps, flows);
  gsCache = { board: board, at: Date.now() };
  gsLoading = false;
  renderGlobalResults();
}
function renderGlobalResults() {
  const body = $('#gsBody'); if (!body) return;
  const sub = $('#gsSub');
  const q = (($('#gsQ') && $('#gsQ').value) || '').trim();
  if (sub) sub.textContent = globalSearchSubtitle(gsNative);
  if (gsErr) { body.innerHTML = '<div class="iempty">全局检索失败：' + esc(gsErr) + '</div>'; GS_HITS = []; return; }
  if (gsLoading) {
    body.innerHTML = '<div class="iempty">' + globalSearchLoadingText(gsNative) + '</div>';
    return;
  }
  if (!q) {
    body.innerHTML = '<div class="iempty">' + globalSearchEmptyText(gsNative, (projects || []).length, GS_ROWS.length) + '</div>';
    GS_HITS = [];
    return;
  }
  if (!gsNative) GS_HITS = searchRows(GS_ROWS, q, 80);
  if (!GS_HITS.length) { body.innerHTML = '<div class="iempty">' + esc(globalSearchNoMatchText(q, gsNative)) + '</div>'; return; }
  body.innerHTML = GS_HITS.map((r, i) => {
    const n = r.node;
    const archived = r.archived || n.status === 'archived';
    const s = archived ? 'archived' : (STATUS[n.status] ? n.status : 'todo');
    const matched = r.matchedIn && r.matchedIn.length ? r.matchedIn.join(' / ') : '';
    return '<button class="irow' + (archived ? ' gs-archived' : '') + '" data-i="' + i + '" title="跳转到 ' + esc(r.projectName) + (r.snippet ? '：' + esc(r.snippet) : '') + '">' +
      '<span class="idot" style="--ic:var(--st-' + s + ')"></span><span class="iid">' + esc(n.id) + '</span>' +
      '<span class="ititle">' + esc(n.title) + '</span>' +
      '<span class="imeta">' + (archived ? '已归档 · ' : '') + esc(STATUS[s] ? STATUS[s][0] : s) + ' · ' + esc(r.projectName) + (n.assignee ? ' · ' + esc(n.assignee) : '') +
      (matched ? ' · 命中 ' + esc(matched) : '') + '</span>' +
      (r.snippet ? '<span class="ibm gs-snip">' + esc(r.snippet) + '</span>' : '') + '</button>';
  }).join('');
}
async function jumpToRef(ref) {
  if (!ref) return;
  closeWatch(); closeGlobalSearch(); closeMenu();
  if (ref.board === st.board && ref.project === st.project) {
    if (NM.has(ref.id)) jumpToNode(ref.id); else toast('当前流程图里没有这个任务');
    return;
  }
  try {
    st.board = ref.board;
    projects = await invoke('list_projects', { board: st.board });
    /* 归档任务所属项目可能已不在注册列表：仍尝试按 project id 读取，能定位就打开 */
    st.project = ref.project; st.selected = null; closeDrawer(); saveState();
    await loadFlow(true);
    if (NM.has(ref.id)) jumpToNode(ref.id); else toast('这个任务不在项目流程图里（可能已归档或项目已移除）');
  } catch (e) { toast('跳转失败：' + msgOf(e)); }
}

/* ---------- ⌘K 命令面板（全部是本地导航 / 打开本机弹窗，远程模式同样可用） ---------- */
let PAL_ITEMS = [], PAL_HITS = [], PAL_SEL = 0;

/* 每次打开时现算命令表：boards / projects 随切看板、刷新而变，不能写死 */
function paletteCommands() {
  const out = [];
  /* 固定入口排前面：空 query 时正好铺满前 12 条，所有命令一眼可见；
     看板 / 项目按当前数据现算排在后面，靠输入名称或「看板 / 项目」筛出来。
     只调已有函数，不依赖未合入的功能。 */
  out.push(
    { id: 'view:flow', label: '切到流程图视图', hint: '流程图（节点依赖）', keywords: ['流程图', '视图', 'flow', 'view'], run: () => setView('flow') },
    { id: 'view:timeline', label: '切到时间线视图', hint: '时间线（甘特图）：按开始时间排布', keywords: ['时间线', '甘特', '视图', 'timeline', 'gantt', 'view'], run: () => setView('timeline') },
    { id: 'view:table', label: '切到表格视图', hint: '表格：状态 / 编号 / 标题 / 责任人 / 优先级 / 次数 / 耗时 / 创建时间', keywords: ['表格', '视图', 'table', 'list', 'view'], run: () => setView('table') },
    { id: 'agents', label: '打开 Agent 架构', hint: '所有 Agent 的团队架构 · 谁在工作 · 正在执行的任务与命令', keywords: ['agent', '架构', '团队', '命令', 'architecture', 'agents', '实时'], run: () => openAgents() },
    { id: 'insight', label: '打开项目体检', hint: '洞察：体检 / 趋势 / 费用 / 失败指纹 / 耗时与用量 / AI 简报', keywords: ['体检', '洞察', 'insights', '健康', '报告'], run: () => openInsights('health') },
    { id: 'allboards', label: '跨看板总览', hint: '一屏查看所有看板的项目数与状态分布', keywords: ['看板', '总览', 'boards', 'overview'], run: () => openAllBoards() },
    { id: 'alerts', label: '打开告警中心', hint: '动态与提醒：任务状态变化、提醒规则', keywords: ['告警', '提醒', '动态', 'alerts', '通知'], run: () => openAlerts() },
    { id: 'watch', label: '打开关注列表', hint: '已关注任务（跨项目追踪）', keywords: ['关注', 'watch', '收藏', '星标'], run: () => openWatch() },
    { id: 'search', label: '全局搜索', hint: '跨全部看板含归档：任务 / 评论 / 事件 / 运行记录', keywords: ['搜索', '查找', 'search', 'global', 'find'], run: () => openGlobalSearch() },
    { id: 'settings', label: '打开设置', hint: '连接 Hermes（本地 / 远程）· Harness 接入', keywords: ['设置', '连接', '远程', 'settings', 'config', 'harness'], run: () => openConn() },
    { id: 'settings:ui', label: '界面偏好设置', hint: '紧凑度 / 字号 / 默认视图', keywords: ['界面', '字号', '紧凑度', '默认视图', 'ui', 'density', 'font'], run: () => openConn('ui') },
    { id: 'help', label: '查看快捷键帮助', hint: '全部快捷键与操作说明', keywords: ['帮助', '快捷键', 'help'], run: () => openHelp() },
    { id: 'export', label: '导出流程图', hint: 'PNG / SVG / Markdown / HTML 报告 / Mermaid / CSV', keywords: ['导出', 'export', 'png', 'svg', 'markdown', 'html', '报告', 'report', 'csv', 'mermaid'], run: () => openExportMenu() },
    { id: 'focus:running', label: '聚焦执行中', hint: '跳到第一个执行中的任务', keywords: ['聚焦', '执行中', '运行中', 'running', 'focus'], run: () => focusRunning() },
    { id: 'fit', label: '适应画布', hint: '把所有节点缩放到可见范围', keywords: ['适应', '画布', '缩放', 'fit', 'zoom'], run: () => fit() },
    { id: 'insight:trend', label: '洞察：趋势', hint: '7/30 天吞吐、积压、负责人负载与预测', keywords: ['趋势', 'insights', 'trend', '吞吐'], run: () => openInsights('trend') },
    { id: 'insight:cost', label: '洞察：费用', hint: '费用归因、无效开销与 30 天费用趋势', keywords: ['费用', '成本', 'insights', 'cost', '用量'], run: () => openInsights('cost') },
    { id: 'insight:failsig', label: '洞察：失败指纹', hint: '同错归并，点指纹聚焦看板', keywords: ['失败', '指纹', 'insights', 'error', 'failsig'], run: () => openInsights('failsig') },
    { id: 'insight:usage', label: '洞察：耗时与用量', hint: '按负责人 / 模型的任务、运行、失败、tokens、费用与 7 天趋势', keywords: ['耗时', '用量', 'token', 'insights', 'usage', '明细'], run: () => openInsights('usage') },
    { id: 'insight:brief', label: '洞察：AI 简报', hint: '生成 AI 周报与查看本机简报归档', keywords: ['AI', '周报', '简报', '归档', 'insights', 'brief'], run: () => openInsights('brief') },
    { id: 'go:command', label: '进入指挥中心', hint: '当前项目与运行态势总览', keywords: ['指挥中心', '首页', 'command', 'dashboard'], run: () => navigate('command') },
    { id: 'go:tasks', label: '进入任务视图', hint: '流程图 / 时间线 / 表格', keywords: ['任务', '流程图', 'tasks'], run: () => navigate('tasks') },
    { id: 'go:inbox', label: '进入待我处理', hint: '待我处理', keywords: ['待我处理', '收件箱', 'inbox', '待审'], run: () => navigate('inbox') },
    { id: 'settings:brief', label: '设置：简报', hint: '驻留简报规则与最近生成历史', keywords: ['设置', '简报', '周报', 'brief'], run: () => openConn('brief') },
    { id: 'settings:notify', label: '设置：通知', hint: '桌面通知与推送规则', keywords: ['设置', '通知', 'notify'], run: () => openConn('notify') },
    { id: 'settings:audit', label: '设置：审计', hint: '本机写操作审计记录与导出', keywords: ['设置', '审计', 'audit'], run: () => openConn('audit') },
    { id: 'settings:advanced', label: '设置：高级', hint: '只读查询台与高级选项', keywords: ['设置', '高级', '查询台', 'advanced', 'query'], run: () => openConn('advanced') }
  );
  /* 切到各看板（当前看板只提示不重切，避免项目被重置成第一个） */
  for (const b of boards) {
    const cur = b.slug === st.board;
    out.push({
      id: 'board:' + b.slug,
      label: '切到看板：' + boardDisplayName(b.slug, b.name),
      hint: b.slug + (cur ? ' · 当前' : ''),
      keywords: ['看板', '切换看板', 'board', 'switch', b.slug],
      run: () => { if (cur) { toast('已经在看板 ' + b.slug); return; } return switchBoard(b.slug); }
    });
  }
  /* 切到各项目（当前看板内已注册的项目） */
  for (const p of projects) {
    const cur = p.id === st.project;
    const name = p.name || p.slug || p.id;
    const hint = [p.slug && p.slug !== name ? p.slug : '', cur ? '当前' : (st.board || '')].filter(Boolean).join(' · ');
    out.push({
      id: 'project:' + p.id,
      label: '切到项目：' + name,
      hint: hint,
      keywords: ['项目', '切换项目', 'project', 'switch', p.slug || '', p.id || ''],
      run: () => { if (cur) { toast('已经在这个项目'); return; } return switchProject(p.id); }
    });
  }
  return out;
}
function paletteOpen() { const m = $('#palMask'); return !!(m && !m.hidden); }
function openPalette() {
  closeMenu();
  const mask = $('#palMask');
  if (!mask) return;
  PAL_ITEMS = paletteCommands();
  PAL_SEL = 0;
  mask.hidden = false;
  const inp = $('#palQ');
  if (inp) { inp.value = ''; inp.focus(); } /* 打开时清空并聚焦，直接可打字 */
  renderPalette();
}
function closePalette() {
  const m = $('#palMask');
  if (m) m.hidden = true;
  const box = $('#palList');
  if (box) box.innerHTML = ''; /* 旧结果一并清掉，别留着可点的脏行 */
  PAL_HITS = []; PAL_SEL = 0; /* 清掉旧命中，避免关闭后 Enter 误触旧命令 */
}
function togglePalette() { if (paletteOpen()) closePalette(); else openPalette(); }
function renderPalette() {
  const inp = $('#palQ'), box = $('#palList'), cnt = $('#palCount');
  const q = inp ? inp.value : '';
  PAL_HITS = filterPalette(PAL_ITEMS, q);
  if (!PAL_HITS.length) PAL_SEL = -1; else if (PAL_SEL < 0 || PAL_SEL >= PAL_HITS.length) PAL_SEL = 0;
  if (box) box.innerHTML = paletteHtml(PAL_HITS, PAL_SEL, q);
  const typed = !!q.trim();
  if (cnt) cnt.textContent = PAL_ITEMS.length ? (typed ? '匹配 ' + PAL_HITS.length + ' / ' + PAL_ITEMS.length + ' 条' : '共 ' + PAL_ITEMS.length + ' 条，显示前 ' + PAL_HITS.length + ' 条 · 输入可筛看板 / 项目') : '';
  const act = $('#palList .palrow.on');
  if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  if (inp) { if (PAL_HITS.length) inp.setAttribute('aria-activedescendant', 'palRow' + PAL_SEL); else inp.removeAttribute('aria-activedescendant'); }
}
function palSync(scroll) {
  $$('#palList .palrow').forEach((el, i) => {
    const on = i === PAL_SEL;
    el.classList.toggle('on', on);
    el.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const inp = $('#palQ');
  if (inp) { if (PAL_SEL >= 0) inp.setAttribute('aria-activedescendant', 'palRow' + PAL_SEL); else inp.removeAttribute('aria-activedescendant'); }
  if (scroll) { const act = $('#palList .palrow.on'); if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' }); }
}
function palMove(d) {
  const n = PAL_HITS.length;
  if (!n) return;
  PAL_SEL = ((PAL_SEL < 0 ? 0 : PAL_SEL) + d + n) % n;
  palSync(true);
}
function palRun() {
  const it = PAL_HITS[PAL_SEL];
  if (!it) return;
  closePalette(); /* 先关面板再执行，避免弹窗打开后又被面板盖住 / 抢焦点 */
  try {
    const r = it.run();
    if (r && typeof r.catch === 'function') r.catch(e => toast('命令执行失败：' + msgOf(e)));
  } catch (e) { toast('命令执行失败：' + msgOf(e)); }
}

/* ---------- 快捷键帮助 / 弹窗 ---------- */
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

  /* 连线上的 × 按钮（SVG 里动态生成，走事件委托）：
     按下就拦住画布平移 / 关抽屉；点 × 弹「删除依赖」确认 */
  const edSvg = $('#edges');
  edSvg.addEventListener('pointerdown', e => {
    const hit = e.target.closest && e.target.closest('.edgeg');
    if (!hit) return;
    e.stopPropagation();
    if (e.target.closest('.edel')) e.preventDefault();
  });
  edSvg.addEventListener('click', e => {
    const del = e.target.closest && e.target.closest('.edel');
    if (!del) return;
    e.stopPropagation();
    const why = linkLockReason();
    if (why) { toast(why); return; }
    openLkPop('unlink', del.dataset.src, del.dataset.tgt, e.clientX, e.clientY);
  });
  /* 点弹层外面收起依赖确认（写入中不关） */
  document.addEventListener('pointerdown', e => {
    if (!LKC || LKC.busy) return;
    if (e.target.closest && e.target.closest('#lkPop')) return;
    hideLkPop();
  }, true);

  $('#zIn').addEventListener('click', () => { const c = canvas.getBoundingClientRect(); zoomAt(c.width / 2, c.height / 2, 1.18); });
  $('#zOut').addEventListener('click', () => { const c = canvas.getBoundingClientRect(); zoomAt(c.width / 2, c.height / 2, 1 / 1.18); });
  $('#zFit').addEventListener('click', fit);
  const critChip = $('#critChip');
  if (critChip) critChip.addEventListener('click', () => setCrit(!st.crit));
  $('#themeBtn').addEventListener('click', () => { setTheme(st.theme === 'light' ? 'dark' : 'light'); saveState(); });
  $('#alertBtn').addEventListener('click', openAlerts);
  { const sb = $('#stallBtn'); if (sb) sb.addEventListener('click', openStall);
    const sx = $('#stallX'); if (sx) sx.addEventListener('click', closeStall);
    const sm = $('#stallMask'); if (sm) sm.addEventListener('pointerdown', e => { if (e.target === sm) closeStall(); });
    const srf = $('#stallRefresh'); if (srf) srf.addEventListener('click', () => { lastStallPoll = 0; pollStall(true); });
    const ssv = $('#stallSave'); if (ssv) ssv.addEventListener('click', () => {
      const a = $('#stallSlowMin'), b = $('#stallStallMin');
      const P = stallPrefsSet(a ? a.value : 10, b ? b.value : 20);
      const au = $('#stallAuto');
      const ad = stallAutoSet(au ? !!au.checked : true);
      if (a) a.value = String(P.slowMin); if (b) b.value = String(P.stallMin);
      lastStallPoll = 0; pollStall(true);
      toast(ad ? '卡死雷达：自适应阈值已开（按负责人历史 P90）' : '卡死雷达阈值：偏慢 ≥' + P.slowMin + ' 分 · 卡死 ≥' + P.stallMin + ' 分');
    });
    const sb2 = $('#stallBody'); if (sb2) sb2.addEventListener('click', e => {
      const b = e.target && e.target.closest ? e.target.closest('[data-sact]') : null;
      if (b) stallModalAct(b.dataset.sact, b.dataset.id);
    });
  }
  $('#alertX').addEventListener('click', () => closeAlerts());
  $('#alertMask').addEventListener('pointerdown', e => { if (e.target === $('#alertMask') && !e.target.classList.contains('page-shell')) closeAlerts(); });
  $('#alertSys').addEventListener('change', e => { alertsEnabled = !!e.target.checked; saveAlerts(); });
  $('#alertStale').addEventListener('change', e => { alertStaleMin = +e.target.value || 60; saveAlerts(); });
  $('#alertClear').addEventListener('click', () => { ALERTS = []; alertUnread = 0; ALERT_ACKS = {}; saveAcks(); saveAlerts(); updateBell(); renderAlerts(); toast('动态记录与确认状态已清空'); });
  $('#ruleAdd').addEventListener('click', addRuleFromForm);
  $('#ruleWho').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addRuleFromForm(); } });
  $('#hitList').addEventListener('click', e => {
    const rp = e.target.closest('[data-hrep]');
    if (rp) {
      const h = HITS[+rp.dataset.hrep]; const t = repushText(h);
      if (!t) { toast('这条记录没有摘要，推不了'); return; }
      invoke('system_notify', { title: t.title, body: t.body, id: h.taskId || '' }).then(() => toast('已重推：' + t.title)).catch(err => toast('重推失败：' + msgOf(err)));
      return;
    }
    const lc = e.target.closest('[data-hloc]');
    if (lc) {
      const h = HITS[+lc.dataset.hloc]; if (!h) return;
      if (h.taskId) { closeAlerts(true); openTaskAnywhere(h.taskId); }
      else { closeAlerts(); toast('这条记录没有任务号'); }
    }
  });
  $('#hitClear').addEventListener('click', () => { HITS = []; saveHits(); renderHits(); toast('规则命中历史已清空'); });
  $('#ruleList').addEventListener('click', e => {
    const del = e.target.closest('[data-rdel]');
    if (del) { RULES = removeRule(RULES, del.dataset.rdel); saveRules(); renderRules(); toast('规则已删除'); return; }
    const tog = e.target.closest('[data-tog]');
    if (tog) { RULES = RULES.map(r => r.id === tog.dataset.tog ? { ...r, enabled: !r.enabled } : r); saveRules(); renderRules(); }
  });
  $('#portX').addEventListener('click', closePortfolio);
  $('#portReload').addEventListener('click', loadPortfolio);
  $('#portMask').addEventListener('pointerdown', e => { if (e.target === $('#portMask')) closePortfolio(); });
  updateBell();
  const tv = $('#tableview');
  if (tv) tv.addEventListener('click', e => {
    const row = e.target.closest('[data-jump]');
    if (!row) return;
    const id = row.dataset.jump;
    if (st.view !== 'flow') setView('flow');
    jumpToNode(id);
  });
  const asearch = $('#alertSearch');
  if (asearch) asearch.addEventListener('input', () => { ALERT_Q = asearch.value; renderAlerts(); });
  const akind = $('#alertKind');
  if (akind) akind.addEventListener('change', () => { ALERT_KIND = akind.value; renderAlerts(); });
  const uiD = $('#uiDensity'), uiF = $('#uiFont'), uiV = $('#uiDefaultView');
  const onUiPref = () => {
    UI = applyUiPrefs(saveUiPrefs({ density: uiD.value, font: uiF.value, defaultView: uiV.value }));
  };
  if (uiD) uiD.addEventListener('change', onUiPref);
  if (uiF) uiF.addEventListener('change', onUiPref);
  if (uiV) uiV.addEventListener('change', onUiPref);
  const uiDone = $('#uiDone'); if (uiDone) uiDone.addEventListener('click', closeConn);
  const autoCb = $('#autoStart');
  if (autoCb) autoCb.addEventListener('change', () => {
    if (!isTauri) return;
    const want = autoCb.checked;
    autoCb.disabled = true;
    invoke('autostart_set', { enabled: want }).then(st => {
      paintAutostart(st);
      toast(st.enabled ? '已开启开机自启（下次登录静默启动）' : '已关闭开机自启');
    }).catch(e => {
      autoCb.checked = !want;
      autoCb.disabled = false;
      toast('设置开机自启失败：' + msgOf(e));
    });
  });
  $('#connBtn').addEventListener('click', () => openConn());
  /* 外壳导航（阶段 1） */
  const sbT = $('#sbToggle'); if (sbT) sbT.addEventListener('click', () => applySidebar(!document.body.classList.contains('sb-collapsed'), true));
  for (const id of ['navCommand', 'navTasks', 'navInbox', 'navInsights']) {
    const b = $('#' + id);
    if (b) b.addEventListener('click', () => { closeMenu(); navigate(b.dataset.page); });
  }
  const tabArch = $('#agentTabArch'); if (tabArch) tabArch.addEventListener('click', () => setAgentTab('arch'));
  const feedTgl = $('#agentFeedToggle');
  if (feedTgl) feedTgl.addEventListener('click', () => setAgentFeedOpen(feedTgl.getAttribute('aria-expanded') !== 'true'));
  const tabLive = $('#agentTabLive'); if (tabLive) tabLive.addEventListener('click', () => setAgentTab('live'));
  const asp = $('#agentSessionBody'); if (asp) asp.addEventListener('click', e => {
    const c = e.target.closest('.lv-card[data-task]');
    if (c) openLiveTask(c.dataset.task);
  });
  const cmdP = $('#pageCommand'); if (cmdP) cmdP.addEventListener('click', cmdClick);
  const inbP = $('#pageInbox');
  if (inbP) {
    inbP.addEventListener('click', inboxClick);
    inbP.addEventListener('input', inboxInput);
    inbP.addEventListener('change', inboxInput);
    inbP.addEventListener('keydown', e => {
      if (!IB.act || IB.act.busy) return;
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); runInboxAct(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); IB.act = null; renderInbox(); }
    });
  }
  const gst = $('#globalSearchTop'); if (gst) gst.addEventListener('click', openGlobalSearch);
  const ntt = $('#newTaskTop'); if (ntt) ntt.addEventListener('click', openNewTask);
  bindTemplates(); loadTplsFile();
  const adn = $('#advancedDone'); if (adn) adn.addEventListener('click', closeConn);
  const ntb = $('#newTaskBtn'); if (ntb) ntb.addEventListener('click', openNewTask);
  $('#newX').addEventListener('click', closeNewTask);
  $('#newTaskCancel').addEventListener('click', closeNewTask);
  $('#newMask').addEventListener('pointerdown', e => { if (e.target === $('#newMask')) closeNewTask(); });
  $('#nbX').addEventListener('click', closeNewBoard);
  $('#nbCancel').addEventListener('click', closeNewBoard);
  $('#nbGo').addEventListener('click', submitNewBoard);
  $('#newBoardMask').addEventListener('pointerdown', e => { if (e.target === $('#newBoardMask')) closeNewBoard(); });
  $('#newBoardMask .modal').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeNewBoard(); } });
  $('#npX').addEventListener('click', closeNewProject);
  $('#npCancel').addEventListener('click', closeNewProject);
  $('#npGo').addEventListener('click', submitNewProject);
  $('#newProjectMask').addEventListener('pointerdown', e => { if (e.target === $('#newProjectMask')) closeNewProject(); });
  $('#newProjectMask .modal').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeNewProject(); } });
  ['#npName', '#npSlug', '#npPath'].forEach(sel => $(sel).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitNewProject(); } }));
  $('#abX').addEventListener('click', closeAllBoards);
  $('#abReload').addEventListener('click', () => { loadAllBoards(); });
  $('#allBoardsMask').addEventListener('pointerdown', e => { if (e.target === $('#allBoardsMask')) closeAllBoards(); });
  $('#allBoardsMask .modal').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeAllBoards(); } });
  $('#abBody').addEventListener('click', e => {
    const row = e.target.closest('.abrow'); if (!row) return;
    const slug = row.dataset.slug || '';
    closeAllBoards();
    /* 当前看板行只关窗：重走 switchBoard 会把项目重置成该看板第一个 */
    if (slug && slug !== st.board) switchBoard(slug);
  });
  $('#nbSlug').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitNewBoard(); } });
  $('#nbName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitNewBoard(); } });
  $('#newTaskGo').addEventListener('click', submitNewTask);
  $('#newMask .modal').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeNewTask(); } });
  $('#newTaskTitle').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitNewTask(); } });
  $('#newTaskTitle').addEventListener('input', () => { const r = $('#newTaskRes'); if (r && !r.hidden) r.hidden = true; });
  $('#newTabForm').addEventListener('click', () => { if (!newBusy && !REQ.busy) setNewMode('form'); });
  $('#newTabAgent').addEventListener('click', () => { if (!newBusy && !REQ.busy) setNewMode('agent'); });
  const tabReq = $('#newTabReq'); if (tabReq) tabReq.addEventListener('click', () => { if (!newBusy && !REQ.busy) setNewMode('req'); });
  const reqGen = $('#newReqGen'); if (reqGen) reqGen.addEventListener('click', () => generateProposal(''));
  const reqAgain = $('#newReqAgain'); if (reqAgain) reqAgain.addEventListener('click', () => {
    const fb = ($('#newReqMore') || {}).value || '';
    if (!String(fb).trim()) { reqRes('bad', '先写一句补充要求，再点「按补充修改再生成」'); return; }
    generateProposal(String(fb));
  });
  $('#newAgentText').addEventListener('input', () => { const r = $('#newTaskRes'); if (r && !r.hidden) r.hidden = true; });
  $('#newTaskAssignee').addEventListener('change', updateAgentCtx);
  $('#newTaskProject').addEventListener('input', updateAgentCtx);
  $('#newTaskProject').addEventListener('change', updateAgentCtx);
  $('#newAgentText').addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submitNewTask(); } });
  $('#newTaskBody').addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submitNewTask(); } });
  $('#connX').addEventListener('click', closeConn);
  bindAuditUi();
  bindLocate();
  $('#connCancel').addEventListener('click', closeConn);
  $('#connMask').addEventListener('pointerdown', e => { if (e.target === $('#connMask') && !e.target.classList.contains('page-shell')) closeConn(); });
  document.querySelectorAll('#connModal .mode').forEach(b => b.addEventListener('click', () => { connMode = b.dataset.mode === 'remote' ? 'remote' : 'local'; syncConnMode(); }));
  $('#connTestBtn').addEventListener('click', testConn);
  $('#connSave').addEventListener('click', saveConn);
  document.querySelectorAll('#connModal .stab').forEach(b => b.addEventListener('click', () => {
    /* 直接交给 setSettingsTab 做白名单校验（含 ui 页签）；这里再手写映射曾漏掉 ui，点了跳回连接页 */
    setSettingsTab(b.dataset.stab);
  }));
  $('#bfSave').addEventListener('click', saveBriefCfg);
  $('#bfCancel').addEventListener('click', closeConn);
  $('#bfNow').addEventListener('click', () => { generateBrief('manual'); });
  $('#bfTime').addEventListener('keydown', e => { if (e.key === 'Enter') saveBriefCfg(); });
  $('#harnessProbe').addEventListener('click', probeHarnessDraft);
  $('#harnessCancel').addEventListener('click', closeConn);
  $('#harnessSave').addEventListener('click', saveHarness);
  $('#ntSave').addEventListener('click', saveNotify);
  $('#ntTest').addEventListener('click', testNotify);
  $('#ntCancel').addEventListener('click', closeConn);
  $('#ntMinInt').addEventListener('keydown', e => { if (e.key === 'Enter') saveNotify(); });
  ['#ntUrl', '#ntQuietStart', '#ntQuietEnd'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('keydown', e => { if (e.key === 'Enter') testNotify(); });
  });
  $('#connUrl').addEventListener('keydown', e => { if (e.key === 'Enter') $('#connToken').focus(); });
  $('#connToken').addEventListener('keydown', e => { if (e.key === 'Enter') testConn(); });
  $('#liveBtn').addEventListener('click', () => toggleLive());
  $('#agentBtn').addEventListener('click', () => openAgents('arch'));
  updateShellBadges();
  if (AG.open) {
    const page = $('#agentPage');
    if (page && !page.hidden) page.hidden = false;
  }
  $('#agentX').addEventListener('click', () => closeAgents());
  $('#agentFeed').addEventListener('click', e => {
    const row = e.target.closest('.ag-fl'); if (!row) return;
    const node = $('#agentStageInner').querySelector('.ag-node[data-agent="' + CSS.escape(row.dataset.agent) + '"]');
    if (!node) return;
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    node.classList.remove('ag-flash'); void node.offsetWidth; node.classList.add('ag-flash');
  });
  $('#liveClose').addEventListener('click', () => toggleLive(false));
  const lvt = $('#liveToggle'); if (lvt) lvt.addEventListener('click', () => toggleLive());
  $('#islandBtn').addEventListener('click', enterIsland);
  $('#liveBody').addEventListener('click', e => {
    const c = e.target.closest('.lv-card[data-task]');
    if (c) openLiveTask(c.dataset.task);
  });
  // 独立窗口没有灵动岛入口（形态由主窗口控制）
  if (!isTauri || DET.detached) $('#islandBtn').style.display = 'none';
  $('#focusRun').addEventListener('click', focusRunning);
  const eb = $('#exportBtn');
  if (eb) eb.addEventListener('click', openExportMenu);
  const mmt = $('#mmToggle');
  if (mmt) mmt.classList.toggle('on', mmOn);
  bindMinimap();
  $('#overview').addEventListener('click', openInsights);
  $('#overview').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openInsights(); } });
  $('#insightX').addEventListener('click', () => closeInsights());
  $('#helpBtn').addEventListener('click', openHelp);
  $('#helpX').addEventListener('click', closeHelp);
  $('#helpMask').addEventListener('pointerdown', e => { if (e.target === $('#helpMask')) closeHelp(); });
  $('#viewBtn').addEventListener('click', e => { e.stopPropagation(); viewMenu($('#viewBtn')); });
  $$('#viewSw [data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
  const lb = $('#layoutBtn');
  if (lb) lb.addEventListener('click', e => { e.stopPropagation(); openLayoutMenu(); });
  applyLayoutLabel();
  /* 刷新频率：点刷新按钮开菜单（间隔 / 暂停 / 立即刷新），右边 ⟳ 一键立即刷新 */
  const pb = $('#pollBtn');
  if (pb) pb.addEventListener('click', e => { e.stopPropagation(); openPollMenu(); });
  const rfb = $('#refreshBtn');
  if (rfb) rfb.addEventListener('click', e => { e.stopPropagation(); refreshNow(); });
  applyPollUi();
  const fb = $('#filterBtn');
  if (fb) fb.addEventListener('click', e => {
    e.stopPropagation();
    const p = $('#filterPop');
    if (p && !p.hidden) closeFilterPop(); else openFilterPop();
  });
  const fclr = $('#filterClear');
  if (fclr) fclr.addEventListener('click', e => { e.stopPropagation(); clearFilter(); });
  const feclr = $('#filterEmptyClear');
  if (feclr) feclr.addEventListener('click', clearFilter);
  const frs = $('#filterReset');
  if (frs) frs.addEventListener('click', clearFilter);
  const fdone = $('#filterDone');
  if (fdone) fdone.addEventListener('click', closeFilterPop);
  const fa = $('#fAssignee');
  if (fa) fa.addEventListener('change', () => setFilterField('assignee', fa.value));
  const fpri = $('#fPriority');
  if (fpri) fpri.addEventListener('change', () => setFilterField('priority', fpri.value));
  const fdy = $('#fDays');
  if (fdy) fdy.addEventListener('change', () => setFilterField('days', fdy.value));
  const ffl = $('#fFailures');
  if (ffl) ffl.addEventListener('change', () => setFilterField('failures', ffl.value));
  $('#viewX').addEventListener('click', closeSaveView);
  $('#viewCancel').addEventListener('click', closeSaveView);
  $('#viewSave').addEventListener('click', confirmSaveView);
  $('#viewMask').addEventListener('pointerdown', e => { if (e.target === $('#viewMask')) closeSaveView(); });
  $('#viewName').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); confirmSaveView(); }
    else if (e.key === 'Escape') { e.stopPropagation(); closeSaveView(); }
  });
  $('#watchBtn').addEventListener('click', () => { if (st.watchOnly) setWatchOnly(false); else openWatch(); });
  $('#watchX').addEventListener('click', closeWatch);
  $('#watchMask').addEventListener('pointerdown', e => { if (e.target === $('#watchMask')) closeWatch(); });
  $('#watchBody').addEventListener('click', e => {
    const del = e.target.closest('[data-del]');
    if (del) { const w = WATCH[+del.dataset.del]; if (w) { WATCH = removeWatch(WATCH, w.board, w.project, w.id); saveWatch(); updateWatchBtn(); renderWatch(); toast('已取消关注 ' + w.id); } return; }
    const row = e.target.closest('.irow[data-i]');
    if (row) { const w = WATCH[+row.dataset.i]; if (w) jumpToRef(w); }
  });
  $('#globalBtn').addEventListener('click', openGlobalSearch);
  $('#gsX').addEventListener('click', closeGlobalSearch);
  $('#gsMask').addEventListener('pointerdown', e => { if (e.target === $('#gsMask')) closeGlobalSearch(); });
  $('#gsQ').addEventListener('input', onGlobalQueryInput);
  $('#gsQ').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); if (GS_HITS.length) { const hit = GS_HITS[0]; jumpToRef({ board: hit.board, project: hit.project, projectName: hit.projectName, id: hit.node.id, title: hit.node.title, status: hit.node.status, assignee: hit.node.assignee || '', archived: !!hit.archived }); } }
    else if (e.key === 'Escape') { e.stopPropagation(); closeGlobalSearch(); }
  });
  $('#gsBody').addEventListener('click', e => {
    const row = e.target.closest('.irow[data-i]');
    if (!row) return;
    const hit = GS_HITS[+row.dataset.i];
    if (hit) jumpToRef({ board: hit.board, project: hit.project, projectName: hit.projectName, id: hit.node.id, title: hit.node.title, status: hit.node.status, assignee: hit.node.assignee || '', archived: !!hit.archived });
  });
  /* ⌘K 命令面板：输入过滤、↑↓ 选择、Enter 执行、Esc / 点遮罩关闭、点行执行 */
  $('#palX').addEventListener('click', closePalette);
  $('#palMask').addEventListener('pointerdown', e => { if (e.target === $('#palMask')) closePalette(); });
  $('#palQ').addEventListener('input', () => { PAL_SEL = 0; renderPalette(); });
  $('#palQ').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); palMove(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); palMove(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); palRun(); }
    else if (e.key === 'Escape') { e.stopPropagation(); closePalette(); }
    else if (e.key === 'Tab') { e.preventDefault(); } /* 面板只有输入框一个焦点，别 Tab 跑丢 */
  });
  $('#palList').addEventListener('click', e => {
    const row = e.target.closest('.palrow[data-i]');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (!isFinite(i) || !PAL_HITS[i]) return;
    PAL_SEL = i;
    palRun();
  });
  $('#palList').addEventListener('pointermove', e => {
    const row = e.target.closest('.palrow[data-i]');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (!isFinite(i) || i === PAL_SEL || !PAL_HITS[i]) return;
    PAL_SEL = i; palSync(false); /* 鼠标划过即选中，回车与点击落点一致 */
  });
  updateWatchBtn();
  const icp = $('#insightCopy');
  if (icp) icp.addEventListener('click', () => {
    if (!lastInsights) return;
    copyText(insightsSummaryText(lastInsights)).then(() => toast('摘要已复制到剪贴板')).catch(e => toast('复制失败：' + msgOf(e)));
  });
  $('#insightMask').addEventListener('pointerdown', e => { if (e.target === $('#insightMask') && !e.target.classList.contains('page-shell')) closeInsights(); });
  bindSearchTip();
  $('#q').addEventListener('input', e => {
    st.q = e.target.value.trim();
    applySearch();
    paintQTip();
  });
  $('#q').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); jumpFirstMatch(); }
    else if ((e.key === 'Tab' || e.key === 'ArrowDown') && !e.shiftKey) { if (acceptQTip()) e.preventDefault(); }
    else if (e.key === 'Escape' && e.target.value) {
      e.target.value = ''; st.q = ''; applySearch();
      const tip = $('#qTip'); if (tip) { tip.hidden = true; tip.innerHTML = ''; }
      e.stopPropagation();
    }
  });
  window.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    /* ⌘K / Ctrl+K：命令面板开合（输入框聚焦时也生效；带 Shift / Alt 的组合不抢） */
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); togglePalette(); return; }
    if (tag === 'input' || tag === 'textarea') { if (e.key === 'Escape') { e.target.blur(); } return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    /* 命令面板开着时其它键归它（焦点不在输入框也照样能 ↑↓ / Enter / Esc），不触发背后快捷键 */
    if (paletteOpen()) {
      if (e.key === 'Escape') closePalette();
      else if (e.key === 'ArrowDown') { e.preventDefault(); palMove(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); palMove(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); palRun(); }
      return;
    }
    if (AG.open) { if (e.key === 'Escape') closeAgents(); return; }
    if (e.key === 'Escape') {
      if (LKC) closeLkPop();
      else if (!$('#palMask').hidden) closePalette();
      else if (!$('#allBoardsMask').hidden) closeAllBoards();
      else if (!$('#newBoardMask').hidden) closeNewBoard();
      else if (!$('#newProjectMask').hidden) closeNewProject();
      else if (!$('#newMask').hidden) closeNewTask();
      else if (!$('#stallMask').hidden) closeStall();
      else if (!$('#viewMask').hidden) closeSaveView();
      else if (!$('#queryMask').hidden) closeQuery();
      else if (!$('#helpMask').hidden) closeHelp();
      else if (!$('#insightMask').hidden && currentPage === 'insights') closeInsights();
      else if (!$('#alertMask').hidden && currentPage === 'activity') closeAlerts();
      else if (!$('#connMask').hidden && currentPage === 'settings') closeConn();
      else if (!$('#gsMask').hidden) closeGlobalSearch();
      else if (!$('#watchMask').hidden) closeWatch();
      else if (!$('#portMask').hidden) closePortfolio();
      else if ($('#filterPop') && !$('#filterPop').hidden) closeFilterPop();
      else if (menuEl) closeMenu();
      else if (RP.on && currentPage === 'tasks') exitReplay();
      else if (!clearFocus()) closeDrawer();
    }
    else if (currentPage === 'tasks' && RP.on && e.key === ' ' && tag !== 'button') { e.preventDefault(); replayToggle(); }
    else if (e.key === '?') { openHelp(); }
    else if (e.key === 'g' || e.key === 'G') { openGlobalSearch(); }
    else if (e.key === 'w' || e.key === 'W') { if (currentPage === 'tasks' && st.watchOnly) setWatchOnly(false); else openWatch(); }
    else if (e.key === 'o' || e.key === 'O') { openPortfolio(); }
    else if (e.key === 'n' || e.key === 'N') { openAlerts(); }
    else if (e.key === 'f' || e.key === 'F') { if (currentPage === 'tasks') { fit(); } }
    else if (e.key === 'r' || e.key === 'R') { if (currentPage !== 'tasks') navigate('tasks'); requestAnimationFrame(focusRunning); }
    else if (e.key === 'l' || e.key === 'L') { toggleAgentLive(); }
    else if (e.key === 'a' || e.key === 'A') { toggleAgents(); }
    else if (e.key === '+' || e.key === '=') { if (currentPage === 'tasks') { const c = canvas.getBoundingClientRect(); zoomAt(c.width / 2, c.height / 2, 1.18); } }
    else if (e.key === '-' || e.key === '_') { if (currentPage === 'tasks') { const c = canvas.getBoundingClientRect(); zoomAt(c.width / 2, c.height / 2, 1 / 1.18); } }
    else if (e.key === '/') { e.preventDefault(); if (currentPage !== 'tasks') navigate('tasks'); requestAnimationFrame(() => $('#q').focus()); }
    else if (e.key === 'e' || e.key === 'E') { if (currentPage === 'tasks') { if (e.shiftKey) exportSvgDiagram(); else exportPng(); } }
    else if (e.key === 'm' || e.key === 'M') { if (currentPage === 'tasks') { if (e.shiftKey) exportMarkdownReport(); else setMinimap(!mmOn); } }
    else if (e.key === 'i' || e.key === 'I') { openInsights('health'); }
    else if (e.key === 'c' || e.key === 'C') { openNewTask(); }
    else if (currentPage === 'tasks' && e.key.indexOf('Arrow') === 0 && tag !== 'button' && tag !== 'select' && tag !== 'a') { e.preventDefault(); moveSelection(e.key); }
  });
  window.addEventListener('resize', () => {
    applyView();
    if (AG.open) scheduleAgentLinks();
    if (currentPage === 'agents' && AG.open) scheduleAgentLinks();
  });
  /* 回到窗口时补一帧；只轮询当前页面需要的数据；暂停期间不抢跑（仍可点 ⟳ 立即刷新） */
  const fbtn = $('#focusBtn'); if (fbtn) fbtn.addEventListener('click', () => clearFocus());
  window.addEventListener('focus', () => {
    if (isPollPaused(st.pollMs)) return;
    if (currentPage === 'tasks') { poll(true); pollLive(); pollStall(true); pollLogs(); }
    else if (currentPage === 'command') { poll(true); pollLive(); }
    else if (currentPage === 'agents') pollLive();
    else if (currentPage === 'inbox') loadInbox(true, { silent: true });
    else if (currentPage === 'insights') loadDoctor(true, true);
  });
}
/* 搜索匹配（FlowLens-49）：带操作符时按 parseSearch/matchSearch 判定，纯文本照旧看标题 / 编号 / 负责人；
   同一搜索串只解析一次（节点多、applySearch 每节点都调）。 */
let SP = { q: null, p: null };
function searchParsed(q) {
  if (SP.q !== q) { SP.q = q; SP.p = parseSearch(q); }
  return SP.p;
}
function matchNode(n, q) {
  if (!q) return true;
  return matchSearch(n, searchParsed(q));
}
function paintQTip() {
  const q = $('#q'), tip = $('#qTip'); if (!q || !tip) return;
  const items = searchSuggest(q.value);
  if (!items.length) { tip.hidden = true; tip.innerHTML = ''; return; }
  tip.innerHTML = items.map((x, i) => '<button type="button" class="qtip-row' + (i === 0 ? ' on' : '') + '" data-ins="' + esc(x.text) + '" title="' + esc(x.hint || '') + '"><b>' + esc(x.label) + '</b><span>' + esc(x.hint || '') + '</span></button>').join('');
  tip.hidden = false;
}
function acceptQTip() {
  const tip = $('#qTip'); if (!tip || tip.hidden) return false;
  const b = tip.querySelector('.qtip-row'); if (!b) return false;
  const q = $('#q'); if (!q) return false;
  q.value = b.dataset.ins; st.q = q.value.trim(); applySearch(); paintQTip();
  return true;
}
function bindSearchTip() {
  const q = $('#q'), tip = $('#qTip'); if (!q || !tip) return;
  tip.addEventListener('mousedown', e => {
    const b = e.target.closest('.qtip-row'); if (!b) return;
    e.preventDefault();
    q.value = b.dataset.ins; st.q = q.value.trim(); applySearch(); paintQTip(); q.focus();
  });
  q.addEventListener('blur', () => { setTimeout(() => { const t = $('#qTip'); if (t) t.hidden = true; }, 130); });
}
function applySearch() {
  let hits = 0;
  for (const [id, el] of els) {
    const n = NM.get(id);
    if (!n) continue;
    if (n.agg) { el.classList.remove('dim'); continue; }
    const hit = matchNode(n, st.q);
    const watchHit = !st.watchOnly || isWatched(st.board, st.project, id);
    el.classList.toggle('dim', !hit || !watchHit || (!!FOCUS && !FOCUS.ids.has(id)));
    if (st.q && hit && watchHit) hits++;
  }
  const qc = $('#qCount');
  if (qc) { qc.textContent = st.q ? String(hits) : ''; qc.classList.toggle('none', !!st.q && !hits); qc.title = st.q ? searchSummary(searchParsed(st.q)) : ''; }
  if (st.view === 'timeline') renderTimeline();
  if (st.view === 'table') renderTableView();
}
/** 失败指纹聚焦（FlowLens-46）：淡化不属于这一组指纹的节点，Esc 或点顶栏 chip 清除。 */
let FOCUS = null;
function focusFailGroup(sig, taskIds, label) {
  FOCUS = { sig: sig, ids: new Set(taskIds || []) };
  const b = $('#focusBtn');
  if (b) { b.hidden = !FOCUS; if (FOCUS) { b.textContent = '聚焦 ' + (sig || '') + ' ×' + FOCUS.ids.size + ' ✕'; b.title = label || ''; } }
  applySearch();
  const n = D && D.nodes.find(x => FOCUS.ids.has(x.id) && !nodeHiddenByFilter(x));
  if (n) { gotoTaskNode(n.id); return true; }
  return false;
}
function clearFocus() {
  if (!FOCUS) return false;
  FOCUS = null;
  const b = $('#focusBtn'); if (b) b.hidden = true;
  applySearch();
  return true;
}
function jumpFirstMatch() {
  if (!st.q || !D) return;
  const n = D.nodes.find(x => x.status !== 'archived' && !st.hidden.has(x.status) && !x.boundary && !nodeHiddenByFilter(x) && matchNode(x, st.q));
  if (!n) { toast('没有匹配的可见任务'); return; }
  jumpToNode(n.id);
}
function focusRunning() {
  const n = D && D.nodes.find(x => x.status === 'running' && !x.orphan);
  if (!n) { toast('当前没有执行中的任务'); return; }
  jumpToNode(n.id);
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
  const live = document.querySelector('.fi.cur .dur');
  if (live) {
    const since = parseFloat(live.dataset.live);
    if (isFinite(since)) live.textContent = fmtClock(now - since);
  }
  const sync = $('#syncTxt');
  if (sync) {
    const age = Math.max(0, now - lastSyncAt);
    sync.textContent = age < 5 ? '刚刚同步' : (age < 60 ? Math.round(age) + ' 秒前' : new Date(lastSyncAt * 1000).toTimeString().slice(0, 8));
  }
  maybeAutoBrief();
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
  if (linkEditsAllowed()) items.push('<span><i class="lg-lk"></i>拖节点右侧圆点连依赖</span>');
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
  st.selected = null; closeDrawer(); closeMenu(); cancelLink(); hideLkPop();
  saveState();
  if (!st.project) { showEmptyBoard(slug); return; }
  clearFatal();
  await loadFlow(true);
}
async function switchProject(id) {
  st.project = id;
  st.selected = null; closeDrawer(); cancelLink(); hideLkPop();
  saveState();
  await loadFlow(true);
}
/* 托盘标题：执行中数量（与灵动岛同口径，`▶ N`，0 为空串）。
 * 独立窗口不写（只看自己看板 / 项目，别跟主窗口抢标题）；失败静默。 */
function syncTrayTitle() {
  if (!isTauri || DET.detached) return;
  try { invoke('set_tray_title', { text: trayTitle(D) }).catch(() => {}); } catch (e) { /* ignore */ }
}
function apply(d, refit) {
  if (RP.on) exitReplay(true);
  const prev = D, prevAt = lastSyncAt;
  D = d;
  NM = new Map(D.nodes.map(n => [n.id, n]));
  /* 数据刷新后依赖弹层指向的节点没了（切了看板/被筛掉/归档）：自动收起，别让用户对着空气点确认 */
  if (LKC && !LKC.busy && (!NM.get(LKC.parent) || !NM.get(LKC.child))) hideLkPop();
  D.counts = recount();
  refreshWatchFromFlow();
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
  pollBudget(); /* 每 10 分钟最多查一次每日预算（未设预算则直接返回） */
  $('#syncTxt').textContent = '刚刚同步';
  if (prev && prev.project && d.project && prev.project.id != null && prev.project.id === d.project.id && prev.board === d.board) {
    processAlerts(prev.nodes, d.nodes, prevAt * 1000, lastSyncAt * 1000);
  }
  syncTrayTitle();
  renderShellData();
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
/* 返回是否成功拉到（手动「立即刷新」据此给成功 / 失败提示）；失败保留上一帧 */
async function poll(force) {
  if (RP.on) return false; /* 回放中不改实时数据：退出后补一帧 */
  if (polling || !st.board || !st.project) return false;
  polling = true;
  try {
    const r = await invoke('flow_rev', { board: st.board, project: st.project });
    if (force || r !== rev) {
      rev = r;
      const d = await invoke('get_flow', { board: st.board, project: st.project });
      apply(d, false);
      rev = await invoke('flow_rev', { board: st.board, project: st.project });
    }
    return true;
  } catch (e) {
    /* keep last good frame; show a quiet hint */
    const sync = $('#syncTxt');
    if (sync) sync.textContent = '刷新失败';
    return false;
  } finally {
    polling = false;
  }
}

/* ---------- Agent 架构视图（FlowLens-61）：所有 Agent 的团队架构 / 谁在工作 / 在跑什么命令 ---------- */
const AG = { open: false, tab: 'arch', data: null, cmds: [], ids: new Set(), sig: '', timer: null, clock: null, loading: false, err: '', linkTimers: [] };

function agentsError(msg) {
  AG.err = msg || '';
  const err = $('#agentErr'), stage = $('#agentStage'), feed = $('.ag-feed');
  if (err) { err.hidden = !AG.err; err.innerHTML = AG.err ? '<div><b>Agent 架构视图暂不可用</b>' + esc(AG.err) + '</div>' : ''; }
  if (stage) stage.style.visibility = AG.err ? 'hidden' : '';
  if (feed) feed.style.visibility = AG.err ? 'hidden' : '';
}

function agentStatsHtml(arch) {
  return '<span class="ag-pill work"><b>' + arch.working + '</b> 工作中</span>' +
    '<span class="ag-pill">共 <b>' + arch.total + '</b> 个 Agent</span>' +
    '<span class="ag-pill">团队 <b>' + arch.teams.length + '</b></span>' +
    '<span class="ag-pill">命令 <b>' + (AG.cmds || []).length + '</b></span>' +
    '<span class="ag-pill"><span class="ag-clock" id="agentClock">' + fmtAgentClock(Math.floor(Date.now() / 1000)) + '</span></span>';
}

function agentColorOf(agents, name) {
  return agentColor((agents || []).find(x => x.name === name));
}

/* 结构签名：只有「谁在工作 / 任务 / 活跃描述 / 最近一条命令」变了才重绘架构图，避免每 1.5s 重启动画 */
function agentStageSig(data) {
  return (data.agents || []).map(a => [
    a.name, a.working ? '1' : '0', a.sessionTitle || '', a.activityDesc || '', a.startedAt || 0,
    a.recent && a.recent.length ? a.recent[a.recent.length - 1].id : ''
  ].join('~')).join('|');
}

function renderAgentStage(data) {
  const inner = $('#agentStageInner');
  if (!inner) return;
  const arch = buildArchitecture(data);
  const now = Math.floor(Date.now() / 1000);
  inner.innerHTML = rootHtml(arch.root, now) + '<div class="ag-teams">' + arch.teams.map(t => teamHtml(t, now)).join('') + '</div>';
  AG.sig = agentStageSig(data);
  scheduleAgentLinks();
}

function scheduleAgentLinks() {
  (AG.linkTimers || []).forEach(t => clearTimeout(t));
  AG.linkTimers = [];
  requestAnimationFrame(drawAgentLinks);
  AG.linkTimers.push(setTimeout(drawAgentLinks, 90), setTimeout(drawAgentLinks, 420));
}

/* 架构连线：根节点底部 → 各团队面板顶部，曲线；有团队在工作时线变亮加流动光点 */
function drawAgentLinks() {
  if (!AG.open) return;
  const stage = $('#agentStage'), svg = $('#agLinks'), inner = $('#agentStageInner');
  if (!stage || !svg || !inner) return;
  const root = inner.querySelector('.ag-rootwrap');
  const teams = $$('.ag-team', inner);
  if (!root || !teams.length) { svg.innerHTML = ''; return; }
  const sr = stage.getBoundingClientRect();
  /* 先缩回 0 再量：SVG 自身是绝对定位子元素，旧的大尺寸会把滚动容器撑开造成反馈 */
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  const w = inner.offsetWidth + 44;
  const h = inner.offsetTop + inner.offsetHeight + 34;
  svg.setAttribute('width', w); svg.setAttribute('height', h);
  svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  svg.innerHTML = '';
  const NS = 'http://www.w3.org/2000/svg';
  const rr = root.getBoundingClientRect();
  const rx = rr.left - sr.left + stage.scrollLeft + rr.width / 2;
  const ry = rr.bottom - sr.top + stage.scrollTop + 2;
  teams.forEach(t => {
    const tr = t.getBoundingClientRect();
    const tx = tr.left - sr.left + stage.scrollLeft + tr.width / 2;
    const ty = tr.top - sr.top + stage.scrollTop - 2;
    const hot = t.classList.contains('hot');
    const dy = Math.max(28, Math.abs(ty - ry) * 0.45);
    const d = 'M ' + rx + ' ' + ry + ' C ' + rx + ' ' + (ry + dy) + ', ' + tx + ' ' + (ty - dy) + ', ' + tx + ' ' + ty;
    const col = (t.style.getPropertyValue('--tc') || '#4F86C6').trim();
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('class', 'ag-link' + (hot ? ' hot' : ''));
    if (hot) p.setAttribute('style', '--tc:' + col);
    svg.appendChild(p);
    if (hot) {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('r', '2.6');
      c.setAttribute('class', 'ag-spark');
      c.setAttribute('fill', col);
      c.setAttribute('color', col);
      const m = document.createElementNS(NS, 'animateMotion');
      m.setAttribute('dur', '2.4s'); m.setAttribute('repeatCount', 'indefinite'); m.setAttribute('path', d);
      c.appendChild(m); svg.appendChild(c);
    }
  });
}

function removeAgentNewChip() { const c = $('#agentNewChip'); if (c) c.remove(); }

function setAgentFeedOpen(open) {
  const pane = $('#agentFeedPane'), btn = $('#agentFeedToggle');
  if (pane) pane.classList.toggle('collapsed', !open);
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!open) removeAgentNewChip();
  else {
    const list = $('#agentFeed');
    if (list) list.scrollTop = list.scrollHeight;
    removeAgentNewChip();
  }
}

function updateAgentFeedCount() {
  const c = $('#agentFeedCount');
  if (c) c.textContent = AG.cmds.length ? String(AG.cmds.length) : '';
}

function showAgentNewChip(n) {
  const feed = $('.ag-feed');
  if (!feed) return;
  let c = $('#agentNewChip');
  if (!c) {
    c = document.createElement('button');
    c.type = 'button'; c.id = 'agentNewChip'; c.className = 'ag-newchip';
    c.addEventListener('click', () => {
      const list = $('#agentFeed');
      if (list) list.scrollTop = list.scrollHeight;
      removeAgentNewChip();
    });
    feed.appendChild(c);
  }
  c.textContent = '↓ ' + n + ' 条新命令';
}

function renderAgentFeedFull(agents) {
  const list = $('#agentFeed');
  if (!list) return;
  removeAgentNewChip();
  updateAgentFeedCount();
  if (!AG.cmds.length) { list.innerHTML = feedEmptyHtml(); return; }
  list.innerHTML = AG.cmds.map(c => feedLineHtml(c, agentColorOf(agents, c.agent), false)).join('');
  list.scrollTop = list.scrollHeight;
}

function appendAgentFeed(added, agents) {
  const list = $('#agentFeed');
  if (!list || !added.length) return;
  updateAgentFeedCount();
  const near = list.scrollHeight - list.scrollTop - list.clientHeight < 56;
  const empty = list.querySelector('.ag-fempty');
  if (empty) empty.remove();
  list.insertAdjacentHTML('beforeend', added.map(c => feedLineHtml(c, agentColorOf(agents, c.agent), true)).join(''));
  while (list.children.length > 300) list.removeChild(list.firstElementChild);
  if (near) { list.scrollTop = list.scrollHeight; removeAgentNewChip(); }
  else showAgentNewChip(added.length);
}

async function pullAgents(first) {
  if (AG.loading) return;
  AG.loading = true;
  try {
    const data = await invoke('agents_overview');
    const agents = data.agents || [];
    const incoming = data.commands || [];
    AG.cmds = mergeCommands(AG.cmds, incoming, 300);
    const added = first ? [] : diffCommands(AG.ids, AG.cmds);
    AG.ids = new Set(AG.cmds.map(c => c.id));
    AG.data = data;
    agentsError('');
    const sig = agentStageSig(data);
    if (first || sig !== AG.sig || !$('#agentStageInner').children.length) renderAgentStage(data);
    if (first) renderAgentFeedFull(agents);
    else if (added.length) appendAgentFeed(added, agents);
    const stats = $('#agentStats');
    if (stats) stats.innerHTML = agentStatsHtml(buildArchitecture(data));
  } catch (e) {
    if (AG.open) agentsError(msgOf(e));
  } finally {
    AG.loading = false;
  }
}

function agentClockTick() {
  const c = $('#agentClock');
  if (c) c.textContent = fmtAgentClock(Math.floor(Date.now() / 1000));
}

function openAgents(tab) {
  const page = $('#agentPage');
  if (!page) return;
  if (AG.open) {
    setAgentTab(tab || AG.tab || 'arch');
    pullAgents(false);
    showPage('agents');
    return;
  }
  AG.open = true;
  AG.cmds = []; AG.ids = new Set(); AG.sig = ''; AG.data = null;
  page.hidden = false;
  document.documentElement.classList.add('ag-lock');
  document.body.classList.add('ag-lock');
  setAgentTab(tab || 'arch');
  setAgentFeedOpen(false);
  showPage('agents');
  agentsError('');
  const inner = $('#agentStageInner');
  if (inner) inner.innerHTML = '<div class="ag-fempty" style="color:var(--text-3);padding:60px 20px">正在读取 Agent 态势…</div>';
  const svg = $('#agLinks'); if (svg) svg.innerHTML = '';
  const stats = $('#agentStats'); if (stats) stats.innerHTML = '';
  const feed = $('#agentFeed'); if (feed) feed.innerHTML = '';
  removeAgentNewChip();
  pullAgents(true);
  if (st.pollMs > 0) pollLive();
  AG.timer = setInterval(() => { if (!document.hidden && currentPage === 'agents' && st.pollMs > 0) pullAgents(false); }, 1500);
  AG.clock = setInterval(agentClockTick, 1000);
}

function setAgentTab(tab) {
  const t = tab === 'live' ? 'live' : 'arch';
  AG.tab = t;
  const page = $('#agentPage');
  if (page) {
    page.classList.toggle('tab-arch', t === 'arch');
    page.classList.toggle('tab-live', t === 'live');
  }
  const sp = $('#agentSessionsPane'); if (sp) sp.hidden = t !== 'live';
  const a = $('#agentTabArch'), l = $('#agentTabLive');
  if (a) { a.classList.toggle('on', t === 'arch'); a.setAttribute('aria-selected', t === 'arch' ? 'true' : 'false'); }
  if (l) { l.classList.toggle('on', t === 'live'); l.setAttribute('aria-selected', t === 'live' ? 'true' : 'false'); }
  if (t === 'live') { renderAgentSessions(); if (st.pollMs > 0) pollLive(); }
  else scheduleAgentLinks();
}

function renderAgentSessions() {
  const el = $('#agentSessionBody');
  if (!el) return;
  const note = CUR_MODE === 'remote' ? '远程模式下不显示本机会话明细' : '';
  el.innerHTML = liveGroupsHtml(isTauri ? (LIVE || { running: [], errors: [] }) : { running: [], errors: [] }, { showEmptyErr: true, remoteNote: note });
  updateShellBadges();
}

function closeAgentsCore() {
  const page = $('#agentPage');
  if (page) page.hidden = true;
  document.documentElement.classList.remove('ag-lock');
  document.body.classList.remove('ag-lock');
  if (!AG.open) return;
  AG.open = false;
  if (AG.timer) clearInterval(AG.timer);
  if (AG.clock) clearInterval(AG.clock);
  AG.timer = null; AG.clock = null;
  removeAgentNewChip();
  (AG.linkTimers || []).forEach(t => clearTimeout(t));
  AG.linkTimers = [];
}

function closeAgents(stay) {
  closeAgentsCore();
  if (!stay) backFromPage('agents');
}

function toggleAgents() { if (currentPage === 'agents' && AG.tab === 'arch') closeAgents(); else openAgents('arch'); }
function toggleAgentLive() { if (currentPage === 'agents' && AG.tab === 'live') closeAgents(); else openAgents('live'); }

/* ---------- 刷新频率：flow 轮询（flow_rev/get_flow）与活动会话（list_live）统一走一个调度器 ----------
   间隔 st.pollMs 存本机 fl.poll，合法值 1500/5000/15000/30000，0 = 暂停。
   本地时钟 tick（执行中耗时 / 「N 秒前」同步字样）仍走 1s 定时器：暂停后能看出数据是哪一刻的。 */
const poller = createPoller({
  run: async () => {
    /* 阶段 1：只轮询当前页面需要的数据；不可见页面不抢资源 */
    if (currentPage === 'tasks' || currentPage === 'command') {
      await poll(false);
      await pollLive();
    } else if (currentPage === 'agents') {
      await pollLive();
    } else if (currentPage === 'inbox') {
      await loadInbox(false, { silent: true });
    } else if (currentPage === 'insights') {
      if (Date.now() - doctorAt > 30000) await loadDoctor(true, true);
    }
    if (currentPage === 'tasks') {
      await pollStall(false);
      await pollLogs();
    }
  }
});
function applyPollUi() {
  const paused = isPollPaused(st.pollMs);
  const b = $('#pollBtn'), t = $('#pollTxt');
  if (t) t.textContent = pollButtonText(st.pollMs);
  if (b) {
    b.classList.toggle('paused', paused);
    b.setAttribute('aria-pressed', paused ? 'true' : 'false');
    b.title = pollTitle(st.pollMs);
  }
  document.body.classList.toggle('poll-paused', paused);
}
/* 写 fl.poll → 刷新顶栏标识 → 重排定时器；恢复 / 改间隔时调度器马上刷一次（refresh 默认开） */
function setPollMs(ms, opts) {
  const next = normalizePollMs(ms);
  const prev = st.pollMs;
  st.pollMs = next;
  if (!opts || opts.persist !== false) { try { localStorage.setItem(POLL_KEY, String(next)); } catch (_) { /* ignore */ } }
  applyPollUi();
  poller.configure(next, { refresh: !opts || opts.refresh !== false });
  return prev !== next;
}
/* 手动立即刷新：强制拉 flow + 活动会话；暂停时也能用，且不会重新开启自动刷新 */
async function refreshNow() {
  if (RP.on) { toast('回放中：先按 Esc 退出回放再刷新'); return false; }
  cmdTokCache.at = 0;
  const ok = await poll(true);
  await pollLive();
  await pollStall(true);
  await pollFailsig(true);
  await pollLogs();
  toast(ok ? '已刷新' : '刷新失败：保留上一帧');
  return ok;
}
function openPollMenu() {
  const anchor = $('#pollBtn');
  if (!anchor) return;
  openMenu(anchor, '刷新频率', pollMenuItems(st.pollMs), it => {
    if (!it) return;
    if (it.refresh) { refreshNow(); return; }
    if (it.ms == null) return;
    if (it.ms === st.pollMs) { toast(it.ms === 0 ? '已经是暂停状态' : '已经是 ' + pollLabel(it.ms) + ' 刷新'); return; }
    setPollMs(it.ms);
    toast(it.ms === 0 ? '刷新已暂停：仍可点 ⟳ 立即刷新' : '刷新频率：' + pollLabel(it.ms) + '（已立即刷新一次）');
  });
}

function clearFatal() { document.querySelectorAll('.fatal').forEach(x => x.remove()); }
function showFatal(msg, detail) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'fatal';
  el.innerHTML = '<div><div>' + esc(msg) + '</div>' + (detail ? '<code>' + esc(detail) + '</code>' : '') + '</div>';
  $('#canvas').appendChild(el);
  document.querySelectorAll('.fatal').forEach((x, i, a) => { if (i < a.length - 1) x.remove(); });
}
/* 切到一个没有注册项目的看板：顶部看板名 / 项目名照样更新为当前看板，
   画布只显示空态提示，不锁死界面，随时能切回其它看板或新建看板。 */
function showEmptyBoard(slug) {
  clearFatal();
  D = { board: slug, project: { id: '', slug: '', name: '（无项目）' }, nodes: [], edges: [], activity: null };
  NM = new Map(); els.clear(); ACT = null; rev = '';
  cancelLink(); hideLkPop();
  D.counts = recount();
  syncTrayTitle();
  buildTop(); buildChips(); buildNodes(); buildLegend();
  const ed = $('#edges'); if (ed) ed.innerHTML = '';
  $('#syncTxt').textContent = '当前看板无项目';
  if (st.view === 'timeline') renderTimeline();
  if (st.view === 'table') renderTableView();
  showFatal('看板 ' + slug + ' 下没有注册项目', '点左上角「看板」可切回其它看板或新建看板；在 Hermes 工作区里注册项目（profiles/<profile>/projects.db）后会出现在这里');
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
  const lt = $('#liveToggle'); if (lt) { lt.classList.toggle('on', want); lt.setAttribute('aria-pressed', want ? 'true' : 'false'); }
  try { localStorage.setItem('fl.liveOn', want ? '1' : '0'); } catch (e) { /* ignore */ }
  if (D && L.w) fit();
}
function renderLive() {
  const el = $('#liveBody');
  if (el) el.innerHTML = liveGroupsHtml(LIVE || { running: [], errors: [] }, { showEmptyErr: true });
  const c = liveCounts(LIVE);
  const r = $('#lvRun'), e = $('#lvErr');
  if (r) r.textContent = c.run;
  if (e) e.textContent = c.err;
  const b = $('#liveBtn');
  if (b) { b.classList.toggle('has-run', c.run > 0); b.classList.toggle('has-err', c.err > 0); }
  const cnt = $('#agentLiveCnt'); if (cnt) cnt.textContent = String(c.run + c.err);
  if (AG.open && AG.tab === 'live') renderAgentSessions();
  if (currentPage === 'command' && cmdScope === 'project' && D) renderCommandCenter();
  updateShellBadges();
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
/* 跨看板/跨项目按任务号定位：先查任务属于哪个看板项目，再切过去打开 */
async function openTaskAnywhere(id) {
  if (!id) return;
  if (D && NM.has(id)) { navigateToTask(id); return; }
  try {
    const loc = await invoke('locate_task', { taskId: id });
    if (!loc || !loc.taskId) { toast('找不到任务 ' + id); return; }
    if (!loc.project) { toast('任务 ' + id + ' 未关联项目，无法在流程图中定位'); return; }
    await openInboxItem({ id: loc.taskId, board: loc.board, project: loc.project });
  } catch (e) {
    toast('定位任务失败：' + msgOf(e));
  }
}
function openLiveTask(id) {
  const n = NM.get(id);
  if (!n) { openTaskAnywhere(id); return; }
  const run = () => {
    try {
      if (st.hidden.has(n.status)) { st.hidden.delete(n.status); buildChips(); relayout(false); }
      centerOn(n, Math.max(st.k, 0.95));
      selectNode(id);
    } catch (e) { /* 页面切换期间画布还没铺开，下一次点击再试 */ }
  };
  if (currentPage !== 'tasks') { navigate('tasks'); requestAnimationFrame(() => requestAnimationFrame(run)); }
  else run();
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
/* ---------- 新建 kanban 任务（表单 → 官方 CLI；自然语言 → Hermes Agent 理解并建卡） ---------- */
const KNOWN_ASSIGNEES = ['laoliu', 'manong', 'architect', 'backend-developer', 'frontend-developer', 'test-enginner', 'information-security', 'product-manager', 'jiucai', 'chief-writer'];
let newBusy = false;
let newMode = 'form';
let modelsLoaded = false;
let REQ = { prev: null, busy: false };
function goLabel() { return newMode === 'agent' ? '交给 Hermes 创建' : newMode === 'req' ? '确认创建' : '创建任务'; }
function setNewMode(m) {
  newMode = m === 'agent' ? 'agent' : m === 'req' ? 'req' : 'form';
  if (newMode !== 'req') { try { localStorage.setItem('fl.newmode', newMode); } catch (e) {} }
  const isA = newMode === 'agent', isR = newMode === 'req';
  $('#newTabForm').classList.toggle('on', newMode === 'form');
  $('#newTabAgent').classList.toggle('on', isA);
  const tabR = $('#newTabReq'); if (tabR) tabR.classList.toggle('on', isR);
  $('#newPaneForm').hidden = newMode !== 'form';
  $('#newPaneAgent').hidden = !isA;
  const paneR = $('#newPaneReq'); if (paneR) paneR.hidden = !isR;
  const c = $('#newAgentCtx'); if (c) c.hidden = !isA;
  $('#newModeHint').textContent = isA ? 'Hermes Agent 先理解再建卡（几秒到几十秒）' : isR ? '先出提案，改到满意再确认创建' : '字段精确、毫秒级';
  const go = $('#newTaskGo'); go.textContent = goLabel();
  const r = $('#newTaskRes'); if (r) { r.hidden = true; r.textContent = ''; r.className = 'testres'; }
  const rr = $('#newReqRes'); if (rr) { rr.hidden = true; rr.textContent = ''; rr.className = 'testres'; }
  loadModelChoices();
  if (isA) setTimeout(() => { const t = $('#newAgentText'); if (t) t.focus(); }, 40);
  else if (isR) setTimeout(() => { const t = $('#newReqText'); if (t) t.focus(); }, 40);
  else setTimeout(() => { const t = $('#newTaskTitle'); if (t) t.focus(); }, 40);
}
function projectMatch(text) {
  const t = (text || '').trim().toLowerCase();
  if (!t) return null;
  return (projects || []).find(p => (p.id || '').toLowerCase() === t || (p.slug || '').trim().toLowerCase() === t || (p.name || '').trim().toLowerCase() === t) || null;
}
function fillProjectList() {
  const dl = $('#newTaskProjectList');
  if (dl) dl.innerHTML = (projects || []).map(p => '<option value="' + esc(p.name || p.slug || p.id) + '"></option>').join('');
}
function updateAgentCtx() {
  const ctx = $('#newAgentCtx'); if (!ctx) return;
  const selA = $('#newTaskAssignee');
  const a = selA ? selA.value : '';
  const roster = selA ? [...selA.options].map(o => o.value).filter(Boolean) : [];
  const raw = (($('#newTaskProject') || {}).value || '').trim();
  const m = raw ? projectMatch(raw) : null;
  const pLabel = raw ? (m ? (m.name || m.slug || m.id) : raw + '（新项目，提交时新建）') : '不关联';
  ctx.textContent = '指令里点名的负责人 / 项目优先；没点名就用下面选的：负责人 ' + (a || '不指派') + ' · 项目 ' + pLabel + '。可选负责人：' + roster.join('、');
}
async function resolveProjectInput() {
  const inp = $('#newTaskProject');
  const raw = (inp && inp.value || '').trim();
  if (!raw) return { id: null, created: false, name: '', slug: '' };
  const m = projectMatch(raw);
  if (m) return { id: m.id, created: false, name: m.name || m.slug || m.id, slug: m.slug || '' };
  const r = await invoke('ensure_project', { board: st.board, name: raw });
  if (r && r.id && !(projects || []).some(p => p.id === r.id)) {
    projects.push({ id: r.id, slug: r.slug || '', name: r.name || raw, primaryPath: '', boardSlug: st.board, profile: '' });
  }
  fillProjectList();
  return { id: r.id, created: !!r.created, name: r.name || raw, slug: r.slug || '' };
}
async function loadModelChoices(force) {
  if (!isTauri) return;
  const agent = $('#newAgentModel'), form = $('#newTaskModel');
  const req = $('#newReqModel');
  if (!agent) return;
  if (modelsLoaded && !force && agent.options.length && (!form || form.options.length > 1)) return;
  const keepA = agent.value, keepF = form ? form.value : '', keepR = req ? req.value : '';
  try {
    const list = await invoke('list_models');
    if (!list || !list.length) {
      agent.innerHTML = '<option value="">（没读到可用模型）</option>';
      if (form) form.innerHTML = '<option value="">不固定（按负责人默认模型执行）</option>';
      return;
    }
    const opts = list.map(m => '<option value="' + esc(m.provider) + '\u0001' + esc(m.id) + '">' + esc(m.label || m.id) + '</option>').join('');
    agent.innerHTML = opts;
    const pickA = [...agent.options].find(o => o.value === keepA) || agent.options[0];
    if (pickA) agent.value = pickA.value;
    if (form) {
      form.innerHTML = '<option value="">不固定（按负责人默认模型执行）</option>' + opts;
      form.value = [...form.options].some(o => o.value === keepF) ? keepF : '';
    }
    if (req) {
      req.innerHTML = opts;
      const pickR = [...req.options].find(o => o.value === keepR) || req.options[0];
      if (pickR) req.value = pickR.value;
    }
    modelsLoaded = true;
  } catch (e) {
    agent.innerHTML = '<option value="">读取模型失败</option>';
    if (form) form.innerHTML = '<option value="">不固定（按负责人默认模型执行）</option>';
    if (req) req.innerHTML = '<option value="">读取模型失败</option>';
    const r = $('#newTaskRes'); if (r && newMode === 'agent') { r.hidden = false; r.className = 'testres bad'; r.textContent = '读取模型列表失败：' + msgOf(e); }
  }
}
/* 本机任务模板：走 templates.json（load_templates / save_templates），不写看板库 */
let TPLS = [];
async function loadTplsFile() {
  try { TPLS = parseTemplates(await invoke('load_templates') || []); } catch (e) { TPLS = []; }
  renderTplPick('');
}
function renderTplPick(keep) {
  const sel = $('#tplPick');
  if (!sel) return;
  sel.innerHTML = '<option value="">本机模板…</option>' + TPLS.map(t => '<option value="' + esc(t.name) + '">' + esc(t.name) + '</option>').join('');
  if (keep) sel.value = keep;
}
function bindTemplates() {
  const apply = $('#tplApply'), save = $('#tplSave'), del = $('#tplDel'), sel = $('#tplPick'), nm = $('#tplName');
  if (!apply || !save || !del || !sel) return;
  apply.addEventListener('click', () => {
    const tpl = TPLS.find(t => t.name === sel.value);
    if (!tpl) { toast('先选一个模板'); return; }
    const v = applyTemplate(tpl);
    $('#newTaskTitle').value = v.title;
    $('#newTaskBody').value = v.body;
    if (v.assignee && [...$('#newTaskAssignee').options].some(o => o.value === v.assignee)) $('#newTaskAssignee').value = v.assignee;
    toast('已填入模板「' + tpl.name + '」，确认后再创建');
  });
  save.addEventListener('click', async () => {
    const name = ((nm && nm.value) || '').trim() || (($('#newTaskTitle') || {}).value || '').trim().slice(0, 40);
    const R = upsertTemplate(TPLS, { name, title: ($('#newTaskTitle') || {}).value, body: ($('#newTaskBody') || {}).value, assignee: ($('#newTaskAssignee') || {}).value });
    if (R.error) { toast(R.error); return; }
    try {
      TPLS = parseTemplates(await invoke('save_templates', { list: R.list }));
    } catch (e) { toast('存模板失败：' + String(e && e.message ? e.message : e)); return; }
    renderTplPick(name); if (nm) nm.value = '';
    toast('已存本机模板「' + name + '」');
  });
  del.addEventListener('click', async () => {
    if (!sel.value) { toast('先选要删除的模板'); return; }
    const name = sel.value;
    const next = removeTemplate(TPLS, name);
    try {
      TPLS = parseTemplates(await invoke('save_templates', { list: next }));
    } catch (e) { toast('删模板失败：' + String(e && e.message ? e.message : e)); return; }
    renderTplPick('');
    toast('已删除模板「' + name + '」');
  });
  sel.addEventListener('change', () => { if (nm) nm.value = sel.value; });
}

function openNewTask(prefill) {
  if (!isTauri) return;
  const cb = $('#connBtn');
  if (cb && cb.classList.contains('remote')) { toast('远程模式下只读：新建任务只在本地模式可用'); return; }
  const selA = $('#newTaskAssignee');
  const seen = new Set(KNOWN_ASSIGNEES);
  for (const n of ((D && D.nodes) || [])) if (n.assignee) seen.add(n.assignee);
  const cur = selA.value;
  selA.innerHTML = '<option value="">不指派（稍后分配）</option>' + [...seen].sort().map(a => '<option value="' + esc(a) + '">' + esc(a) + '</option>').join('');
  selA.value = seen.has(cur) ? cur : '';
  const prA = $('#prAssignee');
  if (prA) { prA.innerHTML = selA.innerHTML; prA.value = ''; }
  const reqT = $('#newReqText'); if (reqT) reqT.value = '';
  const reqM = $('#newReqMore'); if (reqM) reqM.value = '';
  const reqP = $('#newReqProp'); if (reqP) reqP.hidden = true;
  const reqW = $('#newReqWhy'); if (reqW) { reqW.hidden = true; reqW.textContent = ''; }
  const reqR = $('#newReqRes'); if (reqR) { reqR.hidden = true; reqR.textContent = ''; reqR.className = 'testres'; }
  REQ.prev = null;
  const ps = projects || [];
  fillProjectList();
  const curP = ps.find(p => p.id === st.project);
  $('#newTaskProject').value = curP ? (curP.name || curP.slug || curP.id) : '';
  $('#newTaskTitle').value = '';
  $('#newTaskBody').value = '';
  const fm = $('#newTaskModel'), nm = $('#tplName');
  if (fm) fm.value = '';
  if (nm) nm.value = '';
  renderTplPick('');
  const ag = $('#newAgentText'); if (ag) ag.value = '';
  const r = $('#newTaskRes'); r.hidden = true; r.className = 'testres'; r.textContent = '';
  const go = $('#newTaskGo'); go.disabled = false;
  newBusy = false;
  const b = st.board || '';
  $('#newSub').textContent = '由本机 Hermes 写入看板 ' + b;
  $('#newTaskHint').textContent = '写入目标：看板 ' + b + ' · 表单走 hermes kanban create；自然语言走 Hermes Agent（-t kanban）';
  $('#newMask').hidden = false;
  let saved = 'form';
  try { if (localStorage.getItem('fl.newmode') === 'agent') saved = 'agent'; } catch (e) {}
  setNewMode(saved);
  /* 复制为新任务：用另一张卡预填表单（未点「创建任务」前不写库） */
  if (prefill && typeof prefill === 'object' && typeof prefill.title === 'string') {
    setNewMode('form');
    const t = String(prefill.title || '').slice(0, 200);
    const bd = String(prefill.body || '');
    const as = String(prefill.assignee || '');
    $('#newTaskTitle').value = t;
    $('#newTaskBody').value = bd;
    if (as && [...selA.options].some(o => o.value === as)) selA.value = as;
    $('#newTaskHint').textContent = '复制自另一张任务（已读取完整正文 ' + bd.length + ' 字）；确认后才写入看板 ' + b;
  }
  updateAgentCtx();
}
function closeNewTask() {
  $('#newMask').hidden = true;
  newBusy = false;
  const go = $('#newTaskGo'); if (go) { go.disabled = false; go.textContent = goLabel(); }
}
async function refreshAndJump(id, projectId) {
  /* 跨项目新建：先切到目标项目再定位；否则任务在当前流程快照里“消失” */
  if (projectId && projectId !== st.project) {
    if (!(projects || []).some(p => p.id === projectId)) {
      try { projects = await invoke('list_projects', { board: st.board }); } catch (e) { /* ignore */ }
    }
    await switchProject(projectId);
  }
  await poll(true);
  closeNewTask();
  if (currentPage !== 'tasks') navigate('tasks');
  /* 兜底：项目识别不准（例如 Agent 模式自己挑了另一个项目）时按任务号跨看板定位 */
  if (isTauri && !(D && D.nodes && NM.has(id))) {
    try {
      const loc = await invoke('locate_task', { taskId: id });
      if (loc && loc.taskId && loc.project && (loc.board !== st.board || loc.project !== st.project)) {
        if (loc.board && loc.board !== st.board) await switchBoard(loc.board);
        if (loc.project !== st.project) await switchProject(loc.project);
        if (currentPage !== 'tasks') navigate('tasks');
      }
    } catch (e) { /* 定位失败保持当前视图，成功提示里已有任务号 */ }
  }
  const jump = () => {
    if (!(D && D.nodes && NM.has(id))) return;
    const n = NM.get(id);
    if (st.hidden.has(n.status)) { st.hidden.delete(n.status); buildChips(); relayout(false); }
    if (st.watchOnly && !isWatched(st.board, st.project, id)) {
      st.watchOnly = false; updateWatchBtn(); buildNodes(); relayout(true);
    }
    jumpToNode(id);
  };
  requestAnimationFrame(() => requestAnimationFrame(jump));
  setTimeout(jump, 700);
}
async function submitNewTask() {
  if (!isTauri || newBusy) return;
  const res = $('#newTaskRes');
  const show = (cls, text) => { res.hidden = false; res.className = 'testres ' + cls; res.textContent = text; };
  if (newMode === 'agent') return submitAgentTask(show);
  if (newMode === 'req') return submitReqTask(show);
  const title = $('#newTaskTitle').value.trim();
  if (!title) { show('bad', '标题不能为空'); $('#newTaskTitle').focus(); return; }
  const body = $('#newTaskBody').value.trim();
  const assignee = $('#newTaskAssignee').value || null;
  const msel = $('#newTaskModel');
  const mval = (msel && msel.value) || '';
  const mk = mval.indexOf('\u0001');
  const mProvider = mk > 0 ? mval.slice(0, mk) : null;
  const mModel = mk > 0 ? mval.slice(mk + 1) : null;
  newBusy = true;
  const go = $('#newTaskGo'); go.disabled = true; go.textContent = '创建中…';
  res.hidden = true;
  try {
    const rp = await resolveProjectInput();
    const r = await invoke('create_task', { board: st.board, title, body: body || null, assignee, project: rp.id, model: mModel, provider: mProvider });
    show('ok', '✓ 已创建 ' + r.id + ' · ' + (r.title || title) + ' · 状态 ' + r.status + (r.assignee ? ' · 负责人 ' + r.assignee : '') + (mModel ? ' · 模型 ' + mModel : '') + (rp.created ? ' · 已新建项目「' + rp.name + '」' : ''));
    newBusy = false; go.disabled = false; go.textContent = goLabel();
    toast('已创建任务 ' + r.id);
    await refreshAndJump(r.id, rp.id);
  } catch (e) {
    newBusy = false; go.disabled = false; go.textContent = goLabel();
    show('bad', '创建失败：' + msgOf(e));
  }
}
async function submitAgentTask(show) {
  const ta = $('#newAgentText');
  const instruction = ta.value.trim();
  if (!instruction) { show('bad', '指令不能为空：写一句话说明要建什么任务'); ta.focus(); return; }
  const sel = $('#newAgentModel');
  const val = sel.value || '';
  const k = val.indexOf('\u0001');
  if (k <= 0) { show('bad', '请先选择模型（模型列表没加载出来？切一下页签重试，或检查本机 Hermes 配置）'); return; }
  const provider = val.slice(0, k), model = val.slice(k + 1);
  const assignees = [...$('#newTaskAssignee').options].map(o => o.value).filter(Boolean);
  const defaultAssignee = $('#newTaskAssignee').value || null;
  newBusy = true;
  const go = $('#newTaskGo'); go.disabled = true; go.textContent = 'Hermes 处理中…';
  $('#newTaskRes').hidden = true;
  try {
    // 指令里明确「不关联项目」时不要先去新建下拉里填的新项目，避免留下没用的项目
    const noProj = /不关联项目|不挂项目|不关联|无项目/.test(instruction);
    const rp = noProj ? { id: null, created: false, name: '', slug: '' } : await resolveProjectInput();
    const projectsRef = (projects || []).map(p => ({ id: p.id, slug: p.slug || '', name: p.name || '' }));
    if (rp.created) toast('已新建项目「' + rp.name + '」');
    const r = await invoke('agent_create_task', { board: st.board, instruction, model, provider, assignees, projects: projectsRef, defaultAssignee, defaultProject: rp.id || null });
    const secs = (r.elapsedMs / 1000).toFixed(1);
    const extra = [r.model, secs + ' 秒', r.totalTokens ? fmtTokens(r.totalTokens) + ' tokens' : null].filter(Boolean).join(' · ');
    show('ok', '✓ 已创建 ' + r.id + ' · ' + (r.title || '') + ' · 状态 ' + r.status + (r.assignee ? ' · 负责人 ' + r.assignee : '') + (rp.created ? ' · 已新建项目「' + rp.name + '」' : '') + '（' + extra + '）');
    newBusy = false; go.disabled = false; go.textContent = goLabel();
    toast('已创建任务 ' + r.id);
    await refreshAndJump(r.id, rp.id);
  } catch (e) {
    newBusy = false; go.disabled = false; go.textContent = goLabel();
    show('bad', '创建失败：' + msgOf(e));
  }
}
function reqRes(cls, text) {
  const r = $('#newReqRes'); if (!r) return;
  r.hidden = false; r.className = 'testres ' + (cls || ''); r.textContent = text;
}
/* 需求对话：让模型起草可编辑提案（只读提示词 → ai_summary，不写库） */
async function generateProposal(feedback) {
  if (!isTauri || REQ.busy || newBusy) return;
  const ta = $('#newReqText');
  const base = (ta && ta.value || '').trim();
  if (!base) { reqRes('bad', '需求描述不能为空：先写一句要做什么'); if (ta) ta.focus(); return; }
  if (base.length > PROPOSAL_REQ_MAX) { reqRes('bad', '需求描述太长（最多 ' + PROPOSAL_REQ_MAX + ' 字）'); return; }
  const fb = String(feedback || '').trim().slice(0, 1000);
  const reqText = fb ? base + '\n补充要求：' + fb : base;
  const sel = $('#newReqModel');
  const val = (sel && sel.value) || '';
  const k = val.indexOf('\u0001');
  const provider = k > 0 ? val.slice(0, k) : null;
  const model = k > 0 ? val.slice(k + 1) : null;
  const roster = [...$('#newTaskAssignee').options].map(o => o.value).filter(Boolean);
  const projRaw = (($('#newTaskProject') || {}).value || '').trim();
  const pm = projRaw ? projectMatch(projRaw) : null;
  const prompt = proposalPrompt({ req: reqText, prev: REQ.prev, assignees: roster, board: st.board, project: pm ? (pm.name || pm.slug || pm.id) : projRaw });
  REQ.busy = true;
  const b1 = $('#newReqGen'), b2 = $('#newReqAgain');
  if (b1) b1.disabled = true;
  if (b2) b2.disabled = true;
  reqRes('', '模型起草提案中…（不写库）');
  try {
    const txt = await invoke('ai_summary', { prompt, model, provider });
    const pr = parseProposal(txt, roster);
    if (!pr.ok) { reqRes('bad', pr.error); return; }
    REQ.prev = pr.prop;
    $('#prTitle').value = pr.prop.title;
    $('#prBody').value = pr.prop.body;
    const prA = $('#prAssignee');
    if (prA) prA.value = pr.prop.assignee || (($('#newTaskAssignee') || {}).value || '');
    const why = $('#newReqWhy');
    if (why) { why.hidden = !pr.prop.rationale; why.textContent = pr.prop.rationale ? '模型理由：' + pr.prop.rationale : ''; }
    const box = $('#newReqProp'); if (box) box.hidden = false;
    const rr = $('#newReqRes'); if (rr) rr.hidden = true;
    const more = $('#newReqMore'); if (more) more.value = '';
  } catch (e) {
    reqRes('bad', '生成提案失败：' + msgOf(e));
  } finally {
    REQ.busy = false;
    if (b1) b1.disabled = false;
    if (b2) b2.disabled = false;
  }
}
/* 确认创建：只读提案表单当前值（用户改过的），走确定性 create_task */
async function submitReqTask(show) {
  const box = $('#newReqProp');
  if (!box || box.hidden) { show('bad', '先生成一份提案，再点「确认创建」'); return; }
  const title = (($('#prTitle') || {}).value || '').trim();
  if (!title) { show('bad', '提案标题不能为空'); const t = $('#prTitle'); if (t) t.focus(); return; }
  const body = ((($('#prBody') || {}).value) || '').trim();
  const prA = $('#prAssignee');
  const assignee = (prA && prA.value) || ($('#newTaskAssignee').value || null);
  newBusy = true;
  const go = $('#newTaskGo'); go.disabled = true; go.textContent = '创建中…';
  $('#newTaskRes').hidden = true;
  try {
    const rp = await resolveProjectInput();
    const r = await invoke('create_task', { board: st.board, title, body: body || null, assignee, project: rp.id, model: null, provider: null });
    show('ok', '✓ 已创建 ' + r.id + ' · ' + (r.title || title) + ' · 状态 ' + r.status + (r.assignee ? ' · 负责人 ' + r.assignee : '') + (rp.created ? ' · 已新建项目「' + rp.name + '」' : ''));
    newBusy = false; go.disabled = false; go.textContent = goLabel();
    toast('已创建任务 ' + r.id);
    await refreshAndJump(r.id, rp.id);
  } catch (e) {
    newBusy = false; go.disabled = false; go.textContent = goLabel();
    show('bad', '创建失败：' + msgOf(e));
  }
}
/* ---------- 跨看板总览（只读；看板下拉菜单「看板总览…」） ---------- */
let abTok = 0; /* 请求序号：关窗 / 刷新后丢弃过期返回 */
function closeAllBoards() {
  const m = $('#allBoardsMask');
  if (m) m.hidden = true;
  abTok++; /* 取消在途请求，别让晚到的结果写进已关闭的弹窗 */
}
async function openAllBoards() {
  closeMenu();
  $('#allBoardsMask').hidden = false;
  await loadAllBoards();
}
async function loadAllBoards() {
  const tok = ++abTok;
  const body = $('#abBody');
  const sub = $('#abSub');
  body.innerHTML = allBoardsHtml({ phase: 'loading' });
  if (sub) sub.textContent = '读取中… · 只读';
  let list;
  try {
    list = await invoke('list_boards');
  } catch (e) {
    if (tok !== abTok) return;
    body.innerHTML = allBoardsHtml({ phase: 'error', err: msgOf(e) });
    if (sub) sub.textContent = '读取失败 · 只读';
    return;
  }
  if (tok !== abTok) return;
  if (!Array.isArray(list)) list = [];
  /* 项目数：复用现有 list_projects({ board })，逐看板并发；单个看板失败按 null（界面显示「—」），不拖垮整页 */
  const counts = {};
  await Promise.all(list.map(async b => {
    try {
      const ps = await invoke('list_projects', { board: b.slug });
      counts[b.slug] = Array.isArray(ps) ? ps.length : 0;
    } catch (e) { counts[b.slug] = null; }
  }));
  if (tok !== abTok) return;
  const rows = allBoardsRows(list, counts, st.board);
  body.innerHTML = allBoardsHtml({ phase: 'ready', rows });
  if (sub) sub.textContent = '共 ' + rows.length + ' 个看板 · 当前 ' + boardDisplayName(st.board) + ' · 只读';
}
/* ---------- 新建看板（看板下拉菜单最下面一项） ---------- */
let newBoardBusy = false;
function openNewBoard() {
  if (!isTauri) return;
  const cb = $('#connBtn');
  if (cb && cb.classList.contains('remote')) { toast('远程模式下只读：新建看板只在本地模式可用'); return; }
  newBoardBusy = false;
  $('#nbSlug').value = ''; $('#nbName').value = '';
  const r = $('#nbRes'); r.hidden = true; r.className = 'testres'; r.textContent = '';
  const go = $('#nbGo'); go.disabled = false; go.textContent = '创建看板';
  $('#newBoardMask').hidden = false;
  setTimeout(() => { const el = $('#nbSlug'); if (el) el.focus(); }, 40);
}
function closeNewBoard() {
  $('#newBoardMask').hidden = true;
  newBoardBusy = false;
  const go = $('#nbGo'); if (go) { go.disabled = false; go.textContent = '创建看板'; }
}
async function submitNewBoard() {
  if (!isTauri || newBoardBusy) return;
  const res = $('#nbRes');
  const show = (cls, text) => { res.hidden = false; res.className = 'testres ' + cls; res.textContent = text; };
  const slug = ($('#nbSlug').value || '').trim();
  const name = ($('#nbName').value || '').trim();
  if (!slug) { show('bad', '看板标识不能为空'); $('#nbSlug').focus(); return; }
  if (slug.length > 40) { show('bad', '看板标识太长（最多 40 个字符）'); $('#nbSlug').focus(); return; }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) { show('bad', '看板标识只允许小写字母、数字和单个连字符（kebab-case，如 ops-hub）'); $('#nbSlug').focus(); return; }
  if (name.length > 60) { show('bad', '显示名称太长（最多 60 字）'); $('#nbName').focus(); return; }
  if ((boards || []).some(b => b.slug === slug)) { show('bad', '看板「' + slug + '」已存在'); return; }
  newBoardBusy = true;
  const go = $('#nbGo'); go.disabled = true; go.textContent = '创建中…';
  res.hidden = true;
  try {
    const r = await invoke('create_board', { slug, name: name || null });
    try { boards = await invoke('list_boards'); } catch (e) { boards.push({ slug: r.slug, name: r.name || r.slug, statuses: [] }); }
    closeNewBoard();
    toast('已创建看板 ' + r.slug + (r.name ? '（' + r.name + '）' : ''));
    await switchBoard(r.slug);
  } catch (e) {
    newBoardBusy = false; go.disabled = false; go.textContent = '创建看板';
    show('bad', '创建失败：' + msgOf(e));
  }
}
/* ---------- 新建项目（项目下拉菜单最下面一项） ---------- */
let newProjectBusy = false;
function openNewProject() {
  if (!isTauri) return;
  const cb = $('#connBtn');
  if (cb && cb.classList.contains('remote')) { toast('远程模式下只读：新建项目只在本地模式可用'); return; }
  newProjectBusy = false;
  $('#npName').value = ''; $('#npSlug').value = ''; $('#npPath').value = '';
  const r = $('#npRes'); r.hidden = true; r.className = 'testres'; r.textContent = '';
  const go = $('#npGo'); go.disabled = false; go.textContent = '创建项目';
  $('#newProjectMask').hidden = false;
  setTimeout(() => { const el = $('#npName'); if (el) el.focus(); }, 40);
}
function closeNewProject() {
  $('#newProjectMask').hidden = true;
  newProjectBusy = false;
  const go = $('#npGo'); if (go) { go.disabled = false; go.textContent = '创建项目'; }
}
async function submitNewProject() {
  if (!isTauri || newProjectBusy) return;
  const res = $('#npRes');
  const show = (cls, text) => { res.hidden = false; res.className = 'testres ' + cls; res.textContent = text; };
  const name = ($('#npName').value || '').trim();
  const slug = ($('#npSlug').value || '').trim();
  const path = ($('#npPath').value || '').trim();
  if (!name) { show('bad', '项目名称不能为空'); $('#npName').focus(); return; }
  if (name.length > 80) { show('bad', '项目名称太长（最多 80 字）'); $('#npName').focus(); return; }
  if (name.startsWith('-')) { show('bad', '项目名称不能以 - 开头'); $('#npName').focus(); return; }
  if (slug.length > 40) { show('bad', '项目标识太长（最多 40 个字符）'); $('#npSlug').focus(); return; }
  if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) { show('bad', '项目标识只允许小写字母、数字和单个连字符（kebab-case，如 ops-hub）'); $('#npSlug').focus(); return; }
  const low = s => s.trim().toLowerCase();
  if ((projects || []).some(p => low(p.name || '') === low(name) || low(p.slug || '') === low(name))) { show('bad', '项目「' + name + '」已存在'); return; }
  if (slug && (projects || []).some(p => low(p.slug || '') === low(slug) || low(p.id || '') === low(slug))) { show('bad', '项目标识「' + slug + '」已被占用'); return; }
  newProjectBusy = true;
  const go = $('#npGo'); go.disabled = true; go.textContent = '创建中…';
  res.hidden = true;
  try {
    const r = await invoke('create_project', { board: st.board, name, slug: slug || null, path: path || null });
    try { projects = await invoke('list_projects', { board: st.board }); } catch (e) {
      if (r && r.id && !(projects || []).some(p => p.id === r.id)) {
        projects.push({ id: r.id, slug: r.slug || '', name: r.name || name, primaryPath: path || '', boardSlug: st.board, profile: '' });
      }
    }
    newProjectBusy = false;
    closeNewProject();
    toast('已创建项目 ' + (r.name || name) + (r.slug ? '（' + r.slug + '）' : ''));
    await switchProject(r.id);
  } catch (e) {
    newProjectBusy = false; go.disabled = false; go.textContent = '创建项目';
    show('bad', '创建失败：' + msgOf(e));
  }
}
function openConn(tab) {
  if (!isTauri) return;
  invoke('get_settings').then(s => {
    connMode = s.mode === 'remote' ? 'remote' : 'local';
    CUR_MODE = connMode;
    $('#connUrl').value = s.url || '';
    $('#connToken').value = '';
    $('#connToken').placeholder = s.hasToken ? '已保存 · 留空则沿用现有令牌' : 'Dashboard session token';
    $('#connTokHint').textContent = s.hasToken ? '（已保存，留空不改）' : '';
    $('#connTest').hidden = true;
    $('#connTest').className = 'testres';
    $('#connSave').disabled = false;
    syncConnMode();
    setSettingsTab(normalizeSettingsTab(typeof tab === 'string' ? tab : 'conn'));
    loadHarness();
    loadNotifyForm();
    loadBriefForm();
    $('#connMask').hidden = false;
    showPage('settings');
    setTimeout(() => { if (connMode === 'remote') $('#connUrl').focus(); }, 40);
  }).catch(e => toast('读取连接设置失败：' + msgOf(e)));
}
function closeConn() {
  $('#connMask').hidden = true;
  /* webhook 地址属凭据：关窗即清空输入框，下次打开重新从本机配置回填 */
  const nu = $('#ntUrl'); if (nu) nu.value = '';
  ntMsg('', null);
  bfMsg('', null);
  backFromPage('settings');
}
function syncConnMode() {
  document.querySelectorAll('#connModal .mode').forEach(b => b.classList.toggle('on', b.dataset.mode === connMode));
  $('#connFields').style.display = connMode === 'remote' ? '' : 'none';
  $('#connTestBtn').style.display = connMode === 'remote' ? '' : 'none';
  $('#connTest').hidden = true;
  syncNotifyVisibility();
  syncBriefVisibility();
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
/* ---------- 设置 · 通知（告警外发 webhook） ---------- */
let settingsTab = 'conn';
/* 只有「当前已保存的是本机模式」且「草稿没切到远程」才显示通知区（后端 notify_set/notify_test/notify_send 都有本机模式守卫） */
function notifySectionAllowed() { return CUR_MODE !== 'remote' && connMode !== 'remote'; }
function ntMsg(text, ok) {
  const el = $('#ntMsg'); if (!el) return;
  if (!text) { el.hidden = true; el.className = 'testres'; el.textContent = ''; return; }
  el.hidden = false;
  el.className = 'testres ' + (ok === null || ok === undefined ? '' : (ok ? 'ok' : 'bad'));
  el.textContent = text;
}
/* ---------- 设置 · 操作审计（FlowLens-50） ---------- */
/* 数据来自 Rust audit.rs 落盘的 audit.jsonl（只读本机文件）；清空走 audit_clear（后端本地模式守卫）。 */
async function loadAudit() {
  const tb = $('#auditTable tbody'); if (!tb) return;
  let list = [];
  try { list = await invoke('audit_list', { limit: 200 }); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  AUDIT_LIST = list;
  const statEl = $('#auditStat'); if (statEl) statEl.textContent = auditSummary(list);
  tb.innerHTML = list.slice(0, 50).map(e => {
    const r = auditRow(e);
    return '<tr class="' + (r.ok ? '' : 'bad') + '">'
      + '<td class="t">' + esc(r.time) + '</td>'
      + '<td>' + esc(r.act) + '</td>'
      + '<td class="tg">' + esc(r.target) + '</td>'
      + '<td class="r">' + esc(r.result) + '</td>'
      + '<td class="n" title="' + esc(r.note) + '">' + esc(r.note) + '</td></tr>';
  }).join('');
  const empty = $('#auditEmpty'); if (empty) empty.hidden = list.length > 0;
  const wrap = $('.auditwrap'); if (wrap) wrap.classList.toggle('none', !list.length);
  if (statEl) statEl.title = list.length > 50 ? '表格只显示最近 50 条，导出含全部 ' + list.length + ' 条' : '';
}
/* 通知点击定位（FlowLens-51）：后端原生通知被点击时 emit `fl:locate`（payload=任务 id），
   这里把该任务在画布上定位并打开抽屉；浏览器走查（无 Tauri 事件通道）静默忽略。 */
function bindLocate() {
  try {
    const p = listen('fl:locate', ev => {
      const id = ev && ev.payload != null ? String(ev.payload) : '';
      if (!id) return;
      if (NM.has(id)) { gotoTaskNode(id); toast('已定位到 ' + id); }
      else toast('任务 ' + id + ' 不在当前项目里');
    });
    if (p && p.catch) p.catch(() => {});
  } catch (_) { /* 非 Tauri 环境 */ }
}
function bindAuditUi() {
  const rb = $('#auditReload');
  if (rb) rb.addEventListener('click', async () => { await loadAudit(); toast('审计已刷新'); });
  const cv = $('#auditCsv');
  if (cv) cv.addEventListener('click', async () => {
    if (!AUDIT_LIST.length) { toast('没有可导出的审计记录'); return; }
    try {
      const path = await invoke('save_text_export', { text: auditCsv(AUDIT_LIST), fileName: auditCsvName() });
      toast('已导出到下载目录：' + (path || auditCsvName()));
    } catch (e) { toast('导出失败：' + msgOf(e)); }
  });
  const cl = $('#auditClear');
  if (cl) cl.addEventListener('click', async () => {
    if (!AUDIT_LIST.length) { toast('审计已经是空的'); return; }
    if (!window.confirm('清空本机全部操作审计（' + AUDIT_LIST.length + ' 条）？清掉就找不回来了。')) return;
    try { await invoke('audit_clear', {}); await loadAudit(); toast('审计已清空'); }
    catch (e) { toast('清空失败：' + msgOf(e)); }
  });
  const dn = $('#auditDone'); if (dn) dn.addEventListener('click', closeConn);
}
function syncNotifyVisibility() {
  const show = notifySectionAllowed();
  const stab = $('#stabNotify'); if (stab) stab.style.display = show ? '' : 'none';
  const sad = $('#stabAudit'); if (sad) sad.style.display = show ? '' : 'none';
  if (!show && settingsTab === 'notify') setSettingsTab('conn');
}
function notifyFormDraft() {
  return {
    enabled: !!($('#ntEnabled') && $('#ntEnabled').checked),
    url: ($('#ntUrl') && $('#ntUrl').value) || '',
    kind: ($('#ntKind') && $('#ntKind').value) || 'feishu',
    quietStart: ($('#ntQuietStart') && $('#ntQuietStart').value) || '',
    quietEnd: ($('#ntQuietEnd') && $('#ntQuietEnd').value) || '',
    minIntervalSec: ($('#ntMinInt') && $('#ntMinInt').value) || ''
  };
}
function fillNotifyForm(cfg) {
  const c = normalizeNotify(cfg);
  const en = $('#ntEnabled'), kind = $('#ntKind'), url = $('#ntUrl');
  const qs = $('#ntQuietStart'), qe = $('#ntQuietEnd'), mi = $('#ntMinInt');
  if (en) en.checked = c.enabled;
  if (kind) kind.value = c.kind;
  if (url) url.value = c.url;
  if (qs) qs.value = c.quietStart;
  if (qe) qe.value = c.quietEnd;
  if (mi) mi.value = String(c.minIntervalSec);
  ntMsg('', null);
}
async function loadNotifyCfg() {
  if (!isTauri) return NOTIFY_CFG;
  try { NOTIFY_CFG = normalizeNotify(await invoke('notify_get')); }
  catch (e) { console.warn('读取通知配置失败（按未启用处理）：' + msgOf(e)); }
  return NOTIFY_CFG;
}
async function loadNotifyForm() {
  if (!isTauri || !notifySectionAllowed()) return;
  try { NOTIFY_CFG = normalizeNotify(await invoke('notify_get')); fillNotifyForm(NOTIFY_CFG); }
  catch (e) { ntMsg('读取通知设置失败：' + msgOf(e), false); }
}
async function saveNotify() {
  if (!notifySectionAllowed()) { ntMsg('远程模式只读：切到本地模式并保存后才能保存通知配置', false); return; }
  const r = notifyCfgFromForm(notifyFormDraft());
  if (r.error) { ntMsg(r.error, false); return; }
  const btn = $('#ntSave'); btn.disabled = true;
  ntMsg('正在保存通知设置…', null);
  try {
    await invoke('notify_set', { cfg: r.cfg });
    NOTIFY_CFG = normalizeNotify(r.cfg);
    fillNotifyForm(NOTIFY_CFG);
    ntMsg('✓ 已保存到本机 settings.json（权限 600），不写浏览器存储', true);
    toast('通知设置已保存');
  } catch (e) { ntMsg('✗ ' + msgOf(e), false); }
  finally { btn.disabled = false; }
}
async function testNotify() {
  if (!notifySectionAllowed()) { ntMsg('远程模式只读：切到本地模式并保存后才能发送测试通知', false); return; }
  const r = notifyCfgFromForm(notifyFormDraft());
  if (r.error) { ntMsg(r.error, false); return; }
  if (!r.cfg.url) { ntMsg('先填写 Webhook URL，再发送测试通知', false); return; }
  const btn = $('#ntTest'); btn.disabled = true;
  ntMsg('正在发送测试通知…', null);
  /* 测试用当前填写的内容（不落盘、不要求已启用）：临时按启用口径送后端，地址为空/非法会得到明确中文报错 */
  const cfg = Object.assign({}, r.cfg, { enabled: true });
  try {
    await invoke('notify_test', { cfg, text: NOTIFY_TEST_TEXT });
    ntMsg('✓ 测试通知已发送，请查看群消息（配置未保存，记得点保存）', true);
    toast('测试通知已发送');
  } catch (e) { ntMsg('✗ ' + msgOf(e), false); }
  finally { btn.disabled = false; }
}
function setSettingsTab(tab) {
  tab = normalizeSettingsTab(tab);
  if (tab === 'notify' && !notifySectionAllowed()) tab = 'conn';
  if (tab === 'brief' && !briefSectionAllowed()) tab = 'conn';
  if (tab === 'audit' && !notifySectionAllowed()) tab = 'conn';
  if (tab === 'advanced' && (CUR_MODE === 'remote' || connMode === 'remote')) tab = 'conn';
  settingsTab = tab;
  document.querySelectorAll('#connModal .stab').forEach(b => {
    const on = b.dataset.stab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('#paneConn').hidden = tab !== 'conn';
  $('#paneHarness').hidden = tab !== 'harness';
  $('#paneNotify').hidden = tab !== 'notify';
  $('#paneBrief').hidden = tab !== 'brief';
  $('#paneUi').hidden = tab !== 'ui';
  $('#paneAudit').hidden = tab !== 'audit';
  const pa = $('#paneAdvanced'); if (pa) pa.hidden = tab !== 'advanced';
  $('#footConn').hidden = tab !== 'conn';
  $('#footHarness').hidden = tab !== 'harness';
  $('#footNotify').hidden = tab !== 'notify';
  $('#footBrief').hidden = tab !== 'brief';
  $('#footUi').hidden = tab !== 'ui';
  $('#footAudit').hidden = tab !== 'audit';
  const fa = $('#footAdvanced'); if (fa) fa.hidden = tab !== 'advanced';
  if (tab === 'ui') { fillUiForm(); loadAutostartForm(); }
  if (tab === 'audit') loadAudit();
}
/* 设置 · 界面：回填当前偏好（紧凑度 / 字号 / 默认视图） */
function fillUiForm() {
  const p = cleanUiPrefs(UI);
  const d = $('#uiDensity'), f = $('#uiFont'), v = $('#uiDefaultView');
  if (d) d.value = p.density;
  if (f) f.value = p.font;
  if (v) v.value = p.defaultView;
}
/* 设置 · 开机自启（本应用登录项；远程模式也可设置，因为改的是本机行为） */
function paintAutostart(st, extra) {
  const cb = $('#autoStart'), note = $('#autoStartNote');
  if (!cb) return;
  cb.checked = !!(st && st.enabled);
  cb.disabled = !(st && st.supported);
  if (note) {
    const base = st && st.supported
      ? (st.note || '登录后静默启动 FlowLens') + (st.path ? ' · ' + st.path : '')
      : ((st && st.note) || '当前平台暂不支持开机自启');
    note.textContent = base + (extra ? ' · ' + extra : '');
  }
}
function loadAutostartForm() {
  if (!isTauri) return;
  invoke('autostart_status').then(st => paintAutostart(st)).catch(e => {
    const note = $('#autoStartNote'); if (note) note.textContent = '读取开机自启状态失败：' + msgOf(e);
  });
}
/* ---------- 设置 · 简报（每日 / 每周 Markdown 项目简报） ---------- */
/* 配置只存浏览器本机 fl.brief（不含凭据）；上次生成记录存 fl.brief.last；远程模式只读，整块不显示 */
let BRIEF = parseBrief(localStorage.getItem(BRIEF_KEY));
let BRIEF_LAST = parseBriefLast(localStorage.getItem(BRIEF_LAST_KEY));
let BRIEF_HIST = [];
try { BRIEF_HIST = parseBriefHist(localStorage.getItem(BRIEF_HIST_KEY)); } catch (e) { BRIEF_HIST = []; }
let briefBusy = false, briefLastMinute = -1;
function briefSectionAllowed() { return CUR_MODE !== 'remote' && connMode !== 'remote'; }
function syncBriefVisibility() {
  const show = briefSectionAllowed();
  const stab = $('#stabBrief'); if (stab) stab.style.display = show ? '' : 'none';
  if (!show && settingsTab === 'brief') setSettingsTab('conn');
}
/* 顶栏小提示（简报生成结果）：失败也只在这里亮一下，不弹窗 */
function briefHint(text, bad) {
  const el = $('#briefHint'); if (!el) return;
  if (!text) { el.hidden = true; el.textContent = ''; el.className = 'briefhint'; el.title = ''; return; }
  el.hidden = false;
  el.textContent = text;
  el.className = 'briefhint' + (bad ? ' bad' : '');
  el.title = text;
}
function bfMsg(text, ok) {
  const el = $('#bfMsg'); if (!el) return;
  el.textContent = text || '';
  el.className = 'hmsg' + (text && ok === false ? ' bad' : '');
  el.title = text || '';
}
function renderBriefLast() {
  const el = $('#bfLast'); if (!el) return;
  el.textContent = briefLastText(BRIEF_LAST);
  el.title = el.textContent + '（到点后每分钟检查一次：当天 / 本周一已生成过就不再生成）';
}
/* 简报生成历史（FlowLens-53）：最近 BRIEF_HIST_MAX 条，只存本机 localStorage fl.brief.hist */
function saveBriefHist() {
  try { localStorage.setItem(BRIEF_HIST_KEY, JSON.stringify(BRIEF_HIST)); } catch (e) { /* 历史写不进不影响本次生成 */ }
}
function renderBriefHist() {
  const el = $('#bfHist'); if (!el) return;
  if (!BRIEF_HIST.length) { el.innerHTML = '<span class="iempty">还没有简报历史（每次生成会记一条，最多 ' + BRIEF_HIST_MAX + ' 条）</span>'; return; }
  el.innerHTML = '<span>历史</span>' + BRIEF_HIST.map(r => r.text
    ? '<details class="bhitem"><summary title="' + esc((r.board || '') + ' / ' + (r.project || '') + (r.path ? ' · ' + r.path : '')) + '">' + esc(briefHistText(r)) + '</summary><pre>' + esc(r.text) + '</pre></details>'
    : '<span class="shitem" title="' + esc((r.board || '') + ' / ' + (r.project || '') + (r.path ? ' · ' + r.path : '')) + '">' + esc(briefHistText(r)) + '</span>').join('');
}
function briefFormDraft() {
  return {
    enabled: !!($('#bfEnabled') && $('#bfEnabled').checked),
    freq: ($('#bfFreq') && $('#bfFreq').value) || 'daily',
    time: ($('#bfTime') && $('#bfTime').value) || '',
    push: !!($('#bfPush') && $('#bfPush').checked)
  };
}
function fillBriefForm(cfg) {
  const c = normalizeBrief(cfg);
  const en = $('#bfEnabled'), fr = $('#bfFreq'), tm = $('#bfTime'), ps = $('#bfPush');
  if (en) en.checked = c.enabled;
  if (fr) fr.value = c.freq;
  if (tm) tm.value = c.time;
  if (ps) ps.checked = c.push;
  bfMsg('', null);
  renderBriefLast();
  renderBriefHist();
}
function loadBriefForm() {
  try { BRIEF = parseBrief(localStorage.getItem(BRIEF_KEY)); } catch (e) { BRIEF = normalizeBrief(null); }
  try { BRIEF_LAST = parseBriefLast(localStorage.getItem(BRIEF_LAST_KEY)); } catch (e) { BRIEF_LAST = parseBriefLast(null); }
  try { BRIEF_HIST = parseBriefHist(localStorage.getItem(BRIEF_HIST_KEY)); } catch (e) { BRIEF_HIST = []; }
  fillBriefForm(BRIEF);
}
function saveBriefCfg() {
  if (!briefSectionAllowed()) { bfMsg('远程模式只读：切到本地模式并保存后才能保存简报设置', false); return false; }
  const r = briefCfgFromForm(briefFormDraft());
  if (r.error) { bfMsg(r.error, false); return false; }
  BRIEF = r.cfg;
  try { localStorage.setItem(BRIEF_KEY, JSON.stringify(BRIEF)); }
  catch (e) { bfMsg('保存失败（本机存储不可写）：' + msgOf(e), false); return false; }
  fillBriefForm(BRIEF);
  bfMsg('✓ 已保存到本机（fl.brief）' + (BRIEF.enabled ? '，' + (BRIEF.freq === 'weekly' ? '每周一 ' : '每天 ') + BRIEF.time + ' 自动生成' : '，自动生成已关闭'), true);
  toast('简报设置已保存');
  return true;
}
/* 生成一份当前项目的简报：buildBrief → save_text_export 落盘（下载目录）→ 可选 notify_send 推送。
   失败不弹窗：只在顶栏小提示；手动触发时才 toast。定时与手动走同一条链路。 */
async function generateBrief(trigger) {
  const manual = trigger === 'manual';
  if (!isTauri) { briefHint('简报只在桌面应用里可用', true); return null; }
  if (!briefSectionAllowed()) {
    briefHint('⚠ 远程模式不支持生成简报', true);
    if (manual) toast('远程模式不支持生成简报（仅本机模式可用）');
    return null;
  }
  if (briefBusy) return null;
  if (!D || !Array.isArray(D.nodes) || !D.nodes.length) {
    briefHint('⚠ 当前项目没有任务，未生成简报', true);
    if (manual) toast('当前项目没有任务，未生成简报');
    return null;
  }
  briefBusy = true;
  const btn = $('#bfNow'); if (btn) btn.disabled = true;
  const nowMs = Date.now();
  try {
    const I = computeInsights(D, nowMs);
    const B = computeBottlenecks(D, nowMs);
    const T = computeTrends(D, nowMs, TREND_DAYS);
    const C = cycleStats(D.nodes || [], TREND_DAYS, nowMs);
    const md = buildBrief({
      board: D.board || st.board || '',
      project: (D.project && D.project.name) || '',
      nodes: D.nodes || [],
      insights: I,
      trends: Object.assign({}, T, C),
      bottlenecks: B,
      nowMs: nowMs,
      freq: BRIEF.freq
    });
    const fileName = briefFileName(nowMs);
    const path = await invoke('save_text_export', { text: md, fileName });
    let pushed = false, pushErr = '';
    if (BRIEF.push) {
      try { await invoke('notify_send', { title: BRIEF_TITLE, text: briefPushText(md) }); pushed = true; }
      catch (e) { pushErr = msgOf(e); }
    }
    BRIEF_LAST = recordBrief(BRIEF_LAST, BRIEF, nowMs, { path: String(path || '') });
    try { localStorage.setItem(BRIEF_LAST_KEY, JSON.stringify(BRIEF_LAST)); } catch (e) { /* 记录写不进也不影响文件已落盘 */ }
    /* FlowLens-53：每次生成记一条本机历史（fl.brief.hist，最多 BRIEF_HIST_MAX 条），供设置页回看 */
    BRIEF_HIST = pushBriefHist(BRIEF_HIST, {
      at: nowMs, trigger: manual ? 'manual' : 'auto', freq: BRIEF.freq,
      board: D.board || st.board || '', project: (D.project && D.project.name) || '',
      path: String(path || ''), text: String(md || '').slice(0, BRIEF_TEXT_MAX),
      total: I.total, done: I.done, running: I.runningCount, blocked: I.blockedCount,
      costUsd: Math.round(sumCostUsd(D.nodes || []) * 100) / 100
    });
    saveBriefHist();
    renderBriefHist();
    const hm = ((d => (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes())(new Date(nowMs)));
    const status = (BRIEF.push && !pushed) ? '简报 ' + hm + ' · 推送失败' : ('简报 ' + hm + (pushed ? ' · 已推送' : ''));
    briefHint('✓ ' + status, BRIEF.push && !pushed);
    if (manual) toast(pushed ? '简报已生成并推送' : '简报已生成：' + (path || fileName));
    renderBriefLast();
    if (pushErr) console.warn('简报推送失败：' + pushErr);
    return { path: String(path || ''), pushed: pushed, pushErr: pushErr, text: md };
  } catch (e) {
    const msg = msgOf(e);
    briefHint('⚠ 简报生成失败', true);
    console.warn('简报生成失败：' + msg);
    if (manual) toast('简报生成失败：' + msg);
    return null;
  } finally {
    briefBusy = false;
    if (btn) btn.disabled = false;
  }
}
/* 轮询 tick 每分钟调一次：到点且本周期还没生成过才触发（独立窗口不自动生成，避免多窗重复落盘） */
function maybeAutoBrief() {
  if (!isTauri || DET.detached) return;
  if (!BRIEF.enabled) return;
  const nowMs = Date.now();
  const minute = Math.floor(nowMs / 60000);
  if (minute === briefLastMinute) return;
  briefLastMinute = minute;
  if (!D || !D.nodes || !D.nodes.length) return;
  BRIEF_LAST = parseBriefLast(localStorage.getItem(BRIEF_LAST_KEY));
  if (!isBriefDue(BRIEF, nowMs, BRIEF_LAST)) return;
  generateBrief('auto');
}
/* ---------- 设置 · Harness 接入（Codex / DeepSeek / 本地模型） ---------- */
let hDraft = null;      // 表单草稿 {codexEnabled, codexDir, deepseekEnabled, deepseekKeywords, localEnabled}
let hStatus = null;     // 最近一次探测结果
let hProbeTimer = 0, hProbing = false;

function adapterOf(id) {
  return hStatus && hStatus.adapters ? hStatus.adapters.find(a => a.id === id) : null;
}
function hStateText(a, on) {
  if (!on) return '未启用';
  if (!a) return '检测中…';
  return a.detail || '';
}
function hStateCls(a, on) {
  if (!on) return 'off';
  return a && a.ok ? 'ok' : 'warn';
}
function updateHarnessStatus() {
  if (!hDraft) return;
  const pairs = [['codex', hDraft.codexEnabled], ['deepseek', hDraft.deepseekEnabled], ['local', hDraft.localEnabled], ['hermes', true]];
  pairs.forEach(([id, on]) => {
    const el = document.querySelector('#harnessList [data-hst="' + id + '"]');
    if (!el) return;
    const a = adapterOf(id);
    el.className = 'hst ' + hStateCls(a, on);
    el.textContent = hStateText(a, on);
    if (a) el.title = a.rules || '';
  });
  const c = adapterOf('codex');
  const pe = document.querySelector('#harnessList .hpath');
  if (c && pe) { pe.textContent = '来源：' + (c.path || ''); pe.title = c.path || ''; }
}
function renderHarness() {
  const list = $('#harnessList');
  if (!hDraft) { list.innerHTML = '<div class="hempty">正在检测适配器…</div>'; return; }
  const c = adapterOf('codex'), d = adapterOf('deepseek'), l = adapterOf('local'), hm = adapterOf('hermes');
  const st = (id, a, on) => '<span class="hst ' + hStateCls(a, on) + '" data-hst="' + id + '">' + esc(hStateText(a, on)) + '</span>';
  list.innerHTML =
    '<div class="hcard">' +
      '<div class="hrow"><label class="hsw"><input type="checkbox" id="hCodexEn"' + (hDraft.codexEnabled ? ' checked' : '') + '><b>Codex / OpenAI</b></label>' +
      st('codex', c, hDraft.codexEnabled) + '</div>' +
      '<div class="hdesc">' + esc(c ? c.rules : '') + '</div>' +
      '<div class="hfield"><span>会话目录</span><input id="hCodexDir" value="' + esc(hDraft.codexDir || '') + '" placeholder="~/.codex/sessions（留空用默认）" spellcheck="false" autocomplete="off"></div>' +
      '<div class="hpath" title="' + esc(c ? c.path : '') + '">来源：' + esc(c ? c.path : '') + '</div>' +
    '</div>' +
    '<div class="hcard">' +
      '<div class="hrow"><label class="hsw"><input type="checkbox" id="hDeepEn"' + (hDraft.deepseekEnabled ? ' checked' : '') + '><b>DeepSeek</b></label>' +
      st('deepseek', d, hDraft.deepseekEnabled) + '</div>' +
      '<div class="hdesc">' + esc(d ? d.rules : '') + '</div>' +
      '<div class="hfield"><span>模型关键词</span><input id="hDeepKeys" value="' + esc(hDraft.deepseekKeywords || '') + '" placeholder="deepseek（逗号分隔）" spellcheck="false" autocomplete="off"></div>' +
    '</div>' +
    '<div class="hcard slim">' +
      '<div class="hrow"><label class="hsw"><input type="checkbox" id="hLocalEn"' + (hDraft.localEnabled ? ' checked' : '') + '><b>本地模型</b></label>' +
      st('local', l, hDraft.localEnabled) + '</div>' +
      '<div class="hdesc">' + esc(l ? l.rules : '') + '</div>' +
    '</div>' +
    '<div class="hcard slim">' +
      '<div class="hrow"><label class="hsw"><input type="checkbox" checked disabled><b>Hermes</b></label>' +
      st('hermes', hm, true) + '</div>' +
      '<div class="hdesc">' + esc(hm ? hm.rules : '') + '</div>' +
    '</div>';
  bindHarnessInputs();
}
function bindHarnessInputs() {
  const c = $('#hCodexEn'), dk = $('#hDeepEn'), lo = $('#hLocalEn');
  const dir = $('#hCodexDir'), keys = $('#hDeepKeys');
  if (c) c.onchange = () => { hDraft.codexEnabled = c.checked; updateHarnessStatus(); scheduleProbe(); };
  if (dk) dk.onchange = () => { hDraft.deepseekEnabled = dk.checked; updateHarnessStatus(); scheduleProbe(); };
  if (lo) lo.onchange = () => { hDraft.localEnabled = lo.checked; updateHarnessStatus(); scheduleProbe(); };
  if (dir) dir.oninput = () => { hDraft.codexDir = dir.value; scheduleProbe(); };
  if (keys) keys.oninput = () => { hDraft.deepseekKeywords = keys.value; scheduleProbe(); };
}
function hMsg(t, cls) {
  const el = $('#harnessMsg');
  if (el) { el.textContent = t || ''; el.className = 'hmsg' + (cls ? ' ' + cls : ''); }
}
function scheduleProbe() {
  clearTimeout(hProbeTimer);
  hMsg('检测中…');
  hProbeTimer = setTimeout(probeHarnessDraft, 350);
}
async function probeHarnessDraft() {
  if (!isTauri || !hDraft || hProbing) return;
  hProbing = true;
  try {
    hStatus = await invoke('probe_harness', { cfg: hDraft });
    updateHarnessStatus();
    hMsg('');
  } catch (e) { hMsg('检测失败：' + msgOf(e), 'bad'); }
  finally { hProbing = false; }
}
async function loadHarness() {
  if (!isTauri) { hDraft = hDraft || { codexEnabled: true, codexDir: '', deepseekEnabled: true, deepseekKeywords: 'deepseek', localEnabled: true }; renderHarness(); return; }
  try {
    const v = await invoke('get_harness_settings');
    hDraft = Object.assign({}, v.cfg);
    hStatus = v.status;
    renderHarness();
    hMsg('');
  } catch (e) {
    $('#harnessList').innerHTML = '<div class="hempty">读取 Harness 设置失败：' + esc(msgOf(e)) + '</div>';
  }
}
async function saveHarness() {
  if (!hDraft) return;
  const btn = $('#harnessSave');
  btn.disabled = true; hMsg('保存中…');
  try {
    const v = await invoke('save_harness_settings', { cfg: hDraft });
    hDraft = Object.assign({}, v.cfg);
    hStatus = v.status;
    renderHarness();
    hMsg('');
    toast('Harness 接入已保存');
    pollLive();
  } catch (e) { hMsg('保存失败：' + msgOf(e), 'bad'); }
  finally { btn.disabled = false; }
}
function renderConnBadge(mode) {
  const b = $('#connTxt'), btn = $('#connBtn'), src = $('#srcTxt');
  const remote = mode === 'remote';
  CUR_MODE = remote ? 'remote' : 'local'; /* 远程只读：不外发通知、设置里不显示通知区块 */
  try { localStorage.setItem('fl.remote', remote ? '1' : '0'); } catch (_) {} /* 灵动岛据此决定要不要扫卡死雷达（远程只读不扫） */
  if (b) b.textContent = remote ? '远程' : '本地';
  if (btn) {
    btn.classList.toggle('remote', remote);
    btn.title = (remote ? '设置 · 当前：远程 Hermes（HTTP API）' : '设置 · 当前：本地 Hermes（只读直读）') + ' · Harness 接入（Codex / DeepSeek）';
  }
  if (src) src.textContent = remote ? '远程 API · 只读' : '本地 · 可操作';
  const qb = $('#advancedQueryBtn'); if (qb) { qb.hidden = remote; if (!remote && !qb.title.includes('只读查询台')) qb.title = '打开只读查询台（弹窗）'; }
  const at = $('#stabAdvanced'); if (at) at.hidden = remote;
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
    : (!DET.detached && saved.board && boards.some(b => b.slug === saved.board)) ? saved.board
    : (boards.some(b => b.slug === 'dev') ? 'dev' : boards[0].slug);
  st.board = board;
  try { projects = await invoke('list_projects', { board }); } catch (e) { projects = []; }
  const startTimers = () => {
    if (!first) return;
    setInterval(tick, 1000); /* 本地时钟（执行中耗时 / 同步字样）不受刷新频率影响 */
    /* 自动刷新由统一调度器 poller 驱动（boot 里按 st.pollMs 起）；暂停时不自动拉，首帧确认也跳过 */
    if (st.pollMs > 0) setTimeout(() => poll(false), 600);
  };
  if (!projects.length) {
    st.project = null;
    closeMenu(); closeDrawer();
    showEmptyBoard(board);
    startTimers();
    return true;
  }
  // 独立窗口：项目只认查询串里的 id，空了就落到该看板第一个项目（不沿用主窗口的 fl.v1）
  const wantProject = st.project || (DET.detached ? '' : saved.project);
  st.project = projects.some(p => p.id === wantProject) ? wantProject : projects[0].id;
  await loadFlow(true);
  startTimers();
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

/* ---------- 外壳路由：侧栏 6+1 页面（阶段 1，纯信息架构，无新增写操作） ---------- */
const BASE_PANES = { command: 'pageCommand', tasks: 'pageTasks', inbox: 'pageInbox' };

function syncSidebarState() {
  const collapsed = document.body.classList.contains('sb-collapsed');
  const t = $('#sbToggle'); if (t) { t.title = collapsed ? '展开侧栏' : '收起侧栏'; t.setAttribute('aria-label', collapsed ? '展开侧栏' : '收起侧栏'); t.setAttribute('aria-expanded', collapsed ? 'false' : 'true'); }
}

function applySidebar(collapsed, persist) {
  document.body.classList.toggle('sb-collapsed', !!collapsed);
  if (persist !== false && !DET.detached) { try { localStorage.setItem('fl.sidebar', collapsed ? '1' : '0'); } catch (_) {} }
  syncSidebarState();
  requestAnimationFrame(() => {
    if (currentPage === 'tasks') { if (D) { applyView(); if (L && L.w) relayout(true); } }
    else if (currentPage === 'agents' && AG.open) scheduleAgentLinks();
  });
}

function initSidebar() {
  let saved = null;
  try { saved = localStorage.getItem('fl.sidebar'); } catch (_) {}
  applySidebar(initialSidebarCollapsed(saved, window.innerWidth), false);
}

function showPage(page, opts = {}) {
  page = normalizePage(page, { detached: DET.detached });
  const prev = currentPage;
  if (page !== prev && ['command', 'tasks', 'inbox'].includes(prev)) returnPage = prev;
  currentPage = page;
  /* 离开的页面收起浮层 / 定时器（不动画，不递归） */
  if (page !== 'agents') closeAgentsCore();
  if (page !== 'insights') { const m = $('#insightMask'); if (m) m.hidden = true; }
  if (page !== 'activity') { const m = $('#alertMask'); if (m) m.hidden = true; }
  if (page !== 'settings') { const m = $('#connMask'); if (m) m.hidden = true; }
  for (const [id, paneId] of Object.entries(BASE_PANES)) {
    const el = $('#' + paneId);
    if (el) el.hidden = page !== id;
  }
  document.body.dataset.page = page;
  if (!DET.detached && !opts.skipPersist) { try { localStorage.setItem('fl.page', page); } catch (_) {} }
  $$('#sidebar .navitem').forEach(b => {
    const on = b.dataset.page === page;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  const pname = D && D.project && D.project.name ? D.project.name : '';
  document.title = DET.detached ? detachedTitle(D && D.board, pname) : pageTitle(page, pname);
  if (page === 'command') renderCommandCenter();
  else if (page === 'inbox') renderInbox();
  else if (page === 'tasks') {
    requestAnimationFrame(() => {
      if (currentPage !== 'tasks') return;
      if (D) { applyView(); if (L && L.w) relayout(true); }
    });
  }
  updateShellBadges();
}

function navigate(page, opts = {}) {
  page = normalizePage(page, { detached: DET.detached });
  if (page === 'tasks') {
    showPage('tasks', opts);
    if (st.pollMs > 0) { poll(true); pollLive(); }
  } else if (page === 'command') {
    /* 每次导航到指挥中心都回到「当前项目」范围；只有显式 scope=portfolio 才进项目总览 */
    cmdScope = opts.scope === 'portfolio' ? 'portfolio' : 'project';
    showPage('command', opts);
    if (st.pollMs > 0) { poll(true); pollLive(); }
  } else if (page === 'inbox') {
    IB.scope = opts.scope === 'project' ? 'project' : 'all';
    showPage('inbox', opts);
    loadInbox(false, { silent: true });
  } else if (page === 'agents') {
    openAgents(opts.tab || 'arch');
  } else if (page === 'insights') {
    openInsights(opts.tab || 'health');
  } else if (page === 'activity') {
    openAlerts();
  } else if (page === 'settings') {
    openConn(opts.tab);
  }
}

/* 从壳内页面返回上一页面（关闭按钮 / Esc） */
function backFromPage(page) {
  const to = normalizePage(returnPage && returnPage !== page ? returnPage : 'tasks', { detached: DET.detached });
  showPage(to);
  if (to === 'tasks') requestAnimationFrame(() => { if (D && L && L.w) relayout(true); });
  return to;
}

/* 通知图标 / 角标同步：待我处理 = 待审 + 阻塞（含僵尸运行），动态 = 未读提醒 */
function updateShellBadges() {
  let pending = 0;
  if (D && Array.isArray(D.nodes)) {
    for (const n of D.nodes) {
      if (!n || n.boundary || n.status === 'archived') continue;
      if (n.status === 'review' || n.status === 'blocked' || (n.status === 'running' && n.orphan)) pending++;
    }
  }
  const ib = $('#navInboxBadge');
  if (ib) { ib.textContent = pending > 99 ? '99+' : String(pending); ib.hidden = pending <= 0; }
  const ab = $('#alertCnt');
  if (ab) {
    ab.textContent = alertUnread > 99 ? '99+' : String(alertUnread);
    ab.hidden = alertUnread <= 0;
    const btn = $('#alertBtn');
    if (btn) btn.classList.toggle('hasunread', alertUnread > 0);
  }
  const lb = $('#agentLiveCnt');
  if (lb) { const c = liveCounts(LIVE); lb.textContent = String(c.run + c.err); }
}

function renderShellData() {
  updateShellBadges();
  if (currentPage === 'command') renderCommandCenter();
  else if (currentPage === 'inbox') renderInbox();
}

/* 指挥中心（只读）：一屏回答「怎么样 / 谁在跑 / 什么等我处理 / 最近动态」 */
function cmdTile(label, value, small, cls, attrs, dotVar) {
  const a = attrs || '';
  const dot = dotVar ? '<i class="cmd-dot" style="--c:' + dotVar + '"></i>' : '';
  return '<button type="button" class="cmd-tile ' + (cls || '') + (a ? '' : ' static') + '" ' + a + '>' +
    '<label>' + dot + esc(label) + '</label><b>' + esc(value) + '</b><small>' + esc(small || '') + '</small></button>';
}

function cmdKpi(label, value, small, cls, attrs, extra) {
  const a = attrs || '';
  const inner = '<span class="cmd-kpi-l">' + esc(label) + '</span>' +
    '<span class="cmd-kpi-v">' + esc(value) + '</span>' + (extra || '') +
    '<span class="cmd-kpi-s">' + esc(small || '') + '</span>';
  return a
    ? '<button type="button" class="cmd-kpi ' + (cls || '') + '" ' + a + '>' + inner + '</button>'
    : '<div class="cmd-kpi static ' + (cls || '') + '">' + inner + '</div>';
}

function dispatchAdviceHtml(adv) {
  if (!adv) return '';
  const items = (adv.items || []).slice(0, 6);
  if (!items.length) {
    return '<section class="cmd-card cmd-advice"><div class="cmd-card-h"><h3>现在该做什么</h3><em>只读建议</em></div>' +
      '<div class="cmd-empty">当前没有阻塞、待审或就绪任务，队列是干净的</div></section>';
  }
  const rows = items.map((it) => {
    const isIdle = it.kind === 'idle';
    const tag = { blocked: '解阻塞', review: '待审', ready: '可开工', idle: '空闲' }[it.kind] || it.kind;
    const inner = '<span class="adv-pri p-' + esc(it.priority || '') + '">' + esc(it.priority || '') + '</span>' +
      '<span class="adv-tag">' + esc(tag) + '</span>' +
      '<span class="adv-text">' + esc(it.text || '') + '</span>' +
      (it.id ? '<span class="adv-id">' + esc(it.id) + '</span>' : '');
    if (isIdle || !it.id) return '<div class="adv-row static">' + inner + '</div>';
    return '<button type="button" class="adv-row" data-cmd="task" data-id="' + esc(it.id) + '">' + inner + '</button>';
  }).join('');
  return '<section class="cmd-card cmd-advice"><div class="cmd-card-h"><h3>现在该做什么</h3><span><em>阻塞 ' + adv.counts.blocked + ' · 待审 ' + adv.counts.review + ' · 就绪 ' + adv.counts.ready + ' · 空闲 ' + adv.counts.idle + '</em></span></div>' +
    '<div class="cmd-advice-list">' + rows + '</div>' +
    '<div class="cmd-advice-foot">按「阻塞影响面 → 待审 → 就绪」排序；只读建议，不会自动派卡或改状态。</div></section>';
}

function cmdProjectHtml(m, adv) {
  const I = m;
  const evTone = e => e.tone || (e.kind === 'blocked' ? 'bad' : (e.kind === 'done' ? 'ok' : ''));
  const mix = m.statusMix.map(x => '<i style="width:' + x.pct + '%;background:var(--st-' + x.status + ')" title="' + esc(x.label + ' ' + x.count + ' · ' + x.pct + '%') + '"></i>').join('');
  const mixList = m.statusMix.map(x => '<button type="button" data-cmd="status" data-status="' + x.status + '"><i style="--c:var(--st-' + x.status + ')"></i>' + esc(x.label) + ' ' + x.count + '</button>').join('');
  const runRows = m.live.running.slice(0, 5).map(r => {
    const since = r.startedAt ? Math.max(0, Date.now() - r.startedAt) : 0;
    return '<button type="button" class="cmd-run" data-cmd="live" data-task="' + esc(r.taskId || '') + '" title="' + esc((r.profile || '') + ' · ' + (r.detail || '')) + '">' +
      '<i class="cmd-rdot"></i><span class="cmd-rmain"><span class="cmd-rt">' + esc(r.title || r.profile || '会话') + '</span>' +
      '<span class="cmd-rs">' + esc((r.profile || '') + (r.detail ? ' · ' + r.detail : '')) + '</span></span>' +
      '<span class="cmd-rtime" data-live-since="' + (r.startedAt || '') + '">' + (r.startedAt ? fsDur(since) : '') + '</span></button>';
  }).join('');
  const runNodes = m.running.slice(0, 5).map(n => '<button type="button" class="cmd-run" data-cmd="task" data-id="' + esc(n.id) + '"><i class="cmd-rdot"></i>' +
    '<span class="cmd-rmain"><span class="cmd-rt">' + esc(n.title || n.id) + '</span><span class="cmd-rs">' + esc((n.assignee || '未指派') + ' · ' + n.id) + '</span></span>' +
    '<span class="cmd-rtime" data-since="' + (n.startedAt || '') + '">' + (n.elapsedMs != null ? fsDur(n.elapsedMs) : '') + '</span></button>').join('');
  const runHtml = runRows || runNodes || '<div class="cmd-empty">当前没有运行中的会话或任务</div>';
  const pendingHtml = m.pending.slice(0, 5).map(p => {
    const label = p.kind === 'review' ? '待审' : (p.kind === 'zombie' ? '僵尸认领' : '阻塞');
    const age = p.since ? fsDur(Math.max(0, Date.now() - (Number(p.since) > 1e11 ? Number(p.since) : Number(p.since) * 1000))) : '';
    return '<button type="button" class="cmd-pitem" data-cmd="task" data-id="' + esc(p.id) + '"><span class="cmd-pk ' + p.kind + '">' + label + '</span>' +
      '<span class="cmd-pt" title="' + esc(p.title) + '">' + esc(p.id + ' · ' + p.title) + '</span><span class="cmd-pm">' + esc((p.assignee ? p.assignee + ' · ' : '') + age) + '</span></button>';
  }).join('');
  const taskDays = m.daily.map(d => '<div class="cmd-day" title="' + d.label + '：新建 ' + d.created + ' · 完成 ' + d.done + '"><div class="cmd-bars">' +
    '<i class="made" style="height:' + Math.max(2, Math.round(d.created / m.dailyMax * 100)) + '%"></i>' +
    '<i class="fin" style="height:' + Math.max(2, Math.round(d.done / m.dailyMax * 100)) + '%"></i></div><span class="cmd-dl">' + esc(d.label) + '</span></div>').join('');
  const actTab = cmdActivityTab === 'tokens' ? 'tokens' : 'tasks';
  const tokScope = normalizeUsageScope(cmdUsageScope);
  const actKey = usageScopeKey(st.board, st.project, tokScope);
  const tokCached = cmdTokCache.key === actKey;
  const tokSeries = tokenDaySeries(m.daily, tokCached ? cmdTokCache.rows : []);
  const tokLoading = cmdTokLoading === actKey && !tokCached;
  const tokErr = tokCached ? cmdTokCache.err : '';
  const tokMeta = tokCached ? cmdTokCache.meta : null;
  const tokDays = tokSeries.days.map(d => '<div class="cmd-day" title="' + esc(d.label + '：消耗 ' + fmtTokens(d.tokens) + ' tokens（入 ' + fmtTokens(d.input) + ' / 出 ' + fmtTokens(d.output) + '）· 缓存读 ' + fmtTokens(d.cacheRead) + ' · 缓存写 ' + (d.cacheWrite ? fmtTokens(d.cacheWrite) : '未上报')) + '"><div class="cmd-bars">' +
    '<i class="tok" style="height:' + (d.tokens ? Math.max(2, Math.round(d.tokens / tokSeries.max * 100)) : 2) + '%"></i></div><span class="cmd-dl">' + esc(d.label) + '</span></div>').join('');
  const actTabs = '<span class="cmd-tabs">' +
    '<button type="button" class="cmd-atab' + (actTab === 'tasks' ? ' on' : '') + '" data-cmd="cmdtab" data-tab="tasks" aria-pressed="' + (actTab === 'tasks') + '">任务量</button>' +
    '<button type="button" class="cmd-atab' + (actTab === 'tokens' ? ' on' : '') + '" data-cmd="cmdtab" data-tab="tokens" aria-pressed="' + (actTab === 'tokens') + '">消耗 tokens</button></span>';
  const tokScopes = '<span class="cmd-tokscope" role="group" aria-label="用量口径">' + USAGE_SCOPES.map(([id, label]) =>
    '<button type="button" class="cmd-tokscope-btn' + (tokScope === id ? ' on' : '') + '" data-cmd="cmdscope" data-scope="' + id + '" aria-pressed="' + (tokScope === id) + '">' + esc(label) + '</button>').join('') + '</span>';
  const actLegend = actTab === 'tasks'
    ? '<span class="cmd-legend"><span><i style="background:var(--brand-2)"></i>新建</span><span><i style="background:var(--st-done)"></i>完成</span></span>'
    : '<span class="cmd-legend"><span><i style="background:var(--brand)"></i>消耗 tokens（入+出）</span></span>';
  const tokSessions = tokMeta && tokMeta.sessions != null
    ? tokMeta.sessions
    : tokSeries.sessions;
  const tokWrite = cacheWriteText(tokSeries.cacheWrite, tokMeta && tokMeta.cacheWriteReported, fmtTokens);
  const tokScopeNote = usageScopeNote(tokScope, {
    board: st.board || '', project: st.project || '',
    sessionsText: fmtTokens(tokSessions),
    attributed: tokMeta ? tokMeta.attributed : null,
    unattributed: tokMeta ? tokMeta.unattributed : null,
  });
  const tokBody = tokErr
    ? '<div class="cmd-empty">' + esc(usageErrText(tokErr)) + '</div>'
    : (tokLoading
      ? '<div class="cmd-empty">正在统计近 7 天真实用量…</div>'
      : '<div class="cmd-tokbar">' + tokScopes + '<span class="cmd-toknote">' + esc(tokScopeNote) + '</span></div>' +
        '<div class="cmd-days">' + tokDays + '</div>' +
        '<div class="cmd-dayfoot">近 7 天合计 ' + fmtTokens(tokSeries.total) + ' tokens · 缓存读 ' + fmtTokens(tokSeries.cacheRead) + ' · 缓存写 ' + tokWrite + '</div>');
  const events = m.recentEvents.length ? m.recentEvents.map(e => {
    const when = e.ts ? new Date(e.ts).toTimeString().slice(0, 5) : '';
    return '<button type="button" class="cmd-ev" data-tone="' + esc(evTone(e)) + '" data-cmd="' + (e.nodeId ? 'task' : 'page') + '" data-id="' + esc(e.nodeId || '') + '" data-page="activity">' +
      '<i class="cmd-evd"></i><span class="cmd-et">' + esc((e.nodeId ? e.nodeId + ' ' : '') + (e.label || e.kind) + (e.detail ? '：' + e.detail : '')) + '</span><span class="cmd-em">' + esc(when) + '</span></button>';
  }).join('') : '<div class="cmd-empty">当前项目还没有事件</div>';
  const alertsLine = m.alerts.unread ? ' · 未读提醒 ' + m.alerts.unread : '';
  const u = m.usage || {};
  const tokUsed = (u.inputTokens || 0) + (u.outputTokens || 0);
  const tokVal = m.hasUsage ? fmtTokens(tokUsed) : '—';
  const cacheSub = m.hasUsage
    ? '缓存读 ' + fmtTokens(u.cacheReadTokens || 0) + ' · 缓存写 ' + ((u.cacheWriteTokens || 0) > 0 ? fmtTokens(u.cacheWriteTokens) : '未上报')
    : '暂无 usage 数据';
  const done7 = m.daily.reduce((a, x) => a + (x.done || 0), 0);
  const kpis = '<div class="cmd-kpis">' +
    cmdKpi('完成进度', m.pct + '%', m.done + ' / ' + m.total + ' 已完成', 'ok', '',
      '<span class="cmd-kpi-bar"><i style="width:' + Math.max(0, Math.min(100, m.pct)) + '%"></i></span>') +
    cmdKpi('正在运行', String(m.runningCount), m.live.count ? m.live.count + ' 个会话活跃' : '无活跃会话', 'run',
      'data-cmd="status" data-status="running"') +
    cmdKpi('待我处理', String(m.pendingCount), '待审 ' + m.reviewCount + ' · 阻塞 ' + m.blockedCount + (m.alerts.unread ? ' · 未读 ' + m.alerts.unread : ''), 'pend',
      'data-cmd="page" data-page="inbox" data-scope="project"') +
    cmdKpi('近 7 天完成', String(done7), '日均 ' + (done7 / 7).toFixed(1) + ' 个', 'ok',
      'data-cmd="page" data-page="insights" data-tab="trend"') +
    cmdKpi('消耗 tokens', tokVal, cacheSub, 'cost',
      'data-cmd="page" data-page="insights" data-tab="usage"') +
    '</div>';

  return kpis + dispatchAdviceHtml(adv) +
    '<div class="cmd-grid">' +
      '<section class="cmd-card"><div class="cmd-card-h"><h3>当前运行</h3><span><em>' + (m.live.count ? m.live.count + ' 个会话' : m.runningCount + ' 个任务') + '</em> <button class="cmd-link" data-cmd="page" data-page="agents" data-tab="live">全部会话 →</button></span></div>' +
        '<div>' + runHtml + '</div>' +
        (m.live.errors ? '<div class="cmd-empty" style="text-align:left;padding:4px 8px">有 ' + m.live.errors + ' 个报错会话，去「Agent · 会话」查看</div>' : '') +
      '</section>' +
      '<section class="cmd-card"><div class="cmd-card-h"><h3>待我处理</h3><span><em>' + m.pendingCount + ' 项' + alertsLine + '</em> <button class="cmd-link" data-cmd="page" data-page="inbox">收件箱 →</button></span></div>' +
        '<div class="cmd-pending">' + (pendingHtml || '<div class="cmd-empty">现在没有待审或阻塞任务' + (m.alerts.unread ? '；有 ' + m.alerts.unread + ' 条未读动态' : '') + '</div>') + '</div>' +
        '<div class="cmd-qa"><button class="btn" data-cmd="page" data-page="inbox">查看全部 ' + m.pendingCount + ' 项</button>' +
        '<button class="btn" data-cmd="page" data-page="activity">动态' + (m.alerts.unread ? ' (' + m.alerts.unread + ')' : '') + '</button></div>' +
      '</section>' +
    '</div>' +
    '<div class="cmd-grid">' +
      '<section class="cmd-card"><div class="cmd-card-h"><h3>状态分布</h3><em>' + m.total + ' 个任务（不含归档）</em></div>' +
        '<div class="cmd-mixbar" title="任务状态分布">' + (mix || '<i style="width:100%;background:var(--subtle-2)"></i>') + '</div>' +
        '<div class="cmd-mix">' + (mixList || '<span>暂无任务</span>') + '</div>' +
      '</section>' +
      '<section class="cmd-card"><div class="cmd-card-h"><h3>近 7 天活动</h3><span class="cmd-acts">' + actTabs + actLegend + '</span></div>' +
        (actTab === 'tasks' ? '<div class="cmd-days">' + taskDays + '</div>' : tokBody) +
      '</section>' +
    '</div>' +
    '<div class="cmd-grid">' +
      '<section class="cmd-card"><div class="cmd-card-h"><h3>最近动态</h3><button class="cmd-link" data-cmd="page" data-page="activity">全部动态 →</button></div>' +
        '<div class="cmd-events">' + events + '</div>' +
      '</section>' +
      '<section class="cmd-card"><div class="cmd-card-h"><h3>成本与用量</h3><button class="cmd-link" data-cmd="page" data-page="insights">洞察 →</button></div>' +
        '<div class="cmd-tiles" style="grid-template-columns:repeat(2,minmax(0,1fr))">' +
          cmdTile('消耗 tokens', tokVal, m.hasUsage ? cacheSub : '当前数据没有 usage', 'static') +
          cmdTile('平均交付耗时', m.avgDurMs != null ? fsDur(m.avgDurMs) : '—', I.done ? '已完成且含起止时间' : '暂无完成样本', 'static') +
        '</div>' +
        '<div class="cmd-qa"><button class="btn" data-cmd="page" data-page="insights">体检与费用归因</button><button class="btn" data-cmd="newtask">＋ 新建任务</button></div>' +
      '</section>' +
    '</div>';
}

function cmdPortfolioHtml(pf) {
  if (!pf || !pf.items || !pf.items.length) return '<div class="cmd-card"><div class="cmd-empty">这个看板下没有注册项目</div></div>';
  const rows = pf.items.map(it => {
    if (it.error) return '<div class="cmd-port-row" style="cursor:default"><span class="cpn"><b>' + esc((it.project && it.project.name) || '项目') + '</b><span>' + esc((it.project && (it.project.slug || it.project.id)) || '') + '</span></span><span class="cpp" style="color:var(--st-blocked-ink)">读取失败：' + esc(it.error) + '</span></div>';
    const c = it.counts || {};
    const pct = v => it.total ? (v / it.total * 100).toFixed(1) + '%' : '0%';
    const segs = ['done', 'running', 'blocked', 'review', 'ready', 'todo', 'scheduled', 'triage'].filter(k => c[k]).map(k => '<i class="' + k + '" style="width:' + pct(c[k]) + ';background:var(--st-' + k + ')"></i>').join('');
    return '<button type="button" class="cmd-port-row" data-cmd="project" data-id="' + esc(it.project.id) + '"><span class="cpn"><b>' + esc(it.project.name || it.project.slug || it.project.id) + '</b><span>' + esc(it.project.slug || it.project.id) + (it.project.id === st.project ? ' · 当前' : '') + '</span></span>' +
      '<span class="cpb">' + segs + '</span><span class="cpp">' + (c.done || 0) + '/' + it.total + ' · ' + it.pct + '%' + ((c.running ? ' · 跑 ' + c.running : '') + (c.review ? ' · 审 ' + c.review : '') + (c.blocked ? ' · 阻 ' + c.blocked : '')) + '</span></button>';
  }).join('');
  return '<div class="cmd-tiles">' +
    cmdTile('完成进度', pf.pct + '%', pf.done + ' / ' + pf.total + ' 已完成', 'done') +
    cmdTile('执行中', String(pf.running), (pf.failed ? pf.failed + ' 个项目读取失败' : '跨项目当前'), 'run') +
    cmdTile('待审', String(pf.review), '等待验收', 'rev') +
    cmdTile('阻塞', String(pf.blocked), '需要处理', 'blk') +
    '</div><div class="cmd-card"><div class="cmd-card-h"><h3>项目总览</h3><span><em>看板 ' + esc(st.board || '') + ' · ' + pf.items.length + ' 个项目</em> <button class="cmd-link" data-cmd="allboards">所有看板 →</button></span></div>' + rows + '</div>' +
    '<div class="cmd-card"><div class="cmd-card-h"><h3>跨看板</h3><button class="cmd-link" data-cmd="allboards">打开看板总览 →</button></div><div class="cmd-empty" style="text-align:left">看板总览弹窗仍保留（所有看板一屏）；跨项目进度在上方直接展示。</div></div>';
}

function renderCommandCenter(forcePort) {
  const el = $('#pageCommand');
  if (!el) return;
  if (!D) {
    el.innerHTML = '<div class="cmd-wrap"><div class="cmd-hero cmd-head"><div class="cmd-hero-main">' +
      '<h2><span class="pg-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/></svg></span><span>指挥中心</span></h2><div class="cmd-sub"><span>实时监控 · 只读</span><span class="cmd-sep">·</span><span>正在读取看板数据…</span></div></div></div>' +
      '<div class="cmd-card"><div class="cmd-empty">数据加载后这里会显示当前项目的进度、运行中任务、待处理与最近动态。</div></div></div>';
    return;
  }
  const now = Date.now();
  if (cmdScope === 'project') ensureCmdTokens(false);
  const I = computeInsights(D, now);
  const U = aggregateUsage(D.nodes || []);
  const cost = sumCostUsd(D.nodes || []);
  const m = buildDashboard(D, LIVE, ALERTS, now, { avgDurMs: I.avgDur, costUsd: cost.total, hasCost: cost.has, usageTasks: U.total.tasks, usage: U.hasUsage ? U.total : null, unread: alertUnread });
  const header = '<div class="cmd-hero cmd-head">' +
    '<div class="cmd-hero-main">' +
      '<h2><span class="pg-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/></svg></span><span>指挥中心</span></h2>' +
      '<div class="cmd-sub"><span class="cmd-chip">实时监控 · 只读</span><span class="cmd-sep">·</span><span class="cmd-chip">看板 ' + esc(st.board || '') + '</span><span class="cmd-chip">' + esc(m.project || '') + '</span>' +
        '<span>' + esc(m.total + ' 个任务 · 完成 ' + m.pct + '%') + '</span><span class="cmd-sep">·</span>' +
        '<span>刷新间隔 ' + esc(pollLabel(st.pollMs)) + '</span>' +
        (lastSyncAt ? '<span class="cmd-sep">·</span><span>更新于 ' + esc(rel(lastSyncAt)) + '</span>' : '') +
      '</div>' +
    '</div>' +
    '<div class="cmd-actions"><div class="cmd-seg" role="group" aria-label="指挥中心范围">' +
      '<button type="button" class="' + (cmdScope === 'project' ? 'on' : '') + '" data-cmd="scope" data-scope="project">当前项目</button>' +
      '<button type="button" class="' + (cmdScope === 'portfolio' ? 'on' : '') + '" data-cmd="scope" data-scope="portfolio">项目总览</button></div>' +
      '<button class="btn" data-cmd="refresh" title="立即刷新当前看板与活动会话">⟳ 刷新</button>' +
      '<button class="btn primary" data-cmd="newtask">＋ 新建任务</button></div></div>';
  const adv = buildDispatchAdvice(D, LIVE, now);
  let body = '';
  if (cmdScope === 'portfolio') {
    body = '<div id="cmdPortfolio"><div class="cmd-card"><div class="cmd-empty">正在读取本看板所有项目…</div></div></div>';
  } else {
    body = cmdProjectHtml(m, adv);
  }
  el.innerHTML = '<div class="cmd-wrap">' + header + body + '</div>';
  if (cmdScope === 'portfolio') renderCmdPortfolio(forcePort);
}

async function renderCmdPortfolio(force) {
  const box = $('#cmdPortfolio');
  if (!box) return;
  const key = (st.board || '') + '|' + (projects || []).map(p => p.id).join(',');
  if (!force && cmdPortCache.data && cmdPortCache.key === key && Date.now() - cmdPortCache.at < 3000) {
    box.innerHTML = cmdPortfolioHtml(cmdPortCache.data);
    return;
  }
  const seq = ++cmdPortSeq;
  box.innerHTML = '<div class="cmd-card"><div class="cmd-empty">正在读取 ' + (projects || []).length + ' 个项目…</div></div>';
  try {
    const rows = await Promise.all((projects || []).map(async p => {
      try { return { project: p, flow: await invoke('get_flow', { board: st.board, project: p.id }) }; }
      catch (e) { return { project: p, error: msgOf(e) }; }
    }));
    if (seq !== cmdPortSeq) return;
    const pf = portfolioSummary(rows);
    cmdPortCache = { key, data: pf, at: Date.now() };
    const live = $('#cmdPortfolio');
    if (live) live.innerHTML = cmdPortfolioHtml(pf);
  } catch (e) {
    if (seq !== cmdPortSeq) return;
    const live = $('#cmdPortfolio');
    if (live) live.innerHTML = '<div class="cmd-card"><div class="cmd-empty">读取项目总览失败：' + esc(msgOf(e)) + '</div></div>';
  }
}

/* ---------- 待我处理（阶段 2）：跨看板聚合 + 行内写动作 ----------
 * 数据：invoke('inbox_scan')（只读扫全部看板：待审 / 阻塞 / 疑似卡死 / 僵尸认领）。
 * 写动作：通过验收 / 打回 / 评论 / 解阻塞 —— 只在本机模式出现，走 task_action（官方 CLI），
 * 表单 + 二次确认 + 写后回读核验；远程模式退回「当前项目只读预览」。 */
const IB = { data: null, at: 0, err: '', loading: false, kind: 'all', scope: 'all', seq: 0, act: null };
const IB_KINDS = [
  ['all', '全部'], ['review', '待审'], ['blocked', '阻塞'], ['stalled', '疑似卡死'], ['orphan', '僵尸认领']
];
function ibKindLabel(k) {
  return { review: '待审', blocked: '阻塞', stalled: '疑似卡死', orphan: '僵尸认领' }[k] || k || '';
}
/* 能否跨看板扫描 + 写：只有本机 Tauri 模式；远程 / 浏览器预览走只读兜底 */
function inboxLocalAllowed() {
  if (!isTauri) return false;
  if (CUR_MODE === 'remote') return false;
  const cb = $('#connBtn');
  if (cb && cb.classList.contains('remote')) return false;
  return true;
}
async function loadInbox(force, opts) {
  const silent = !!(opts && opts.silent);
  if (!inboxLocalAllowed()) return;
  if (IB.loading && !force) return;
  /* 自动刷新：正在填写验收/打回表单时先不打断；另设 8 秒最小间隔，避免 1.5s 轮询打爆跨看板扫描 */
  if (silent && IB.act && !force) return;
  if (silent && !force && Date.now() - (IB.at || 0) < 8000) return;
  const seq = ++IB.seq;
  IB.loading = true; IB.err = '';
  if (!silent && document.body.dataset.page === 'inbox') renderInbox();
  try {
    const d = await invoke('inbox_scan', {});
    if (seq !== IB.seq) return;
    IB.data = d || { items: [], boards: 0, errors: [], at: 0 };
    IB.at = Date.now();
  } catch (e) {
    if (seq !== IB.seq) return;
    if (!silent) IB.err = msgOf(e);
  } finally {
    if (seq === IB.seq) {
      IB.loading = false;
      if (document.body.dataset.page === 'inbox' && (!IB.act || !silent)) renderInbox();
    }
  }
}
function ibWait(it) {
  const s = Number(it.since) || 0;
  if (!s) return '';
  const ms = Date.now() - (s > 1e11 ? s : s * 1000);
  return ms > 0 ? '已等待 ' + fsDur(ms) : '';
}
function ibItemHtml(it) {
  const w = inboxLocalAllowed();
  const acts = [];
  if (w) {
    if (it.kind === 'review') {
      acts.push('<button type="button" class="ibbtn pri" data-ia="complete" data-id="' + esc(it.id) + '">通过</button>');
      acts.push('<button type="button" class="ibbtn" data-ia="request_changes" data-id="' + esc(it.id) + '">打回</button>');
      acts.push('<button type="button" class="ibbtn" data-ia="reassign" data-id="' + esc(it.id) + '">改派</button>');
      acts.push('<button type="button" class="ibbtn" data-ia="comment" data-id="' + esc(it.id) + '">评论</button>');
    } else if (it.kind === 'blocked') {
      acts.push('<button type="button" class="ibbtn pri" data-ia="unblock" data-id="' + esc(it.id) + '">解阻塞</button>');
      acts.push('<button type="button" class="ibbtn" data-ia="reassign" data-id="' + esc(it.id) + '">改派</button>');
    }
  }
  acts.push('<button type="button" class="ibbtn" data-ia="open" data-id="' + esc(it.id) + '">打开 →</button>');
  const meta = [
    it.board + (it.project_name || it.project ? ' / ' + (it.project_name || it.project) : ''),
    it.assignee ? '负责人 ' + it.assignee : '未分配',
    ibWait(it),
    it.workerPid ? 'pid ' + it.workerPid : ''
  ].filter(Boolean).join(' · ');
  const reason = String(it.reason || '').replace(/\s+/g, ' ').trim();
  return '<div class="inbox-item' + (IB.act && IB.act.id === it.id ? ' on' : '') + '" data-row="' + esc(it.id) + '">' +
    '<span class="ibk ' + esc(it.kind) + '">' + esc(ibKindLabel(it.kind)) + '</span>' +
    '<span class="ibm"><span class="ibt">' + esc(it.title || it.id) + '</span>' +
    '<span class="ibs">' + esc(it.id + ' · ' + meta) + '</span>' +
    (reason ? '<span class="ibr">' + esc(reason) + '</span>' : '') + '</span>' +
    '<span class="ibacts">' + acts.join('') + '</span></div>';
}
function ibActFormHtml() {
  const a = IB.act;
  if (!a || !a.item) return '';
  const lbl = REVIEW_ACTION_LABELS[a.action] || ACTION_LABELS[a.action] || a.action;
  const d = a.draft || {};
  let fields = '';
  if (a.action === 'complete') {
    fields =
      '<label class="ibf"><span>验收结论（可选）</span><input id="ibReason" data-ibf="result" type="text" maxlength="500" placeholder="例如：走查 56/56，只读校验通过" value="' + esc(d.result || '') + '" autocomplete="off"></label>' +
      '<label class="ibf"><span>完成总结（可选）</span><input id="ibSummary" data-ibf="summary" type="text" maxlength="500" placeholder="写进完成记录，一两句人话" value="' + esc(d.summary || '') + '" autocomplete="off"></label>';
  } else if (a.action === 'request_changes') {
    fields = '<label class="ibf"><span>打回原因（必填）</span><textarea id="ibReason" data-ibf="reason" rows="2" maxlength="500" placeholder="例如：缺回归 / 验收点没覆盖">' + esc(d.reason || '') + '</textarea></label>';
  } else if (a.action === 'comment') {
    fields = '<label class="ibf"><span>评论内容（必填）</span><textarea id="ibReason" data-ibf="text" rows="2" maxlength="500" placeholder="例如：看过了，注意边界条件">' + esc(d.text || '') + '</textarea></label>';
  } else if (a.action === 'unblock') {
    fields = '<label class="ibf"><span>解阻塞说明（可选）</span><input id="ibReason" data-ibf="reason" type="text" maxlength="200" placeholder="例如：前置依赖已完成" value="' + esc(d.reason || '') + '" autocomplete="off"></label>';
  } else if (a.action === 'reassign') {
    const opts = assigneeChoices(KNOWN_ASSIGNEES, a.item.assignee || '').map(o =>
      '<option value="' + esc(o.value) + '"' + (String(d.to || '') === o.value ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
    fields = '<label class="ibf"><span>改派给（必选）</span><select id="ibTo" data-ibf="to"><option value="">请选择负责人</option>' + opts + '</select></label>' +
      '<label class="ibf"><span>改派原因（可选）</span><input id="ibReason" data-ibf="reason" type="text" maxlength="200" placeholder="例如：换更有空的负责人跟进" value="' + esc(d.reason || '') + '" autocomplete="off"></label>';
  }
  const res = a.result;
  const line = res
    ? '<div class="ibres ' + (res.ok ? 'ok' : 'warn') + '">' + esc(res.text) + '</div>'
    : (a.err ? '<div class="ibres bad">' + esc(a.err) + '</div>' : '');
  const btns = res
    ? '<button type="button" class="btn" data-act="close">关闭</button>'
    : '<button type="button" class="btn pri" data-act="confirm"' + (a.busy ? ' disabled' : '') + '>' + (a.busy ? '执行中…' : '确认执行') + '</button>' +
      '<button type="button" class="btn" data-act="cancel"' + (a.busy ? ' disabled' : '') + '>取消</button>';
  return '<div class="inbox-act" id="inboxAct">' +
    '<div class="ibah"><b>' + esc(lbl) + '</b><span class="ibaid">' + esc(a.item.id) + '</span><span class="ibat">' + esc(a.item.title || '') + '</span></div>' +
    '<div class="ibah2">只在本机走 Hermes 官方 CLI（kanban ' + esc(a.action === 'request_changes' ? 'reopen-review' : a.action) + '），执行前二次确认、执行后回读状态核验。</div>' +
    fields + line +
    '<div class="ibab">' + btns + '</div></div>';
}
function ibScopedItems() {
  const items = (IB.data && IB.data.items) || [];
  if (IB.scope !== 'project') return items;
  const pid = st.project || '';
  return items.filter(i => i.board === st.board && (pid ? (i.project || '') === pid : !i.project));
}
function ibFiltered() {
  const items = ibScopedItems();
  return IB.kind === 'all' ? items : items.filter(i => i.kind === IB.kind);
}
function renderInboxLocal() {
  const el = $('#pageInbox');
  if (!IB.data && !IB.err && !IB.loading) loadInbox();
  const all = ibScopedItems();
  const counts = { all: all.length, review: 0, blocked: 0, stalled: 0, orphan: 0 };
  for (const it of all) counts[it.kind] = (counts[it.kind] || 0) + 1;
  const shown = ibFiltered();
  const scopeChips = '<span class="ibscope">' +
    '<button type="button" class="ibtab' + (IB.scope === 'project' ? ' scope-on' : '') + '" data-ibscope="project" title="只看当前看板当前项目">当前项目</button>' +
    '<button type="button" class="ibtab' + (IB.scope !== 'project' ? ' scope-on' : '') + '" data-ibscope="all" title="扫描全部看板">全部看板</button></span>';
  const chips = '<div class="ibtabs">' + scopeChips + IB_KINDS.map(([k, label]) =>
    '<button type="button" class="ibtab' + (IB.kind === k ? ' on' : '') + '" data-kk="' + k + '">' + label + '<em>' + (counts[k] || 0) + '</em></button>').join('') +
    '<button type="button" class="ibtab refresh" data-act="refresh" title="重新扫描（只读）">' + (IB.loading ? '扫描中…' : '刷新') + '</button></div>';
  let body;
  if (IB.err) body = '<div class="cmd-card"><div class="cmd-empty">扫描失败：' + esc(IB.err) + '</div></div>';
  else if (!IB.data) body = '<div class="inbox-note">正在扫描看板…</div>';
  else if (!shown.length) body = '<div class="cmd-card"><div class="cmd-empty">' + (IB.kind === 'all' ? (IB.scope === 'project' ? '当前项目没有待审、阻塞或卡死的任务' : '现在没有待审、阻塞或卡死的任务') : '这一类现在是空的') + '</div></div>';
  else body = shown.map(ibItemHtml).join('');
  const errs = (IB.data && IB.data.errors && IB.data.errors.length)
    ? '<div class="inbox-note">有 ' + IB.data.errors.length + ' 个来源读取失败：' + esc(IB.data.errors.join('；')) + '</div>' : '';
  const scopeNote = IB.scope === 'project'
    ? '当前项目（' + esc(st.board || '') + (st.project ? ' / ' + esc(st.project) : '') + '）· 1 个看板扫描：待审 ' + counts.review + ' · 阻塞 ' + counts.blocked +
      ' · 疑似卡死 ' + counts.stalled + ' · 僵尸认领 ' + counts.orphan
    : '跨 ' + ((IB.data && IB.data.boards) || 0) + ' 个看板扫描：待审 ' + counts.review + ' · 阻塞 ' + counts.blocked +
      ' · 疑似卡死 ' + counts.stalled + ' · 僵尸认领 ' + counts.orphan + '（不含「偏慢」提示）';
  const autoNote = IB.act ? '填写中暂缓自动刷新' : (isPollPaused(st.pollMs) ? '刷新已暂停' : '自动刷新 ' + pollLabel(st.pollMs));
  const summary = scopeNote +
    (IB.at ? ' · 扫描于 ' + rel(IB.at) : '') + ' · ' + autoNote + ' · 写动作走官方 CLI（仅本机）';
  el.innerHTML = '<div class="inbox-wrap">' +
    '<div class="pg-head"><div class="pg-head-in"><div><h2 class="pg-title"><span class="pg-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13.5h4.2l1.4 2.8h4.8l1.4-2.8H20"/><path d="M5.6 5.5h12.8L20 13.5v4.2a1.3 1.3 0 0 1-1.3 1.3H5.3A1.3 1.3 0 0 1 4 17.7v-4.2z"/></svg></span><span>待我处理</span></h2>' +
    '<div class="inbox-note pg-sub">' + summary + '</div></div></div></div>' +
    '<div class="pg-tabbar ibtabbar">' + chips + '</div>' +
    '<div class="pg-body inbox-body">' +
    '<div class="inbox-note">写动作（通过验收 / 打回 / 改派 / 评论 / 解阻塞）只在本机模式出现，走官方 CLI 并回读核验；跨看板打开任务会切到对应看板。</div>' +
    (IB.act ? ibActFormHtml() : '') +
    '<div class="inbox-list">' + body + '</div>' + errs + '</div></div>';
}

/* 待我处理：远程 / 浏览器预览的只读兜底（当前项目待审 / 阻塞），写操作不出现 */
function renderInbox() {
  const el = $('#pageInbox');
  if (!el) return;
  if (inboxLocalAllowed()) { renderInboxLocal(); return; }
  if (!D) {
    el.innerHTML = '<div class="inbox-wrap"><div class="pg-head"><div class="pg-head-in"><div><h2 class="pg-title"><span class="pg-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13.5h4.2l1.4 2.8h4.8l1.4-2.8H20"/><path d="M5.6 5.5h12.8L20 13.5v4.2a1.3 1.3 0 0 1-1.3 1.3H5.3A1.3 1.3 0 0 1 4 17.7v-4.2z"/></svg></span><span>待我处理</span></h2>' +
      '<div class="inbox-note pg-sub">正在读取看板数据…</div></div></div></div></div>';
    return;
  }
  const m = buildDashboard(D, LIVE, ALERTS, Date.now(), { unread: alertUnread });
  const items = m.pending.map(p => {
    const label = p.kind === 'review' ? '待审' : (p.kind === 'zombie' ? '僵尸认领' : '阻塞');
    const age = p.since ? fsDur(Math.max(0, Date.now() - (Number(p.since) > 1e11 ? Number(p.since) : Number(p.since) * 1000))) : '';
    return '<button type="button" class="inbox-item" data-inbox="' + esc(p.id) + '"><span class="ibk ' + p.kind + '">' + label + '</span>' +
      '<span class="ibm"><span class="ibt">' + esc(p.title || p.id) + '</span><span class="ibs">' + esc(p.id + (p.assignee ? ' · 负责人 ' + p.assignee : '') + (age ? ' · 已等待 ' + age : '')) + '</span></span>' +
      '<span class="ibact">查看任务 →</span></button>';
  }).join('');
  el.innerHTML = '<div class="inbox-wrap">' +
    '<div class="pg-head"><div class="pg-head-in"><div><h2 class="pg-title"><span class="pg-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13.5h4.2l1.4 2.8h4.8l1.4-2.8H20"/><path d="M5.6 5.5h12.8L20 13.5v4.2a1.3 1.3 0 0 1-1.3 1.3H5.3A1.3 1.3 0 0 1 4 17.7v-4.2z"/></svg></span><span>待我处理</span></h2>' +
    '<div class="inbox-note pg-sub">当前项目 ' + m.pendingCount + ' 项需要关注（待审 ' + m.reviewCount + ' · 阻塞/僵尸 ' + m.blockedCount + '）' + (m.alerts.unread ? ' · 未读动态 ' + m.alerts.unread : '') + '</div></div></div></div>' +
    '<div class="pg-body inbox-body">' +
    '<div class="inbox-note">跨看板聚合与写动作（通过验收 / 打回 / 评论 / 解阻塞）仅本机模式可用；当前为只读预览。</div>' +
    '<div class="inbox-list">' + (items || '<div class="cmd-card"><div class="cmd-empty">当前项目现在没有待审或阻塞任务</div></div>') + '</div>' +
    (m.alerts.unread ? '<div class="cmd-card"><div class="cmd-card-h"><h3>未读动态</h3><button class="cmd-link" data-inbox="__activity">查看动态 →</button></div><div class="cmd-empty" style="text-align:left">有 ' + m.alerts.unread + ' 条未读提醒，动态页查看历史与规则。</div></div>' : '') +
    '</div></div>';
}

function cmdClick(e) {
  const t = e.target.closest('[data-cmd]');
  if (!t) return;
  const cmd = t.dataset.cmd;
  if (cmd === 'scope') {
    cmdScope = t.dataset.scope === 'portfolio' ? 'portfolio' : 'project';
    renderCommandCenter();
    return;
  }
  if (cmd === 'cmdtab') {
    cmdActivityTab = t.dataset.tab === 'tokens' ? 'tokens' : 'tasks';
    if (cmdActivityTab === 'tokens') ensureCmdTokens(false);
    renderCommandCenter();
    return;
  }
  if (cmd === 'cmdscope') {
    const sc = normalizeUsageScope(t.dataset.scope);
    if (sc !== cmdUsageScope) {
      cmdUsageScope = sc;
      try { localStorage.setItem('fl.usageScope', sc); } catch (_) {}
      cmdTokCache.at = 0;
      if (cmdActivityTab === 'tokens') ensureCmdTokens(true);
      renderCommandCenter();
    }
    return;
  }
  if (cmd === 'page') {
    const p = t.dataset.page;
    navigate(p, { tab: t.dataset.tab || undefined, scope: t.dataset.scope || undefined });
    return;
  }
  if (cmd === 'task') { navigateToTask(t.dataset.id); return; }
  if (cmd === 'status') {
    const s = t.dataset.status;
    if (!s) return;
    const all = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done'];
    st.hidden = new Set(all.filter(k => k !== s));
    st.hidden.add('archived');
    saveState();
    navigate('tasks');
    if (D) { buildChips(); relayout(true); }
    toast('已按状态筛选：' + (DASH_LABELS[s] || s));
    return;
  }
  if (cmd === 'live') {
    const id = t.dataset.task || '';
    if (id) openLiveTask(id);
    else navigate('agents', { tab: 'live' });
    return;
  }
  if (cmd === 'project') {
    const id = t.dataset.id || '';
    if (!id) return;
    cmdScope = 'project';
    if (id !== st.project) switchProject(id).then(() => { if (currentPage === 'command') renderCommandCenter(); });
    else { showPage('command'); }
    return;
  }
  if (cmd === 'allboards') { openAllBoards(); return; }
  if (cmd === 'refresh') { refreshNow(); if (cmdScope === 'portfolio') renderCmdPortfolio(true); return; }
  if (cmd === 'newtask') { openNewTask(); return; }
}

/* 待我处理：点击分派（本机模式：筛选 / 行内动作 / 确认面板 / 刷新；只读兜底沿用旧行为） */
function inboxClick(e) {
  if (!inboxLocalAllowed()) {
    const t0 = e.target.closest('[data-inbox]');
    if (!t0) return;
    if (t0.dataset.inbox === '__activity') { navigate('activity'); return; }
    navigateToTask(t0.dataset.inbox);
    return;
  }
  const sc = e.target.closest('[data-ibscope]');
  if (sc) { IB.scope = sc.dataset.ibscope === 'project' ? 'project' : 'all'; renderInbox(); return; }
  const tab = e.target.closest('[data-kk]');
  if (tab) { IB.kind = tab.dataset.kk; renderInbox(); return; }
  const act = e.target.closest('[data-act]');
  if (act) {
    const a = act.dataset.act;
    if (a === 'refresh') { loadInbox(true); return; }
    if (a === 'cancel' || a === 'close') { if (IB.act && !IB.act.busy) { IB.act = null; renderInbox(); } return; }
    if (a === 'confirm') { runInboxAct(); return; }
  }
  const btn = e.target.closest('[data-ia]');
  if (btn) {
    const it = ibFind(btn.dataset.id);
    if (!it) return;
    if (btn.dataset.ia === 'open') { openInboxItem(it); return; }
    IB.act = { id: it.id, item: it, action: btn.dataset.ia, draft: {}, busy: false, err: '', result: null };
    renderInbox();
    const f = $('#ibReason'); if (f) f.focus();
    return;
  }
  const row = e.target.closest('[data-row]');
  if (row) {
    const it = ibFind(row.dataset.row);
    if (it) openInboxItem(it);
  }
}
function ibFind(id) {
  return ((IB.data && IB.data.items) || []).find(i => i.id === id) || null;
}
/* 收件箱输入绑定（在确认面板里改字）：只更新草稿，不整页重画，避免丢焦点 */
function inboxInput(e) {
  const f = e.target.closest('[data-ibf]');
  if (!f || !IB.act) return;
  IB.act.draft = IB.act.draft || {};
  IB.act.draft[f.dataset.ibf] = f.value;
  if (IB.act.err) { IB.act.err = ''; const er = $('#inboxAct .ibres.bad'); if (er) er.remove(); }
}
/* 跨看板/跨项目打开任务：切过去、等流程读回，再定位节点 */
async function openInboxItem(it) {
  if (!it) return;
  try {
    if (it.board && it.board !== st.board) await switchBoard(it.board);
    if (it.project && it.project !== st.project) await switchProject(it.project);
    navigate('tasks');
    if (D && NM.has(it.id)) { navigateToTask(it.id); return; }
    await loadFlow(true);
    if (NM.has(it.id)) navigateToTask(it.id);
    else toast('任务 ' + it.id + ' 不在当前流程快照里（可能属于其它项目）');
  } catch (e) {
    toast('打开失败：' + msgOf(e));
  }
}
/* 执行收件箱行内写动作：校验 → task_action（官方 CLI）→ 回读 get_flow 核验 → 刷新扫描与当前流程 */
async function runInboxAct() {
  const a = IB.act;
  if (!a || a.busy) return;
  if (!inboxLocalAllowed()) { a.err = '远程模式下只读：写动作只在本机模式可用'; renderInbox(); return; }
  const v = buildActionPayload(a.action, a.draft || {});
  if (!v.ok) { a.err = v.error || '填写有误'; renderInbox(); return; }
  a.busy = true; a.err = ''; renderInbox();
  let out = '';
  try {
    out = await invoke('task_action', { board: a.item.board, taskId: a.item.id, action: a.action, payload: v.payload || {} });
  } catch (e) {
    a.busy = false; a.err = msgOf(e); renderInbox(); return;
  }
  let status = '', readErr = '', gotAssignee = '', readOk = false;
  try {
    const d = await invoke('get_flow', { board: a.item.board, project: a.item.project || st.project });
    const n = (d.nodes || []).find(x => x.id === a.item.id);
    status = n ? n.status : '';
    gotAssignee = n ? String(n.assignee || '') : '';
    readOk = true;
  } catch (e) { readErr = msgOf(e); }
  let ver = verifyAfter(a.action, status);
  if (a.action === 'reassign' && readOk) {
    const want = v.payload && v.payload.to ? String(v.payload.to) : '';
    if (want) {
      const exp = want === 'none' ? '' : want;
      ver = { ok: gotAssignee === exp, expect: exp ? '负责人 ' + exp : '未指派' };
    }
  }
  let text = actionDoneText(a.action, out);
  let ok = true;
  if (readErr) { text += '；回读核验失败：' + readErr; ok = false; }
  else if (ver.ok === false) { text += '；⚠ 回读状态是「' + (STATUS_TEXT_SHORT[status] || status || '读不到') + '」，期望 ' + ver.expect; ok = false; }
  else if (ver.ok === true) { text += '；已核验：状态 → ' + (STATUS_TEXT_SHORT[status] || status); }
  a.busy = false; a.result = { ok, text };
  toast(text);
  if (st.board === a.item.board && (a.item.project || '') === (st.project || '')) { try { await poll(true); } catch (e) { /* 轮询失败不影响写结果 */ } }
  await loadInbox(true);
  renderInbox();
}

/* 从任意页面跳到任务页并定位节点：先切页、收起其他页面，等画布铺开后再定位 */
function gotoTaskNode(id) {
  if (!id) return;
  if (currentPage !== 'tasks') navigate('tasks');
  closeInsights(false);
  closeAlerts(false);
  const go = () => { if (NM.has(id)) { jumpToNode(id); const el = els.get(id); if (el && el.focus) el.focus({ preventScroll: true }); } };
  requestAnimationFrame(() => requestAnimationFrame(go));
}

function navigateToTask(id) {
  if (!id) return;
  if (!D || !NM.has(id)) { toast('任务 ' + id + ' 不在当前项目，先切到对应项目'); return; }
  navigate('tasks');
  if (st.watchOnly && !isWatched(st.board, st.project, id)) {
    st.watchOnly = false; updateWatchBtn();
    buildNodes(); relayout(true);
  }
  if (st.hidden.has(NM.get(id).status)) { st.hidden.delete(NM.get(id).status); buildChips(); relayout(false); }
  requestAnimationFrame(() => { if (NM.has(id)) jumpToNode(id); });
}

/* ---------- boot ---------- */
async function boot() {
  if (isTauri) document.body.classList.add('tauri');
  if (isTauri && IS_MAC) document.body.classList.add('mac');
  const saved = loadState();
  setTheme(saved.theme === 'dark' ? 'dark' : 'light');
  if (Array.isArray(saved.hidden)) st.hidden = new Set(saved.hidden);
  if (typeof saved.collapseDone === 'boolean') st.collapseDone = saved.collapseDone;
  st.filter = normalizeFilter(saved.filter); // 旧 fl.v1 没有 filter 字段 → 全部
  if (DET.detached) {
    // 独立窗口：看板/项目来自 URL 查询串（Rust 建窗时拼好），不读 fl.v1 里的当前选择
    st.board = DET.board || null;
    st.project = DET.project || null;
    document.body.classList.add('detached');
  }
  st.mode = (!DET.detached && localStorage.getItem('fl.mode') === 'island') ? 'island' : 'window';
  st.layout = normalizeLayoutMode(localStorage.getItem('fl.layout'));
  st.crit = localStorage.getItem('fl.crit') !== '0';
  st.pollMs = normalizePollMs(localStorage.getItem(POLL_KEY)); /* 非法 / 未设置 → 默认 1.5s */
  const liveWant = localStorage.getItem('fl.liveOn') !== '0';
  bind();
  bindReplayUi();
  bindQueryUi();
  initSidebar();
  showPage('command', { skipPersist: true });
  applyCritChip();
  updateFilterUi();
  UI = applyUiPrefs(UI);
  const savedView = localStorage.getItem('fl.view');
  st.view = (savedView === 'timeline' || savedView === 'table') ? savedView : (savedView === 'flow' ? 'flow' : UI.defaultView);
  applyViewMode();
  if (st.view === 'timeline') renderTimeline();
  if (st.view === 'table') renderTableView();
  renderLive();
  toggleLive(liveWant);
  startConstellation(document.querySelector('.stage'));
  mountPageBackdrop();
  bindPitfallUi();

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
      if (DET.detached) return; // 独立窗口不跟随灵动岛形态（只读常驻窗口）
      st.mode = e.newValue === 'island' ? 'island' : 'window';
      if (st.mode === 'window') pollLive();
    } else if (e.key === 'fl.v1') {
      try {
        const s = JSON.parse(e.newValue || '{}');
        if (s.theme && s.theme !== st.theme) setTheme(s.theme);
      } catch (x) { /* ignore */ }
    } else if (e.key === 'fl.layout') {
      const m = normalizeLayoutMode(e.newValue);
      if (m !== st.layout) { st.layout = m; applyLayoutLabel(); if (D) relayout(true); }
    } else if (e.key === 'fl.crit') {
      const on = e.newValue !== '0';
      if (on !== st.crit) { st.crit = on; applyCritChip(); applyCrit(); }
    } else if (e.key === POLL_KEY) {
      /* 其它窗口（主窗 / 独立窗）改了刷新频率：跟着改并重排定时器，恢复时也刷一次 */
      const ms = normalizePollMs(e.newValue);
      if (ms !== st.pollMs) setPollMs(ms, { persist: false, refresh: ms > 0 });
    } else if (e.key === BRIEF_KEY) {
      /* 其它窗口改了简报设置：跟着更新（配置只在内存缓存，定时判断立刻生效） */
      BRIEF = parseBrief(e.newValue);
      if (!$('#paneBrief').hidden) fillBriefForm(BRIEF);
    } else if (e.key === BRIEF_LAST_KEY) {
      BRIEF_LAST = parseBriefLast(e.newValue);
      renderBriefLast();
    } else if (e.key === BRIEF_HIST_KEY) {
      BRIEF_HIST = parseBriefHist(e.newValue);
      renderBriefHist();
    }
  });
  if (window.__HF_DEBUG) window.__liveDebug = { pad: livePad, selected: () => st.selected, live: () => LIVE, mode: () => st.mode };
  applyPollUi();
  poller.configure(st.pollMs, { refresh: false }); /* 统一调度器接管 flow 轮询 + 活动会话；0 = 暂停不排定时器 */
  setTimeout(pollLive, 300);
  if (st.mode === 'island') invoke('set_mode', { mode: 'island' }).catch(() => { st.mode = 'window'; });

  if (!isTauri) {
    showFatal('这个页面要跑在 FlowLens 桌面应用里（Tauri 运行时不可用）。');
    return;
  }
  await loadNotifyCfg(); /* 通知配置（本机 settings.json）就位后再起轮询，避免首轮告警漏推 / 误推 */
  await initData(true);
  /* 阶段 1：默认落地指挥中心；记住上次页面；独立窗口固定落任务页 */
  const bootPage = normalizePage(DET.detached ? 'tasks' : (localStorage.getItem('fl.page') || 'command'), { detached: DET.detached });
  if (bootPage === 'command') showPage('command');
  else navigate(bootPage);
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
function exportStamp(d) {
  const p2 = x => String(x).padStart(2, '0');
  return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes());
}
function exportFileName(ext, d) {
  const safe = s => String(s || '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'flow';
  return 'FlowLens_' + safe((D.project && D.project.name) || st.project) + '_' + exportStamp(d) + '.' + ext;
}
// 当前可见视图（含折叠聚合）的节点/边/标签/耗时/执行流，PNG 与 SVG 共用。
function collectVisibleExport() {
  if (!D || !L || !L.w) return null;
  const vis = (L.vis || D.nodes).filter(n => L.pos[n.id]);
  if (!vis.length) return null;
  const ids = new Set(vis.map(n => n.id));
  const es = (L.visEdges || D.edges).filter(e => ids.has(e.source) && ids.has(e.target));
  const labels = {};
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
  return { vis, es, labels };
}
function exportPngInner() {
  const cur = collectVisibleExport();
  if (!cur) { toast(D && L && L.w ? '当前没有可导出的节点' : '还没有可导出的流程图'); return; }
  const d = new Date();
  exportDiagram({
    W: L.w, H: L.h, pos: L.pos, mode: L.mode, nodes: cur.vis, edges: cur.es, labels: cur.labels,
    board: D.board || st.board || '', project: (D.project && D.project.name) || st.project || '',
    exportedAt: d.toLocaleString('zh-CN', { hour12: false }),
    fileName: exportFileName('png', d), invoke: isTauri ? invoke : null, toast: toast
  }).catch(e => toast('导出失败：' + msgOf(e)));
}
function exportSvgDiagram() {
  try {
    const cur = collectVisibleExport();
    if (!cur) { toast(D && L && L.w ? '当前没有可导出的节点' : '还没有可导出的流程图'); return; }
    const d = new Date();
    exportSvg({
      W: L.w, H: L.h, pos: L.pos, mode: L.mode, nodes: cur.vis, edges: cur.es, labels: cur.labels,
      board: D.board || st.board || '', project: (D.project && D.project.name) || st.project || '',
      exportedAt: d.toLocaleString('zh-CN', { hour12: false }),
      fileName: exportFileName('svg', d), invoke: isTauri ? invoke : null, toast: toast
    }).catch(e => toast('导出失败：' + msgOf(e)));
  } catch (e) { toast('导出失败：' + msgOf(e)); }
}
function exportMarkdownReport() {
  try {
    if (!D || !D.nodes || !D.nodes.length) { toast('还没有可导出的任务'); return; }
    const labels = {};
    for (const n of D.nodes) labels[n.id] = statusLabel(n);
    const d = new Date();
    exportMarkdown({
      board: D.board || st.board || '', project: (D.project && D.project.name) || st.project || '',
      exportedAt: d.toLocaleString('zh-CN', { hour12: false }),
      nodes: D.nodes, edges: D.edges || [], labels: labels, now: d.getTime(),
      fileName: exportFileName('md', d), invoke: isTauri ? invoke : null, toast: toast
    }).catch(e => toast('导出失败：' + msgOf(e)));
  } catch (e) { toast('导出失败：' + msgOf(e)); }
}
function exportMermaidDiagram() {
  try {
    if (!D || !D.nodes || !D.nodes.length) { toast('还没有可导出的任务'); return; }
    const labels = {};
    for (const n of D.nodes) labels[n.id] = statusLabel(n);
    const d = new Date();
    exportMermaid({
      board: D.board || st.board || '', project: (D.project && D.project.name) || st.project || '',
      nodes: D.nodes, edges: D.edges || [], labels, exportedAt: d.toLocaleString('zh-CN', { hour12: false }),
      fileName: exportFileName('mmd', d), invoke: isTauri ? invoke : null, toast: toast
    }).catch(e => toast('导出失败：' + msgOf(e)));
  } catch (e) { toast('导出失败：' + msgOf(e)); }
}
function exportCsvTable() {
  try {
    if (!D || !D.nodes || !D.nodes.length) { toast('还没有可导出的任务'); return; }
    const labels = {};
    for (const n of D.nodes) labels[n.id] = statusLabel(n);
    const d = new Date();
    exportCsv({
      board: D.board || st.board || '', project: (D.project && D.project.name) || st.project || '',
      nodes: D.nodes, edges: D.edges || [], labels, exportedAt: d.toLocaleString('zh-CN', { hour12: false }),
      fileName: exportFileName('csv', d), invoke: isTauri ? invoke : null, toast: toast
    }).catch(e => toast('导出失败：' + msgOf(e)));
  } catch (e) { toast('导出失败：' + msgOf(e)); }
}
/* 单文件 HTML 项目报告：概览 + 体检摘要 + 任务清单 + 内联流程图，纯本地生成文本，远程模式同样可用 */
function exportHtmlReport() {
  try {
    if (!D || !D.nodes || !D.nodes.length) { toast('还没有可导出的任务'); return; }
    const labels = {};
    for (const n of D.nodes) labels[n.id] = statusLabel(n);
    const d = new Date();
    const nowMs = d.getTime();
    const cur = collectVisibleExport();
    const diagram = cur && L && L.w
      ? { W: L.w, H: L.h, pos: L.pos, mode: L.mode, nodes: cur.vis, edges: cur.es, labels: cur.labels }
      : null;
    const project = (D.project && D.project.name) || st.project || '';
    exportHtml({
      board: D.board || st.board || '', project: project,
      nodes: D.nodes, edges: D.edges || [], labels: labels,
      insights: computeInsights(D, nowMs), bottlenecks: computeBottlenecks(D, nowMs),
      diagram: diagram, nowMs: nowMs,
      fileName: htmlFileName(project, d), invoke: isTauri ? invoke : null, toast: toast
    }).catch(e => toast('导出失败：' + msgOf(e)));
  } catch (e) { toast('导出失败：' + msgOf(e)); }
}
function openExportMenu() {
  const anchor = $('#exportBtn');
  if (!anchor) return;
  openMenu(anchor, '导出流程图', [
    { fmt: 'png', html: '<div class="mwrap"><b>PNG 图片</b><span class="msub">位图，适合直接发群 / 贴周报</span></div><span class="kbd">E</span>' },
    { fmt: 'svg', html: '<div class="mwrap"><b>SVG 矢量图</b><span class="msub">文字可编辑、无损放大</span></div><span class="kbd">⇧E</span>' },
    { fmt: 'md', html: '<div class="mwrap"><b>Markdown 项目快照</b><span class="msub">执行中 / 阻塞 / 下一步 / 全部任务表格</span></div><span class="kbd">⇧M</span>' },
    { fmt: 'html', html: '<div class="mwrap"><b>HTML 报告</b><span class="msub">单文件自包含：概览 + 体检摘要 + 任务清单 + 流程图</span></div><span class="kbd">.html</span>' },
    { fmt: 'mmd', html: '<div class="mwrap"><b>Mermaid 流程源码</b><span class="msub">可贴进 GitHub / Obsidian / 文档渲染</span></div><span class="kbd">.mmd</span>' },
    { fmt: 'csv', html: '<div class="mwrap"><b>CSV 任务明细</b><span class="msub">一行一任务，带耗时 / 上游依赖，Excel 可开</span></div><span class="kbd">.csv</span>' }
  ], it => {
    if (it.fmt === 'svg') exportSvgDiagram();
    else if (it.fmt === 'md') exportMarkdownReport();
    else if (it.fmt === 'html') exportHtmlReport();
    else if (it.fmt === 'mmd') exportMermaidDiagram();
    else if (it.fmt === 'csv') exportCsvTable();
    else exportPng();
  });
}
/* ---------- 缩略图（Minimap） ---------- */
let mmOn = true;
try { mmOn = localStorage.getItem('fl.minimap') !== '0'; } catch (_) {}
let mmDrag = false;
function setMinimap(on) {
  mmOn = !!on;
  try { localStorage.setItem('fl.minimap', mmOn ? '1' : '0'); } catch (_) {}
  const btn = $('#mmToggle'); if (btn) btn.classList.toggle('on', mmOn);
  renderMinimap();
}
function renderMinimap() {
  const mm = $('#minimap'), svg = $('#mmSvg');
  if (!mm || !svg) return;
  mm.hidden = !mmOn;
  if (!mmOn) return;
  const vis = (L && L.vis) || [];
  if (!L || !L.w || !vis.length) { svg.innerHTML = ''; svg.removeAttribute('width'); svg.removeAttribute('height'); mm.hidden = true; return; }
  const sc = Math.min(176 / Math.max(1, L.w), 110 / Math.max(1, L.h));
  const mw = Math.max(24, Math.round(L.w * sc)), mh = Math.max(20, Math.round(L.h * sc));
  svg.setAttribute('width', mw); svg.setAttribute('height', mh);
  svg.setAttribute('viewBox', '0 0 ' + L.w + ' ' + L.h);
  let html = '';
  for (const n of vis) {
    const p = L.pos[n.id]; if (!p) continue;
    const cls = n.orphan ? 'archived' : n.status;
    html += '<rect x="' + p.x + '" y="' + p.y + '" width="' + p.w + '" height="' + p.h + '" rx="10" fill="var(--st-' + cls + ')" fill-opacity="' + (n.agg ? '.35' : '.7') + '"' +
      (n.agg ? ' stroke="var(--st-done)" stroke-width="10" stroke-dasharray="30 22"' : '') + '/>';
  }
  html += '<rect id="mmView" x="0" y="0" width="10" height="10"/>';
  svg.innerHTML = html;
  updateMinimapView();
}
function updateMinimapView() {
  const r = $('#mmView'); if (!r || !L || !L.w) return;
  const c = $('#canvas'); if (!c) return;
  const off = livePad();
  const dr = document.body.classList.contains('drawer-open') ? 390 : 0;
  const vw = Math.max(60, c.clientWidth - off - dr), vh = Math.max(60, c.clientHeight);
  r.setAttribute('x', (-st.tx) / st.k);
  r.setAttribute('y', (-st.ty) / st.k);
  r.setAttribute('width', vw / st.k);
  r.setAttribute('height', vh / st.k);
}
function centerOnPoint(x, y) {
  const c = $('#canvas'), off = livePad();
  const dr = document.body.classList.contains('drawer-open') ? 390 : 0;
  const aw = Math.max(140, c.clientWidth - off - dr);
  st.tx = off + aw / 2 - x * st.k;
  st.ty = c.clientHeight / 2 - y * st.k;
  applyView();
}
function bindMinimap() {
  const mm = $('#minimap'), svg = $('#mmSvg');
  if (!mm || !svg) return;
  const pnt = e => {
    const r = svg.getBoundingClientRect();
    return { x: (e.clientX - r.left) / Math.max(1, r.width) * L.w, y: (e.clientY - r.top) / Math.max(1, r.height) * L.h };
  };
  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !L || !L.w) return;
    e.preventDefault(); e.stopPropagation();
    mmDrag = true;
    try { svg.setPointerCapture(e.pointerId); } catch (_) {}
    const p = pnt(e); centerOnPoint(p.x, p.y);
  });
  svg.addEventListener('pointermove', e => {
    if (!mmDrag || !L || !L.w) return;
    const p = pnt(e); centerOnPoint(p.x, p.y);
  });
  const end = e => { mmDrag = false; try { svg.releasePointerCapture(e.pointerId); } catch (_) {} };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('wheel', e => {
    e.preventDefault(); e.stopPropagation();
    const c = $('#canvas').getBoundingClientRect();
    zoomAt(c.width / 2, c.height / 2, Math.exp(-e.deltaY * 0.012));
  }, { passive: false });
}

/* ---------- 跳转 / 键盘导航 ---------- */
function ensureNodeVisible(id) {
  const n = NM.get(id);
  if (!n) return false;
  let changed = false;
  if (st.hidden.has(n.status)) { st.hidden.delete(n.status); changed = true; }
  if ((st.collapseDone || (L && L.bigAgg)) && L && !L.pos[id] && (n.status === 'done' || n.status === 'archived')) { st.expandedRuns.add(id); changed = true; }
  if (changed) { buildChips(); relayout(false); }
  return !!(L && L.pos[id]);
}
function jumpToNode(id) {
  const n = NM.get(id);
  if (!n) return;
  if (nodeHiddenByFilter(n)) { toast('该任务被当前筛选条件隐藏，先清空筛选再定位'); return; }
  if (!ensureNodeVisible(id)) { toast('这个节点当前被折叠在聚合块里，先展开再定位'); return; }
  selectNode(id);
  centerOn(n, Math.max(st.k, 0.9));
}
function moveSelection(key) {
  if (!D || !L || !L.pos) return;
  const items = (L.vis || []).filter(n => L.pos[n.id]);
  if (!items.length) return;
  const cur = st.selected && L.pos[st.selected] ? L.pos[st.selected] : null;
  let best = null, bd = 1e18;
  if (cur) {
    const ox = cur.x + cur.w / 2, oy = cur.y + cur.h / 2;
    for (const n of items) {
      if (n.id === st.selected) continue;
      const p = L.pos[n.id];
      const cx = p.x + p.w / 2, cy = p.y + p.h / 2, dx = cx - ox, dy = cy - oy;
      let ok = false, primary = 0, secondary = 0;
      if (key === 'ArrowRight') { ok = dx > 6; primary = dx; secondary = Math.abs(dy); }
      else if (key === 'ArrowLeft') { ok = dx < -6; primary = -dx; secondary = Math.abs(dy); }
      else if (key === 'ArrowDown') { ok = dy > 6; primary = dy; secondary = Math.abs(dx); }
      else if (key === 'ArrowUp') { ok = dy < -6; primary = -dy; secondary = Math.abs(dx); }
      if (!ok) continue;
      const score = primary + secondary * 2.4;
      if (score < bd) { bd = score; best = n; }
    }
  } else {
    best = items.find(n => n.status === 'running' && !n.orphan) || items[0];
  }
  if (!best) return;
  jumpToNode(best.id);
  const el = els.get(best.id);
  if (el && el.focus) el.focus({ preventScroll: true });
}

/* ---------- 帮助 ---------- */
function openHelp() { closeMenu(); const m = $('#helpMask'); if (m) m.hidden = false; }
function closeHelp() { const m = $('#helpMask'); if (m) m.hidden = true; }

/* ---------- 项目体检 ---------- */
let lastInsights = null;
function closeInsights(stay) { const m = $('#insightMask'); if (m) m.hidden = true; if (!stay) backFromPage('insights'); }
function fsDur(ms) { return fmtDurMs(ms) || '0s'; }
/* 体检 · 模型与用量：按模型聚合 token 费用（aggregateUsage 纯函数，只读；无 usage 数据时显示空态说明） */
function usageSectionHtml() {
  const U = aggregateUsage((D && D.nodes) || []);
  let h = '<div class="isec usec"><h4>模型与用量 <em>' + U.total.tasks + ' 个任务有 usage</em></h4>';
  if (!U.hasUsage) {
    return h + '<div class="iempty">暂无用量数据（远程模式不提供，或任务会话还没有产生 token 记录）</div></div>';
  }
  h += '<div class="utbl"><div class="urow uhead"><span>模型</span><span>任务</span><span>输入</span><span>输出</span><span>费用</span></div>';
  for (const g of U.models) {
    h += '<div class="urow"><span class="uname" title="' + esc(g.model) + '">' + esc(g.model) + '</span>' +
      '<span>' + g.tasks + '</span><span>' + fmtTokens(g.inputTokens) + '</span><span>' + fmtTokens(g.outputTokens) + '</span>' +
      '<span class="ucost">' + fmtCost(g.costUsd, 4) + '</span></div>';
  }
  const t = U.total;
  h += '<div class="urow utot"><span>总计</span><span>' + t.tasks + '</span><span>' + fmtTokens(t.inputTokens) + '</span><span>' + fmtTokens(t.outputTokens) + '</span>' +
    '<span class="ucost">' + fmtCost(t.costUsd, 4) + '</span></div>';
  h += '</div><div class="unote">token 与费用来自各 profile 会话库的只读汇总，费用优先取实际计费、缺省用估算</div></div>';
  return h;
}
/* 体检 · 瓶颈：阻塞原因聚合（原因/次数/平均耗时）+ 返工任务聚类（可点击定位任务）。
   computeBottlenecks 纯函数，只读；单块无数据显示「暂无」。 */
function bottleneckSectionHtml(B) {
  const nb = B.blocked.length, nr = B.reworks.length;
  let h = '<div class="isec bsec"><h4>瓶颈 <em>' + nb + ' 类阻塞原因 · ' + nr + ' 个返工任务</em></h4>';
  h += '<div class="bsub">阻塞原因 Top' + (nb ? ' <i>' + nb + '</i>' : '') + '</div>';
  if (!nb) {
    h += '<div class="iempty">暂无阻塞记录</div>';
  } else {
    h += '<div class="btbl"><div class="brow bhead"><span>原因</span><span>次数</span><span>平均耗时</span></div>';
    for (const b of B.blocked) {
      h += '<div class="brow" title="' + esc(b.reason + '：' + b.count + ' 次，平均 ' + fsDur(b.avgWaitMs)) + '">' +
        '<span class="breason">' + esc(b.reason) + '</span><span>' + b.count + ' 次</span><span class="bwait">' + fsDur(b.avgWaitMs) + '</span></div>';
    }
    h += '</div>';
  }
  h += '<div class="bsub">返工任务 Top' + (nr ? ' <i>' + nr + '</i>' : '') + '</div>';
  if (!nr) {
    h += '<div class="iempty">暂无返工任务</div>';
  } else {
    h += B.reworks.map(r => {
      const n = NM.get(r.id);
      const st = n && n.status ? 'var(--st-' + n.status + ')' : 'var(--st-blocked)';
      return '<button class="irow" data-jump="' + esc(r.id) + '" title="' + esc(r.topErr || '') + '">' +
        '<span class="idot" style="--ic:' + st + '"></span><span class="iid">' + esc(r.id) + '</span>' +
        '<span class="ititle">' + esc(r.title || (n && n.title) || r.id) + '</span>' +
        '<span class="ierr">' + esc(r.topErr || '无失败摘要') + '</span>' +
        '<span class="imeta">共 ' + r.runs + ' 次运行 · ⚠ ' + r.failures + ' 次失败</span></button>';
    }).join('');
  }
  h += '</div>';
  return h;
}
/* 体检 · 趋势：近 N 天吞吐柱 + 完成周期中位数 / P90 + 积压（未完成数）折线，N 可在 7 / 30 天切换。
   数据全部来自 trends.js 纯函数（computeTrends / cycleStats / backlogSeries），只读。 */
function trendSectionHtml(T, C, BL) {
  const d = T.days, dense = d > 7;
  const seg = TREND_DAY_OPTIONS.map(n => '<button class="tseg' + (n === d ? ' on' : '') + '" data-tdays="' + n + '"' +
    ' aria-pressed="' + (n === d ? 'true' : 'false') + '" title="按近 ' + n + ' 天统计">' + n + '天</button>').join('');
  let h = '<div class="isec trsec"><h4>近 ' + d + ' 天完成吞吐 <em>' + T.totalDone + ' 个</em>' +
    '<span class="tsegw" role="group" aria-label="趋势时间窗口">' + seg + '</span></h4>';
  h += '<div class="tchart' + (dense ? ' dense' : '') + '">' + T.buckets.map((b, i) => {
    const showLabel = !dense || i % 5 === 0 || i === T.buckets.length - 1;
    return '<div class="tbar" title="' + esc(b.key + '：完成 ' + b.count + ' 个') + '">' + (dense ? '' : '<b>' + b.count + '</b>') +
      '<div class="tcol"><i style="height:' + Math.round(b.count / T.maxDay * 100) + '%"></i></div>' +
      '<small>' + (showLabel ? esc(b.label) : '') + '</small></div>';
  }).join('') + '</div>';
  h += '<div class="cstat">' +
    '<div class="cbox"><label>完成周期中位数</label><b>' + (C.medianMs != null ? fsDur(C.medianMs) : '—') + '</b>' +
    '<small>' + (C.completed ? C.completed + ' 个完成样本（开始 → 完成）' : '窗口内没有含起止时间的完成样本') + '</small></div>' +
    '<div class="cbox"><label>完成周期 P90</label><b>' + (C.p90Ms != null ? fsDur(C.p90Ms) : '—') + '</b>' +
    '<small>' + (C.completed ? '90% 的完成样本快于此值' : '暂无 P90') + '</small></div></div>';
  const n = BL.length;
  const maxOpen = Math.max(0, ...BL.map(p => p.open));
  const curOpen = n ? BL[n - 1].open : 0;
  const W = 300, H = 56;
  const px = i => (n > 1 ? (i / (n - 1)) * W : 0);
  const py = v => H - 1 - (maxOpen ? (v / maxOpen) * (H - 6) : 0);
  h += '<h4 class="bserieshd">积压（未完成数）<em>当前 ' + curOpen + ' 个 · 峰值 ' + maxOpen + ' 个</em></h4>';
  h += '<div class="bsvgw"><svg class="bsvg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="近 ' +
    d + ' 天积压曲线：当前 ' + curOpen + ' 个，峰值 ' + maxOpen + ' 个">' +
    '<line class="baxis" x1="0" y1="' + (H - 1) + '" x2="' + W + '" y2="' + (H - 1) + '"/>' +
    '<polyline class="bline" points="' + BL.map((p, i) => px(i).toFixed(1) + ',' + py(p.open).toFixed(1)).join(' ') + '"/>' +
    BL.map((p, i) => '<circle class="bdot" cx="' + px(i).toFixed(1) + '" cy="' + py(p.open).toFixed(1) + '" r="1.6">' +
      '<title>' + esc(p.day.slice(5) + ' 结束：未完成 ' + p.open + ' 个') + '</title></circle>').join('') +
    '</svg></div>';
  if (n) h += '<div class="baxisx"><span>' + esc(BL[0].day.slice(5)) + '</span><span>' + esc(BL[n - 1].day.slice(5)) + '</span></div>';
  if (!maxOpen) h += '<div class="iempty">近 ' + d + ' 天每天结束时都没有未完成任务</div>';
  h += '</div>';
  return h;
}
/* ---------- 体检 · AI 周报摘要（仅本机模式；只在用户点「生成周报」时调用 ai_summary） ----------
 * 状态只在内存里：不写 localStorage、不写日志、不写仓库；切换看板 / 项目即作废在途请求与旧结果。
 * 实际链路：invoke('ai_summary') → 后端 ai_brief::ask → 本机 hermes -z（最长约 4 分钟）。 */
const AI = { key: '', model: '', busy: false, result: '', err: '', tok: 0, since: 0, timer: 0 };
let AI_MODELS = null;   /* list_models 结果（操作区已拉过就直接复用 OPS_MODELS，不重复 invoke） */
let AI_MODELS_ERR = '';
let aiModelsPending = false;

/* 本机模式判定：口径同抽屉操作区（Tauri 且非远程只读），远程 / 浏览器预览整块不渲染 */
function aiBriefVisible() {
  const cb = $('#connBtn');
  return aiBriefAllowed({ tauri: isTauri, mode: CUR_MODE, remote: !!(cb && cb.classList.contains('remote')) });
}
function aiCurKey() {
  return ((D && D.board) || st.board || '') + '\u0000' + (st.project || (D && D.project && D.project.id) || '');
}
/* 切看板 / 项目：上个项目的周报不能串过来；在途请求作废（tok 递增后旧回包被丢弃） */
function resetAiBriefIfMoved() {
  const key = aiCurKey();
  if (AI.key === key) return;
  stopAiTimer();
  AI.key = key;
  AI.tok += 1;
  AI.busy = false;
  AI.result = '';
  AI.err = '';
}
function stopAiTimer() {
  if (AI.timer) { clearInterval(AI.timer); AI.timer = 0; }
}
function aiWaitText() {
  const s = Math.max(0, Math.floor((Date.now() - (AI.since || Date.now())) / 1000));
  return '正在调用本机 Hermes，已等待 ' + s + ' 秒（最长约 4 分钟）…';
}
function ensureAiModels() {
  if (AI_MODELS != null || aiModelsPending) return;
  if (OPS_MODELS != null) { AI_MODELS = OPS_MODELS; AI_MODELS_ERR = OPS_MODELS_ERR; return; }
  aiModelsPending = true;
  invoke('list_models').then(list => {
    AI_MODELS = Array.isArray(list) ? list : [];
    AI_MODELS_ERR = '';
  }).catch(e => {
    AI_MODELS = [];
    AI_MODELS_ERR = msgOf(e);
  }).then(() => {
    aiModelsPending = false;
    paintAiBrief();
  });
}
/* 模型下拉：清单没到先给占位并异步拉一次；选项含 Hermes 默认 + list_models 条目（与新建任务弹窗同一份清单） */
function aiModelSelectHtml() {
  if (AI_MODELS == null) {
    ensureAiModels();
    return '<select id="aiModel" disabled title="读取模型清单中…"><option value="">读取可用模型…</option></select>';
  }
  const opts = aiModelOptions(AI_MODELS);
  const cur = opts.some(o => o.value === AI.model) ? AI.model : '';
  if (cur !== AI.model) AI.model = cur;
  return '<select id="aiModel"' + (AI.busy ? ' disabled' : '') + ' title="与新建任务弹窗同一份模型清单">' +
    opts.map(o => '<option value="' + esc(o.value) + '"' + (o.value === cur ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>';
}
/* 体检 · AI 周报区块：模型下拉 + 生成按钮 + loading + 结果（pre-wrap）+ 复制；错误显示错误文本 */
function aiBriefSectionHtml() {
  if (!aiBriefVisible()) return '';
  let h = '<div class="isec aisec" id="aiSec"><h4>AI 周报 <em>本机模式 · 你点按钮才会调用</em></h4>';
  h += '<div class="airow"><label class="aifield"><span>模型</span>' + aiModelSelectHtml() + '</label>' +
    '<button class="btn primary aigo" id="aiGo"' + (AI.busy ? ' disabled' : '') + '>' + (AI.busy ? '生成中…' : '生成周报') + '</button>' +
    (AI.busy ? '<span class="aiwait" id="aiWait">' + esc(aiWaitText()) + '</span>' : '') + '</div>';
  if (AI_MODELS != null && AI_MODELS_ERR) {
    h += '<div class="aierr" role="alert">' + esc('读取模型清单失败：' + AI_MODELS_ERR + '（仍可用 Hermes 默认生成）') + '</div>';
  }
  if (AI.err) h += '<div class="aierr" id="aiErr" role="alert">' + esc(AI.err) + '</div>';
  if (AI.result) {
    h += '<div class="aioutw"><div class="aiouthead"><span>' + (AI.err ? '上次生成结果' : '生成结果') + '</span>' +
      '<button class="sbtn" id="aiCopy" title="复制周报 Markdown 到剪贴板">复制周报</button></div>' +
      '<pre class="aiout" id="aiOut" tabindex="0" aria-label="AI 周报结果">' + esc(AI.result) + '</pre></div>';
  } else if (!AI.busy && !AI.err) {
    h += '<div class="iempty">点「生成周报」后，把当前看板 / 项目的进度、阻塞、瓶颈与 7/30 天趋势发给本机 Hermes，' +
      '生成中文 Markdown 周报（进展 / 风险 / 下一步建议）。不点不调用；结果只显示在这里，不落盘。</div>';
  }
  h += '</div>';
  return h;
}
/* 只重画 AI 周报这一块（不整块重绘体检弹窗），保住 #insightBody 滚动位置 */
function paintAiBrief() {
  const sec = $('#aiSec');
  if (!sec) return;
  const body = $('#insightBody');
  const sc = body ? body.scrollTop : 0;
  const wrap = document.createElement('div');
  wrap.innerHTML = aiBriefSectionHtml();
  const next = wrap.firstElementChild;
  if (!next) { sec.remove(); return; }
  sec.replaceWith(next);
  bindAiBrief();
  if (body) body.scrollTop = sc;
}
function bindAiBrief() {
  const sel = $('#aiModel');
  if (sel) sel.addEventListener('change', () => { AI.model = sel.value; });
  const go = $('#aiGo');
  if (go) go.addEventListener('click', runAiBrief);
  const cp = $('#aiCopy');
  if (cp) cp.addEventListener('click', () => {
    if (!AI.result) return;
    copyText(AI.result).then(() => toast('周报已复制到剪贴板')).catch(e => toast('复制失败：' + msgOf(e)));
  });
}
/* 全文件唯一的 invoke('ai_summary') 入口：只在用户点「生成周报」时跑；busy 防重入，过期回包丢弃 */
async function runAiBrief() {
  if (AI.busy) return;
  if (!D) { toast('数据还没加载好'); return; }
  resetAiBriefIfMoved();
  const tok = AI.tok + 1;
  AI.tok = tok;
  AI.busy = true;
  AI.err = '';
  AI.since = Date.now();
  const args = aiSummaryArgs(D, Date.now(), AI.model);
  stopAiTimer();
  AI.timer = setInterval(() => {
    if (!AI.busy || AI.tok !== tok) { stopAiTimer(); return; }
    const el = $('#aiWait');
    if (el) el.textContent = aiWaitText();
  }, 1000);
  paintAiBrief();
  try {
    const out = await invoke('ai_summary', args);
    if (AI.tok !== tok) return;
    const text = String(out == null ? '' : out).trim();
    if (!text) AI.err = 'AI 返回了空内容，请重试或换一个模型';
    else { AI.result = text; AI.err = ''; }
  } catch (e) {
    if (AI.tok !== tok) return;
    AI.err = '生成失败：' + msgOf(e);
  }
  if (AI.tok !== tok) return;
  AI.busy = false;
  stopAiTimer();
  paintAiBrief();
  const outEl = $('#aiOut');
  if (outEl && AI.result && !AI.err) { try { outEl.scrollIntoView({ block: 'nearest' }); } catch (_) { /* 忽略 */ } }
}
/* ---------- 成本趋势 + 每日预算（FlowLens-36） ---------- */
/* 每日预算读写走 uiprefs.js（budgetGet/budgetSet/budgetAlerted/budgetMarkAlerted） */
function costTrendSectionHtml() {
  const tabs = [['trend', '日趋势'], ['assignee', '按负责人'], ['model', '按模型'], ['project', '按项目']];
  return '<div class="isec costsec"><h4>费用归因 <em>近 30 天 · 本机模型用量</em></h4>' +
    '<div class="ctabs">' + tabs.map(([k, l]) => '<button class="ctab' + (COSTTAB === k ? ' on' : '') + '" data-ctab="' + k + '">' + l + '</button>').join('') +
    '<span class="ctools"><button class="btn sm" id="costRefresh">刷新</button><button class="btn sm" id="costCsv">导出 CSV</button></span></div>' +
    '<div id="costBox"><div class="iempty">正在统计…</div></div>' +
    '<div id="wasteBox"></div></div>';
}
function costTrendInnerHtml() {
  const days = COSTDAYS || [];
  if (!days.length) return '<div class="iempty">这个看板还没有用量记录（或本机模式不可用）</div>';
  const max = Math.max(...days.map(d => d.costUsd || 0), 0.000001);
  const total = days.reduce((a, d) => a + (d.costUsd || 0), 0);
  const sess = days.reduce((a, d) => a + (d.sessions || 0), 0);
  const today = days[days.length - 1] || { day: '', costUsd: 0 };
  const budget = budgetGet();
  const over = budget > 0 && today.costUsd > budget;
  const bars = days.map(d => {
    const hgt = Math.max(2, Math.round((d.costUsd || 0) / max * 100));
    return '<i style="height:' + hgt + '%" title="' + esc(d.day + '：$' + (d.costUsd || 0).toFixed(4) + ' · ' + d.sessions + ' 会话 · 入 ' + d.inputTokens + ' / 出 ' + d.outputTokens + ' tokens') + '"' + (d.costUsd > 0 ? '' : ' class="zero"') + '></i>';
  }).join('');
  let h = '<div class="costsum">近 30 天合计 <b>$' + total.toFixed(4) + '</b> · ' + sess + ' 个会话 · 今日 <b class="' + (over ? 'over' : '') + '">$' + (today.costUsd || 0).toFixed(4) + '</b>' + (over ? ' <span class="dbudget over">已超预算</span>' : (budget > 0 ? ' <span class="dbudget">预算 $' + budget.toFixed(4) + '/天</span>' : '')) + '</div>';
  h += '<div class="costbars">' + bars + '</div>';
  h += '<div class="costaxis"><span>' + esc(days[0].day) + '</span><span>' + esc(today.day) + '</span></div>';
  h += '<div class="costfoot"><label>每日预算（美元）<input id="costBudget" type="number" min="0" step="0.01" placeholder="不设" value="' + (budget > 0 ? String(budget) : '') + '"></label>' +
    '<button class="btn" id="costBudgetSave">保存预算</button><span class="diagtip">超预算时应用内提醒 + 桌面通知（每天一次）</span></div>';
  return h;
}
async function loadCostTrend() {
  if (!isTauri || CUR_MODE === 'remote') { COSTDAYS = []; COSTREPORT = null; paintCostTrend(); return; }
  try { COSTDAYS = await invoke('usage_daily', { board: st.board, days: 30 }) || []; }
  catch (e) { COSTDAYS = []; }
  try { COSTREPORT = await invoke('cost_attr', { board: st.board, days: 30 }) || null; }
  catch (e) { COSTREPORT = { err: '费用归因读取失败：' + (e && e.message ? e.message : e) }; }
  paintCostTrend();
}
function costDimInnerHtml(dim) {
  const R = COSTREPORT;
  if (!R) return '<div class="iempty">正在统计…</div>';
  if (R.err) return '<div class="iempty">' + esc(R.err) + '</div>';
  const rows = costDimRows(R, dim);
  if (!rows.length) return '<div class="iempty">近 ' + (R.days || 30) + ' 天没有成本记录</div>';
  const chk = costCheck(R);
  let h = '<div class="costsum">' + esc(costHeadline(R)) + (chk.ok ? '' : ' <span class="dbudget over">各维合计与总计对不平</span>') + '</div>';
  h += '<div class="ctabwrap"><table class="ctabledim"><thead><tr><th>名称</th><th>成本</th><th>会话</th><th>入/出 tokens</th><th>任务</th><th>完成</th><th>每完成卡</th>' + (dim === 'assignee' ? '<th>失败 run</th>' : '') + '</tr></thead><tbody>';
  for (const r of rows) {
    h += '<tr><td class="cnm">' + esc(r.key) + '</td><td class="cnum">' + fmtUsd(r.costUsd) + '</td><td class="cnum">' + r.sessions + '</td><td class="cnum">' + fmtTok(r.inputTokens) + ' / ' + fmtTok(r.outputTokens) + '</td><td class="cnum">' + (r.tasks || 0) + '</td><td class="cnum">' + (r.doneTasks || 0) + '</td><td class="cnum">' + (r.costPerDone != null ? fmtUsd(r.costPerDone) : '—') + '</td>' + (dim === 'assignee' ? '<td class="cnum">' + (r.failedRuns || 0) + '</td>' : '') + '</tr>';
  }
  h += '</tbody></table></div>';
  return h;
}
function wasteInnerHtml() {
  const R = COSTREPORT;
  if (!R || COSTTAB === 'trend') return '';
  const list = R.waste || [];
  let h = '<div class="wastecap">无效开销 Top 10 <em>非 done 任务的成本排行（本地模型没有单价时按 tokens 排）</em></div>';
  if (!list.length) return h + '<div class="iempty">' + esc(wasteEmptyText(R)) + '</div>';
  h += list.map(w => '<button class="irow" data-costjump="' + esc(w.taskId) + '" title="' + esc(w.title || '') + '"><span class="idot" style="--ic:var(--st-blocked)"></span><span class="iid">' + esc(w.taskId) + '</span><span class="ititle">' + esc(w.title || '（无标题）') + '</span><span class="ierr">' + esc((w.assignee || '(未分配)') + ' · ' + (w.status || '—') + (w.failedRuns ? ' · ⚠ ' + w.failedRuns + ' 次失败' : '')) + '</span><span class="imeta">' + esc(fmtUsd(w.costUsd) + ' · ' + w.sessions + ' 会话') + '</span></button>').join('');
  return h;
}
function paintCostTrend() {
  const box = $('#costBox'); if (!box) return;
  if (COSTTAB === 'trend') box.innerHTML = costTrendInnerHtml();
  else box.innerHTML = costDimInnerHtml(COSTTAB);
  const wb = $('#wasteBox');
  if (wb) {
    wb.innerHTML = wasteInnerHtml();
    $$('#wasteBox [data-costjump]').forEach(x => x.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const id = x.dataset.costjump;
      if (!id) return;
      if (NM.has(id)) gotoTaskNode(id);
      else toast('这张卡（' + id + '）已不在当前项目里，看板里没有可定位的节点');
    }));
  }
  $$('.costsec [data-ctab]').forEach(b => b.addEventListener('click', () => {
    COSTTAB = b.dataset.ctab;
    try { localStorage.setItem('fl.costTab', COSTTAB); } catch (_) { /* 忽略 */ }
    $$('.costsec [data-ctab]').forEach(x => x.classList.toggle('on', x.dataset.ctab === COSTTAB));
    paintCostTrend();
  }));
  const rf = $('#costRefresh');
  if (rf) rf.addEventListener('click', () => { loadCostTrend(); });
  const csvBtn = $('#costCsv');
  if (csvBtn) csvBtn.addEventListener('click', async () => {
    if (!isTauri) { toast('仅桌面应用可导出'); return; }
    if (!COSTREPORT) { toast('还没有费用数据可导出'); return; }
    try {
      const d = new Date();
      const ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
      const path = await invoke('save_text_export', { text: buildCostCsv(COSTREPORT), fileName: 'flowlens-cost-' + (st.board || 'board') + '-' + ymd + '.csv' });
      toast(path ? '已导出：' + path : '已导出 CSV');
    } catch (e) { toast('导出失败：' + (e && e.message ? e.message : e)); }
  });
  const sv = $('#costBudgetSave');
  if (sv) sv.addEventListener('click', () => {
    const inp = $('#costBudget');
    const raw = inp ? String(inp.value || '').trim() : '';
    const v = Number(raw);
    budgetSet(raw && isFinite(v) && v > 0 ? v : 0);
    paintCostTrend();
    toast(!raw || !(v > 0) ? '已取消每日预算' : '每日预算已设为 $' + v.toFixed(2));
  });
}
/* 每日预算检查：每 10 分钟最多查一次；今天成本 > 预算且今天还没提醒过 → 应用内 toast + 系统通知 */
let lastBudgetPoll = 0;
async function pollBudget() {
  const budget = budgetGet();
  if (!budget || !isTauri || CUR_MODE === 'remote' || !st.board) return;
  const now = Date.now();
  if (now - lastBudgetPoll < 600000) return;
  lastBudgetPoll = now;
  let days = [];
  try { days = await invoke('usage_daily', { board: st.board, days: 1 }) || []; } catch (e) { return; }
  const today = days[0]; if (!today || !(today.costUsd > budget)) return;
  const todayKey = String(today.day || new Date().toISOString().slice(0, 10));
  if (budgetAlerted(todayKey)) return;
  budgetMarkAlerted(todayKey);
  const msg = '今日模型成本 $' + today.costUsd.toFixed(4) + ' 已超过预算 $' + budget.toFixed(4);
  toast(msg);
  if (alertsEnabled) invoke('system_notify', { title: 'FlowLens · 预算提醒', body: msg }).catch(() => {});
}

/* ---------- 卡死雷达（FlowLens-44） ----------
   数据源：后端 stall_scan（只读）——运行中任务的最近事件/心跳、日志 mtime、worker pid 是否存活、孤儿 run。
   展示：顶栏 chip（有卡死/偏慢才出现）→ 点开清单；体检面板一块；阈值存本机 fl.stall。 */
let STALL = null, STALL_BOARD = '', lastStallPoll = 0, stallBusy = false;

function stallHeadHtml() {
  const S = stallSummary(STALL);
  const slow = Math.round(((STALL && STALL.slowSecs) || 0) / 60);
  const st = Math.round(((STALL && STALL.stallSecs) || 0) / 60);
  const ad = !!(STALL && STALL.adaptive);
  const thr = ad
    ? '自适应阈值（按负责人历史 P90，样本不足回默认 ' + slow + '/' + st + ' 分）'
    : '阈值 偏慢 ≥' + slow + ' 分 / 卡死 ≥' + st + ' 分';
  const pill = S.stalled ? '疑似卡死 ' + S.stalled : (S.slow ? '偏慢 ' + S.slow : '全部正常');
  return '<div class="stallhead"><span class="stpill ' + S.level + '">' + esc(pill) + '</span>' +
    '<span>执行中 ' + S.total + ' 个 · ' + thr +
    (S.attention ? ' · 正常 ' + (S.total - S.attention) + ' 个' : '') + '</span></div>';
}
function stallEmptyHint() {
  if (!isTauri || CUR_MODE === 'remote') return '<div class="iempty">卡死雷达只在本机模式可用</div>';
  if (!STALL) return '<div class="iempty">正在扫描…</div>';
  return '';
}
function stallInnerHtml() {
  const e = stallEmptyHint(); if (e) return e;
  const S = stallSummary(STALL);
  let h = stallHeadHtml();
  if (!S.total) return h + '<div class="iempty">当前没有执行中的任务</div>';
  if (!S.attention) return h + '<div class="iempty">' + S.total + ' 个执行中任务心跳正常 ✓</div>';
  h += S.items.filter(x => stallTone(x.level) !== 'ok').slice(0, 6).map(x =>
    '<button class="irow" data-jump="' + esc(x.taskId) + '" title="' + esc(x.reason || '') + '"><span class="idot" style="--ic:var(--st-' + (stallTone(x.level) === 'bad' ? 'blocked' : 'running') + ')"></span><span class="iid">' + esc(x.taskId) + '</span><span class="ititle">' + esc(x.title || '（无标题）') + '</span><span class="ierr">' + esc(stallLevelLabel(x.level) + '：' + (x.reason || '')) + '</span><span class="imeta">' + esc('空闲 ' + fmtAge(x.idleSecs)) + '</span></button>').join('');
  if (S.attention > 6) h += '<div class="iempty">另有 ' + (S.attention - 6) + ' 个，点右上「打开雷达」看全部</div>';
  return h;
}
function stallRowHtml(it) {
  const tone = stallTone(it.level);
  const cmd = stallRecoverCmd(st.board, it);
  let h = '<div class="strow ' + tone + '"><span class="sttag">' + esc(stallLevelLabel(it.level)) + '</span><div class="stmain">';
  h += '<div class="stid">' + esc(it.taskId) + '</div><div class="sttitle" title="' + esc(it.title || '') + '">' + esc(it.title || '（无标题）') + '</div>';
  h += '<div class="stmeta">' + esc(stallMeta(it)) + '</div>';
  if (it.reason) h += '<div class="stwhy">' + esc(it.reason) + '</div>';
  h += '<div class="stacts"><button class="btn" data-sact="logs" data-id="' + esc(it.taskId) + '">看日志</button>' +
    '<button class="btn" data-sact="diag" data-id="' + esc(it.taskId) + '">AI 诊断</button>' +
    (cmd ? '<button class="btn" data-sact="cmd" data-id="' + esc(it.taskId) + '" title="只复制到剪贴板，不会自动执行">复制恢复命令</button>' : '') +
    '</div></div></div>';
  return h;
}
function stallModalInnerHtml() {
  const e = stallEmptyHint(); if (e) return e;
  const S = stallSummary(STALL);
  let h = stallHeadHtml();
  if (!S.total) return h + '<div class="iempty">当前没有执行中的任务</div>';
  const att = S.items.filter(x => stallTone(x.level) !== 'ok');
  if (!att.length) return h + '<div class="iempty">' + S.total + ' 个执行中任务心跳正常，日志也在写 ✓</div>';
  h += att.map(stallRowHtml).join('');
  h += '<div class="stallnote">判定依据：最近事件/心跳时间、日志文件最后写入时间、worker pid 是否存活、当前 run 是否已结束（孤儿）。命令只复制不执行；看日志 / AI 诊断会打开任务抽屉。</div>';
  return h;
}
function stallChipPaint() {
  const b = $('#stallBtn');
  if (!b) return;
  const txt = (isTauri && CUR_MODE !== 'remote') ? stallChipText(STALL) : '';
  b.hidden = !txt;
  if (!txt) return;
  const S = stallSummary(STALL);
  b.classList.toggle('bad', S.level === 'bad');
  b.classList.toggle('warn', S.level === 'warn');
  const c = $('#stallCnt'), t = $('#stallTxt');
  if (c) c.textContent = String(S.level === 'bad' ? S.stalled : S.slow);
  if (t) t.textContent = S.level === 'bad' ? '疑似卡死' : '偏慢';
  b.title = '卡死雷达：' + txt + '（点击看清单）';
}
function bindStallBox() {
  $$('#stallBox [data-jump]').forEach(x => x.addEventListener('click', (ev) => { ev.stopPropagation(); gotoTaskNode(x.dataset.jump); }));
  const more = $('#stallMore'); if (more) more.addEventListener('click', (ev) => { ev.stopPropagation(); openStall(); });
}
function paintStall() {
  stallChipPaint();
  const box = $('#stallBox');
  if (box) { box.innerHTML = stallInnerHtml(); bindStallBox(); }
  const mm = $('#stallMask');
  if (mm && !mm.hidden) {
    const bd = $('#stallBody'); if (bd) bd.innerHTML = stallModalInnerHtml();
    const sub = $('#stallSub');
    if (sub) sub.textContent = (st.board || '') + ' · 只读巡检' + (STALL && STALL.at ? ' · 最后 ' + rel(STALL.at * 1000) : '');
  }
}
async function pollStall(force) {
  if (!isTauri || CUR_MODE === 'remote' || !st.board) { STALL = null; paintStall(); return; }
  if (STALL_BOARD !== st.board) { STALL = null; STALL_BOARD = st.board; lastStallPoll = 0; }
  const now = Date.now();
  if (!force && now - lastStallPoll < 15000) return;
  if (stallBusy) return;
  lastStallPoll = now; stallBusy = true;
  const P = stallPrefsGet();
  try { STALL = await invoke('stall_scan', stallScanArgs(st.board, P, stallAutoGet())); }
  catch (_) { STALL = null; }
  stallBusy = false;
  paintStall();
}
function stallSectionHtml() {
  return '<div class="isec stallsec"><h4>卡死雷达 <em>心跳 · 日志 · 进程</em><button class="sbtn" id="stallMore" title="打开卡死雷达：全部清单 + 阈值 + 恢复命令">打开雷达</button></h4><div id="stallBox"><div class="iempty">正在扫描…</div></div></div>';
}
function bindStallUi() { bindStallBox(); }
function openStall() {
  const m = $('#stallMask'); if (!m) return;
  const P = stallPrefsGet();
  const a = $('#stallSlowMin'), b = $('#stallStallMin'), au = $('#stallAuto');
  if (a) a.value = String(P.slowMin);
  if (b) b.value = String(P.stallMin);
  if (au) au.checked = stallAutoGet();
  m.hidden = false;
  paintStall();
  pollStall(true);
}
function closeStall() { const m = $('#stallMask'); if (m) m.hidden = true; }
/* ---------- 失败指纹聚类（FlowLens-46，只读） ---------- */
let FAILSIG = null, FAILSIG_BOARD = '', failsigBusy = false;
function failsigEmptyHint() {
  if (!isTauri) return '失败指纹需要本机 Hermes 看板（当前在浏览器预览里）';
  if (CUR_MODE === 'remote') return '失败指纹只在本机模式可用（远程模式只读看板概览）';
  return '';
}
function failsigInnerHtml() {
  const hint = failsigEmptyHint();
  if (hint) return '<div class="iempty">' + esc(hint) + '</div>';
  const R = FAILSIG;
  if (!R) return '<div class="iempty">正在聚类…</div>';
  if (R.err) return '<div class="iempty">' + esc(R.err) + '</div>';
  const gs = R.groups || [];
  if (!gs.length) return '<div class="iempty">暂无失败指纹（失败 run ' + (R.totalRuns || 0) + ' 条）</div>';
  const nowS = Math.floor(Date.now() / 1000);
  let h = '<div class="fsmeta">' + esc(sigSummary(R)) + (R.unparsed ? ' · ' + R.unparsed + ' 条没找到错误行' : '') + '</div>';
  gs.slice(0, 8).forEach(g => {
    const tids = (g.tasks || []).map(t => t.taskId);
    const chips = (g.tasks || []).slice(0, 8).map(t => '<button class="fchip" data-fjump="' + esc(t.taskId) + '" title="' + esc(t.title || t.taskId) + '">' + esc(t.taskId) + '</button>').join('');
    h += '<div class="fsrow" data-fsig="' + esc(g.sig) + '">' +
      '<div class="fshead"><span class="fsig">' + esc(g.sig) + '</span><span class="fscnt">×' + g.count + '</span>' +
      '<span class="fsout">' + esc(sigOutcomeLabel(g.outcomes)) + '</span><span class="fstime">最近 ' + esc(sigAgo(Math.max(0, nowS - (g.lastSeen || 0)))) + '</span></div>' +
      '<div class="fssample" title="' + esc(g.sample) + '">' + esc(g.sample) + '</div>' +
      '<div class="fsacts"><button class="sbtn fsgo" data-ffocus="' + esc(g.sig) + '">聚焦这组任务</button>' +
      '<button class="sbtn" data-fcopy="' + esc(g.sig) + '">复制给 AI</button>' +
      '<button class="sbtn" data-fpit="' + esc(g.sig) + '" title="按这组指纹生成可编辑的踩坑条目草稿（不自动保存）">生成踩坑草稿</button>' +
      '<span class="fschips">' + chips + ((g.tasks || []).length > 8 ? '<span class="fsmore">等 ' + g.tasks.length + ' 个</span>' : '') + '</span></div></div>';
  });
  return h;
}
function failsigSectionHtml() {
  const hint = failsigEmptyHint();
  if (hint) return '';
  return '<div class="isec fssec"><h4>失败指纹 <em>同错归并 · 点指纹聚焦看板</em>' +
    '<button class="sbtn" id="fsCopyAll" title="复制前 5 类指纹 + 样例 + 涉及任务给 AI 诊断">复制 Top5</button>' +
    '<button class="sbtn" id="fsRefresh" title="重新扫描失败 run">重新聚类</button></h4>' +
    '<div id="fsBox">' + failsigInnerHtml() + '</div></div>';
}
function bindFailsigBox() {
  $$('#fsBox [data-fjump]').forEach(x => x.addEventListener('click', (ev) => { ev.stopPropagation(); gotoTaskNode(x.dataset.fjump); }));
  $$('#fsBox [data-fcopy]').forEach(x => x.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const g = ((FAILSIG && FAILSIG.groups) || []).find(z => z.sig === x.dataset.fcopy);
    if (!g) return;
    copyText(sigCopyText({ totalRuns: g.count, groups: [g] }, 1)).then(() => toast('已复制指纹样例与涉及任务')).catch(e => toast('复制失败：' + msgOf(e)));
  }));
  $$('#fsBox [data-fpit]').forEach(x => x.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const g = ((FAILSIG && FAILSIG.groups) || []).find(z => z.sig === x.dataset.fpit);
    if (!g) return;
    openPitfall(g);
  }));
  $$('#fsBox [data-ffocus]').forEach(x => x.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const g = ((FAILSIG && FAILSIG.groups) || []).find(z => z.sig === x.dataset.ffocus);
    if (!g) return;
    const all = (g.tasks || []).map(t => t.taskId);
    const ids = all.filter(id => NM.has(id));
    if (!all.length) { toast('这组指纹没有关联任务'); return; }
    const jumped = focusFailGroup(g.sig, ids.length ? ids : all, g.sample || '');
    toast(ids.length ? ('已聚焦 ' + ids.length + ' 个同错任务（Esc 清除）') : ('这组任务已不在当前项目里，看板里没有可定位的节点'));
  }));
}
function paintFailsig() {
  const box = $('#fsBox');
  if (box) { box.innerHTML = failsigInnerHtml(); bindFailsigBox(); }
}
async function pollFailsig(force) {
  if (!isTauri || CUR_MODE === 'remote' || !st.board) { FAILSIG = null; paintFailsig(); return; }
  if (FAILSIG_BOARD !== st.board) { FAILSIG = null; FAILSIG_BOARD = st.board; }
  if (failsigBusy) return;
  if (!force && FAILSIG) return;
  failsigBusy = true;
  if (!FAILSIG) paintFailsig();
  try { FAILSIG = await invoke('failure_signatures', { board: st.board }); }
  catch (e) { FAILSIG = { totalRuns: 0, parsed: 0, unparsed: 0, groups: [], err: msgOf(e) }; }
  failsigBusy = false;
  paintFailsig();
}
function bindFailsigUi() {
  bindFailsigBox();
  const a = $('#fsCopyAll'); if (a) a.addEventListener('click', () => {
    const t = sigCopyText(FAILSIG, 5);
    if (!t) { toast('暂无失败指纹可复制'); return; }
    copyText(t).then(() => toast('已复制前 5 类失败指纹')).catch(e => toast('复制失败：' + msgOf(e)));
  });
  const r = $('#fsRefresh'); if (r) r.addEventListener('click', () => { FAILSIG = null; pollFailsig(true); });
}
/* ---------- 踩坑草稿：指纹 → 可编辑 Markdown（人工确认后才保存） ---------- */
let PITSEQ = 0;
function openPitfall(g) {
  PIT = { sig: g.sig || '', group: g, text: buildPitfallTemplate(g, Date.now()), busy: false, err: '' };
  PITSEQ++;
  const mask = $('#pitMask');
  if (!mask) return;
  $('#pitMeta').textContent = (g.sig || '') + ' · 出现 ' + (g.count || 0) + ' 次 · 涉及 ' + ((g.tasks || []).length) + ' 个任务';
  $('#pitText').value = PIT.text;
  $('#pitErr').hidden = true;
  $('#pitStatus').textContent = '已按指纹模板生成初稿，可直接编辑';
  setPitBusy(false);
  mask.hidden = false;
  setTimeout(() => { const t = $('#pitText'); if (t) t.focus(); }, 30);
}
function setPitBusy(b) {
  PIT.busy = b;
  ['pitAi', 'pitCopy', 'pitSave'].forEach(id => { const x = $('#' + id); if (x) x.disabled = b; });
  const ai = $('#pitAi'); if (ai) ai.textContent = b ? '起草中…' : '本机模型起草';
  const stx = $('#pitStatus');
  if (stx && b) stx.textContent = '本机模型起草中，最长约 4 分钟，可继续编辑现有草稿…';
}
function closePitfall() {
  const mask = $('#pitMask'); if (mask) mask.hidden = true;
  PITSEQ++;
  PIT.busy = false;
}
function bindPitfallUi() {
  const mask = $('#pitMask'); if (!mask) return;
  const ta = $('#pitText');
  if (ta) ta.addEventListener('input', () => { PIT.text = ta.value; });
  $('#pitClose').addEventListener('click', closePitfall);
  $('#pitCopy').addEventListener('click', () => {
    if (!PIT.text.trim()) return;
    copyText(PIT.text).then(() => toast('草稿已复制')).catch(e => toast('复制失败：' + msgOf(e)));
  });
  $('#pitSave').addEventListener('click', async () => {
    if (!PIT.sig) return;
    const text = PIT.text;
    if (!text.trim()) { toast('草稿是空的'); return; }
    const name = pitfallFileName(PIT.sig);
    if (!isTauri || CUR_MODE === 'remote') {
      copyText(text).then(() => toast('已复制 Markdown（当前模式不写文件）')).catch(e => toast('复制失败：' + msgOf(e)));
      return;
    }
    try {
      const path = await invoke('save_text_export', { text, fileName: name });
      toast('已保存：' + (path || name));
    } catch (e) { toast('保存失败：' + msgOf(e)); }
  });
  $('#pitAi').addEventListener('click', async () => {
    if (PIT.busy || !PIT.group) return;
    if (!isTauri || CUR_MODE === 'remote') { toast('本机模型起草只在桌面本机模式可用'); return; }
    const seq = PITSEQ;
    setPitBusy(true);
    const errEl = $('#pitErr'); if (errEl) errEl.hidden = true;
    try {
      const prompt = buildPitfallPrompt(PIT.group, Date.now());
      const out = await invoke('ai_summary', { prompt, model: null, provider: null });
      if (seq !== PITSEQ) return;
      const text = extractDraftText(out);
      if (!text) throw new Error('模型返回为空');
      PIT.text = text;
      if (ta) ta.value = text;
      const stx = $('#pitStatus'); if (stx) stx.textContent = '本机模型已补全草稿，请人工核对后保存';
    } catch (e) {
      if (seq !== PITSEQ) return;
      if (errEl) { errEl.textContent = '起草失败（保留当前草稿）：' + msgOf(e); errEl.hidden = false; }
      const stx = $('#pitStatus'); if (stx) stx.textContent = '起草失败，当前草稿未被覆盖';
    } finally {
      if (seq === PITSEQ) setPitBusy(false);
    }
  });
}

function openTaskTab(id, tab) {
  if (!NM.has(id)) { toast('当前项目里没有任务 ' + id); return; }
  selectNode(id);
  st.tab = tab;
  renderDrawer();
}
function stallModalAct(act, id) {
  if (!id) return;
  if (act === 'logs') { closeStall(); openTaskTab(id, 'logs'); return; }
  if (act === 'diag') {
    closeStall();
    if (!NM.has(id)) { toast('当前项目里没有任务 ' + id); return; }
    selectNode(id);
    setTimeout(() => { const g = $('#dDiagGo'); if (g) { try { g.scrollIntoView({ block: 'center' }); g.focus(); } catch (_) { /* ignore */ } } }, 60);
    return;
  }
  if (act === 'cmd') {
    const it = ((STALL && STALL.items) || []).find(x => x.taskId === id);
    const cmd = stallRecoverCmd(st.board, it || { taskId: id });
    if (!cmd) return;
    copyText(cmd).then(() => toast('已复制恢复命令（不会自动执行）')).catch(e => toast('复制失败：' + msgOf(e)));
  }
}

/* ---------- 环境巡检 Doctor（FlowLens-32） ---------- */
function doctorSectionHtml() {
  return '<div class="isec docsec"><h4>环境巡检 <em>看板 DB · 僵尸 claim · 孤儿 run · 队列 · gateway · 磁盘</em><button class="sbtn" id="docRefresh" title="重新巡检">重新巡检</button></h4><div id="docBox"><div class="iempty">正在巡检…</div></div></div>';
}
function doctorInnerHtml() {
  const R = DOCTOR;
  if (!R) return '<div class="iempty">正在巡检…</div>';
  if (R.score === 0 && R.items && R.items.length === 1 && R.items[0].id === 'err') return '<div class="iempty">' + esc(R.items[0].detail || '巡检失败') + '</div>';
  const cls = R.score >= 85 ? 'ok' : (R.score >= 60 ? 'warn' : 'bad');
  /* FlowLens-55：远程轻量体检——只含远程 API 可读项（API/DB 可读性/队列），其余项 level=na 标「远程不可用」，不参与扣分 */
  let h = '<div class="dochead"><span class="docscore ' + cls + (R.lite ? ' lite' : '') + '">' + (R.lite ? '轻量健康分' : '健康分') + ' <b>' + R.score + '</b> / 100</span><span class="diagtip">' + (R.lite ? '远程轻量体检 · 仅远程可读项计分，其余标「远程不可用」' : '只读巡检') + ' · 最后 ' + esc(rel((R.at || 0) * 1000 || Date.now())) + '</span><button class="sbtn doccopy" id="docCopy" title="复制体检摘要（健康分 + 异常项），方便贴群或存档">复制摘要</button></div><div class="doclist">';
  (R.items || []).forEach((it, idx) => {
    const lv = it.level === 'na' ? 'na' : (it.level || 'ok');
    h += '<div class="docrow ' + esc(lv) + '"><i class="docdot"></i><div class="docmain"><div class="doclabel">' + esc(it.label || it.id || '') + '</div><div class="docdetail">' + esc(it.detail || '') + '</div>' + (it.hint && it.level !== 'ok' && lv !== 'na' ? '<div class="dochint">' + esc(it.hint) + '</div>' : '');
    if (lv !== 'ok' && lv !== 'na' && (it.impact || it.fix || it.verify)) {
      h += '<div class="docguide">' +
        (it.impact ? '<div class="dgline"><b>影响</b><span>' + esc(it.impact) + '</span></div>' : '') +
        (it.fix ? '<div class="dgline"><b>处置</b><div class="dgfix"><pre class="dgcmd">' + esc(it.fix) + '</pre><button type="button" class="sbtn dgcopy" data-docfix="' + idx + '" title="复制排查 / 修复命令（不会自动执行）">复制命令</button></div></div>' : '') +
        (it.verify ? '<div class="dgline"><b>复查</b><span>' + esc(it.verify) + '</span></div>' : '') +
        '</div>';
    }
    h += '</div></div>';
  });
  h += '</div>';
  return h;
}
function paintDoctor() {
  const box = $('#docBox'); if (!box) return;
  box.innerHTML = doctorInnerHtml();
  const cb = $('#docCopy');
  if (cb) cb.addEventListener('click', () => {
    copyText(doctorDigest(DOCTOR).text).then(() => toast('体检摘要已复制到剪贴板')).catch(e => toast('复制失败：' + msgOf(e)));
  });
  box.querySelectorAll('[data-docfix]').forEach(btn => {
    btn.addEventListener('click', () => {
      const it = ((DOCTOR && DOCTOR.items) || [])[+btn.dataset.docfix];
      if (!it || !it.fix) return;
      copyText(it.fix).then(() => toast('处置命令已复制（不会自动执行）')).catch(e => toast('复制失败：' + msgOf(e)));
    });
  });
}
let doctorBusy = false, doctorAt = 0;
async function loadDoctor(force, silent) {
  if (!isTauri) {
    DOCTOR = { score: 0, at: 0, items: [{ id: 'err', label: '模式', level: 'bad', detail: '浏览器预览不巡检（需 Tauri 运行环境）', hint: '' }] };
    paintDoctor(); return;
  }
  if (doctorBusy) return;
  doctorBusy = true;
  if (!silent) { DOCTOR = null; paintDoctor(); }
  try { DOCTOR = await invoke('run_doctor', { board: st.board }); doctorAt = Date.now(); }
  catch (e) { DOCTOR = { score: 0, at: 0, items: [{ id: 'err', label: '巡检', level: 'bad', detail: msgOf(e), hint: '' }] }; }
  doctorBusy = false;
  paintDoctor();
}
function bindDoctorUi() {
  const b = $('#docRefresh');
  if (b) b.addEventListener('click', () => { lastBudgetPoll = 0; loadDoctor(); });
}

/* ---------- 依赖链体检（FlowLens-33） ---------- */
function chainSectionHtml(data) {
  const C = analyzeChains((data && data.nodes) || [], (data && data.edges) || []);
  let h = '<div class="isec chainsec"><h4>依赖链体检 <em>' + C.total + ' 节点 · ' + C.edges + ' 条依赖</em></h4>';
  h += '<div class="igrid">' +
    '<div class="itile' + (C.broken.length ? ' bad' : ' ok') + '"><label>断链</label><b>' + C.broken.length + '</b><small>指向不存在任务的依赖</small></div>' +
    '<div class="itile' + (C.cycles ? ' bad' : ' ok') + '"><label>环</label><b>' + C.cycles + '</b><small>循环依赖（无法推进）</small></div>' +
    '<div class="itile"><label>连通块</label><b>' + C.components + '</b><small>独立依赖簇</small></div>' +
    '<div class="itile' + (C.longestLen >= 6 ? ' warn' : '') + '"><label>最长未完成链</label><b>' + C.longestLen + ' 步</b><small>' + (C.longestIds.length ? esc(C.longestIds[0] + (C.longestIds.length > 1 ? ' → …' : '')) : '没有未完成任务') + '</small></div>' +
    '</div>';
  if (C.broken.length) h += '<div class="chainlist"><div class="chaincap">断链明细</div>' + C.broken.slice(0, 10).map(b => '<div class="chainrow bad">' + esc(b.source) + ' → ' + esc(b.target) + '</div>').join('') + '</div>';
  if (C.cycles) h += '<div class="chainlist"><div class="chaincap">环内任务</div>' + C.cycleGroups.slice(0, 5).map(g => '<div class="chainrow bad">' + g.map(id => '<button class="cstep" data-jump="' + esc(id) + '"><b>' + esc(id) + '</b></button>').join(' ⇄ ') + '</div>').join('') + '</div>';
  if (C.longestIds.length) h += '<div class="chainlist"><div class="chaincap">最长未完成链（' + C.longestLen + ' 步）</div><div class="cpath">' + C.longestIds.map(id => {
    const n = NM.get(id);
    return '<button class="cstep" data-jump="' + esc(id) + '" style="--cc:var(--st-' + (n && n.status ? n.status : 'archived') + ')" title="' + esc(n ? n.title : '') + '"><i></i><b>' + esc(id) + '</b>' + (n ? esc(statusLabel(n)) : '') + '</button>';
  }).join('<span class="carrow">→</span>') + '</div></div>';
  if (C.blockedImpact.length) {
    h += '<div class="chainlist"><div class="chaincap">阻塞影响（阻塞任务 → 受影响下游未完成任务数）</div>' + C.blockedImpact.slice(0, 8).map(x =>
      '<button class="irow" data-jump="' + esc(x.id) + '"><span class="idot" style="--ic:var(--st-blocked)"></span><span class="iid">' + esc(x.id) + '</span><span class="ititle">' + esc(x.title) + '</span><span class="imeta">拖住 ' + x.impact + ' 个下游</span></button>').join('') + '</div>';
  }
  h += '</div>';
  return h;
}

/* FlowLens-57：交付预测（ETA）与回归检测——纯函数在 forecast.js，这里只做渲染。 */
function forecastSectionHtml(flow, T, BL, nowMs) {
  const daily = buildDaily(flow, T, BL);
  const eta = forecastEta(remainingCount(flow), daily, nowMs);
  const regs = regressScan(daily, nowMs);
  const dur = h => (h >= 48 ? (h / 24).toFixed(1) + ' 天' : h >= 1 ? h.toFixed(1) + ' 小时' : '不到 1 小时');
  let h = '<div class="isec fcsec"><h4>交付预测 &amp; 回归检测 <em>' + (T.days || 7) + ' 天窗口</em></h4>';
  if (!eta) {
    h += '<div class="iempty">近 7 个完整日没有完成任务样本，暂时算不了交付预测（不编速率）。</div>';
  } else if (!eta.remaining) {
    h += '<div class="iempty">当前没有未完成任务，无需预测。</div>';
  } else {
    h += '<div class="cstat"><div class="cbox"><label>预计清空剩余 ' + eta.remaining + ' 个任务</label><b>约 ' + dur(eta.hours) + '</b>' +
      '<small>按近 ' + eta.days + ' 个完整日吞吐 ' + eta.rate + ' 个/天估算 · 乐观 ' + dur(eta.lowHours) + ' / 悲观 ' + dur(eta.highHours) + '</small></div></div>';
  }
  h += regs.length
    ? '<div class="sdeltas">' + regs.map(r => '<span class="sdelta bad">' + esc(r.text) + '</span>').join('') + '</div>'
    : '<div class="iempty">回归检测：近 3 个完整日对比之前 ' + REG_BASE_DAYS + ' 天，吞吐 / 完成周期 P90 / 积压均未见明显变差。</div>';
  h += '</div>';
  return h;
}

/* FlowLens-53：体检弹窗「本周 vs 上周」——吞吐 / 积压 / 成本（纯函数 weekCompare，口径见 weekcmp.js） */
function weekSectionHtml(flow, nowMs) {
  const R = weekCompare(flow && flow.nodes, nowMs);
  const md = ms => { const d = new Date(ms); return (d.getMonth() + 1) + '-' + d.getDate(); };
  const usd = v => '¥' + (Number(v) || 0).toFixed(2);
  const numD = (d, unit) => (d > 0 ? '+' : '') + d + (unit || '');
  const one = (label, a, b, delta, text, lowerBetter) => {
    const good = delta === 0 ? '' : ((lowerBetter ? delta < 0 : delta > 0) ? 'good' : 'bad');
    return '<span class="sdelta ' + good + '" title="' + esc(label + '：本周 ' + text.cur + ' · 上周 ' + text.prev) + '">' + esc(label + ' ' + text.cur + ' vs ' + text.prev + '（' + text.delta + '）') + '</span>';
  };
  let h = '<div class="isec wksec"><h4>本周 vs 上周 <em>本周 ' + md(R.window.thisFrom) + ' 起 · 上周 ' + md(R.window.lastFrom) + '～' + md(R.window.lastTo) + '</em></h4>';
  h += '<div class="sdeltas">';
  h += one('吞吐', R.throughput.cur, R.throughput.prev, R.throughput.delta, { cur: R.throughput.cur + ' 个完成', prev: R.throughput.prev + ' 个完成', delta: numD(R.throughput.delta, ' 个') }, false);
  h += one('积压', R.backlog.cur, R.backlog.prev, R.backlog.delta, { cur: R.backlog.cur + ' 个未完成', prev: R.backlog.prev + ' 个未完成', delta: numD(R.backlog.delta, ' 个') }, true);
  h += one('成本', R.cost.cur, R.cost.prev, R.cost.delta, { cur: usd(R.cost.cur), prev: usd(R.cost.prev), delta: (R.cost.delta > 0 ? '+' : R.cost.delta < 0 ? '-' : '') + usd(Math.abs(R.cost.delta)) }, true);
  h += '</div>';
  h += '<div class="iempty">吞吐＝窗口内完成的任务数；积压＝现在 vs 上周日 23:59 仍未完成的任务数；成本＝窗口内完成任务的 usage 费用（只算本机有记录的任务）。</div></div>';
  return h;
}

/* 阶段 3 · 洞察页签：六个页签各自守一类区块，切换只显隐不重算 */
let ITAB = 'health';
const ITAB_META = [
  ['health', '体检'], ['trend', '趋势'], ['cost', '费用'],
  ['failsig', '失败指纹'], ['usage', '耗时与用量'], ['brief', 'AI 简报']
];
function insightTabOf(el) {
  const c = ' ' + String((el && el.className) || '') + ' ';
  if (c.includes(' wksec ') || c.includes(' trsec ') || c.includes(' ownsec ')) return 'trend';
  if (c.includes(' costsec ')) return 'cost';
  if (c.includes(' fssec ')) return 'failsig';
  if (c.includes(' uisec ') || c.includes(' usec ')) return 'usage';
  if (c.includes(' aisec ') || c.includes(' brhist ')) return 'brief';
  return 'health';
}
function layoutInsightTabs(body, keepTab) {
  const kids = Array.from(body.children);
  const panes = {};
  for (const [id] of ITAB_META) {
    const p = document.createElement('div');
    p.className = 'itab-pane';
    p.dataset.itab = id;
    panes[id] = p;
  }
  for (const k of kids) panes[insightTabOf(k)].appendChild(k);
  body.innerHTML = '';
  const nav = document.createElement('div');
  nav.className = 'itabbar';
  nav.setAttribute('role', 'tablist');
  nav.innerHTML = ITAB_META.map(([id, label]) => '<button class="itab" role="tab" data-itab="' + id + '" aria-selected="false">' + esc(label) + '</button>').join('');
  body.appendChild(nav);
  for (const [id] of ITAB_META) {
    const p = panes[id];
    if (!p.children.length) p.innerHTML = '<div class="iempty">该页签暂无数据</div>';
    body.appendChild(p);
  }
  nav.addEventListener('click', e => {
    const b = e.target.closest('.itab');
    if (b) setInsightTab(body, b.dataset.itab, true);
  });
  setInsightTab(body, keepTab || ITAB, false);
}
function setInsightTab(body, tab, scroll) {
  if (!ITAB_META.some(([id]) => id === tab)) tab = 'health';
  ITAB = tab;
  if (!body) body = $('#insightBody');
  if (!body) return;
  $$('.itab', body).forEach(b => {
    const on = b.dataset.itab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.itab-pane', body).forEach(p => { p.hidden = p.dataset.itab !== tab; });
  if (scroll) body.scrollTop = 0;
}

/* 阶段 3 · 耗时与用量明细：按负责人 / 模型聚合运行次数、平均耗时、tokens、费用；
   分日 token 与跨项目汇总当前拿不到，明确标不可用，不估算。 */
function usageInsightSectionHtml(flow, nowMs) {
  const R = buildUsageBreakdown(flow && flow.nodes, nowMs, 7);
  const pj = (D && D.project && D.project.name) || st.project || '当前项目';
  const usd = v => '$' + (Number(v) || 0).toFixed(4);
  const dur = ms => (ms == null ? '—' : fsDur(ms));
  const dimTable = (title, list) => {
    let t = '<h4>' + title + ' <em>' + list.length + ' 项</em></h4>';
    if (!list.length) return t + '<div class="iempty">暂无数据</div>';
    t += '<table class="udtable"><thead><tr><th>对象</th><th>任务</th><th>运行</th><th>失败</th><th>平均耗时</th><th>tokens</th><th>缓存读/写</th><th>费用</th></tr></thead><tbody>';
    t += list.map(x => '<tr><td>' + esc(x.key) + '</td><td>' + x.tasks + '</td><td>' + x.runs + '</td><td>' + x.failed +
      '</td><td>' + esc(dur(x.avgMs)) + '</td><td>' + fmtTokens(x.tokens) + '</td><td>' + fmtTokens(x.cacheRead) + ' / ' + fmtTokens(x.cacheWrite) +
      '</td><td>' + esc(usd(x.costUsd)) + '</td></tr>').join('');
    return t + '</tbody></table>';
  };
  let h = '<div class="isec uisec"><h4>耗时与用量明细 <em>当前项目 · 近 ' + R.days + ' 天运行</em></h4>';
  h += '<div class="igrid"><div class="itile"><label>任务 / 运行</label><b>' + R.total.tasks + ' / ' + R.total.runs + '</b><small>失败 run ' + R.total.failed + ' 次</small></div>' +
    '<div class="itile"><label>平均运行耗时</label><b>' + esc(dur(R.total.avgMs)) + '</b><small>有起止时间的 run</small></div>' +
    '<div class="itile"><label>tokens</label><b>' + fmtTokens(R.total.tokens) + '</b><small>缓存读 ' + fmtTokens(R.total.cacheRead) + ' · 缓存写 ' + fmtTokens(R.total.cacheWrite) + '</small></div>' +
    '<div class="itile"><label>费用</label><b>' + esc(usd(R.total.costUsd)) + '</b><small>' + (R.hasUsage ? '任务级 usage 汇总' : '暂无 usage 数据') + '</small></div></div>';
  h += dimTable('按负责人', R.byAssignee);
  h += dimTable('按模型', R.byModel);
  h += '<h4>按项目 <em>当前项目</em></h4><div class="iempty">单项目视图只含「' + esc(pj) + '」；跨项目汇总请切到项目总览。</div>';
  h += '<h4>失败原因排行 <em>按失败任务数</em></h4>';
  h += R.failures.length
    ? '<div class="udfail">' + R.failures.map((x, i) => '<div class="udfrow"><b>' + (i + 1) + '</b><span class="udfcount">×' + x.count + '</span><span class="udftext" title="' + esc(x.reason) + '">' + esc(x.reason) + '</span></div>').join('') + '</div>'
    : '<div class="iempty">近 7 天没有记录到失败原因</div>';
  const maxRuns = Math.max(1, ...R.daily.map(d => d.runs));
  h += '<h4>近 ' + R.days + ' 天运行趋势</h4><div class="udays">' + R.daily.map(d =>
    '<div class="uday" title="' + esc(d.key + '：运行 ' + d.runs + ' · 失败 ' + d.failed + ' · 平均 ' + dur(d.avgMs)) + '">' +
      '<span class="udbar"><i style="height:' + Math.max(4, Math.round(d.runs / maxRuns * 100)) + '%"></i></span>' +
      '<b>' + d.runs + '</b><small>' + esc(d.key.slice(5)) + '</small><em>' + esc(dur(d.avgMs)) + '</em></div>').join('') + '</div>';
  h += '<div class="iempty">分日 tokens 趋势：不可用（任务级 usage 只有累计值，无法可靠拆分到天）；分日费用与缓存见「费用」页签的 30 天趋势。</div>';
  h += '</div>';
  return h;
}

/* AI 简报归档：本机生成过的周报历史 */
function briefArchiveHtml() {
  if (!BRIEF_HIST.length) return '<div class="isec brhist"><h4>简报归档 <em>本机历史</em></h4><div class="iempty">还没有归档记录（每次生成周报 / 驻留简报后会记一条，最多 ' + BRIEF_HIST_MAX + ' 条）</div></div>';
  return '<div class="isec brhist"><h4>简报归档 <em>' + BRIEF_HIST.length + ' 条 · 最多 ' + BRIEF_HIST_MAX + ' 条</em></h4>' +
    BRIEF_HIST.map(r => r.text
      ? '<details class="bhitem"><summary title="' + esc((r.board || '') + ' / ' + (r.project || '') + (r.path ? ' · ' + r.path : '')) + '">' + esc(briefHistText(r)) + '</summary><pre>' + esc(r.text) + '</pre></details>'
      : '<div class="bhitem shitem">' + esc(briefHistText(r)) + '</div>').join('') + '</div>';
}

function openInsights(tab) {
  if (tab && ['health', 'trend', 'cost', 'failsig', 'usage', 'brief'].includes(tab)) ITAB = tab;
  if (!D) { toast('数据还没加载好'); return; }
  closeMenu();
  const nowMs = Date.now();
  const I = computeInsights(D, nowMs);
  const B = computeBottlenecks(D, nowMs);
  const curBoard = D.board || st.board || '', curProj = st.project || (D.project && D.project.id) || '';
  resetAiBriefIfMoved(); /* 换看板 / 项目：旧周报结果清空，在途请求作废 */
  const snap = makeSnapshot(curBoard, curProj, I, nowMs);
  const prevList = snapshotsFor(SNAPS, curBoard, curProj);
  const prev = prevList[0] || null;
  let snapped = false;
  if (!prev || !sameMetrics(prev, snap)) { SNAPS = pushSnapshot(SNAPS, snap); saveSnaps(); snapped = true; }
  const hist = snapshotsFor(SNAPS, curBoard, curProj).slice(0, 5);
  const T = computeTrends(D, nowMs, TREND_DAYS);
  const C = cycleStats(D.nodes || [], TREND_DAYS, nowMs);
  const BL = backlogSeries(D.nodes || [], TREND_DAYS, nowMs);
  // 切窗口是整块重渲染：弹窗已开着时保留滚动位置，重新打开则回到顶部
  const prevScroll = ($('#insightMask') && !$('#insightMask').hidden && $('#insightBody')) ? $('#insightBody').scrollTop : 0;
  const sub = (D.board || st.board || '') + ' / ' + ((D.project && D.project.name) || st.project || '') +
    ' · 共 ' + I.total + ' 个任务（不含归档 · 不含项目外）' + (lastSyncAt ? ' · 更新于 ' + rel(lastSyncAt) : '');
  $('#insightSub').textContent = sub;
  const rows = (arr, render, empty) => arr.length ? arr.map(render).join('') : '<div class="iempty">' + empty + '</div>';
  let h = '<div class="isec snapsec"><h4>体检快照 · 对比上次 <em>' + (snapped ? '已记录新快照' : '指标无变化') + '</em><button class="sbtn" id="snapClear" title="清空当前项目的本机快照历史">清空历史</button></h4>';
  if (!prev) {
    h += '<div class="iempty">已在本机记录首个快照；下次打开会对比完成率 / 执行 / 阻塞 / 返工 / 耗时变化。</div>';
  } else {
    const d = diffSnapshot(prev, snap);
    h += '<div class="snapmeta">上次 ' + esc(rel(prev.ts)) + '：' + prev.done + '/' + prev.total + ' 完成 · ' + prev.running + ' 执行 · ' + prev.blocked + ' 阻塞</div>';
    h += '<div class="sdeltas">' + (d.length ? d.map(x => '<span class="sdelta ' + (x.good ? 'good' : 'bad') + '">' + esc(x.text) + '</span>').join('') : '<span class="sdelta">各项指标与上次一致</span>') + '</div>';
  }
  if (hist.length > 1) {
    h += '<div class="snaphist"><span>历史</span>' + hist.map(s => '<span class="shitem" title="' + esc(s.done + '/' + s.total + ' 完成 · ' + s.running + ' 执行 · ' + s.blocked + ' 阻塞') + '">' + esc(rel(s.ts)) + ' · ' + s.done + '/' + s.total + '</span>').join('') + '</div>';
  }
  h += '</div>';
  h += weekSectionHtml(D, Date.now());
  h += '<div class="igrid">';
  h += '<div class="itile' + (I.pct >= 100 ? ' ok' : '') + '"><label>完成率</label><b>' + I.pct + '%</b><small>' + I.done + ' / ' + I.total + ' 已完成 · 待审 ' + I.review + '</small></div>';
  h += '<div class="itile"><label>平均交付耗时</label><b>' + (I.avgDur != null ? fsDur(I.avgDur) : '—') + '</b><small>已完成且含起止时间的任务</small></div>';
  h += '<div class="itile' + (I.maxRun != null ? ' warn' : '') + '"><label>最长执行中</label><b>' + (I.maxRun != null ? fsDur(I.maxRun) : '—') + '</b><small>' + (I.runningCount ? I.runningCount + ' 个任务正在执行' : '当前没有执行中任务') + '</small></div>';
  h += '<div class="itile' + (I.retryCount ? ' bad' : '') + '"><label>返工热点</label><b>' + I.retryCount + ' 个</b><small>累计失败 run ' + I.retryRuns + ' 次</small></div>';
  h += '</div>';
  h += trendSectionHtml(T, C, BL);
  h += forecastSectionHtml(D, T, BL, nowMs);
  h += costTrendSectionHtml();
  h += stallSectionHtml();
  h += failsigSectionHtml();
  h += doctorSectionHtml();
  h += chainSectionHtml(D);
  h += '<div class="isec ownsec"><h4>负责人负载 <em>' + T.owners.length + ' 人</em></h4>' + (T.owners.length
    ? T.owners.slice(0, 10).map(o => '<div class="towner"><div class="tname">' + esc(o.name) + '</div><div class="tmeta">执行 ' + o.running + ' · 阻塞 ' + o.blocked + ' · 待办 ' + o.pending + ' · ' + T.days + ' 天完成 ' + o.done7d + '</div><div class="tspark">' +
      o.daily.map((c, i) => '<i style="height:' + Math.max(8, Math.round(c / T.maxOwnerDay * 100)) + '%" title="' + esc(T.buckets[i].label + '：' + c) + '"></i>').join('') + '</div></div>').join('')
    : '<div class="iempty">没有可统计的负责人数据</div>') + '</div>';
  h += '<div class="isec"><h4>正在执行 <em>' + I.running.length + '</em></h4>' + rows(I.running.slice(0, 5), n =>
    '<button class="irow" data-jump="' + esc(n.id) + '"><span class="idot" style="--ic:var(--st-running)"></span><span class="iid">' + esc(n.id) + '</span><span class="ititle">' + esc(n.title) + '</span><span class="imeta">已运行 ' + fsDur(n.elapsed) + (n.assignee ? ' · ' + esc(n.assignee) : '') + '</span></button>', '没有任务在执行') + '</div>';
  h += '<div class="isec"><h4>阻塞 / 卡点 <em>' + I.blocked.length + '</em></h4>' + rows(I.blocked.slice(0, 5), n =>
    '<button class="irow" data-jump="' + esc(n.id) + '" title="' + esc(n.reason || '') + '"><span class="idot" style="--ic:var(--st-blocked)"></span><span class="iid">' + esc(n.id) + '</span><span class="ititle">' + esc(n.title) + '</span><span class="ierr">' + esc(n.reason || '') + '</span><span class="imeta">' + [(n.since != null ? '已卡 ' + fsDur(n.since) : ''), (n.impact ? '影响 ' + n.impact + ' 下游' : '')].filter(Boolean).join(' · ') + '</span></button>', '没有阻塞任务 ✓') + '</div>';
  h += '<div class="isec"><h4>返工热点 <em>' + I.retryCount + '</em></h4>' + rows(I.retries.slice(0, 5), n =>
    '<button class="irow" data-jump="' + esc(n.id) + '" title="' + esc(n.error || '') + '"><span class="idot" style="--ic:var(--st-blocked)"></span><span class="iid">' + esc(n.id) + '</span><span class="ititle">' + esc(n.title) + '</span><span class="ierr">' + esc(n.error || '—') + '</span><span class="imeta">⚠ ' + n.failures + ' 次失败</span></button>', '没有失败记录') + '</div>';
  h += bottleneckSectionHtml(B);
  if (I.critical.length > 0) {
    h += '<div class="isec"><h4>关键路径 · 剩余最长链 <em>' + I.critical.length + ' 步</em></h4><div class="cpath">';
    I.critical.ids.forEach((id, i) => {
      const n = NM.get(id);
      if (i) h += '<span class="carrow">→</span>';
      h += '<button class="cstep" data-jump="' + esc(id) + '" style="--cc:var(--st-' + (n && n.status ? n.status : 'archived') + ')" title="' + esc(n ? n.title : '') + '"><i></i><b>' + esc(id) + '</b>' + (n ? esc(statusLabel(n)) : '') + '</button>';
    });
    h += '</div></div>';
  }
  if (I.anomalies.length) {
    h += '<div class="isec"><h4>数据检查 <em>' + I.anomalies.length + '</em></h4>' + I.anomalies.map(a => {
      const first = a.ids && a.ids.length ? a.ids[0] : '';
      const extra = a.ids && a.ids.length > 1 ? ' — ' + a.ids.slice(1, 4).join('、') + (a.ids.length > 4 ? ' 等' + a.ids.length + '个' : '') : '';
      return '<button class="irow warn" ' + (first ? 'data-jump="' + esc(first) + '"' : 'disabled') + '><span class="idot" style="--ic:var(--st-blocked)"></span><span class="ititle">' + esc(a.text) + '</span><span class="ierr">' + esc(first ? first + extra : '') + '</span><span class="imeta">检查</span></button>';
    }).join('') + '</div>';
  } else {
    h += '<div class="isec"><h4>数据检查 <em>0</em></h4><div class="iempty">依赖图无循环、无悬空引用、无异常状态 ✓</div></div>';
  }
  h += usageInsightSectionHtml(D, nowMs);
  h += usageSectionHtml();
  h += '<div class="isec"><h4>下一步可开工 <em>' + I.next.length + '</em></h4>' + rows(I.next, n =>
    '<button class="irow" data-jump="' + esc(n.id) + '"><span class="idot" style="--ic:var(--st-' + n.status + ')"></span><span class="iid">' + esc(n.id) + '</span><span class="ititle">' + esc(n.title) + '</span><span class="imeta">' + esc(statusLabel(n)) + ' · ' + (n.pending.length ? ('等 ' + n.pending.length + ' 个上游') : '上游已满足') + '</span></button>', '没有待办任务') + '</div>';
  h += aiBriefSectionHtml(); /* AI 周报：远程 / 浏览器预览返回空串（整块不渲染） */
  h += briefArchiveHtml();
  $('#insightBody').innerHTML = h;
  layoutInsightTabs($('#insightBody'), ITAB);
  if (prevScroll) $('#insightBody').scrollTop = prevScroll;
  bindAiBrief();
  bindDoctorUi();
  bindStallUi();
  bindFailsigUi();
  loadDoctor();
  loadCostTrend();
  pollStall(true);
  pollFailsig(true);
  lastInsights = I;
  $$('#insightBody [data-tdays]').forEach(b => b.addEventListener('click', () => {
    const want = Number(b.dataset.tdays) === 30 ? 30 : 7;
    if (want === TREND_DAYS) return;
    setTrendDays(want);
    openInsights();
  }));
  const sc = $('#snapClear');
  if (sc) sc.addEventListener('click', () => {
    SNAPS = SNAPS.filter(s => !(s.board === curBoard && s.project === curProj));
    saveSnaps(); toast('已清空这个项目的快照历史');
    openInsights();
  });
  $$('#insightBody [data-jump]').forEach(b => b.addEventListener('click', () => { navigate('tasks'); closeInsights(false); requestAnimationFrame(() => jumpToNode(b.dataset.jump)); }));
  $('#insightMask').hidden = false;
  showPage('insights');
}
function insightsSummaryText(I) {
  const lines = [];
  lines.push('FlowLens 项目体检 · ' + (D.board || st.board || '') + ' / ' + ((D.project && D.project.name) || st.project || ''));
  lines.push('完成率 ' + I.pct + '%（' + I.done + '/' + I.total + '）' + (I.avgDur != null ? ' · 平均交付 ' + fsDur(I.avgDur) : '') + (I.runningCount ? ' · ' + I.runningCount + ' 个执行中' : ''));
  if (I.running.length) lines.push('正在执行：' + I.running.map(n => n.id + ' ' + n.title + '（已运行 ' + fsDur(n.elapsed) + '）').join('；'));
  if (I.blocked.length) lines.push('阻塞卡点：' + I.blocked.map(n => n.id + ' ' + n.title + '（' + (n.reason || '等待处理') + (n.impact ? '，影响 ' + n.impact + ' 个下游' : '') + '）').join('；'));
  if (I.retries.length) lines.push('返工热点：' + I.retries.map(n => n.id + ' 失败 ' + n.failures + ' 次').join('；'));
  const B = computeBottlenecks(D, Date.now());
  if (B.blocked.length) lines.push('瓶颈原因：' + B.blocked.map(b => b.reason + ' ×' + b.count + '（平均 ' + fsDur(b.avgWaitMs) + '）').join('；'));
  if (B.reworks.length) lines.push('返工聚类：' + B.reworks.map(r => r.id + ' 运行 ' + r.runs + ' 次 / 失败 ' + r.failures + ' 次' + (r.topErr ? '（' + r.topErr + '）' : '')).join('；'));
  const tNow = Date.now();
  const TS = computeTrends(D, tNow, TREND_DAYS);
  const CS = cycleStats((D && D.nodes) || [], TREND_DAYS, tNow);
  const BS = backlogSeries((D && D.nodes) || [], TREND_DAYS, tNow);
  lines.push('近 ' + TS.days + ' 天趋势：完成 ' + TS.totalDone + ' 个' +
    (CS.medianMs != null ? ' · 周期中位数 ' + fsDur(CS.medianMs) + (CS.p90Ms != null ? '（P90 ' + fsDur(CS.p90Ms) + '）' : '') : '') +
    ' · 当前积压 ' + (BS.length ? BS[BS.length - 1].open : 0) + ' 个');
  if (I.critical.length > 1) lines.push('关键路径：' + I.critical.ids.join(' → '));
  if (I.next.length) lines.push('下一步：' + I.next.map(n => n.id + ' ' + n.title).join('；'));
  if (I.anomalies.length) lines.push('数据检查：' + I.anomalies.map(a => a.text).join('；'));
  return lines.join('\n');
}
function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) { return false; }
}
function copyText(text) {
  return new Promise((resolve, reject) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => resolve(true), () => { legacyCopy(text) ? resolve(true) : reject(new Error('剪贴板不可用')); });
      return;
    }
    legacyCopy(text) ? resolve(true) : reject(new Error('剪贴板不可用'));
  });
}

/* ---------- FlowLens-47 时间线回放（只读 · 纯前端在内存重建历史快照，不写库不发请求） ----------
   进入：筛选栏「◷ 回放」→ 底部时间轴（起止 = 最早/最新事件）；空格播放/暂停，倍速 1×/2×/4×/8×；
   节点按当时状态着色、被阻塞节点的入边标红、右侧列出该时刻之前最近 ≤20 条事件；Esc 退出并还原当前状态。 */
const RP = { on: false, timeline: [], range: { min: 0, max: 0 }, t: 0, playing: false, speed: 1, timer: 0, last: 0 };
const RP_LABELS = { todo: '待办', ready: '就绪', running: '执行中', blocked: '阻塞', review: '待审', done: '已完成', archived: '已归档', cancelled: '已取消' };
const RP_FULL_SECS = 60; /* 1× 倍速走完全程的秒数 */
function replayLabelOf(s) { return (STATUS[s] && STATUS[s][0]) || RP_LABELS[s] || s || '—'; }

function bindReplayUi() {
  const rb = $('#replayBtn');
  if (rb) rb.addEventListener('click', e => { e.stopPropagation(); if (RP.on) exitReplay(); else enterReplay(); });
  const play = $('#rpPlay');
  if (play) play.addEventListener('click', () => replayToggle());
  const sp = $('#rpSpeed');
  if (sp) sp.addEventListener('click', () => { RP.speed = nextSpeed(RP.speed); sp.textContent = RP.speed + '×'; });
  const rg = $('#rpRange');
  if (rg) rg.addEventListener('input', () => { replayPause(); replaySeek(posToT(Number(rg.value) / 1000, RP.range)); });
  const ex = $('#rpExit');
  if (ex) ex.addEventListener('click', () => exitReplay());
  const list = $('#rpList');
  if (list) list.addEventListener('click', e => { const b = e.target.closest('[data-jump]'); if (b) jumpToNode(b.dataset.jump); });
}

function enterReplay() {
  if (!D || !D.nodes || !D.nodes.length) { toast('没有可回放的任务'); return false; }
  const tl = buildReplayTimeline(D.nodes);
  if (!tl.length) { toast('没有带时间戳的任务事件可回放'); return false; }
  RP.timeline = tl;
  RP.range = replayRange(tl);
  RP.t = RP.range.min;
  RP.speed = 1;
  RP.playing = false;
  RP.on = true;
  document.body.classList.add('replaying');
  const bar = $('#replayBar'); if (bar) bar.hidden = false;
  const side = $('#rpSide'); if (side) side.hidden = false;
  const rb = $('#replayBtn'); if (rb) rb.classList.add('on');
  const sp = $('#rpSpeed'); if (sp) sp.textContent = '1×';
  replayPaint();
  return true;
}

function exitReplay(keepData) {
  if (!RP.on) return false;
  replayPause();
  RP.on = false;
  document.body.classList.remove('replaying');
  const bar = $('#replayBar'); if (bar) bar.hidden = true;
  const side = $('#rpSide'); if (side) side.hidden = true;
  const rb = $('#replayBtn'); if (rb) rb.classList.remove('on');
  if (!keepData) { buildNodes(); relayout(false); }
  return true;
}

function replayToggle() { if (RP.playing) replayPause(); else replayPlay(); }

function replayPlay() {
  if (!RP.on || RP.playing) return;
  if (RP.t >= RP.range.max) RP.t = RP.range.min;
  RP.playing = true;
  RP.last = performance.now();
  const pb = $('#rpPlay'); if (pb) { pb.textContent = '❚❚'; pb.setAttribute('aria-label', '暂停'); }
  RP.timer = setInterval(replayTick, 100);
}

function replayPause() {
  if (RP.timer) { clearInterval(RP.timer); RP.timer = 0; }
  RP.playing = false;
  const pb = $('#rpPlay'); if (pb) { pb.textContent = '▶'; pb.setAttribute('aria-label', '播放'); }
}

function replayTick() {
  const now = performance.now();
  const dt = Math.max(0, (now - RP.last) / 1000);
  RP.last = now;
  const span = RP.range.max - RP.range.min;
  const next = RP.t + (span / RP_FULL_SECS) * RP.speed * dt;
  if (next >= RP.range.max) { replaySeek(RP.range.max); replayPause(); return; }
  replaySeek(next);
}

function replaySeek(t) {
  if (!RP.on) return;
  RP.t = Math.max(RP.range.min, Math.min(RP.range.max, Math.round(t)));
  replayPaint();
}

function replayPaint() {
  if (!RP.on || !D) return;
  const snap = snapshotAt(RP.timeline, RP.t, D.nodes);
  RP.snap = snap;
  for (const [id, el] of els) {
    if (id.startsWith('agg:')) continue;
    const n = NM.get(id);
    if (!n) continue;
    const s = snap.statuses[id] || n.status;
    const dim = el.classList.contains('dim'), sel = el.classList.contains('sel');
    el.className = 'node st-' + s + (s === 'running' ? ' running' : '') + (n.boundary ? ' boundary' : '') + (n.orphan ? ' orphan' : '') + (s !== n.status ? ' rp-diff' : '') + (dim ? ' dim' : '') + (sel ? ' sel' : '');
    const pill = el.querySelector('.pill');
    if (pill) pill.innerHTML = '<i class="pdot"></i>' + esc(replayLabelOf(s));
    el.setAttribute('aria-label', replayLabelOf(s) + ' ' + id + ' ' + (n.title || ''));
  }
  const mark = new Set(replayBlockedEdges([...edgeEls.keys()], snap.blocked));
  for (const [k, p] of edgeEls) p.classList.toggle('rp-blk', mark.has(k));
  const rg = $('#rpRange');
  if (rg) rg.value = String(Math.round(tToPos(RP.t, RP.range) * 1000));
  const tt = $('#rpTime');
  if (tt) tt.textContent = fmtReplayClock(RP.t) + ' · 起 ' + fmtReplayClock(RP.range.min) + ' → 止 ' + fmtReplayClock(RP.range.max);
  const sm = $('#rpSum');
  if (sm) sm.textContent = replaySummary(snap.statuses);
  const evs = recentAt(RP.timeline, RP.t, 20);
  const rc = $('#rpCount');
  if (rc) rc.textContent = evs.length ? '最近 ' + evs.length + ' 条' : '';
  const list = $('#rpList');
  if (list) {
    list.innerHTML = evs.length ? evs.map(e => '<button class="rpev" data-jump="' + esc(e.taskId) + '" title="' + esc(e.title + ' · ' + (e.detail || e.label)) + '">' +
      '<span class="rpt">' + esc(fmtReplayClock(e.ts)) + '</span><span class="rpk">' + esc(e.label) + '</span>' +
      '<span class="rpid">' + esc(e.taskId) + '</span><span class="rptl">' + esc(e.title) + '</span>' +
      (e.detail ? '<span class="rpd">' + esc(e.detail) + '</span>' : '') + '</button>').join('') : '<div class="rpnone">这个时刻之前还没有事件</div>';
  }
}

/* ---------- FlowLens-48 只读查询台（本机模式；前端只展示，安全守卫在 Rust query.rs） ---------- */
let QRES = null;      /* 最近一次查询结果 */
let QHIST = [];       /* 本次会话的查询历史（最新在前，≤8 条） */
let QBUSY = false;

function queryTarget() { const s = $('#queryTarget'); return s ? s.value : 'board'; }

function fillQueryTemplates() {
  const tp = $('#queryTpl'); if (!tp) return;
  tp.innerHTML = '';
  queryTemplates(queryTarget()).forEach((x, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = x.name; tp.appendChild(o); });
}

function paintQueryHist() {
  const h = $('#queryHist'); if (!h) return;
  h.innerHTML = '<option value="">历史查询…</option>' + QHIST.map(x => '<option value="' + esc(x) + '">' + esc(x.length > 46 ? x.slice(0, 46) + '…' : x) + '</option>').join('');
  h.disabled = !QHIST.length;
}

function openQuery() {
  if (CUR_MODE === 'remote') { toast('远程模式下只读：只读查询台仅本机模式可用'); return; }
  const m = $('#queryMask'); if (!m) return;
  closeMenu();
  const ts = $('#queryTarget');
  if (ts && !ts.options.length) {
    for (const t of QUERY_TARGETS) { const o = document.createElement('option'); o.value = t.value; o.textContent = t.label; ts.appendChild(o); }
    ts.value = 'board';
  }
  fillQueryTemplates();
  const ta = $('#querySql');
  if (ta && !ta.value.trim()) ta.value = queryTemplate(queryTarget(), 0);
  paintQueryHint();
  m.hidden = false;
  setTimeout(() => { if (ta) ta.focus(); }, 30);
}
function closeQuery() { const m = $('#queryMask'); if (m) m.hidden = true; }
function paintQueryHint() {
  const h = $('#queryHint'), ta = $('#querySql');
  if (h && ta) h.textContent = queryHint(ta.value);
}

function paintQueryResult(res) {
  QRES = res;
  const stat = $('#queryStat'), tw = $('#queryTableWrap'), tb = $('#queryTable'), csv = $('#queryCsvBtn');
  if (!res) { if (stat) stat.textContent = ''; if (csv) csv.disabled = true; return; }
  if (res.err) {
    if (stat) { stat.textContent = querySummary(res); stat.className = 'qstat bad'; }
    if (tw) tw.innerHTML = '<div class="qerr">' + esc(queryErrorText(res)) + '</div>';
    if (csv) csv.disabled = true;
    return;
  }
  const cols = res.columns || [], rows = res.rows || [];
  if (stat) { stat.textContent = querySummary(res) + ' · ' + (res.dbLabel || ''); stat.className = 'qstat' + (res.truncated ? ' warn' : ''); }
  if (csv) csv.disabled = !cols.length;
  if (!tb || !tw) return;
  const kinds = queryColKind(cols, rows);
  let h = '<thead><tr>' + cols.map((c, i) => '<th' + (kinds[i].num ? ' class="num"' : '') + '>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>';
  if (!rows.length) h += '<tr><td class="qempty" colspan="' + Math.max(cols.length, 1) + '">没有匹配的行</td></tr>';
  for (const r of rows) {
    h += '<tr>' + cols.map((_, i) => {
      const v = r[i] === undefined ? '' : String(r[i]);
      const cls = kinds[i].num ? 'num' : (kinds[i].wide ? 'wide' : '');
      return '<td' + (cls ? ' class="' + cls + '"' : '') + ' title="' + esc(v.slice(0, 300)) + '">' + esc(v) + '</td>';
    }).join('') + '</tr>';
  }
  h += '</tbody>';
  tb.innerHTML = h;
  tw.scrollTop = 0;
}

async function runQueryNow() {
  if (QBUSY) return;
  const ta = $('#querySql'), sql = ta ? ta.value : '';
  if (queryHint(sql)) { paintQueryHint(); if (ta) ta.focus(); return; }
  QBUSY = true;
  const btn = $('#queryRunBtn'), stat = $('#queryStat');
  if (btn) { btn.disabled = true; btn.textContent = '执行中…'; }
  if (stat) { stat.textContent = '执行中…'; stat.className = 'qstat'; }
  const target = queryTarget();
  try {
    const res = await invoke('run_query', { target: target, board: st.board || '', sql: sql });
    paintQueryResult(res);
    if (res && !res.err) { QHIST = queryHistAdd(QHIST, sql); paintQueryHist(); }
  } catch (e) {
    paintQueryResult({ err: '执行失败：' + msgOf(e), elapsedMs: 0, target: target, dbLabel: '', sql: sql });
  } finally {
    QBUSY = false;
    if (btn) { btn.disabled = false; btn.textContent = '执行 ⌘↵'; }
  }
}

async function exportQueryCsv() {
  if (!QRES || QRES.err || !(QRES.columns || []).length) { toast('还没有可导出的结果'); return; }
  try {
    const name = queryCsvName(queryTarget(), st.board || 'default', new Date());
    const path = await invoke('save_text_export', { text: queryCsv(QRES), fileName: name });
    toast('已导出 CSV：' + path);
  } catch (e) { toast('导出失败：' + msgOf(e)); }
}

function bindQueryUi() {
  const qb = $('#advancedQueryBtn'); if (qb) qb.addEventListener('click', e => { e.stopPropagation(); openQuery(); });
  const qm = $('#queryMask'); if (qm) qm.addEventListener('pointerdown', e => { if (e.target === qm) closeQuery(); });
  const x = $('#queryX'); if (x) x.addEventListener('click', closeQuery);
  const run = $('#queryRunBtn'); if (run) run.addEventListener('click', runQueryNow);
  const csv = $('#queryCsvBtn'); if (csv) csv.addEventListener('click', exportQueryCsv);
  const ts = $('#queryTarget');
  if (ts) ts.addEventListener('change', () => {
    const ta = $('#querySql'); if (ta) ta.value = queryTemplate(queryTarget(), 0);
    fillQueryTemplates(); paintQueryHint(); paintQueryResult(null);
  });
  const tp = $('#queryTpl');
  if (tp) tp.addEventListener('change', () => { const ta = $('#querySql'); if (ta) ta.value = queryTemplate(queryTarget(), Number(tp.value) || 0); paintQueryHint(); });
  const hh = $('#queryHist');
  if (hh) hh.addEventListener('change', () => { if (hh.value) { const ta = $('#querySql'); if (ta) ta.value = hh.value; hh.value = ''; paintQueryHint(); } });
  const ta = $('#querySql');
  if (ta) {
    ta.addEventListener('input', paintQueryHint);
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); runQueryNow(); } });
  }
}

window.__flow = { st: st, L: () => L, fit: fit, selectNode: selectNode, relayout: relayout, focusRunning: focusRunning, poll: poll, pollNow: refreshNow, poller: poller, openPollMenu: openPollMenu, exportPng: exportPng, exportSvgDiagram: exportSvgDiagram, exportMarkdownReport: exportMarkdownReport, exportMermaidDiagram: exportMermaidDiagram, exportCsvTable: exportCsvTable, exportHtmlReport: exportHtmlReport, openInsights: openInsights, closeInsights: closeInsights, openAlerts: openAlerts, openStall: openStall, closeStall: closeStall, pollStall: pollStall, pollFailsig: pollFailsig, focusFailGroup: focusFailGroup, clearFocus: clearFocus, openPortfolio: openPortfolio, jumpToNode: jumpToNode, setMinimap: setMinimap, setView: setView, renderTimeline: renderTimeline, setLayout: setLayout, generateBrief: generateBrief, maybeAutoBrief: maybeAutoBrief, replay: { enter: enterReplay, exit: exitReplay, seek: replaySeek, toggle: replayToggle, timeline: () => RP.timeline, snap: () => RP.snap, state: () => ({ on: RP.on, t: RP.t, playing: RP.playing, speed: RP.speed, min: RP.range.min, max: RP.range.max, n: RP.timeline.length }) }, search: { parse: parseSearch, match: (n, q) => matchSearch(n, parseSearch(q)), summary: q => searchSummary(parseSearch(q)) },
  audit: { list: () => AUDIT_LIST, reload: loadAudit },
  hits: { list: () => HITS, clear: () => { HITS = []; saveHits(); renderHits(); }, render: renderHits, load: arr => { HITS = parseHits(arr); renderHits(); } },
  doctor: { html: () => doctorInnerHtml(), set: r => { DOCTOR = r; paintDoctor(); }, reload: loadDoctor }, week: { compare: () => weekCompare(D ? D.nodes : [], Date.now()), hist: () => BRIEF_HIST, pushHist: rec => { BRIEF_HIST = pushBriefHist(BRIEF_HIST, rec); saveBriefHist(); renderBriefHist(); return BRIEF_HIST; }, setHist: arr => { BRIEF_HIST = parseBriefHist(arr); saveBriefHist(); renderBriefHist(); return BRIEF_HIST; } },
  perf: {
    measure: d => { const t0 = performance.now(); apply(d, true); const ms = performance.now() - t0; return { ms: Math.round(ms * 10) / 10, vis: (L.vis || []).length, bigAgg: (L.bigAgg || 0), collapsed: (L.collapsed || 0) }; },
    state: () => ({ total: D ? D.nodes.length : 0, vis: (L.vis || []).length, bigAgg: (L.bigAgg || 0), collapsed: (L.collapsed || 0) })
  },
  logs: { state: () => (LOGS ? { taskId: LOGS.taskId, offset: LOGS.offset || 0, size: LOGS.size || 0, len: (LOGS.text || '').length, truncated: !!LOGS.truncated } : null), poll: pollLogs },
  query: { open: openQuery, close: closeQuery, run: runQueryNow, state: () => ({ open: !!($('#queryMask') && !$('#queryMask').hidden), target: queryTarget(), res: QRES }) }, lkState: () => ({ dragging: !!LK, pop: LKC ? { kind: LKC.kind, parent: LKC.parent, child: LKC.child, busy: LKC.busy, err: LKC.err } : null }), get data() { return D; } };
boot();
