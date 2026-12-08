import type { OfficeSnapshot } from '@ai-os/shared';
import { DEPARTMENTS } from '@ai-os/shared';
import { config } from '../config.js';
import { nowIso } from '../db/index.js';
import { recentActivity } from '../core/bus.js';
import { listApprovals } from '../core/approvals.js';
import { budgetStatus } from '../core/cost.js';
import { listRuntime, listSettings } from '../core/employees.js';
import { systemHealth } from '../core/health.js';
import { listMemories } from '../core/memory.js';
import { listSkills } from '../core/skills.js';
import { listTasks } from '../core/tasks.js';
import { listConnectors } from '../connectors/registry.js';
import { roster } from '../core/roster.js';

/** Everything a freshly connected client needs, in one round trip. */
export function snapshot(): OfficeSnapshot {
  return {
    ceoName: config.ceoName,
    timezone: config.timezone,
    locale: config.defaultLocale,
    departments: DEPARTMENTS,
    employees: roster(),
    settings: listSettings(),
    runtime: listRuntime(),
    tasks: listTasks({ limit: 80 }),
    activity: recentActivity(100),
    approvals: listApprovals(),
    memories: listMemories(),
    budget: budgetStatus(),
    connectors: listConnectors(),
    skills: listSkills(),
    health: systemHealth(),
    serverTime: nowIso(),
  };
}
