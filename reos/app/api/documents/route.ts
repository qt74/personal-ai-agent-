import { type NextRequest } from 'next/server';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { withOrg } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { ALLOWED_MIME, MAX_BYTES, putObject, sniffMime } from '@/lib/storage';
import { assertSameOrigin, backTo, clientIp, errorResponse, ValidationError } from '@/lib/http';

const SUBJECTS: Record<string, string> = { lease: 'lease', property: 'property', unit: 'unit', maintenance_request: 'maintenance_request', cheque: 'cheque' };
const DOC_TYPES = new Set(['lease', 'title_deed', 'id_document', 'cheque_image', 'bank_statement', 'invoice', 'receipt', 'maintenance_photo', 'contract_amendment', 'other']);

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    const form = await request.formData();
    const subjectTable = SUBJECTS[String(form.get('subject_table'))];
    const subjectId = String(form.get('subject_id') ?? '');
    const docType = String(form.get('doc_type') ?? 'other');
    const back = String(form.get('back') ?? '/dashboard');
    const file = form.get('file');

    if (!subjectTable || !/^[0-9a-f-]{36}$/.test(subjectId) || !DOC_TYPES.has(docType)) throw new ValidationError('Invalid document subject');
    if (!(file instanceof File) || file.size === 0) throw new ValidationError('No file was attached');
    if (file.size > MAX_BYTES) throw new ValidationError('Files are limited to 25 MB');
    const bytes = Buffer.from(await file.arrayBuffer());
    const mime = sniffMime(bytes, file.type);
    if (!mime || !ALLOWED_MIME.has(mime)) throw new ValidationError('Only PDF, JPEG, PNG, WebP, CSV or XLSX files are accepted');

    const docId = await withOrg(session.organisationId, async (c) => {
      // Entity check: the subject must belong to an entity the user may upload for.
      const { rows } = await c.query<{ legal_entity_id: string | null }>(
        subjectTable === 'lease' ? 'select legal_entity_id from lease where id = $1'
        : subjectTable === 'property' ? 'select legal_entity_id from property where id = $1'
        : subjectTable === 'unit' ? 'select p.legal_entity_id from unit u join property p on p.id = u.property_id where u.id = $1'
        : subjectTable === 'maintenance_request' ? 'select p.legal_entity_id from maintenance_request m join property p on p.id = m.property_id where m.id = $1'
        : 'select l.legal_entity_id from cheque ch left join lease l on l.id = ch.lease_id where ch.id = $1', [subjectId]);
      if (!rows[0]) throw new ValidationError('The record this document belongs to was not found');
      requirePermission(profile, 'document.upload', rows[0].legal_entity_id);

      const { key, sha256 } = await putObject(session.organisationId, bytes);
      const { rows: prev } = await c.query<{ id: string; version: number }>(
        `select id, version from document where subject_table = $1 and subject_id = $2 and doc_type = $3
          order by version desc limit 1`, [subjectTable, subjectId, docType]);
      const { rows: ins } = await c.query<{ id: string }>(
        `insert into document (organisation_id, doc_type, subject_table, subject_id, version, storage_key, file_name,
                               mime_type, byte_size, sha256, uploaded_by, supersedes_id, extraction_status)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
        [session.organisationId, docType, subjectTable, subjectId, (prev[0]?.version ?? 0) + 1, key,
         file.name.slice(0, 200), mime, bytes.length, sha256, session.userId, prev[0]?.id ?? null,
         docType === 'lease' || docType === 'contract_amendment' ? 'pending' : 'not_applicable']);
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'document.upload',
        subjectTable: 'document', subjectId: ins[0].id, after: { subjectTable, subjectId, docType, sha256, version: (prev[0]?.version ?? 0) + 1 },
        ip: clientIp(request) }, c);
      return ins[0].id;
    });
    return backTo(request, back.startsWith('/') ? back : '/dashboard', { ok: `Document stored (${docId.slice(0, 8)}).` });
  } catch (error) {
    return errorResponse(error);
  }
}
