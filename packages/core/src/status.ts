/** Transfer state machine. Terminal states never regress (out-of-order webhook safe). */
export type TransferStatus = 'QUEUED' | 'UNCERTAIN' | 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'REVERSED';

const RANK: Record<TransferStatus, number> = {
  QUEUED: 0,
  UNCERTAIN: 1,
  PENDING: 2,
  PROCESSING: 3,
  SUCCEEDED: 4,
  FAILED: 4,
  REVERSED: 5,
};

export const isTerminal = (s: TransferStatus) => s === 'SUCCEEDED' || s === 'FAILED' || s === 'REVERSED';

/** Returns the status to store given the current one and an incoming observation. */
export function nextTransferStatus(current: TransferStatus, incoming: TransferStatus): TransferStatus {
  if (current === incoming) return current;
  // A bank can send back a transfer that earlier succeeded.
  if (current === 'SUCCEEDED' && incoming === 'REVERSED') return 'REVERSED';
  if (isTerminal(current)) return current;
  return RANK[incoming] >= RANK[current] ? incoming : current;
}

export type KycStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'PENDING_REVIEW'
  | 'ACTION_REQUIRED'
  | 'APPROVED'
  | 'REJECTED'
  | 'REVERIFICATION_REQUIRED';

export const canMoveMoney = (kyc: KycStatus, emailVerified: boolean) => emailVerified && kyc === 'APPROVED';

/** Expected salary day (1-31) -> date in a month, clamped to the month's last day. */
export function expectedDateInMonth(year: number, monthIndex0: number, day: number): Date {
  const last = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, monthIndex0, Math.min(day, last)));
}

export function nextExpectedDate(from: Date, day: number): Date {
  const y = from.getUTCFullYear();
  const m = from.getUTCMonth();
  const startOfToday = Date.UTC(y, m, from.getUTCDate());
  const thisMonth = expectedDateInMonth(y, m, day);
  return thisMonth.getTime() >= startOfToday ? thisMonth : expectedDateInMonth(y, m + 1, day);
}
