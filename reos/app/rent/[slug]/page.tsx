import { RentDetail, detailMetadata } from '@/components/public/RentPages';
export const dynamic = 'force-dynamic';
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params }: P) { return detailMetadata('en', (await params).slug); }
export default async function Page({ params, searchParams }: P) {
  return <RentDetail lang="en" slug={(await params).slug} searchParams={await searchParams} />;
}
