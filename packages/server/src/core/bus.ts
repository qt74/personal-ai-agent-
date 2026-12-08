import type { Activity, ActivityKind, Bilingual, ExecutionPath, ServerEvent } from '@ai-os/shared';
import { getDb, nowIso } from '../db/index.js';
import { id } from './ids.js';
import { log } from '../logger.js';

type Listener = (event: ServerEvent) => void;

const listeners = new Set<Listener>();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Fan an event out to every connected client. Never throws into callers. */
export function publish(event: ServerEvent): void {
  for (const fn of listeners) {
    try {
      fn(event);
    } catch (err) {
      log.warn('listener failed', String(err));
    }
  }
}

export interface RecordActivityInput {
  kind: ActivityKind;
  text: Bilingual;
  employeeId?: string | null;
  taskId?: string | null;
  path?: ExecutionPath | 'system';
  costUsd?: number;
}

/** Persist an activity line and push it to the live feed. */
export function recordActivity(input: RecordActivityInput): Activity {
  const activity: Activity = {
    id: id('act'),
    kind: input.kind,
    employeeId: input.employeeId ?? null,
    taskId: input.taskId ?? null,
    text: input.text,
    path: input.path ?? 'system',
    costUsd: input.costUsd ?? 0,
    at: nowIso(),
  };
  getDb()
    .prepare(
      `INSERT INTO activity(id, kind, employee_id, task_id, text_en, text_ar, path, cost_usd, at)
       VALUES(@id, @kind, @employeeId, @taskId, @textEn, @textAr, @path, @costUsd, @at)`,
    )
    .run({
      id: activity.id,
      kind: activity.kind,
      employeeId: activity.employeeId,
      taskId: activity.taskId,
      textEn: activity.text.en,
      textAr: activity.text.ar,
      path: activity.path,
      costUsd: activity.costUsd,
      at: activity.at,
    });
  publish({ type: 'activity', data: activity });
  return activity;
}

export function recentActivity(limit = 120): Activity[] {
  const rows = getDb()
    .prepare(`SELECT * FROM activity ORDER BY at DESC, rowid DESC LIMIT ?`)
    .all(limit) as Array<Record<string, any>>;
  return rows
    .map((r) => ({
      id: r['id'] as string,
      kind: r['kind'] as ActivityKind,
      employeeId: r['employee_id'] as string | null,
      taskId: r['task_id'] as string | null,
      text: { en: r['text_en'] as string, ar: r['text_ar'] as string },
      path: r['path'] as ExecutionPath | 'system',
      costUsd: r['cost_usd'] as number,
      at: r['at'] as string,
    }))
    .reverse();
}
