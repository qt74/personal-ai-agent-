import { redirect } from 'next/navigation';
import { currentSession } from '@/lib/auth';

export const metadata = { title: 'Sign in', robots: { index: false } };

const MESSAGES: Record<string, string> = {
  invalid: 'The email or password is incorrect.',
  locked: 'Too many failed attempts. The account is locked for 15 minutes.',
  expired: 'Your session has ended. Please sign in again.',
  mfa: 'The verification code was not accepted.',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await currentSession();
  if (session?.mfaSatisfied) redirect('/dashboard');
  const { error } = await searchParams;

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-navy-900 p-12 text-white lg:flex">
        <div className="font-display text-2xl tracking-wide text-gold-500">REIOS</div>
        <div>
          <h1 className="font-display text-4xl leading-tight">Real Estate<br />Intelligence OS</h1>
          <p className="mt-4 max-w-md text-navy-100/80">
            One ledger for every property, lease, cheque and bank transaction — reconciled against evidence,
            never assumed.
          </p>
        </div>
        <p className="text-xs text-navy-100/50">Asia/Qatar · QAR · English / العربية</p>
      </section>
      <section className="flex items-center justify-center p-8">
        <form action="/api/auth/login" method="post" className="w-full max-w-sm space-y-5">
          <div>
            <h2 className="font-display text-2xl">Sign in</h2>
            <p className="text-sm text-navy-700/70">تسجيل الدخول</p>
          </div>
          {error && MESSAGES[error] && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {MESSAGES[error]}
            </p>
          )}
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input className="input" id="email" name="email" type="email" autoComplete="username" required />
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input className="input" id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          <button className="btn-primary w-full justify-center" type="submit">Sign in</button>
        </form>
      </section>
    </main>
  );
}
