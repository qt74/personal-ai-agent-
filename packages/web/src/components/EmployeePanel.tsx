import React, { useCallback, useEffect, useState } from 'react';
import {
  DEPARTMENT_BY_ID,
  EMPLOYEES,
  STATE_LABELS,
  TASK_STATUS_LABELS,
  UI,
} from '@ai-os/shared';
import type {
  ChatMessage,
  Employee,
  EmployeeSettings,
  PermissionLevel,
  Priority,
  Task,
} from '@ai-os/shared';
import { api } from '../api.js';
import { useLocale, useStore } from '../store.js';
import { dateTime, num, qar } from '../format.js';
import { stateColor } from './Character.js';
import { avatarUrl } from '../avatars.js';

const PERMISSIONS: PermissionLevel[] = ['read_only', 'draft', 'act_with_approval', 'autonomous'];
const PERMISSION_LABEL: Record<PermissionLevel, { en: string; ar: string }> = {
  read_only: { en: 'Read only', ar: 'قراءة فقط' },
  draft: { en: 'Draft only', ar: 'مسودات فقط' },
  act_with_approval: { en: 'Act with my approval', ar: 'يتصرف بموافقتي' },
  autonomous: { en: 'Autonomous', ar: 'مستقل' },
};

interface Props {
  employeeId: string;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
}

/**
 * Everything the CEO controls for one employee: what it is doing right now,
 * its real measured usage, its permissions, and direct conversation.
 */
