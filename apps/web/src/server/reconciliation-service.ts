import { refreshZenithTransfer } from './split-service';
import { isZenithTransfer } from './providers/zenith-test';
import 'server-only';
import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import { formatNaira } from '@paysplit/core';
import {
  emailOutbox,
  emailTokens,
  kycSecrets,
  notifications,
  reconciliationFindings,
  reconciliationRuns,
  salaryAccounts,
  salaryCredits,
  sessions,
  splitExecutionItems,
  splitExecutions,
  transfers,
  users,
  withAdminTx,
} from './db';
import { getUserBalances } from './ledger-service';
import { HePaidError } from './providers/hepaid';
import { getPaymentProvider } from './providers/payment';
import { applyTransferOutcome, recoverInterruptedSalaryCredits } from './split-service';
import { drainEmailOutbox, enqueueOptionalEmail } from './providers/email';
import { getPublicEnv } from '@/lib/public-env';
import { logger } from './logger';

function getNigeriaDateParts(now = new Date()): { year: number; month: number; day: number } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const [y, m, d] = fmt.format(now).split('-').map(Number);
  return { year: y!, month: m!, day: d! };
}

export async function sendUpcomingSalaryReminders(now = new Date()): Promise<number> {
  const lagosTomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const { year, month, day } = getNigeriaDateParts(lagosTomorrow);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const isLastDayOfMonth = day === daysInMonth;

  const accounts = await withAdminTx((tx) =>
    tx.select().from(salaryAccounts).where(eq(salaryAccounts.status, 'ACTIVE')).limit(200),
  );

  let sentCount = 0;
  for (const acct of accounts) {
    if (!acct.expectedDayOfMonth) continue;
    const matchesTomorrow =
      acct.expectedDayOfMonth === day || (isLastDayOfMonth && acct.expectedDayOfMonth > daysInMonth);
    if (!matchesTomorrow) continue;

    const tag = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const existing = await withAdminTx((tx) =>
      tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.userId, acct.userId), eq(notifications.kind, 'SALARY_REMINDER')))
        .limit(5),
    );
    if (existing.length > 0) {
      // Avoid duplicate reminders within the same cycle
      const recentMatch = await withAdminTx((tx) =>
        tx
          .select({ id: notifications.id })
          .from(notifications)
          .where(
            and(
              eq(notifications.userId, acct.userId),
              eq(notifications.kind, 'SALARY_REMINDER'),
              gte(notifications.createdAt, new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000)),
            ),
          )
          .limit(1),
      );
      if (recentMatch.length > 0) continue;
    }

    await withAdminTx((tx) =>
      tx.insert(notifications).values({
        userId: acct.userId,
        kind: 'SALARY_REMINDER',
        title: 'Upcoming expected salary date',
        body: `Your expected salary date (${tag}) is tomorrow. Ensure your active split rules are up to date.`,
      }),
    );
    sentCount++;
  }
  return sentCount;
}

