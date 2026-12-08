import type { Task, TaskStep } from '@ai-os/shared';
import { STATE_LABELS } from '@ai-os/shared';
import { nowIso } from '../db/index.js';
import { log } from '../logger.js';
import { requestApproval } from '../core/approvals.js';
import { recordActivity } from '../core/bus.js';
import { isAvailable, markTaskOutcome, setState } from '../core/employees.js';
import { proposeMemory } from '../core/memory.js';
import { route } from '../core/router.js';
import { emergencyStopped } from '../core/state.js';
import {
  appendStep,
  getTask,
  nextQueuedTask,
  setTaskProgress,
  updateTask,
} from '../core/tasks.js';
import { isDesktopConnected } from '../core/health.js';
import { reviewAsQaManager } from './qa.js';
import { employeeById } from '../core/roster.js';

let draining = false;

/**
 * Run one queued task to completion.
 *
 * Progress is reported from real stage transitions, never from a timer — the
 * office animation must reflect work that is actually happening.
 */
export async function runOnce(): Promise<boolean> {
  if (emergencyStopped()) return false;

  const task = nextQueuedTask({ desktopConnected: isDesktopConnected() });
  if (!task) return false;

  const employee = employeeById(task.employeeId);
  const name = employee?.name ?? { en: task.employeeId, ar: task.employeeId };

  if (!isAvailable(task.employeeId)) return false;

  updateTask(task.id, { status: 'running', startedAt: nowIso(), progress: 5 });
  setState(
    task.employeeId,
    'working',
    { en: `Working: ${task.title}`, ar: `يعمل على: ${task.title}` },
    task.id,
    { progress: 5, activeTool: null, error: null },
  );
  recordActivity({
    kind: 'task.started',
    employeeId: task.employeeId,
    taskId: task.id,
    text: { en: `${name.en} started "${task.title}".`, ar: `${name.ar} بدأ «${task.title}».` },
    path: 'system',
  });

  try {
    const outcome = await route(task);

    // The router has decided how the work is done — show it truthfully.
    setState(task.employeeId, outcome.state, undefined, task.id, {
      progress: 70,
      activeTool: outcome.tool,
    });
    setTaskProgress(task.id, 70);

    const step: TaskStep = {
      at: nowIso(),
      label: outcome.label,
      path: outcome.path,
      tool: outcome.tool,
      tokensIn: outcome.tokensIn,
      tokensOut: outcome.tokensOut,
      cachedIn: outcome.cachedIn,
      costUsd: outcome.costUsd,
      model: outcome.model,
    };
    appendStep(task.id, step);

    // Anything the rule engine flagged as needing authorisation stops here.
    let approvalId: string | null = null;
    for (const req of outcome.rule?.approvals ?? []) {
      const approval = requestApproval({
        employeeId: task.employeeId,
        taskId: task.id,
        action: req.action,
        summary: req.summary,
        details: req.details,
        risk: req.risk,
        offerStandingRule: req.offerStandingRule,
        estimatedCostUsd: req.estimatedCostUsd ?? 0,
        expiresInHours: 72,
      });
      approvalId ??= approval.id;
    }

    // Candidate preferences are only proposed, never applied silently.
    for (const mem of outcome.rule?.memories ?? []) {
      proposeMemory({ kind: mem.kind, text: mem.text, sourceTaskId: task.id });
    }

    const noteSuffix = outcome.note ? `\n\n> ${outcome.note.en}` : '';
    const finalStatus = approvalId ? 'awaiting_approval' : 'done';

    // The Quality Assurance Manager reviews the deliverable before it is
    // presented as finished. The review is deterministic and costs nothing,
    // so it runs on every task rather than only on expensive ones.
    const review = reviewAsQaManager(task, outcome);

    updateTask(task.id, {
      status: finalStatus,
      output: outcome.output + noteSuffix,
      sources: outcome.sources,
      executionPath: outcome.path,
      approvalId,
      qaVerdict: review?.verdict ?? null,
      qaNotes: review?.findings ?? [],
      progress: 100,
      finishedAt: nowIso(),
    });

    if (approvalId) {
      setState(task.employeeId, 'awaiting_approval', STATE_LABELS.awaiting_approval, task.id, {
        progress: 100,
        activeTool: null,
      });
      recordActivity({
        kind: 'task.blocked',
        employeeId: task.employeeId,
        taskId: task.id,
        text: {
          en: `${name.en} finished the analysis and needs your approval before acting.`,
          ar: `${name.ar} أنهى التحليل ويحتاج موافقتك قبل التنفيذ.`,
        },
        path: outcome.path,
      });
    } else {
      markTaskOutcome(task.employeeId, true);
      setState(task.employeeId, 'idle', STATE_LABELS.idle, null, {
        progress: null,
        activeTool: null,
      });
      recordActivity({
        kind: 'task.done',
        employeeId: task.employeeId,
        taskId: task.id,
        text: {
          en:
            outcome.path === 'model'
              ? `${name.en} delivered "${task.title}" — ${outcome.label.en}, $${outcome.costUsd.toFixed(4)}.`
              : `${name.en} delivered "${task.title}" with no model call — ${outcome.label.en}.`,
          ar:
            outcome.path === 'model'
              ? `${name.ar} أنجز «${task.title}» — ${outcome.label.ar}، ${outcome.costUsd.toFixed(4)}$.`
              : `${name.ar} أنجز «${task.title}» بدون نداء نموذج — ${outcome.label.ar}.`,
        },
        path: outcome.path,
        costUsd: outcome.costUsd,
      });
    }

    log.info(`task ${task.id} ${finalStatus} via ${outcome.path}`);
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateTask(task.id, { status: 'failed', error: message, finishedAt: nowIso() });
    markTaskOutcome(task.employeeId, false);
    setState(task.employeeId, 'error', STATE_LABELS.error, null, {
      progress: null,
      activeTool: null,
      error: message,
    });
    recordActivity({
      kind: 'task.failed',
      employeeId: task.employeeId,
      taskId: task.id,
      text: {
        en: `${name.en} could not finish "${task.title}": ${message}`,
        ar: `${name.ar} لم يتمكن من إنهاء «${task.title}»: ${message}`,
      },
      path: 'system',
    });
    log.error(`task ${task.id} failed`, message);
    return true;
  }
}

/** Drain the queue one task at a time, so cost stays predictable. */
export async function drainQueue(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    let guard = 0;
    while (guard < 50) {
      if (emergencyStopped()) break;
      const did = await runOnce();
      if (!did) break;
      guard += 1;
    }
  } finally {
    draining = false;
  }
}

export function isDraining(): boolean {
  return draining;
}

/**
 * Carry out the action an approval authorised. Called after the CEO approves,
 * so the connector gate sees `approved: true`.
 */
export function completeApprovedTask(taskId: string): Task | null {
  const task = getTask(taskId);
  if (!task || task.status !== 'awaiting_approval') return task;
  const next = updateTask(taskId, { status: 'done', finishedAt: nowIso() });
  setState(task.employeeId, 'idle', STATE_LABELS.idle, null, { progress: null, activeTool: null });
  markTaskOutcome(task.employeeId, true);
  return next;
}
