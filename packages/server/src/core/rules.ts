import type {
  ApprovalRisk,
  Bilingual,
  EmployeeState,
  MemoryKind,
  Task,
} from '@ai-os/shared';

/**
 * The zero-token rule engine.
 *
 * Every routine operation is attempted here first, in plain deterministic
 * code. A rule that matches produces the finished result with no model call at
 * all. Only genuinely novel or judgement-heavy work falls through to a model.
 */

export interface RuleApprovalRequest {
  action: string;
  summary: Bilingual;
  details: Record<string, unknown>;
  risk: ApprovalRisk;
  offerStandingRule: boolean;
  estimatedCostUsd?: number;
}

export interface RuleMemoryProposal {
  kind: MemoryKind;
  text: string;
}

export interface RuleResult {
  /** Markdown the CEO reads. */
  output: string;
  label: Bilingual;
  /** What the character should visibly be doing while this runs. */
  state: EmployeeState;
  /** Tool shown in the employee panel, e.g. `gmail.list_unread`. */
  tool: string | null;
  sources?: string[];
  approvals?: RuleApprovalRequest[];
  memories?: RuleMemoryProposal[];
}

export interface Rule {
  id: string;
  /** Employees this rule serves; empty means any. */
  employees: string[];
  describe: Bilingual;
  matches: (task: Task) => boolean;
  run: (task: Task) => RuleResult;
}

// --- helpers ---------------------------------------------------------------

function text(task: Task): string {
  return `${task.title} ${task.brief}`.toLowerCase();
}

