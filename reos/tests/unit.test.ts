import { describe, expect, it } from 'vitest';
import { formatMoney, sumMinor, toDecimalString, toMinor } from '@/lib/money';
import { buildSchedule } from '@/lib/leases';
import { parseStatementCsv } from '@/lib/banking';
import { base32Decode, base32Encode, generateSecret, totp, verifyTotp } from '@/lib/totp';

describe('money', () => {
  it('parses decimals exactly into minor units', () => {
    expect(toMinor('1000000.00')).toBe(100000000n);
    expect(toMinor('0.1')).toBe(10n);
    expect(toMinor('-50.05')).toBe(-5005n);
    expect(toMinor('12')).toBe(1200n);
  });
  it('avoids floating-point drift when summing', () => {
    // 0.1 + 0.2 in floats is 0.30000000000000004
    expect(toDecimalString(sumMinor(['0.10', '0.20']))).toBe('0.30');
    const many = Array.from({ length: 10_000 }, () => '0.01');
    expect(toDecimalString(sumMinor(many))).toBe('100.00');
  });
  it('rejects non-numeric input', () => {
    expect(() => toMinor('12a')).toThrow();
    expect(() => toMinor('1,000')).toThrow();
  });
  it('round-trips', () => {
    for (const v of ['0.00', '1.05', '-999999999.99', '950000.00']) expect(toDecimalString(toMinor(v))).toBe(v);
  });
  it('formats QAR in Arabic with Latin digits', () => {
    expect(formatMoney('1234.5', 'QAR', 'ar')).toMatch(/1,234\.50/);
  });
});

describe('lease schedule', () => {
  it('generates twelve monthly charges plus a deposit for a one-year lease', () => {
    const s = buildSchedule({ startDate: '2026-01-01', endDate: '2026-12-31', rentAmount: '10000.00',
      paymentFrequency: 'monthly', securityDeposit: '10000.00' });
    expect(s.filter((c) => c.chargeType === 'rent')).toHaveLength(12);
    expect(s.filter((c) => c.chargeType === 'security_deposit')).toHaveLength(1);
    expect(toDecimalString(sumMinor(s.filter((c) => c.chargeType === 'rent').map((c) => c.amount)))).toBe('120000.00');
  });
  it('handles quarterly payments and month-end starts without skipping months', () => {
    const q = buildSchedule({ startDate: '2026-01-31', endDate: '2027-01-30', rentAmount: '30000', paymentFrequency: 'quarterly' });
    expect(q.map((c) => c.dueDate)).toEqual(['2026-01-31', '2026-04-30', '2026-07-31', '2026-10-31']);
  });
  it('applies annual escalation exactly from the second lease year', () => {
    const s = buildSchedule({ startDate: '2026-01-01', endDate: '2027-12-31', rentAmount: '10000.00',
      paymentFrequency: 'annual', escalationPercent: 5 });
    expect(s.map((c) => c.amount)).toEqual(['10000.00', '10500.00']);
  });
  it('uses the payment day when given', () => {
    const s = buildSchedule({ startDate: '2026-03-01', endDate: '2026-05-31', rentAmount: '1', paymentFrequency: 'monthly', paymentDay: 5 });
    expect(s.map((c) => c.dueDate)).toEqual(['2026-03-05', '2026-04-05', '2026-05-05']);
  });
  it('refuses an end date before the start', () => {
    expect(() => buildSchedule({ startDate: '2026-02-01', endDate: '2026-01-01', rentAmount: '1', paymentFrequency: 'monthly' })).toThrow();
  });
});

describe('bank statement CSV', () => {
  it('reads amount and credit/debit layouts and dd/mm/yyyy dates', () => {
    const a = parseStatementCsv('Value Date,Description,Amount,Reference\n2026-11-03,"IBFT JOHN, SMITH",12000.00,R-1\n');
    expect(a.rows[0]).toMatchObject({ valueDate: '2026-11-03', amount: '12000.00', description: 'IBFT JOHN, SMITH', reference: 'R-1' });
    const b = parseStatementCsv('Date,Narrative,Debit,Credit\n03/11/2026,CASH DEP,,"5,000.00"\n04/11/2026,KAHRAMAA,250.50,\n');
    expect(b.rows.map((r) => r.amount)).toEqual(['5000.00', '-250.50']);
    expect(b.rows[0].valueDate).toBe('2026-11-03');
  });
  it('reports unreadable rows instead of guessing', () => {
    const r = parseStatementCsv('Date,Description,Amount\nnot-a-date,X,10\n2026-01-01,Y,abc\n');
    expect(r.rows).toHaveLength(0);
    expect(r.problems).toHaveLength(2);
  });
  it('refuses a file without required columns', () => {
    expect(parseStatementCsv('foo,bar\n1,2\n').problems.length).toBeGreaterThan(0);
  });
});

describe('TOTP', () => {
  it('matches the RFC 6238 SHA-1 test vector', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(totp(secret, 59_000)).toBe('287082');
    expect(totp(secret, 1_111_111_109_000)).toBe('081804');
  });
  it('accepts one step of drift and rejects malformed codes', () => {
    const s = generateSecret();
    const now = Date.now();
    expect(verifyTotp(s, totp(s, now - 30_000), now)).toBe(true);
    expect(verifyTotp(s, '12345', now)).toBe(false);
    expect(base32Decode(base32Encode(Buffer.from('abc'))).toString()).toBe('abc');
  });
});

describe('clientIp (forged X-Forwarded-For)', async () => {
  const { clientIp } = await import('@/lib/http');
  const req = (xff?: string) => ({ headers: new Headers(xff ? { 'x-forwarded-for': xff } : {}) }) as never;
  it('uses the entry appended by our proxy, not a client-supplied one', () => {
    expect(clientIp(req('6.6.6.6, 203.0.113.7'))).toBe('203.0.113.7');
    expect(clientIp(req('203.0.113.7'))).toBe('203.0.113.7');
    expect(clientIp(req())).toBeNull();
  });
});

describe('pagination', async () => {
  const { pageOf, PAGE_SIZE } = await import('@/components/ui');
  it('clamps bad input to page 1 and computes offsets', () => {
    expect(pageOf(undefined)).toEqual({ page: 1, offset: 0, limit: PAGE_SIZE });
    expect(pageOf('-4').page).toBe(1);
    expect(pageOf('abc').page).toBe(1);
    expect(pageOf('3').offset).toBe(2 * PAGE_SIZE);
    expect(pageOf('99999999').page).toBe(10_000);
  });
});
