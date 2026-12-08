import React from 'react';
import { MODE_PROFILES, UI } from '@ai-os/shared';
import type { OperatingMode } from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { qar } from '../format.js';

const MODES: OperatingMode[] = ['eco', 'balanced', 'performance', 'max_quality'];

export function TopBar(): JSX.Element {
  const { snapshot, connection } = useStore();
  const { s, locale, setLocale } = useLocale();
  const budget = snapshot?.budget;
  const health = snapshot?.health;

  return (
    <div className="topbar">
      <div className="brand">
        <h1>{s(UI.appName)}</h1>
        <span className="sub">{s(UI.tagline)}</span>
      </div>

      <div className="spacer" />

      {connection !== 'open' ? (
        <span className="chip warn">
          {connection === 'connecting' ? s(UI.connecting) : s(UI.reconnecting)}
        </span>
      ) : null}

      {health?.simulated ? <span className="chip warn">{s(UI.connectorMock)}</span> : null}

      {health?.emergencyStopped ? (
        <span className="chip bad">{s(UI.emergencyStop)}</span>
      ) : null}

      <span className={`chip ${health?.desktopConnected ? 'good' : 'info'}`}>
        {health?.desktopConnected ? s(UI.desktopOnline) : s(UI.desktopOffline)}
      </span>

      {budget ? (
        <span className={`chip ${budget.throttled ? 'bad' : 'info'}`}>
          {s(UI.spentToday)} {qar(budget.spentTodayUsd, budget.usdToQar, locale)}
        </span>
      ) : null}

      <select
        value={budget?.mode ?? 'eco'}
        aria-label={s(UI.mode)}
        onChange={(e) => void api.setMode(e.target.value as OperatingMode)}
      >
        {MODES.map((m) => (
          <option key={m} value={m}>
            {s(MODE_PROFILES[m].label)}
          </option>
        ))}
      </select>

      <button className="ghost" onClick={() => setLocale(locale === 'en' ? 'ar' : 'en')}>
        {s(UI.language)}
      </button>
    </div>
  );
}
