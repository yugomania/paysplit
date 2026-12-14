import { isZenithTransfer } from '@/server/providers/zenith-test';
import { eq } from 'drizzle-orm';
import type { TransferStatus } from '@paysplit/core';
import { salaryAccounts, webhookEvents, withAdminTx } from '@/server/db';
import { hepaidProvider } from '@/server/providers/hepaid';
import { applyTransferOutcome, confirmSalaryCredit } from '@/server/split-service';
import { logger } from '@/server/logger';

export const runtime = 'nodejs';

interface HePaidWebhookPayload {
  id: string;
  type: string;
  mode?: string;
  data: Record<string, unknown>;
}

function mapTransferEventType(type: string): TransferStatus | null {
  if (type === 'transfer.succeeded') return 'SUCCEEDED';
  if (type === 'transfer.failed') return 'FAILED';
  if (type === 'transfer.reversed') return 'REVERSED';
  return null;
}

export async function POST(req: Request) {
  const rawBuf = Buffer.from(await req.arrayBuffer());
  const sig = req.headers.get('hepaid-signature') ?? '';

  if (!hepaidProvider.verifyWebhookSignature(rawBuf, sig)) {
    logger.warn('hepaid_webhook_invalid_signature');
    return Response.json({ received: false }, { status: 400 });
  }

  let event: HePaidWebhookPayload;
  try {
    event = JSON.parse(rawBuf.toString('utf8')) as HePaidWebhookPayload;
  } catch {
    return Response.json({ received: false }, { status: 400 });
  }

  const key = process.env.HEPAID_SECRET_KEY ?? '';
  if (event.mode === 'Live' && key.startsWith('hp_test_')) {
    logger.warn('hepaid_webhook_mode_mismatch', { eventId: event.id, mode: event.mode });
    return Response.json({ received: true, ignored: 'mode_mismatch' }, { status: 200 });
  }
  if (event.mode === 'Test' && key.startsWith('hp_live_')) {
    logger.warn('hepaid_webhook_mode_mismatch', { eventId: event.id, mode: event.mode });
    return Response.json({ received: true, ignored: 'mode_mismatch' }, { status: 200 });
  }

  const inserted = await withAdminTx(async (tx) => {
    const res = await tx
      .insert(webhookEvents)
      .values({
        provider: 'hepaid',
        eventId: event.id,
        eventType: event.type,
        payload: event as unknown as Record<string, unknown>,
      })
      .onConflictDoNothing({ target: webhookEvents.eventId })
      .returning({ id: webhookEvents.id });
    return res.length > 0;
  });

  if (!inserted) {
    return Response.json({ received: true, duplicate: true }, { status: 200 });
  }

  try {
    if (event.type === 'ping') {
      return Response.json({ received: true, ping: true }, { status: 200 });
    } else if (event.type === 'wallet.credited') {
      const txData = (event.data.transaction ?? {}) as {
        id?: string;
        reference?: string;
        status?: string;
        currency?: string;
        amountPaid?: number;
        fee?: number;
        feePaidBy?: string;
        sender?: unknown;
      };
      const walletData = (event.data.wallet ?? {}) as { reference?: string };
      if (
        walletData.reference &&
        txData.amountPaid &&
        txData.amountPaid > 0 &&
        (!txData.status || txData.status === 'Succeeded') &&
        (!txData.currency || txData.currency === 'NGN')
      ) {
        const [acct] = await withAdminTx((tx) =>
          tx
            .select({ userId: salaryAccounts.userId })
            .from(salaryAccounts)
            .where(eq(salaryAccounts.providerWalletRef, walletData.reference!))
            .limit(1),
        );
        if (acct) {
          const feeMinor = txData.feePaidBy === 'Recipient' ? BigInt(txData.fee ?? 0) : 0n;
          await confirmSalaryCredit({
            userId: acct.userId,
            providerEventId: txData.id ?? event.id,
            providerTxRef: txData.reference ?? event.id,
            amountMinor: BigInt(txData.amountPaid),
            feeMinor,
            sender: txData.sender,
          });
        }
      }
    } else {
      const mapped = mapTransferEventType(event.type);
      if (mapped) {
        const tData = event.data as {
          id?: string;
          reference?: string;
          fee?: number;
          failureReason?: string | null;
        };
        if (tData.reference && !isZenithTransfer(tData.reference)) {
          await applyTransferOutcome({
            reference: tData.reference,
            incomingStatus: mapped,
            providerTransferId: tData.id,
            feeMinor: tData.fee !== undefined ? BigInt(tData.fee) : undefined,
            failureReason: tData.failureReason ?? null,
          });
        }
      }
    }
  } catch (err) {
    logger.error('hepaid_webhook_processing_error', {
      eventId: event.id,
      type: event.type,
      message: err instanceof Error ? err.message : 'Unknown error',
    });
    // Remove dedupe marker so HePaid retry can re-attempt processing
    await withAdminTx((tx) => tx.delete(webhookEvents).where(eq(webhookEvents.eventId, event.id))).catch(() => {});
    return Response.json({ received: false, retryable: true }, { status: 500 });
  }

  return Response.json({ received: true }, { status: 200 });
}
