/**
 * Fixed-window rate limiter. In-process, so it protects a single instance; behind a
 * load balancer with several instances, swap the store for Redis (same interface).
 */
const windows = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = windows.get(key);
  if (!entry || entry.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    if (windows.size > 50_000) for (const [k, v] of windows) if (v.resetAt <= now) windows.delete(k);
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

/** True when the key has already used its budget in the current window (does not count a hit). */
export function isLimited(key: string, limit: number): boolean {
  const entry = windows.get(key);
  return !!entry && entry.resetAt > Date.now() && entry.count >= limit;
}
