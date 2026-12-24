/** Development only: drops every object and re-applies migrations. Refuses in production. */
import { execSync } from 'node:child_process';
import { pool } from '../lib/db';
import { env } from '../lib/env';

async function main() {
  if (env.isProduction || process.env.ALLOW_DB_RESET !== 'yes') {
    throw new Error('Refusing to reset: set ALLOW_DB_RESET=yes in a development environment.');
  }
  await pool.query('drop schema public cascade; create schema public;');
  await pool.end();
  execSync('npx tsx scripts/migrate.ts', { stdio: 'inherit' });
}
main().catch((e) => { console.error(e.message); process.exit(1); });
