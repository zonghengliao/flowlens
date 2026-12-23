import test from 'node:test';
import assert from 'node:assert/strict';
import { urlHost, isLoopbackHost, needsInsecureAck } from '../src/conn-risk.js';

test('urlHost 取小写主机名，去掉 userinfo / 端口 / IPv6 方括号', () => {
  assert.equal(urlHost('http://192.168.1.10:59894/api'), '192.168.1.10');
  assert.equal(urlHost('HTTPS://Example.COM/x'), 'example.com');
  assert.equal(urlHost('http://user:pw@10.0.0.5:80'), '10.0.0.5');
  assert.equal(urlHost('http://[::1]:59894'), '::1');
  assert.equal(urlHost('http://[fe80::1]/'), 'fe80::1');
  assert.equal(urlHost(''), '');
});

test('isLoopbackHost 只认回环地址', () => {
  for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) {
    assert.equal(isLoopbackHost(h), true, `${h} 应算回环`);
  }
  for (const h of ['192.168.1.10', '10.0.0.1', 'example.com', 'localhost.evil.com', '0.0.0.0']) {
    assert.equal(isLoopbackHost(h), false, `${h} 不该算回环`);
  }
});

test('needsInsecureAck：https 与本机回环免确认，内网明文 http 要确认', () => {
  assert.equal(needsInsecureAck('https://192.168.1.10:59894'), false);
  assert.equal(needsInsecureAck('http://127.0.0.1:59894'), false);
  assert.equal(needsInsecureAck('http://localhost:59894/'), false);
  assert.equal(needsInsecureAck('http://[::1]:59894'), false);
  assert.equal(needsInsecureAck('http://192.168.1.10:59894'), true);
  assert.equal(needsInsecureAck('HTTP://FlowLens.lan:59894'), true);
  /* 缺 scheme 交给后端 scheme 检查，不在这里判 */
  assert.equal(needsInsecureAck('192.168.1.10:59894'), false);
});
