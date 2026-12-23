/* 真实 WKWebView CSP 逐页核查探针（web_probe.rs 在 FLOWLENS_WEB_PROBE 设置时注入到隐藏窗口 win-probe）。
 * 作为 WKUserScript 在页面脚本之前执行：先采集 securitypolicyviolation / 未捕获错误 / console.error，
 * 再按序点过主导航、任务三视图、洞察 6 页签、动态弹层、设置 7 页签，写报告（web_probe_report），
 * 最后用内联 <script> 探针确认这条采集链路在真实里真能拿到违规（script-src 'self' 应拦住）。
 * 只在测试时运行：不设 FLOWLENS_WEB_PROBE 就没有这个窗口，本脚本也不存在。 */
(function () {
  if (window.__FL_WEB_PROBE__) return;
  window.__FL_WEB_PROBE__ = true;

  var R = {
    startedAt: new Date().toISOString(),
    href: String(location.href),
    violations: [],
    globalErrors: [],
    consoleErrors: [],
    steps: [],
    shots: [],
    inlineProbe: { violations: 0, executed: false },
    done: false,
  };
  function push(list, item, cap) { if (list.length < cap) list.push(item); }

  var armed = false;
  document.addEventListener('securitypolicyviolation', function (e) {
    var item = {
      directive: e.effectiveDirective || e.violatedDirective || '',
      blocked: String(e.blockedURI || '').slice(0, 200),
      source: String(e.sourceFile || '').slice(0, 200),
      line: e.lineNumber || 0,
      col: e.columnNumber || 0,
      sample: String(e.sample || '').slice(0, 200),
    };
    if (armed) R.inlineProbe.violations += 1;
    else push(R.violations, item, 50);
  }, true);

  var origError = console.error ? console.error.bind(console) : function () {};
  console.error = function () {
    try {
      var msg = Array.prototype.map.call(arguments, function (x) { return String(x && x.stack ? x.stack : x); }).join(' ').slice(0, 400);
      push(R.consoleErrors, msg, 30);
    } catch (_) {}
    return origError.apply(null, arguments);
  };
  window.addEventListener('error', function (e) {
    try {
      var t = e && e.target;
      if (t && t !== window && t.tagName) {
        push(R.globalErrors, { kind: 'resource', tag: String(t.tagName), url: String(t.src || t.href || '').slice(0, 200) }, 30);
      } else {
        push(R.globalErrors, { kind: 'error', msg: String(e.message || '').slice(0, 300), src: String(e.filename || '').slice(0, 200), line: e.lineno || 0 }, 30);
      }
    } catch (_) {}
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    try {
      var r = e && e.reason;
      push(R.globalErrors, { kind: 'rejection', msg: String(r && r.stack ? r.stack : r).slice(0, 300) }, 30);
    } catch (_) {}
  });

  function report() {
    try {
      var iv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
      if (iv) iv('web_probe_report', { payload: JSON.stringify(R) }).catch(function () {});
    } catch (_) {}
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  // 真实 WKWebView 自己 takeSnapshot（macOS 原生），存 <报告>.shots/<name>.png；失败只记不抛。
  async function shot(name, wait) {
    try {
      var iv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
      if (!iv) throw new Error('invoke 不可用');
      await iv('web_probe_shot', { name: name });
      R.shots.push({ name: name, ok: true });
    } catch (e) {
      R.shots.push({ name: name, ok: false, err: String((e && e.message) || e).slice(0, 200) });
    }
    await sleep(wait == null ? 350 : wait);
  }
  function click(sel) {
    var el = document.querySelector(sel);
    if (!el) return false;
    try { el.click(); return true; } catch (_) { return false; }
  }
  async function waitFor(sel, ms) {
    var t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (document.querySelector(sel)) return true;
      await sleep(250);
    }
    return false;
  }
  async function step(name, fn, wait) {
    var ok = false, err = null;
    try { ok = !!(await fn()); } catch (e) { err = String((e && e.message) || e).slice(0, 200); }
    R.steps.push({ name: name, ok: ok, err: err });
    await sleep(wait == null ? 700 : wait);
    report();
  }

  async function walk() {
    await waitFor('#pageCommand:not([hidden])', 20000);
    await waitFor('#pageCommand .cmd-wrap', 20000);
    await step('command', function () { return click('#navCommand'); }, 2500);
    await shot('command');

    await step('tasks', function () { return click('#navTasks'); }, 1500);
    await step('tasks-timeline', function () { return click('#viewTimelineBtn'); }, 700);
    await shot('tasks-timeline');
    await step('tasks-table', function () { return click('#viewTableBtn'); }, 700);
    await shot('tasks-table');
    await step('tasks-flow', function () { return click('#viewFlowBtn'); }, 700);
    await shot('tasks-flow');

    await step('agents', function () { return click('#agentBtn'); }, 1500);
    await shot('agents');
    await step('inbox', function () { return click('#navInbox'); }, 1200);
    await shot('inbox');

    await step('insights', function () { return click('#navInsights'); }, 1200);
    var itabs = ['health', 'trend', 'cost', 'failsig', 'usage', 'brief'];
    for (var i = 0; i < itabs.length; i++) {
      var id = itabs[i];
      await step('insights-' + id, function () { return click('.itabbar .itab[data-itab="' + id + '"]'); }, 1400);
      await shot('insights-' + id);
    }
    await step('insights-close', function () { return click('#insightX'); }, 500);

    await step('activity', function () { return click('#alertBtn'); }, 1000);
    await shot('activity');
    await step('activity-close', function () { return click('#alertX'); }, 500);

    await step('settings', function () { return click('#connBtn'); }, 700);
    var stabs = ['conn', 'harness', 'notify', 'brief', 'ui', 'audit', 'advanced'];
    for (var j = 0; j < stabs.length; j++) {
      var st = stabs[j];
      await step('settings-' + st, function () { return click('#connModal .stab[data-stab="' + st + '"]'); }, 800);
      await shot('settings-' + st);
    }
    await step('settings-close', function () { return click('#connX'); }, 400);

    // 内联脚本探针：script-src 'self' 应拦住它，且违规事件要被上面那条监听收到
    armed = true;
    var s = document.createElement('script');
    s.textContent = 'window.__fl_probe_inline = 1';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
    await sleep(300);
    armed = false;
    R.inlineProbe.executed = !!window.__fl_probe_inline;

    R.done = true;
    R.endedAt = new Date().toISOString();
    report();
  }

  function start() {
    setTimeout(function () { walk().catch(function (e) { R.fatal = String((e && e.stack) || e).slice(0, 400); R.done = true; report(); }); }, 800);
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') start();
  else window.addEventListener('load', start, { once: true });
})();
