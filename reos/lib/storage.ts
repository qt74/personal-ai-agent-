/**
 * Document storage. The interface is object-storage shaped (put/get by key) so the
 * local-disk driver used in development can be replaced by S3-compatible storage in
 * production without touching callers. Writes use exclusive-create: an existing object
 * can never be overwritten, which is what keeps signed originals intact.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(/*turbopackIgnore: true*/ process.env.STORAGE_DIR ?? join(process.cwd(), 'storage'));

export const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
export const MAX_BYTES = 25 * 1024 * 1024;

export async function putObject(organisationId: string, bytes: Buffer): Promise<{ key: string; sha256: string }> {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const now = new Date();
  const key = `${organisationId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${sha256.slice(0, 16)}-${randomUUID()}`;
  const path = safePath(key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
  return { key, sha256 };
}

export async function getObject(key: string): Promise<Buffer> {
  return readFile(safePath(key));
}

function safePath(key: string): string {
  const path = resolve(/*turbopackIgnore: true*/ ROOT, key);
  if (!path.startsWith(ROOT + '/')) throw new Error('Invalid storage key');
  return path;
}

/** Checks the leading bytes, not just the declared type, before accepting a file. */
export function sniffMime(bytes: Buffer, declared: string): string | null {
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && declared.includes('spreadsheetml')) return declared;
  if (declared === 'text/csv' && !bytes.includes(0)) return 'text/csv';
  return null;
}
