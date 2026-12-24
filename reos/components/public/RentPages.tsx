import { notFound } from 'next/navigation';
import { query } from '@/lib/db';
import { env } from '@/lib/env';
import { formatMoney } from '@/lib/money';

type Lang = 'en' | 'ar';
type Feed = {
  listing_id: string; slug: string; title_en: string; title_ar: string | null; description_en: string | null; description_ar: string | null;
  asking_rent: string; rent_period: string; available_from: Date | null; city: string; district: string | null;
  bedrooms: number | null; bathrooms: number | null; area_sqm: string | null; unit_type: string; latitude: string | null; longitude: string | null;
};

const T = {
  en: { title: 'Properties for rent in Qatar', search: 'Search', any: 'Any', district: 'District', type: 'Type', beds: 'Bedrooms',
        maxRent: 'Max rent (QAR/month)', results: 'available', perMonth: '/ month', enquire: 'Send enquiry', other: 'العربية',
        name: 'Your name', email: 'Email', phone: 'Phone (+974)', message: 'Message', viewing: 'I would like to arrange a viewing',
        sent: 'Thank you — your enquiry was received. A member of the leasing team will contact you.', failed: 'We could not send your enquiry. Please check the details.',
        demo: 'Demonstration listings — generated data, not real properties.', area: 'Area', available: 'Available from', back: '← All properties',
        privacy: 'Your details are used only to respond to this enquiry.' },
  ar: { title: 'عقارات للإيجار في قطر', search: 'بحث', any: 'الكل', district: 'المنطقة', type: 'النوع', beds: 'غرف النوم',
        maxRent: 'أقصى إيجار (ر.ق/شهر)', results: 'متاحة', perMonth: '/ شهريًا', enquire: 'إرسال استفسار', other: 'English',
        name: 'الاسم', email: 'البريد الإلكتروني', phone: 'الهاتف (+974)', message: 'الرسالة', viewing: 'أرغب في ترتيب معاينة',
        sent: 'شكرًا لك — تم استلام استفسارك وسيتواصل معك فريق التأجير.', failed: 'تعذر إرسال الاستفسار. يرجى مراجعة البيانات.',
        demo: 'إعلانات تجريبية — بيانات مولدة وليست عقارات حقيقية.', area: 'المساحة', available: 'متاح من', back: '→ جميع العقارات',
        privacy: 'تُستخدم بياناتك فقط للرد على هذا الاستفسار.' },
};

const base = (lang: Lang) => (lang === 'ar' ? '/ar/rent' : '/rent');

function Header({ lang, alt }: { lang: Lang; alt: string }) {
  return (
    <header className="bg-navy-900 text-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <a href={base(lang)} className="font-display text-xl text-gold-500">REIOS {lang === 'ar' ? 'للإيجار' : 'Rentals'}</a>
        <a href={alt} hrefLang={lang === 'ar' ? 'en' : 'ar'} className="rounded border border-navy-700 px-3 py-1 text-sm">{T[lang].other}</a>
      </div>
    </header>
  );
}