export async function sendMonthlySplitSummaries(now = new Date()): Promise<number> {
  const { year, month } = getNigeriaDateParts(now);
  // Previous completed calendar month in Africa/Lagos (UTC+1)
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const yearMonth = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;

  // Africa/Lagos is UTC+1 year-round (no DST)
  const startUtc = new Date(Date.UTC(prevYear, prevMonth - 1, 1, 0, 0, 0) - 3600_000);
  const endUtc = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0) - 3600_000);
  const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, '');

  const candidateIds = await withAdminTx((tx) =>
    tx
      .selectDistinct({ userId: salaryCredits.userId })
      .from(salaryCredits)
      .where(and(gte(salaryCredits.createdAt, startUtc), lt(salaryCredits.createdAt, endUtc)))
      .limit(200),
  );
  if (candidateIds.length === 0) return 0;

  const activeUsers = await withAdminTx((tx) =>
    tx
      .select({ id: users.id, email: users.email, firstName: users.firstName })
      .from(users)
      .where(and(eq(users.role, 'USER'), inArray(users.id, candidateIds.map((c) => c.userId)))),
  );

  let queued = 0;
  for (const u of activeUsers) {
    const summary = await withAdminTx(async (tx) => {
      const credits = await tx
        .select()
        .from(salaryCredits)
        .where(
          and(
            eq(salaryCredits.userId, u.id),
            gte(salaryCredits.createdAt, startUtc),
            lt(salaryCredits.createdAt, endUtc),
          ),
        );
      const execs = await tx
        .select({ id: splitExecutions.id })
        .from(splitExecutions)
        .where(
          and(
            eq(splitExecutions.userId, u.id),
            gte(splitExecutions.createdAt, startUtc),
            lt(splitExecutions.createdAt, endUtc),
          ),
        );
      const execIds = execs.map((e) => e.id);
      const items =
        execIds.length > 0
          ? await tx.select().from(splitExecutionItems).where(inArray(splitExecutionItems.executionId, execIds))
          : [];
      const trs = await tx
        .select()
        .from(transfers)
        .where(
          and(eq(transfers.userId, u.id), gte(transfers.createdAt, startUtc), lt(transfers.createdAt, endUtc)),
        );
      const balances = await getUserBalances(tx, u.id);

      return { credits, items, trs, balances };
    });

    if (summary.credits.length === 0 && summary.items.length === 0 && summary.trs.length === 0) {
      continue;
    }

    const totalSalary = summary.credits.reduce((acc, c) => acc + c.netMinor, 0n);
    const totalWalletAlloc = summary.items
      .filter((i) => i.destinationType === 'WALLET' && i.status === 'SUCCEEDED')
      .reduce((acc, i) => acc + i.actualMinor, 0n);
    const totalBenDisbursed = summary.items
      .filter((i) => i.destinationType === 'BENEFICIARY' && i.status === 'SUCCEEDED')
      .reduce((acc, i) => acc + i.actualMinor, 0n);
    const failedCount = summary.trs.filter((t) => t.status === 'FAILED').length;
    const pendingCount = summary.trs.filter((t) =>
      ['QUEUED', 'PENDING', 'PROCESSING', 'UNCERTAIN'].includes(t.status),
    ).length;
    const reversedCount = summary.trs.filter((t) => t.status === 'REVERSED').length;

    const didEnqueue = await enqueueOptionalEmail(u.id, {
      dedupeKey: `monthly_summary:${u.id}:${yearMonth}`,
      toEmail: u.email,
      template: 'MONTHLY_SPLIT_SUMMARY',
      subject: `PaySplit Monthly Split Summary — ${yearMonth}`,
      html: `<p>Hi ${u.firstName},</p>
        <p>Here is your PaySplit summary for <strong>${yearMonth}</strong>:</p>
        <ul>
          <li>Confirmed salary received: <strong>${formatNaira(totalSalary)}</strong></li>
          <li>Wallet allocations: <strong>${formatNaira(totalWalletAlloc)}</strong></li>
          <li>Beneficiary disbursements: <strong>${formatNaira(totalBenDisbursed)}</strong></li>
          <li>Transfers (Failed / Pending / Reversed): <strong>${failedCount} / ${pendingCount} / ${reversedCount}</strong></li>
          <li>Current remaining salary balance: <strong>${formatNaira(summary.balances.salaryAvailableMinor)}</strong></li>
        </ul>
        <p><a href="${appUrl}/statements">View Statements</a> · <a href="${appUrl}/dashboard">Open Dashboard</a></p>`,
      text: `PaySplit Monthly Summary (${yearMonth}): Salary ${formatNaira(totalSalary)}, Wallets ${formatNaira(totalWalletAlloc)}, Beneficiaries ${formatNaira(totalBenDisbursed)}, Failed/Pending/Reversed: ${failedCount}/${pendingCount}/${reversedCount}, Remaining: ${formatNaira(summary.balances.salaryAvailableMinor)}. Statements: ${appUrl}/statements`,
    });
    if (didEnqueue) queued++;
  }
  return queued;
}

