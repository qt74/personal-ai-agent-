import type {
  Approval,
  Bilingual,
  DepartmentId,
  ModelTier,
  PermissionLevel,
  ChatMessage,
  ConnectorInfo,
  CostEntry,
  EmployeeSettings,
  Employee,
  EmployeeRuntime,
  Memory,
  OfficeSnapshot,
  OperatingMode,
  Priority,
  ServerEvent,
  SkillCandidate,
  SystemHealth,
  Task,
  BudgetStatus,
} from '@ai-os/shared';

/**
 * API client. The access token is held in localStorage only — it is never put
 * in a URL except on the WebSocket upgrade, where browsers cannot set headers.
 */

const TOKEN_KEY = 'ai-os-token';

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token.trim());
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Only declare a JSON body when one is actually being sent: a DELETE that
  // claims application/json and carries nothing is rejected as a malformed
  // body, which is a confusing 400 for what is a perfectly good request.
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getToken()}`,
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  if (init.body !== undefined && headers['Content-Type'] === undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) detail = body.error;
    } catch {
      /* non-JSON body */
    }
    throw new ApiError(detail, res.status);
  }
  return (await res.json()) as T;
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export interface DeviceSession {
  id: string;
  label: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
  userAgent: string;
  createdIp: string;
}

export const api = {
  health: () => request<{ ok: boolean; simulated: boolean }>('/api/health'),
  snapshot: () => request<OfficeSnapshot>('/api/snapshot'),

  /** Trade the master token for this device's own revocable session. */
  signIn: () => post<{ session: DeviceSession; token: string }>('/api/sessions', {}),
  sessions: () =>
    request<{ sessions: DeviceSession[]; currentId: string | null }>('/api/sessions'),
  revokeSession: (id: string) =>
    request<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' }),
  revokeOtherSessions: () => post<{ revoked: number }>('/api/sessions/revoke-others'),

  employee: (id: string) =>
    request<{
      employee: Employee;
      settings: EmployeeSettings | null;
      runtime: EmployeeRuntime | null;
      tasks: Task[];
      chat: ChatMessage[];
      cost: { costUsd: number; tokensIn: number; tokensOut: number } | null;
    }>(`/api/employees/${id}`),

  createEmployee: (body: {
    name: Bilingual;
    role: Bilingual;
    department: DepartmentId;
    mandate: Bilingual;
    personality: Bilingual;
    skills: string[];
    connectors: string[];
    defaultTier: ModelTier;
    permissionLevel: PermissionLevel;
    maxTokensPerTask: number;
    dailyCostCapUsd: number;
  }) => post<Employee>('/api/employees', body),
  moveEmployee: (id: string, x: number, y: number) =>
    request<Employee>(`/api/employees/${id}/desk`, {
      method: 'PATCH',
      body: JSON.stringify({ x, y }),
    }),
  resetDesks: () => post<{ reset: boolean }>('/api/employees/desks/reset'),
  deleteEmployee: (id: string) =>
    request<{ removed: boolean }>(`/api/employees/${id}`, { method: 'DELETE' }),

  updateSettings: (id: string, patch: Partial<Omit<EmployeeSettings, 'employeeId'>>) =>
    request<EmployeeSettings>(`/api/employees/${id}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  chat: (id: string, text: string) =>
    post<{ sent: ChatMessage; reply: ChatMessage }>(`/api/employees/${id}/chat`, { text }),

  tasks: (q: { status?: string; employeeId?: string; limit?: number } = {}) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined) params.set(k, String(v));
    return request<Task[]>(`/api/tasks?${params.toString()}`);
  },
  createTask: (body: {
    title: string;
    brief?: string;
    employeeId?: string;
    priority?: Priority;
    requiresDesktop?: boolean;
  }) => post<Task>('/api/tasks', body),
  cancelTask: (id: string) => post<Task>(`/api/tasks/${id}/cancel`),
  updateTask: (id: string, patch: { priority?: Priority; employeeId?: string }) =>
    request<Task>(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  approvals: (pendingOnly = false) =>
    request<Approval[]>(`/api/approvals${pendingOnly ? '?pending=1' : ''}`),
  resolveApproval: (id: string, decision: 'approved' | 'rejected', makeStandingRule = false) =>
    post<Approval>(`/api/approvals/${id}`, { decision, makeStandingRule }),

  memories: () => request<{ disabled: boolean; memories: Memory[] }>('/api/memories'),
  resolveMemory: (id: string, status: 'confirmed' | 'rejected' | 'archived') =>
    post<Memory>(`/api/memories/${id}`, { status }),
  editMemory: (id: string, text: string) =>
    request<Memory>(`/api/memories/${id}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
  deleteMemory: (id: string) =>
    request<{ deleted: boolean }>(`/api/memories/${id}`, { method: 'DELETE' }),
  setMemoryDisabled: (disabled: boolean) =>
    post<{ disabled: boolean }>('/api/memories/disable', { disabled }),

  cost: () =>
    request<{
      budget: BudgetStatus;
      byEmployee: Array<{ employeeId: string; costUsd: number; tokensIn: number; tokensOut: number }>;
      recent: CostEntry[];
      cache: { entries: number; hits: number };
    }>('/api/cost'),
  setMode: (mode: OperatingMode) => post<BudgetStatus>('/api/mode', { mode }),

  connectors: () => request<ConnectorInfo[]>('/api/connectors'),
  setConnectorSecret: (id: string, secret: string) =>
    post<ConnectorInfo>(`/api/connectors/${id}/secret`, { secret }),
  setConnectorEnabled: (id: string, enabled: boolean) =>
    post<ConnectorInfo>(`/api/connectors/${id}/enabled`, { enabled }),

  skills: () => request<SkillCandidate[]>('/api/skills'),
  scanSkills: (query?: string) => post<SkillCandidate[]>('/api/skills/scan', { query }),
  proposeSkill: (id: string) => post<SkillCandidate>(`/api/skills/${id}/propose`),
  rejectSkill: (id: string) => post<SkillCandidate>(`/api/skills/${id}/reject`),
  rollbackSkill: (id: string) => post<SkillCandidate>(`/api/skills/${id}/rollback`),

  control: () =>
    request<{
      health: SystemHealth;
      budget: BudgetStatus;
      routines: Array<{
        id: string;
        employeeId: string;
        title: string;
        intervalMins: number;
        enabled: boolean;
        lastRunAt: string | null;
        nextRunAt: string;
      }>;
      audit: Array<{ id: string; actor: string; action: string; target: string | null; at: string }>;
    }>('/api/control'),
  emergencyStop: (stopped: boolean) =>
    post<SystemHealth>('/api/control/emergency-stop', { stopped }),
  lowResource: (on: boolean) => post<SystemHealth>('/api/control/low-resource', { on }),
  tickNow: () => post<{ queued: number }>('/api/control/tick'),
  setRoutineEnabled: (id: string, enabled: boolean) =>
    post<{ ok: boolean }>(`/api/routines/${id}/enabled`, { enabled }),
};

export type ConnectionState = 'connecting' | 'open' | 'closed' | 'unauthorized';

/**
 * Live event stream with backoff reconnect. Everything the office displays
 * arrives here, so no part of the UI polls the backend on a timer.
 */
export function connectEvents(
  onEvent: (event: ServerEvent) => void,
  onState: (state: ConnectionState) => void,
): () => void {
  let socket: WebSocket | null = null;
  let closedByUs = false;
  let attempt = 0;
  let timer: number | undefined;

  const open = (): void => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/ws?token=${encodeURIComponent(getToken())}`;
    onState('connecting');
    socket = new WebSocket(url);

    socket.onopen = () => {
      attempt = 0;
      onState('open');
    };
    socket.onmessage = (ev) => {
      try {
        onEvent(JSON.parse(ev.data as string) as ServerEvent);
      } catch {
        /* ignore malformed frame */
      }
    };
    socket.onclose = (ev) => {
      if (closedByUs) return;
      if (ev.code === 4401) {
        onState('unauthorized');
        return;
      }
      onState('closed');
      attempt += 1;
      const delay = Math.min(15_000, 500 * 2 ** Math.min(attempt, 5));
      timer = window.setTimeout(open, delay);
    };
    socket.onerror = () => socket?.close();
  };

  open();
  return () => {
    closedByUs = true;
    if (timer) window.clearTimeout(timer);
    socket?.close();
  };
}