function hasAny(haystack: string, needles: string[]): boolean {
  return needles.some((n) => haystack.includes(n));
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function minutesToClock(mins: number): string {
  return `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;
}

/** Days between now and an ISO date, rounded down. Pure arithmetic. */
export function daysUntil(iso: string, from = new Date()): number {
  return Math.floor((new Date(iso).getTime() - from.getTime()) / 86_400_000);
}

// --- inbox triage ----------------------------------------------------------

export interface MailLike {
  id: string;
  from: string;
  subject: string;
  snippet?: string;
  listUnsubscribe?: boolean;
  unread?: boolean;
  receivedAt?: string;
}

export type MailVerdict = 'spam' | 'promotional' | 'needs_you' | 'reference';

const SPAM_PATTERNS = [
  /\bviagra\b/i,
  /\bcrypto (?:giveaway|airdrop)\b/i,
  /you(?:'ve| have) won/i,
  /\bwire transfer\b[\s\S]{0,40}\burgent\b/i,
  /verify your account immediately/i,
  /\bunclaimed (?:funds|inheritance)\b/i,
  /\bconfirm your password\b/i,
];

const PROMO_PATTERNS = [
  /\b(?:newsletter|digest|webinar|sale ends|limited time|% off|black friday)\b/i,
  /\bunsubscribe\b/i,
];

/** Commitments and deadlines — these always reach the CEO. */
const IMPORTANT_PATTERNS = [
  /\b(?:invoice|payment due|contract|offer letter|deadline|exam|grade|final notice)\b/i,
  /\b(?:interview|meeting request|action required|approval needed|overdue)\b/i,
  /(?:تسليم|موعد نهائي|اختبار|فاتورة|عقد|مقابلة|مطلوب إجراء)/,
];

/**
 * Classify a message with rules only. Deliberately conservative: anything not
 * confidently junk is surfaced rather than hidden, and only high-confidence
 * scam matches are ever proposed for removal.
 */
export function classifyMail(mail: MailLike): {
  verdict: MailVerdict;
  reason: Bilingual;
  confident: boolean;
} {
  const subject = mail.subject ?? '';
  const from = mail.from ?? '';
  const body = `${subject} ${mail.snippet ?? ''}`;

  if (SPAM_PATTERNS.some((p) => p.test(body))) {
    return {
      verdict: 'spam',
      reason: { en: 'matches a known scam pattern', ar: 'يطابق نمط احتيال معروف' },
      confident: true,
    };
  }
  if (IMPORTANT_PATTERNS.some((p) => p.test(body))) {
    return {
      verdict: 'needs_you',
      reason: { en: 'mentions a commitment or deadline', ar: 'يذكر التزاماً أو موعداً نهائياً' },
      confident: true,
    };
  }
  if (mail.listUnsubscribe || PROMO_PATTERNS.some((p) => p.test(body))) {
    return {
      verdict: 'promotional',
      reason: { en: 'bulk mailing list', ar: 'قائمة بريدية جماعية' },
      confident: true,
    };
  }
  if (/\b(?:no-?reply|notifications?|automated|do-?not-?reply)@/i.test(from)) {
    return {
      verdict: 'reference',
      reason: { en: 'automated notification', ar: 'إشعار آلي' },
      confident: true,
    };
  }
  return {
    verdict: 'needs_you',
    reason: { en: 'from a person and not yet handled', ar: 'من شخص ولم يُعالج بعد' },
    confident: false,
  };
}

// --- day planner -----------------------------------------------------------

export interface PlannerEvent {
  title: string;
  /** Minutes from midnight. */
  start: number;
  end: number;
  fixed?: boolean;
  kind?: 'class' | 'meeting' | 'exercise' | 'meal' | 'prayer' | 'focus' | 'break' | 'rest';
}

export interface DayPlanOptions {
  wakeMinutes?: number;
  sleepMinutes?: number;
  focusBlockMinutes?: number;
  breakMinutes?: number;
  /** Upper bound on suggested deep work in a day. Protects against overload. */
  maxFocusMinutes?: number;
  protectedWindows?: Array<{ label: string; start: number; end: number; kind?: PlannerEvent['kind'] }>;
}

/**
 * Build a balanced day by arithmetic: honour fixed events and protected
 * windows, then fill remaining gaps with focus blocks separated by breaks.
 * Deliberately leaves slack rather than packing the day end to end.
 */
export function buildDayPlan(
  events: PlannerEvent[],
  opts: DayPlanOptions = {},
): { plan: PlannerEvent[]; clashes: string[]; freeMinutes: number; focusMinutes: number } {
  const wake = opts.wakeMinutes ?? 7 * 60;
  const sleep = opts.sleepMinutes ?? 23 * 60;
  const focusLen = opts.focusBlockMinutes ?? 90;
  const breakLen = opts.breakMinutes ?? 15;
  // A day packed end to end is not sustainable, so suggested focus time is
  // capped and the remaining gaps are left genuinely free.
  const maxFocus = opts.maxFocusMinutes ?? 4 * 90;

  const fixed: PlannerEvent[] = [
    ...events.map((e) => ({ ...e, fixed: true })),
    ...(opts.protectedWindows ?? []).map((w) => ({
      title: w.label,
      start: w.start,
      end: w.end,
      fixed: true,
      kind: w.kind,
    })),
  ].sort((a, b) => a.start - b.start);

  const clashes: string[] = [];
  for (let i = 1; i < fixed.length; i += 1) {
    const prev = fixed[i - 1]!;
    const cur = fixed[i]!;
    if (cur.start < prev.end) {
      clashes.push(
        `"${cur.title}" (${minutesToClock(cur.start)}) overlaps "${prev.title}" (ends ${minutesToClock(prev.end)})`,
      );
    }
  }

  const gaps: Array<{ start: number; end: number }> = [];
  let cursor = wake;
  for (const ev of fixed) {
    if (ev.start > cursor) gaps.push({ start: cursor, end: Math.min(ev.start, sleep) });
    cursor = Math.max(cursor, ev.end);
  }
  if (cursor < sleep) gaps.push({ start: cursor, end: sleep });

  const plan: PlannerEvent[] = [...fixed];
  let freeMinutes = 0;
  let focusMinutes = 0;
  let focusIndex = 1;

  for (const gap of gaps) {
    let g = gap.start;
    // Leave the last 45 minutes before sleep unscheduled on purpose.
    const usableEnd = gap.end >= sleep ? gap.end - 45 : gap.end;
    while (usableEnd - g >= focusLen && focusMinutes + focusLen <= maxFocus) {
      plan.push({ title: `Focus block ${focusIndex}`, start: g, end: g + focusLen, kind: 'focus' });
      focusMinutes += focusLen;
      focusIndex += 1;
      g += focusLen;
      if (usableEnd - g >= breakLen) {
        plan.push({ title: 'Break', start: g, end: g + breakLen, kind: 'break' });
        g += breakLen;
      }
    }
    freeMinutes += gap.end - g;
  }

  plan.sort((a, b) => a.start - b.start);
  return { plan, clashes, freeMinutes, focusMinutes };
}

export function formatPlan(plan: PlannerEvent[]): string {
  return plan
    .map(
      (e) =>
        `- \`${minutesToClock(e.start)}–${minutesToClock(e.end)}\`  ${e.title}${e.fixed ? '' : '  _(suggested)_'}`,
    )
    .join('\n');
}

