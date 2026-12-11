import { and, eq, isNull, sql } from 'drizzle-orm';
import { assertBalanced, type AccountKind, type Posting } from '@paysplit/core';
import { db, ledgerAccounts, ledgerEntries, ledgerTransactions } from './db';

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function getOrCreateAccount(
  tx: DbTx,
  kind: AccountKind,
  userId: string | null,
  subId: string | null = null,
): Promise<string> {
  const conds = [eq(ledgerAccounts.kind, kind), eq(ledgerAccounts.currency, 'NGN')];
  conds.push(userId ? eq(ledgerAccounts.userId, userId) : isNull(ledgerAccounts.userId));
  conds.push(subId ? eq(ledgerAccounts.subId, subId) : isNull(ledgerAccounts.subId));

  const [existing] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(...conds))
    .limit(1);

  if (existing) return existing.id;

  const [created] = await tx
    .insert(ledgerAccounts)
    .values({ kind, userId, subId, currency: 'NGN' })
    .onConflictDoNothing()
    .returning({ id: ledgerAccounts.id });

  if (created) return created.id;

  const [after] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(...conds))
    .limit(1);

  if (!after) throw new Error(`Failed to resolve ledger account ${kind}`);
  return after.id;
}

/** Acquires a row-level lock on the user's USER_SALARY account to serialize all balance-moving operations. */
export async function lockUserSalaryAccount(tx: DbTx, userId: string): Promise<string> {
  const id = await getOrCreateAccount(tx, 'USER_SALARY', userId, null);
  await tx.execute(sql`SELECT id FROM ledger_accounts WHERE id = ${id} FOR UPDATE`);
  return id;
}

export async function getAccountBalanceMinor(tx: DbTx | typeof db, accountId: string, kind: AccountKind): Promise<bigint> {
  const [row] = await tx
    .select({
      debits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
      credits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.accountId, accountId));

  const d = BigInt(row?.debits ?? '0');
  const c = BigInt(row?.credits ?? '0');
  return kind === 'PROVIDER_CLEARING' ? d - c : c - d;
}

export async function getUserBalances(tx: DbTx | typeof db, userId: string): Promise<{
  salaryAvailableMinor: bigint;
  inFlightMinor: bigint;
  totalWalletsMinor: bigint;
  walletBalances: Record<string, bigint>;
}> {
  const rows = await tx
    .select({
      kind: ledgerAccounts.kind,
      subId: ledgerAccounts.subId,
      debits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
      credits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
    })
    .from(ledgerAccounts)
    .leftJoin(ledgerEntries, eq(ledgerEntries.accountId, ledgerAccounts.id))
    .where(eq(ledgerAccounts.userId, userId))
    .groupBy(ledgerAccounts.id, ledgerAccounts.kind, ledgerAccounts.subId);

  let salaryAvailableMinor = 0n;
  let inFlightMinor = 0n;
  let totalWalletsMinor = 0n;
  const walletBalances: Record<string, bigint> = {};

  for (const r of rows) {
    const bal = BigInt(r.credits) - BigInt(r.debits);
    if (r.kind === 'USER_SALARY') salaryAvailableMinor += bal;
    else if (r.kind === 'USER_IN_FLIGHT') inFlightMinor += bal;
    else if (r.kind === 'USER_WALLET' && r.subId) {
      walletBalances[r.subId] = bal;
      totalWalletsMinor += bal;
    }
  }

  return { salaryAvailableMinor, inFlightMinor, totalWalletsMinor, walletBalances };
}

export async function getWalletStats(
  tx: DbTx | typeof db,
  userId: string,
): Promise<Record<string, { totalAllocatedMinor: bigint; totalMovedToSalaryMinor: bigint; availableMinor: bigint }>> {
  const rows = await tx
    .select({
      subId: ledgerAccounts.subId,
      debits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
      credits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
    })
    .from(ledgerAccounts)
    .leftJoin(ledgerEntries, eq(ledgerEntries.accountId, ledgerAccounts.id))
    .where(and(eq(ledgerAccounts.userId, userId), eq(ledgerAccounts.kind, 'USER_WALLET')))
    .groupBy(ledgerAccounts.id, ledgerAccounts.subId);

  const stats: Record<string, { totalAllocatedMinor: bigint; totalMovedToSalaryMinor: bigint; availableMinor: bigint }> = {};
  for (const r of rows) {
    if (!r.subId) continue;
    const totalAllocatedMinor = BigInt(r.credits);
    const totalMovedToSalaryMinor = BigInt(r.debits);
    stats[r.subId] = {
      totalAllocatedMinor,
      totalMovedToSalaryMinor,
      availableMinor: totalAllocatedMinor - totalMovedToSalaryMinor,
    };
  }
  return stats;
}

export async function postLedgerTransaction(
  tx: DbTx,
  posting: Posting,
  meta: { userId: string | null; description: string; metadata?: Record<string, unknown> },
): Promise<string> {
  assertBalanced(posting);

  const [existing] = await tx
    .select({ id: ledgerTransactions.id })
    .from(ledgerTransactions)
    .where(eq(ledgerTransactions.reference, posting.reference))
    .limit(1);

  if (existing) return existing.id;

  const [inserted] = await tx
    .insert(ledgerTransactions)
    .values({
      reference: posting.reference,
      kind: posting.kind,
      userId: meta.userId,
      description: meta.description,
      metadata: meta.metadata ?? null,
    })
    .returning({ id: ledgerTransactions.id });

  if (!inserted) throw new Error('Failed to insert ledger transaction');

  for (const entry of posting.entries) {
    const accountId = await getOrCreateAccount(
      tx,
      entry.account.kind,
      entry.account.userId,
      entry.account.subId ?? null,
    );
    await tx.insert(ledgerEntries).values({
      transactionId: inserted.id,
      accountId,
      direction: entry.direction,
      amount: entry.amount,
    });
  }

  return inserted.id;
}
