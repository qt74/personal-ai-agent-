import React, { useEffect, useState } from 'react';
import { EMPLOYEE_BY_ID, TASK_STATUS_LABELS, UI } from '@ai-os/shared';
import type { Priority, Task, TaskStatus } from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { dateTime, num, qar, renderMarkdown } from '../format.js';

const COLUMNS: TaskStatus[] = ['running', 'awaiting_approval', 'queued', 'scheduled', 'blocked'];

/** Board of real tasks. Nothing here is a placeholder: every row is a DB row. */
export function TaskBoard({
  openTaskId,
  onOpenTask,
}: {
  openTaskId: string | null;
  onOpenTask: (id: string | null) => void;
}): JSX.Element {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [priority, setPriority] = useState<Priority>(3);
  const [requiresDesktop, setRequiresDesktop] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tasks = snapshot?.tasks ?? [];
  const open = openTaskId ? tasks.find((t) => t.id === openTaskId) ?? null : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onOpenTask(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOpenTask]);

  const create = async (): Promise<void> => {
    const t = title.trim();
    if (!t) return;
    setError(null);
    try {
      await api.createTask({
        title: t,
        brief: brief.trim() || undefined,
        employeeId: employeeId || undefined,
        priority,
        requiresDesktop,
      });
      setTitle('');
      setBrief('');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <div className="panel">
        <h2>{s(UI.assignTask)}</h2>
        {error ? <div className="banner bad">{error}</div> : null}
        <input value={title} placeholder={s(UI.taskTitle)} onChange={(e) => setTitle(e.target.value)} />
        <textarea
          value={brief}
          placeholder={s(UI.taskBrief)}
          style={{ marginTop: 8 }}
          onChange={(e) => setBrief(e.target.value)}
        />
        <div className="row wrap" style={{ marginTop: 8 }}>
          <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">{s(UI.autoAssign)}</option>
            {(snapshot?.employees ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {s(e.name)} — {s(e.role)}
              </option>
            ))}
          </select>
          <label className="small muted">{s(UI.priority)}</label>
          <select value={priority} onChange={(e) => setPriority(Number(e.target.value) as Priority)}>
            {[1, 2, 3, 4, 5].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <label className="small muted row" style={{ gap: 6 }}>
            <input
              type="checkbox"
              checked={requiresDesktop}
              style={{ width: 'auto' }}
              onChange={(e) => setRequiresDesktop(e.target.checked)}
            />
            {s(UI.queued)}
          </label>
          <div className="spacer" />
          <button className="primary" disabled={!title.trim()} onClick={() => void create()}>
            {s(UI.assign)}
          </button>
        </div>
      </div>

      <div className="grid cols2" style={{ marginTop: 12 }}>
        {COLUMNS.map((col) => {
          const rows = tasks.filter((t) => t.status === col);
          if (rows.length === 0) return null;
          return (
            <div className="panel" key={col}>
              <h2>
                {s(TASK_STATUS_LABELS[col])}
                <span className="hint">{rows.length}</span>
              </h2>
              {rows.map((t) => (
                <TaskRow key={t.id} task={t} onOpen={() => onOpenTask(t.id)} />
              ))}
            </div>
          );
        })}

        <div className="panel">
          <h2>{s(UI.history)}</h2>
          {tasks
            .filter((t) => ['done', 'failed', 'cancelled'].includes(t.status))
            .slice(0, 20)
            .map((t) => (
              <TaskRow key={t.id} task={t} onOpen={() => onOpenTask(t.id)} />
            ))}
        </div>
      </div>

      {open ? (
        <>
          <div className="scrim" onClick={() => onOpenTask(null)} />
          <aside className="drawer" role="dialog" aria-label={open.title}>
            <header>
              <div style={{ flex: 1 }}>
                <h2>{open.title}</h2>
                <div className="small muted">
                  {s(EMPLOYEE_BY_ID[open.employeeId]?.name ?? { en: open.employeeId, ar: open.employeeId })}
                  {' · '}
                  {s(TASK_STATUS_LABELS[open.status])}
                  {' · '}
                  {dateTime(open.createdAt, snapshot?.timezone ?? 'Asia/Qatar', locale)}
                </div>
              </div>
              <button className="ghost" onClick={() => onOpenTask(null)}>
                ✕
              </button>
            </header>
            <div className="body">
              {open.brief ? <p className="small muted">{open.brief}</p> : null}

              {open.error ? <div className="banner bad">{open.error}</div> : null}

              {open.output ? (
                <section className="panel">
                  <h2>{s(UI.result)}</h2>
                  <div className="md">{renderMarkdown(open.output)}</div>
                </section>
              ) : null}

              {open.qaVerdict ? (
                <section className="panel">
                  <h2>
                    {s(UI.qa)}
                    <span className="hint">{s(UI.measured)}</span>
                  </h2>
                  <span
                    className={`chip ${
                      open.qaVerdict === 'pass' ? 'good' : open.qaVerdict === 'fail' ? 'bad' : 'warn'
                    }`}
                  >
                    {s(
                      open.qaVerdict === 'pass'
                        ? UI.qaPass
                        : open.qaVerdict === 'fail'
                          ? UI.qaFail
                          : UI.qaConcerns,
                    )}
                  </span>
                  {open.qaNotes.length > 0 ? (
                    <ul className="small" style={{ marginTop: 8 }}>
                      {open.qaNotes.map((n, i) => (
                        <li key={i}>{s(n)}</li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="faint small" style={{ marginTop: 6 }}>
                    {s(UI.qaBasis)}
                  </p>
                </section>
              ) : null}

              {open.sources.length > 0 ? (
                <section className="panel">
                  <h2>{s(UI.sources)}</h2>
                  <ul className="small">
                    {open.sources.map((src) => (
                      <li key={src} className="mono">
                        {src}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <section className="panel">
                <h2>
                  {s(UI.steps)}
                  <span className="hint">{s(UI.measured)}</span>
                </h2>
                <table>
                  <tbody>
                    {open.steps.map((st, i) => (
                      <tr key={i}>
                        <td className="small">{s(st.label)}</td>
                        <td className="small mono faint">{st.tool ?? st.path}</td>
                        <td className="small mono">
                          {st.tokensIn + st.tokensOut > 0
                            ? `${num(st.tokensIn, locale)}/${num(st.tokensOut, locale)}`
                            : '0'}
                        </td>
                        <td className="small mono">
                          {qar(st.costUsd, snapshot?.budget.usdToQar, locale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="kv" style={{ marginTop: 8 }}>
                  <span className="k">{s(UI.tokensIn)}</span>
                  <span className="v">{num(open.tokensIn, locale)}</span>
                </div>
                <div className="kv">
                  <span className="k">{s(UI.tokensOut)}</span>
                  <span className="v">{num(open.tokensOut, locale)}</span>
                </div>
                <div className="kv">
                  <span className="k">{s(UI.tokensCached)}</span>
                  <span className="v">{num(open.cachedIn, locale)}</span>
                </div>
                <div className="kv">
                  <span className="k">{s(UI.spentToday)}</span>
                  <span className="v">{qar(open.costUsd, snapshot?.budget.usdToQar, locale)}</span>
                </div>
              </section>

              <div className="row wrap">
                {['queued', 'scheduled', 'running', 'blocked', 'awaiting_approval'].includes(
                  open.status,
                ) ? (
                  <button className="danger" onClick={() => void api.cancelTask(open.id)}>
                    {s(UI.cancel)}
                  </button>
                ) : null}
                <label className="small muted">{s(UI.priority)}</label>
                <select
                  value={open.priority}
                  onChange={(e) =>
                    void api.updateTask(open.id, { priority: Number(e.target.value) as Priority })
                  }
                >
                  {[1, 2, 3, 4, 5].map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <select
                  value={open.employeeId}
                  onChange={(e) => void api.updateTask(open.id, { employeeId: e.target.value })}
                >
                  {(snapshot?.employees ?? []).map((e) => (
                    <option key={e.id} value={e.id}>
                      {s(e.name)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </aside>
        </>
      ) : null}
    </>
  );
}

function TaskRow({ task, onOpen }: { task: Task; onOpen: () => void }): JSX.Element {
  const { s, locale } = useLocale();
  const { snapshot } = useStore();
  const who = EMPLOYEE_BY_ID[task.employeeId];
  return (
    <button className="emp-card" onClick={onOpen}>
      <span
        className="emp-dot"
        style={{
          background:
            task.status === 'failed'
              ? '#e5534b'
              : task.status === 'done'
                ? '#35b98a'
                : task.status === 'awaiting_approval'
                  ? '#f0883e'
                  : '#4f8cff',
        }}
      />
      <span style={{ flex: 1 }}>
        <span className="name">{task.title}</span>
        <span className="role">
          {who ? s(who.name) : task.employeeId} · P{task.priority}
          {task.requiresDesktop ? ` · ${s(UI.queued)}` : ''}
        </span>
        <span className="status">
          {task.qaVerdict && task.qaVerdict !== 'pass' ? (
            <span className={`chip ${task.qaVerdict === 'fail' ? 'bad' : 'warn'}`}>
              {s(task.qaVerdict === 'fail' ? UI.qaFail : UI.qaConcerns)}
            </span>
          ) : null}{' '}
          {s(TASK_STATUS_LABELS[task.status])} · {task.progress}% ·{' '}
          {task.executionPath ? s(pathLabel(task.executionPath)) : '—'} ·{' '}
          {qar(task.costUsd, snapshot?.budget.usdToQar, locale)}
        </span>
      </span>
    </button>
  );
}

function pathLabel(path: NonNullable<Task['executionPath']>) {
  switch (path) {
    case 'rule':
      return UI.pathRule;
    case 'cache':
      return UI.pathCache;
    case 'connector':
      return UI.pathConnector;
    default:
      return UI.pathModel;
  }
}
