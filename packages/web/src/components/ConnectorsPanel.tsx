import React, { useState } from 'react';
import { UI } from '@ai-os/shared';
import type { ConnectorInfo, ConnectorStatus } from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { dateTime } from '../format.js';

const STATUS_LABEL: Record<ConnectorStatus, keyof typeof UI> = {
  not_configured: 'connectorNotConfigured',
  mock: 'connectorMock',
  connected: 'connectorConnected',
  needs_auth: 'connectorNeedsAuth',
  error: 'connectorError',
  disabled: 'connectorDisabled',
};

const STATUS_CHIP: Record<ConnectorStatus, string> = {
  not_configured: 'info',
  mock: 'warn',
  connected: 'good',
  needs_auth: 'warn',
  error: 'bad',
  disabled: 'info',
};

/**
 * Integration registry. A connector shows as live only when a credential is
 * actually stored for it — nothing is ever reported connected when it is not.
 */
export function ConnectorsPanel(): JSX.Element {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const [secretFor, setSecretFor] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const connectors = snapshot?.connectors ?? [];

  const save = async (c: ConnectorInfo): Promise<void> => {
    setError(null);
    try {
      await api.setConnectorSecret(c.id, secret);
      setSecret('');
      setSecretFor(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="grid cols2">
      {error ? <div className="banner bad">{error}</div> : null}
      {connectors.map((c) => (
        <div className="panel" key={c.id}>
          <div className="row wrap">
            <strong>{s(c.name)}</strong>
            <span className="small faint mono">{c.kind}</span>
            <div className="spacer" />
            <span className={`chip ${STATUS_CHIP[c.status]}`}>{s(UI[STATUS_LABEL[c.status]])}</span>
          </div>

          <p className="small muted" style={{ marginTop: 6 }}>
            <strong>{s(UI.setupNote)}:</strong> {s(c.setupNote)}
          </p>

          <div className="small faint">
            {s(UI.health)}: {c.health.calls} calls · {c.health.failures} failures
            {c.health.lastCallAt
              ? ` · ${dateTime(c.health.lastCallAt, snapshot?.timezone ?? 'Asia/Qatar', locale)}`
              : ''}
          </div>
          {c.health.lastError ? <div className="banner bad small">{c.health.lastError}</div> : null}

          <details style={{ marginTop: 8 }}>
            <summary className="small muted">
              {s(UI.capabilities)} ({c.capabilities.length})
            </summary>
            <table>
              <tbody>
                {c.capabilities.map((cap) => (
                  <tr key={cap.id}>
                    <td className="small">{s(cap.name)}</td>
                    <td className="small mono faint">{cap.id}</td>
                    <td className="small">
                      {cap.tokenFree ? <span className="chip good">{s(UI.tokenFree)}</span> : null}
                      {cap.mutating ? <span className="chip warn">{s(UI.approve)}</span> : null}
                      {cap.costsCredits ? (
                        <span className="chip bad">{s(UI.costsCredits)}</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>

          <div className="row wrap" style={{ marginTop: 8 }}>
            <button
              onClick={() => void api.setConnectorEnabled(c.id, c.status === 'disabled')}
            >
              {c.status === 'disabled' ? s(UI.enable) : s(UI.disable)}
            </button>
            {secretFor === c.id ? (
              <>
                <input
                  type="password"
                  value={secret}
                  placeholder="token"
                  autoComplete="off"
                  onChange={(e) => setSecret(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button className="primary" disabled={!secret} onClick={() => void save(c)}>
                  {s(UI.confirm)}
                </button>
                <button className="ghost" onClick={() => setSecretFor(null)}>
                  {s(UI.cancel)}
                </button>
              </>
            ) : (
              <button onClick={() => setSecretFor(c.id)}>{s(UI.connectorNeedsAuth)}</button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
