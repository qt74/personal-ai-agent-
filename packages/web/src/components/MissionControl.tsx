import React, { useEffect, useState } from 'react';
import { EMPLOYEE_BY_ID, UI } from '@ai-os/shared';
import { api } from '../api.js';
import { DevicesPanel } from './DevicesPanel.js';
import { useLocale, useStore } from '../store.js';
import { bytes, dateTime, duration, num } from '../format.js';

type Control = Awaited<ReturnType<typeof api.control>>;

/**
 * Mission Control: the single place that tells the truth about whether the
 * system is actually running — and the emergency stop, which survives a
 * restart because it is persisted, not held in memory.
 */
export function MissionControl(): JSX.Element {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const [data, setData] = useState<Control | null>(null);
  const health = snapshot?.health;

  useEffect(() => {
    void api.control().then(setData).catch(() => undefined);
  }, [snapshot?.health.schedulerTicks]);

  return (
    <>
      {health?.emergencyStopped ? (
        <div className="banner bad">
          {s(UI.emergencyStopped)}
          <button className="primary" style={{ marginInlineStart: 12 }} onClick={() => void api.emergencyStop(false)}>
            {s(UI.resumeAll)}
          </button>
        </div>
      ) : null}

      <div className="panel">
        <h2>{s(UI.navControl)}</h2>
        <div className="row wrap">
          {!health?.emergencyStopped ? (
            <button className="danger" onClick={() => void api.emergencyStop(true)}>
              {s(UI.emergencyStop)}
            </button>
          ) : null}
          <button onClick={() => void api.lowResource(!(health?.lowResourceMode ?? false))}>
            {s(UI.lowResource)}: {health?.lowResourceMode ? 'on' : 'off'}
          </button>
          <button onClick={() => void api.tickNow()}>{s(UI.runSchedulerNow)}</button>
        </div>
      </div>

      <div className="grid cols3" style={{ marginTop: 12 }}>
        <div className="stat">
          <div className="label">{s(UI.uptime)}</div>
          <div className="value">{duration(health?.uptimeSeconds ?? 0)}</div>
          <div className="note">
            {health?.workerRunning ? 'worker running' : 'worker idle'} · {num(health?.schedulerTicks ?? 0, locale)} ticks
          </div>
        </div>
        <div className="stat">
          <div className="label">{s(UI.navTasks)}</div>
          <div className="value">{num(health?.queueDepth ?? 0, locale)}</div>
          <div className="note">
            {s(UI.queued)} {num(health?.desktopQueueDepth ?? 0, locale)}
          </div>
        </div>
        <div className="stat">
          <div className="label">
            {health?.desktopConnected ? s(UI.desktopOnline) : s(UI.desktopOffline)}
          </div>
          <div className="value">{health?.desktopConnected ? '●' : '○'}</div>
          <div className="note">
            {health?.desktopLastSeenAt
              ? dateTime(health.desktopLastSeenAt, snapshot?.timezone ?? 'Asia/Qatar', locale)
              : '—'}
          </div>
        </div>
      </div>

      <div className="grid cols2" style={{ marginTop: 12 }}>
        <div className="panel">
          <h2>Database</h2>
          <div className="kv">
            <span className="k">Size</span>
            <span className="v">{bytes(health?.dbSizeBytes ?? 0)}</span>
          </div>
          <div className="kv">
            <span className="k">Timezone</span>
            <span className="v">{snapshot?.timezone ?? '—'}</span>
          </div>
          <div className="kv">
            <span className="k">Model access</span>
            <span className="v">{health?.simulated ? s(UI.connectorMock) : s(UI.connectorConnected)}</span>
          </div>
        </div>

        <div className="panel">
          <h2>Scheduled routines</h2>
          {(data?.routines ?? []).length === 0 ? (
            <p className="muted small">—</p>
          ) : (
            <table>
              <tbody>
                {(data?.routines ?? []).map((r) => (
                  <tr key={r.id}>
                    <td className="small">{r.title}</td>
                    <td className="small faint">
                      {s(EMPLOYEE_BY_ID[r.employeeId]?.name ?? { en: r.employeeId, ar: r.employeeId })}
                    </td>
                    <td className="small mono faint">{r.intervalMins}m</td>
                    <td>
                      <button
                        className="tiny"
                        onClick={() => void api.setRoutineEnabled(r.id, !r.enabled)}
                      >
                        {r.enabled ? s(UI.disable) : s(UI.enable)}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2>Audit log</h2>
        <table>
          <tbody>
            {(data?.audit ?? []).map((a) => (
              <tr key={a.id}>
                <td className="small faint">
                  {dateTime(a.at, snapshot?.timezone ?? 'Asia/Qatar', locale)}
                </td>
                <td className="small mono">{a.actor}</td>
                <td className="small">{a.action}</td>
                <td className="small faint mono">{a.target ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DevicesPanel />
    </>
  );
}