export function EmployeePanel({ employeeId, onClose, onOpenTask }: Props): JSX.Element | null {
  const { snapshot } = useStore();
  const { s, locale } = useLocale();
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskBrief, setTaskBrief] = useState('');
  const [priority, setPriority] = useState<Priority>(3);
  const [error, setError] = useState<string | null>(null);

  const employee: Employee | undefined = snapshot?.employees.find((e) => e.id === employeeId);
  const settings: EmployeeSettings | undefined = snapshot?.settings.find(
    (x) => x.employeeId === employeeId,
  );
  const runtime = snapshot?.runtime.find((x) => x.employeeId === employeeId);
  const portrait = avatarUrl(employeeId);
  const tasks: Task[] = (snapshot?.tasks ?? []).filter((x) => x.employeeId === employeeId);
  const current = tasks.find((x) => x.id === runtime?.currentTaskId) ?? null;

  // Escape closes the drawer, so the office is never one click from reachable.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let live = true;
    void api
      .employee(employeeId)
      .then((d) => {
        if (live) setChat(d.chat);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [employeeId]);

  const patch = useCallback(
    (p: Partial<Omit<EmployeeSettings, 'employeeId'>>) => {
      setError(null);
      void api.updateSettings(employeeId, p).catch((e: Error) => setError(e.message));
    },
    [employeeId],
  );

  const send = async (): Promise<void> => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      const { sent, reply } = await api.chat(employeeId, text);
      setChat((c) => [...c, sent, reply]);
      setDraft('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const assign = async (): Promise<void> => {
    const title = taskTitle.trim();
    if (!title) return;
    setError(null);
    try {
      await api.createTask({ title, brief: taskBrief.trim() || undefined, employeeId, priority });
      setTaskTitle('');
      setTaskBrief('');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!employee || !settings) return null;
  // Built-in staff are defined in code: they can be disabled, never deleted.
  const builtIn = EMPLOYEES.some((e) => e.id === employeeId);
  const dept = DEPARTMENT_BY_ID[employee.department];
  const state = runtime?.state ?? 'offline';

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={s(employee.name)}>
        <header>
          {portrait ? (
            <img className="emp-portrait" src={portrait} alt="" width={44} height={44} />
          ) : (
            <span className="emp-dot" style={{ background: stateColor(state), marginTop: 8 }} />
          )}
          <div style={{ flex: 1 }}>
            <h2>{s(employee.name)}</h2>
            <div className="small muted">
              {s(employee.role)} · {dept ? s(dept.name) : employee.department}
            </div>
            <div className="small" style={{ color: stateColor(state) }}>
              {s(STATE_LABELS[state])}
              {runtime && s(runtime.statusLine) !== s(STATE_LABELS[state])
                ? ` — ${s(runtime.statusLine)}`
                : ''}
            </div>
          </div>
          <button className="ghost" onClick={onClose} aria-label={s(UI.close)}>
            ✕
          </button>
        </header>

        <div className="body">
          {error ? <div className="banner bad">{error}</div> : null}

          {/* current task */}
          <section className="panel">
            <h2>{s(UI.currentTask)}</h2>
            {current ? (
              <>
                <div className="row wrap">
                  <strong>{current.title}</strong>
                  <span className="chip info">{s(TASK_STATUS_LABELS[current.status])}</span>
                  <div className="spacer" />
                  <button className="tiny" onClick={() => onOpenTask(current.id)}>
                    {s(UI.review)}
                  </button>
                  <button className="tiny danger" onClick={() => void api.cancelTask(current.id)}>
                    {s(UI.cancel)}
                  </button>
                </div>
                <div className="bar">
                  <span style={{ width: `${current.progress}%` }} />
                </div>
                <div className="small faint">
                  {s(UI.progress)} {current.progress}%
                  {runtime?.activeTool ? ` · ${s(UI.activeTool)} ${runtime.activeTool}` : ''}
                </div>
              </>
            ) : (
              <p className="muted small">{s(STATE_LABELS[state])}</p>
            )}
            {runtime?.lastError ? <div className="banner bad small">{runtime.lastError}</div> : null}
          </section>

          {/* assign work */}
          <section className="panel">
            <h2>{s(UI.assignTask)}</h2>
            <input
              value={taskTitle}
              placeholder={s(UI.taskTitle)}
              onChange={(e) => setTaskTitle(e.target.value)}
            />
            <textarea
              value={taskBrief}
              placeholder={s(UI.taskBrief)}
              onChange={(e) => setTaskBrief(e.target.value)}
              style={{ marginTop: 8 }}
            />
            <div className="row" style={{ marginTop: 8 }}>
              <label className="small muted">{s(UI.priority)}</label>
              <select
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) as Priority)}
              >
                {[1, 2, 3, 4, 5].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <div className="spacer" />
              <button className="primary" disabled={!taskTitle.trim()} onClick={() => void assign()}>
                {s(UI.assign)}
              </button>
            </div>
          </section>

          {/* controls */}
          <section className="panel">
            <h2>{s(UI.permissions)}</h2>
            <div className="row wrap">
              <button onClick={() => patch({ paused: !settings.paused })}>
                {settings.paused ? s(UI.resume) : s(UI.pause)}
              </button>
              <button
                className={settings.enabled ? 'danger' : ''}
                onClick={() => patch({ enabled: !settings.enabled })}
              >
                {settings.enabled ? s(UI.disable) : s(UI.enable)}
              </button>
              {builtIn ? null : (
                <button
                  className="danger"
                  onClick={() => {
                    if (!window.confirm(s(UI.confirmRetire))) return;
                    void api.deleteEmployee(employeeId).then(onClose).catch((e: Error) => setError(e.message));
                  }}
                >
                  {s(UI.retire)}
                </button>
              )}
            </div>
            {builtIn ? <p className="faint small">{s(UI.retireBuiltIn)}</p> : null}
            <div className="kv" style={{ marginTop: 8 }}>
              <span className="k">{s(UI.permissions)}</span>
              <span className="v">
                <select
                  value={settings.permissionLevel}
                  onChange={(e) => patch({ permissionLevel: e.target.value as PermissionLevel })}
                >
                  {PERMISSIONS.map((p) => (
                    <option key={p} value={p}>
                      {s(PERMISSION_LABEL[p])}
                    </option>
                  ))}
                </select>
              </span>
            </div>
            <div className="kv">
              <span className="k">Max tokens / task</span>
              <span className="v">
                <input
                  type="number"
                  min={500}
                  step={500}
                  value={settings.maxTokensPerTask}
                  style={{ width: 110 }}
                  onChange={(e) => patch({ maxTokensPerTask: Number(e.target.value) })}
                />
              </span>
            </div>
            <div className="kv">
              <span className="k">{s(UI.dailyLimit)} (USD)</span>
              <span className="v">
                <input
                  type="number"
                  min={0}
                  step={0.05}
                  value={settings.dailyCostCapUsd}
                  style={{ width: 110 }}
                  onChange={(e) => patch({ dailyCostCapUsd: Number(e.target.value) })}
                />
              </span>
            </div>

            <h2 style={{ marginTop: 14 }}>{s(UI.tools)}</h2>
            {employee.connectors.length === 0 ? (
              <p className="muted small">—</p>
            ) : (
              <div className="row wrap">
                {employee.connectors.map((cid) => {
                  const granted = settings.grantedConnectors.includes(cid);
                  const info = snapshot?.connectors.find((c) => c.id === cid);
                  return (
                    <button
                      key={cid}
                      className={`tiny ${granted ? '' : 'ghost'}`}
                      title={info ? s(info.setupNote) : cid}
                      onClick={() =>
                        patch({
                          grantedConnectors: granted
                            ? settings.grantedConnectors.filter((x) => x !== cid)
                            : [...settings.grantedConnectors, cid],
                        })
                      }
                    >
                      {granted ? '● ' : '○ '}
                      {info ? s(info.name) : cid}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* measured performance */}
          <section className="panel">
            <h2>
              {s(UI.stats)}
              <span className="hint">{s(UI.measured)}</span>
            </h2>
            <div className="grid cols3">
              <div className="stat">
                <div className="label">{s(UI.completed)}</div>
                <div className="value">{num(runtime?.tasksCompleted ?? 0, locale)}</div>
              </div>
              <div className="stat">
                <div className="label">{s(UI.failed)}</div>
                <div className="value">{num(runtime?.tasksFailed ?? 0, locale)}</div>
              </div>
              <div className="stat">
                <div className="label">{s(UI.spentToday)}</div>
                <div className="value">
                  {qar(runtime?.costUsd ?? 0, snapshot?.budget.usdToQar, locale)}
                </div>
              </div>
            </div>
            <div className="kv" style={{ marginTop: 8 }}>
              <span className="k">{s(UI.tokensIn)}</span>
              <span className="v">{num(runtime?.tokensIn ?? 0, locale)}</span>
            </div>
            <div className="kv">
              <span className="k">{s(UI.tokensOut)}</span>
              <span className="v">{num(runtime?.tokensOut ?? 0, locale)}</span>
            </div>
          </section>

          {/* mandate and style */}
          <section className="panel">
            <h2>{s(UI.mandate)}</h2>
            <p className="small">{s(employee.mandate)}</p>
            <h2 style={{ marginTop: 12 }}>{s(UI.personality)}</h2>
            <p className="small muted">{s(employee.personality)}</p>
          </section>

          {/* recent work */}
          <section className="panel">
            <h2>{s(UI.history)}</h2>
            {tasks.length === 0 ? (
              <p className="muted small">—</p>
            ) : (
              <table>
                <tbody>
                  {tasks.slice(0, 12).map((tk) => (
                    <tr key={tk.id}>
                      <td>
                        <button className="ghost tiny" onClick={() => onOpenTask(tk.id)}>
                          {tk.title}
                        </button>
                      </td>
                      <td className="small faint">{s(TASK_STATUS_LABELS[tk.status])}</td>
                      <td className="small mono faint">
                        {tk.executionPath ?? '—'}
                      </td>
                      <td className="small mono">
                        {qar(tk.costUsd, snapshot?.budget.usdToQar, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* chat */}
          <section className="panel">
            <h2>{s(UI.chat)}</h2>
            <div className="chat-log">
              {chat.map((m) => (
                <div key={m.id} className={`bubble ${m.role === 'ceo' ? 'ceo' : 'employee'}`}>
                  <div>{m.text}</div>
                  <div className="faint small mono">
                    {dateTime(m.at, snapshot?.timezone ?? 'Asia/Qatar', locale)}
                    {m.path ? ` · ${m.path}` : ''}
                    {m.costUsd > 0 ? ` · ${qar(m.costUsd, snapshot?.budget.usdToQar, locale)}` : ''}
                  </div>
                </div>
              ))}
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <input
                value={draft}
                placeholder={s(UI.chat)}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) void send();
                }}
              />
              <button className="primary" disabled={sending || !draft.trim()} onClick={() => void send()}>
                {s(UI.send)}
              </button>
            </div>
          </section>
        </div>
      </aside>
    </>
  );
}
