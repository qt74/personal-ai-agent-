import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { OperatingMode, Priority } from '@ai-os/shared';
import { DEPARTMENTS, DEPARTMENT_IDS } from '@ai-os/shared';
import { config } from '../config.js';
import { auditTrail } from '../core/audit.js';
import { publish, recentActivity } from '../core/bus.js';
import {
  getApproval,
  listApprovals,
  resolveApproval,
} from '../core/approvals.js';
import { cacheStats } from '../core/cache.js';
import { budgetStatus, costByEmployee, costHistory } from '../core/cost.js';
import {
  getRuntime,
  getSettings,
  listRuntime,
  listSettings,
  openOffice,
  closeOffice,
  refreshPosition,
  seedEmployees,
  updateSettings,
} from '../core/employees.js';
import { databaseReachable, desktopHeartbeat, systemHealth } from '../core/health.js';
import {
  deleteMemory,
  editMemory,
  exportMemories,
  listMemories,
  resolveMemory,
} from '../core/memory.js';
import {
  createRoutine,
  deleteRoutine,
  listRoutines,
  setRoutineEnabled,
  tick,
} from '../core/scheduler.js';
import {
  listSkills,
  markInstalled,
  proposeInstall,
  rejectSkill,
  rollbackSkill,
  scanForSkills,
} from '../core/skills.js';
import {
  setEmergencyStop,
  setLowResourceMode,
  setMemoryDisabled,
  setOperatingMode,
  memoryDisabled,
} from '../core/state.js';
import {
  archiveEmployee,
  createEmployee,
  employeeById,
  moveEmployee,
  resetDesks,
  roster,
} from '../core/roster.js';
import {
  cancelTask,
  createTask,
  getTask,
  listTasks,
  reassignTask,
  reprioritiseTask,
} from '../core/tasks.js';
import { history, sendToEmployee } from '../core/chat.js';
import {
  listConnectors,
  setConnectorEnabled,
  setConnectorSecret,
} from '../connectors/registry.js';
import { completeApprovedTask, drainQueue } from '../agents/runtime.js';
import { callerOf, requireAuth } from './auth.js';
import {
  createSession,
  listSessions,
  revokeOtherSessions,
  revokeSession,
  rotateMasterToken,
  rotationAvailable,
} from '../core/sessions.js';

/**
 * Push a fresh snapshot to every connected client. Used when the shape of the
 * office itself changes — a new desk, or one retired — because the incremental
 * events only carry rows, not the roster.
 */
function publishSnapshot(): void {
  publish({ type: 'snapshot', data: snapshot() });
}
import { snapshot } from './snapshot.js';

const priority = z.union([
  z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5),
]);

const createTaskSchema = z.object({
  title: z.string().min(1).max(500),
  brief: z.string().max(8000).optional(),
  employeeId: z.string().max(80).optional(),
  priority: priority.optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  requiresDesktop: z.boolean().optional(),
  runAfter: z.string().datetime().optional(),
});

const modeSchema = z.object({
  mode: z.enum(['eco', 'balanced', 'performance', 'max_quality']),
});

const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  paused: z.boolean().optional(),
  permissionLevel: z.enum(['read_only', 'draft', 'act_with_approval', 'autonomous']).optional(),
  maxTokensPerTask: z.number().int().min(256).max(128_000).optional(),
  dailyCostCapUsd: z.number().min(0).max(100).optional(),
  grantedConnectors: z.array(z.string().max(40)).max(40).optional(),
});

/** Kick the worker without making the request wait on the whole queue. */
function kickWorker(): void {
  void drainQueue().catch(() => undefined);
}

