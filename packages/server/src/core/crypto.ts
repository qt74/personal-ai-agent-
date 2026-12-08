import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from '../config.js';

const ALGO = 'aes-256-gcm';

function key(): Buffer {
  const k = Buffer.from(config.encryptionKey, 'hex');
  if (k.length !== 32) {
    throw new Error('AI_OS_ENCRYPTION_KEY must be 32 bytes of hex (64 hex chars)');
  }
  return k;
}

/**
 * Encrypt a connector credential at rest. Format: iv.tag.ciphertext (base64url).
 * Plaintext secrets never reach the database or the logs.
 */
export function seal(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ct].map((b) => b.toString('base64url')).join('.');
}

export function open(sealed: string): string {
  const parts = sealed.split('.');
  if (parts.length !== 3) throw new Error('malformed sealed value');
  const [iv, tag, ct] = parts.map((p) => Buffer.from(p, 'base64url')) as [Buffer, Buffer, Buffer];
  const decipher = createDecipheriv(ALGO, key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/** Redact anything that looks like a credential before it can be logged. */
export function redact(value: string): string {
  return value.replace(/\b(sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|[A-Fa-f0-9]{32,})\b/g, '«redacted»');
}
