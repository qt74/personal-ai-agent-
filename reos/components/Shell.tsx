import type { AppContext } from '@/lib/context';

const NAV: Array<{ href: string; key: keyof AppContext['t']['nav']; perm: string }> = [
  { href: '/dashboard', key: 'dashboard', perm: 'property.read' },
  { href: '/properties', key: 'properties', perm: 'property.read' },
  { href: '/leases', key: 'leases', perm: 'lease.read' },
  { href: '/finance', key: 'finance', perm: 'finance.read' },
  { href: '/finance/reconciliation', key: 'reconciliation', perm: 'finance.read' },
  { href: '/finance/bank', key: 'bank', perm: 'finance.read' },
  { href: '/maintenance', key: 'maintenance', perm: 'maintenance.read' },
  { href: '/listings', key: 'marketplace', perm: 'marketplace.read' },
  { href: '/alerts', key: 'alerts', perm: 'property.read' },
  { href: '/audit', key: 'audit', perm: 'audit.read' },
];

export function Shell({ ctx, path, children }: { ctx: AppContext; path: string; children: React.ReactNode }) {
  const { t, locale } = ctx;
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-navy-900 text-navy-100 md:flex">
        <div className="px-6 py-6">
          <div className="font-display text-xl tracking-wide text-gold-500">{t.appShort}</div>
          <div className="mt-1 truncate text-xs text-navy-100/60">{ctx.org.name}</div>
        </div>
        <nav className="flex-1 space-y-0.5 px-3">
          {NAV.filter((n) => ctx.can(n.perm) || n.key === 'dashboard').map((n) => {
            const active = n.href === '/finance' ? path === '/finance' : path.startsWith(n.href);
            return (
              <a key={n.href} href={n.href}
                 className={`block rounded-lg px-3 py-2 text-sm transition ${active ? 'bg-navy-800 text-gold-300' : 'hover:bg-navy-800/60'}`}>
                {t.nav[n.key]}
              </a>
            );
          })}
          <a href="/rent" className="block rounded-lg px-3 py-2 text-sm text-navy-100/70 hover:bg-navy-800/60">{t.nav.publicSite} ↗</a>
        </nav>
        <div className="border-t border-navy-800 p-4 text-xs">
          <div className="truncate font-medium text-white">{ctx.user.full_name}</div>
          <div className="truncate text-navy-100/60">{ctx.profile.roles.join(', ').replace(/_/g, ' ')}</div>
          <div className="mt-3 flex gap-2">
            <form action="/api/locale" method="post">
              <input type="hidden" name="locale" value={locale === 'ar' ? 'en' : 'ar'} />
              <input type="hidden" name="back" value={path} />
              <button className="rounded border border-navy-700 px-2 py-1 hover:bg-navy-800">{t.common.language}</button>
            </form>
            <form action="/api/auth/logout" method="post">
              <button className="rounded border border-navy-700 px-2 py-1 hover:bg-navy-800">{t.nav.signOut}</button>
            </form>
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        {ctx.org.is_synthetic && (
          <div className="sticky top-0 z-10 bg-gold-500 px-4 py-1.5 text-center text-xs font-semibold tracking-wide text-navy-950">
            {t.syntheticBanner}
          </div>
        )}
        <nav className="flex gap-1 overflow-x-auto bg-navy-900 px-3 py-2 md:hidden">
          {NAV.filter((n) => ctx.can(n.perm)).map((n) => (
            <a key={n.href} href={n.href} className="whitespace-nowrap rounded px-2.5 py-1 text-xs text-navy-100">{t.nav[n.key]}</a>
          ))}
        </nav>
        <main className="mx-auto max-w-7xl p-4 md:p-8">{children}</main>
      </div>
    </div>
  );
}
