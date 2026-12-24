import { type NextRequest } from 'next/server';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { withOrg } from '@/lib/db';
import { importStatement, parseStatementCsv, suggestMatches } from '@/lib/banking';
import { putObject } from '@/lib/storage';
import { recordAudit } from '@/lib/audit';
import { refreshAlerts } from '@/lib/alerts';
import { assertSameOrigin, backTo, clientIp } from '@/lib/http';

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    const form = await request.formData();
    const bankAccountId = String(form.get('bank_account_id') ?? '');
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return backTo(request, '/finance/bank', { error: 'Attach a CSV statement.' });
    if (file.size > 10 * 1024 * 1024) return backTo(request, '/finance/bank', { error: 'Statements are limited to 10 MB.' });
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.includes(0)) return backTo(request, '/finance/bank', { error: 'That file is not a text CSV.' });
    const { rows, problems } = parseStatementCsv(bytes.toString('utf8'));
    if (rows.length === 0) return backTo(request, '/finance/bank', { error: `No rows imported. ${problems.slice(0, 3).join(' ')}` });

    const out = await withOrg(session.organisationId, async (c) => {
      const { rows: acct } = await c.query<{ legal_entity_id: string }>('select legal_entity_id from bank_account where id = $1', [bankAccountId]);
      if (!acct[0]) throw new Error('Bank account not found');
      requirePermission(profile, 'finance.bank.import', acct[0].legal_entity_id);
      const { key, sha256 } = await putObject(session.organisationId, bytes);
      const { rows: doc } = await c.query<{ id: string }>(
        `insert into document (organisation_id, doc_type, subject_table, subject_id, storage_key, file_name, mime_type, byte_size, sha256, uploaded_by, extraction_status, version)
         values ($1,'bank_statement','bank_account',$2,$3,$4,'text/csv',$5,$6,$7,'not_applicable',
                 coalesce((select max(version) + 1 from document where subject_table = 'bank_account' and subject_id = $2 and doc_type = 'bank_statement'), 1))
         returning id`, [session.organisationId, bankAccountId, key, file.name.slice(0, 200), bytes.length, sha256, session.userId]);
      const imported = await importStatement(c, { organisationId: session.organisationId, bankAccountId, source: 'csv', rows,
        importedBy: session.userId, documentId: doc[0].id });
      const matching = form.get('auto_match') ? await suggestMatches(c, { organisationId: session.organisationId, bankAccountId }) : null;
      await refreshAlerts(c, session.organisationId);
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'finance.bank.import',
        subjectTable: 'bank_import_batch', subjectId: imported.batchId, after: { ...imported, matching, problems: problems.length, sha256 }, ip: clientIp(request) }, c);
      return { imported, matching };
    });
    const msg = `Imported ${out.imported.inserted} transaction(s), skipped ${out.imported.duplicates} duplicate(s)` +
      (out.matching ? `; ${out.matching.autoConfirmed} matched automatically, ${out.matching.proposed - out.matching.autoConfirmed} awaiting confirmation` : '') +
      (problems.length ? `; ${problems.length} row(s) skipped as unreadable` : '') + '.';
    return backTo(request, '/finance/bank', { ok: msg });
  } catch (error) {
    return backTo(request, '/finance/bank', { error: error instanceof Error ? error.message : 'Import failed.' });
  }
}
