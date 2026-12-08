// Durable task queue on Postgres. Claims with FOR UPDATE SKIP LOCKED so two
// workers never run the same task; retries transient errors with backoff;
// recovers tasks left running by a crash. Event-driven wakeups, adaptive polling.
import { q, q1, getSetting } from './db.js';
import { bus, emit, setEmployeeState } from './events.js';
import { config } from './config.js';
import { processTask } from './engine.js';

const CONCURRENCY = 3;
let running = 0;
let timer = null;
let stopped = false;
let idleDelay = 1000;

export async function createTask({ employeeId, title, input, priority = 3, essential = true, idempotencyKey = null, runAfter = null, requiresLocal = false, tier = null }) {
  const row = await q1(`INSERT INTO tasks(employee_id,title,input,priority,essential,idempotency_key,run_after,requires_local,status,tier)
     VALUES($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz, now()),$8,$9,$10)
     ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
    [employeeId, title.slice(0, 140), input, priority, essential, idempotencyKey, runAfter, requiresLocal, requiresLocal ? 'scheduled' : 'queued', tier]);
  if (!row) return null; // duplicate prevented
  await emit('task.created', { employeeId, taskId: Number(row.id), data: { title: row.title, priority } });
  if (requiresLocal || runAfter) await setEmployeeState(employeeId, 'scheduled', `Scheduled: ${row.title}`, Number(row.id)).catch(() => {});
  kick();
  return row;
}

async function claim() {
  return q1(`UPDATE tasks SET status='working', locked_by=$1, locked_at=now(), attempts=attempts+1, started_at=COALESCE(started_at, now())
    WHERE id = (
      SELECT t.id FROM tasks t JOIN employees e ON e.id=t.employee_id
      WHERE t.status='queued' AND t.run_after <= now() AND t.requires_local=false AND e.enabled AND NOT e.paused
        AND NOT EXISTS (SELECT 1 FROM tasks w WHERE w.employee_id=t.employee_id AND w.status='working')
      ORDER BY t.priority, t.id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING *`, [config.workerId]);
}

const isTransient = (e) => !e.permanent && (e.status === 429 || e.status >= 500 || /ECONNRESET|ETIMEDOUT|fetch failed|overloaded/i.test(e.message));

async function runOne(task) {
  running++;
  try {
    await processTask(task);
  } catch (e) {
    if (isTransient(e) && task.attempts < task.max_attempts) {
      const backoff = 2 ** task.attempts * 15;
      await q(`UPDATE tasks SET status='queued', locked_by=NULL, error=$2, run_after=now() + ($3::int || ' seconds')::interval WHERE id=$1`, [task.id, e.message, backoff]);
      await setEmployeeState(task.employee_id, 'scheduled', `Retrying in ${backoff}s`, task.id);
      await emit('task.retry', { employeeId: task.employee_id, taskId: task.id, data: { error: e.message, backoff } });
    } else {
      const status = e.budget && !e.hard ? 'paused' : 'error';
      await q(`UPDATE tasks SET status=$3, error=$2, locked_by=NULL, finished_at=now() WHERE id=$1`, [task.id, e.message, status]);
      await setEmployeeState(task.employee_id, 'error', e.message.slice(0, 120), task.id);
      await emit('task.error', { employeeId: task.employee_id, taskId: task.id, data: { error: e.message, budget: !!e.budget } });
    }
  } finally {
    running--;
    kick();
  }
}

async function tick() {
  timer = null;
  if (stopped) return;
  try {
    if (await getSetting('halted')) { schedule(5000); return; }
    let got = false;
    while (running < CONCURRENCY) {
      const t = await claim();
      if (!t) break;
      got = true;
      t.id = Number(t.id);
      runOne(t);
    }
    idleDelay = got ? 1000 : Math.min(idleDelay * 1.5, 15000); // adaptive polling
  } catch (e) { console.error('queue tick', e.message); }
  schedule(idleDelay);
}
function schedule(ms) { if (!timer && !stopped) timer = setTimeout(tick, ms); }
export function kick() { idleDelay = 1000; if (timer) { clearTimeout(timer); timer = null; } schedule(50); }

export async function startQueue() {
  stopped = false;
  // Crash recovery: anything "working" for >10 min with no live worker goes back to the queue.
  await q(`UPDATE tasks SET status='queued', locked_by=NULL WHERE status='working' AND (locked_at < now() - interval '10 minutes' OR locked_by IS NULL OR locked_by=$1)`, [config.workerId]);
  bus.on('event', (e) => { if (e.type === 'task.created' || e.type === 'system.resumed') kick(); });
  kick();
}
export function stopQueue() { stopped = true; if (timer) clearTimeout(timer); }
export const queueStats = () => ({ running, concurrency: CONCURRENCY });
