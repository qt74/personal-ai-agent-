import React, { useState } from 'react';
import { DEPARTMENTS, UI } from '@ai-os/shared';
import type { DepartmentId, ModelTier, PermissionLevel } from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';

const TIERS: ModelTier[] = ['nano', 'standard', 'deep'];
const LEVELS: PermissionLevel[] = ['read_only', 'draft', 'act_with_approval', 'autonomous'];

/**
 * Create an additional specialist. The new employee is a role on the same
 * infrastructure — no extra process, no model running in the background — so
 * it costs nothing until the CEO gives it work.
 */
export function HirePanel(): JSX.Element {
  const { snapshot } = useStore();
  const { s } = useLocale();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [roleEn, setRoleEn] = useState('');
  const [roleAr, setRoleAr] = useState('');
  const [department, setDepartment] = useState<DepartmentId>('assistant');
  const [mandate, setMandate] = useState('');
  const [personality, setPersonality] = useState('');
  const [keywords, setKeywords] = useState('');
  const [connectors, setConnectors] = useState<string[]>([]);
  const [tier, setTier] = useState<ModelTier>('nano');
  const [level, setLevel] = useState<PermissionLevel>('draft');
  const [maxTokens, setMaxTokens] = useState(6000);
  const [cap, setCap] = useState(0.25);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await api.createEmployee({
        name: { en: nameEn.trim(), ar: nameAr.trim() || nameEn.trim() },
        role: { en: roleEn.trim(), ar: roleAr.trim() || roleEn.trim() },
        department,
        mandate: { en: mandate.trim(), ar: mandate.trim() },
        personality: { en: personality.trim(), ar: personality.trim() },
        skills: keywords.split(',').map((k) => k.trim()).filter(Boolean),
        connectors,
        defaultTier: tier,
        permissionLevel: level,
        maxTokensPerTask: maxTokens,
        dailyCostCapUsd: cap,
      });
      setNameEn('');
      setNameAr('');
      setRoleEn('');
      setRoleAr('');
      setMandate('');
      setPersonality('');
      setKeywords('');
      setConnectors([]);
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ready = nameEn.trim().length > 1 && roleEn.trim().length > 1 && mandate.trim().length > 4;

  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <div className="row">
        <h2 style={{ margin: 0 }}>{s(UI.hire)}</h2>
        <div className="spacer" />
        <button onClick={() => setOpen((o) => !o)}>{open ? s(UI.close) : s(UI.create)}</button>
      </div>
      <p className="faint small" style={{ marginTop: 6 }}>
        {s(UI.hireHint)}
      </p>

      {open ? (
        <>
          {error ? <div className="banner bad">{error}</div> : null}
          <div className="grid cols2" style={{ marginTop: 10 }}>
            <input value={nameEn} placeholder="Name (EN)" onChange={(e) => setNameEn(e.target.value)} />
            <input value={nameAr} placeholder="الاسم (AR)" onChange={(e) => setNameAr(e.target.value)} />
            <input value={roleEn} placeholder="Job title (EN)" onChange={(e) => setRoleEn(e.target.value)} />
            <input value={roleAr} placeholder="المسمى الوظيفي (AR)" onChange={(e) => setRoleAr(e.target.value)} />
          </div>

          <div className="row wrap" style={{ marginTop: 10 }}>
            <label className="small muted">{s(UI.department)}</label>
            <select value={department} onChange={(e) => setDepartment(e.target.value as DepartmentId)}>
              {DEPARTMENTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {s(d.name)}
                </option>
              ))}
            </select>
            <label className="small muted">{s(UI.defaultTier)}</label>
            <select value={tier} onChange={(e) => setTier(e.target.value as ModelTier)}>
              {TIERS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <label className="small muted">{s(UI.permissions)}</label>
            <select value={level} onChange={(e) => setLevel(e.target.value as PermissionLevel)}>
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>

          <textarea
            style={{ marginTop: 10 }}
            value={mandate}
            placeholder={s(UI.mandate)}
            onChange={(e) => setMandate(e.target.value)}
          />
          <textarea
            style={{ marginTop: 8 }}
            value={personality}
            placeholder={s(UI.personality)}
            onChange={(e) => setPersonality(e.target.value)}
          />

          <input
            style={{ marginTop: 8 }}
            value={keywords}
            placeholder={s(UI.routingKeywords)}
            onChange={(e) => setKeywords(e.target.value)}
          />
          <p className="faint small">{s(UI.routingHint)}</p>

          <h2 style={{ marginTop: 10 }}>{s(UI.tools)}</h2>
          <div className="row wrap">
            {(snapshot?.connectors ?? []).map((c) => {
              const on = connectors.includes(c.id);
              return (
                <button
                  key={c.id}
                  className={`tiny ${on ? '' : 'ghost'}`}
                  onClick={() =>
                    setConnectors((list) =>
                      on ? list.filter((x) => x !== c.id) : [...list, c.id],
                    )
                  }
                >
                  {on ? '● ' : '○ '}
                  {s(c.name)}
                </button>
              );
            })}
          </div>

          <div className="row wrap" style={{ marginTop: 10 }}>
            <label className="small muted">Max tokens / task</label>
            <input
              type="number"
              min={500}
              step={500}
              value={maxTokens}
              onChange={(e) => setMaxTokens(Number(e.target.value))}
            />
            <label className="small muted">{s(UI.dailyLimit)} (USD)</label>
            <input
              type="number"
              min={0}
              step={0.05}
              value={cap}
              onChange={(e) => setCap(Number(e.target.value))}
            />
            <div className="spacer" />
            <button className="primary" disabled={!ready || busy} onClick={() => void submit()}>
              {s(UI.create)}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
