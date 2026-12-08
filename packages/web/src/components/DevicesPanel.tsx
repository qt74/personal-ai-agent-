import React, { useCallback, useEffect, useState } from 'react';
import { UI } from '@ai-os/shared';
import { api, type DeviceSession } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { dateTime } from '../format.js';

/**
 * Every device signed in to the office, and the means to sign one out.
 *
 * This is the answer to "my phone was stolen": revoke that session and it
 * stops working immediately, while every other device stays signed in.
 * Revoked sessions stay listed, because the useful question later is not
 * only what is signed in but what used to be.
 */
export function DevicesPanel(): JSX.Element {
  const { s, locale } = useLocale();
  const { snapshot } = useStore();
  const tz = snapshot?.timezone ?? 'Asia/Qatar';
  const [sessions, setSessions] = useState<DeviceSession[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void api
      .sessions()
      .then((d) => {
        setSessions(d.sessions);
        setCurrentId(d.currentId);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  const revoke = async (session: DeviceSession): Promise<void> => {
    const name = session.label || session.id;
    if (!window.confirm(`${s(UI.signOutDevice)}: ${name}?`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.revokeSession(session.id);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revokeOthers = async (): Promise<void> => {
    if (!window.confirm(s(UI.confirmSignOutOthers))) return;
    setBusy(true);
    setError(null);
    try {
      await api.revokeOtherSessions();
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const live = sessions.filter((x) => x.revokedAt === null);

  return (
    <div className="panel">
      <h2>
        {s(UI.devices)}
        <span className="hint">{live.length}</span>
      </h2>
      <p className="muted small">{s(UI.devicesHint)}</p>

      {error ? <div className="banner bad small">{error}</div> : null}

      {sessions.length === 0 ? (
        <p className="muted small">{s(UI.noDevices)}</p>
      ) : (
        <>
          {sessions.map((session) => {
            const isCurrent = session.id === currentId;
            const revoked = session.revokedAt !== null;
            const expired = !revoked && new Date(session.expiresAt).getTime() <= Date.now();
            return (
              <div className="row device-row" key={session.id}>
                <div style={{ flex: 1 }}>
                  <span className="name">
                    {session.label}
                    {isCurrent ? ` · ${s(UI.thisDevice)}` : ''}
                  </span>
                  <span className="small muted">
                    {s(UI.signedIn)} {dateTime(session.createdAt, tz, locale)}
                    {' · '}
                    {s(UI.lastSeen)} {dateTime(session.lastSeenAt, tz, locale)}
                  </span>
                  {revoked ? (
                    <span className="small" style={{ color: 'var(--bad)' }}>
                      {s(UI.revoked)} {dateTime(session.revokedAt!, tz, locale)}
                    </span>
                  ) : expired ? (
                    <span className="small muted">{s(UI.expired)}</span>
                  ) : (
                    <span className="small muted">
                      {s(UI.expires)} {dateTime(session.expiresAt, tz, locale)}
                    </span>
                  )}
                </div>
                {!revoked && !expired ? (
                  <button className="ghost" disabled={busy} onClick={() => void revoke(session)}>
                    {s(UI.signOutDevice)}
                  </button>
                ) : null}
              </div>
            );
          })}

          {live.length > 1 ? (
            <button
              className="ghost"
              style={{ marginTop: 10 }}
              disabled={busy}
              onClick={() => void revokeOthers()}
            >
              {s(UI.signOutOthers)}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
