/**
 * Core domain types shared by the cloud backend, the desktop shell and the
 * mobile PWA. Everything that crosses the HTTP/WebSocket boundary lives here.
 */

export type Locale = 'en' | 'ar';

/** Arabic variant. `ar-QA` prefers Qatari phrasing where a string provides it. */
export type ArabicVariant = 'ar' | 'ar-QA';

export type DepartmentId =
  | 'ceo-office'
  | 'executive'
  | 'assistant'
  | 'academic'
  | 'business'
  | 'research'
  | 'technology'
  | 'creative'
  | 'finance'
  | 'operations'
  | 'security'
  | 'innovation'
  | 'meeting'
  | 'mission-control';

/**
 * Real system states. The office animation is driven directly from these —
 * a character only types when a task is actually executing.
 */
export type EmployeeState =
  | 'offline'
  | 'disabled'
  | 'paused'
  | 'idle'
  | 'scheduled'
  | 'working'
  | 'researching'
  | 'designing'
  | 'analyzing'
  | 'collaborating'
  | 'awaiting_approval'
  | 'completed'
  | 'error';

export type TaskStatus =
  | 'queued'
  | 'scheduled'
  | 'running'
  | 'awaiting_approval'
  | 'blocked'
  | 'done'
  | 'failed'
  | 'cancelled';

/** 1 = drop everything, 5 = whenever there is slack. */
export type Priority = 1 | 2 | 3 | 4 | 5;

/** How a unit of work was executed. `rule` and `cache` consume no tokens. */
export type ExecutionPath = 'rule' | 'cache' | 'model' | 'connector';

/** Model tiers, cheapest first. */
export type ModelTier = 'nano' | 'standard' | 'deep';

/**
 * Operating mode. ECO is the default: it caps escalation at the cheapest tier
 * that can do the job and refuses to spend on work rules can already handle.
 */
export type OperatingMode = 'eco' | 'balanced' | 'performance' | 'max_quality';

/** What an employee is allowed to do without asking. */
export type PermissionLevel = 'read_only' | 'draft' | 'act_with_approval' | 'autonomous';

export interface Bilingual {
  en: string;
  ar: string;
  /** Optional Qatari Arabic phrasing; falls back to `ar`. */
  arQA?: string;
}

// ---------------------------------------------------------------------------
// Office / employees
// ---------------------------------------------------------------------------

export interface Department {
  id: DepartmentId;
  name: Bilingual;
  /** Room rectangle in office SVG units. */
  room: { x: number; y: number; w: number; h: number };
  accent: string;
  /** Rooms with no permanent staff (meeting room, mission control). */
  shared?: boolean;
}

export interface Employee {
  id: string;
  name: Bilingual;
  role: Bilingual;
  department: DepartmentId;
  /** Workstation position in office SVG units. */
  desk: { x: number; y: number };
  facing: 'left' | 'right';
  avatar: { skin: string; hair: string; outfit: string; accent: string };
  /** Floor for this employee's own work; the router may still go cheaper. */
  defaultTier: ModelTier;
  /** Connector ids this employee may touch at all. */
  connectors: string[];
  /** Keywords used by the zero-token router to assign unrouted work. */
  skills: string[];
  mandate: Bilingual;
  /** How this employee writes and talks to the CEO. */
  personality: Bilingual;
  permissionLevel: PermissionLevel;
  /** Hard ceiling on tokens this employee may spend on one task. */
  maxTokensPerTask: number;
  /** Hard ceiling on USD this employee may spend per day. */
  dailyCostCapUsd: number;
}

/** Live, mutable per-employee settings the CEO controls. */
export interface EmployeeSettings {
  employeeId: string;
  enabled: boolean;
  paused: boolean;
  permissionLevel: PermissionLevel;
  maxTokensPerTask: number;
  dailyCostCapUsd: number;
  /** Connector ids actually granted, a subset of the employee's allow-list. */
  grantedConnectors: string[];
}

