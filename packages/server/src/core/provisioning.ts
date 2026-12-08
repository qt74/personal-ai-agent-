import type { Employee } from '@ai-os/shared';
import { STATE_LABELS } from '@ai-os/shared';
import { getDb, nowIso } from '../db/index.js';

/**
 * Give employees the rows they need to exist at runtime: a workstation state
 * and a settings row.
 *
 * Both inserts are `ON CONFLICT DO NOTHING`, so this is safe to call as often
 * as it is useful. It lives apart from both the roster and the employee module
 * because each of them needs it and neither should import the other: the
 * roster calls it the moment someone is hired, so a new employee can be given
 * work immediately, and startup calls it for everyone.
 */
export function ensureEmployeeRows(employees: Employee[]): void {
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
    for (const e of employees) {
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
