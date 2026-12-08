import React, { useState } from 'react';
import { EMPLOYEE_BY_ID, UI } from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { dateTime, qar } from '../format.js';

/**
 * The CEO's gate. Nothing that sends, spends, deletes or publishes happens
 * without a decision here, and a standing rule is only created when the CEO
 * explicitly ticks the box.
 */
export function ApprovalsPanel(): JSX.Element {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const [rule, setRule] = useState<Record<string, boolean>>({});
  const pending = (snapshot?.approvals ?? []).filter((a) => a.status === 'pending');
  const resolved = (snapshot?.approvals ?? []).filter((a) => a.status !== 'pending').slice(0, 15);

  return (
    <>
      <div className="panel">
        <h2>
          {s(UI.navApprovals)}
          <span className="hint">{pending.length}</span>
        </h2>
        {pending.length === 0 ? (
          <p className="muted small">{s(UI.noApprovals)}</p>
        ) : (
          pending.map((a) => {
            const who = EMPLOYEE_BY_ID[a.employeeId];
            return (
              <div className="panel" key={a.id} style={{ marginBottom: 10 }}>
                <div className="row wrap">
                  <strong>{who ? s(who.name) : a.employeeId}</strong>
                  <span className="mono small faint">{a.action}</span>
                  <span
                    className={`chip ${a.risk === 'high' ? 'bad' : a.risk === 'medium' ? 'warn' : 'info'}`}
                  >
                    {s(UI.risk)}: {a.risk}
                  </span>
                  {a.estimatedCostUsd > 0 ? (
                    <span className="chip warn">
                      {s(UI.estCost)} {qar(a.estimatedCostUsd, snapshot?.budget.usdToQar, locale)}
                    </span>
                  ) : null}
                  <div className="spacer" />
                  <span className="small faint">
                    {dateTime(a.createdAt, snapshot?.timezone ?? 'Asia/Qatar', locale)}
                  </span>
                </div>
                <p className="small" style={{ marginTop: 6 }}>
                  {s(a.summary)}
                </p>
                {Object.keys(a.details).length > 0 ? (
                  <pre className="small mono faint" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
                    {JSON.stringify(a.details, null, 2)}
                  </pre>
                ) : null}
                <div className="row wrap" style={{ marginTop: 8 }}>
                  {a.offerStandingRule ? (
                    <label className="small muted row" style={{ gap: 6 }}>
                      <input
                        type="checkbox"
                        style={{ width: 'auto' }}
                        checked={rule[a.id] ?? false}
                        onChange={(e) => setRule((r) => ({ ...r, [a.id]: e.target.checked }))}
                      />
                      {s(UI.alsoMakeRule)}
                    </label>
                  ) : null}
                  <div className="spacer" />
                  <button
                    className="danger"
                    onClick={() => void api.resolveApproval(a.id, 'rejected')}
                  >
                    {s(UI.reject)}
                  </button>
                  <button
                    className="primary"
                    onClick={() => void api.resolveApproval(a.id, 'approved', rule[a.id] ?? false)}
                  >
                    {s(UI.approve)}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {resolved.length > 0 ? (
        <div className="panel" style={{ marginTop: 12 }}>
          <h2>{s(UI.history)}</h2>
          <table>
            <tbody>
              {resolved.map((a) => (
                <tr key={a.id}>
                  <td className="small">{s(a.summary)}</td>
                  <td className="small mono faint">{a.action}</td>
                  <td className="small">
                    <span className={`chip ${a.status === 'approved' ? 'good' : 'bad'}`}>
                      {a.status}
                    </span>
                  </td>
                  <td className="small faint">
                    {a.resolvedAt
                      ? dateTime(a.resolvedAt, snapshot?.timezone ?? 'Asia/Qatar', locale)
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
