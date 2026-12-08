import type {
  Bilingual,
  CreateTaskInput,
  DepartmentId,
  ExecutionPath,
  Priority,
  Task,
  TaskStatus,
  TaskStep,
} from '@ai-os/shared';

import { getDb, nowIso, parseJson } from '../db/index.js';
import { audit } from './audit.js';
import { publish, recordActivity } from './bus.js';
import { isAvailable } from './employees.js';
import { id } from './ids.js';
import { employeeById, roster } from './roster.js';

function rowToTask(r: Record<string, any>): Task {
  return {
    id: r['id'] as string,
    title: r['title'] as string,
    brief: r['brief'] as string,
    employeeId: r['employee_id'] as string,
    department: r['department'] as DepartmentId,
    status: r['status'] as TaskStatus,
    priority: r['priority'] as Priority,
    progress: r['progress'] as number,
    input: parseJson<Record<string, unknown>>(r['input_json'] as string, {}),
    output: r['output'] as string | null,
    sources: parseJson<string[]>(r['sources_json'] as string, []),
    steps: parseJson<TaskStep[]>(r['steps_json'] as string, []),
    tokensIn: r['tokens_in'] as number,
    tokensOut: r['tokens_out'] as number,
    cachedIn: r['cached_in'] as number,
    costUsd: r['cost_usd'] as number,
    executionPath: r['execution_path'] as ExecutionPath | null,
    error: r['error'] as string | null,
    approvalId: r['approval_id'] as string | null,
    qaVerdict: r['qa_verdict'] as Task['qaVerdict'],
    qaNotes: parseJson<Bilingual[]>(r['qa_notes'] as string, []),
    origin: r['origin'] as Task['origin'],
    requiresDesktop: Boolean(r['requires_desktop']),
    runAfter: r['run_after'] as string | null,
    createdAt: r['created_at'] as string,
    startedAt: r['started_at'] as string | null,
    finishedAt: r['finished_at'] as string | null,
  };
}

/**
 * Pick the best-matching employee from the task text. Pure keyword scoring —
 * routing itself never costs a token. Unavailable employees are skipped so
 * work does not queue behind someone the CEO has paused.
 */
export function routeToEmployee(text: string): string {
  const haystack = text.toLowerCase();
  let best = { id: 'chief-of-staff', score: -1 };

  for (const e of roster()) {
    if (!isAvailable(e.id)) continue;
    let score = 0;
    for (const skill of e.skills) {
      if (haystack.includes(skill.toLowerCase())) score += skill.includes(' ') ? 3 : 2;
    }
    // Addressing someone by name is the strongest signal.
    if (haystack.includes(e.name.en.toLowerCase()) || haystack.includes(e.name.ar)) score += 6;
    if (score > best.score) best = { id: e.id, score };
  }
  // Nothing matched: the Chief of Staff decides, which is its mandate.
  return best.score <= 0 ? 'chief-of-staff' : best.id;
}

export function createTask(input: CreateTaskInput): Task {
  const employeeId = input.employeeId ?? routeToEmployee(`${input.title} ${input.brief ?? ''}`);
  const employee = employeeById(employeeId);
  if (!employee) throw new Error(`unknown employee: ${employeeId}`);

  const scheduled = Boolean(input.runAfter && new Date(input.runAfter).getTime() > Date.now());

  const task: Task = {
    id: id('task'),
    title: input.title.trim(),
    brief: (input.brief ?? '').trim(),
    employeeId,
    department: employee.department,
    status: scheduled ? 'scheduled' : 'queued',
    priority: input.priority ?? 3,
    progress: 0,
    input: input.input ?? {},
    output: null,
    sources: [],
    steps: [],
    tokensIn: 0,
    tokensOut: 0,
    cachedIn: 0,
    costUsd: 0,
    executionPath: null,
    error: null,
    approvalId: null,
    qaVerdict: null,
    qaNotes: [],
    origin: input.origin ?? 'ceo',
    requiresDesktop: input.requiresDesktop ?? false,
    runAfter: input.runAfter ?? null,
    createdAt: nowIso(),
    startedAt: null,
    finishedAt: null,
  };

  getDb()
    .prepare(
      `INSERT INTO tasks(id, title, brief, employee_id, department, status, priority, progress,
         input_json, sources_json, steps_json, origin, requires_desktop, run_after, created_at)
       VALUES(@id, @title, @brief, @employeeId, @department, @status, @priority, 0,
         @inputJson, '[]', '[]', @origin, @requiresDesktop, @runAfter, @createdAt)`,
    )
    .run({
      id: task.id,
      title: task.title,
      brief: task.brief,
      employeeId: task.employeeId,
      department: task.department,
      status: task.status,
      priority: task.priority,
      inputJson: JSON.stringify(task.input),
      origin: task.origin,
      requiresDesktop: task.requiresDesktop ? 1 : 0,
      runAfter: task.runAfter,
      createdAt: task.createdAt,
    });

  publish({ type: 'task', data: task });
  recordActivity({
    kind: 'task.created',
    employeeId: task.employeeId,
    taskId: task.id,
    text: {
      en: `${employee.name.en} was assigned "${task.title}".`,
      ar: `تم تكليف ${employee.name.ar} بـ«${task.title}».`,
    },
    path: 'rule',
  });
  return task;
}

export function getTask(taskId: string): Task | null {
  const row = getDb().prepare(`SELECT * FROM tasks WHERE id = ?`).get(taskId) as
    | Record<string, any>
    | undefined;
  return row ? rowToTask(row) : null;
}

