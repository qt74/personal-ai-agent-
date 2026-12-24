/** English / Arabic dictionary. Arabic renders RTL; numbers keep Latin digits for financial clarity. */
export type Locale = 'en' | 'ar';

const en = {
  appName: 'Real Estate Intelligence OS',
  appShort: 'REIOS',
  syntheticBanner: 'SYNTHETIC DATA — generated for development. No figure on this screen is real.',
  nav: {
    dashboard: 'Command Center', properties: 'Properties', leases: 'Leases', finance: 'Collections',
    reconciliation: 'Reconciliation', bank: 'Banking', maintenance: 'Maintenance', marketplace: 'Listings',
    alerts: 'Alerts', audit: 'Audit Trail', signOut: 'Sign out', publicSite: 'Public site',
  },
  kpi: {
    properties: 'Properties', units: 'Units', occupancy: 'Occupancy', vacant: 'Vacant units',
    activeLeases: 'Active leases', expiring: 'Expiring ≤ 90 days', expected: 'Expected rent (month)',
    collected: 'Collected (month)', bankConfirmed: 'Bank-confirmed (month)', outstanding: 'Outstanding rent',
    unreconciled: 'Not yet bank-confirmed', returnedCheques: 'Returned cheques', expenses: 'Operating expenses (YTD)',
    noi: 'Net operating income (YTD)', cashInHand: 'Cash not deposited',
  },
  common: {
    search: 'Search', all: 'All', status: 'Status', amount: 'Amount', date: 'Date', entity: 'Legal entity',
    property: 'Property', unit: 'Unit', tenant: 'Tenant', view: 'View', save: 'Save', apply: 'Apply',
    none: 'Nothing to show.', period: 'Period', from: 'From', to: 'To', total: 'Total', export: 'Export CSV',
    evidence: 'Evidence', count: 'Count', language: 'العربية',
  },
};

const ar: typeof en = {
  appName: 'نظام الذكاء العقاري',
  appShort: 'نظام العقار',
  syntheticBanner: 'بيانات تجريبية — مُولّدة لأغراض التطوير. لا يوجد رقم حقيقي في هذه الشاشة.',
  nav: {
    dashboard: 'مركز القيادة', properties: 'العقارات', leases: 'العقود', finance: 'التحصيل',
    reconciliation: 'المطابقة', bank: 'البنوك', maintenance: 'الصيانة', marketplace: 'الإعلانات',
    alerts: 'التنبيهات', audit: 'سجل التدقيق', signOut: 'تسجيل الخروج', publicSite: 'الموقع العام',
  },
  kpi: {
    properties: 'العقارات', units: 'الوحدات', occupancy: 'نسبة الإشغال', vacant: 'وحدات شاغرة',
    activeLeases: 'عقود سارية', expiring: 'تنتهي خلال 90 يومًا', expected: 'الإيجار المتوقع (الشهر)',
    collected: 'المُحصّل (الشهر)', bankConfirmed: 'المؤكد بنكيًا (الشهر)', outstanding: 'إيجارات مستحقة',
    unreconciled: 'غير مؤكد بنكيًا', returnedCheques: 'شيكات مرتجعة', expenses: 'المصروفات التشغيلية (منذ بداية السنة)',
    noi: 'صافي الدخل التشغيلي (منذ بداية السنة)', cashInHand: 'نقد غير مودع',
  },
  common: {
    search: 'بحث', all: 'الكل', status: 'الحالة', amount: 'المبلغ', date: 'التاريخ', entity: 'الكيان القانوني',
    property: 'العقار', unit: 'الوحدة', tenant: 'المستأجر', view: 'عرض', save: 'حفظ', apply: 'تطبيق',
    none: 'لا توجد بيانات.', period: 'الفترة', from: 'من', to: 'إلى', total: 'الإجمالي', export: 'تصدير CSV',
    evidence: 'الدليل', count: 'العدد', language: 'English',
  },
};

export const dictionaries = { en, ar };
export type Dictionary = typeof en;
export const dir = (locale: Locale) => (locale === 'ar' ? 'rtl' : 'ltr');

const CATEGORY_AR: Record<string, string> = {
  commercial_complex: 'مجمع تجاري', residential_building: 'مبنى سكني', apartment: 'شقة', retail_shop: 'محل تجاري',
  villa: 'فيلا', office: 'مكتب', land: 'أرض', short_term_rental: 'إيجار قصير الأجل', warehouse: 'مستودع', other: 'أخرى',
};
export const categoryLabel = (code: string, locale: Locale) =>
  locale === 'ar' ? CATEGORY_AR[code] ?? code : code.replace(/_/g, ' ');

/** Data-quality notes and count suffixes shown on the dashboard. */
export const dataQualityLabel = (item: { code: string; count?: number }, locale: Locale) => {
  const n = item.count ?? 0;
  if (locale === 'ar') {
    switch (item.code) {
      case 'feeds_not_connected': return `${n} حساب بنكي نشط بلا ربط مباشر: إجماليات البنك تشمل الكشوف المستوردة فقط.`;
      case 'no_bank_transactions': return 'لم تُستورد حركات بنكية لهذه الفترة، لذا لم يُؤكَّد أي مبلغ مقابل البنك.';
      case 'nothing_matched': return 'لم يُطابَق أي تحصيل في هذه الفترة مع حركة بنكية.';
    }
  }
  switch (item.code) {
    case 'feeds_not_connected': return `${n} active bank account(s) have no connected feed: bank totals cover only imported statements.`;
    case 'no_bank_transactions': return 'No bank transactions were imported for this period, so nothing could be confirmed against a bank.';
    case 'nothing_matched': return 'No collections in this period have been matched to a bank transaction.';
    default: return item.code;
  }
};
export const countLabel = (n: number, kind: 'receipts' | 'cheques', locale: Locale) =>
  locale === 'ar' ? `${n} ${kind === 'receipts' ? 'إيصال' : 'شيك'}` : `${n} ${kind}`;
