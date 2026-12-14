import { dispatchZenithTransfer, isZenithTest, isZenithTransfer, verifyZenithTransfer } from './providers/zenith-test';
import 'server-only';
import { and, eq, isNull, lt } from 'drizzle-orm';
import {
  executionStatus,
  formatNaira,
  nextTransferStatus,
  planSplit,
  postings,
  type ItemOutcome,
  type SplitRule as CoreRule,
  type TransferStatus,
} from '@paysplit/core';
import {
  auditLogs,
  beneficiaries,
  goalWallets,
  kycProfiles,
  notifications,
  salaryAccounts,
  salaryCredits,
  splitExecutionItems,
  splitExecutions,
  splitRules,
  transfers,
  users,
  withAdminTx,
  withTenantTx,
} from './db';
import { decryptString } from './crypto';
import { logger } from './logger';
import { getUserBalances, lockUserSalaryAccount, postLedgerTransaction } from './ledger-service';
import {
  resolveSyntheticBeneficiaryFixture,
  simulateSandboxTransfer,
} from './providers/dev-beneficiary-simulator';
import { getPaymentProvider, isClientProviderError } from './providers/payment';
import { enqueueOptionalEmail } from './providers/email';

function currentPayCycleKey(userId: string, now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${userId}:${y}-${m}`;
}

export async function confirmSalaryCredit(input: {
  userId: string;
  providerEventId: string;
  providerTxRef: string;
  amountMinor: bigint;
  feeMinor: bigint;
  sender?: unknown;
  payCycleKeyOverride?: string;
}): Promise<{ creditId: string; executionId: string | null; duplicate: boolean }> {
  const netMinor = input.amountMinor - input.feeMinor;
  if (netMinor <= 0n) throw new Error('Net salary credit must be positive');

  const result = await withTenantTx(input.userId, async (tx) => {
    await lockUserSalaryAccount(tx, input.userId);

    const [existing] = await tx
      .select({ id: salaryCredits.id, status: salaryCredits.status })
      .from(salaryCredits)
      .where(eq(salaryCredits.providerEventId, input.providerEventId))
      .limit(1);

    if (existing) {
      return { creditId: existing.id, existingStatus: existing.status, duplicate: true };
    }

    const [credit] = await tx
      .insert(salaryCredits)
      .values({
        userId: input.userId,
        providerEventId: input.providerEventId,
        providerTxRef: input.providerTxRef,
        amountMinor: input.amountMinor,
        feeMinor: input.feeMinor,
        netMinor,
        currency: 'NGN',
        sender: input.sender ?? null,
        status: 'CONFIRMED',
      })
      .returning({ id: salaryCredits.id });

    if (!credit) throw new Error('Failed to record salary credit');

    await postLedgerTransaction(tx, postings.salaryReceived(`sal_${credit.id}`, input.userId, netMinor), {
      userId: input.userId,
      description: `Salary received (${input.providerTxRef})`,
      metadata: { salaryCreditId: credit.id, providerTxRef: input.providerTxRef },
    });

    await tx.insert(notifications).values({
      userId: input.userId,
      title: 'Salary received',
      body: `${formatNaira(netMinor)} was confirmed in your PaySplit salary account.`,
      kind: 'SALARY_RECEIVED',
    });

    const [u] = await tx.select().from(users).where(eq(users.id, input.userId)).limit(1);
    if (u) {
      await enqueueOptionalEmail(input.userId, {
        dedupeKey: `salary_received:${credit.id}`,
        toEmail: u.email,
        template: 'SALARY_RECEIVED',
        subject: `Salary received: ${formatNaira(netMinor)}`,
        html: `<p>Hi ${u.firstName},</p><p>Your salary of <strong>${formatNaira(netMinor)}</strong> has arrived in your PaySplit collection account.</p>`,
        text: `Hi ${u.firstName}, your salary of ${formatNaira(netMinor)} has arrived in your PaySplit collection account.`,
      });
    }

    return { creditId: credit.id, existingStatus: 'CONFIRMED', duplicate: false };
  });

  if (result.duplicate) {
    if (result.existingStatus === 'CONFIRMED') {
      const recovered = await executeSplit({
        userId: input.userId,
        salaryCreditId: result.creditId,
        salaryAmountMinor: netMinor,
        trigger: 'AUTOMATIC',
        payCycleKeyOverride: input.payCycleKeyOverride,
      });
      await withTenantTx(input.userId, async (tx) => {
        await tx
          .update(salaryCredits)
          .set({ status: recovered ? 'SPLIT' : 'UNSPLIT' })
          .where(eq(salaryCredits.id, result.creditId));
      });
      return { creditId: result.creditId, executionId: recovered?.executionId ?? null, duplicate: true };
    }
    return { creditId: result.creditId, executionId: null, duplicate: true };
  }

  const exec = await executeSplit({
    userId: input.userId,
    salaryCreditId: result.creditId,
    salaryAmountMinor: netMinor,
    trigger: 'AUTOMATIC',
    payCycleKeyOverride: input.payCycleKeyOverride,
  });

  await withTenantTx(input.userId, async (tx) => {
    await tx
      .update(salaryCredits)
      .set({ status: exec ? 'SPLIT' : 'UNSPLIT' })
      .where(eq(salaryCredits.id, result.creditId));
  });

  return { creditId: result.creditId, executionId: exec?.executionId ?? null, duplicate: false };
}

export async function executeSplit(input: {
  userId: string;
  salaryCreditId: string | null;
  salaryAmountMinor?: bigint;
  trigger: 'AUTOMATIC' | 'MANUAL';
  idempotencyKey?: string;
  payCycleKeyOverride?: string;
}): Promise<{ executionId: string } | null> {
  const queuedTransfers: Array<{
    transferId: string;
    reference: string;
    sourceWalletRef: string;
    amountMinor: bigint;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    narration: string;
  }> = [];

  const created = await withTenantTx(input.userId, async (tx) => {
    await lockUserSalaryAccount(tx, input.userId);

    const [u] = await tx.select().from(users).where(eq(users.id, input.userId)).limit(1);
    const [kyc] = await tx.select().from(kycProfiles).where(eq(kycProfiles.userId, input.userId)).limit(1);
    if (!u?.emailVerifiedAt || kyc?.status !== 'APPROVED') {
      return null;
    }

    let zenithPayout = false;
    if (input.salaryCreditId) {
      const [credit] = await tx.select().from(salaryCredits)
        .where(and(eq(salaryCredits.id, input.salaryCreditId), eq(salaryCredits.userId, input.userId)));
      const sender = credit?.sender as {source?: string; zenithPayout?: boolean} | null;
      zenithPayout = input.trigger === 'AUTOMATIC' && !!credit?.providerEventId.startsWith('ps_charge.success_')
        && sender?.source === 'paystack_sandbox_salary_simulation' && sender.zenithPayout === true;
      const [existingExec] = await tx
        .select({ id: splitExecutions.id })
        .from(splitExecutions)
        .where(eq(splitExecutions.salaryCreditId, input.salaryCreditId))
        .limit(1);
      if (existingExec) return { executionId: existingExec.id, alreadyExisted: true };
    }

    if (input.idempotencyKey) {
      const [existingByKey] = await tx
        .select({ id: splitExecutions.id })
        .from(splitExecutions)
        .where(and(eq(splitExecutions.userId, input.userId), eq(splitExecutions.idempotencyKey, input.idempotencyKey)))
        .limit(1);
      if (existingByKey) return { executionId: existingByKey.id, alreadyExisted: true };
    }

    const payCycleKey =
      input.trigger === 'AUTOMATIC' ? (input.payCycleKeyOverride ?? currentPayCycleKey(input.userId)) : null;
    if (payCycleKey) {
      const [cycleExec] = await tx
        .select({ id: splitExecutions.id })
        .from(splitExecutions)
        .where(and(eq(splitExecutions.trigger, 'AUTOMATIC'), eq(splitExecutions.payCycleKey, payCycleKey)))
        .limit(1);
      if (cycleExec) {
        // Pay cycle already had an automatic split; keep funds in salary account for manual Run Now.
        return null;
      }
    }

    const { salaryAvailableMinor } = await getUserBalances(tx, input.userId);
    if (salaryAvailableMinor <= 0n) return null;

    const salaryBase = input.salaryAmountMinor ?? salaryAvailableMinor;

    const activeRules = await tx
      .select()
      .from(splitRules)
      .where(and(eq(splitRules.userId, input.userId), eq(splitRules.status, 'ACTIVE')));

    if (activeRules.length === 0) return null;

    const userWallets = await tx
      .select()
      .from(goalWallets)
      .where(and(eq(goalWallets.userId, input.userId), isNull(goalWallets.deletedAt)));
    const userBens = await tx
      .select()
      .from(beneficiaries)
      .where(and(eq(beneficiaries.userId, input.userId), isNull(beneficiaries.deletedAt)));
    const [salAcct] = await tx
      .select()
      .from(salaryAccounts)
      .where(eq(salaryAccounts.userId, input.userId))
      .limit(1);

    const walletMap = new Map(userWallets.map((w) => [w.id, w]));
    const benMap = new Map(userBens.map((b) => [b.id, b]));

    const coreRules: CoreRule[] = activeRules.map((r) => ({
      id: r.id,
      name: r.name,
      destinationType: r.destinationType,
      destinationId: r.destinationId,
      method: r.method,
      value: r.value,
      priority: r.priority,
      createdAt: r.createdAt,
    }));

    const plan = planSplit({
      salary: salaryBase,
      available: salaryAvailableMinor,
      rules: coreRules,
    });

    const [execution] = await tx
      .insert(splitExecutions)
      .values({
        userId: input.userId,
        salaryCreditId: input.salaryCreditId,
        payCycleKey,
        idempotencyKey: input.idempotencyKey ?? null,
        trigger: input.trigger,
        salaryAmountMinor: salaryBase,
        totalAllocatedMinor: plan.totalPlanned,
        remainingMinor: plan.remaining,
        status: 'PENDING',
      })
      .returning({ id: splitExecutions.id });

    if (!execution) throw new Error('Failed to create split execution');

    const ruleMap = new Map(activeRules.map((r) => [r.id, r]));
    const outcomes: ItemOutcome[] = [];

    for (const item of plan.items) {
      const rule = ruleMap.get(item.ruleId)!;
      const destLabel =
        item.destinationType === 'WALLET'
          ? (walletMap.get(item.destinationId)?.name ?? 'Wallet')
          : (benMap.get(item.destinationId)?.name ?? 'Beneficiary');

      if (item.status !== 'PLANNED') {
        await tx.insert(splitExecutionItems).values({
          executionId: execution.id,
          ruleId: item.ruleId,
          ruleNameSnapshot: rule.name,
          destinationType: item.destinationType,
          destinationId: item.destinationId,
          destinationLabelSnapshot: destLabel,
          priority: item.priority,
          requestedMinor: item.requested,
          actualMinor: 0n,
          feeMinor: 0n,
          availableAtEvalMinor: item.availableAtEvaluation,
          status: item.status,
          reason:
            item.status === 'SKIPPED_INSUFFICIENT_FUNDS'
              ? `Insufficient funds: requested ${formatNaira(item.requested)}, available ${formatNaira(item.availableAtEvaluation)}`
              : 'Amount below minimum transfer limit',
        });
        outcomes.push('SKIPPED');
        continue;
      }

      if (item.destinationType === 'WALLET') {
        const [createdItem] = await tx
          .insert(splitExecutionItems)
          .values({
            executionId: execution.id,
            ruleId: item.ruleId,
            ruleNameSnapshot: rule.name,
            destinationType: 'WALLET',
            destinationId: item.destinationId,
            destinationLabelSnapshot: destLabel,
            priority: item.priority,
            requestedMinor: item.requested,
            actualMinor: item.requested,
            feeMinor: 0n,
            availableAtEvalMinor: item.availableAtEvaluation,
            status: 'SUCCEEDED',
          })
          .returning({ id: splitExecutionItems.id });

        await postLedgerTransaction(
          tx,
          postings.walletAllocation(`alloc_${createdItem!.id}`, input.userId, item.destinationId, item.requested),
          {
            userId: input.userId,
            description: `Split to wallet: ${destLabel}`,
            metadata: { executionId: execution.id, ruleId: item.ruleId, walletId: item.destinationId },
          },
        );
        outcomes.push('SUCCEEDED');
      } else {
        const ben = benMap.get(item.destinationId);
        if (!ben || !salAcct || salAcct.status !== 'ACTIVE') {
          await tx.insert(splitExecutionItems).values({
            executionId: execution.id,
            ruleId: item.ruleId,
            ruleNameSnapshot: rule.name,
            destinationType: 'BENEFICIARY',
            destinationId: item.destinationId,
            destinationLabelSnapshot: destLabel,
            priority: item.priority,
            requestedMinor: item.requested,
            actualMinor: 0n,
            feeMinor: 0n,
            availableAtEvalMinor: item.availableAtEvaluation,
            status: 'FAILED',
            reason: !salAcct ? 'Salary account not active' : 'Beneficiary unavailable',
          });
          outcomes.push('FAILED');
          continue;
        }

        const [createdItem] = await tx
          .insert(splitExecutionItems)
          .values({
            executionId: execution.id,
            ruleId: item.ruleId,
            ruleNameSnapshot: rule.name,
            destinationType: 'BENEFICIARY',
            destinationId: item.destinationId,
            destinationLabelSnapshot: destLabel,
            priority: item.priority,
            requestedMinor: item.requested,
            actualMinor: item.requested,
            feeMinor: item.fee,
            availableAtEvalMinor: item.availableAtEvaluation,
            status: 'PENDING',
          })
          .returning({ id: splitExecutionItems.id });

        const accountNumber = decryptString(ben.accountNumberEnc);
        const prefix = zenithPayout && isZenithTest(ben.bankCode, accountNumber) ? 'pszen_' : 'ps_tr_';
        const txRef = `${prefix}${createdItem!.id.replace(/-/g, '')}`;
        await postLedgerTransaction(
          tx,
          postings.transferHold(`hold_${createdItem!.id}`, input.userId, item.requested, item.fee),
          {
            userId: input.userId,
            description: `Transfer hold for ${destLabel}`,
            metadata: { executionId: execution.id, transferRef: txRef },
          },
        );

        const [tr] = await tx
          .insert(transfers)
          .values({
            userId: input.userId,
            executionItemId: createdItem!.id,
            beneficiaryId: ben.id,
            reference: txRef,
            amountMinor: item.requested,
            feeMinor: item.fee,
            currency: 'NGN',
            status: 'QUEUED',
          })
          .returning({ id: transfers.id });

        queuedTransfers.push({
          transferId: tr!.id,
          reference: txRef,
          sourceWalletRef: salAcct.providerWalletRef,
          amountMinor: item.requested,
          bankCode: ben.bankCode,
          accountNumber,
          accountName: ben.accountName,
          narration: ben.narration || `PaySplit - ${rule.name}`,
        });
        outcomes.push('PENDING');
      }
    }

    const overall = executionStatus(outcomes);
    await tx.update(splitExecutions).set({ status: overall }).where(eq(splitExecutions.id, execution.id));

    if (overall === 'SUCCESSFUL' || overall === 'PARTIALLY_COMPLETED') {
      await tx.insert(notifications).values({
        userId: input.userId,
        kind: overall === 'SUCCESSFUL' ? 'SPLIT_SUCCEEDED' : 'SPLIT_PARTIAL',
        title: overall === 'SUCCESSFUL' ? 'Salary split completed' : 'Salary split partially completed',
        body: `${formatNaira(plan.totalPlanned)} planned across ${plan.items.length} rule(s); ${formatNaira(plan.remaining)} remaining in salary account.`,
      });
    }
    if (outcomes.includes('SKIPPED')) {
      await tx.insert(notifications).values({
        userId: input.userId,
        kind: 'INSUFFICIENT_FUNDS',
        title: 'Rule skipped due to insufficient funds',
        body: 'One or more split rules were skipped because your available salary balance was lower than the requested amount.',
      });
    }
    return { executionId: execution.id, alreadyExisted: false };
  });

  if (!created) return null;

  // Dispatch queued transfers outside DB transaction
  for (const qt of queuedTransfers) {
    try {
      if (isZenithTransfer(qt.reference)) {
        await applyTransferOutcome(await dispatchZenithTransfer(qt));
        continue;
      }
      const fixture = resolveSyntheticBeneficiaryFixture(qt.bankCode, qt.accountNumber);
      if (fixture) {
        const simRes = simulateSandboxTransfer({
          reference: qt.reference,
          amountMinor: qt.amountMinor,
          fixture,
        });
        await withAdminTx((tx) =>
          tx.insert(auditLogs).values({
            actorUserId: input.userId,
            action: 'SANDBOX_TRANSFER_SIMULATED',
            targetType: 'transfer',
            targetId: qt.reference,
            metadata: {
              simulated: true,
              bankCode: qt.bankCode,
              outcome: simRes.status,
              providerTransferId: simRes.providerTransferId,
            },
          }),
        );
        await applyTransferOutcome({
          reference: qt.reference,
          incomingStatus: simRes.status,
          providerTransferId: simRes.providerTransferId,
          feeMinor: simRes.feeMinor,
          failureReason: simRes.failureReason,
        });
        continue;
      }

      const res = await getPaymentProvider().createTransfer({
        reference: qt.reference,
        sourceWalletRef: qt.sourceWalletRef,
        amountMinor: qt.amountMinor,
        bankCode: qt.bankCode,
        accountNumber: qt.accountNumber,
        accountName: qt.accountName,
        narration: qt.narration,
      });
      await applyTransferOutcome({
        reference: qt.reference,
        incomingStatus: res.status,
        providerTransferId: res.providerTransferId,
        feeMinor: res.feeMinor,
        failureReason: res.failureReason,
      });
    } catch (err) {
      const { isClientError, message } = isClientProviderError(err);
      if (isClientError && !isZenithTransfer(qt.reference)) {
        await applyTransferOutcome({
          reference: qt.reference,
          incomingStatus: 'FAILED',
          failureReason: message,
        });
      } else {
        logger.warn('transfer_dispatch_uncertain', {
          reference: qt.reference,
          message: err instanceof Error ? err.message : String(err),
        });
        await withAdminTx(async (tx) => {
          const [updated] = await tx.update(transfers).set({ status: 'UNCERTAIN' })
            .where(and(eq(transfers.reference, qt.reference), eq(transfers.status, 'QUEUED')))
            .returning({ id: transfers.id });
          if (!updated) return;
          await tx.insert(notifications).values({
            userId: input.userId,
            kind: 'TRANSFER_PENDING',
            title: 'Transfer pending verification',
            body: `Your transfer (${qt.reference}) is awaiting provider status confirmation.`,
          });
        });
      }
    }
  }

  return { executionId: created.executionId };
}

export async function refreshZenithTransfer(reference: string) {
  if (!isZenithTransfer(reference)) return null;
  const [tr] = await withAdminTx(tx => tx.select().from(transfers).where(eq(transfers.reference, reference)));
  if (!tr) return null;
  const result = await verifyZenithTransfer(tr);
  await applyTransferOutcome(result);
  return result;
}

export async function applyTransferOutcome(input: {
  reference: string;
  incomingStatus: TransferStatus;
  providerTransferId?: string;
  feeMinor?: bigint;
  failureReason?: string | null;
}): Promise<void> {
  await withAdminTx(async (tx) => {
    const [initialTr] = await tx.select().from(transfers).where(eq(transfers.reference, input.reference)).limit(1);
    if (!initialTr) return;

    await lockUserSalaryAccount(tx, initialTr.userId);

    // Re-read under user lock to prevent stale concurrent status transitions
    const [tr] = await tx.select().from(transfers).where(eq(transfers.id, initialTr.id)).limit(1);
    if (!tr) return;

    if (isZenithTransfer(tr.reference) && tr.providerTransferId && input.providerTransferId !== tr.providerTransferId) {
      throw new Error('Paystack transfer identifier mismatch');
    }
    const prevStatus = tr.status as TransferStatus;
    const next = nextTransferStatus(prevStatus, input.incomingStatus);
    const fee = input.feeMinor ?? tr.feeMinor;

    await tx
      .update(transfers)
      .set({
        status: next,
        providerTransferId: input.providerTransferId ?? tr.providerTransferId,
        failureReason: input.failureReason ?? tr.failureReason,
        completedAt:
          next === 'SUCCEEDED' || next === 'FAILED' || next === 'REVERSED' ? new Date() : tr.completedAt,
      })
      .where(eq(transfers.id, tr.id));

    if (next === 'SUCCEEDED' && prevStatus !== 'SUCCEEDED') {
      await postLedgerTransaction(
        tx,
        postings.transferSettled(`settle_${tr.id}`, tr.userId, tr.amountMinor, fee),
        {
          userId: tr.userId,
          description: `Beneficiary transfer settled (${tr.reference})`,
          metadata: { transferId: tr.id, reference: tr.reference },
        },
      );
      if (tr.executionItemId) {
        await tx
          .update(splitExecutionItems)
          .set({ status: 'SUCCEEDED', feeMinor: fee })
          .where(eq(splitExecutionItems.id, tr.executionItemId));
      }
      await tx.insert(notifications).values({
        userId: tr.userId,
        kind: 'DISBURSEMENT_RECEIPT',
        title: 'Transfer sent',
        body: `Your transfer of ${formatNaira(tr.amountMinor)} (ref: ${tr.reference}) succeeded.`,
      });
      const [u] = await tx.select().from(users).where(eq(users.id, tr.userId)).limit(1);
      if (u) {
        await enqueueOptionalEmail(tr.userId, {
          dedupeKey: `transfer_ok:${tr.id}`,
          toEmail: u.email,
          template: 'DISBURSEMENT_RECEIPT',
          subject: `Transfer sent: ${formatNaira(tr.amountMinor)}`,
          html: `<p>Hi ${u.firstName},</p><p>Your transfer of <strong>${formatNaira(tr.amountMinor)}</strong> (ref: <code>${tr.reference}</code>) succeeded.</p>`,
          text: `Your transfer of ${formatNaira(tr.amountMinor)} (ref: ${tr.reference}) succeeded.`,
        });
      }
    } else if (next === 'FAILED' && prevStatus !== 'FAILED' && prevStatus !== 'REVERSED') {
      await postLedgerTransaction(
        tx,
        postings.transferReleased(`rel_${tr.id}`, tr.userId, tr.amountMinor, fee),
        {
          userId: tr.userId,
          description: `Transfer failed — hold released (${tr.reference})`,
          metadata: { transferId: tr.id, reason: input.failureReason ?? null },
        },
      );
      if (tr.executionItemId) {
        await tx
          .update(splitExecutionItems)
          .set({
            status: 'FAILED',
            actualMinor: 0n,
            reason: input.failureReason ?? 'Transfer failed',
          })
          .where(eq(splitExecutionItems.id, tr.executionItemId));
      }
      await tx.insert(notifications).values({
        userId: tr.userId,
        title: 'Transfer failed',
        body: `${formatNaira(tr.amountMinor)} was returned to your salary account. ${input.failureReason ?? ''}`.trim(),
        kind: 'TRANSFER_FAILED',
      });
      const [u] = await tx.select().from(users).where(eq(users.id, tr.userId)).limit(1);
      if (u) {
        await enqueueOptionalEmail(tr.userId, {
          dedupeKey: `transfer_fail:${tr.id}:FAILED`,
          toEmail: u.email,
          template: 'TRANSFER_FAILED',
          subject: `Transfer failed: ${formatNaira(tr.amountMinor)}`,
          html: `<p>Hi ${u.firstName},</p><p>Your transfer of <strong>${formatNaira(tr.amountMinor)}</strong> (${tr.reference}) failed. Funds have been returned to your salary balance.</p>`,
          text: `Your transfer of ${formatNaira(tr.amountMinor)} (${tr.reference}) failed. Funds returned to your salary balance.`,
        });
      }
    } else if (next === 'REVERSED' && prevStatus !== 'REVERSED') {
      const posting =
        prevStatus === 'SUCCEEDED'
          ? postings.transferReversed(`rev_${tr.id}`, tr.userId, tr.amountMinor, fee)
          : postings.transferReleased(`rel_${tr.id}`, tr.userId, tr.amountMinor, fee);

      await postLedgerTransaction(tx, posting, {
        userId: tr.userId,
        description: `Transfer reversed — funds returned (${tr.reference})`,
        metadata: { transferId: tr.id, reason: input.failureReason ?? null },
      });
      if (tr.executionItemId) {
        await tx
          .update(splitExecutionItems)
          .set({
            status: 'FAILED',
            actualMinor: 0n,
            reason: input.failureReason ?? 'Transfer reversed by bank',
          })
          .where(eq(splitExecutionItems.id, tr.executionItemId));
      }
      await tx.insert(notifications).values({
        userId: tr.userId,
        title: 'Transfer reversed',
        body: `${formatNaira(tr.amountMinor)} was reversed and returned to your salary account.`,
        kind: 'TRANSFER_FAILED',
      });
      const [u] = await tx.select().from(users).where(eq(users.id, tr.userId)).limit(1);
      if (u) {
        await enqueueOptionalEmail(tr.userId, {
          dedupeKey: `transfer_rev:${tr.id}`,
          toEmail: u.email,
          template: 'TRANSFER_FAILED',
          subject: `Transfer reversed: ${formatNaira(tr.amountMinor)}`,
          html: `<p>Hi ${u.firstName},</p><p>Your transfer of <strong>${formatNaira(tr.amountMinor)}</strong> (${tr.reference}) was reversed by the receiving bank and returned to your salary balance.</p>`,
          text: `Your transfer of ${formatNaira(tr.amountMinor)} (${tr.reference}) was reversed and returned to your salary balance.`,
        });
      }
    }

    if (tr.executionItemId) {
      const [item] = await tx
        .select({ executionId: splitExecutionItems.executionId })
        .from(splitExecutionItems)
        .where(eq(splitExecutionItems.id, tr.executionItemId))
        .limit(1);
      if (item) {
        const [exec] = await tx
          .select({ salaryAmountMinor: splitExecutions.salaryAmountMinor })
          .from(splitExecutions)
          .where(eq(splitExecutions.id, item.executionId))
          .limit(1);
        const siblings = await tx
          .select({
            status: splitExecutionItems.status,
            actualMinor: splitExecutionItems.actualMinor,
          })
          .from(splitExecutionItems)
          .where(eq(splitExecutionItems.executionId, item.executionId));
        const mapped: ItemOutcome[] = siblings.map((s) =>
          s.status === 'SUCCEEDED'
            ? 'SUCCEEDED'
            : s.status === 'PENDING' || s.status === 'PLANNED'
              ? 'PENDING'
              : s.status === 'FAILED'
                ? 'FAILED'
                : 'SKIPPED',
        );
        const succeededMinor = siblings
          .filter((s) => s.status === 'SUCCEEDED')
          .reduce((acc, s) => acc + s.actualMinor, 0n);
        const committedMinor = siblings
          .filter((s) => s.status === 'SUCCEEDED' || s.status === 'PENDING' || s.status === 'PLANNED')
          .reduce((acc, s) => acc + s.actualMinor, 0n);
        const salaryAmt = exec?.salaryAmountMinor ?? succeededMinor;
        const remainingMinor = salaryAmt > committedMinor ? salaryAmt - committedMinor : 0n;

        await tx
          .update(splitExecutions)
          .set({
            status: executionStatus(mapped),
            totalAllocatedMinor: succeededMinor,
            remainingMinor,
          })
          .where(eq(splitExecutions.id, item.executionId));
      }
    }
  });
}

/**
 * Recovers salary credits whose initial ledger posting committed ('CONFIRMED')
 * but whose automatic split execution was interrupted before transitioning to 'SPLIT' or 'UNSPLIT'.
 * Never re-runs rules against historical 'UNSPLIT' or 'SPLIT' credits.
 */
export async function recoverInterruptedSalaryCredits(limit = 20): Promise<number> {
  const cutoff = new Date(Date.now() - 15_000);
  const pending = await withAdminTx((tx) =>
    tx
      .select()
      .from(salaryCredits)
      .where(and(eq(salaryCredits.status, 'CONFIRMED'), lt(salaryCredits.createdAt, cutoff)))
      .limit(limit),
  );

  let recoveredCount = 0;
  for (const credit of pending) {
    try {
      const exec = await executeSplit({
        userId: credit.userId,
        salaryCreditId: credit.id,
        salaryAmountMinor: credit.netMinor,
        trigger: 'AUTOMATIC',
        payCycleKeyOverride: credit.providerEventId,
      });
      await withTenantTx(credit.userId, async (tx) => {
        await tx
          .update(salaryCredits)
          .set({ status: exec ? 'SPLIT' : 'UNSPLIT' })
          .where(and(eq(salaryCredits.id, credit.id), eq(salaryCredits.status, 'CONFIRMED')));
      });
      recoveredCount++;
    } catch (err) {
      logger.warn('interrupted_salary_recovery_failed', {
        creditId: credit.id,
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }
  return recoveredCount;
}
