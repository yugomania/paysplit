import { inArray } from 'drizzle-orm';
import { isZenithTransfer, zenithPurpose } from '@/server/providers/zenith-test';
import { refreshZenithTransfer } from '@/server/split-service';
import { and, eq } from 'drizzle-orm';
import type { TransferStatus } from '@paysplit/core';
import { auditLogs, paystackSalarySimulations, salaryAccounts, webhookEvents, withAdminTx } from '@/server/db';
import { paystackProvider } from '@/server/providers/paystack';
import { applyTransferOutcome, confirmSalaryCredit } from '@/server/split-service';
import { assertPaystackSimulationEnabled } from '@/server/sandbox-config';
import { logger } from '@/server/logger';

export const runtime = 'nodejs';

interface PaystackWebhookPayload {
  event: string;
  data: Record<string, unknown>;
}

function mapTransferEvent(eventName: string): TransferStatus | null {
  if (eventName === 'transfer.success') return 'SUCCEEDED';
  if (eventName === 'transfer.failed') return 'FAILED';
  if (eventName === 'transfer.reversed') return 'REVERSED';
  return null;
}

export async function POST(req: Request) {
  const rawBuf = Buffer.from(await req.arrayBuffer());
  const sig = req.headers.get('paystack-signature') ?? req.headers.get('x-paystack-signature') ?? '';

  if (!paystackProvider.verifyWebhookSignature(rawBuf, sig)) {
    logger.warn('paystack_webhook_invalid_signature');
    return Response.json({ received: false, error: 'Invalid webhook signature' }, { status: 401 });
  }

  let payload: PaystackWebhookPayload;
  try {
    payload = JSON.parse(rawBuf.toString('utf8')) as PaystackWebhookPayload;
  } catch {
    return Response.json({ received: false, error: 'Invalid JSON payload' }, { status: 400 });
  }

  if (!payload.event || !payload.data) {
    return Response.json({ received: false, error: 'Missing event or data' }, { status: 400 });
  }

  const key = process.env.PAYSTACK_SECRET_KEY ?? '';
  const domain = typeof payload.data.domain === 'string' ? payload.data.domain.toLowerCase() : '';
  if (domain === 'live' && key.startsWith('sk_test_')) {
    logger.warn('paystack_webhook_mode_mismatch', { event: payload.event, domain });
    return Response.json({ received: true, ignored: 'mode_mismatch' }, { status: 200 });
  }
  if (domain === 'test' && key.startsWith('sk_live_')) {
    logger.warn('paystack_webhook_mode_mismatch', { event: payload.event, domain });
    return Response.json({ received: true, ignored: 'mode_mismatch' }, { status: 200 });
  }

  const refOrId =
    (typeof payload.data.reference === 'string' && payload.data.reference) ||
    (payload.data.id !== undefined ? String(payload.data.id) : '') ||
    (typeof payload.data.transfer_code === 'string' && payload.data.transfer_code) ||
    'unknown';
  const dedupeEventId = `ps_${payload.event}_${refOrId}`;

  const inserted = await withAdminTx(async (tx) => {
    const res = await tx
      .insert(webhookEvents)
      .values({
        provider: 'paystack',
        eventId: dedupeEventId,
        eventType: payload.event,
        payload: payload as unknown as Record<string, unknown>,
      })
      .onConflictDoNothing({ target: webhookEvents.eventId })
      .returning({ id: webhookEvents.id });
    return res.length > 0;
  });

  if (!inserted) {
    return Response.json({ received: true, duplicate: true }, { status: 200 });
  }

  try {
    if (payload.event === 'charge.success') {
      const ref = typeof payload.data.reference === 'string' ? payload.data.reference : '';
      if (!ref) {
        return Response.json({ received: true, ignored: 'missing_reference' }, { status: 200 });
      }

      // Never trust the webhook body alone: verify authoritatively with Paystack.
      const verified = await paystackProvider.verifyTransaction(ref);
      if (verified.reference !== ref || verified.status !== 'success' || verified.currency !== 'NGN' || verified.amountMinor <= 0n) {
        logger.warn('paystack_charge_not_verified', { reference: ref, status: verified.status });
        return Response.json({ received: true, ignored: 'verification_mismatch' }, { status: 200 });
      }

      const meta = verified.metadata ?? {};
      const isSandboxSalarySim = meta.kind === 'sandbox_salary_simulation';

      if (isSandboxSalarySim) {
        let simAllowed = false;
        try {
          assertPaystackSimulationEnabled();
          simAllowed = true;
        } catch {
          simAllowed = false;
        }
        if (!simAllowed || domain !== 'test') {
          logger.warn('paystack_salary_sim_blocked_env', { reference: ref, domain, simAllowed });
          return Response.json({ received: true, ignored: 'simulation_disabled' }, { status: 200 });
        }

        const claimed = await withAdminTx(async (tx) => {
          const [row] = await tx
            .update(paystackSalarySimulations)
            .set({ status: 'PROCESSING' })
            .where(
              and(
                eq(paystackSalarySimulations.reference, verified.reference),
                eq(paystackSalarySimulations.status, 'PENDING'),
                inArray(paystackSalarySimulations.purpose, ['SANDBOX_SALARY_SIMULATION', zenithPurpose]),
                eq(paystackSalarySimulations.amountMinor, verified.amountMinor),
                eq(paystackSalarySimulations.currency, verified.currency),
              ),
            )
            .returning();
          return row ?? null;
        });

        if (!claimed) {
          return Response.json({ received: true, duplicateOrMismatch: true }, { status: 200 });
        }

        try {
          const outcome = await confirmSalaryCredit({
            userId: claimed.targetUserId,
            providerEventId: dedupeEventId,
            providerTxRef: verified.reference,
            amountMinor: verified.amountMinor,
            feeMinor: 0n,
            payCycleKeyOverride: `sim_${claimed.id}`,
            sender: {
              source: 'paystack_sandbox_salary_simulation',
              zenithPayout: claimed.purpose === zenithPurpose,
              customer: payload.data.customer,
            },
          });

          await withAdminTx(async (tx) => {
            await tx
              .update(paystackSalarySimulations)
              .set({
                status: 'COMPLETED',
                salaryCreditId: outcome.creditId,
                executionId: outcome.executionId,
                completedAt: new Date(),
              })
              .where(eq(paystackSalarySimulations.id, claimed.id));

            await tx.insert(auditLogs).values({
              actorUserId: claimed.adminUserId,
              action: 'SANDBOX_SALARY_SIMULATION_COMPLETED',
              targetType: 'paystack_salary_simulation',
              targetId: claimed.id,
              metadata: {
                targetUserId: claimed.targetUserId,
                reference: verified.reference,
                amountMinor: verified.amountMinor.toString(),
                salaryCreditId: outcome.creditId,
                executionId: outcome.executionId,
              },
            });
          });

          return Response.json(
            {
              received: true,
              salarySimulationCompleted: true,
              simulationId: claimed.id,
              salaryCreditId: outcome.creditId,
              executionId: outcome.executionId,
            },
            { status: 200 },
          );
        } catch (simErr) {
          await withAdminTx((tx) =>
            tx
              .update(paystackSalarySimulations)
              .set({
                status: 'PENDING',
                failureReason: simErr instanceof Error ? simErr.message : 'Simulation credit failed',
              })
              .where(eq(paystackSalarySimulations.id, claimed.id)),
          ).catch(() => {});
          throw simErr;
        }
      }

      const isDevCheckout = meta.kind === 'dev_checkout_test';
      const isDedicatedAccount =
        verified.channel === 'dedicated_nuban' || meta.kind === 'salary_deposit';

      if (isDevCheckout || !isDedicatedAccount) {
        // Arbitrary card/checkout tests must NEVER credit a customer's salary balance.
        await withAdminTx((tx) =>
          tx.insert(auditLogs).values({
            actorUserId: null,
            action: 'PAYSTACK_CHECKOUT_WEBHOOK_VERIFIED',
            targetType: 'paystack_transaction',
            targetId: verified.reference,
            metadata: {
              channel: verified.channel,
              amountMinor: verified.amountMinor.toString(),
              currency: verified.currency,
              isDevCheckout,
            },
          }),
        );
        return Response.json({ received: true, verifiedCheckout: true, salaryCredited: false }, { status: 200 });
      }

      // Salary deposit on a Dedicated Virtual Account: resolve PaySplit owner
      const customerObj = (payload.data.customer ?? {}) as { customer_code?: string };
      const walletRef = customerObj.customer_code ? `ps_pk_${customerObj.customer_code}` : null;
      const targetUserId = typeof meta.salaryUserId === 'string' ? meta.salaryUserId : null;

      let acctUserId: string | null = null;
      if (walletRef) {
        const [acct] = await withAdminTx((tx) =>
          tx
            .select({ userId: salaryAccounts.userId })
            .from(salaryAccounts)
            .where(eq(salaryAccounts.providerWalletRef, walletRef))
            .limit(1),
        );
        acctUserId = acct?.userId ?? null;
      }
      if (!acctUserId && targetUserId) {
        const [acct] = await withAdminTx((tx) =>
          tx
            .select({ userId: salaryAccounts.userId })
            .from(salaryAccounts)
            .where(eq(salaryAccounts.userId, targetUserId))
            .limit(1),
        );
        acctUserId = acct?.userId ?? null;
      }

      if (acctUserId) {
        await confirmSalaryCredit({
          userId: acctUserId,
          providerEventId: dedupeEventId,
          providerTxRef: verified.reference,
          amountMinor: verified.amountMinor,
          feeMinor: 0n,
          sender: payload.data.customer,
        });
      }
    } else if (payload.event === 'dedicatedaccount.assign.success') {
      const customer = (payload.data.customer ?? {}) as { customer_code?: string };
      const dva = (payload.data.dedicated_account ?? {}) as {
        id?: number;
        account_name?: string;
        account_number?: string;
        active?: boolean;
        bank?: { name?: string; slug?: string };
      };
      if (customer.customer_code && dva.account_number) {
        const walletRef = `ps_pk_${customer.customer_code}`;
        await withAdminTx((tx) =>
          tx
            .update(salaryAccounts)
            .set({
              providerWalletId: dva.id ? String(dva.id) : undefined,
              status: dva.active === false ? 'PENDING' : 'ACTIVE',
              accounts: [
                {
                  bankCode: dva.bank?.slug ?? 'test-bank',
                  bankName: dva.bank?.name ?? 'Paystack Bank',
                  accountNumber: dva.account_number!,
                  accountName: dva.account_name ?? 'PaySplit Customer',
                },
              ],
              updatedAt: new Date(),
            })
            .where(eq(salaryAccounts.providerWalletRef, walletRef)),
        );
      }
    } else {
      const mapped = mapTransferEvent(payload.event);
      if (mapped) {
        const ref = typeof payload.data.reference === 'string' ? payload.data.reference : '';
        if (ref) {
          if (isZenithTransfer(ref)) {
            if (domain !== 'test') throw new Error('Expected test transfer');
            await refreshZenithTransfer(ref);
            return Response.json({ received: true });
          }
          let verifiedStatus: TransferStatus = mapped;
          let transferId =
            typeof payload.data.transfer_code === 'string' ? payload.data.transfer_code : undefined;
          try {
            const remote = await paystackProvider.getTransfer(ref);
            verifiedStatus = remote.status;
            transferId = remote.providerTransferId;
          } catch {
            // Fall back to signed webhook event status when transfer verify is unavailable
          }
          await applyTransferOutcome({
            reference: ref,
            incomingStatus: verifiedStatus,
            providerTransferId: transferId,
            failureReason:
              typeof payload.data.failures === 'string' ? payload.data.failures : null,
          });
        }
      }
    }
  } catch (err) {
    logger.error('paystack_webhook_processing_error', {
      event: payload.event,
      dedupeEventId,
      message: err instanceof Error ? err.message : 'Unknown error',
    });
    await withAdminTx((tx) => tx.delete(webhookEvents).where(eq(webhookEvents.eventId, dedupeEventId))).catch(() => {});
    return Response.json({ received: false, retryable: true }, { status: 500 });
  }

  return Response.json({ received: true }, { status: 200 });
}
