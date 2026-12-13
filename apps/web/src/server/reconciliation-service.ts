import 'server-only';
import { and, eq, inArray, lt } from 'drizzle-orm';
import { formatNaira } from '@paysplit/core';
import {
  kycSecrets,
  reconciliationFindings,
  reconciliationRuns,
  salaryAccounts,
  sessions,
  transfers,
  withAdminTx,
} from './db';
import { getUserBalances } from './ledger-service';
import { HePaidError } from './providers/hepaid';
import { getPaymentProvider } from './providers/payment';
import { applyTransferOutcome } from './split-service';
import { drainEmailOutbox } from './providers/email';
import { logger } from './logger';

export async function runReconciliation(): Promise<{
  runId: string;
  checkedWallets: number;
  checkedTransfers: number;
  mismatchCount: number;
}> {
  const twoMinutesAgo = new Date(Date.now() - 120_000);

  // 1. Reconcile UNCERTAIN or stale PENDING/PROCESSING transfers via GET /v1/transfers/{reference}
  const staleTransfers = await withAdminTx((tx) =>
    tx
      .select()
      .from(transfers)
      .where(
        and(
          inArray(transfers.status, ['UNCERTAIN', 'QUEUED', 'PENDING', 'PROCESSING']),
          lt(transfers.createdAt, twoMinutesAgo),
        ),
      )
      .limit(25),
  );

  let checkedTransfers = 0;
  for (const tr of staleTransfers) {
    try {
      const remote = await getPaymentProvider().getTransfer(tr.reference);
      await applyTransferOutcome({
        reference: tr.reference,
        incomingStatus: remote.status,
        providerTransferId: remote.providerTransferId,
        feeMinor: remote.feeMinor,
        failureReason: remote.failureReason,
      });
      checkedTransfers++;
    } catch (err) {
      if (err instanceof HePaidError && err.status === 404 && tr.status === 'UNCERTAIN') {
        await applyTransferOutcome({
          reference: tr.reference,
          incomingStatus: 'FAILED',
          failureReason: 'Transfer not recorded at provider during reconciliation',
        });
        checkedTransfers++;
        continue;
      }
      logger.warn('transfer_reconcile_error', {
        reference: tr.reference,
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }

  // 2. Compare active HePaid wallet balances against derived ledger liabilities
  const activeAccounts = await withAdminTx((tx) =>
    tx.select().from(salaryAccounts).where(eq(salaryAccounts.status, 'ACTIVE')).limit(50),
  );

  let checkedWallets = 0;
  const findings: Array<{
    userId: string;
    kind: string;
    severity: string;
    ledgerMinor: bigint;
    providerMinor: bigint;
    details: string;
  }> = [];

  for (const acct of activeAccounts) {
    try {
      const remote = await getPaymentProvider().getWallet(acct.providerWalletRef);
      const providerTotal = remote.availableMinor + remote.inTransitMinor;
      const balances = await withAdminTx((tx) => getUserBalances(tx, acct.userId));
      const ledgerTotal = balances.salaryAvailableMinor + balances.totalWalletsMinor + balances.inFlightMinor;
      checkedWallets++;

      if (providerTotal !== ledgerTotal) {
        findings.push({
          userId: acct.userId,
          kind: 'BALANCE_MISMATCH',
          severity: 'HIGH',
          ledgerMinor: ledgerTotal,
          providerMinor: providerTotal,
          details: `Ledger (${formatNaira(ledgerTotal)}) != HePaid wallet (${formatNaira(providerTotal)})`,
        });
      }
    } catch (err) {
      logger.warn('wallet_reconcile_error', {
        userId: acct.userId,
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }

  const runId = await withAdminTx(async (tx) => {
    const [run] = await tx
      .insert(reconciliationRuns)
      .values({
        checkedWallets,
        checkedTransfers,
        mismatchCount: findings.length,
        status: findings.length === 0 ? 'CLEAN' : 'MISMATCH_DETECTED',
      })
      .returning({ id: reconciliationRuns.id });

    for (const f of findings) {
      await tx.insert(reconciliationFindings).values({
        runId: run!.id,
        userId: f.userId,
        kind: f.kind,
        severity: f.severity,
        ledgerMinor: f.ledgerMinor,
        providerMinor: f.providerMinor,
        details: f.details,
      });
    }
    return run!.id;
  });

  return { runId, checkedWallets, checkedTransfers, mismatchCount: findings.length };
}

export async function runScheduledTick(): Promise<{
  email: { sent: number; failed: number };
  reconciliation: { runId: string; checkedWallets: number; checkedTransfers: number; mismatchCount: number };
  purgedSecrets: number;
  purgedSessions: number;
}> {
  const email = await drainEmailOutbox(15);
  const reconciliation = await runReconciliation();

  const oneDayAgo = new Date(Date.now() - 1000 * 60 * 60 * 24);
  const now = new Date();

  const { purgedSecrets, purgedSessions } = await withAdminTx(async (tx) => {
    const sec = await tx
      .delete(kycSecrets)
      .where(lt(kycSecrets.createdAt, oneDayAgo))
      .returning({ userId: kycSecrets.userId });
    const sess = await tx
      .delete(sessions)
      .where(lt(sessions.expiresAt, now))
      .returning({ id: sessions.id });
    return { purgedSecrets: sec.length, purgedSessions: sess.length };
  });

  return { email, reconciliation, purgedSecrets, purgedSessions };
}
