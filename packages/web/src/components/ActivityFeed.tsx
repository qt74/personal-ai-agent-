import React, { useEffect, useRef } from 'react';
import { EMPLOYEE_BY_ID, UI } from '@ai-os/shared';
import { useLocale, useStore } from '../store.js';
import { clock, qar } from '../format.js';

/**
 * The live activity stream. Each entry is a real event the backend emitted,
 * tagged with how it was executed — `rule` and `cache` entries cost nothing,
 * and that is measured, not claimed.
 */
export function ActivityFeed(): JSX.Element {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const endRef = useRef<HTMLDivElement | null>(null);
  const items = [...(snapshot?.activity ?? [])].reverse();

  useEffect(() => {
    // Pull the newest entry into view only when the feed column is its own
    // scroll box. On a phone it is part of the page instead, and scrolling it
    // into view drags the office off the screen every time an event arrives.
    const end = endRef.current;
    const column = end?.closest('.side');
    if (!(column instanceof HTMLElement)) return;
    if (column.scrollHeight <= column.clientHeight) return;
    end?.scrollIntoView({ block: 'nearest' });
  }, [snapshot?.activity.length]);

  return (
    <div className="panel">
      <h2>
        {s(UI.activity)}
        <span className="hint">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="muted small">{s(UI.noActivity)}</p>
      ) : (
        <div className="feed">
          <div ref={endRef} />
          {items.map((a) => {
            const who = a.employeeId ? EMPLOYEE_BY_ID[a.employeeId] : undefined;
            return (
              <div className="feed-item" key={a.id}>
                <span className="at">{clock(a.at, snapshot?.timezone ?? 'Asia/Qatar', locale)}</span>
                <span className={`tag ${a.path}`}>{a.path}</span>
                <span>
                  {who ? <strong>{s(who.name)}: </strong> : null}
                  {s(a.text)}
                  {a.costUsd > 0 ? (
                    <span className="faint mono small"> · {qar(a.costUsd, snapshot?.budget.usdToQar, locale)}</span>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
