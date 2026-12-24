import { redirect } from 'next/navigation';
import { currentSession } from '@/lib/auth';

export const metadata = { title: 'Verification', robots: { index: false } };

export default async function MfaPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await currentSession();
  if (!session) redirect('/login');
  if (session.mfaSatisfied) redirect('/dashboard');
  const { error } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <form action="/api/auth/mfa" method="post" className="card w-full max-w-sm space-y-4 p-6">
        <h1 className="font-display text-xl">Two-step verification</h1>
        <p className="text-sm text-navy-700/80">Enter the 6-digit code from your authenticator app.</p>
        {error && <p role="alert" className="text-sm text-red-700">That code was not accepted.</p>}
        <input className="input num text-center text-lg tracking-[0.4em]" name="code" inputMode="numeric"
               pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required autoFocus />
        <button className="btn-primary w-full justify-center">Verify</button>
      </form>
    </main>
  );
}
