import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { env } from './env';

declare global {
  // One pool per process. Next.js can load this module in several server bundles (pages and
  // route handlers); without a process-wide singleton each bundle would open its own pool and
  // the real connection count would be a multiple of PG_POOL_MAX. Also survives dev hot reloads.
  // eslint-disable-next-line no-var
  var __reosPool: Pool | undefined;
}

export const pool: Pool =
  global.__reosPool ??
  new Pool({
    connectionString: env.databaseUrl,
    max: Number(process.env.PG_POOL_MAX ?? 20),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
  });
global.__reosPool = pool;

export type Sql = { text: string; values?: unknown[] };

/** Plain query with no organisation scope. Only for auth lookups and migrations. */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query<T>(text, values);
  return result.rows;
}

/**
 * Runs `fn` inside a transaction whose row-level-security scope is `organisationId`.
 * Every request-time query must go through this: without the setting, RLS policies
 * match no rows, so a bug fails closed rather than leaking another organisation's data.
 */
export async function withOrg<T>(
  organisationId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select set_config($1, $2, true)', ['app.organisation_id', organisationId]);
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Convenience: one scoped query. */
export async function orgQuery<T extends QueryResultRow = QueryResultRow>(
  organisationId: string,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withOrg(organisationId, async (client) => (await client.query<T>(text, values)).rows);
}
