import React, { useState } from 'react';
import { UI } from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { dateTime } from '../format.js';

/**
 * Skill discovery. Scoring is explainable per criterion and stars are capped,
 * so popularity alone never carries a repository. Nothing is fetched or run
 * before the CEO approves the install.
 */
export function SkillsPanel(): JSX.Element {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const [query, setQuery] = useState('');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const skills = [...(snapshot?.skills ?? [])].sort((a, b) => b.score - a.score);

  const scan = async (): Promise<void> => {
    setScanning(true);
    setError(null);
    try {
      await api.scanSkills(query.trim() || undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setScanning(false);
    }
  };

  return (
    <>
      <div className="panel">
        <h2>{s(UI.skillScout)}</h2>
        {error ? <div className="banner bad">{error}</div> : null}
        <div className="row">
          <input
            value={query}
            placeholder="claude code skills, mcp server…"
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="primary" disabled={scanning} onClick={() => void scan()}>
            {scanning ? s(UI.connecting) : s(UI.scanNow)}
          </button>
        </div>
      </div>

      {skills.length === 0 ? (
        <div className="panel muted small" style={{ marginTop: 12 }}>
          {s(UI.noSkills)}
        </div>
      ) : (
        <div className="grid cols2" style={{ marginTop: 12 }}>
          {skills.map((sk) => (
            <div className="panel" key={sk.id}>
              <div className="row wrap">
                <strong>{sk.name}</strong>
                <span className="chip info">{sk.score}/100</span>
                <span
                  className={`chip ${sk.risk === 'high' ? 'bad' : sk.risk === 'medium' ? 'warn' : 'good'}`}
                >
                  {s(UI.risk)}: {sk.risk}
                </span>
                <div className="spacer" />
                <span className="small faint">{sk.status}</span>
              </div>
              <p className="small">{s(sk.summary)}</p>
              <div className="small faint mono">{sk.repo}</div>
              <div className="kv">
                <span className="k">{s(UI.license)}</span>
                <span className="v">{sk.license ?? '—'}</span>
              </div>
              <div className="kv">
                <span className="k">{s(UI.permissionsRequested)}</span>
                <span className="v small">{sk.requestedPermissions.join(', ') || '—'}</span>
              </div>
              {sk.installedVersion ? (
                <div className="kv">
                  <span className="k">{s(UI.installed)}</span>
                  <span className="v">{sk.installedVersion}</span>
                </div>
              ) : null}

              {sk.findings.length > 0 ? (
                <details style={{ marginTop: 6 }}>
                  <summary className="small muted">{s(UI.findings)}</summary>
                  <ul className="small">
                    {sk.findings.map((f, i) => (
                      <li key={i}>{s(f)}</li>
                    ))}
                  </ul>
                </details>
              ) : null}

              <details style={{ marginTop: 6 }}>
                <summary className="small muted">{s(UI.scorecard)}</summary>
                <table>
                  <tbody>
                    {sk.scorecard.map((row, i) => (
                      <tr key={i}>
                        <td className="small">{s(row.criterion)}</td>
                        <td className="small muted">{s(row.verdict)}</td>
                        <td className="small mono">
                          {row.points}/{row.weight}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>

              <div className="row wrap" style={{ marginTop: 8 }}>
                <span className="small faint">
                  {dateTime(sk.discoveredAt, snapshot?.timezone ?? 'Asia/Qatar', locale)}
                </span>
                <div className="spacer" />
                {sk.status === 'installed' ? (
                  <button className="danger" onClick={() => void api.rollbackSkill(sk.id)}>
                    {s(UI.rollback)}
                  </button>
                ) : sk.status === 'pending_approval' ? (
                  <span className="chip warn">{s(UI.navApprovals)}</span>
                ) : sk.status === 'rejected' ? null : (
                  <>
                    <button className="ghost" onClick={() => void api.rejectSkill(sk.id)}>
                      {s(UI.reject)}
                    </button>
                    <button className="primary" onClick={() => void api.proposeSkill(sk.id)}>
                      {s(UI.install)}
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