export async function RentIndex({ lang, searchParams }: { lang: Lang; searchParams: Record<string, string | undefined> }) {
  const t = T[lang];
  const all = await query<Feed>('select * from public_listing_feed(1000)');
  const synthetic = (await query<{ s: boolean }>('select public_any_synthetic() s'))[0]?.s;
  const maxRent = Number(searchParams.max) || null;
  const rows = all.filter((r) =>
    (!searchParams.district || r.district === searchParams.district) &&
    (!searchParams.type || r.unit_type === searchParams.type) &&
    (!searchParams.beds || (r.bedrooms ?? -1) >= Number(searchParams.beds)) &&
    (!maxRent || Number(r.asking_rent) <= maxRent));
  const districts = [...new Set(all.map((r) => r.district).filter(Boolean))].sort() as string[];
  const types = [...new Set(all.map((r) => r.unit_type))].sort();
  const qs = new URLSearchParams(Object.entries(searchParams).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <Header lang={lang} alt={`${base(lang === 'ar' ? 'en' : 'ar')}${qs ? `?${qs}` : ''}`} />
      {synthetic && <div className="bg-gold-500 px-4 py-1.5 text-center text-xs font-semibold text-navy-950">{t.demo}</div>}
      <main className="mx-auto max-w-6xl px-4 py-8">
        <h1 className="font-display text-3xl">{t.title}</h1>
        <p className="mt-1 text-sm text-navy-700/70"><span className="num">{rows.length}</span> {t.results}</p>
        <form className="card my-6 grid gap-3 p-4 md:grid-cols-5" method="get">
          <select className="input" name="district" defaultValue={searchParams.district ?? ''} aria-label={t.district}>
            <option value="">{t.district}: {t.any}</option>{districts.map((d) => <option key={d}>{d}</option>)}</select>
          <select className="input" name="type" defaultValue={searchParams.type ?? ''} aria-label={t.type}>
            <option value="">{t.type}: {t.any}</option>{types.map((d) => <option key={d} value={d}>{d.replace('_', ' ')}</option>)}</select>
          <select className="input" name="beds" defaultValue={searchParams.beds ?? ''} aria-label={t.beds}>
            <option value="">{t.beds}: {t.any}</option>{[1, 2, 3, 4].map((b) => <option key={b} value={b}>{b}+</option>)}</select>
          <input className="input num" name="max" inputMode="numeric" defaultValue={searchParams.max} placeholder={t.maxRent} aria-label={t.maxRent} />
          <button className="btn-primary justify-center">{t.search}</button>
        </form>
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {rows.slice(0, 120).map((r) => (
            <li key={r.listing_id} className="card overflow-hidden">
              <a href={`${base(lang)}/${r.slug}`} className="block">
                <div className="flex h-36 items-end bg-gradient-to-br from-navy-800 to-navy-700 p-4">
                  <span className="rounded bg-gold-500 px-2 py-0.5 text-xs font-semibold text-navy-950">{r.district}</span>
                </div>
                <div className="p-4">
                  <h2 className="font-medium">{lang === 'ar' && r.title_ar ? r.title_ar : r.title_en}</h2>
                  <p className="mt-1 text-xs text-navy-700/70">
                    {r.bedrooms !== null && <>{r.bedrooms} {t.beds} · </>}{r.area_sqm && <span className="num">{Number(r.area_sqm)} m²</span>}
                  </p>
                  <p className="mt-3 text-lg font-semibold text-navy-900">
                    <span className="num">{formatMoney(r.asking_rent, 'QAR', lang)}</span><span className="text-xs font-normal">{t.perMonth}</span>
                  </p>
                </div>
              </a>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}

export async function RentDetail({ lang, slug, searchParams }: { lang: Lang; slug: string; searchParams: Record<string, string | undefined> }) {
  const t = T[lang];
  const [r] = await query<Feed & { min_lease_months: number | null; furnishing: string | null; amenities: string[]; is_synthetic: boolean; updated_at: Date }>(
    'select * from public_listing_by_slug($1)', [slug]);
  if (!r) notFound();
  await query('select public_listing_view($1)', [r.listing_id]);
  const title = lang === 'ar' && r.title_ar ? r.title_ar : r.title_en;
  const description = lang === 'ar' && r.description_ar ? r.description_ar : r.description_en;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Accommodation',
    name: title,
    description,
    url: `${env.baseUrl}${base(lang)}/${r.slug}`,
    numberOfBedrooms: r.bedrooms ?? undefined,
    numberOfBathroomsTotal: r.bathrooms ?? undefined,
    floorSize: r.area_sqm ? { '@type': 'QuantitativeValue', value: Number(r.area_sqm), unitCode: 'MTK' } : undefined,
    address: { '@type': 'PostalAddress', addressLocality: r.district ?? r.city, addressRegion: r.city, addressCountry: 'QA' },
    geo: r.latitude ? { '@type': 'GeoCoordinates', latitude: Number(r.latitude), longitude: Number(r.longitude) } : undefined,
    offers: { '@type': 'Offer', price: Number(r.asking_rent), priceCurrency: 'QAR', availability: 'https://schema.org/InStock',
              availabilityStarts: r.available_from?.toISOString().slice(0, 10) },
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <Header lang={lang} alt={`${base(lang === 'ar' ? 'en' : 'ar')}/${r.slug}`} />
      {r.is_synthetic && <div className="bg-gold-500 px-4 py-1.5 text-center text-xs font-semibold text-navy-950">{t.demo}</div>}
      <main className="mx-auto grid max-w-6xl gap-8 px-4 py-8 lg:grid-cols-3">
        <article className="lg:col-span-2">
          <a href={base(lang)} className="text-sm text-gold-600 hover:underline">{t.back}</a>
          <h1 className="mt-2 font-display text-3xl">{title}</h1>
          <p className="mt-2 text-2xl font-semibold"><span className="num">{formatMoney(r.asking_rent, 'QAR', lang)}</span><span className="text-sm font-normal">{t.perMonth}</span></p>
          <div className="mt-6 flex h-64 items-end rounded-xl bg-gradient-to-br from-navy-800 to-navy-700 p-5">
            <span className="rounded bg-gold-500 px-2 py-0.5 text-sm font-semibold text-navy-950">{r.district}, {r.city}</span>
          </div>
          <dl className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {r.bedrooms !== null && <div className="card p-3"><dt className="label">{t.beds}</dt><dd className="num text-lg">{r.bedrooms}</dd></div>}
            {r.area_sqm && <div className="card p-3"><dt className="label">{t.area}</dt><dd className="num text-lg">{Number(r.area_sqm)} m²</dd></div>}
            <div className="card p-3"><dt className="label">{t.type}</dt><dd className="text-lg">{r.unit_type.replace('_', ' ')}</dd></div>
            {r.available_from && <div className="card p-3"><dt className="label">{t.available}</dt><dd className="num text-lg">{r.available_from.toISOString().slice(0, 10)}</dd></div>}
          </dl>
          {description && <p className="mt-6 leading-relaxed text-navy-800">{description}</p>}
          {Array.isArray(r.amenities) && r.amenities.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-2">{r.amenities.map((a) => <li key={a} className="pill bg-navy-100 text-navy-800">{a.replace('_', ' ')}</li>)}</ul>
          )}
        </article>
        <aside>
          <form action="/api/public/enquiry" method="post" className="card sticky top-4 space-y-3 p-5">
            <h2 className="font-semibold">{t.enquire}</h2>
            {searchParams.sent && <p role="status" className="rounded bg-emerald-50 p-2 text-sm text-emerald-800">{t.sent}</p>}
            {searchParams.failed && <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-800">{t.failed}</p>}
            <input type="hidden" name="listing_id" value={r.listing_id} />
            <input type="hidden" name="lang" value={lang} />
            <input type="hidden" name="back" value={`${base(lang)}/${r.slug}`} />
            <div className="hidden" aria-hidden="true"><input name="website" tabIndex={-1} autoComplete="off" /></div>
            <input className="input" name="name" placeholder={t.name} required maxLength={200} aria-label={t.name} />
            <input className="input" name="email" type="email" placeholder={t.email} maxLength={254} aria-label={t.email} />
            <input className="input" name="phone" placeholder={t.phone} maxLength={40} aria-label={t.phone} />
            <textarea className="input" name="message" rows={3} placeholder={t.message} maxLength={2000} aria-label={t.message} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="viewing" value="1" /> {t.viewing}</label>
            <button className="btn-gold w-full justify-center">{t.enquire}</button>
            <p className="text-xs text-navy-700/60">{t.privacy}</p>
          </form>
        </aside>
      </main>
    </div>
  );
}

export async function detailMetadata(lang: Lang, slug: string) {
  const [r] = await query<{ title_en: string; title_ar: string | null; description_en: string | null; description_ar: string | null; asking_rent: string }>(
    'select title_en, title_ar, description_en, description_ar, asking_rent from public_listing_by_slug($1)', [slug]);
  if (!r) return { title: 'Not found', robots: { index: false } };
  const title = lang === 'ar' && r.title_ar ? r.title_ar : r.title_en;
  return {
    title: `${title} — QAR ${Number(r.asking_rent).toLocaleString('en')}/month`,
    description: (lang === 'ar' ? r.description_ar : r.description_en)?.slice(0, 155) ?? title,
    alternates: { canonical: `${base(lang)}/${slug}`, languages: { en: `/rent/${slug}`, ar: `/ar/rent/${slug}` } },
    openGraph: { title, type: 'website', locale: lang === 'ar' ? 'ar_QA' : 'en_QA' },
  };
}
