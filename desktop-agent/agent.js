// Desktop agent — runs on your Mac or Windows PC.
// It only makes OUTBOUND authenticated requests to your cloud server, so your
// computer is never exposed to the internet. It can only touch folders you list
// in AIOS_ALLOWED_DIRS, and only read (list a folder, read a text file).
//
//   AIOS_SERVER=https://your-app.onrender.com \
//   DESKTOP_AGENT_TOKEN=... \
//   AIOS_ALLOWED_DIRS="/Users/you/Documents/University:/Users/you/Documents/ElegantBaby" \
//   node desktop-agent/agent.js
import fs from 'node:fs/promises';
import path from 'node:path';

const SERVER = (process.env.AIOS_SERVER || 'http://localhost:8787').replace(/\/$/, '');
const TOKEN = process.env.DESKTOP_AGENT_TOKEN;
const ALLOWED = (process.env.AIOS_ALLOWED_DIRS || '').split(path.delimiter).filter(Boolean).map((d) => path.resolve(d));
if (!TOKEN) { console.error('Set DESKTOP_AGENT_TOKEN (same value as on the server).'); process.exit(1); }
if (!ALLOWED.length) console.warn('No AIOS_ALLOWED_DIRS set: every file request will be refused.');

const call = async (p, body) => {
  const r = await fetch(SERVER + p, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
};

async function safePath(p) {
  const real = await fs.realpath(path.resolve(p));           // resolves symlinks, so ../ and links can't escape
  if (!ALLOWED.some((d) => real === d || real.startsWith(d + path.sep))) throw new Error(`Not an authorized folder: ${p}`);
  return real;
}

async function run(task) {
  const p = await safePath(task.path);
  if (task.action === 'list_dir') {
    const items = await fs.readdir(p, { withFileTypes: true });
    return items.slice(0, 500).map((i) => (i.isDirectory() ? `${i.name}/` : i.name)).join('\n');
  }
  if (task.action === 'read_file') {
    const st = await fs.stat(p);
    if (st.size > 200_000) throw new Error('File larger than 200 KB; refused');
    return fs.readFile(p, 'utf8');
  }
  throw new Error(`Action not allowed: ${task.action}`);
}

let backoff = 5000;
async function loop() {
  try {
    const hb = await call('/api/agent/heartbeat');
    if (!hb.halted) {
      const { task } = await call('/api/agent/next');
      if (task) {
        try { await call(`/api/agent/result/${task.id}`, { ok: true, output: await run(task) }); console.log(`✓ task ${task.id} ${task.action}`); }
        catch (e) { await call(`/api/agent/result/${task.id}`, { ok: false, error: e.message }); console.log(`✗ task ${task.id}: ${e.message}`); }
      }
    }
    backoff = 5000;
  } catch (e) {
    console.warn('server unreachable:', e.message);
    backoff = Math.min(backoff * 2, 120000);                  // automatic recovery with backoff
  }
  setTimeout(loop, backoff);
}
console.log(`Desktop agent connected to ${SERVER}. Authorized folders:\n  ${ALLOWED.join('\n  ') || '(none)'}`);
loop();
