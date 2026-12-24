import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { Empty, Flash, Money, PageHeader, Section, StatusPill } from '@/components/ui';

export const metadata = { title: 'Banking' };

export default async function Bank({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'finance.read');
  const { locale } = ctx;
  const q = await searchParams;
  const scope = entityScope(ctx.profile, 'finance.read');
  const status = ['unmatched', 'suggested', 'matched', 'ignored'].includes(q.status ?? '') ? q.status! : 'suggested';

  const data = await withOrg(ctx.session.organisationId, async (c) => {
    const accounts = (await c.query(`
      select ba.*, le.code entity,
             (select count(*) from bank_transaction bt where bt.bank_account_id = ba.id) txns,
             (select max(value_date) from bank_transaction bt where bt.bank_account_id = ba.id) latest,
             (select count(*) from bank_transaction bt where bt.bank_account_id = ba.id and bt.amount > 0 and bt.match_status in ('unmatched','suggested')) open_credits
        from bank_account ba join legal_entity le on le.id = ba.legal_entity_id
       where ($1::uuid[] is null or ba.legal_entity_id = any($1::uuid[])) order by le.code, ba.bank_code`, [scope])).rows;
    const txns = (await c.query(`
      select bt.id, bt.value_date, bt.amount, bt.description, bt.reference, bt.match_status, ba.bank_code, le.code entity,
             bm.id match_id, bm.target_kind, bm.confidence, bm.rule_code, bm.confirmed_at,
             coalesce(pr.receipt_no, cd.deposit_ref, '#' || ch.cheque_number) target_label
        from bank_transaction bt
        join bank_account ba on ba.id = bt.bank_account_id join legal_entity le on le.id = ba.legal_entity_id
        left join lateral (select * from bank_match m where m.bank_transaction_id = bt.id order by m.created_at desc limit 1) bm on true
        left join payment_receipt pr on bm.target_kind = 'payment_receipt' and pr.id = bm.target_id
        left join cash_deposit cd on bm.target_kind = 'cash_deposit' and cd.id = bm.target_id
        left join cheque ch on bm.target_kind = 'cheque' and ch.id = bm.target_id
       where bt.match_status = $2 and ($1::uuid[] is null or ba.legal_entity_id = any($1::uuid[]))
         and ($2 <> 'unmatched' or bt.amount > 0)
       order by bt.value_date desc limit 200`, [scope, status])).rows;
    return { accounts, txns };
  });
  const canMatch = ctx.can('finance.bank.match');

  return (
    <>
      <PageHeader title={ctx.t.nav.bank}
        subtitle="Bank data arrives only by authorised API, authorised open-banking provider, statement file, or verified manual entry. Online-banking passwords are never requested or stored." />
      <Flash ok={q.ok} error={q.error} />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {data.accounts.map((a) => (
          <div key={a.id} className="card p-4">
            <div className="flex items-center justify-between"><span className="font-semibold">{a.bank_code}</span><span className="pill bg-navy-100 text-navy-800">{a.entity}</span></div>
            <div className="text-sm text-navy-700/70">{a.bank_name} ••{a.account_last4}</div>
            <div className="mt-3 text-xs">Feed: <StatusPill status={a.feed_status} /> <span className="text-navy-700/60">({a.feed_kind})</span></div>
            <div className="mt-1 text-xs text-navy-700/60">{a.txns} transactions · latest {a.latest?.toISOString().slice(0, 10) ?? '—'}</div>
            {Number(a.open_credits) > 0 && <div className="mt-1 text-xs text-amber-800">{a.open_credits} credits awaiting identification/confirmation</div>}
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap gap-1">
            {[['suggested', 'Suggested — confirm'], ['unmatched', 'Unidentified credits'], ['matched', 'Matched'], ['ignored', 'Not rent']].map(([s, label]) =>
              <a key={s} href={`/finance/bank?status=${s}`} className={status === s ? 'btn-primary' : 'btn-ghost'}>{label}</a>)}
          </div>
          <div className="card overflow-x-auto">
            {data.txns.length === 0 ? <Empty text={ctx.t.common.none} /> : (
              <table className="table">
                <thead><tr><th>Value date</th><th>Account</th><th>Description</th><th className="text-end">Amount</th><th>Proposed match</th>{canMatch && <th></th>}</tr></thead>
                <tbody>{data.txns.map((t) => (
                  <tr key={t.id}>
                    <td className="num text-xs">{t.value_date.toISOString().slice(0, 10)}</td>
                    <td className="text-xs">{t.bank_code}·{t.entity}</td>
                    <td className="max-w-xs text-xs">{t.description}{t.reference && <div className="num text-navy-700/60">ref {t.reference}</div>}</td>
                    <td className={`text-end ${Number(t.amount) < 0 ? 'text-red-700' : ''}`}><Money value={t.amount} locale={locale} /></td>
                    <td className="text-xs">{t.match_id ? <>
                      <div>{t.target_kind?.replace('_', ' ')} <span className="num">{t.target_label}</span></div>
                      <div className="text-navy-700/60">{t.rule_code} · confidence {Number(t.confidence).toFixed(2)}{t.confirmed_at ? ' · confirmed' : ''}</div></> : '—'}</td>
                    {canMatch && <td>
                      {t.match_status === 'suggested' && (
                        <form action="/api/bank/match" method="post" className="flex gap-1">
                          <input type="hidden" name="bank_transaction_id" value={t.id} />
                          <input type="hidden" name="match_id" value={t.match_id} />
                          <button name="action" value="confirm" className="rounded bg-emerald-700 px-2 py-1 text-xs text-white">Confirm</button>
                          <button name="action" value="reject" className="rounded border border-navy-100 px-2 py-1 text-xs">Reject</button>
                        </form>)}
                      {t.match_status === 'unmatched' && (
                        <form action="/api/bank/match" method="post" className="flex flex-col gap-1">
                          <input type="hidden" name="bank_transaction_id" value={t.id} />
                          <button name="action" value="suspense" className="rounded border border-navy-100 px-2 py-1 text-xs">Post to suspense</button>
                          <button name="action" value="ignore" className="rounded border border-navy-100 px-2 py-1 text-xs">Not rent</button>
                        </form>)}
                    </td>}
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </div>
        <div className="space-y-6">
          {ctx.can('finance.bank.import') && (
            <Section title="Import a bank statement (CSV)">
              <form action="/api/bank/import" method="post" encType="multipart/form-data" className="space-y-3">
                <div><label className="label">Account</label>
                  <select className="input" name="bank_account_id" required>
                    {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.bank_code} ••{a.account_last4} — {a.entity}</option>)}
                  </select></div>
                <input className="input text-xs" type="file" name="file" accept=".csv,text/csv" required />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="auto_match" value="1" defaultChecked /> Run matching after import</label>
                <button className="btn-primary w-full justify-center">Import</button>
                <p className="text-xs text-navy-700/60">Columns recognised: date / value date, description, amount (or credit + debit), reference, balance. Dates as YYYY-MM-DD or DD/MM/YYYY.
                  Re-importing the same statement is safe: duplicate rows are skipped.</p>
              </form>
            </Section>
          )}
          <Section title="Live bank connections">
            <p className="text-sm text-navy-700/80">Direct feeds are not connected. Enabling one requires, per bank:</p>
            <ul className="mt-2 list-disc space-y-1 ps-5 text-xs text-navy-700/80">
              <li>A corporate API or open-banking agreement with the bank (QNB, QIB, CBQ, Doha Bank) or a licensed provider.</li>
              <li>Client credentials issued to the platform, held in a secrets manager — never in this database.</li>
              <li>The account holder's explicit consent, recorded per account.</li>
            </ul>
            <p className="mt-2 text-xs text-navy-700/60">See docs/INTEGRATIONS.md.</p>
          </Section>
        </div>
      </div>
    </>
  );
}