export interface EmployeeRuntime {
  employeeId: string;
  state: EmployeeState;
  currentTaskId: string | null;
  /** 0-100 for the running task, or null when nothing is running. */
  progress: number | null;
  statusLine: Bilingual;
  /** Tool currently in use, e.g. `gmail.list_unread`. */
  activeTool: string | null;
  position: { x: number; y: number };
  tasksCompleted: number;
  tasksFailed: number;
  /** Lifetime measured usage for this employee. */
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  lastActiveAt: string | null;
  lastError: string | null;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export interface TaskStep {
  at: string;
  label: Bilingual;
  path: ExecutionPath | 'system';
  /** Tool invoked for this step, when one was. */
  tool: string | null;
  tokensIn: number;
  tokensOut: number;
  cachedIn: number;
  costUsd: number;
  model: string | null;
}

export interface Task {
  id: string;
  title: string;
  brief: string;
  employeeId: string;
  department: DepartmentId;
  status: TaskStatus;
  priority: Priority;
  progress: number;
  input: Record<string, unknown>;
  /** Markdown result the CEO reviews. */
  output: string | null;
  /** Sources the result actually relied on. */
  sources: string[];
  steps: TaskStep[];
  tokensIn: number;
  tokensOut: number;
  cachedIn: number;
  costUsd: number;
  executionPath: ExecutionPath | null;
  error: string | null;
  approvalId: string | null;
  /** QA verdict, when the Quality Assurance Manager reviewed the deliverable. */
  qaVerdict: 'pass' | 'concerns' | 'fail' | null;
  /** One finding per entry, so the review reads in either language. */
  qaNotes: Bilingual[];
  origin: 'ceo' | 'schedule' | 'delegation' | 'event';
  /** Set for work that must wait for the desktop host to reconnect. */
  requiresDesktop: boolean;
  runAfter: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface CreateTaskInput {
  title: string;
  brief?: string;
  employeeId?: string;
  priority?: Priority;
  input?: Record<string, unknown>;
  origin?: Task['origin'];
  requiresDesktop?: boolean;
  runAfter?: string | null;
}

// ---------------------------------------------------------------------------
// Activity stream
// ---------------------------------------------------------------------------

export type ActivityKind =
  | 'task.created'
  | 'task.started'
  | 'task.progress'
  | 'task.step'
  | 'task.done'
  | 'task.failed'
  | 'task.blocked'
  | 'task.cancelled'
  | 'employee.state'
  | 'approval.requested'
  | 'approval.resolved'
  | 'memory.proposed'
  | 'memory.confirmed'
  | 'message'
  | 'cost'
  | 'skill.discovered'
  | 'security'
  | 'system';

export interface Activity {
  id: string;
  kind: ActivityKind;
  employeeId: string | null;
  taskId: string | null;
  text: Bilingual;
  path: ExecutionPath | 'system';
  costUsd: number;
  at: string;
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export interface ChatMessage {
  id: string;
  employeeId: string;
  role: 'ceo' | 'employee';
  text: string;
  path: ExecutionPath | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  at: string;
}

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

export type MemoryKind =
  | 'preference'
  | 'habit'
  | 'priority'
  | 'decision_style'
  | 'fact'
  | 'rule'
  | 'project';

/** Proposed memories are never used in a prompt. Only confirmed ones are. */
export type MemoryStatus = 'proposed' | 'confirmed' | 'rejected' | 'archived';

export interface Memory {
  id: string;
  kind: MemoryKind;
  text: string;
  scope: DepartmentId | '*';
  status: MemoryStatus;
  evidence: number;
  confidence: number;
  sourceTaskId: string | null;
  /** Null means keep indefinitely; otherwise an ISO expiry. */
  expiresAt: string | null;
  createdAt: string;
  confirmedAt: string | null;
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------

export type ApprovalRisk = 'low' | 'medium' | 'high';

export interface Approval {
  id: string;
  employeeId: string;
  taskId: string | null;
  action: string;
  summary: Bilingual;
  details: Record<string, unknown>;
  risk: ApprovalRisk;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  offerStandingRule: boolean;
  /** Estimated external cost of going ahead, when it is not free. */
  estimatedCostUsd: number;
  expiresAt: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

// ---------------------------------------------------------------------------
// Cost / budget
// ---------------------------------------------------------------------------

export interface ModelSpec {
  id: string;
  tier: ModelTier;
  label: string;
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  cacheWritePerMTok: number;
  contextTokens: number;
}

export type CostKind = 'model' | 'external_credits' | 'infrastructure';

export interface CostEntry {
  id: string;
  kind: CostKind;
  taskId: string | null;
  employeeId: string | null;
  /** Model id, or the external service name for credit spend. */
  source: string;
  tokensIn: number;
  tokensOut: number;
  cachedIn: number;
  costUsd: number;
  at: string;
}

/**
 * Every field here is measured from the ledger, not estimated — except
 * `estimatedAvoidedUsd`, which is explicitly an estimate and carries the
 * assumption used to produce it.
 */
export interface BudgetStatus {
  mode: OperatingMode;
  currency: 'QAR';
  usdToQar: number;
  dailyLimitUsd: number;
  monthlyLimitUsd: number;
  maxCostPerTaskUsd: number;
  spentTodayUsd: number;
  spentMonthUsd: number;
  modelSpendTodayUsd: number;
  externalSpendTodayUsd: number;
  infraSpendMonthUsd: number;
  tokensInToday: number;
  tokensOutToday: number;
  cachedInToday: number;
  /** Count of operations completed with no model call. A measured fact. */
  zeroTokenOps: number;
  /** Count of operations that did call a model. A measured fact. */
  modelOps: number;
  /** Cache hits served instead of a model call. A measured fact. */
  cacheHits: number;
  /** An ESTIMATE. See `avoidedBasis` for exactly how it was derived. */
  estimatedAvoidedUsd: number;
  avoidedBasis: Bilingual;
  throttled: boolean;
  throttleReason: Bilingual | null;
}

// ---------------------------------------------------------------------------
// Connectors / skills
// ---------------------------------------------------------------------------

export type ConnectorStatus =
  | 'not_configured'
  | 'mock'
  | 'connected'
  | 'needs_auth'
  | 'error'
  | 'disabled';

export interface ConnectorCapability {
  id: string;
  name: Bilingual;
  /** True when this capability needs no model call. */
  tokenFree: boolean;
  /** Writes need approval unless a confirmed standing rule allows them. */
  mutating: boolean;
  /** Set when the capability spends external credits or money. */
  costsCredits?: boolean;
}

export interface ConnectorInfo {
  id: string;
  name: Bilingual;
  kind: 'email' | 'calendar' | 'code' | 'media' | 'build' | 'mcp' | 'storage' | 'automation' | 'research';
  status: ConnectorStatus;
  scopes: string[];
  capabilities: ConnectorCapability[];
  setupNote: Bilingual;
  /** Last call outcome, so integration health is visible rather than guessed. */
  health: { lastCallAt: string | null; lastError: string | null; calls: number; failures: number };
}

export interface SkillCandidate {
  id: string;
  name: string;
  repo: string;
  url: string;
  summary: Bilingual;
  /** 0-100 fit for this CEO's actual workload. */
  score: number;
  /** Per-criterion scoring, so the number is explainable. */
  scorecard: Array<{ criterion: Bilingual; verdict: Bilingual; weight: number; points: number }>;
  requestedPermissions: string[];
  license: string | null;
  risk: ApprovalRisk;
  status: 'discovered' | 'reviewing' | 'pending_approval' | 'installed' | 'rejected' | 'rolled_back';
  /** Findings from the pre-install inspection. */
  findings: Bilingual[];
  installedVersion: string | null;
  discoveredAt: string;
}

// ---------------------------------------------------------------------------
// System health
// ---------------------------------------------------------------------------

export interface SystemHealth {
  /** Cloud backend uptime in seconds. */
  uptimeSeconds: number;
  /** Whether the desktop host is currently connected to the cloud. */
  desktopConnected: boolean;
  desktopLastSeenAt: string | null;
  /** Tasks parked until the desktop reconnects. */
  desktopQueueDepth: number;
  queueDepth: number;
  workerRunning: boolean;
  /** Set when the CEO has hit the emergency stop. */
  emergencyStopped: boolean;
  schedulerTicks: number;
  dbSizeBytes: number;
  /** Set when no model key is configured: rules still run, models do not. */
  simulated: boolean;
  lowResourceMode: boolean;
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export interface OfficeSnapshot {
  ceoName: string;
  timezone: string;
  locale: Locale;
  departments: Department[];
  employees: Employee[];
  settings: EmployeeSettings[];
  runtime: EmployeeRuntime[];
  tasks: Task[];
  activity: Activity[];
  approvals: Approval[];
  memories: Memory[];
  budget: BudgetStatus;
  connectors: ConnectorInfo[];
  skills: SkillCandidate[];
  health: SystemHealth;
  serverTime: string;
}

/** Messages pushed to every connected client. */
export type ServerEvent =
  | { type: 'snapshot'; data: OfficeSnapshot }
  | { type: 'activity'; data: Activity }
  | { type: 'task'; data: Task }
  | { type: 'runtime'; data: EmployeeRuntime }
  | { type: 'settings'; data: EmployeeSettings }
  | { type: 'approval'; data: Approval }
  | { type: 'memory'; data: Memory }
  | { type: 'budget'; data: BudgetStatus }
  | { type: 'chat'; data: ChatMessage }
  | { type: 'skill'; data: SkillCandidate }
  | { type: 'connector'; data: ConnectorInfo }
  | { type: 'health'; data: SystemHealth };
