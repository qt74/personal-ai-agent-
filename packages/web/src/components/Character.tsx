import React from 'react';
import type { Employee, EmployeeRuntime, EmployeeState } from '@ai-os/shared';
import { useLocale } from '../store.js';
import { avatarUrl } from '../avatars.js';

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
  /** True while this character is being dragged to a new desk. */
  dragging: boolean;
  onPointerDown: (id: string, ev: React.PointerEvent) => void;
  /** Keyboard path: selecting without a pointer. */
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
  dragging,
  onPointerDown,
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
  const portrait = avatarUrl(employee.id);
  const clipId = `face-${employee.id}`;

  return (
    <g
      className={`worker st-${state}${selected ? ' selected' : ''}${dragging ? ' dragging' : ''}`}
      transform={`translate(${pos.x}, ${pos.y})`}
      onPointerDown={(e) => onPointerDown(employee.id, e)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onSelect(employee.id);
      }}
      aria-label={`${s(employee.name)}, ${s(employee.role)}, ${state}`}
    >
      {portrait && (
        <defs>
          <clipPath id={clipId}>
            <circle cx="0" cy="-12.6" r="6.2" />
          </clipPath>
        </defs>
      )}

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
        {/* shoulders and collar */}
        <path d="M -9.5 7 q 0 -9 9.5 -9 q 9.5 0 9.5 9 z" fill={outfit} />
        <path d="M -3 -2 l 3 3 l 3 -3 z" fill="#0f141d" opacity="0.55" />
        <circle className="hand" cx="-8" cy="3" r="2.3" fill={skin} />
        <circle className="hand" cx="8" cy="3" r="2.3" fill={skin} />

        <g className="head">
          {/* neck */}
          <rect x="-2.2" y="-7" width="4.4" height="4" rx="1.6" fill={skin} />
          {portrait ? (
            <>
              {/* The portrait is cropped to the face; the drawn body below
                  still carries the state colour and the activity animation. */}
              <circle cx="0" cy="-12.6" r="6.2" fill={skin} />
              <image
                href={portrait}
                x="-13.5"
                y="-23.3"
                width="27"
                height="27"
                clipPath={`url(#${clipId})`}
                preserveAspectRatio="xMidYMid slice"
              />
              <circle
                cx="0"
                cy="-12.6"
                r="6.2"
                fill="none"
                stroke="#0b0e14"
                strokeWidth="0.9"
                opacity="0.85"
              />
            </>
          ) : (
            <>
              {/* face and hair */}
              <ellipse cx="0" cy="-12.6" rx="6" ry="6.6" fill={skin} />
              <path
                d="M -6 -14 a 6 6.6 0 0 1 12 0 q -2.4 -2.6 -6 -2.6 q -3.6 0 -6 2.6 z"
                fill={hair}
              />
              <g className="eyes" fill="#1b1f27">
                <ellipse cx="-2.2" cy="-12.4" rx="0.85" ry="1" />
                <ellipse cx="2.2" cy="-12.4" rx="0.85" ry="1" />
              </g>
              <path
                d="M -1.6 -9.6 q 1.6 1.1 3.2 0"
                stroke="#8c6a55"
                strokeWidth="0.55"
                strokeLinecap="round"
                fill="none"
                opacity="0.7"
              />
            </>
          )}
        </g>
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
