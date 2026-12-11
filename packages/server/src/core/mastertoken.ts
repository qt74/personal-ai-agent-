import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { audit } from './audit.js';

/**
 * The master token is the bootstrap credential: it is the only thing that can
 * mint a device session, so it is the one secret worth being able to replace
 * without rebuilding the container.
 *
 * `config.accessToken` is read once at startup. This module owns the live
 * value so a rotation takes effect on the next request instead of the next
 * restart.
 */
let current = config.accessToken;

const tokenFile = path.join(config.dataDir, 'access-token');

/** True when the token came from the environment, which we must not overwrite. */
export function rotationAvailable(): boolean {
  const fromEnv = process.env['AI_OS_ACCESS_TOKEN'];
  return fromEnv === undefined || fromEnv === '';
}

export function masterToken(): string {
  return current;
}

/** Constant-time compare against the live master token. */
export function isMasterToken(given: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(current);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type RotationResult =
  | { ok: true; token: string }
  | { ok: false; reason: string };

/**
 * Mint a new master token, write it to the data directory and make it live.
 *
 * The old token stops working immediately. The new one is returned exactly
 * once — it is never stored anywhere this API will read back out.
 */
export function rotateMasterToken(): RotationResult {
  if (!rotationAvailable()) {
    return {
      ok: false,
      reason:
        'The master token is pinned by AI_OS_ACCESS_TOKEN. Change that value and restart to rotate it.',
    };
  }
  const next = randomBytes(24).toString('hex');
  try {
    writeFileSync(tokenFile, next, { mode: 0o600 });
  } catch (err) {
    return { ok: false, reason: `Could not write ${tokenFile}: ${(err as Error).message}` };
  }
  current = next;
  audit('ceo', 'master_token.rotated', 'access-token', { file: existsSync(tokenFile) });
  return { ok: true, token: next };
}

/** Test seam: put the live token back to what config read at startup. */
export function resetMasterToken(): void {
  current = config.accessToken;
}
