import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * End-to-end smoke test. It starts the built server as a real process on its
 * own port and its own database, then exercises it over HTTP — so what is
 * being checked is the thing that actually ships, not a stub of it.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const PORT = 8911;
const base = `http://127.0.0.1:${PORT}`;
const TOKEN = 'test-token-not-a-real-secret';

let proc: ChildProcess;
let dataDir: string;

/** Snapshot and task bodies are only ever read field by field in these tests. */
type Json = Record<string, any>;

const call = (p: string, init: RequestInit = {}) =>
  fetch(base + p, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKEN}`,
      ...(init.headers ?? {}),
    },
  });

before(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'ai-os-test-'));
  proc = spawn('node', ['dist/index.js'], {
    cwd: serverRoot,
    env: {
      ...process.env,
      AI_OS_DATA_DIR: dataDir,
      AI_OS_PORT: String(PORT),
      AI_OS_HOST: '127.0.0.1',
      AI_OS_ACCESS_TOKEN: TOKEN,
      AI_OS_SERVE_WEB: 'false',
      ANTHROPIC_API_KEY: '',
    },
    stdio: 'ignore',
  });

  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      const r = await call('/api/snapshot');
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) throw new Error('server did not start within 20s');
    await new Promise((r) => setTimeout(r, 200));
  }
});

after(() => {
  proc?.kill('SIGTERM');
  rmSync(dataDir, { recursive: true, force: true });
});

describe('authentication', () => {
  test('an unauthenticated request is refused', async () => {
    const r = await fetch(base + '/api/snapshot');
    assert.equal(r.status, 401);
  });

  test('a wrong token is refused', async () => {
    const r = await fetch(base + '/api/snapshot', { headers: { Authorization: 'Bearer wrong' } });
    assert.equal(r.status, 401);
  });

  test('repeated wrong tokens lock the address out', async () => {
    let status = 0;
    for (let i = 0; i < 12; i += 1) {
      const r = await fetch(base + '/api/snapshot', { headers: { Authorization: 'Bearer wrong-x' } });
      status = r.status;
      if (status === 429) break;
    }
    assert.equal(status, 429, 'token guessing must be throttled, not answered forever');
  });

  test('the right token is accepted', async () => {
    const r = await call('/api/snapshot');
    assert.equal(r.status, 200);
  });

  test('no secret is ever present in the snapshot the client receives', async () => {
    const body = await (await call('/api/snapshot')).text();
    assert.ok(!body.includes(TOKEN), 'the access token must never be sent to the client');
    assert.ok(!/encryption[_-]?key/i.test(body), 'no key material belongs in the snapshot');
  });
});

describe('the office is real on first boot', () => {
  test('eighteen employees, fourteen rooms', async () => {
    const snap = (await (await call('/api/snapshot')).json()) as Json;
    assert.equal(snap.employees.length, 18);
    assert.equal(snap.departments.length, 14);
  });

  test('every employee has a runtime state', async () => {
    const snap = (await (await call('/api/snapshot')).json()) as Json;
    assert.equal(snap.runtime.length, snap.employees.length);
  });
});

describe('a task runs end to end', () => {
  test('a day plan completes without a model call', async () => {
    const created = (await (
      await call('/api/tasks', { method: 'POST', body: JSON.stringify({ title: 'Plan my day' }) })
    ).json()) as Json;
    assert.ok(created.id, 'the task should have been created');

    let task: Record<string, unknown> | undefined;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const snap = (await (await call('/api/snapshot')).json()) as Json;
      task = snap.tasks.find((t: { id: string }) => t.id === created.id);
      if (task && (task['status'] === 'done' || task['status'] === 'failed')) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    assert.equal(task?.['status'], 'done', 'the task should finish');
    assert.equal(task?.['executionPath'], 'rule', 'a day plan must be answered by a rule');
    assert.equal(task?.['costUsd'], 0, 'a rule answer must cost nothing');
    assert.equal(task?.['tokensIn'], 0);
    assert.ok(String(task?.['output'] ?? '').length > 0, 'it must produce something to read');
  });

  test('an invalid body is rejected rather than stored', async () => {
    const r = await call('/api/tasks', { method: 'POST', body: JSON.stringify({ title: '' }) });
    assert.equal(r.status, 400);
  });
});

describe('device sessions, over the wire', () => {
  test('the master token mints a session that then works on its own', async () => {
    const issued = (await (
      await call('/api/sessions', { method: 'POST', body: JSON.stringify({ label: 'Test phone' }) })
    ).json()) as Json;
    assert.ok(issued['token'], 'a token must come back');

    const asDevice = await fetch(base + '/api/snapshot', {
      headers: { Authorization: `Bearer ${issued['token']}` },
    });
    assert.equal(asDevice.status, 200, 'the session token must work like the master token');
  });

  test('a device holding a session cannot mint another', async () => {
    const issued = (await (
      await call('/api/sessions', { method: 'POST', body: JSON.stringify({}) })
    ).json()) as Json;
    const again = await fetch(base + '/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${issued['token']}` },
      body: '{}',
    });
    assert.equal(again.status, 403, 'a stolen session must not be able to manufacture more');
  });

  test('revoking a session kills it immediately and leaves the others alone', async () => {
    const keep = (await (
      await call('/api/sessions', { method: 'POST', body: JSON.stringify({ label: 'Keep' }) })
    ).json()) as Json;
    const lose = (await (
      await call('/api/sessions', { method: 'POST', body: JSON.stringify({ label: 'Lose' }) })
    ).json()) as Json;

    const del = await call(`/api/sessions/${(lose['session'] as Json)['id']}`, { method: 'DELETE' });
    assert.equal(del.status, 200);

    const dead = await fetch(base + '/api/snapshot', {
      headers: { Authorization: `Bearer ${lose['token']}` },
    });
    assert.equal(dead.status, 401, 'the revoked device must be locked out');

    const alive = await fetch(base + '/api/snapshot', {
      headers: { Authorization: `Bearer ${keep['token']}` },
    });
    assert.equal(alive.status, 200, 'the other device must be unaffected');
  });

  test('the session list never contains a token', async () => {
    await call('/api/sessions', { method: 'POST', body: JSON.stringify({ label: 'Listing' }) });
    const body = await (await call('/api/sessions')).text();
    assert.ok(!/"token"/.test(body), 'listing sessions must not hand out credentials');
  });
});

describe('static serving cannot be walked out of', () => {
  test('a traversal attempt never returns a file from disk', async () => {
    for (const p of ['/../../etc/passwd', '/..%2f..%2fetc%2fpasswd', '/avatars/../../../etc/passwd']) {
      const r = await fetch(base + p);
      const body = await r.text();
      assert.ok(!body.includes('root:'), `${p} leaked a system file`);
    }
  });
});
