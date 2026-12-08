import React, { useMemo } from 'react';
import { MEETING_SEATS, OFFICE_SIZE, UI } from '@ai-os/shared';
import type { Employee, EmployeeRuntime } from '@ai-os/shared';
import { useLocale, useStore } from '../store.js';
import { Character } from './Character.js';

/**
 * The office floor: 14 rooms, 18 workstations, every character bound to its
 * real backend state. Rendering is pure SVG + CSS, so watching the office
 * costs nothing — no polling, no model calls, no fabricated motion.
 */

interface Props {
  selected: string | null;
  onSelect: (id: string) => void;
}

export function Office({ selected, onSelect }: Props): JSX.Element {
  const { snapshot } = useStore();
  const { s, dir } = useLocale();

  const runtimeById = useMemo(() => {
    const map = new Map<string, EmployeeRuntime>();
    for (const r of snapshot?.runtime ?? []) map.set(r.employeeId, r);
    return map;
  }, [snapshot?.runtime]);

  if (!snapshot) return <div className="panel muted">{s(UI.connecting)}</div>;

  // Employees whose current state is collaborating are drawn in the meeting
  // room instead of at their desk — because a real collaboration is running.
  const collaborating = snapshot.employees.filter(
    (e) => runtimeById.get(e.id)?.state === 'collaborating',
  );
  const seatOf = new Map<string, { x: number; y: number }>();
  collaborating.forEach((e, i) => {
    const seat = MEETING_SEATS[i % MEETING_SEATS.length];
    if (seat) seatOf.set(e.id, seat);
  });

  const showLabels = true;
  // Rooms with more than two desks drop the role line: four labels side by
  // side would overlap, and an unreadable floor is worse than a terse one.
  const headcount = new Map<string, number>();
  for (const e of snapshot.employees) {
    headcount.set(e.department, (headcount.get(e.department) ?? 0) + 1);
  }

  const place = (e: Employee): EmployeeRuntime | undefined => {
    const rt = runtimeById.get(e.id);
    const seat = seatOf.get(e.id);
    if (!rt) return undefined;
    return seat ? { ...rt, position: seat } : rt;
  };

  return (
    <div className="office-wrap">
      <svg
        className="office"
        viewBox={`0 0 ${OFFICE_SIZE.width} ${OFFICE_SIZE.height}`}
        role="img"
        aria-label="Virtual office floor"
      >
        {snapshot.departments.map((d) => (
          <g key={d.id}>
            <rect
              className="room-floor"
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
            {/* In RTL the label is anchored to the room's right wall, so it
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

        {/* meeting table, drawn only in the meeting room */}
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
            onSelect={onSelect}
            showLabels={showLabels}
            showRole={(headcount.get(e.department) ?? 0) <= 2}
          />
        ))}
      </svg>
    </div>
  );
}
