import type { OperatingMode } from '@ai-os/shared';
import { DEFAULT_MODE, MODE_PROFILES } from '@ai-os/shared';
import { config } from '../config.js';
import { getSetting, setSetting } from '../db/index.js';
import { audit } from './audit.js';

/**
 * Global switches the CEO controls. Persisted so a restart cannot silently
 * re-enable spending or clear an emergency stop.
 */

const K_MODE = 'operating_mode';
const K_STOP = 'emergency_stopped';
const K_LOW = 'low_resource';
const K_MEMORY_OFF = 'memory_disabled';

function isMode(v: string | null): v is OperatingMode {
  return v === 'eco' || v === 'balanced' || v === 'performance' || v === 'max_quality';
}

export function operatingMode(): OperatingMode {
  const stored = getSetting(K_MODE);
  if (isMode(stored)) return stored;
  return isMode(config.defaultMode) ? config.defaultMode : DEFAULT_MODE;
}

export function setOperatingMode(mode: OperatingMode): OperatingMode {
  setSetting(K_MODE, mode);
  audit('ceo', 'mode.changed', mode);
  return mode;
}

export function modeProfile() {
  return MODE_PROFILES[operatingMode()];
}

/** Emergency stop: nothing executes, nothing is spent, until explicitly resumed. */
export function emergencyStopped(): boolean {
  return getSetting(K_STOP) === '1';
}

export function setEmergencyStop(stopped: boolean): boolean {
  setSetting(K_STOP, stopped ? '1' : '0');
  audit('ceo', stopped ? 'emergency_stop.engaged' : 'emergency_stop.released');
  return stopped;
}

export function lowResourceMode(): boolean {
  const v = getSetting(K_LOW);
  return v === null ? config.lowResourceDefault : v === '1';
}

export function setLowResourceMode(on: boolean): boolean {
  setSetting(K_LOW, on ? '1' : '0');
  return on;
}

/** When memory is off, no new memories are proposed and none are injected. */
export function memoryDisabled(): boolean {
  return getSetting(K_MEMORY_OFF) === '1';
}

export function setMemoryDisabled(off: boolean): boolean {
  setSetting(K_MEMORY_OFF, off ? '1' : '0');
  audit('ceo', off ? 'memory.disabled' : 'memory.enabled');
  return off;
}
