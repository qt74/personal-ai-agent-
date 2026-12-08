// Owner authentication: passphrase + TOTP (multi-factor), per-device sessions
// that can be listed and revoked, and login rate limiting.
import crypto from 'node:crypto';
import { generateSecret, checkTotp, keyUri } from './totp.js';
import QRCode from 'qrcode';
import { q, q1 } from './db.js';
import { encrypt, decrypt, sha256, randomToken } from './crypto.js';

const SESSION_DAYS = 30;
const attempts = new Map(); // ip -> {n, until}

function hashPass(pass, salt = crypto.randomBytes(16).toString('hex')) {
  const h = crypto.scryptSync(pass, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `${salt}:${h}`;
}
function verifyPass(pass, stored) {
  const [salt, h] = stored.split(':');
  const test = crypto.scryptSync(pass, salt, 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(test, Buffer.from(h, 'hex'));
}

export async function isSetUp() { return !!(await q1('SELECT 1 FROM owner WHERE id=1')); }

// Step 1 of first-run setup: create a pending TOTP secret and QR code.
let pending = null;
export async function beginSetup() {
  if (await isSetUp()) throw new Error('Already set up');
  pending = { secret: generateSecret(), at: Date.now() };
  const uri = keyUri('CEO', 'Personal AI OS', pending.secret);
  return { secret: pending.secret, qr: await QRCode.toDataURL(uri) };
}
export async function finishSetup(pass, code, deviceName) {
  if (await isSetUp()) throw new Error('Already set up');
  if (!pending || Date.now() - pending.at > 15 * 60000) throw new Error('Setup expired, start again');
  if (!pass || pass.length < 10) throw new Error('Passphrase must be at least 10 characters');
  if (!checkTotp(code, pending.secret)) throw new Error('Wrong authenticator code');
  await q('INSERT INTO owner(id,pass_hash,totp_secret_enc) VALUES(1,$1,$2)', [hashPass(pass), encrypt(pending.secret)]);
  pending = null;
  return createSession(deviceName);
}

export async function login(pass, code, deviceName, ip) {
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (Date.now() < a.until) throw new Error('Too many attempts. Try again later.');
  const o = await q1('SELECT * FROM owner WHERE id=1');
  const ok = o && verifyPass(String(pass || ''), o.pass_hash) && checkTotp(code, decrypt(o.totp_secret_enc));
  if (!ok) {
    a.n++; if (a.n >= 5) { a.until = Date.now() + 15 * 60000; a.n = 0; }
    attempts.set(ip, a);
    throw new Error('Invalid passphrase or code');
  }
  attempts.delete(ip);
  return createSession(deviceName);
}

async function createSession(deviceName) {
  const token = randomToken();
  await q(`INSERT INTO sessions(token_hash,device_name,expires_at) VALUES($1,$2, now() + ($3::int || ' days')::interval)`,
    [sha256(token), (deviceName || 'Unknown device').slice(0, 60), SESSION_DAYS]);
  return token;
}

export async function checkSession(token) {
  if (!token) return null;
  const s = await q1(`UPDATE sessions SET last_seen=now() WHERE token_hash=$1 AND NOT revoked AND expires_at > now() RETURNING device_name, token_hash`, [sha256(token)]);
  return s;
}
export async function listDevices(currentHash) {
  const rows = await q(`SELECT token_hash, device_name, created_at, last_seen, expires_at FROM sessions WHERE NOT revoked AND expires_at > now() ORDER BY last_seen DESC`);
  return rows.map((r) => ({ id: r.token_hash.slice(0, 16), device: r.device_name, created: r.created_at, lastSeen: r.last_seen, current: r.token_hash === currentHash }));
}
export async function revokeDevice(idPrefix) { await q(`UPDATE sessions SET revoked=true WHERE left(token_hash,16)=$1`, [idPrefix]); }
