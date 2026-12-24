/**
 * Load test: N virtual users, each logged in, looping over a weighted request mix with
 * think time between requests (an "active user", not a request flood).
 *
 *   BASE_URLS=http://localhost:3000[,http://localhost:3001…] LOAD_STAGES=500,1000,3000 LOAD_SECONDS=45 npm run loadtest
 *
 * Results are written to reports/loadtest-<timestamp>.json and printed as a table.
 * Numbers describe the machine the test ran on. They are not a statement about any
 * other deployment until the same test is run there.
 */
import { writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { Pool } from 'pg';

const BASES = (process.env.BASE_URLS ?? process.env.BASE_URL ?? 'http://localhost:3000').split(',').map((u) => u.trim());
const BASE = BASES[0];
let rr = 0;
/** Round-robin across instances, standing in for a load balancer. Sessions live in PostgreSQL, so any instance serves any user. */
const nextBase = () => BASES[rr++ % BASES.length];
const STAGES = (process.env.LOAD_STAGES ?? '500,1000,3000').split(',').map(Number);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 45);
const THINK_MIN = Number(process.env.THINK_MIN_MS ?? 1000);
const THINK_MAX = Number(process.env.THINK_MAX_MS ?? 3000);
const EMAIL = process.env.LOAD_EMAIL ?? 'owner@example.test';
const PASSWORD = process.env.LOAD_PASSWORD ?? 'Synthetic-Dev-2026!';

// Weighted mix: what owners, staff and public visitors actually request.
const MIX: Array<{ path: string; weight: number; auth: boolean }> = [
  { path: '/rent', weight: 25, auth: false },
  { path: '/api/health', weight: 5, auth: false },
  { path: '/dashboard', weight: 15, auth: true },
  { path: '/properties', weight: 15, auth: true },
  { path: '/leases', weight: 15, auth: true },
  { path: '/finance', weight: 10, auth: true },
  { path: '/finance/reconciliation', weight: 10, auth: true },
  { path: '/maintenance', weight: 5, auth: true },
];
const totalWeight = MIX.reduce((t, m) => t + m.weight, 0);
const pickRoute = () => {
  let r = Math.random() * totalWeight;
  for (const m of MIX) { if ((r -= m.weight) < 0) return m; }
  return MIX[0];
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);

async function login(): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: BASE },
    body: new URLSearchParams({ email: EMAIL, password: PASSWORD }),
  });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('reos_session='));
  if (!cookie) throw new Error(`Login failed (${res.status}); seed the database and check LOAD_EMAIL/LOAD_PASSWORD.`);
  return cookie.split(';')[0];
}

async function dbSnapshot(pool: Pool) {
  const { rows } = await pool.query<{ xact_commit: string; xact_rollback: string; blks_hit: string; blks_read: string; deadlocks: string }>(
    'select xact_commit, xact_rollback, blks_hit, blks_read, deadlocks from pg_stat_database where datname = current_database()');
  const conn = await pool.query<{ n: string }>('select count(*) n from pg_stat_activity where datname = current_database()');
  return { ...rows[0], connections: Number(conn.rows[0].n) };
}

