import type {
  Bilingual,
  EmployeeRuntime,
  EmployeeSettings,
  EmployeeState,
  PermissionLevel,
} from '@ai-os/shared';
import { DEPARTMENTS, MEETING_SEATS, STATE_LABELS } from '@ai-os/shared';
import { getDb, nowIso, parseJson } from '../db/index.js';
import { audit } from './audit.js';
import { publish, recordActivity } from './bus.js';
import { employeeById, roster } from './roster.js';

function rowToRuntime(r: Record<string, any>): EmployeeRuntime {
  return {
    employeeId: r['employee_id'] as string,
    state: r['state'] as EmployeeState,
    currentTaskId: r['current_task_id'] as string | null,
    progress: (r['progress'] as number | null) ?? null,
    statusLine: { en: r['status_en'] as string, ar: r['status_ar'] as string },
    activeTool: r['active_tool'] as string | null,
    position: { x: r['pos_x'] as number, y: r['pos_y'] as number },
    tasksCompleted: r['tasks_completed'] as number,
    tasksFailed: r['tasks_failed'] as number,
    tokensIn: r['tokens_in'] as number,
    tokensOut: r['tokens_out'] as number,
    costUsd: r['cost_usd'] as number,
    lastActiveAt: r['last_active_at'] as string | null,
    lastError: r['last_error'] as string | null,
  };
}

function rowToSettings(r: Record<string, any>): EmployeeSettings {
  return {
    employeeId: r['employee_id'] as string,
    enabled: Boolean(r['enabled']),
    paused: Boolean(r['paused']),
    permissionLevel: r['permission_level'] as PermissionLevel,
    maxTokensPerTask: r['max_tokens_task'] as number,
    dailyCostCapUsd: r['daily_cost_cap_usd'] as number,
    grantedConnectors: parseJson<string[]>(r['granted_json'] as string, []),
  };
}

/** Create runtime and settings rows for anyone in the roster who lacks them. */
export function seedEmployees(): void {
  const db = getDb();
  const insertRuntime = db.prepare(
    `INSERT INTO employee_runtime(employee_id, state, status_en, status_ar, pos_x, pos_y)
     VALUES(?, 'idle', ?, ?, ?, ?)
     ON CONFLICT(employee_id) DO NOTHING`,
  );
  const insertSettings = db.prepare(
    `INSERT INTO employee_settings(employee_id, enabled, paused, permission_level,
       max_tokens_task, daily_cost_cap_usd, granted_json, updated_at)
     VALUES(?, 1, 0, ?, ?, ?, ?, ?)
     ON CONFLICT(employee_id) DO NOTHING`,
  );
  db.transaction(() => {
    for (const e of roster()) {
      insertRuntime.run(e.id, STATE_LABELS.idle.en, STATE_LABELS.idle.ar, e.desk.x, e.desk.y);
      insertSettings.run(
        e.id,
        e.permissionLevel,
        e.maxTokensPerTask,
        e.dailyCostCapUsd,
        // Granted connectors default to the employee's own allow-list.
        JSON.stringify(e.connectors),
        nowIso(),
      );
    }
  })();
}

export function listRuntime(): EmployeeRuntime[] {
  const rows = getDb().prepare(`SELECT * FROM employee_runtime`).all() as Array<Record<string, any>>;
  return rows.map(rowToRuntime);
}

export function getRuntime(employeeId: string): EmployeeRuntime | null {
  const row = getDb()
    .prepare(`SELECT * FROM employee_runtime WHERE employee_id = ?`)
    .get(employeeId) as Record<string, any> | undefined;
  return row ? rowToRuntime(row) : null;
}

export function listSettings(): EmployeeSettings[] {
  const rows = getDb().prepare(`SELECT * FROM employee_settings`).all() as Array<Record<string, any>>;
  return rows.map(rowToSettings);
}

export function getSettings(employeeId: string): EmployeeSettings | null {
  const row = getDb()
    .prepare(`SELECT * FROM employee_settings WHERE employee_id = ?`)
    .get(employeeId) as Record<string, any> | undefined;
  return row ? rowToSettings(row) : null;
}

/**
 * Update the controls the CEO owns. `grantedConnectors` is intersected with the
 * employee's declared allow-list, so the UI can never widen permissions beyond
 * what the role was designed for.
 */
