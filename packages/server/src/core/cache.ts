import { createHash } from 'node:crypto';
import type { ModelTier } from '@ai-os/shared';
import { config } from '../config.js';
import { getDb, nowIso } from '../db/index.js';

export interface CachedResult {
  value: string;
  tier: ModelTier;
  tokensIn: number;
  tokensOut: number;
}

/** Stable cache key: identical work never gets paid for twice. */
export function cacheKey(parts: unknown[]): string {
  const h = createHash('sha256');
  for (const p of parts) h.update(typeof p === 'string' ? p : JSON.stringify(p));
  return h.digest('hex').slice(0, 40);
}

export function cacheGet(key: string): CachedResult | null {
  const row = getDb().prepare(`SELECT * FROM result_cache WHERE key = ?`).get(key) as
    | Record<string, any>
    | undefined;
  if (!row) return null;
  if (new Date(row['expires_at'] as string).getTime() < Date.now()) {
    getDb().prepare(`DELETE FROM result_cache WHERE key = ?`).run(key);
    return null;
  }
  getDb().prepare(`UPDATE result_cache SET hits = hits + 1 WHERE key = ?`).run(key);
  return {
    value: row['value'] as string,
    tier: row['tier'] as ModelTier,
    tokensIn: row['tokens_in'] as number,
    tokensOut: row['tokens_out'] as number,
  };
}

export function cachePut(
  key: string,
  result: CachedResult,
  ttlMs: number = config.cacheTtlMs,
): void {
  getDb()
    .prepare(
      `INSERT INTO result_cache(key, value, tier, tokens_in, tokens_out, hits, created_at, expires_at)
       VALUES(@key, @value, @tier, @tokensIn, @tokensOut, 0, @createdAt, @expiresAt)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value, tier = excluded.tier,
         tokens_in = excluded.tokens_in, tokens_out = excluded.tokens_out,
         expires_at = excluded.expires_at`,
    )
    .run({
      key,
      value: result.value,
      tier: result.tier,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      createdAt: nowIso(),
      expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    });
}

export function cacheStats(): { entries: number; hits: number } {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS entries, COALESCE(SUM(hits), 0) AS hits FROM result_cache`)
    .get() as { entries: number; hits: number };
  return row;
}

export function pruneCache(): number {
  const res = getDb().prepare(`DELETE FROM result_cache WHERE expires_at < ?`).run(nowIso());
  return res.changes;
}
