import type { FastifyRequest } from 'fastify';

/**
 * Two small in-memory limiters, sized for one CEO and their phone.
 *
 * This is the minimum that has to exist before the office is reachable from
 * outside the machine it runs on: without it, a single long-lived bearer token
 * can be guessed at network speed. It is deliberately not a general-purpose
 * rate limiter — there is no shared store, so it protects one process only.
 * Behind more than one instance it would need to move to the database.
 */

interface Bucket {
  /** Timestamps of recent events, oldest first. */
  hits: number[];
  /** Set while the caller is locked out. */
  blockedUntil: number;
}

const FAILED_AUTH = new Map<string, Bucket>();
const REQUESTS = new Map<string, Bucket>();

/** Wrong tokens allowed from one address before it is locked out. */
export const FAILED_AUTH_LIMIT = 8;
/** Window the failures are counted over. */
export const FAILED_AUTH_WINDOW_MS = 5 * 60_000;
/** How long an address is locked out once it passes the limit. */
export const FAILED_AUTH_BLOCK_MS = 15 * 60_000;

/** Authenticated requests allowed from one address per minute. */
export const REQUEST_LIMIT = 600;
export const REQUEST_WINDOW_MS = 60_000;

function prune(bucket: Bucket, now: number, windowMs: number): void {
  while (bucket.hits.length > 0 && now - bucket.hits[0]! > windowMs) bucket.hits.shift();
}

function take(
  store: Map<string, Bucket>,
  key: string,
  now: number,
  limit: number,
  windowMs: number,
  blockMs: number,
): { allowed: boolean; retryAfterSeconds: number } {
  let bucket = store.get(key);
  if (!bucket) {
    bucket = { hits: [], blockedUntil: 0 };
    store.set(key, bucket);
  }
  if (bucket.blockedUntil > now) {
    return { allowed: false, retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000) };
  }
  prune(bucket, now, windowMs);
  bucket.hits.push(now);
  if (bucket.hits.length > limit) {
    bucket.blockedUntil = now + blockMs;
    bucket.hits = [];
    return { allowed: false, retryAfterSeconds: Math.ceil(blockMs / 1000) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

/** Called on every rejected token. Returns false once the caller is locked out. */
export function recordFailedAuth(ip: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
  return take(FAILED_AUTH, ip, now, FAILED_AUTH_LIMIT, FAILED_AUTH_WINDOW_MS, FAILED_AUTH_BLOCK_MS);
}

/** True while this address is serving a lockout. */
export function isLockedOut(ip: string, now = Date.now()): boolean {
  const bucket = FAILED_AUTH.get(ip);
  return Boolean(bucket && bucket.blockedUntil > now);
}

/** A correct token clears the failure count for that address. */
export function clearFailedAuth(ip: string): void {
  FAILED_AUTH.delete(ip);
}

/** Overall request ceiling, so a runaway client cannot saturate the worker. */
export function checkRequestRate(
  req: FastifyRequest,
  now = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  return take(REQUESTS, req.ip, now, REQUEST_LIMIT, REQUEST_WINDOW_MS, REQUEST_WINDOW_MS);
}

/** Test seam: forget everything. Never called in normal operation. */
export function resetRateLimits(): void {
  FAILED_AUTH.clear();
  REQUESTS.clear();
}