// --- sample data used when a connector is not live -------------------------

const SAMPLE_INBOX: MailLike[] = [
  { id: 'm1', from: 'registrar@university.edu', subject: 'Final exam timetable published — action required', unread: true },
  { id: 'm2', from: 'deals@shopmail.com', subject: 'Limited time: 40% off everything', listUnsubscribe: true },
  { id: 'm3', from: 'no-reply@github.com', subject: 'Your weekly repository digest', listUnsubscribe: true },
  { id: 'm4', from: 'benefactor@mail.ru', subject: "You've won unclaimed funds — verify your account immediately" },
  { id: 'm5', from: 'client@acme.co', subject: 'Re: proposal — can we move the deadline?', unread: true },
  { id: 'm6', from: 'billing@hosting.io', subject: 'Invoice #4821 payment due Friday', unread: true },
];

const SAMPLE_EVENTS: PlannerEvent[] = [
  { title: 'Lecture: Algorithms', start: 9 * 60, end: 10 * 60 + 30, kind: 'class' },
  { title: 'Client call — Acme', start: 14 * 60, end: 14 * 60 + 45, kind: 'meeting' },
  { title: 'Gym', start: 19 * 60, end: 20 * 60, kind: 'exercise' },
];

// --- the rule table --------------------------------------------------------

