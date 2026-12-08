import React, { useCallback, useMemo, useRef, useState } from 'react';
import { DEPARTMENTS, MEETING_SEATS, OFFICE_SIZE, UI } from '@ai-os/shared';
import type { Employee, EmployeeRuntime } from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { Character } from './Character.js';

/**
 * The office floor: rooms, workstations, and every character bound to its real
 * backend state. Rendering is SVG + CSS, so watching the office costs nothing.
 *
 * Desks can be dragged. The drop point decides the room, so moving someone
 * into another department reassigns them to it, and the move is persisted.
 */

interface Props {
  selected: string | null;
  onSelect: (id: string) => void;
}

interface DragState {
  id: string;
  x: number;
  y: number;
  moved: boolean;
}

export function Office({ selected, onSelect }: Props): JSX.Element {
  const { snapshot } = useStore();
  const { s, dir } = useLocale();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runtimeById = useMemo(() => {
    const map = new Map<string, EmployeeRuntime>();
    for (const r of snapshot?.runtime ?? []) map.set(r.employeeId, r);
    return map;
  }, [snapshot?.runtime]);

  /** Pointer position in office units, not screen pixels. */
  const toOffice = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const scale = OFFICE_SIZE.width / rect.width;
    return {
      x: (clientX - rect.left) * scale,
      y: (clientY - rect.top) * (OFFICE_SIZE.height / rect.height),
    };
  }, []);

  const onPointerDown = useCallback(
    (id: string, ev: React.PointerEvent) => {
      const at = toOffice(ev.clientX, ev.clientY);
      if (!at) return;
      (ev.target as Element).setPointerCapture?.(ev.pointerId);
      setDrag({ id, x: at.x, y: at.y, moved: false });
    },
    [toOffice],
  );

  const onPointerMove = useCallback(
    (ev: React.PointerEvent) => {
      if (!drag) return;
      const at = toOffice(ev.clientX, ev.clientY);
      if (!at) return;
      const moved = drag.moved || Math.hypot(at.x - drag.x, at.y - drag.y) > 8;
      setDrag({ ...drag, x: at.x, y: at.y, moved });
    },
    [drag, toOffice],
  );

  const onPointerUp = useCallback(() => {
    if (!drag) return;
    const { id, x, y, moved } = drag;
    setDrag(null);
    // A tap without movement is a selection, not a move.
    if (!moved) {
      onSelect(id);
      return;
    }
    setError(null);
    void api.moveEmployee(id, Math.round(x), Math.round(y)).catch((e: Error) => setError(e.message));
  }, [drag, onSelect]);

  if (!snapshot) return <div className="panel muted">{s(UI.connecting)}</div>;

  // Collaborating employees sit in the meeting room, because a real
  // multi-employee step is running.
  const collaborating = snapshot.employees.filter(
    (e) => runtimeById.get(e.id)?.state === 'collaborating',
  );
  const seatOf = new Map<string, { x: number; y: number }>();
  collaborating.forEach((e, i) => {
    const seat = MEETING_SEATS[i % MEETING_SEATS.length];
    if (seat) seatOf.set(e.id, seat);
  });

  const headcount = new Map<string, number>();
  for (const e of snapshot.employees) {
    headcount.set(e.department, (headcount.get(e.department) ?? 0) + 1);
  }

  const place = (e: Employee): EmployeeRuntime | undefined => {
    const rt = runtimeById.get(e.id);
    if (!rt) return undefined;
    if (drag?.id === e.id) return { ...rt, position: { x: drag.x, y: drag.y } };
    const seat = seatOf.get(e.id);
    return seat ? { ...rt, position: seat } : rt;
  };

  const dropRoom =
    drag?.moved === true
      ? DEPARTMENTS.find(
          (d) =>
            drag.x >= d.room.x &&
            drag.x <= d.room.x + d.room.w &&
            drag.y >= d.room.y &&
            drag.y <= d.room.y + d.room.h,
        )
      : undefined;

  return (
    <div className="office-wrap">
      <div className="row" style={{ marginBottom: 8 }}>
        <span className="faint small">{s(UI.dragHint)}</span>
        <div className="spacer" />
        <button className="tiny ghost" onClick={() => void api.resetDesks()}>
          {s(UI.resetDesks)}
        </button>
      </div>
      {error ? <div className="banner bad small">{error}</div> : null}

      <svg
        ref={svgRef}
        className={`office${drag ? ' dragging' : ''}`}
        viewBox={`0 0 ${OFFICE_SIZE.width} ${OFFICE_SIZE.height}`}
        role="img"
        aria-label="Virtual office floor"
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        {snapshot.departments.map((d) => (
          <g key={d.id}>
            <rect
              className={`room-floor${dropRoom?.id === d.id ? ' drop-target' : ''}`}
              x={d.room.x}
              y={d.room.y}
              width={d.room.w}
              height={d.room.h}
              rx={10}
            />
            <rect
              className="room-accent"
              x={d.room.x}
              y={d.room.y}
              width={d.room.w}
              height={4}
              rx={2}
              fill={d.accent}
            />
            {/* In RTL the label is anchored to the room's trailing wall, so it
                reads inward instead of spilling into the next room. */}
            <text
              className="room-label"
              x={dir === 'rtl' ? d.room.x + d.room.w - 14 : d.room.x + 14}
              textAnchor={dir === 'rtl' ? 'end' : 'start'}
              y={d.room.y + 26}
            >
              {s(d.name)}
            </text>
          </g>
        ))}

        {snapshot.departments
          .filter((d) => d.id === 'meeting')
          .map((d) => (
            <rect
              key="table"
              x={d.room.x + 60}
              y={d.room.y + 70}
              width={d.room.w - 120}
              height={60}
              rx={30}
              className="desk"
            />
          ))}

        {snapshot.employees.map((e) => (
          <Character
            key={e.id}
            employee={e}
            runtime={place(e)}
            selected={selected === e.id}
            dragging={drag?.id === e.id && drag.moved}
            onPointerDown={onPointerDown}
            onSelect={onSelect}
            showLabels
            showRole={(headcount.get(e.department) ?? 0) <= 2}
          />
        ))}
      </svg>
    </div>
  );
}
