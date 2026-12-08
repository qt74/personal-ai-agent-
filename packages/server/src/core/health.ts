import { statSync } from 'node:fs';
import type { SystemHealth } from '@ai-os/shared';
import { config } from '../config.js';
import { getDb } from '../db/index.js';
import { publish } from './bus.js';
import { desktopQueueDepth, queueDepth } from './tasks.js';
import { emergencyStopped, lowResourceMode } from './state.js';

/**
 * Health of the hybrid system. The desktop host checks in over an outbound
 * authenticated call; the cloud never dials into the desktop.
 */

const startedAt = Date.now();
let desktopLastSeen: number | null = null;
let ticks = 0;
let workerRunning = false;

/** Called by the desktop shell's heartbeat endpoint. */
export function desktopHeartbeat(): void {
  desktopLastSeen = Date.now();
}

export function isDesktopConnected(): boolean {
  return desktopLastSeen !== null && Date.now() - desktopLastSeen < config.desktopTimeoutMs;
}

export function noteTick(): void {
  ticks += 1;
}

export function setWorkerRunning(running: boolean): void {
  workerRunning = running;
}

function dbSize(): number {
  try {
    return statSync(config.dbPath).size;
  } catch {
    return 0;
  }
}

export function systemHealth(): SystemHealth {
  return {
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    desktopConnected: isDesktopConnected(),
    desktopLastSeenAt: desktopLastSeen ? new Date(desktopLastSeen).toISOString() : null,
    desktopQueueDepth: desktopQueueDepth(),
    queueDepth: queueDepth(),
    workerRunning,
    emergencyStopped: emergencyStopped(),
    schedulerTicks: ticks,
    dbSizeBytes: dbSize(),
    simulated: config.simulated,
    lowResourceMode: lowResourceMode(),
  };
}

export function publishHealth(): void {
  publish({ type: 'health', data: systemHealth() });
}

/** Cheap integrity probe used by the readiness endpoint. */
export function databaseReachable(): boolean {
  try {
    getDb().prepare('SELECT 1 AS ok').get();
    return true;
  } catch {
    return false;
  }
}
