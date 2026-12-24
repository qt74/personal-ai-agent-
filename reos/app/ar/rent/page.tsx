import { RentIndex } from '@/components/public/RentPages';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'عقارات للإيجار في قطر',
  description: 'شقق وفلل ومكاتب ومحلات للإيجار في الدوحة ولوسيل واللؤلؤة والوكرة.',
  alternates: { canonical: '/ar/rent', languages: { en: '/rent', ar: '/ar/rent' } },
};
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <RentIndex lang="ar" searchParams={await searchParams} />;
}
