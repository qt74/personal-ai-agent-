import type { MetadataRoute } from 'next';
import { env } from '@/lib/env';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: ['/rent', '/ar/rent'], disallow: ['/api/', '/dashboard', '/properties', '/leases', '/finance', '/login', '/audit'] }],
    sitemap: `${env.baseUrl}/sitemap.xml`,
  };
}
