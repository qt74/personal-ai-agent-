// Database layer: real PostgreSQL (Supabase) when DATABASE_URL is set,
// otherwise an embedded Postgres (PGlite) on disk. Same SQL in both.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, DEFAULT_SETTINGS } from './config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let impl;

export async function initDb(opts = {}) {
  const url = opts.databaseUrl ?? config.databaseUrl;
  if (url) {
    const pg = (await import('pg')).default;
    const pool = new pg.Pool({ connectionString: url, max: 10, ssl: url.includes('localhost') ? false : { rejectUnauthorized: false } });
    impl = { query: (sql, params) => pool.query(sql, params), close: () => pool.end(), kind: 'postgres' };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = opts.memory ? undefined : (opts.dataDir ?? config.dataDir);
    if (dir) fs.mkdirSync(dir, { recursive: true });
    const db = dir ? new PGlite(dir) : new PGlite();
    await db.waitReady;
    // PGlite is single-connection: serialise queries so transactions never interleave.
    let chain = Promise.resolve();
    const run = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
    impl = { query: (sql, params) => run(() => db.query(sql, params)), exec: (sql) => run(() => db.exec(sql)), close: () => db.close(), kind: 'pglite' };
  }
  const schema = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8');
  if (impl.exec) await impl.exec(schema); else await impl.query(schema);
  await seedSettings();
  return impl;
}

export async function q(sql, params = []) {
  const r = await impl.query(sql, params);
  return r.rows;
}
export async function q1(sql, params = []) { return (await q(sql, params))[0] || null; }
export function dbKind() { return impl?.kind; }
export async function closeDb() { await impl?.close(); }

async function seedSettings() {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO NOTHING', [k, JSON.stringify(v)]);
  }
}

export async function getSetting(key) {
  const r = await q1('SELECT value FROM settings WHERE key=$1', [key]);
  return r ? r.value : DEFAULT_SETTINGS[key];
}
export async function setSetting(key, value) {
  await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [key, JSON.stringify(value)]);
}

// Small key/value cache with expiry (used for email summaries, research, analyses).
export async function cacheGet(key) {
  const r = await q1('SELECT value FROM cache WHERE key=$1 AND (expires_at IS NULL OR expires_at > now())', [key]);
  return r ? r.value : null;
}
export async function cacheSet(key, value, ttlSeconds) {
  await q(`INSERT INTO cache(key,value,expires_at) VALUES($1,$2, CASE WHEN $3::int IS NULL THEN NULL ELSE now() + ($3::int || ' seconds')::interval END)
           ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, expires_at=EXCLUDED.expires_at`, [key, JSON.stringify(value), ttlSeconds ?? null]);
}
export async function cacheDel(prefix) { await q('DELETE FROM cache WHERE key LIKE $1', [prefix + '%']); }