export function updateSettings(
  employeeId: string,
  patch: Partial<Omit<EmployeeSettings, 'employeeId'>>,
): EmployeeSettings | null {
  const employee = employeeById(employeeId);
  const current = getSettings(employeeId);
  if (!employee || !current) return null;

  const granted = patch.grantedConnectors
    ? patch.grantedConnectors.filter((c) => employee.connectors.includes(c))
    : current.grantedConnectors;

  const next: EmployeeSettings = {
    ...current,
    ...patch,
    grantedConnectors: granted,
    employeeId,
  };

  getDb()
    .prepare(
      `UPDATE employee_settings SET enabled = ?, paused = ?, permission_level = ?,
         max_tokens_task = ?, daily_cost_cap_usd = ?, granted_json = ?, updated_at = ?
       WHERE employee_id = ?`,
    )
    .run(
      next.enabled ? 1 : 0,
      next.paused ? 1 : 0,
      next.permissionLevel,
      next.maxTokensPerTask,
      next.dailyCostCapUsd,
      JSON.stringify(next.grantedConnectors),
      nowIso(),
      employeeId,
    );

  audit('ceo', 'employee.settings_changed', employeeId, patch as Record<string, unknown>);
  publish({ type: 'settings', data: next });

  // Reflect enable/pause immediately in the office.
  if (!next.enabled) setState(employeeId, 'disabled', STATE_LABELS.disabled, null);
  else if (next.paused) setState(employeeId, 'paused', STATE_LABELS.paused, null);
  else if (['disabled', 'paused'].includes(getRuntime(employeeId)?.state ?? '')) {
    setState(employeeId, 'idle', STATE_LABELS.idle, null);
  }
  return next;
}

/** True when this employee may be given work right now. */
export function isAvailable(employeeId: string): boolean {
  const s = getSettings(employeeId);
  return Boolean(s?.enabled && !s.paused);
}

/**
 * Move an employee into a new visible state. `collaborating` walks the
 * character to a meeting seat; every other state returns it to its own desk.
 */
export function setState(
  employeeId: string,
  state: EmployeeState,
  statusLine?: Bilingual,
  currentTaskId?: string | null,
  opts: { progress?: number | null; activeTool?: string | null; error?: string | null } = {},
): EmployeeRuntime | null {
  const employee = employeeById(employeeId);
  if (!employee) return null;

  const seatIndex = roster().findIndex((e) => e.id === employeeId) % MEETING_SEATS.length;
  const position = state === 'collaborating' ? MEETING_SEATS[seatIndex]! : employee.desk;
  const line = statusLine ?? STATE_LABELS[state];
  const existing = getRuntime(employeeId);

  getDb()
    .prepare(
      `UPDATE employee_runtime
       SET state = ?, status_en = ?, status_ar = ?, pos_x = ?, pos_y = ?,
           current_task_id = ?, progress = ?, active_tool = ?, last_active_at = ?,
           last_error = ?
       WHERE employee_id = ?`,
    )
    .run(
      state,
      line.en,
      line.ar,
      position.x,
      position.y,
      currentTaskId === undefined ? (existing?.currentTaskId ?? null) : currentTaskId,
      opts.progress === undefined ? (existing?.progress ?? null) : opts.progress,
      opts.activeTool === undefined ? (existing?.activeTool ?? null) : opts.activeTool,
      nowIso(),
      opts.error === undefined ? (existing?.lastError ?? null) : opts.error,
      employeeId,
    );

  const runtime = getRuntime(employeeId);
  if (runtime) publish({ type: 'runtime', data: runtime });
  return runtime;
}

/**
 * Re-seat an employee after their desk has moved. The state is unchanged —
 * only where the character stands.
 */
export function refreshPosition(employeeId: string): void {
  const runtime = getRuntime(employeeId);
  if (!runtime) return;
  setState(employeeId, runtime.state, runtime.statusLine, runtime.currentTaskId, {
    progress: runtime.progress,
    activeTool: runtime.activeTool,
    error: runtime.lastError,
  });
}

export function setProgress(employeeId: string, progress: number): void {
  getDb()
    .prepare(`UPDATE employee_runtime SET progress = ? WHERE employee_id = ?`)
    .run(Math.max(0, Math.min(100, Math.round(progress))), employeeId);
  const runtime = getRuntime(employeeId);
  if (runtime) publish({ type: 'runtime', data: runtime });
}

export function markTaskOutcome(employeeId: string, ok: boolean): void {
  getDb()
    .prepare(
      ok
        ? `UPDATE employee_runtime SET tasks_completed = tasks_completed + 1 WHERE employee_id = ?`
        : `UPDATE employee_runtime SET tasks_failed = tasks_failed + 1 WHERE employee_id = ?`,
    )
    .run(employeeId);
  const runtime = getRuntime(employeeId);
  if (runtime) publish({ type: 'runtime', data: runtime });
}

/** Bring the office online at boot, respecting disabled and paused settings. */
export function openOffice(): void {
  for (const e of roster()) {
    const s = getSettings(e.id);
    const state: EmployeeState = !s?.enabled ? 'disabled' : s.paused ? 'paused' : 'idle';
    setState(e.id, state, STATE_LABELS[state], null, { progress: null, activeTool: null });
  }
  recordActivity({
    kind: 'system',
    text: {
      en: `Office online — ${roster().length} employees staffing ${new Set(roster().map((e) => e.department)).size} of ${DEPARTMENTS.length} rooms.`,
      ar: `المكتب يعمل — ${roster().length} موظفاً يشغّلون ${new Set(roster().map((e) => e.department)).size} من ${DEPARTMENTS.length} غرف.`,
    },
    path: 'system',
  });
}

/** Park everyone when the emergency stop is engaged. */
export function closeOffice(): void {
  for (const e of roster()) setState(e.id, 'offline', STATE_LABELS.offline, null, { progress: null });
}
