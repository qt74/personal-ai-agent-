import React from 'react';
import type { Employee, EmployeeRuntime, EmployeeState } from '@ai-os/shared';
import { useLocale } from '../store.js';

/**
 * One animated employee at a workstation.
 *
 * The CSS class is derived from the employee's real backend state, so the
 * animation is always a truthful signal: typing means a task is executing,
 * a flashing badge means it is genuinely waiting on the CEO. Nothing here
 * fabricates activity, and no model call is involved in rendering it.
 */

const STATE_COLOR: Record<EmployeeState, string> = {
  offline: '#4e5a6b',
  disabled: '#4e5a6b',
  paused: '#7d8590',
  idle: '#35b98a',
  scheduled: '#4f8cff',
  working: '#4f8cff',
  researching: '#2fa4c4',
  designing: '#d9519b',
  analyzing: '#8b6ef0',
  collaborating: '#c9a227',
  awaiting_approval: '#f0883e',
  completed: '#35b98a',
  error: '#e5534b',
};

export function stateColor(state: EmployeeState): string {
  return STATE_COLOR[state] ?? '#7d8590';
}

interface Props {
  employee: Employee;
  runtime: EmployeeRuntime | undefined;
  selected: boolean;
  onSelect: (id: string) => void;
  /** Hide name labels on small screens to keep the floor readable. */
  showLabels: boolean;
  /** Role lines are dropped in crowded rooms so labels never overlap. */
  showRole: boolean;
}

export function Character({
  employee,
  runtime,
  selected,
  onSelect,
  showLabels,
  showRole,
}: Props): JSX.Element {
  const { s } = useLocale();
  const state: EmployeeState = runtime?.state ?? 'offline';
  const pos = runtime?.position ?? employee.desk;
  const colour = stateColor(state);
  const busy = ['working', 'analyzing', 'researching', 'designing'].includes(state);
  const { skin, hair, outfit } = employee.avatar;
  const progress = runtime?.progress ?? null;

  return (
    <g
      className={`worker st-${state}${selected ? ' selected' : ''}`}
      transform={`translate(${pos.x}, ${pos.y})`}
      onClick={() => onSelect(employee.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onSelect(employee.id);
      }}
      aria-label={`${s(employee.name)}, ${s(employee.role)}, ${state}`}
    >
      {/* selection ring */}
      <circle className="worker-ring" cx="0" cy="-6" r="26" fill="none" stroke="#c9a227" strokeWidth="1.5" strokeDasharray="3 3" />

      {/* desk and monitor */}
      <rect className="desk" x="-22" y="4" width="44" height="13" rx="2.5" />
      <rect className="desk-screen" x="-13" y="-10" width="26" height="15" rx="2" />
      <rect
        className="glow"
        x="-12"
        y="-9"
        width="24"
        height="13"
        rx="1.5"
        fill={colour}
        opacity={busy ? 0.5 : 0.14}
      />
      {state === 'researching' && (
        <rect className="scan" x="-12" y="-9" width="24" height="2" fill="#9cc4ff" opacity="0.7" />
      )}

      {/* seated figure, behind the desk */}
      <g className="body">
        <rect x="-8" y="-6" width="16" height="13" rx="5" fill={outfit} />
        <circle cx="0" cy="-13" r="6.4" fill={skin} />
        <path d={`M -6.4 -15 a 6.4 6.4 0 0 1 12.8 0 z`} fill={hair} />
        <circle className="hand" cx="-7" cy="2" r="2.4" fill={skin} />
        <circle className="hand" cx="7" cy="2" r="2.4" fill={skin} />
      </g>

      {/* thinking dots while analysing */}
      {state === 'analyzing' && (
        <g className="thought">
          <circle cx="11" cy="-22" r="1.7" fill="#8b6ef0" />
          <circle cx="16" cy="-24" r="2.2" fill="#8b6ef0" />
          <circle cx="22" cy="-27" r="2.8" fill="#8b6ef0" />
        </g>
      )}

      {/* collaboration marker */}
      {state === 'collaborating' && (
        <circle cx="0" cy="-26" r="4" fill="none" stroke="#c9a227" strokeWidth="1.6" />
      )}

      {/* needs-you / error badge */}
      {(state === 'awaiting_approval' || state === 'error') && (
        <g className="alert" transform="translate(14, -22)">
          <circle r="7" fill={colour} />
          <text y="3.6" textAnchor="middle" fontSize="10" fontWeight="700" fill="#0b0e14">
            {state === 'error' ? '×' : '!'}
          </text>
        </g>
      )}

      {/* live progress bar, only while something is actually running */}
      {progress !== null && busy && (
        <g transform="translate(-20, 20)">
          <rect className="progress-track" width="40" height="3.5" rx="1.75" />
          <rect
            className="progress-fill"
            width={Math.max(2, (progress / 100) * 40)}
            height="3.5"
            rx="1.75"
            fill={colour}
          />
        </g>
      )}

      {/* state dot */}
      <circle cx="-20" cy="-18" r="3.4" fill={colour} />

      {showLabels && (
        <>
          <text className="worker-name" y="32">
            {s(employee.name)}
          </text>
          {showRole ? (
            <text className="worker-role" y="42">
              {s(employee.role)}
            </text>
          ) : null}
        </>
      )}
    </g>
  );
}
