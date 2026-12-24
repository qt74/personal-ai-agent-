import { NextResponse, type NextRequest } from 'next/server';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { orgQuery } from '@/lib/db';
import { getObject } from '@/lib/storage';
import { recordAudit } from '@/lib/audit';
import { errorResponse } from '@/lib/http';

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    requirePermission(profile, 'document.read');
    const { id } = await params;
    const [doc] = await orgQuery<{ storage_key: string; file_name: string; mime_type: string }>(
      session.organisationId, 'select storage_key, file_name, mime_type from document where id = $1', [id]);
    if (!doc) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const bytes = await getObject(doc.storage_key);
    await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'document.download',
      subjectTable: 'document', subjectId: id });
    return new NextResponse(new Uint8Array(bytes), { headers: {
      'Content-Type': doc.mime_type,
      'Content-Disposition': `inline; filename="${doc.file_name.replace(/[^\w.\- ]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
    } });
  } catch (error) {
    return errorResponse(error);
  }
}
