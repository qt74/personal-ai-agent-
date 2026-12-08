import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession,
  describeDevice,
  listSessions,
  revokeOtherSessions,
  revokeSession,
  useSession,
} from '../dist/core/sessions.js';
import { getDb } from '../dist/db/index.js';

before(() => {
  getDb().prepare('DELETE FROM sessions').run();
});

describe('signing a device in', () => {
  test('the token is returned once and works', () => {
    const { session, token } = createSession({ userAgent: 'test-agent' });
    assert.ok(token.length >= 32, 'a session token must not be short');
    assert.equal(useSession(token)?.id, session.id);
  });

  test('the raw token is never stored', () => {
    const { token } = createSession({ label: 'Plain storage check' });
    const rows = getDb().prepare('SELECT * FROM sessions').all() as Array<Record<string, unknown>>;
    const serialised = JSON.stringify(rows);
    assert.ok(!serialised.includes(token), 'the database must hold only a hash');
  });

  test('a listed session never carries its token', () => {
    createSession({ label: 'Listing check' });
    const serialised = JSON.stringify(listSessions());
    assert.ok(!/token/i.test(serialised), 'no token field may reach a client');
  });

  test('an unknown token resolves to nothing', () => {
    assert.equal(useSession('not-a-real-token'), null);
    assert.equal(useSession(''), null);
  });

  test('two devices get different tokens', () => {
    const a = createSession({ userAgent: 'one' });
    const b = createSession({ userAgent: 'two' });
    assert.notEqual(a.token, b.token);
    assert.notEqual(a.session.id, b.session.id);
  });
});

describe('revocation', () => {
  test('a revoked session stops working immediately', () => {
    const { session, token } = createSession({ label: 'Lost phone' });
    assert.ok(useSession(token));
    assert.equal(revokeSession(session.id), true);
    assert.equal(useSession(token), null, 'a revoked token must be dead');
  });

  test('revoking one device leaves the others alone', () => {
    const keep = createSession({ label: 'Laptop' });
    const lose = createSession({ label: 'Phone' });
    revokeSession(lose.session.id);
    assert.equal(useSession(lose.token), null);
    assert.ok(useSession(keep.token), 'the other device must stay signed in');
  });

  test('revoking twice is not an error, and reports nothing changed', () => {
    const { session } = createSession({ label: 'Twice' });
    assert.equal(revokeSession(session.id), true);
    assert.equal(revokeSession(session.id), false);
  });

  test('sign out everywhere else keeps exactly the current device', () => {
    getDb().prepare('DELETE FROM sessions').run();
    const mine = createSession({ label: 'This one' });
    const others = [createSession({}), createSession({}), createSession({})];
    const revoked = revokeOtherSessions(mine.session.id);
    assert.equal(revoked, 3);
    assert.ok(useSession(mine.token), 'the current device must survive');
    for (const o of others) assert.equal(useSession(o.token), null);
  });

  test('a revoked session is still listed, so you can see what happened', () => {
    getDb().prepare('DELETE FROM sessions').run();
    const { session } = createSession({ label: 'Audit trail' });
    revokeSession(session.id);
    const listed = listSessions().find((s) => s.id === session.id);
    assert.ok(listed, 'history must not vanish');
    assert.ok(listed.revokedAt, 'and it must show when it was revoked');
  });
});

describe('expiry', () => {
  test('a session past its expiry stops working without being revoked', () => {
    const { session, token } = createSession({ label: 'Old' });
    const after = new Date(new Date(session.expiresAt).getTime() + 1000);
    assert.ok(useSession(token), 'valid now');
    assert.equal(useSession(token, after), null, 'and dead once expired');
  });

  test('a session just inside its expiry still works', () => {
    const { session, token } = createSession({ label: 'Nearly old' });
    const just = new Date(new Date(session.expiresAt).getTime() - 1000);
    assert.ok(useSession(token, just));
  });
});

describe('device labels', () => {
  const cases: Array<[string, RegExp]> = [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Safari', /^iPhone/],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit Chrome/120 Safari', /^Mac/],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/121', /^Windows/],
  ];

  for (const [ua, shape] of cases) {
    test(`"${ua.slice(0, 28)}…" is labelled sensibly`, () => {
      assert.match(describeDevice(ua), shape);
    });
  }

  test('an unknown device still gets a usable label', () => {
    assert.equal(describeDevice(''), 'Device');
  });
});
