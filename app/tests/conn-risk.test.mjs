import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  urlHost, isLoopbackHost, needsInsecureAck, urlOrigin, sameOrigin, tokenFieldHint
} from '../src/conn-risk.js';

test('urlHost 用 URL 解析取小写主机名，去掉 userinfo / 端口 / IPv6 方括号', () => {
  assert.equal(urlHost('http://192.168.1.10:59894/api'), '192.168.1.10');
  assert.equal(urlHost('HTTPS://Example.COM/x'), 'example.com');
  assert.equal(urlHost('http://user:pw@10.0.0.5:80'), '10.0.0.5');
  assert.equal(urlHost('http://[::1]:59894'), '::1');
  assert.equal(urlHost('http://[fe80::1]/'), 'fe80::1');
  assert.equal(urlHost('http://127.evil.com'), '127.evil.com');
  assert.equal(urlHost('http://127.0.0.1@evil.com:80'), 'evil.com');
  assert.equal(urlHost('192.168.1.10:59894'), '192.168.1.10');
  assert.equal(urlHost(''), '');
});

test('isLoopbackHost 只认标准回环地址与 localhost，不接受 127. 前缀域名', () => {
  for (const h of [
    'localhost', 'LOCALHOST', 'dev.localhost', '127.0.0.1', '127.1.2.3',
    '127.255.255.254', '::1', '[::1]', '0:0:0:0:0:0:0:1'
  ]) {
    assert.equal(isLoopbackHost(h), true, `${h} 应算回环`);
  }
  for (const h of [
    '192.168.1.10', '10.0.0.1', 'example.com', 'localhost.evil.com', 'localhost.',
    '127.evil.com', '127.0.0.1.evil.com', '127.0.0.256', '127.0.0.1.2', '127.1', '127',
    '127.0.0.01', '::2', '::ffff:127.0.0.1', '0.0.0.0', '127.0.0.1@evil.com', ''
  ]) {
    assert.equal(isLoopbackHost(h), false, `${h} 不该算回环`);
  }
});

test('needsInsecureAck：https 与本机回环免确认，内网 / 伪装回环域名要确认', () => {
  assert.equal(needsInsecureAck('https://192.168.1.10:59894'), false);
  assert.equal(needsInsecureAck('http://127.0.0.1:59894'), false);
  assert.equal(needsInsecureAck('http://localhost:59894/'), false);
  assert.equal(needsInsecureAck('http://[::1]:59894'), false);
  assert.equal(needsInsecureAck('http://dev.localhost:59894'), false);
  assert.equal(needsInsecureAck('http://user@127.0.0.1:59894'), false);
  assert.equal(needsInsecureAck('http://192.168.1.10:59894'), true);
  assert.equal(needsInsecureAck('HTTP://FlowLens.lan:59894'), true);
  assert.equal(needsInsecureAck('http://127.evil.com'), true);
  assert.equal(needsInsecureAck('http://127.evil.com:59894'), true);
  assert.equal(needsInsecureAck('http://127.0.0.1.evil.com'), true);
  assert.equal(needsInsecureAck('http://localhost.evil.com:59894'), true);
  assert.equal(needsInsecureAck('http://127.0.0.1@evil.com:59894'), true);
  /* 缺 scheme 交给后端 scheme 检查，不在这里判 */
  assert.equal(needsInsecureAck('192.168.1.10:59894'), false);
});

test('urlOrigin / sameOrigin 归一化 scheme、主机与默认端口', () => {
  assert.equal(urlOrigin('http://127.0.0.1:59894/api'), 'http://127.0.0.1:59894');
  assert.equal(urlOrigin('HTTPS://Example.COM/x'), 'https://example.com');
  assert.equal(urlOrigin('https://example.com:443/x'), 'https://example.com');
  assert.equal(urlOrigin('http://[::1]:59894/'), 'http://[::1]:59894');
  assert.equal(urlOrigin('http://user:pw@10.0.0.5:80/a'), 'http://10.0.0.5');
  assert.equal(urlOrigin('ftp://host/x'), '');
  assert.equal(urlOrigin('not a url'), '');
  assert.equal(urlOrigin(''), '');
  assert.equal(sameOrigin('http://127.0.0.1:59894/a', 'http://127.0.0.1:59894/b'), true);
  assert.equal(sameOrigin('http://127.0.0.1:59894', 'http://127.0.0.1:60000'), false);
  assert.equal(sameOrigin('http://127.0.0.1:59894', 'https://127.0.0.1:59894'), false);
  assert.equal(sameOrigin('http://localhost:59894', 'http://127.0.0.1:59894'), false);
  assert.equal(sameOrigin('', ''), false);
});

test('tokenFieldHint：仅同 origin 提示可留空沿用，换服务器明确要求重输', () => {
  assert.deepEqual(tokenFieldHint({ savedUrl: '', hasToken: false, url: '' }), {
    placeholder: 'Dashboard session token', hint: '', reusable: false
  });
  const same = tokenFieldHint({
    savedUrl: 'http://127.0.0.1:59894/api', hasToken: true, url: 'http://127.0.0.1:59894/v2'
  });
  assert.equal(same.reusable, true);
  assert.match(same.placeholder, /127\.0\.0\.1/);
  assert.match(same.placeholder, /留空/);
  assert.match(same.hint, /留空不改/);
  for (const [savedUrl, url] of [
    ['http://127.0.0.1:59894/api', 'http://127.0.0.1:60000/api'],
    ['http://127.0.0.1:59894/api', 'http://192.168.1.10:59894/api'],
    ['https://flowlens.lan/api', 'http://flowlens.lan/api']
  ]) {
    const h = tokenFieldHint({ savedUrl, hasToken: true, url });
    assert.equal(h.reusable, false, `${savedUrl} -> ${url}`);
    assert.match(h.placeholder, /重新输入/);
    assert.match(h.hint, /不会发往新地址/);
  }
});

test('main.js 连接设置接线：placeholder 按 origin 更新，试连/保存前拦住跨源沿用旧令牌', () => {
  const js = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(js.includes("import { needsInsecureAck, sameOrigin, tokenFieldHint } from './conn-risk.js';"));
  assert.ok(js.includes('function syncConnTokenHint()'));
  assert.ok(js.includes("tokenFieldHint({ savedUrl: connSavedUrl, hasToken: connHasToken, url })"));
  assert.ok(js.includes("$('#connUrl').addEventListener('input', () => { syncInsecureWarn(); syncConnTokenHint(); });"));
  assert.ok(!js.includes("'已保存 · 留空则沿用现有令牌'"), '旧的无条件沿用文案必须移除');
  const testBlock = js.slice(js.indexOf('async function testConn()'), js.indexOf('async function saveConn()'));
  assert.ok(testBlock.includes('!sameOrigin(url, connSavedUrl)'), 'testConn 跨源且留空时先提示重新输入');
  const saveBlock = js.slice(js.indexOf('async function saveConn()'), js.indexOf('/* ---------- 设置 · 通知'));
  assert.ok(saveBlock.includes('!sameOrigin(url, connSavedUrl)'), 'saveConn 跨源且留空时先提示重新输入');
});
