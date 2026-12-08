import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { audit } from '../core/audit.js';

/** Constant-time compare so the token cannot be guessed by timing. */
function sameToken(given: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(config.accessToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function presentedToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim();
  const alt = req.headers['x-ai-os-token'];
  if (typeof alt === 'string' && alt) return alt.trim();
  // The browser cannot set headers on a WebSocket upgrade, so allow a query token there.
  const q = (req.query as Record<string, unknown> | undefined)?.['token'];
  return typeof q === 'string' && q ? q : null;
}

export function isAuthorised(req: FastifyRequest): boolean {
  if (!config.authRequired) return true;
  const token = presentedToken(req);
  return Boolean(token && sameToken(token));
}

/** Fastify preHandler guarding every route except the public health probes. */
export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (isAuthorised(req)) return;
  audit('anonymous', 'auth.rejected', req.url, { ip: req.ip });
  await reply.code(401).send({ error: 'unauthorized' });
}