export function listTasks(
  opts: { status?: TaskStatus; employeeId?: string; limit?: number } = {},
): Task[] {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (opts.status) {
    clauses.push('status = ?');
    params.push(opts.status);
  }
  if (opts.employeeId) {
    clauses.push('employee_id = ?');
    params.push(opts.employeeId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(opts.limit ?? 150);
  const rows = getDb()
    .prepare(`SELECT * FROM tasks ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params) as Array<Record<string, any>>;
  return rows.map(rowToTask);
}

/**
 * The next piece of work: highest priority, oldest first, skipping employees
 * the CEO has paused or disabled and work parked for the desktop host.
 */
export function nextQueuedTask(opts: { desktopConnected: boolean }): Task | null {
  const rows = getDb()
    .prepare(
      `SELECT * FROM tasks WHERE status = 'queued'
       ORDER BY priority ASC, created_at ASC LIMIT 40`,
    )
    .all() as Array<Record<string, any>>;
  for (const row of rows) {
    const task = rowToTask(row);
    if (task.requiresDesktop && !opts.desktopConnected) continue;
    if (!isAvailable(task.employeeId)) continue;
    return task;
  }
  return null;
}

/** Scheduled tasks whose time has come become queued. Pure clock arithmetic. */
export function releaseDueScheduledTasks(): number {
  const res = getDb()
    .prepare(
      `UPDATE tasks SET status = 'queued'
       WHERE status = 'scheduled' AND run_after IS NOT NULL AND run_after <= ?`,
    )
    .run(nowIso());
  return res.changes;
}

export function updateTask(taskId: string, patch: Partial<Task>): Task | null {
  const current = getTask(taskId);
  if (!current) return null;
  const next: Task = { ...current, ...patch };
  getDb()
    .prepare(
      `UPDATE tasks SET title = @title, brief = @brief, employee_id = @employeeId,
         department = @department, status = @status, priority = @priority, progress = @progress,
         input_json = @inputJson, output = @output, sources_json = @sourcesJson,
         steps_json = @stepsJson, tokens_in = @tokensIn, tokens_out = @tokensOut,
         cached_in = @cachedIn, cost_usd = @costUsd, execution_path = @executionPath,
         error = @error, approval_id = @approvalId, qa_verdict = @qaVerdict, qa_notes = @qaNotes,
         requires_desktop = @requiresDesktop, run_after = @runAfter,
         started_at = @startedAt, finished_at = @finishedAt
       WHERE id = @id`,
    )
    .run({
      id: next.id,
      title: next.title,
      brief: next.brief,
      employeeId: next.employeeId,
      department: next.department,
      status: next.status,
      priority: next.priority,
      progress: next.progress,
      inputJson: JSON.stringify(next.input),
      output: next.output,
      sourcesJson: JSON.stringify(next.sources),
      stepsJson: JSON.stringify(next.steps),
      tokensIn: next.tokensIn,
      tokensOut: next.tokensOut,
      cachedIn: next.cachedIn,
      costUsd: next.costUsd,
      executionPath: next.executionPath,
      error: next.error,
      approvalId: next.approvalId,
      qaVerdict: next.qaVerdict,
      qaNotes: JSON.stringify(next.qaNotes),
      requiresDesktop: next.requiresDesktop ? 1 : 0,
      runAfter: next.runAfter,
      startedAt: next.startedAt,
      finishedAt: next.finishedAt,
    });
  publish({ type: 'task', data: next });
  return next;
}

/** Append an execution step and roll its measured usage into the task totals. */
export function appendStep(taskId: string, step: TaskStep): Task | null {
  const task = getTask(taskId);
  if (!task) return null;
  return updateTask(taskId, {
    steps: [...task.steps, step],
    tokensIn: task.tokensIn + step.tokensIn,
    tokensOut: task.tokensOut + step.tokensOut,
    cachedIn: task.cachedIn + step.cachedIn,
    costUsd: task.costUsd + step.costUsd,
  });
}

export function setTaskProgress(taskId: string, progress: number): void {
  getDb()
    .prepare(`UPDATE tasks SET progress = ? WHERE id = ?`)
    .run(Math.max(0, Math.min(100, Math.round(progress))), taskId);
}

export function cancelTask(taskId: string): Task | null {
  const task = getTask(taskId);
  if (!task || ['done', 'failed', 'cancelled'].includes(task.status)) return task;
  audit('ceo', 'task.cancelled', taskId, { title: task.title });
  const next = updateTask(taskId, { status: 'cancelled', finishedAt: nowIso() });
  recordActivity({
    kind: 'task.cancelled',
    employeeId: task.employeeId,
    taskId,
    text: { en: `You cancelled "${task.title}".`, ar: `ألغيت «${task.title}».` },
    path: 'system',
  });
  return next;
}

export function reprioritiseTask(taskId: string, priority: Priority): Task | null {
  audit('ceo', 'task.reprioritised', taskId, { priority });
  return updateTask(taskId, { priority });
}

export function reassignTask(taskId: string, employeeId: string): Task | null {
  const employee = employeeById(employeeId);
  if (!employee) return null;
  audit('ceo', 'task.reassigned', taskId, { employeeId });
  return updateTask(taskId, { employeeId, department: employee.department });
}

export function queueDepth(): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','scheduled')`)
    .get() as { n: number };
  return row.n;
}

export function desktopQueueDepth(): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM tasks WHERE status = 'queued' AND requires_desktop = 1`)
    .get() as { n: number };
  return row.n;
}

export function countByStatus(): Record<string, number> {
  const rows = getDb()
    .prepare(`SELECT status, COUNT(*) AS n FROM tasks GROUP BY status`)
    .all() as Array<{ status: string; n: number }>;
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}
