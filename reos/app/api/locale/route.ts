import { NextResponse, type NextRequest } from 'next/server';

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const locale = form.get('locale') === 'ar' ? 'ar' : 'en';
  const back = String(form.get('back') ?? '/dashboard');
  const safe = back.startsWith('/') && !back.startsWith('//') ? back : '/dashboard';
  const response = NextResponse.redirect(new URL(safe, request.url), 303);
  response.cookies.set('reos_locale', locale, { path: '/', sameSite: 'lax', maxAge: 31_536_000 });
  return response;
}
