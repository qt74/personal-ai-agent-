import type { Metadata } from 'next';
import './globals.css';
import { getLocale } from '@/lib/context';
import { dir } from '@/lib/i18n';
import { env } from '@/lib/env';

export const metadata: Metadata = {
  metadataBase: new URL(env.baseUrl),
  title: { default: 'Real Estate Intelligence OS', template: '%s · REIOS' },
  description: 'Property, lease, financial control and leasing platform for real estate portfolios in Qatar.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} dir={dir(locale)}>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
