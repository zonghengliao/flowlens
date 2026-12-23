// CSP 门禁：危险开关回归为 null/unsafe-inline(script)/unsafe-eval 时单测直接失败。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

test('tauri.conf.json 启用收紧后的 CSP（脚本禁止内联与 eval，对象/框架禁止）', () => {
  const conf = JSON.parse(read('../src-tauri/tauri.conf.json'));
  const csp = conf.app?.security?.csp;
  assert.ok(typeof csp === 'string' && csp.length > 40, 'csp 不能为 null / 空');
  const parts = Object.fromEntries(csp.split(';').map(s => s.trim()).filter(Boolean).map(s => {
    const [k, ...v] = s.split(/\s+/);
    return [k, v];
  }));
  assert.deepEqual(parts['script-src'], ["'self'"], 'script-src 只允许 self');
  assert.ok(!String(parts['default-src'] || '').includes('unsafe-inline'));
  assert.ok(!String(parts['default-src'] || '').includes('unsafe-eval'));
  assert.ok(!csp.includes('unsafe-eval'), 'CSP 不允许 unsafe-eval');
  assert.deepEqual(parts['object-src'], ["'none'"]);
  assert.deepEqual(parts['frame-src'], ["'none'"]);
  assert.ok(String(parts['connect-src'] || '').includes("'self'"), 'connect-src 要限定 IPC/自身');
  assert.ok(csp.includes("style-src 'self' 'unsafe-inline'"), '样式属性内联仍需允许（现有渲染大量 style="--c:…"）');
  assert.ok(typeof conf.app?.security?.devCsp === 'string', '开发期 devCsp 也要显式给出（Vite ws）');
});

test('前端 HTML 不含内联脚本块与内联事件处理器', () => {
  for (const f of ['../index.html', '../island.html']) {
    const html = read(f);
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const m of scripts) {
      assert.ok(/src=/.test(m[1]), `${f} 出现无 src 的内联脚本块`);
      assert.equal(m[2].trim(), '', `${f} 的脚本标签内不允许内联代码`);
    }
    assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html), `${f} 出现内联事件处理器`);
    assert.ok(!/javascript:/i.test(html), `${f} 出现 javascript: 链接`);
  }
});

test('前端源码不使用 eval / new Function / javascript: 动态执行', () => {
  const dir = new URL('../src/', import.meta.url);
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.js')) continue;
    const src = fs.readFileSync(new URL(name, dir), 'utf8');
    assert.ok(!/\beval\s*\(/.test(src), `${name} 用了 eval`);
    assert.ok(!/new\s+Function\s*\(/.test(src), `${name} 用了 new Function`);
    const bad = src.split(/\r?\n/).filter(l => /javascript:/i.test(l) && !/^\s*\/\//.test(l) && !/\.replace\(/.test(l));
    assert.equal(bad.length, 0, `${name} 出现 javascript: ${bad[0] || ''}`);
  }
});

test('走查（e2e）按 tauri.conf.json 的 CSP 下发策略并采集违规（P1-4 真产物核查）', () => {
  const e2e = read('../e2e/clickthrough.mjs');
  assert.ok(e2e.includes("src-tauri/tauri.conf.json"), '走查应从 tauri.conf.json 读 CSP，不另写一份');
  assert.ok(e2e.includes("'content-security-policy': BROWSER_CSP"), '静态服务要下发 CSP 响应头');
  assert.ok(e2e.includes("addEventListener('securitypolicyviolation'"), '要采集真实违规事件');
  assert.ok(e2e.includes('window.__cspProbe'), '要探测内联脚本确实被拦');
  assert.ok(e2e.includes('cspViolations.length === 0'), '违规非零时走查必须判失败');
});
