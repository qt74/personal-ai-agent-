import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Liveness + database readiness for load balancers. Reveals nothing about data. */
export async function GET() {
  const started = Date.now();
  try {
    await pool.query('select 1');
    return NextResponse.json({ status: 'ok', db: 'ok', latencyMs: Date.now() - started, pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount } });
  } catch {
    return NextResponse.json({ status: 'degraded', db: 'unreachable' }, { status: 503 });
  }
}
