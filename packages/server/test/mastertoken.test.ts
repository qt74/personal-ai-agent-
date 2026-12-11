import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  isMasterToken,
  masterToken,
  resetMasterToken,
  rotateMasterToken,
  rotationAvailable,
} from '../dist/core/mastertoken.js';
import { config } from '../dist/config.js';

after(() => {
  // Put the file and the live value back so the rest of the suite, and the
  // developer's own data directory, are unchanged.
  rotateMasterToken();
  resetMasterToken();
});

describe('rotating the master token', () => {
  test('a rotation replaces the live token', () => {
    assert.ok(rotationAvailable(), 'the test env must not pin AI_OS_ACCESS_TOKEN');
    const before = masterToken();
    const result = rotateMasterToken();
    assert.ok(result.ok, 'rotation should succeed');
    assert.ok(result.ok && result.token !== before, 'a new token must be minted');
    assert.ok(!isMasterToken(before), 'the old token must stop working at once');
    assert.ok(result.ok && isMasterToken(result.token), 'the new token must work');
  });

  test('the new token is what a restart would read back', () => {
    const result = rotateMasterToken();
    assert.ok(result.ok);
    const onDisk = readFileSync(path.join(config.dataDir, 'access-token'), 'utf8').trim();
    assert.equal(onDisk, result.ok ? result.token : '', 'the file must hold the live token');
  });
});
