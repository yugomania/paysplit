/** Money is always integer minor units (kobo) in a bigint. No floats anywhere. */
export type Currency = 'NGN';

export interface Money {
  readonly minor: bigint;
  readonly currency: Currency;
}

export const money = (minor: bigint | number | string, currency: Currency = 'NGN'): Money => {
  const v = typeof minor === 'bigint' ? minor : parseMinor(minor);
  return { minor: v, currency };
};

/** Parse an integer minor-unit value; rejects decimals, exponents, NaN, unsafe numbers. */
export function parseMinor(input: number | string): bigint {
  if (typeof input === 'number') {
    if (!Number.isSafeInteger(input)) throw new RangeError('Amount must be a safe integer of minor units');
    return BigInt(input);
  }
  if (!/^-?\d+$/.test(input)) throw new RangeError('Amount must be an integer string of minor units');
  return BigInt(input);
}

const assertSame = (a: Money, b: Money) => {
  if (a.currency !== b.currency) throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
};

export const add = (a: Money, b: Money): Money => (assertSame(a, b), { ...a, minor: a.minor + b.minor });
export const sub = (a: Money, b: Money): Money => (assertSame(a, b), { ...a, minor: a.minor - b.minor });
export const isNegative = (a: Money) => a.minor < 0n;

/** Floor(percentBasisPoints of base). 10% = 1000 bp. Integer math only, so never over-allocates. */
export function percentOf(baseMinor: bigint, basisPoints: number): bigint {
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 10_000) {
    throw new RangeError('basisPoints must be an integer between 0 and 10000');
  }
  return (baseMinor * BigInt(basisPoints)) / 10_000n;
}

/** Parse a user-entered percent string like "12.5" into basis points (max 2 decimals). */
export function percentToBasisPoints(input: string): number {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) throw new RangeError('Invalid percentage');
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  if (bp <= 0 || bp > 10_000) throw new RangeError('Percentage must be > 0 and <= 100');
  return bp;
}

/** Parse a naira string ("1,500.50") to kobo. Max 2 decimals. */
export function nairaToKobo(input: string): bigint {
  const m = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(input.replace(/,/g, '').trim());
  if (!m) throw new RangeError('Invalid amount');
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}

export function formatNaira(minor: bigint): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}₦${whole}.${frac}`;
}
