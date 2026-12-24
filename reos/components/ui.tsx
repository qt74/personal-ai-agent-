import { formatMoney } from '@/lib/money';
import type { Locale } from '@/lib/i18n';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-3xl text-navy-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-navy-700/70">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Money({ value, locale = 'en', className = '' }: { value: string | number | null; locale?: Locale; className?: string }) {
  return <span className={`num ${className}`}>{formatMoney(value ?? 0, 'QAR', locale)}</span>;
}

export function Kpi({ label, value, hint, tone = 'default', href }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'default' | 'gold' | 'warn' | 'bad' | 'good'; href?: string;
}) {
  const accent = { default: 'border-t-navy-100', gold: 'border-t-gold-500', warn: 'border-t-amber-400', bad: 'border-t-red-500', good: 'border-t-emerald-500' }[tone];
  const body = (
    <div className={`card h-full min-w-0 border-t-4 ${accent} p-4`}>
      <div className="text-xs font-medium uppercase tracking-wide text-navy-700/60">{label}</div>
      <div className="mt-2 text-[1.35rem] font-semibold leading-tight text-navy-900">{value}</div>
      {hint && <div className="mt-1 text-xs text-navy-700/60">{hint}</div>}
    </div>
  );
  return href ? <a href={href} className="block transition hover:-translate-y-0.5">{body}</a> : body;
}

const PILL: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-800', occupied: 'bg-emerald-50 text-emerald-800', settled: 'bg-emerald-50 text-emerald-800',
  bank_matched: 'bg-emerald-50 text-emerald-800', matched: 'bg-emerald-50 text-emerald-800', cleared: 'bg-emerald-50 text-emerald-800',
  completed: 'bg-emerald-50 text-emerald-800', verified: 'bg-emerald-50 text-emerald-800', resolved: 'bg-emerald-50 text-emerald-800',
  vacant: 'bg-gold-100 text-gold-600', expected: 'bg-navy-100 text-navy-800', collected: 'bg-sky-50 text-sky-800',
  deposited: 'bg-sky-50 text-sky-800', in_custody: 'bg-sky-50 text-sky-800', suggested: 'bg-amber-50 text-amber-800',
  cash_in_hand: 'bg-amber-50 text-amber-800', partially_settled: 'bg-amber-50 text-amber-800', warning: 'bg-amber-50 text-amber-800',
  overdue: 'bg-red-50 text-red-800', partially_overdue: 'bg-red-50 text-red-800', returned: 'bg-red-50 text-red-800',
  returned_cheque: 'bg-red-50 text-red-800', critical: 'bg-red-50 text-red-800', unmatched: 'bg-red-50 text-red-800',
  disputed: 'bg-red-50 text-red-800', emergency: 'bg-red-50 text-red-800', expired: 'bg-navy-100 text-navy-700',
};

export function StatusPill({ status }: { status: string }) {
  return <span className={`pill ${PILL[status] ?? 'bg-navy-100 text-navy-800'}`}>{status.replace(/_/g, ' ')}</span>;
}

export function BarList({ rows, locale = 'en' }: { rows: Array<{ label: string; value: number; display?: string; tone?: string }>; locale?: Locale }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="text-navy-800">{r.label}</span>
            <span className="num font-medium">{r.display ?? formatMoney(r.value, 'QAR', locale)}</span>
          </div>
          <div className="h-2 rounded-full bg-navy-100/60">
            <div className={`h-2 rounded-full ${r.tone ?? 'bg-navy-800'}`} style={{ width: `${(Math.abs(r.value) / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-sm text-navy-700/60">{text}</p>;
}

export function Section({ title, children, actions }: { title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="card p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-navy-800">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Flash({ ok, error }: { ok?: string; error?: string }) {
  if (!ok && !error) return null;
  return (
    <p role="status" className={`mb-4 rounded-lg border px-3 py-2 text-sm ${error ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
      {error ?? ok}
    </p>
  );
}

export const PAGE_SIZE = 50;

/** Parses ?page= into a safe 1-based page number and SQL offset. */
export function pageOf(raw: string | undefined) {
  const page = Math.max(1, Math.min(10_000, Number.parseInt(raw ?? '1', 10) || 1));
  return { page, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE };
}

/** Server-rendered pager that keeps the current query string. */
export function Pager({ page, total, params, basePath }: {
  page: number; total: number; params: Record<string, string | undefined>; basePath: string;
}) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  const href = (p: number) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v && k !== 'page') sp.set(k, v);
    if (p > 1) sp.set('page', String(p));
    const s = sp.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const from = (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(total, page * PAGE_SIZE);
  return (
    <nav className="flex items-center justify-between gap-3 border-t border-navy-900/10 px-4 py-3 text-sm" aria-label="Pagination">
      <span className="num text-navy-700/70">{from}–{to} / {total}</span>
      <span className="flex gap-2">
        {page > 1 ? <a className="btn-ghost" href={href(page - 1)} rel="prev">‹</a> : <span className="btn-ghost opacity-40">‹</span>}
        <span className="num self-center">{page} / {pages}</span>
        {page < pages ? <a className="btn-ghost" href={href(page + 1)} rel="next">›</a> : <span className="btn-ghost opacity-40">›</span>}
      </span>
    </nav>
  );
}
