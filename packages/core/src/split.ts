import { percentOf } from './money.js';

export type AllocationMethod = 'FIXED' | 'PERCENTAGE';
export type DestinationType = 'WALLET' | 'BENEFICIARY';

export interface SplitRule {
  id: string;
  name: string;
  destinationType: DestinationType;
  destinationId: string;
  method: AllocationMethod;
  /** FIXED: minor units. PERCENTAGE: basis points (10% = 1000). */
  value: bigint;
  /** 1 = highest, 10 = lowest */
  priority: number;
  createdAt: Date;
}

export type ItemStatus = 'PLANNED' | 'SKIPPED_INSUFFICIENT_FUNDS' | 'SKIPPED_INVALID';

export interface PlannedItem {
  ruleId: string;
  destinationType: DestinationType;
  destinationId: string;
  priority: number;
  requested: bigint;
  /** Funds that were available when this rule's turn came. */
  availableAtEvaluation: bigint;
  /** Fee expected on top (beneficiary transfers); 0 for wallets. */
  fee: bigint;
  status: ItemStatus;
}

export interface SplitPlan {
  items: PlannedItem[];
  totalPlanned: bigint;
  remaining: bigint;
}

export interface PlanInput {
  /** Original confirmed salary amount: the base for every percentage rule. */
  salary: bigint;
  /** Funds actually available for distribution (salary balance not yet allocated). */
  available: bigint;
  /** Active rules only. */
  rules: SplitRule[];
  /** Fee charged on top for a beneficiary transfer of `amount`. Defaults to zero. */
  feeFor?: (rule: SplitRule, amount: bigint) => bigint;
}

export const MIN_TRANSFER_MINOR = 100n; // HePaid minimum

export function orderRules(rules: readonly SplitRule[]): SplitRule[] {
  return [...rules].sort(
    (a, b) =>
      a.priority - b.priority ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * Deterministic split planning. Pure: no I/O.
 * - priority asc, then createdAt asc (earlier first), then id
 * - percentage base = ORIGINAL salary, never reduced by earlier rules
 * - a rule runs only if its FULL amount (+fee) fits what is left; otherwise skipped, never partial
 * - floor rounding, so the sum can never exceed `available`
 */
export function planSplit(input: PlanInput): SplitPlan {
  if (input.salary < 0n || input.available < 0n) throw new RangeError('Negative funds');
  const feeFor = input.feeFor ?? (() => 0n);
  let remaining = input.available;
  let totalPlanned = 0n;
  const items: PlannedItem[] = [];

  for (const rule of orderRules(input.rules)) {
    const requested = rule.method === 'FIXED' ? rule.value : percentOf(input.salary, Number(rule.value));
    const fee = rule.destinationType === 'BENEFICIARY' ? feeFor(rule, requested) : 0n;
    const base = {
      ruleId: rule.id,
      destinationType: rule.destinationType,
      destinationId: rule.destinationId,
      priority: rule.priority,
      requested,
      availableAtEvaluation: remaining,
      fee,
    };
    const tooSmall = rule.destinationType === 'BENEFICIARY' && requested < MIN_TRANSFER_MINOR;
    if (requested <= 0n || tooSmall) {
      items.push({ ...base, status: 'SKIPPED_INVALID' });
      continue;
    }
    const cost = requested + fee;
    if (cost > remaining) {
      items.push({ ...base, status: 'SKIPPED_INSUFFICIENT_FUNDS' });
      continue;
    }
    remaining -= cost;
    totalPlanned += cost;
    items.push({ ...base, status: 'PLANNED' });
  }
  return { items, totalPlanned, remaining };
}

export type ItemOutcome = 'SUCCEEDED' | 'PENDING' | 'FAILED' | 'SKIPPED';
export type ExecutionStatus = 'SUCCESSFUL' | 'PARTIALLY_COMPLETED' | 'FAILED' | 'PENDING';

/** FR-19 overall status. */
export function executionStatus(outcomes: readonly ItemOutcome[]): ExecutionStatus {
  if (outcomes.length === 0) return 'FAILED';
  if (outcomes.includes('PENDING')) return 'PENDING';
  const ok = outcomes.filter((o) => o === 'SUCCEEDED').length;
  if (ok === 0) return 'FAILED';
  return ok === outcomes.length ? 'SUCCESSFUL' : 'PARTIALLY_COMPLETED';
}
