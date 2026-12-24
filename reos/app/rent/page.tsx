import { RentIndex } from '@/components/public/RentPages';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Properties for rent in Qatar',
  description: 'Apartments, villas, offices and shops for rent across Doha, Lusail, The Pearl and Al Wakra.',
  alternates: { canonical: '/rent', languages: { en: '/rent', ar: '/ar/rent' } },
};
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <RentIndex lang="en" searchParams={await searchParams} />;
}
