import type { DepartmentId, Employee, ModelTier, PermissionLevel } from '@ai-os/shared';
import { DEPARTMENT_BY_ID, EMPLOYEES } from '@ai-os/shared';
import { getDb, nowIso, parseJson } from '../db/index.js';
import { id as newId } from './ids.js';
import { audit } from './audit.js';

/**
 * The live roster: the built-in staff defined in code, plus any specialist the
 * CEO created at runtime. Everything server-side reads the roster through here
 * rather than importing the static list, so a new employee is a first-class
 * member of the company the moment it is created.
 */

let cache: Employee[] | null = null;

function loadCustom(): Employee[] {
  const rows = getDb()
    .prepare(`SELECT employee_json FROM custom_employees WHERE archived = 0 ORDER BY created_at`)
    .all() as Array<Record<string, unknown>>;
  return rows
    .map((r) => parseJson<Employee | null>(r['employee_json'] as string, null))
    .filter((e): e is Employee => e !== null);
}

export function roster(): Employee[] {
  cache ??= [...EMPLOYEES, ...loadCustom()];
  return cache;
}

export function employeeById(employeeId: string): Employee | undefined {
  return roster().find((e) => e.id === employeeId);
}

export function isCustomEmployee(employeeId: string): boolean {
  return !EMPLOYEES.some((e) => e.id === employeeId) && employeeById(employeeId) !== undefined;
}

export function invalidateRoster(): void {
  cache = null;
}

export interface NewEmployeeInput {
  name: { en: string; ar: string };
  role: { en: string; ar: string };
  department: DepartmentId;
  mandate: { en: string; ar: string };
  personality: { en: string; ar: string };
  skills: string[];
  connectors: string[];
  defaultTier: ModelTier;
  permissionLevel: PermissionLevel;
  maxTokensPerTask: number;
  dailyCostCapUsd: number;
  avatar?: Employee['avatar'];
}

/**
 * Desks are recomputed for the whole room, so adding someone never drops a
 * character outside its walls or on top of a colleague.
 */
function layoutDepartment(department: DepartmentId, all: Employee[]): Employee[] {
  const room = DEPARTMENT_BY_ID[department]?.room;
  if (!room) return all;
  const inRoom = all.filter((e) => e.department === department);
  const total = inRoom.length;
  const inset = 62;
  const usable = Math.max(40, room.w - inset * 2);
  const step = total <= 1 ? 0 : usable / (total - 1);
  const placed = new Map<string, Employee['desk']>();
  inRoom.forEach((e, i) => {
    const x = total <= 1 ? room.x + room.w / 2 : room.x + inset + step * i;
    placed.set(e.id, { x: Math.round(x), y: Math.round(room.y + room.h - 62) });
  });
  return all.map((e) => {
    const desk = placed.get(e.id);
    return desk ? { ...e, desk } : e;
  });
}

const PALETTE = [
  { skin: '#e3b08a', hair: '#2a2118', outfit: '#2f4668', accent: '#4f8cff' },
  { skin: '#c98e63', hair: '#1d1812', outfit: '#3d2f5c', accent: '#8b6ef0' },
  { skin: '#f0c9a4', hair: '#4a2f1d', outfit: '#1f4a45', accent: '#2fa4c4' },
  { skin: '#a9714a', hair: '#161210', outfit: '#54324a', accent: '#d9519b' },
];

/**
 * Create a specialist. Caps are required and clamped: a new employee can never
 * be given a wider budget than the CEO's own per-task ceiling allows.
 */
export function createEmployee(input: NewEmployeeInput, maxPerTaskUsd: number): Employee {
  if (!DEPARTMENT_BY_ID[input.department]) {
    throw new Error(`unknown department: ${input.department}`);
  }
  const trimmed = input.name.en.trim();
  if (trimmed.length < 2) throw new Error('name is required');

  const employee: Employee = {
    id: newId('emp'),
    name: { en: trimmed, ar: input.name.ar.trim() || trimmed },
    role: { en: input.role.en.trim(), ar: input.role.ar.trim() || input.role.en.trim() },
    department: input.department,
    desk: { x: 0, y: 0 },
    facing: 'right',
    avatar: input.avatar ?? PALETTE[roster().length % PALETTE.length]!,
    defaultTier: input.defaultTier,
    connectors: [...new Set(input.connectors)],
    skills: input.skills.map((s) => s.trim().toLowerCase()).filter(Boolean),
    mandate: input.mandate,
    personality: input.personality,
    permissionLevel: input.permissionLevel,
    maxTokensPerTask: Math.max(500, Math.min(60_000, Math.round(input.maxTokensPerTask))),
    dailyCostCapUsd: Math.max(0, Math.min(maxPerTaskUsd * 20, input.dailyCostCapUsd)),
  };

  getDb()
    .prepare(
      `INSERT INTO custom_employees(id, employee_json, created_at, archived)
       VALUES(?, ?, ?, 0)`,
    )
    .run(employee.id, JSON.stringify(employee), nowIso());
  invalidateRoster();

  // Re-lay out the room now that it has one more desk.
  const laidOut = layoutDepartment(employee.department, roster());
  for (const e of laidOut) {
    if (isCustomEmployee(e.id)) {
      getDb()
        .prepare(`UPDATE custom_employees SET employee_json = ? WHERE id = ?`)
        .run(JSON.stringify(e), e.id);
    }
  }
  invalidateRoster();

  audit('ceo', 'employee.created', employee.id);
  return employeeById(employee.id)!;
}

/**
 * Retire a custom employee. Built-in staff cannot be deleted — disable them
 * instead, so their history and costs stay attributable.
 */
export function archiveEmployee(employeeId: string): void {
  if (!isCustomEmployee(employeeId)) {
    throw new Error('built-in employees can be disabled but not removed');
  }
  getDb().prepare(`UPDATE custom_employees SET archived = 1 WHERE id = ?`).run(employeeId);
  invalidateRoster();
  audit('ceo', 'employee.archived', employeeId);
}
