// Event bus: every real state change is written to the events table and pushed
// to connected clients over Server-Sent Events. The office animations are driven
// only by these events — nothing is animated without a backend change behind it.
import { EventEmitter } from 'node:events';
import { q, q1 } from './db.js';

export const bus = new EventEmitter();
bus.setMaxListeners(100);

export async function emit(type, { employeeId = null, taskId = null, data = {} } = {}) {
  const row = await q1('INSERT INTO events(type,employee_id,task_id,data) VALUES($1,$2,$3,$4) RETURNING id, at',
    [type, employeeId, taskId, JSON.stringify(data)]);
  const evt = { id: Number(row.id), type, employeeId, taskId, data, at: row.at };
  bus.emit('event', evt);
  return evt;
}

// Employee state machine. Allowed states mirror the spec.
export const STATES = ['idle', 'working', 'researching', 'designing', 'analyzing', 'collaborating',
  'scheduled', 'waiting_approval', 'completed', 'error', 'offline'];

export async function setEmployeeState(employeeId, state, activity = null, taskId = undefined) {
  if (!STATES.includes(state)) throw new Error('bad state ' + state);
  const sets = ['state=$2', 'activity=$3'];
  const params = [employeeId, state, activity];
  if (taskId !== undefined) { sets.push('current_task_id=$4'); params.push(taskId); }
  await q(`UPDATE employees SET ${sets.join(',')} WHERE id=$1`, params);
  await emit('employee.state', { employeeId, taskId: taskId ?? null, data: { state, activity } });
}

export async function notify(title, body = '', level = 'info', dedupeKey = null) {
  const row = await q1(`INSERT INTO notifications(title,body,level,dedupe_key) VALUES($1,$2,$3,$4)
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [title, body, level, dedupeKey]);
  if (!row) return null; // already notified
  bus.emit('notify', { id: Number(row.id), title, body, level });
  await emit('notification', { data: { title, body, level } });
  return row.id;
}
