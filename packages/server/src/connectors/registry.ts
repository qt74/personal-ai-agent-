import type { ConnectorInfo } from '@ai-os/shared';
import { getDb, nowIso } from '../db/index.js';
import { audit } from '../core/audit.js';
import { publish } from '../core/bus.js';
import { open, seal } from '../core/crypto.js';
import { standingRuleAllows, standingRuleForbids } from '../core/approvals.js';
import { getSettings } from '../core/employees.js';
import { ALL_ADAPTERS } from './adapters.js';
import type { ConnectorAdapter, ConnectorContext } from './types.js';

const BY_ID: Record<string, ConnectorAdapter> = Object.fromEntries(
  ALL_ADAPTERS.map((a) => [a.id, a]),
);

function contextFor(connectorId: string): ConnectorContext {
  const row = getDb()
    .prepare(`SELECT secret_cipher, status FROM connectors WHERE id = ?`)
    .get(connectorId) as { secret_cipher: string | null; status: string } | undefined;
  if (!row?.secret_cipher) return { secret: null };
  try {
    return { secret: open(row.secret_cipher) };
  } catch {
    return { secret: null };
  }
}

export function listConnectors(): ConnectorInfo[] {
  return ALL_ADAPTERS.map((a) => {
    const row = getDb()
      .prepare(`SELECT status, calls, failures, last_call_at, last_error FROM connectors WHERE id = ?`)
      .get(a.id) as Record<string, any> | undefined;
    const status =
      row?.['status'] === 'disabled' ? 'disabled' : a.status(contextFor(a.id));
    return {
      ...a.info,
      status,
      health: {
        lastCallAt: (row?.['last_call_at'] as string | null) ?? null,
        lastError: (row?.['last_error'] as string | null) ?? null,
        calls: (row?.['calls'] as number) ?? 0,
        failures: (row?.['failures'] as number) ?? 0,
      },
    } as ConnectorInfo;
  });
}

/** Record the outcome of a call so integration health is observed, not guessed. */
function noteCall(connectorId: string, error: string | null): void {
  getDb()
    .prepare(
      `INSERT INTO connectors(id, status, calls, failures, last_call_at, last_error, updated_at)
       VALUES(?, 'mock', 1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         calls = calls + 1,
         failures = failures + ?,
         last_call_at = excluded.last_call_at,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`,
    )
    .run(connectorId, error ? 1 : 0, nowIso(), error, nowIso(), error ? 1 : 0);
}

/** Store a credential, encrypted. The plaintext is never persisted or logged. */
export function setConnectorSecret(connectorId: string, secret: string): ConnectorInfo | null {
  if (!BY_ID[connectorId]) return null;
  getDb()
    .prepare(
      `INSERT INTO connectors(id, status, secret_cipher, updated_at) VALUES(?, 'connected', ?, ?)
       ON CONFLICT(id) DO UPDATE SET status = 'connected', secret_cipher = excluded.secret_cipher,
         updated_at = excluded.updated_at`,
    )
    .run(connectorId, seal(secret), nowIso());
  audit('ceo', 'connector.credential_stored', connectorId, { bytes: secret.length });
  const info = listConnectors().find((c) => c.id === connectorId) ?? null;
  if (info) publish({ type: 'connector', data: info });
  return info;
}

export function setConnectorEnabled(connectorId: string, enabled: boolean): ConnectorInfo | null {
  if (!BY_ID[connectorId]) return null;
  getDb()
    .prepare(
      `INSERT INTO connectors(id, status, updated_at) VALUES(?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    )
    .run(connectorId, enabled ? 'connected' : 'disabled', nowIso());
  audit('ceo', enabled ? 'connector.enabled' : 'connector.disabled', connectorId);
  const info = listConnectors().find((c) => c.id === connectorId) ?? null;
  if (info) publish({ type: 'connector', data: info });
  return info;
}

export class ConnectorDenied extends Error {
  constructor(
    message: string,
    readonly reason: 'permission' | 'disabled' | 'approval_required' | 'forbidden',
  ) {
    super(message);
    this.name = 'ConnectorDenied';
  }
}

/**
 * Call a connector capability on behalf of an employee.
 *
 * Three gates, in order: the employee must be permitted this connector, the
 * connector must be enabled, and any mutating capability needs either a
 * confirmed standing rule or an explicit approval that has already passed.
 */
export async function callConnector(args: {
  employeeId: string;
  connectorId: string;
  capability: string;
  params?: Record<string, unknown>;
  /** Set true only when an approval for this exact action has been granted. */
  approved?: boolean;
}): Promise<unknown> {
  const adapter = BY_ID[args.connectorId];
  if (!adapter) throw new ConnectorDenied(`unknown connector "${args.connectorId}"`, 'permission');

  const settings = getSettings(args.employeeId);
  if (!settings?.enabled) {
    throw new ConnectorDenied(`${args.employeeId} is not enabled`, 'permission');
  }
  if (!settings.grantedConnectors.includes(args.connectorId)) {
    throw new ConnectorDenied(
      `${args.employeeId} has no grant for ${args.connectorId}`,
      'permission',
    );
  }
  // read_only employees may never invoke a mutating capability, even approved.
  const readOnly = settings.permissionLevel === 'read_only';

  const info = listConnectors().find((c) => c.id === args.connectorId);
  if (info?.status === 'disabled') {
    throw new ConnectorDenied(`${args.connectorId} is disabled`, 'disabled');
  }

  const capability = adapter.info.capabilities.find((c) => c.id === args.capability);
  const actionKey = `${args.connectorId}.${args.capability}`;

  if (standingRuleForbids(actionKey)) {
    throw new ConnectorDenied(`a standing rule forbids ${actionKey}`, 'forbidden');
  }
  if (capability?.mutating && readOnly) {
    throw new ConnectorDenied(
      `${args.employeeId} is read-only and cannot perform ${actionKey}`,
      'permission',
    );
  }
  if (capability?.mutating && !args.approved && !standingRuleAllows(actionKey)) {
    throw new ConnectorDenied(`${actionKey} needs your approval first`, 'approval_required');
  }

  try {
    const result = await adapter.call(
      args.capability,
      args.params ?? {},
      contextFor(args.connectorId),
    );
    noteCall(args.connectorId, null);
    audit(args.employeeId, `connector.call:${actionKey}`, args.connectorId, {
      mutating: Boolean(capability?.mutating),
    });
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    noteCall(args.connectorId, message);
    audit(args.employeeId, `connector.failed:${actionKey}`, args.connectorId, { error: message });
    throw err;
  }
}

export function getAdapter(connectorId: string): ConnectorAdapter | undefined {
  return BY_ID[connectorId];
}
