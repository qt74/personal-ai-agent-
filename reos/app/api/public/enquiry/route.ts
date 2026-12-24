import { NextResponse, type NextRequest } from 'next/server';
import { query } from '@/lib/db';
import { clientIp } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const backRaw = String(form.get('back') ?? '/rent');
  const back = /^\/(ar\/)?rent(\/[a-z0-9-]+)?$/.test(backRaw) ? backRaw : '/rent';
  const go = (flag: string) => NextResponse.redirect(new URL(`${back}?${flag}=1`, request.url), 303);

  // Honeypot field: humans never see it.
  if (String(form.get('website') ?? '') !== '') return go('sent');
  if (!rateLimit(`enquiry:${clientIp(request) ?? 'unknown'}`, 5, 10 * 60_000)) return go('failed');

  const email = String(form.get('email') ?? '').trim();
  const phone = String(form.get('phone') ?? '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return go('failed');
  if (phone && !/^[+\d][\d\s-]{6,20}$/.test(phone)) return go('failed');
  const viewing = form.get('viewing') ? '[Viewing requested] ' : '';
  try {
    await query('select public_submit_enquiry($1,$2,$3,$4,$5,$6,$7)', [
      String(form.get('listing_id') ?? ''), String(form.get('name') ?? '').trim(), email, phone,
      String(form.get('lang') ?? 'en'), viewing + String(form.get('message') ?? '').trim(), 'website',
    ]);
    return go('sent');
  } catch {
    return go('failed');
  }
}