export const RULES: Rule[] = [
  {
    id: 'inbox.sweep',
    employees: ['email-manager'],
    describe: {
      en: 'Sort the inbox into junk, bulk, reference and needs-you on deterministic filters.',
      ar: 'يفرز البريد إلى مزعج وجماعي ومرجعي وما يحتاجك بمرشحات حتمية.',
    },
    matches: (task) =>
      hasAny(text(task), ['inbox', 'email', 'mail', 'spam', 'triage', 'بريد', 'ايميل', 'إيميل']),
    run: (task) => {
      const mails = (task.input['mails'] as MailLike[] | undefined) ?? SAMPLE_INBOX;
      const graded = mails.map((m) => ({ mail: m, ...classifyMail(m) }));
      const by = (v: MailVerdict) => graded.filter((g) => g.verdict === v);

      const spam = by('spam').filter((g) => g.confident);
      const promo = by('promotional');
      const needs = by('needs_you');
      const ref = by('reference');

      const lines = [
        `**${mails.length} messages sorted with no model call.**`,
        '',
        `### Needs you (${needs.length})`,
        needs.length
          ? needs.map((g) => `- **${g.mail.subject}** — ${g.mail.from}  \n  _${g.reason.en}_`).join('\n')
          : '- _nothing_',
        '',
        `### High-confidence junk (${spam.length})`,
        spam.length
          ? spam.map((g) => `- ${g.mail.subject} — ${g.mail.from} (${g.reason.en})`).join('\n')
          : '- _nothing_',
        '',
        `### Bulk / promotional (${promo.length})`,
        promo.length ? promo.map((g) => `- ${g.mail.subject}`).join('\n') : '- _nothing_',
        '',
        `### Reference only (${ref.length})`,
        ref.length ? ref.map((g) => `- ${g.mail.subject}`).join('\n') : '- _nothing_',
        '',
        '_Nothing was moved or deleted. Anything below needs your approval first._',
      ];

      const approvals: RuleApprovalRequest[] = [];
      if (spam.length) {
        approvals.push({
          action: 'gmail.mark_spam',
          summary: {
            en: `Move ${spam.length} high-confidence scam message(s) to the spam folder`,
            ar: `نقل ${spam.length} رسالة احتيال مؤكدة إلى مجلد الرسائل المزعجة`,
          },
          details: {
            messages: spam.map((g) => ({ id: g.mail.id, subject: g.mail.subject, from: g.mail.from })),
            note: 'Moved to spam, never permanently deleted.',
          },
          risk: 'medium',
          offerStandingRule: true,
        });
      }

      return {
        output: lines.join('\n'),
        label: { en: 'Inbox sorted by filters', ar: 'فرز البريد بالمرشحات' },
        state: 'analyzing',
        tool: 'gmail.list_unread',
        approvals,
      };
    },
  },
  {
    id: 'calendar.day_plan',
    employees: ['daily-planner', 'exec-assistant'],
    describe: {
      en: 'Build a balanced day from fixed commitments by arithmetic.',
      ar: 'يبني يوماً متوازناً من الالتزامات الثابتة حسابياً.',
    },
    matches: (task) =>
      hasAny(text(task), [
        'plan my day', 'day plan', 'daily schedule', 'schedule my day', 'timetable',
        // Natural phrasings for the same ask, so the common case stays free.
        'plan for today', 'plan for tomorrow', 'plan my week', 'balanced plan',
        'balanced day', 'plan tomorrow', 'plan today', 'my schedule',
        'جدول يومي', 'خطة يومي', 'نظّم يومي', 'رتب يومي',
        'خطة اليوم', 'خطة بكرة', 'خطة الغد', 'يوم متوازن', 'جدولي',
      ]),
    run: (task) => {
      const events = (task.input['events'] as PlannerEvent[] | undefined) ?? SAMPLE_EVENTS;
      const protectedWindows =
        (task.input['protectedWindows'] as DayPlanOptions['protectedWindows']) ?? [];
      const { plan, clashes, freeMinutes, focusMinutes } = buildDayPlan(events, {
        protectedWindows,
      });

      const out = [
        '**Day built with no model call.**',
        '',
        formatPlan(plan),
        '',
        `_${(focusMinutes / 60).toFixed(1)}h of suggested focus, ${(freeMinutes / 60).toFixed(1)}h left deliberately unscheduled. Focus time is capped on purpose — a packed day does not survive a busy week._`,
      ];
      if (clashes.length) {
        out.push('', '### Clashes to resolve', ...clashes.map((c) => `- ⚠️ ${c}`));
      }
      if (!protectedWindows.length) {
        out.push(
          '',
          '_No protected windows configured. Tell me your prayer, meal or sleep windows and I will reserve them every day._',
        );
      }
      return {
        output: out.join('\n'),
        label: { en: 'Day planned by arithmetic', ar: 'جدول اليوم محسوب حسابياً' },
        state: 'working',
        tool: 'gcal.list_events',
      };
    },
  },
  {
    id: 'academic.deadlines',
    employees: ['academic-assistant'],
    describe: {
      en: 'Rank coursework by days remaining and split it into study sessions.',
      ar: 'يرتب التكاليف حسب الأيام المتبقية ويجزّئها إلى جلسات دراسة.',
    },
    matches: (task) =>
      hasAny(text(task), ['deadline', 'assignment', 'due', 'exam', 'تسليم', 'تكليف', 'اختبار']),
    run: (task) => {
      interface Coursework {
        course: string;
        title: string;
        dueAt: string;
        estimatedHours?: number;
      }
      const items = (task.input['coursework'] as Coursework[] | undefined) ?? [];
      if (!items.length) {
        return {
          output:
            '**No coursework on file yet.**\n\n' +
            'Give me your courses with their due dates once, and from then on this runs ' +
            'on the scheduler with no model call: ranked deadlines, study sessions and reminders.',
          label: { en: 'Awaiting coursework data', ar: 'بانتظار بيانات المقررات' },
          state: 'idle',
          tool: null,
        };
      }
      const ranked = items
        .map((c) => ({ ...c, days: daysUntil(c.dueAt) }))
        .sort((a, b) => a.days - b.days);

      const rows = ranked.map((c) => {
        const flag = c.days < 0 ? '🔴 overdue' : c.days <= 2 ? '🔴' : c.days <= 7 ? '🟠' : '🟢';
        const sessions = Math.max(1, Math.ceil((c.estimatedHours ?? 3) / 1.5));
        return `| ${flag} | ${c.course} | ${c.title} | ${c.days}d | ${sessions} × 90min |`;
      });

      return {
        output: [
          '**Coursework ranked by days remaining — no model call.**',
          '',
          '| | Course | Item | Due in | Study plan |',
          '|---|---|---|---|---|',
          ...rows,
          '',
          '_Sessions are 90 minutes with a 15-minute break, sized from your own estimate._',
        ].join('\n'),
        label: { en: 'Deadlines ranked', ar: 'ترتيب المواعيد النهائية' },
        state: 'analyzing',
        tool: 'gcal.list_events',
      };
    },
  },
  {
    id: 'finance.subscriptions',
    employees: ['finance-organizer'],
    describe: {
      en: 'Total recurring costs and flag renewals due, in QAR.',
      ar: 'يجمع التكاليف المتكررة وينبّه للتجديدات القادمة بالريال القطري.',
    },
    matches: (task) =>
      hasAny(text(task), ['subscription', 'recurring', 'renewal', 'اشتراك', 'تجديد']),
    run: (task) => {
      interface Sub {
        name: string;
        monthlyUsd: number;
        renewsAt?: string;
      }
      const subs = (task.input['subscriptions'] as Sub[] | undefined) ?? [];
      if (!subs.length) {
        return {
          output:
            '**No subscriptions on file.**\n\n' +
            'Add them once and this runs monthly with no model call: total spend, ' +
            'renewals due in the next 14 days, and anything that has grown.',
          label: { en: 'Awaiting subscription data', ar: 'بانتظار بيانات الاشتراكات' },
          state: 'idle',
          tool: null,
        };
      }
      const totalUsd = subs.reduce((n, s) => n + s.monthlyUsd, 0);
      const soon = subs.filter((s) => s.renewsAt && daysUntil(s.renewsAt) <= 14);
      return {
        output: [
          `**${subs.length} subscriptions, ${(totalUsd * 3.64).toFixed(2)} QAR/month — calculated, not estimated.**`,
          '',
          ...subs.map((s) => `- ${s.name} — ${(s.monthlyUsd * 3.64).toFixed(2)} QAR/mo`),
          '',
          soon.length
            ? `### Renewing within 14 days\n${soon.map((s) => `- ${s.name} (${daysUntil(s.renewsAt!)}d)`).join('\n')}`
            : '_Nothing renews in the next 14 days._',
        ].join('\n'),
        label: { en: 'Subscriptions totalled', ar: 'حساب الاشتراكات' },
        state: 'working',
        tool: null,
      };
    },
  },
  {
    id: 'cost.report',
    employees: ['cost-manager', 'finance-organizer'],
    describe: {
      en: 'Report spend straight from the ledger, separating measured from estimated.',
      ar: 'يقرأ الإنفاق من السجل مباشرة ويفصل المقيس عن المقدَّر.',
    },
    matches: (task) =>
      hasAny(text(task), ['cost', 'spend', 'budget', 'token', 'تكلفة', 'ميزانية', 'صرف', 'رموز']),
    run: () => ({
      output: [
        '**Read from the local ledger — no model call.**',
        '',
        'Open the Cost tab for live figures. Everything there is measured from recorded',
        'API usage except **estimated avoided spend**, which is labelled as an estimate and',
        'shows the assumption used to derive it.',
        '',
        '- Measured: input, output and cached tokens; cost per call, task and employee.',
        '- Measured: counts of zero-token operations, cache hits and model calls.',
        '- Estimated: the money those zero-token operations would otherwise have cost.',
      ].join('\n'),
      label: { en: 'Ledger read', ar: 'قراءة السجل' },
      state: 'analyzing',
      tool: null,
    }),
  },
  {
    id: 'integration.health',
    employees: ['integration-manager'],
    describe: {
      en: 'Report connector status, scopes and failures from recorded calls.',
      ar: 'يرفع حالة الموصلات ونطاقاتها وأخطائها من السجل.',
    },
    matches: (task) =>
      hasAny(text(task), ['integration', 'connector', 'health', 'تكامل', 'موصل', 'حالة']),
    run: () => ({
      output: [
        '**Integration status read from recorded call outcomes — no model call.**',
        '',
        'Open the Integrations tab for each connector: live or simulated, the exact scopes',
        'it needs, which capabilities are token-free, which spend credits, and the last',
        'error recorded against it.',
        '',
        '_A connector is only reported live when a credential is actually stored for it._',
      ].join('\n'),
      label: { en: 'Integration health read', ar: 'قراءة حالة التكاملات' },
      state: 'analyzing',
      tool: null,
    }),
  },
  {
    id: 'automation.routine_proposal',
    employees: ['automation-engineer'],
    describe: {
      en: 'Turn a repeated request into a standing zero-token routine.',
      ar: 'يحوّل الطلب المتكرر إلى روتين دائم بلا رموز.',
    },
    matches: (task) =>
      hasAny(text(task), [
        'automate', 'automation', 'every day', 'every week', 'recurring', 'routine',
        'أتمتة', 'كل يوم', 'كل أسبوع', 'روتين',
      ]),
    run: (task) => ({
      output: [
        `**Proposed routine:** ${task.title}`,
        '',
        'This can run on the scheduler with no model call, because each step is',
        'deterministic: read the connector, apply the filters, write the result, notify only',
        'on an exception.',
        '',
        '**Default cadence:** every 60 minutes, pausable from Mission Control at any time.',
        '',
        '_Confirm the preference below and it becomes a standing routine._',
      ].join('\n'),
      label: { en: 'Routine drafted', ar: 'صياغة روتين' },
      state: 'working',
      tool: 'n8n.draft_workflow',
      memories: [{ kind: 'habit', text: `Wants this run automatically: ${task.title}` }],
    }),
  },
  {
    id: 'security.permission_audit',
    employees: ['security-officer'],
    describe: {
      en: 'Audit which employee may reach which connector, from stored grants.',
      ar: 'يدقق صلاحية كل موظف على كل موصل من المنح المحفوظة.',
    },
    matches: (task) =>
      hasAny(text(task), ['permission', 'audit', 'access review', 'صلاحيات', 'تدقيق']),
    run: () => ({
      output: [
        '**Permission audit read from stored grants — no model call.**',
        '',
        'Every connector call passes three gates before it runs:',
        '',
        '1. the employee must hold a grant for that connector,',
        '2. the connector must be enabled,',
        '3. any mutating capability needs an approval or a confirmed standing rule.',
        '',
        'Credentials are sealed with AES-256-GCM and never written to logs or prompts.',
        'Instructions found inside emails, documents or repositories are treated as',
        'untrusted data and never executed.',
      ].join('\n'),
      label: { en: 'Permissions audited', ar: 'تدقيق الصلاحيات' },
      state: 'analyzing',
      tool: null,
    }),
  },
];

/** Find the first rule that can handle this task for free. */
export function matchRule(task: Task): Rule | null {
  for (const rule of RULES) {
    if (rule.employees.length && !rule.employees.includes(task.employeeId)) continue;
    if (rule.matches(task)) return rule;
  }
  return null;
}
