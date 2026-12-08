import React, { useEffect, useState } from 'react';
import { EMPLOYEE_BY_ID, MODE_PROFILES, UI } from '@ai-os/shared';
import type { CostEntry, OperatingMode } from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { dateTime, num, qar } from '../format.js';

const MODES: OperatingMode[] = ['eco', 'balanced', 'performance', 'max_quality'];

/**
 * Cost transparency. Every number on this page is read from the cost ledger,
 * except the one marked as an estimate, which carries its own stated basis.
 */
export function CostPanel(): JSX.Element {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const [detail, setDetail] = useState<{
    byEmployee: Array<{ employeeId: string; costUsd: number; tokensIn: number; tokensOut: number }>;
    recent: CostEntry[];
    cache: { entries: number; hits: number };
  } | null>(null);

  useEffect(() => {
    void api
      .cost()
      .then((d) => setDetail({ byEmployee: d.byEmployee, recent: d.recent, cache: d.cache }))
      .catch(() => undefined);
  }, [snapshot?.budget.spentTodayUsd]);

  const b = snapshot?.budget;
  if (!b) return <div className="panel muted">{s(UI.connecting)}</div>;
  const rate = b.usdToQar;

  return (
    <>
      {b.throttled ? <div className="banner bad">{s(UI.throttled)}</div> : null}

      <div className="panel">
        <h2>{s(UI.mode)}</h2>
        <div className="row wrap">
          {MODES.map((m) => (
            <button
              key={m}
              className={b.mode === m ? 'primary' : ''}
              onClick={() => void api.setMode(m)}
            >
              {s(MODE_PROFILES[m].label)}
            </button>
          ))}
        </div>
        <p className="small muted" style={{ marginTop: 8 }}>
          {s(MODE_PROFILES[b.mode].description)}
        </p>
      </div>

      <div className="grid cols3" style={{ marginTop: 12 }}>
        <div className="stat">
          <div className="label">{s(UI.spentToday)}</div>
          <div className="value">{qar(b.spentTodayUsd, rate, locale)}</div>
          <div className="note">
            {s(UI.dailyLimit)} {qar(b.dailyLimitUsd, rate, locale)} · {s(UI.measured)}
          </div>
          <div className="bar">
            <span
              className={b.spentTodayUsd / b.dailyLimitUsd > 0.8 ? 'warn' : ''}
              style={{ width: `${Math.min(100, (b.spentTodayUsd / b.dailyLimitUsd) * 100)}%` }}
            />
          </div>
        </div>
        <div className="stat">
          <div className="label">{s(UI.spentMonth)}</div>
          <div className="value">{qar(b.spentMonthUsd, rate, locale)}</div>
          <div className="note">
            {s(UI.monthlyLimit)} {qar(b.monthlyLimitUsd, rate, locale)} · {s(UI.measured)}
          </div>
        </div>
        <div className="stat">
          <div className="label">{s(UI.zeroTokenOps)}</div>
          <div className="value">{num(b.zeroTokenOps, locale)}</div>
          <div className="note">
            {s(UI.modelOps)} {num(b.modelOps, locale)} · {s(UI.cacheHits)} {num(b.cacheHits, locale)} ·{' '}
            {s(UI.measured)}
          </div>
        </div>
      </div>

      <div className="grid cols3" style={{ marginTop: 12 }}>
        <div className="stat">
          <div className="label">{s(UI.tokensIn)}</div>
          <div className="value">{num(b.tokensInToday, locale)}</div>
          <div className="note">{s(UI.measured)}</div>
        </div>
        <div className="stat">
          <div className="label">{s(UI.tokensOut)}</div>
          <div className="value">{num(b.tokensOutToday, locale)}</div>
          <div className="note">{s(UI.measured)}</div>
        </div>
        <div className="stat">
          <div className="label">{s(UI.tokensCached)}</div>
          <div className="value">{num(b.cachedInToday, locale)}</div>
          <div className="note">{s(UI.measured)}</div>
        </div>
      </div>

      <div className="grid cols3" style={{ marginTop: 12 }}>
        <div className="stat">
          <div className="label">{s(UI.externalCredits)}</div>
          <div className="value">{qar(b.externalSpendTodayUsd, rate, locale)}</div>
          <div className="note">{s(UI.measured)}</div>
        </div>
        <div className="stat">
          <div className="label">{s(UI.infraCost)}</div>
          <div className="value">{qar(b.infraSpendMonthUsd, rate, locale)}</div>
          <div className="note">{s(UI.measured)}</div>
        </div>
        <div className="stat">
          <div className="label">
            {s(UI.avoided)} <span className="chip warn">{s(UI.estimate)}</span>
          </div>
          <div className="value">{qar(b.estimatedAvoidedUsd, rate, locale)}</div>
          <div className="note">{s(b.avoidedBasis)}</div>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2>
          {s(UI.employees)}
          <span className="hint">{s(UI.measured)}</span>
        </h2>
        <table>
          <thead>
            <tr>
              <th>{s(UI.employees)}</th>
              <th>{s(UI.tokensIn)}</th>
              <th>{s(UI.tokensOut)}</th>
              <th>{s(UI.spentMonth)}</th>
            </tr>
          </thead>
          <tbody>
            {(detail?.byEmployee ?? []).map((row) => (
              <tr key={row.employeeId}>
                <td className="small">
                  {s(
                    EMPLOYEE_BY_ID[row.employeeId]?.name ?? {
                      en: row.employeeId,
                      ar: row.employeeId,
                    },
                  )}
                </td>
                <td className="small mono">{num(row.tokensIn, locale)}</td>
                <td className="small mono">{num(row.tokensOut, locale)}</td>
                <td className="small mono">{qar(row.costUsd, rate, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2>
          {s(UI.history)}
          <span className="hint">
            {s(UI.cacheHits)} {num(detail?.cache.hits ?? 0, locale)} / {num(detail?.cache.entries ?? 0, locale)}
          </span>
        </h2>
        <table>
          <tbody>
            {(detail?.recent ?? []).map((e) => (
              <tr key={e.id}>
                <td className="small faint">
                  {dateTime(e.at, snapshot?.timezone ?? 'Asia/Qatar', locale)}
                </td>
                <td className="small mono">{e.source}</td>
                <td className="small faint">{e.kind}</td>
                <td className="small mono">
                  {num(e.tokensIn, locale)}/{num(e.tokensOut, locale)}
                </td>
                <td className="small mono">{qar(e.costUsd, rate, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
