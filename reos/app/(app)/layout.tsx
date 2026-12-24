import { headers } from 'next/headers';
import { getAppContext } from '@/lib/context';
import { Shell } from '@/components/Shell';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getAppContext();
  const path = (await headers()).get('x-reos-path') ?? '/dashboard';
  return <Shell ctx={ctx} path={path}>{children}</Shell>;
}
