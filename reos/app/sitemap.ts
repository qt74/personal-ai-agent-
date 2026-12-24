import type { MetadataRoute } from 'next';
import { query } from '@/lib/db';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const rows = await query<{ slug: string; updated_at: Date; district: string | null }>('select slug, updated_at, district from public_listing_feed(1000)');
  const url = (p: string) => `${env.baseUrl}${p}`;
  const districts = [...new Set(rows.map((r) => r.district).filter(Boolean))] as string[];
  return [
    { url: url('/rent'), changeFrequency: 'daily', priority: 1, alternates: { languages: { ar: url('/ar/rent') } } },
    ...districts.map((d) => ({ url: url(`/rent?district=${encodeURIComponent(d)}`), changeFrequency: 'daily' as const, priority: 0.8,
      alternates: { languages: { ar: url(`/ar/rent?district=${encodeURIComponent(d)}`) } } })),
    ...rows.map((r) => ({ url: url(`/rent/${r.slug}`), lastModified: r.updated_at, changeFrequency: 'weekly' as const, priority: 0.7,
      alternates: { languages: { ar: url(`/ar/rent/${r.slug}`) } } })),
  ];
}
