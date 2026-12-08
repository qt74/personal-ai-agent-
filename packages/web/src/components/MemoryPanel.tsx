import React, { useEffect, useState } from 'react';
import { UI } from '@ai-os/shared';
import { api, getToken } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { dateTime } from '../format.js';

/**
 * Learned preferences. A proposed memory is never injected into a prompt —
 * only confirmed ones are, which is why the two lists are kept apart here.
 */
export function MemoryPanel(): JSX.Element {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [disabled, setDisabled] = useState(false);

  useEffect(() => {
    void api.memories().then((d) => setDisabled(d.disabled)).catch(() => undefined);
  }, []);
  const memories = snapshot?.memories ?? [];
  const proposed = memories.filter((m) => m.status === 'proposed');
  const confirmed = memories.filter((m) => m.status === 'confirmed');

  const exportAll = async (): Promise<void> => {
    const res = await fetch('/api/memories/export', {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ai-os-memory.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <div className="panel">
        <h2>
          {s(UI.memoryProposed)}
          <span className="hint">{proposed.length}</span>
        </h2>
        {proposed.length === 0 ? (
          <p className="muted small">{s(UI.noMemories)}</p>
        ) : (
          proposed.map((m) => (
            <div className="row wrap" key={m.id} style={{ borderBottom: '1px solid #1b2230', padding: '8px 0' }}>
              <span className="chip info">{m.kind}</span>
              {editing === m.id ? (
                <input value={text} onChange={(e) => setText(e.target.value)} style={{ flex: 1 }} />
              ) : (
                <span className="small" style={{ flex: 1 }}>
                  {m.text}
                </span>
              )}
              <span className="small faint mono">
                {s(UI.evidence)} {m.evidence}
              </span>
              {editing === m.id ? (
                <button
                  className="tiny primary"
                  onClick={() => {
                    void api.editMemory(m.id, text);
                    setEditing(null);
                  }}
                >
                  {s(UI.confirm)}
                </button>
              ) : (
                <button
                  className="tiny"
                  onClick={() => {
                    setEditing(m.id);
                    setText(m.text);
                  }}
                >
                  {s(UI.review)}
                </button>
              )}
              <button className="tiny primary" onClick={() => void api.resolveMemory(m.id, 'confirmed')}>
                {s(UI.confirm)}
              </button>
              <button className="tiny danger" onClick={() => void api.resolveMemory(m.id, 'rejected')}>
                {s(UI.forget)}
              </button>
            </div>
          ))
        )}
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2>
          {s(UI.memoryConfirmed)}
          <span className="hint">{confirmed.length}</span>
        </h2>
        <div className="row wrap" style={{ marginBottom: 8 }}>
          <button onClick={() => void exportAll()}>{s(UI.exportMemory)}</button>
          <div className="spacer" />
          <label className="small muted row" style={{ gap: 6 }}>
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={disabled}
              onChange={(e) => {
                setDisabled(e.target.checked);
                void api.setMemoryDisabled(e.target.checked);
              }}
            />
            {s(UI.disable)} — {s(UI.navMemory)}
          </label>
        </div>
        {confirmed.length === 0 ? (
          <p className="muted small">{s(UI.noMemories)}</p>
        ) : (
          <table>
            <tbody>
              {confirmed.map((m) => (
                <tr key={m.id}>
                  <td className="small mono faint">{m.kind}</td>
                  <td className="small">{m.text}</td>
                  <td className="small faint">{m.scope}</td>
                  <td className="small faint">
                    {m.confirmedAt
                      ? dateTime(m.confirmedAt, snapshot?.timezone ?? 'Asia/Qatar', locale)
                      : '—'}
                  </td>
                  <td>
                    <button className="tiny danger" onClick={() => void api.deleteMemory(m.id)}>
                      {s(UI.forget)}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