async function stage(users: number, cookies: string[], pool: Pool) {
  const latencies: number[] = [];
  const byRoute = new Map<string, number[]>();
  let errors = 0, completed = 0, peakConnections = 0;
  const errorKinds = new Map<string, number>();
  const deadline = Date.now() + SECONDS * 1000;
  const before = await dbSnapshot(pool);
  const sampler = setInterval(async () => {
    try { peakConnections = Math.max(peakConnections, (await dbSnapshot(pool)).connections); } catch { /* ignore */ }
  }, 1000);

  const vu = async (i: number) => {
    await sleep(Math.random() * Math.min(5000, SECONDS * 200));        // ramp-up spread
    while (Date.now() < deadline) {
      const route = pickRoute();
      const started = performance.now();
      try {
        const res = await fetch(nextBase() + route.path, {
          redirect: 'manual', signal: AbortSignal.timeout(30_000),
          headers: route.auth ? { cookie: cookies[i % cookies.length] } : {},
        });
        await res.arrayBuffer();
        const ms = performance.now() - started;
        if (res.status >= 400 || (route.auth && res.status >= 300)) {
          errors += 1; errorKinds.set(`HTTP ${res.status}`, (errorKinds.get(`HTTP ${res.status}`) ?? 0) + 1);
        } else {
          latencies.push(ms);
          const list = byRoute.get(route.path) ?? []; list.push(ms); byRoute.set(route.path, list);
        }
      } catch (e) {
        errors += 1;
        const kind = e instanceof Error ? e.name : 'error';
        errorKinds.set(kind, (errorKinds.get(kind) ?? 0) + 1);
      }
      completed += 1;
      await sleep(THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN));
    }
  };

  const wall = performance.now();
  await Promise.all(Array.from({ length: users }, (_, i) => vu(i)));
  const elapsed = (performance.now() - wall) / 1000;
  clearInterval(sampler);
  const after = await dbSnapshot(pool);

  latencies.sort((a, b) => a - b);
  return {
    users, seconds: Number(elapsed.toFixed(1)), requests: completed, errors,
    errorRate: completed ? Number(((errors / completed) * 100).toFixed(2)) : 0,
    throughputRps: Number((completed / elapsed).toFixed(1)),
    latencyMs: { p50: Math.round(pct(latencies, 50)), p95: Math.round(pct(latencies, 95)), p99: Math.round(pct(latencies, 99)), max: Math.round(latencies.at(-1) ?? 0) },
    byRoute: Object.fromEntries([...byRoute].map(([k, v]) => { v.sort((a, b) => a - b); return [k, { n: v.length, p50: Math.round(pct(v, 50)), p95: Math.round(pct(v, 95)) }]; })),
    errorKinds: Object.fromEntries(errorKinds),
    database: {
      transactions: Number(after.xact_commit) - Number(before.xact_commit),
      rollbacks: Number(after.xact_rollback) - Number(before.xact_rollback),
      cacheHitRatio: Number(((Number(after.blks_hit) - Number(before.blks_hit)) /
        Math.max(1, (Number(after.blks_hit) - Number(before.blks_hit)) + (Number(after.blks_read) - Number(before.blks_read)))).toFixed(4)),
      deadlocks: Number(after.deadlocks) - Number(before.deadlocks),
      peakConnections,
    },
  };
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://reos:reos_dev_password@127.0.0.1:5432/reos', max: 2 });
  console.log(`Logging in ${Math.min(50, Math.max(...STAGES))} sessions…`);
  const cookies: string[] = [];
  for (let i = 0; i < 50; i += 1) cookies.push(await login());

  const results = [];
  for (const users of STAGES) {
    console.log(`\nStage: ${users} concurrent users for ${SECONDS}s (think time ${THINK_MIN}-${THINK_MAX} ms)…`);
    const r = await stage(users, cookies, pool);
    results.push(r);
    console.log(`  ${r.requests} requests · ${r.throughputRps} req/s · errors ${r.errorRate}% · p50 ${r.latencyMs.p50} ms · p95 ${r.latencyMs.p95} ms · p99 ${r.latencyMs.p99} ms`);
    await sleep(5000);
  }
  await pool.end();

  const report = {
    generatedAt: new Date().toISOString(), instances: BASES,
    environment: { cpus: cpus().length, cpuModel: cpus()[0]?.model, memoryGb: Number((totalmem() / 2 ** 30).toFixed(1)), node: process.version,
                   note: 'Load generator, application server and PostgreSQL shared one machine.' },
    config: { seconds: SECONDS, thinkMs: [THINK_MIN, THINK_MAX], mix: MIX },
    results,
  };
  const file = `reports/loadtest-${report.generatedAt.replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`\nWritten ${file}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
