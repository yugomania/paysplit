import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  assertBalanced,
  balanceOf,
  canMoveMoney,
  expectedDateInMonth,
  nextExpectedDate,
  nextTransferStatus,
  postings,
  type Entry,
  type Posting,
} from '../src/index.js';

const U = 'user1';
const all = (ps: Posting[]) => ps.flatMap((p) => p.entries);
const bal = (es: Entry[], kind: Entry['account']['kind'], sub?: string) =>
  balanceOf(
    es.filter((e) => e.account.kind === kind && (sub === undefined || e.account.subId === sub)),
    kind,
  );

describe('ledger', () => {
  it('every posting balances and rejects bad entries', () => {
    for (const p of [
      postings.salaryReceived('a', U, 100n),
      postings.walletAllocation('b', U, 'w1', 10n),
      postings.walletToSalary('c', U, 'w1', 5n),
      postings.transferHold('d', U, 20n, 2n),
      postings.transferSettled('e', U, 20n, 2n),
      postings.transferReleased('f', U, 20n, 2n),
    ]) assertBalanced(p);
    expect(() => assertBalanced({ reference: 'x', kind: 'SALARY_RECEIVED', entries: [{ account: { kind: 'USER_SALARY', userId: U }, direction: 'CREDIT', amount: 1n }, { account: { kind: 'PROVIDER_CLEARING', userId: null }, direction: 'DEBIT', amount: 2n }] })).toThrow();
  });

  it('salary -> wallet + transfer success keeps user liabilities == provider clearing', () => {
    const es = all([
      postings.salaryReceived('s', U, 1000n),
      postings.walletAllocation('a', U, 'w1', 300n),
      postings.transferHold('h', U, 400n, 10n),
    ]);
    // in flight: money is reserved but still at the provider
    const liabilities = () => bal(es, 'USER_SALARY') + bal(es, 'USER_WALLET') + bal(es, 'USER_IN_FLIGHT');
    expect(bal(es, 'USER_SALARY')).toBe(290n);
    expect(bal(es, 'USER_IN_FLIGHT')).toBe(410n);
    expect(liabilities()).toBe(bal(es, 'PROVIDER_CLEARING'));
    es.push(...postings.transferSettled('t', U, 400n, 10n).entries);
    expect(bal(es, 'USER_IN_FLIGHT')).toBe(0n);
    expect(liabilities()).toBe(bal(es, 'PROVIDER_CLEARING')); // 590 both sides
    expect(bal(es, 'PROVIDER_CLEARING')).toBe(590n);
  });

  it('failed transfer releases funds back to salary (reversal, not mutation)', () => {
    const es = all([postings.salaryReceived('s', U, 1000n), postings.transferHold('h', U, 400n, 0n), postings.transferReleased('r', U, 400n, 0n)]);
    expect(bal(es, 'USER_SALARY')).toBe(1000n);
    expect(bal(es, 'USER_IN_FLIGHT')).toBe(0n);
  });

  it('post-settlement transfer reversal credits salary from provider clearing', () => {
    const es = all([
      postings.salaryReceived('s', U, 1000n),
      postings.transferHold('h', U, 400n, 10n),
      postings.transferSettled('t', U, 400n, 10n),
      postings.transferReversed('rev', U, 400n, 10n),
    ]);
    expect(bal(es, 'USER_SALARY')).toBe(1000n);
    expect(bal(es, 'USER_IN_FLIGHT')).toBe(0n);
    expect(bal(es, 'PROVIDER_CLEARING')).toBe(1000n);
  });

  it('property: any sequence of valid postings leaves ledger balanced and non-negative', () => {
    fc.assert(
      fc.property(fc.array(fc.bigInt({ min: 1n, max: 1_000n }), { minLength: 1, maxLength: 30 }), (amts) => {
        const es: Entry[] = [...postings.salaryReceived('s0', U, 10_000_000n).entries];
        amts.forEach((a, i) => {
          if (bal(es, 'USER_SALARY') >= a) es.push(...postings.walletAllocation(`a${i}`, U, 'w', a).entries);
        });
        const d = es.filter((e) => e.direction === 'DEBIT').reduce((s, e) => s + e.amount, 0n);
        const c = es.filter((e) => e.direction === 'CREDIT').reduce((s, e) => s + e.amount, 0n);
        expect(d).toBe(c);
        expect(bal(es, 'USER_SALARY')).toBeGreaterThanOrEqual(0n);
        expect(bal(es, 'USER_SALARY') + bal(es, 'USER_WALLET')).toBe(bal(es, 'PROVIDER_CLEARING'));
      }),
    );
  });
});

describe('transfer status machine', () => {
  it('moves forward, never regresses, allows success -> reversed', () => {
    expect(nextTransferStatus('PENDING', 'PROCESSING')).toBe('PROCESSING');
    expect(nextTransferStatus('PROCESSING', 'PENDING')).toBe('PROCESSING');
    expect(nextTransferStatus('SUCCEEDED', 'PENDING')).toBe('SUCCEEDED');
    expect(nextTransferStatus('FAILED', 'SUCCEEDED')).toBe('FAILED');
    expect(nextTransferStatus('SUCCEEDED', 'REVERSED')).toBe('REVERSED');
    expect(nextTransferStatus('UNCERTAIN', 'PENDING')).toBe('PENDING');
  });
});

describe('eligibility + dates', () => {
  it('requires verified email AND approved KYC', () => {
    expect(canMoveMoney('APPROVED', true)).toBe(true);
    expect(canMoveMoney('APPROVED', false)).toBe(false);
    expect(canMoveMoney('PENDING_REVIEW', true)).toBe(false);
  });
  it('clamps expected day to the last day of the month', () => {
    expect(expectedDateInMonth(2027, 1, 31).toISOString().slice(0, 10)).toBe('2027-02-28');
    expect(expectedDateInMonth(2028, 1, 31).toISOString().slice(0, 10)).toBe('2028-02-29');
    expect(nextExpectedDate(new Date('2026-12-11T10:00:00Z'), 25).toISOString().slice(0, 10)).toBe('2026-12-25');
    expect(nextExpectedDate(new Date('2026-12-26T10:00:00Z'), 25).toISOString().slice(0, 10)).toBe('2027-01-25');
  });
});
