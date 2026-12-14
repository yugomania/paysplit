import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { auditLogs, paystackSalarySimulations, withAdminTx } from './db';
import type { paystackProvider } from './providers/paystack';
import { zenithPurpose } from './providers/zenith-test';
import { assertPaystackSimulationEnabled } from './sandbox-config';
import { confirmSalaryCredit } from './split-service';

// Webhook and explicit admin verification compete for the same pending instruction.
// The credit also uses the same unique provider event key on every attempt.
export async function settleTestSalary(
  verified: Awaited<ReturnType<typeof paystackProvider.verifyTransaction>>,
  adminId?: string,
) {
  assertPaystackSimulationEnabled();
  const meta = verified.metadata;
  if (verified.status !== 'success' || verified.currency !== 'NGN' || verified.amountMinor <= 0n ||
      (verified.domain !== undefined && verified.domain !== 'test') ||
      meta?.kind !== 'sandbox_salary_simulation') return null;
  const claimed = await withAdminTx(async (tx) => {
    const [row] = await tx
      .update(paystackSalarySimulations)
      .set({ status: 'PROCESSING' })
      .where(
        and(
          eq(paystackSalarySimulations.reference, verified.reference),
          eq(paystackSalarySimulations.status, 'PENDING'),
          ...(typeof meta.simulationId === 'string' ? [eq(paystackSalarySimulations.id, meta.simulationId)] : []),
          ...(typeof meta.targetUserId === 'string' ? [eq(paystackSalarySimulations.targetUserId, meta.targetUserId)] : []),
          ...(typeof meta.purpose === 'string' ? [eq(paystackSalarySimulations.purpose, meta.purpose)] : []),
          inArray(paystackSalarySimulations.purpose, ['SANDBOX_SALARY_SIMULATION', zenithPurpose]),
          eq(paystackSalarySimulations.amountMinor, verified.amountMinor),
          eq(paystackSalarySimulations.currency, verified.currency),
        ),
      )
      .returning();
    return row ?? null;
  });

  if (!claimed) return null;
  try {
    const outcome = await confirmSalaryCredit({
      userId: claimed.targetUserId,
      providerEventId: `ps_charge.success_${verified.reference}`,
      providerTxRef: verified.reference,
      amountMinor: verified.amountMinor,
      feeMinor: 0n,
      payCycleKeyOverride: `sim_${claimed.id}`,
      sender: {
        source: 'paystack_sandbox_salary_simulation',
        zenithPayout: claimed.purpose === zenithPurpose,
        verificationSource: adminId ? 'admin' : 'webhook',
      },
    });

    await withAdminTx(async (tx) => {
      await tx
        .update(paystackSalarySimulations)
        .set({
          status: 'COMPLETED',
          failureReason: null,
          salaryCreditId: outcome.creditId,
          executionId: outcome.executionId,
          completedAt: new Date(),
        })
        .where(eq(paystackSalarySimulations.id, claimed.id));

      await tx.insert(auditLogs).values({
        actorUserId: adminId ?? claimed.adminUserId,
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

    return {salarySimulationCompleted: true, simulationId: claimed.id,
      salaryCreditId: outcome.creditId, executionId: outcome.executionId};
  } catch (simErr) {
    await withAdminTx((tx) =>
      tx
        .update(paystackSalarySimulations)
        .set({
          status: 'PENDING',
          failureReason: 'Processing interrupted. Verify this reference again before creating another checkout.',
        })
        .where(eq(paystackSalarySimulations.id, claimed.id)),
    ).catch(() => {});
    throw simErr;
  }
}