export function registerRoutes(app: FastifyInstance): void {
  // --- public probes (no auth, no data) ------------------------------------
  app.get('/api/health', async () => ({
    ok: databaseReachable(),
    simulated: config.simulated,
    time: new Date().toISOString(),
  }));

  // --- everything below requires the access token --------------------------
  app.register(async (api) => {
    api.addHook('preHandler', requireAuth);

    // --- device sessions ---------------------------------------------------
    //
    // Exchanging the master token for a session is the only thing the master
    // token is needed for after the first sign-in. A device that already holds
    // a session cannot mint another, so a stolen session token cannot be used
    // to manufacture more of them.
    api.post('/api/sessions', async (req, reply) => {
      const caller = callerOf(req);
      if (caller.kind === 'session') {
        return reply.code(403).send({ error: 'already signed in on this device' });
      }
      const parsed = z
        .object({ label: z.string().max(80).optional() })
        .safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });

      const issued = createSession({
        label: parsed.data.label,
        userAgent: String(req.headers['user-agent'] ?? ''),
        ip: req.ip,
      });
      publishSnapshot();
      return issued;
    });

    api.get('/api/sessions', async (req) => {
      const caller = callerOf(req);
      return {
        sessions: listSessions(),
        currentId: caller.kind === 'session' ? caller.sessionId : null,
      };
    });

    api.delete('/api/sessions/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!revokeSession(id)) return reply.code(404).send({ error: 'no such live session' });
      publishSnapshot();
      return { ok: true };
    });

    // Sign out everywhere else: keeps the device making the request, or all
    // of them when the master token is being used from a terminal.
    api.post('/api/sessions/revoke-others', async (req) => {
      const caller = callerOf(req);
      const keep = caller.kind === 'session' ? caller.sessionId : '';
      const revoked = revokeOtherSessions(keep);
      publishSnapshot();
      return { revoked };
    });

    // Replacing the bootstrap credential. Only the master token itself can do
    // this: a signed-in phone can be revoked, but it must not be able to lock
    // the CEO out of their own office. Every device is signed out, because the
    // point of rotating is that the old secret is no longer trusted.
    api.get('/api/master-token', async () => ({ rotatable: rotationAvailable() }));

    api.post('/api/master-token/rotate', async (req, reply) => {
      const caller = callerOf(req);
      if (caller.kind === 'session') {
        return reply
          .code(403)
          .send({ error: 'rotation requires the master token, not a device session' });
      }
      const result = rotateMasterToken();
      if (!result.ok) return reply.code(409).send({ error: result.reason });
      const revoked = revokeOtherSessions('');
      publishSnapshot();
      // The token is returned exactly once. Nothing stores it where this API
      // can read it back.
      return { token: result.token, revokedSessions: revoked };
    });

    api.get('/api/snapshot', async () => snapshot());
    api.get('/api/office', async () => ({
      departments: DEPARTMENTS,
      employees: roster(),
      settings: listSettings(),
      runtime: listRuntime(),
    }));
    api.get('/api/activity', async (req) => {
      const limit = Number((req.query as Record<string, string>)['limit'] ?? 100);
      return recentActivity(Math.min(500, Math.max(1, limit)));
    });

    // --- employees ---------------------------------------------------------
    api.get('/api/employees/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const employee = employeeById(id);
      if (!employee) return reply.code(404).send({ error: 'unknown employee' });
      return {
        employee,
        settings: getSettings(id),
        runtime: getRuntime(id),
        tasks: listTasks({ employeeId: id, limit: 30 }),
        chat: history(id, 40),
        cost: costByEmployee().find((c) => c.employeeId === id) ?? null,
      };
    });

    api.patch('/api/employees/:id/settings', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = settingsSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      const next = updateSettings(id, parsed.data);
      if (!next) return reply.code(404).send({ error: 'unknown employee' });
      return next;
    });

    api.post('/api/employees/:id/chat', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z.object({ text: z.string().min(1).max(4000) }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      if (!employeeById(id)) return reply.code(404).send({ error: 'unknown employee' });
      return sendToEmployee(id, parsed.data.text);
    });

    /**
     * Create a specialist at runtime. Caps are mandatory and clamped server
     * side, so a new employee cannot be given a wider budget than the CEO's
     * own per-task ceiling allows.
     */
    api.post('/api/employees', async (req, reply) => {
      const bilingual = z.object({ en: z.string().min(1).max(80), ar: z.string().max(80) });
      const parsed = z
        .object({
          name: bilingual,
          role: bilingual,
          department: z.enum(DEPARTMENT_IDS),
          mandate: z.object({ en: z.string().max(600), ar: z.string().max(600) }),
          personality: z.object({ en: z.string().max(400), ar: z.string().max(400) }),
          skills: z.array(z.string().min(2).max(40)).max(24).default([]),
          connectors: z.array(z.string().min(1).max(40)).max(24).default([]),
          defaultTier: z.enum(['nano', 'standard', 'deep']),
          permissionLevel: z.enum(['read_only', 'draft', 'act_with_approval', 'autonomous']),
          maxTokensPerTask: z.number().int().min(500).max(60_000),
          dailyCostCapUsd: z.number().min(0).max(50),
        })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });

      // A new employee may only be granted connectors that already exist.
      const known = new Set(listConnectors().map((c) => c.id));
      const unknown = parsed.data.connectors.filter((c) => !known.has(c));
      if (unknown.length > 0) {
        return reply.code(400).send({ error: `unknown connector(s): ${unknown.join(', ')}` });
      }

      const employee = createEmployee(parsed.data, config.budget.maxPerTaskUsd);
      seedEmployees();
      openOffice();
      publishSnapshot();
      return reply.code(201).send(employee);
    });

    /**
     * Move a workstation. The drop point decides the room, so dragging someone
     * into another department reassigns them to it.
     */
    api.patch('/api/employees/:id/desk', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z
        .object({ x: z.number().finite(), y: z.number().finite() })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      if (!employeeById(id)) return reply.code(404).send({ error: 'unknown employee' });
      try {
        const moved = moveEmployee(id, parsed.data.x, parsed.data.y);
        refreshPosition(id);
        publishSnapshot();
        return moved;
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'cannot move' });
      }
    });

    /** Put every desk back where the office layout puts it. */
    api.post('/api/employees/desks/reset', async () => {
      resetDesks();
      for (const e of roster()) refreshPosition(e.id);
      publishSnapshot();
      return { reset: true };
    });

    /** Retire a runtime-created employee. Built-in staff are disabled, not removed. */
    api.delete('/api/employees/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!employeeById(id)) return reply.code(404).send({ error: 'unknown employee' });
      try {
        archiveEmployee(id);
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'cannot remove' });
      }
      publishSnapshot();
      return { removed: true };
    });

    // --- tasks -------------------------------------------------------------
    api.get('/api/tasks', async (req) => {
      const q = req.query as Record<string, string>;
      return listTasks({
        status: q['status'] as never,
        employeeId: q['employeeId'],
        limit: q['limit'] ? Number(q['limit']) : undefined,
      });
    });

    api.get('/api/tasks/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      return task ?? reply.code(404).send({ error: 'unknown task' });
    });

    api.post('/api/tasks', async (req, reply) => {
      const parsed = createTaskSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      const task = createTask(parsed.data);
      kickWorker();
      return task;
    });

    api.post('/api/tasks/:id/cancel', async (req, reply) => {
      const { id } = req.params as { id: string };
      const task = cancelTask(id);
      return task ?? reply.code(404).send({ error: 'unknown task' });
    });

    api.patch('/api/tasks/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z
        .object({ priority: priority.optional(), employeeId: z.string().max(80).optional() })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      let task = getTask(id);
      if (!task) return reply.code(404).send({ error: 'unknown task' });
      if (parsed.data.priority) task = reprioritiseTask(id, parsed.data.priority as Priority);
      if (parsed.data.employeeId) task = reassignTask(id, parsed.data.employeeId);
      return task;
    });

    // --- approvals ---------------------------------------------------------
    api.get('/api/approvals', async (req) => {
      const pendingOnly = (req.query as Record<string, string>)['pending'] === '1';
      return listApprovals(pendingOnly);
    });

    api.post('/api/approvals/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z
        .object({
          decision: z.enum(['approved', 'rejected']),
          makeStandingRule: z.boolean().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });

      const before = getApproval(id);
      if (!before) return reply.code(404).send({ error: 'unknown approval' });

      const approval = resolveApproval(id, parsed.data.decision, parsed.data.makeStandingRule ?? false);

      // Approving a skill install records it against the reviewed version.
      if (parsed.data.decision === 'approved' && before.action.startsWith('skill.install:')) {
        const repo = before.action.slice('skill.install:'.length);
        const skill = listSkills().find((s) => s.repo === repo);
        if (skill) markInstalled(skill.id, String(before.details['version'] ?? 'reviewed'));
      }
      // Closing the originating task once its action is authorised.
      if (before.taskId) completeApprovedTask(before.taskId);
      kickWorker();
      return approval;
    });

    // --- memory ------------------------------------------------------------
    api.get('/api/memories', async () => ({
      disabled: memoryDisabled(),
      memories: listMemories(),
    }));

    api.post('/api/memories/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z
        .object({ status: z.enum(['confirmed', 'rejected', 'archived']) })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      const mem = resolveMemory(id, parsed.data.status);
      return mem ?? reply.code(404).send({ error: 'unknown memory' });
    });

    api.patch('/api/memories/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z.object({ text: z.string().min(1).max(500) }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      const mem = editMemory(id, parsed.data.text);
      return mem ?? reply.code(404).send({ error: 'unknown memory' });
    });

    api.delete('/api/memories/:id', async (req) => {
      const { id } = req.params as { id: string };
      return { deleted: deleteMemory(id) };
    });

    api.get('/api/memories/export', async () => exportMemories());

    api.post('/api/memories/disable', async (req, reply) => {
      const parsed = z.object({ disabled: z.boolean() }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      return { disabled: setMemoryDisabled(parsed.data.disabled) };
    });

    // --- cost --------------------------------------------------------------
    api.get('/api/cost', async () => ({
      budget: budgetStatus(),
      byEmployee: costByEmployee(),
      recent: costHistory(60),
      cache: cacheStats(),
    }));

    api.post('/api/mode', async (req, reply) => {
      const parsed = modeSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      setOperatingMode(parsed.data.mode as OperatingMode);
      return budgetStatus();
    });

    // --- connectors --------------------------------------------------------
    api.get('/api/connectors', async () => listConnectors());

    api.post('/api/connectors/:id/secret', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z.object({ secret: z.string().min(8).max(8000) }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      const info = setConnectorSecret(id, parsed.data.secret);
      return info ?? reply.code(404).send({ error: 'unknown connector' });
    });

    api.post('/api/connectors/:id/enabled', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      const info = setConnectorEnabled(id, parsed.data.enabled);
      return info ?? reply.code(404).send({ error: 'unknown connector' });
    });

    // --- skills ------------------------------------------------------------
    api.get('/api/skills', async () => listSkills());
    api.post('/api/skills/scan', async (req) => {
      const parsed = z.object({ query: z.string().max(200).optional() }).safeParse(req.body ?? {});
      return scanForSkills(parsed.success ? parsed.data.query : undefined);
    });
    api.post('/api/skills/:id/propose', async (req, reply) => {
      const { id } = req.params as { id: string };
      const skill = proposeInstall(id);
      return skill ?? reply.code(404).send({ error: 'unknown skill' });
    });
    api.post('/api/skills/:id/reject', async (req, reply) => {
      const { id } = req.params as { id: string };
      const skill = rejectSkill(id);
      return skill ?? reply.code(404).send({ error: 'unknown skill' });
    });
    api.post('/api/skills/:id/rollback', async (req, reply) => {
      const { id } = req.params as { id: string };
      const skill = rollbackSkill(id);
      return skill ?? reply.code(404).send({ error: 'unknown skill' });
    });

    // --- routines ----------------------------------------------------------
    api.get('/api/routines', async () => listRoutines());
    api.post('/api/routines', async (req, reply) => {
      const parsed = z
        .object({
          employeeId: z.string().max(80),
          title: z.string().min(1).max(300),
          brief: z.string().max(4000).optional(),
          intervalMins: z.number().int().min(5).max(43_200),
        })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      if (!employeeById(parsed.data.employeeId)) {
        return reply.code(400).send({ error: 'unknown employee' });
      }
      return createRoutine(parsed.data);
    });
    api.post('/api/routines/:id/enabled', async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      setRoutineEnabled(id, parsed.data.enabled);
      return { ok: true };
    });
    api.delete('/api/routines/:id', async (req) => {
      const { id } = req.params as { id: string };
      return { deleted: deleteRoutine(id) };
    });

    // --- mission control ---------------------------------------------------
    api.get('/api/control', async () => ({
      health: systemHealth(),
      budget: budgetStatus(),
      routines: listRoutines(),
      audit: auditTrail(80),
    }));

    api.post('/api/control/emergency-stop', async (req, reply) => {
      const parsed = z.object({ stopped: z.boolean() }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      setEmergencyStop(parsed.data.stopped);
      if (parsed.data.stopped) closeOffice();
      else {
        openOffice();
        kickWorker();
      }
      return systemHealth();
    });

    api.post('/api/control/low-resource', async (req, reply) => {
      const parsed = z.object({ on: z.boolean() }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      setLowResourceMode(parsed.data.on);
      return systemHealth();
    });

    api.post('/api/control/tick', async () => {
      const created = tick();
      kickWorker();
      return { queued: created.length };
    });

    /**
     * The desktop host checks in here over an authenticated outbound call.
     * The cloud never dials into the desktop.
     */
    api.post('/api/control/desktop-heartbeat', async () => {
      desktopHeartbeat();
      return systemHealth();
    });

    api.get('/api/audit', async (req) => {
      const limit = Number((req.query as Record<string, string>)['limit'] ?? 100);
      return auditTrail(Math.min(500, Math.max(1, limit)));
    });
  });
}
