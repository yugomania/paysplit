import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  add,
  executionStatus,
  formatNaira,
  money,
  nairaToKobo,
  parseMinor,
  percentOf,
  percentToBasisPoints,
  planSplit,
  sub,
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
    expect(() => nairaToKobo('abc')).toThrow();
    expect(() => nairaToKobo('')).toThrow();
  });

  it('rejects floating-point and unsafe integer minor amounts', () => {
    expect(() => parseMinor(10.5)).toThrow();
    expect(() => parseMinor(Number.NaN)).toThrow();
    expect(() => parseMinor(Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => parseMinor('12.34')).toThrow();
  });

  it('handles large bigint amounts beyond Number.MAX_SAFE_INTEGER accurately', () => {
    const huge = 90_000_000_000_000_001n; // > 2^53 - 1
    const a = money(huge, 'NGN');
    const b = money(10_000_000_000_000_002n, 'NGN');
    expect(add(a, b).minor).toBe(100_000_000_000_000_003n);
    expect(sub(a, b).minor).toBe(79_999_999_999_999_999n);
    expect(percentOf(huge, 1000)).toBe(9_000_000_000_000_000n);
  });

  it('percent is basis points with floor rounding', () => {
    expect(percentToBasisPoints('10')).toBe(1000);
    expect(percentToBasisPoints('12.5')).toBe(1250);
    expect(percentOf(100n, 3333)).toBe(33n); // floors
    expect(() => percentToBasisPoints('0')).toThrow();
    expect(() => percentToBasisPoints('-10')).toThrow();
    expect(() => percentToBasisPoints('100.01')).toThrow();
  });
});

describe('planSplit — zero, negative, and large amounts', () => {
  it('rejects negative salary or negative available funds', () => {
    expect(() => planSplit({ salary: -1n, available: 0n, rules: [] })).toThrow();
    expect(() => planSplit({ salary: 0n, available: -1n, rules: [] })).toThrow();
  });

  it('skips zero-value rules and handles zero available funds without over-allocating', () => {
    const p = planSplit({
      salary: 0n,
      available: 0n,
      rules: [
        rule({ id: 'zero', value: 0n, priority: 1 }),
        rule({ id: 'pct', method: 'PERCENTAGE', value: 1000n, priority: 2 }),
      ],
    });
    expect(p.items.map((i) => i.status)).toEqual(['SKIPPED_INVALID', 'SKIPPED_INVALID']);
    expect(p.totalPlanned).toBe(0n);
    expect(p.remaining).toBe(0n);
  });

  it('preserves exact bigint precision on large salary splits', () => {
    const hugeSalary = 100_000_000_000_000_005n;
    const p = planSplit({
      salary: hugeSalary,
      available: hugeSalary,
      rules: [
        rule({ id: 'p1', method: 'PERCENTAGE', value: 3333n, priority: 1 }),
        rule({ id: 'p2', method: 'FIXED', value: 10_000_000_000_000_000n, priority: 2 }),
      ],
    });
    expect(p.totalPlanned + p.remaining).toBe(hugeSalary);
    expect(p.totalPlanned <= hugeSalary).toBe(true);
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

describe('Prompt 08 Phase H — PRD Scenarios 1 & 2', () => {
  const scenarioRules: SplitRule[] = [
    rule({ id: 'rent', name: 'Rent Wallet', destinationType: 'WALLET', method: 'PERCENTAGE', value: 1000n, priority: 1 }),
    rule({ id: 'mother', name: 'Mother Beneficiary', destinationType: 'BENEFICIARY', method: 'FIXED', value: nairaToKobo('100000'), priority: 2 }),
    rule({ id: 'brother', name: 'Brother Beneficiary', destinationType: 'BENEFICIARY', method: 'FIXED', value: nairaToKobo('50000'), priority: 3 }),
    rule({ id: 'savings', name: 'Savings Wallet', destinationType: 'WALLET', method: 'FIXED', value: nairaToKobo('200000'), priority: 4 }),
  ];

  it('Scenario 1: NGN 600,000 allocates 410,000 and leaves 190,000 remaining', () => {
    const sal = nairaToKobo('600000');
    const p = planSplit({ salary: sal, available: sal, rules: scenarioRules });
    expect(p.items.map((i) => [i.ruleId, i.requested, i.status])).toEqual([
      ['rent', nairaToKobo('60000'), 'PLANNED'],
      ['mother', nairaToKobo('100000'), 'PLANNED'],
      ['brother', nairaToKobo('50000'), 'PLANNED'],
      ['savings', nairaToKobo('200000'), 'PLANNED'],
    ]);
    expect(p.totalPlanned).toBe(nairaToKobo('410000'));
    expect(p.remaining).toBe(nairaToKobo('190000'));
    expect(executionStatus(p.items.map(() => 'SUCCEEDED'))).toBe('SUCCESSFUL');
  });

  it('Scenario 2: NGN 250,000 skips Savings Wallet (insufficient funds) and allocates 175,000 with 75,000 remaining', () => {
    const sal = nairaToKobo('250000');
    const p = planSplit({ salary: sal, available: sal, rules: scenarioRules });
    expect(p.items.map((i) => [i.ruleId, i.requested, i.status])).toEqual([
      ['rent', nairaToKobo('25000'), 'PLANNED'],
      ['mother', nairaToKobo('100000'), 'PLANNED'],
      ['brother', nairaToKobo('50000'), 'PLANNED'],
      ['savings', nairaToKobo('200000'), 'SKIPPED_INSUFFICIENT_FUNDS'],
    ]);
    expect(p.totalPlanned).toBe(nairaToKobo('175000'));
    expect(p.remaining).toBe(nairaToKobo('75000'));
    expect(
      executionStatus(p.items.map((i) => (i.status === 'PLANNED' ? 'SUCCEEDED' : 'SKIPPED'))),
    ).toBe('PARTIALLY_COMPLETED');
  });
});
