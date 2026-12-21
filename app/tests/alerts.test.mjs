import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAcks, pruneAcks, isAcked, ackKey, ACK_TTL_MS, ACKS_KEY } from '../src/alerts.js';

const NOW = 1_700_000_000_000;

test('FlowLens-59 告警确认：确认后 2 小时内抑制，过期自动失效', () => {
  assert.equal(ACKS_KEY, 'fl.acks.v1');
  assert.equal(ACK_TTL_MS, 2 * 60 * 60 * 1000);
  let acks = ackKey({}, 't1:stale:123', NOW);
  assert.equal(acks['t1:stale:123'], NOW + ACK_TTL_MS);
  assert.equal(isAcked(acks, 't1:stale:123', NOW + 60_000), true);
  assert.equal(isAcked(acks, 't1:stale:123', NOW + ACK_TTL_MS - 1), true);
  assert.equal(isAcked(acks, 't1:stale:123', NOW + ACK_TTL_MS), false, '到期即失效');
  assert.equal(isAcked(acks, 't1:stale:456', NOW + 1000), false, '状态变了的告警是新 key，不受影响');
  // 不修改原对象
  assert.deepEqual(Object.keys(acks), ['t1:stale:123']);
  // 再确认一条会顺手清掉过期项
  const later = ackKey(acks, 't2:blocked:9', NOW + ACK_TTL_MS + 5);
  assert.deepEqual(Object.keys(later), ['t2:blocked:9']);
});

test('FlowLens-59 parseAcks / pruneAcks：坏数据不炸，非法或过期项丢弃', () => {
  assert.deepEqual(parseAcks('not json', NOW), {});
  assert.deepEqual(parseAcks('[]', NOW), {});
  assert.deepEqual(parseAcks(null, NOW), {});
  assert.deepEqual(parseAcks('{"a":1,"b":' + (NOW + 5000) + ',"c":"x","__proto__":' + (NOW + 5000) + '}', NOW), { b: NOW + 5000 });
  assert.deepEqual(parseAcks({ a: NOW - 1, b: NOW + 1 }, NOW), { b: NOW + 1 });
  assert.deepEqual(pruneAcks({ a: NOW - 1 }, NOW), {});
  assert.equal(isAcked(null, 'a', NOW), false);
  assert.equal(isAcked({ a: NOW + 1 }, '', NOW), false);
});
