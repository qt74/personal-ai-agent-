import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { log } from '../logger.js';

export type DB = Database.Database;

let db: DB | null = null;

function schemaSql(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return readFileSync(path.join(here, 'schema.sql'), 'utf8');
}

export function getDb(): DB {
  if (db) return db;
  db = new Database(config.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(schemaSql());
  log.info(`database ready at ${config.dbPath}`);
  return db;
}

export function closeDb(): void {
  db?.close();
  db = null;
}

/** Run a set of writes atomically. */
export function tx<T>(fn: () => T): T {
  const d = getDb();
  const run = d.transaction(fn);
  return run();
}

// --- small helpers shared by the repositories ------------------------------

export function nowIso(): string {
  return new Date().toISOString();
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function bumpCounter(name: string, by = 1): void {
  getDb()
    .prepare(
      `INSERT INTO counters(name, value) VALUES(?, ?)
       ON CONFLICT(name) DO UPDATE SET value = value + excluded.value`,
    )
    .run(name, by);
}

export function readCounter(name: string): number {
  const row = getDb().prepare(`SELECT value FROM counters WHERE name = ?`).get(name) as
    | { value: number }
    | undefined;
  return row?.value ?? 0;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare(
      `INSERT INTO settings(key, value) VALUES(?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value);
}

export function getSetting(key: string): string | null {
  const row = getDb().prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}
