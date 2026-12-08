import React, { useEffect, useMemo, useState } from 'react';
import { DEPARTMENT_BY_ID, STATE_LABELS, UI } from '@ai-os/shared';
import { api, setToken } from './api.js';
import { useLocale, useStore } from './store.js';
import { ActivityFeed } from './components/ActivityFeed.js';
import { ApprovalsPanel } from './components/ApprovalsPanel.js';
import { ConnectorsPanel } from './components/ConnectorsPanel.js';
import { CostPanel } from './components/CostPanel.js';
import { EmployeePanel } from './components/EmployeePanel.js';
import { MemoryPanel } from './components/MemoryPanel.js';
import { MissionControl } from './components/MissionControl.js';
import { HirePanel } from './components/HirePanel.js';
import { Office } from './components/Office.js';
import { SkillsPanel } from './components/SkillsPanel.js';
import { TopBar } from './components/TopBar.js';
import { TaskBoard } from './components/TaskBoard.js';
import { stateColor } from './components/Character.js';

type Tab = 'office' | 'tasks' | 'approvals' | 'memory' | 'cost' | 'connectors' | 'skills' | 'control';

const TABS: Array<{ id: Tab; label: keyof typeof UI }> = [
  { id: 'office', label: 'navOffice' },
  { id: 'tasks', label: 'navTasks' },
  { id: 'approvals', label: 'navApprovals' },
  { id: 'memory', label: 'navMemory' },
  { id: 'cost', label: 'navCost' },
  { id: 'connectors', label: 'navConnectors' },
  { id: 'skills', label: 'navSkills' },
  { id: 'control', label: 'navControl' },
];

export function App(): JSX.Element {
  const { snapshot, connection, reconnect } = useStore();
  const { s } = useLocale();
  const [tab, setTab] = useState<Tab>('office');
  const [selected, setSelected] = useState<string | null>(null);
  const [openTask, setOpenTask] = useState<string | null>(null);

  // Low-resource mode is a real backend switch; the class freezes animation.
  const low = snapshot?.health.lowResourceMode ?? false;
  useEffect(() => {
    document.body.classList.toggle('low-resource', low);
  }, [low]);

  const counts = useMemo(
    () => ({
      approvals: (snapshot?.approvals ?? []).filter((a) => a.status === 'pending').length,
      memory: (snapshot?.memories ?? []).filter((m) => m.status === 'proposed').length,
      tasks: (snapshot?.tasks ?? []).filter((t) =>
        ['queued', 'running', 'scheduled', 'awaiting_approval', 'blocked'].includes(t.status),
      ).length,
      skills: (snapshot?.skills ?? []).filter((k) => k.status === 'discovered').length,
    }),
    [snapshot],
  );

  if (connection === 'unauthorized') return <Login onDone={reconnect} />;

  const openOnTask = (id: string | null): void => {
    setOpenTask(id);
    if (id) setTab('tasks');
  };

  return (
    <div className="app">
      <TopBar />
      <nav className="nav">
        {TABS.map((t) => {
          const badge =
            t.id === 'approvals'
              ? counts.approvals
              : t.id === 'memory'
                ? counts.memory
                : t.id === 'tasks'
                  ? counts.tasks
                  : t.id === 'skills'
                    ? counts.skills
                    : 0;
          return (
            <button
              key={t.id}
              className={tab === t.id ? 'active' : ''}
              onClick={() => setTab(t.id)}
            >
              {s(UI[t.label])}
              {badge > 0 ? <span className="count">{badge}</span> : null}
            </button>
          );
        })}
      </nav>

      {snapshot?.health.simulated ? <div className="banner">{s(UI.simulatedBanner)}</div> : null}

      <div className="main">
        <div className="content">
          {tab === 'office' ? (
            <>
              <Office selected={selected} onSelect={setSelected} />
              <HirePanel />
            </>
          ) : null}
          {tab === 'tasks' ? <TaskBoard openTaskId={openTask} onOpenTask={openOnTask} /> : null}
          {tab === 'approvals' ? <ApprovalsPanel /> : null}
          {tab === 'memory' ? <MemoryPanel /> : null}
          {tab === 'cost' ? <CostPanel /> : null}
          {tab === 'connectors' ? <ConnectorsPanel /> : null}
          {tab === 'skills' ? <SkillsPanel /> : null}
          {tab === 'control' ? <MissionControl /> : null}
        </div>

        <div className="side">
          <ActivityFeed />
          <div className="panel" style={{ marginTop: 12 }}>
            <h2>
              {s(UI.employees)}
              <span className="hint">{snapshot?.employees.length ?? 0}</span>
            </h2>
            {(snapshot?.employees ?? []).map((e) => {
              const rt = snapshot?.runtime.find((r) => r.employeeId === e.id);
              const st = rt?.state ?? 'offline';
              const dept = DEPARTMENT_BY_ID[e.department];
              return (
                <button
                  key={e.id}
                  className={`emp-card ${selected === e.id ? 'active' : ''}`}
                  onClick={() => setSelected(e.id)}
                >
                  <span className="emp-dot" style={{ background: stateColor(st) }} />
                  <span style={{ flex: 1 }}>
                    <span className="name">{s(e.name)}</span>
                    <span className="role">
                      {s(e.role)} · {dept ? s(dept.name) : e.department}
                    </span>
                    <span className="status">
                      {s(STATE_LABELS[st])}
                      {rt && s(rt.statusLine) !== s(STATE_LABELS[st])
                        ? ` — ${s(rt.statusLine)}`
                        : ''}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {selected ? (
        <EmployeePanel
          employeeId={selected}
          onClose={() => setSelected(null)}
          onOpenTask={(id) => {
            setSelected(null);
            openOnTask(id);
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Sign-in.
 *
 * You paste the master access token the server printed at first start. This
 * device immediately trades it for a session token of its own and keeps only
 * that — the master token is never written to storage here. Losing this
 * device therefore costs you one revocable session, not the key to the whole
 * office.
 */
function Login({ onDone }: { onDone: () => void }): JSX.Element {
  const { s } = useLocale();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setToken(value);
    try {
      // Trade the pasted token for this device's own session, then keep only
      // that. If the server is older and has no session route, the pasted
      // token keeps working — checked below by actually loading the office.
      try {
        const issued = await api.signIn();
        setToken(issued.token);
      } catch {
        /* no session endpoint, or already a session token: carry on */
      }
      await api.snapshot();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="card">
        <h1>{s(UI.appName)}</h1>
        <p className="muted small">{s(UI.tagline)}</p>
        <input
          type="password"
          value={value}
          placeholder="access token"
          autoComplete="off"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit();
          }}
        />
        {error ? <div className="banner bad small">{error}</div> : null}
        <button className="primary" disabled={busy || !value.trim()} onClick={() => void submit()}>
          {s(UI.send)}
        </button>
        <p className="faint small">
          The server prints this token on first start and stores it in its data directory. This
          device swaps it for a session of its own, which you can revoke later from any other
          signed-in device without affecting the rest.
        </p>
      </div>
    </div>
  );
}
