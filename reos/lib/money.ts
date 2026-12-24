/**
 * Money handling. Amounts are decimal(18,2) in PostgreSQL and arrive as strings;
 * they are never parsed into a JavaScript float for arithmetic. All maths happens
 * on integer minor units (dirhams for QAR), so totals are exact.
 */
export type Minor = bigint;

const SCALE = 2;

export function toMinor(value: string | number | null | undefined): Minor {
  if (value === null || value === undefined || value === '') return 0n;
  const text = typeof value === 'number' ? value.toFixed(SCALE) : value.trim();
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [whole, fraction = ''] = unsigned.split('.');
  if (!/^\d*$/.test(whole) || !/^\d*$/.test(fraction)) {
    throw new Error(`Not a decimal amount: ${value}`);
  }
  const padded = (fraction + '00').slice(0, SCALE);
  const result = BigInt(whole || '0') * 100n + BigInt(padded || '0');
  return negative ? -result : result;
}

export function toDecimalString(minor: Minor): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

export function sumMinor(values: Array<string | number | null | undefined>): Minor {
  return values.reduce<Minor>((total, v) => total + toMinor(v), 0n);
}

/** Formats for display. Grouping only; never used for arithmetic. */
export function formatMoney(
  value: string | number | Minor | null | undefined,
  currency = 'QAR',
  locale: 'en' | 'ar' = 'en',
): string {
  const minor = typeof value === 'bigint' ? value : toMinor(value as string | number | null);
  const asNumber = Number(toDecimalString(minor));
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-QA-u-nu-latn' : 'en-QA', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(asNumber);
}

export function formatPercent(value: number, locale: 'en' | 'ar' = 'en', digits = 1): string {
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-QA-u-nu-latn' : 'en-QA', {
    style: 'percent',
    maximumFractionDigits: digits,
  }).format(value);
}

/** Compact display for summary tables (e.g. "QAR 22.24M"). Never used where exact figures matter. */
export function formatCompactMoney(value: string | number | null | undefined, locale: 'en' | 'ar' = 'en'): string {
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-QA-u-nu-latn' : 'en-QA', {
    style: 'currency', currency: 'QAR', notation: 'compact', maximumFractionDigits: 2,
  }).format(Number(toDecimalString(toMinor(value as string | number | null))));
}
