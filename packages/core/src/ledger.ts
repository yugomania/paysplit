/**
 * Double-entry ledger primitives. Entries are immutable; corrections are new postings.
 * Balances are always derived from entries, never stored/mutated.
 */
export type AccountKind =
  | 'USER_SALARY' // liability: salary money the user can still allocate/withdraw
  | 'USER_WALLET' // liability: PaySplit goal wallet (ledger-only bucket)
  | 'USER_IN_FLIGHT' // liability: reserved for a transfer awaiting a final outcome
  | 'PROVIDER_CLEARING'; // asset: what HePaid holds for us

export interface AccountRef {
  kind: AccountKind;
  /** owner user id (null for system accounts) */
  userId: string | null;
  /** goal wallet id for USER_WALLET */
  subId?: string | null;
}

export type Direction = 'DEBIT' | 'CREDIT';

export interface Entry {
  account: AccountRef;
  direction: Direction;
  amount: bigint; // always > 0
}

export interface Posting {
  reference: string; // globally unique, idempotency key for the posting
  kind: PostingKind;
  entries: Entry[];
}

export type PostingKind =
  | 'SALARY_RECEIVED'
  | 'WALLET_ALLOCATION'
  | 'WALLET_TO_SALARY'
  | 'TRANSFER_HOLD'
  | 'TRANSFER_SETTLED'
  | 'TRANSFER_RELEASED'
  | 'TRANSFER_REVERSED';

const sum = (entries: Entry[], dir: Direction) =>
  entries.filter((e) => e.direction === dir).reduce((s, e) => s + e.amount, 0n);

export function assertBalanced(p: Posting): void {
  if (p.entries.length < 2) throw new Error(`Posting ${p.reference}: needs >= 2 entries`);
  for (const e of p.entries) {
    if (e.amount <= 0n) throw new Error(`Posting ${p.reference}: entry amount must be > 0`);
  }
  const d = sum(p.entries, 'DEBIT');
  const c = sum(p.entries, 'CREDIT');
  if (d !== c) throw new Error(`Posting ${p.reference}: unbalanced (debits ${d} != credits ${c})`);
}

const user = (kind: AccountKind, userId: string, subId?: string): AccountRef => ({ kind, userId, subId: subId ?? null });
const system = (kind: AccountKind): AccountRef => ({ kind, userId: null, subId: null });

const dr = (account: AccountRef, amount: bigint): Entry => ({ account, direction: 'DEBIT', amount });
const cr = (account: AccountRef, amount: bigint): Entry => ({ account, direction: 'CREDIT', amount });

/**
 * Sign convention: for liability accounts balance = credits - debits;
 * for PROVIDER_CLEARING (asset) balance = debits - credits.
 */
export function balanceOf(entries: readonly Entry[], kind: AccountKind): bigint {
  const d = entries.filter((e) => e.direction === 'DEBIT').reduce((s, e) => s + e.amount, 0n);
  const c = entries.filter((e) => e.direction === 'CREDIT').reduce((s, e) => s + e.amount, 0n);
  return kind === 'PROVIDER_CLEARING' ? d - c : c - d;
}

export const postings = {
  salaryReceived(ref: string, userId: string, amount: bigint): Posting {
    return { reference: ref, kind: 'SALARY_RECEIVED', entries: [dr(system('PROVIDER_CLEARING'), amount), cr(user('USER_SALARY', userId), amount)] };
  },
  walletAllocation(ref: string, userId: string, walletId: string, amount: bigint): Posting {
    return { reference: ref, kind: 'WALLET_ALLOCATION', entries: [dr(user('USER_SALARY', userId), amount), cr(user('USER_WALLET', userId, walletId), amount)] };
  },
  walletToSalary(ref: string, userId: string, walletId: string, amount: bigint): Posting {
    return { reference: ref, kind: 'WALLET_TO_SALARY', entries: [dr(user('USER_WALLET', userId, walletId), amount), cr(user('USER_SALARY', userId), amount)] };
  },
  /** Reserve amount + fee so the same money cannot be allocated twice while the transfer is unresolved. */
  transferHold(ref: string, userId: string, amount: bigint, fee: bigint): Posting {
    return { reference: ref, kind: 'TRANSFER_HOLD', entries: [dr(user('USER_SALARY', userId), amount + fee), cr(user('USER_IN_FLIGHT', userId), amount + fee)] };
  },
  /** Final success: amount + fee has left the provider wallet (fee itself is kept on the transfer row). */
  transferSettled(ref: string, userId: string, amount: bigint, fee: bigint): Posting {
    return { reference: ref, kind: 'TRANSFER_SETTLED', entries: [dr(user('USER_IN_FLIGHT', userId), amount + fee), cr(system('PROVIDER_CLEARING'), amount + fee)] };
  },
  /** Failed before settlement: release hold back to salary; original hold stays untouched. */
  transferReleased(ref: string, userId: string, amount: bigint, fee: bigint): Posting {
    return { reference: ref, kind: 'TRANSFER_RELEASED', entries: [dr(user('USER_IN_FLIGHT', userId), amount + fee), cr(user('USER_SALARY', userId), amount + fee)] };
  },
  /** Reversed after settlement: provider returned funds, credit user salary from clearing. */
  transferReversed(ref: string, userId: string, amount: bigint, fee: bigint): Posting {
    return { reference: ref, kind: 'TRANSFER_REVERSED', entries: [dr(system('PROVIDER_CLEARING'), amount + fee), cr(user('USER_SALARY', userId), amount + fee)] };
  },
};

