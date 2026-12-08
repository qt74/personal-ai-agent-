import type { Task } from '@ai-os/shared';
import { config } from '../config.js';
import { getDb, nowIso } from '../db/index.js';
import { log } from '../logger.js';
import { expireStaleApprovals } from './approvals.js';
import { recordActivity } from './bus.js';
import { pruneCache } from './cache.js';
import { isAvailable } from './employees.js';
import { noteTick, publishHealth, setWorkerRunning } from './health.js';
import { id } from './ids.js';
import { pruneExpiredMemories } from './memory.js';
import { emergencyStopped } from './state.js';
import { createTask, releaseDueScheduledTasks } from './tasks.js';

/**
 * The scheduler.
 *
 * 24/7 availability does not mean 24/7 generation. Each tick is pure
 * bookkeeping — clock comparisons, cache pruning, queue release — and costs
 * nothing. It only enqueues work; the worker decides whether a model is
 * needed at all, and most routines resolve on rules.
 */

export interface Routine {
  id: string;
  employeeId: string;
  title: string;
  brief: string;
  intervalMins: number;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string;
  createdAt: string;
}

function rowToRoutine(r: Record<string, any>): Routine {
  return {
    id: r['id'] as string,
    employeeId: r['employee_id'] as string,
    title: r['title'] as string,
    brief: r['brief'] as string,
    intervalMins: r['interval_mins'] as number,
    enabled: Boolean(r['enabled']),
    lastRunAt: r['last_run_at'] as string | null,
    nextRunAt: r['next_run_at'] as string,
    createdAt: r['created_at'] as string,
  };
}

export function listRoutines(): Routine[] {
  const rows = getDb()
    .prepare(`SELECT * FROM routines ORDER BY next_run_at`)
    .all() as Array<Record<string, any>>;
  return rows.map(rowToRoutine);
}

export function createRoutine(args: {
  employeeId: string;
  title: string;
  brief?: string;
  intervalMins: number;
  startDelayMins?: number;
}): Routine {
  const routine: Routine = {
    id: id('routine'),
    employeeId: args.employeeId,
    title: args.title,
    brief: args.brief ?? '',
    intervalMins: Math.max(5, args.intervalMins),
    enabled: true,
    lastRunAt: null,
    nextRunAt: new Date(Date.now() + (args.startDelayMins ?? 1) * 60_000).toISOString(),
    createdAt: nowIso(),
  };
  getDb()
    .prepare(
      `INSERT INTO routines(id, employee_id, title, brief, interval_mins, enabled,
         last_run_at, next_run_at, created_at)
       VALUES(@id, @employeeId, @title, @brief, @intervalMins, 1, NULL, @nextRunAt, @createdAt)`,
    )
    .run(routine);
  return routine;
}

export function setRoutineEnabled(routineId: string, enabled: boolean): void {
  getDb().prepare(`UPDATE routines SET enabled = ? WHERE id = ?`).run(enabled ? 1 : 0, routineId);
}

export function deleteRoutine(routineId: string): boolean {
  return getDb().prepare(`DELETE FROM routines WHERE id = ?`).run(routineId).changes > 0;
}

/** Install the standing routines a fresh office starts with. */
export function seedDefaultRoutines(): void {
  const existing = getDb().prepare(`SELECT COUNT(*) AS n FROM routines`).get() as { n: number };
  if (existing.n > 0) return;

  createRoutine({
    employeeId: 'email-manager',
    title: 'Inbox sweep',
    brief: 'Sort new mail into junk, bulk, reference and needs-you. Rules only.',
    intervalMins: 60,
    startDelayMins: 2,
  });
  createRoutine({
    employeeId: 'daily-planner',
    title: 'Plan my day',
    brief: 'Rebuild the day around current commitments, keeping focus blocks and rest.',
    intervalMins: 12 * 60,
    startDelayMins: 3,
  });
  createRoutine({
    employeeId: 'integration-manager',
    title: 'Integration health check',
    brief: 'Report connector status and any recorded failures.',
    intervalMins: 6 * 60,
    startDelayMins: 5,
  });
  log.info('seeded default zero-token routines');
}

/** Routines whose time has come. Pure clock comparison — no model involved. */
function dueRoutines(): Routine[] {
  const rows = getDb()
    .prepare(`SELECT * FROM routines WHERE enabled = 1 AND next_run_at <= ?`)
    .all(nowIso()) as Array<Record<string, any>>;
  return rows.map(rowToRoutine);
}

function markRan(routine: Routine): void {
  getDb()
    .prepare(`UPDATE routines SET last_run_at = ?, next_run_at = ? WHERE id = ?`)
    .run(
      nowIso(),
      new Date(Date.now() + routine.intervalMins * 60_000).toISOString(),
      routine.id,
    );
}

/** One scheduler tick. Returns the tasks it enqueued. */
export function tick(): Task[] {
  noteTick();
  const created: Task[] = [];

  if (emergencyStopped()) {
    publishHealth();
    return created;
  }

  // Housekeeping first — all of it deterministic and free.
  releaseDueScheduledTasks();
  const expired = expireStaleApprovals();
  const prunedCache = pruneCache();
  const prunedMemories = pruneExpiredMemories();
  if (expired || prunedCache || prunedMemories) {
    log.debug(`tick housekeeping: ${expired} approvals, ${prunedCache} cache, ${prunedMemories} memories`);
  }

  for (const routine of dueRoutines()) {
    if (!isAvailable(routine.employeeId)) {
      // Still advance the clock so a paused employee does not build a backlog.
      markRan(routine);
      continue;
    }
    const task = createTask({
      title: routine.title,
      brief: routine.brief,
      employeeId: routine.employeeId,
      origin: 'schedule',
      priority: 4,
    });
    created.push(task);
    markRan(routine);
  }

  if (created.length) {
    recordActivity({
      kind: 'system',
      text: {
        en: `Scheduler queued ${created.length} routine task(s) — no tokens used to decide that.`,
        ar: `جدول المهام أضاف ${created.length} مهمة روتينية — بلا أي استهلاك رموز.`,
      },
      path: 'rule',
    });
  }

  publishHealth();
  return created;
}

let timer: NodeJS.Timeout | null = null;

export function startScheduler(onTick: () => void | Promise<void>): void {
  if (timer) return;
  setWorkerRunning(true);
  timer = setInterval(() => {
    try {
      tick();
      void onTick();
    } catch (err) {
      log.error('scheduler tick failed', String(err));
    }
  }, config.tickMs);
  // Do not hold the process open purely for the timer.
  timer.unref?.();
  log.info(`scheduler started, tick every ${Math.round(config.tickMs / 1000)}s`);
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
  setWorkerRunning(false);
}
