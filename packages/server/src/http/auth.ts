import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { audit } from '../core/audit.js';
import { isMasterToken, useSession } from '../core/sessions.js';
import { checkRequestRate, clearFailedAuth, isLockedOut, recordFailedAuth } from './ratelimit.js';

function presentedToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim();
  const alt = req.headers['x-ai-os-token'];
  if (typeof alt === 'string' && alt) return alt.trim();
  // The browser cannot set headers on a WebSocket upgrade, so allow a query token there.
  const q = (req.query as Record<string, unknown> | undefined)?.['token'];
  return typeof q === 'string' && q ? q : null;
}

/**
 * Who is making this request.
 *
 * `master` is the bootstrap token from the data directory — it can mint
 * sessions. `session` is a device that was signed in with it and can be
 * revoked on its own. Everything else in the API treats the two alike; only
 * session management cares about the difference.
 */
export type Caller =
  | { kind: 'master' }
  | { kind: 'session'; sessionId: string }
  | { kind: 'open' };

/** Resolve the caller, or null when nothing valid was presented. */
export function identify(req: FastifyRequest): Caller | null {
  if (!config.authRequired) return { kind: 'open' };
  const token = presentedToken(req);
  if (!token) return null;
  if (isMasterToken(token)) return { kind: 'master' };
  const session = useSession(token);
  return session ? { kind: 'session', sessionId: session.id } : null;
}

export function isAuthorised(req: FastifyRequest): boolean {
  return identify(req) !== null;
}

/** The caller resolved by requireAuth, for routes that need to know. */
export function callerOf(req: FastifyRequest): Caller {
  return identify(req) ?? { kind: 'open' };
}

/**
 * Fastify preHandler guarding every route except the public health probes.
 *
 * An address that keeps presenting the wrong token is locked out, so the one
 * bearer token cannot be guessed at network speed once the office is reachable
 * from outside this machine. A correct token clears the count.
 */
export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  // The token is checked first, deliberately. A lockout must never shut the
  // CEO out of their own office: behind a reverse proxy every request arrives
  // from one address, so someone else's failures share your IP. Presenting the
  // right token always gets through, and clears the count.
  if (isAuthorised(req)) {
    clearFailedAuth(req.ip);
    const rate = checkRequestRate(req);
    if (!rate.allowed) {
      await reply
        .code(429)
        .header('retry-after', String(rate.retryAfterSeconds))
        .send({ error: 'too many requests' });
    }
    return;
  }

  // Everything below here is an unauthenticated caller, so throttling them
  // costs nobody anything.
  if (isLockedOut(req.ip)) {
    await reply.code(429).send({ error: 'too many failed attempts' });
    return;
  }

  const attempt = recordFailedAuth(req.ip);
  audit('anonymous', 'auth.rejected', req.url, { ip: req.ip, lockedOut: !attempt.allowed });
  if (!attempt.allowed) {
    await reply
      .code(429)
      .header('retry-after', String(attempt.retryAfterSeconds))
      .send({ error: 'too many failed attempts' });
    return;
  }
  await reply.code(401).send({ error: 'unauthorized' });
}