export async function runReconciliation(): Promise<{
  runId: string;
  checkedWallets: number;
  checkedTransfers: number;
  mismatchCount: number;
}> {
  const twoMinutesAgo = new Date(Date.now() - 120_000);

  // 1. Reconcile UNCERTAIN or stale PENDING/PROCESSING transfers oldest-first so none are starved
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
      .orderBy(asc(transfers.createdAt))
      .limit(50),
  );

  let checkedTransfers = 0;
  for (const tr of staleTransfers) {
    try {
      if (tr.providerTransferId?.startsWith('sim_trf_')) continue;
      if (isZenithTransfer(tr.reference)) {
        await refreshZenithTransfer(tr.reference);
        checkedTransfers++;
        continue;
      }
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

  // 2. Compare active HePaid wallet balances against derived ledger liabilities (oldest-updated first)
  const activeAccounts = await withAdminTx((tx) =>
    tx
      .select()
      .from(salaryAccounts)
      .where(eq(salaryAccounts.status, 'ACTIVE'))
      .orderBy(asc(salaryAccounts.updatedAt))
      .limit(100),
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

let tickInFlight = false;

export async function runScheduledTick(): Promise<{
  skipped?: boolean;
  recoveredCredits: number;
  remindersSent: number;
  monthlySummariesQueued: number;
  email: { sent: number; failed: number };
  reconciliation: { runId: string; checkedWallets: number; checkedTransfers: number; mismatchCount: number } | null;
  purgedSecrets: number;
  purgedSessions: number;
  purgedTokens: number;
  purgedOutbox: number;
}> {
  if (tickInFlight) {
    logger.warn('scheduled_tick_skipped_concurrent');
    return {
      skipped: true,
      recoveredCredits: 0,
      remindersSent: 0,
      monthlySummariesQueued: 0,
      email: { sent: 0, failed: 0 },
      reconciliation: null,
      purgedSecrets: 0,
      purgedSessions: 0,
      purgedTokens: 0,
      purgedOutbox: 0,
    };
  }

  tickInFlight = true;
  try {
    const recoveredCredits = await recoverInterruptedSalaryCredits(20);
    const remindersSent = await sendUpcomingSalaryReminders();
    const monthlySummariesQueued = await sendMonthlySplitSummaries();
    const email = await drainEmailOutbox(20);
    const reconciliation = await runReconciliation();

    const oneDayAgo = new Date(Date.now() - 1000 * 60 * 60 * 24);
    const now = new Date();

    const { purgedSecrets, purgedSessions, purgedTokens, purgedOutbox } = await withAdminTx(async (tx) => {
      const sec = await tx
        .delete(kycSecrets)
        .where(lt(kycSecrets.createdAt, oneDayAgo))
        .returning({ userId: kycSecrets.userId });
      const sess = await tx
        .delete(sessions)
        .where(lt(sessions.expiresAt, now))
        .returning({ id: sessions.id });
      const toks = await tx
        .delete(emailTokens)
        .where(lt(emailTokens.expiresAt, now))
        .returning({ id: emailTokens.id });
      const outbox = await tx
        .delete(emailOutbox)
        .where(
          and(
            inArray(emailOutbox.template, ['VERIFY_EMAIL', 'PASSWORD_RESET']),
            lt(emailOutbox.createdAt, oneDayAgo),
          ),
        )
        .returning({ id: emailOutbox.id });
      return {
        purgedSecrets: sec.length,
        purgedSessions: sess.length,
        purgedTokens: toks.length,
        purgedOutbox: outbox.length,
      };
    });

    logger.info('scheduled_tick_completed', {
      recoveredCredits,
      remindersSent,
      monthlySummariesQueued,
      emailSent: email.sent,
      emailFailed: email.failed,
      checkedWallets: reconciliation.checkedWallets,
      checkedTransfers: reconciliation.checkedTransfers,
      mismatchCount: reconciliation.mismatchCount,
      purgedSecrets,
      purgedSessions,
      purgedTokens,
      purgedOutbox,
    });

    return {
      recoveredCredits,
      remindersSent,
      monthlySummariesQueued,
      email,
      reconciliation,
      purgedSecrets,
      purgedSessions,
      purgedTokens,
      purgedOutbox,
    };
  } finally {
    tickInFlight = false;
  }
}
