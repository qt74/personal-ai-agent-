import type { Task } from '@ai-os/shared';
import type { RoutedOutcome } from '../dist/core/router.js';

/**
 * A task object with every field set, so a test can override just the one
 * field it cares about. Nothing here touches the database.
 */
export function fakeTask(over: Partial<Task> = {}): Task {
  return {
    id: 'task_test',
    title: 'Test task',
    brief: '',
    employeeId: 'chief-of-staff',
    department: 'executive',
    status: 'done',
    priority: 3,
    progress: 100,
    input: {},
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
    origin: 'ceo',
    requiresDesktop: false,
    runAfter: null,
    createdAt: '2026-12-08T06:00:00.000Z',
    startedAt: '2026-12-08T06:00:01.000Z',
    finishedAt: '2026-12-08T06:00:05.000Z',
    ...over,
  };
}

/** A completed outcome, defaulting to the zero-token rule path. */
export function fakeOutcome(over: Partial<RoutedOutcome> = {}): RoutedOutcome {
  return {
    path: 'rule',
    output: '',
    label: { en: 'Rule', ar: 'قاعدة' },
    state: 'completed',
    tool: null,
    tier: null,
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    cachedIn: 0,
    costUsd: 0,
    simulated: false,
    sources: [],
    ...over,
  };
}
