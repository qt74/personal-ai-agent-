import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  FAILED_AUTH_BLOCK_MS,
  FAILED_AUTH_LIMIT,
  FAILED_AUTH_WINDOW_MS,
  clearFailedAuth,
  isLockedOut,
  recordFailedAuth,
  resetRateLimits,
} from '../dist/http/ratelimit.js';

beforeEach(() => resetRateLimits());

describe('guessing the access token is made slow', () => {
  const ip = '198.51.100.7';

  test('a few wrong tokens are tolerated', () => {
    const now = Date.now();
    for (let i = 0; i < FAILED_AUTH_LIMIT; i += 1) {
      assert.equal(recordFailedAuth(ip, now).allowed, true, `attempt ${i + 1} should be allowed`);
    }
    assert.equal(isLockedOut(ip, now), false);
  });

  test('one more locks the address out', () => {
    const now = Date.now();
    for (let i = 0; i <= FAILED_AUTH_LIMIT; i += 1) recordFailedAuth(ip, now);
    assert.equal(isLockedOut(ip, now), true);
  });

  test('the lockout expires on its own', () => {
    const now = Date.now();
    for (let i = 0; i <= FAILED_AUTH_LIMIT; i += 1) recordFailedAuth(ip, now);
    assert.equal(isLockedOut(ip, now + FAILED_AUTH_BLOCK_MS + 1), false);
  });

  test('failures spread beyond the window do not accumulate', () => {
    let now = Date.now();
    for (let i = 0; i < FAILED_AUTH_LIMIT * 3; i += 1) {
      recordFailedAuth(ip, now);
      now += FAILED_AUTH_WINDOW_MS + 1;
    }
    assert.equal(isLockedOut(ip, now), false, 'an occasional typo must never lock you out');
  });

  test('a correct token clears the count', () => {
    const now = Date.now();
    for (let i = 0; i < FAILED_AUTH_LIMIT; i += 1) recordFailedAuth(ip, now);
    clearFailedAuth(ip);
    assert.equal(recordFailedAuth(ip, now).allowed, true);
    assert.equal(isLockedOut(ip, now), false);
  });

  test('one address being locked out does not affect another', () => {
    const now = Date.now();
    for (let i = 0; i <= FAILED_AUTH_LIMIT; i += 1) recordFailedAuth(ip, now);
    assert.equal(isLockedOut(ip, now), true);
    assert.equal(isLockedOut('203.0.113.9', now), false);
  });

  test('a lockout response says how long to wait', () => {
    const now = Date.now();
    let last = { allowed: true, retryAfterSeconds: 0 };
    for (let i = 0; i <= FAILED_AUTH_LIMIT; i += 1) last = recordFailedAuth(ip, now);
    assert.equal(last.allowed, false);
    assert.ok(last.retryAfterSeconds > 0);
  });
});
