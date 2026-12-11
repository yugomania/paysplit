import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  executionStatus,
  formatNaira,
  nairaToKobo,
  percentOf,
  percentToBasisPoints,
  planSplit,
  type SplitRule,
} from '../src/index.js';

const rule = (o: Partial<SplitRule> & { id: string }): SplitRule => ({
  name: o.id,
  destinationType: 'WALLET',
  destinationId: `d_${o.id}`,
  method: 'FIXED',
  value: 0n,
  priority: 5,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...o,
});

const SALARY = nairaToKobo('600000'); // the brief's example: 600,000

describe('money', () => {
  it('parses and formats naira without floats', () => {
    expect(nairaToKobo('1,500.5')).toBe(150050n);
    expect(formatNaira(150050n)).toBe('₦1,500.50');
    expect(() => nairaToKobo('1.234')).toThrow();
    expect(() => nairaToKobo('-5')).toThrow();
  });
  it('percent is basis points with floor rounding', () => {
    expect(percentToBasisPoints('10')).toBe(1000);
    expect(percentToBasisPoints('12.5')).toBe(1250);
    expect(percentOf(100n, 3333)).toBe(33n); // floors
    expect(() => percentToBasisPoints('0')).toThrow();
    expect(() => percentToBasisPoints('100.01')).toThrow();
  });
});

describe('planSplit — the brief example', () => {
  const rules = [
    rule({ id: 'tithe', method: 'PERCENTAGE', value: 1000n, priority: 1 }),
    rule({ id: 'mother', destinationType: 'BENEFICIARY', value: nairaToKobo('100000'), priority: 2 }),
    rule({ id: 'brother', destinationType: 'BENEFICIARY', value: nairaToKobo('50000'), priority: 3 }),
    rule({ id: 'savings', value: nairaToKobo('200000'), priority: 4 }),
  ];
  it('allocates 10% + 100k + 50k + 200k and leaves 190k', () => {
    const p = planSplit({ salary: SALARY, available: SALARY, rules });
    expect(p.items.map((i) => i.status)).toEqual(Array(4).fill('PLANNED'));
    expect(p.items[0]!.requested).toBe(nairaToKobo('60000'));
    expect(p.totalPlanned).toBe(nairaToKobo('410000'));
    expect(p.remaining).toBe(nairaToKobo('190000'));
  });
  it('percentage base is the ORIGINAL salary even after earlier rules', () => {
    const p = planSplit({
      salary: SALARY,
      available: SALARY,
      rules: [rule({ id: 'a', value: nairaToKobo('300000'), priority: 1 }), rule({ id: 'b', method: 'PERCENTAGE', value: 5000n, priority: 2 })],
    });
    expect(p.items[1]!.requested).toBe(nairaToKobo('300000')); // 50% of 600k, not of 300k
  });
});

describe('planSplit — insufficient funds, ordering, ties', () => {
  it('skips (never partial) and keeps evaluating lower priorities', () => {
    const p = planSplit({
      salary: 1000n,
      available: 1000n,
      rules: [
        rule({ id: 'big', value: 900n, priority: 1 }),
        rule({ id: 'toobig', value: 200n, priority: 2 }),
        rule({ id: 'fits', value: 100n, priority: 3 }),
      ],
    });
    expect(p.items.map((i) => [i.ruleId, i.status])).toEqual([
      ['big', 'PLANNED'],
      ['toobig', 'SKIPPED_INSUFFICIENT_FUNDS'],
      ['fits', 'PLANNED'],
    ]);
    expect(p.items[1]!.requested).toBe(200n);
    expect(p.items[1]!.availableAtEvaluation).toBe(100n);
    expect(p.remaining).toBe(0n);
  });
  it('ties: earlier-created rule goes first', () => {
    const p = planSplit({
      salary: 100n,
      available: 100n,
      rules: [
        rule({ id: 'late', value: 80n, createdAt: new Date('2026-02-01Z') }),
        rule({ id: 'early', value: 80n, createdAt: new Date('2026-01-01Z') }),
      ],
    });
    expect(p.items.map((i) => [i.ruleId, i.status])).toEqual([
      ['early', 'PLANNED'],
      ['late', 'SKIPPED_INSUFFICIENT_FUNDS'],
    ]);
  });
  it('accounts for transfer fee on beneficiaries only', () => {
    const p = planSplit({
      salary: 1_000_000n,
      available: 1_000_000n,
      feeFor: () => 5_000n,
      rules: [
        rule({ id: 'w', value: 500_000n, priority: 1 }),
        rule({ id: 'b', destinationType: 'BENEFICIARY', value: 496_000n, priority: 2 }),
      ],
    });
    expect(p.items[1]!.status).toBe('SKIPPED_INSUFFICIENT_FUNDS'); // 496k + 5k fee > 500k left
  });
  it('rejects beneficiary amounts below the provider minimum', () => {
    const p = planSplit({ salary: 1000n, available: 1000n, rules: [rule({ id: 'b', destinationType: 'BENEFICIARY', value: 50n })] });
    expect(p.items[0]!.status).toBe('SKIPPED_INVALID');
  });
});

describe('planSplit — properties', () => {
  const ruleArb = fc.record({
    id: fc.uuid(),
    method: fc.constantFrom<'FIXED' | 'PERCENTAGE'>('FIXED', 'PERCENTAGE'),
    value: fc.bigInt({ min: 1n, max: 10_000n }),
    priority: fc.integer({ min: 1, max: 10 }),
    dest: fc.constantFrom<'WALLET' | 'BENEFICIARY'>('WALLET', 'BENEFICIARY'),
    ts: fc.integer({ min: 1_700_000_000_000, max: 1_800_000_000_000 }),
  });
  it('never allocates more than available; total + remaining == available; deterministic', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10_000_000_000n }), fc.bigInt({ min: 0n, max: 10_000_000_000n }), fc.array(ruleArb, { maxLength: 12 }), (salary, avail, rs) => {
        const rules = rs.map((r) =>
          rule({ id: r.id, method: r.method, value: r.value, priority: r.priority, destinationType: r.dest, createdAt: new Date(r.ts) }),
        );
        const feeFor = (_: SplitRule, a: bigint) => a / 100n;
        const p1 = planSplit({ salary, available: avail, rules, feeFor });
        const p2 = planSplit({ salary, available: avail, rules: [...rules].reverse(), feeFor });
        expect(p1.totalPlanned <= avail).toBe(true);
        expect(p1.totalPlanned + p1.remaining).toBe(avail);
        expect(p1).toEqual(p2); // input order must not matter
      }),
    );
  });
});

describe('executionStatus', () => {
  it('maps outcomes per FR-19', () => {
    expect(executionStatus(['SUCCEEDED', 'SUCCEEDED'])).toBe('SUCCESSFUL');
    expect(executionStatus(['SUCCEEDED', 'SKIPPED'])).toBe('PARTIALLY_COMPLETED');
    expect(executionStatus(['SUCCEEDED', 'FAILED'])).toBe('PARTIALLY_COMPLETED');
    expect(executionStatus(['SKIPPED', 'FAILED'])).toBe('FAILED');
    expect(executionStatus(['SUCCEEDED', 'PENDING'])).toBe('PENDING');
    expect(executionStatus([])).toBe('FAILED');
  });
});
