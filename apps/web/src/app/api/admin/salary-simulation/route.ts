import crypto from 'node:crypto';
import { z } from 'zod';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { nairaToKobo } from '@paysplit/core';
import {
  kycProfiles,
  paystackSalarySimulations,
  salaryAccounts,
  splitExecutionItems,
  splitExecutions,
  users,
  withAdminTx,
} from '@/server/db';
import { assertCsrf, requireAdmin, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { paystackProvider } from '@/server/providers/paystack';

export const runtime = 'nodejs';

const CreateSimulationSchema = z.object({
  targetUserId: z.string().uuid('Valid target user ID is required'),
  amountNaira: z.string().trim().min(1, 'Amount is required'),
});

function assertSandboxSimulationEnabled() {
  if (process.env.NODE_ENV === 'production') {
    throw new AppError(404, 'not_found', 'Not found.');
  }
  const sk = process.env.PAYSTACK_SECRET_KEY ?? '';
  const pk = process.env.PAYSTACK_PUBLIC_KEY ?? '';
  if (!sk.startsWith('sk_test_') || !pk.startsWith('pk_test_')) {
    throw new AppError(
      400,
      'paystack_test_keys_required',
      'Paystack test keys (sk_test_ / pk_test_) are required for Sandbox Salary Simulation.',
    );
  }
}

export async function GET() {
  try {
    assertSandboxSimulationEnabled();
    await requireAdmin();

    const rows = await withAdminTx(async (tx) => {
      const sims = await tx
        .select({
          id: paystackSalarySimulations.id,
          targetUserId: paystackSalarySimulations.targetUserId,
          targetEmail: users.email,
          targetFirstName: users.firstName,
          targetLastName: users.lastName,
          amountMinor: paystackSalarySimulations.amountMinor,
          currency: paystackSalarySimulations.currency,
          reference: paystackSalarySimulations.reference,
          purpose: paystackSalarySimulations.purpose,
          paystackAuthorizationUrl: paystackSalarySimulations.paystackAuthorizationUrl,
          status: paystackSalarySimulations.status,
          salaryCreditId: paystackSalarySimulations.salaryCreditId,
          executionId: paystackSalarySimulations.executionId,
          failureReason: paystackSalarySimulations.failureReason,
          completedAt: paystackSalarySimulations.completedAt,
          createdAt: paystackSalarySimulations.createdAt,
        })
        .from(paystackSalarySimulations)
        .innerJoin(users, eq(users.id, paystackSalarySimulations.targetUserId))
        .orderBy(desc(paystackSalarySimulations.createdAt))
        .limit(25);

      const execIds = sims.map((s) => s.executionId).filter((id): id is string => Boolean(id));
      const execMap = new Map<
        string,
        {
          status: string;
          totalAllocatedMinor: string;
          remainingMinor: string;
          items: Array<{
            id: string;
            ruleName: string;
            destinationType: string;
            destinationLabel: string;
            priority: number;
            requestedMinor: string;
            actualMinor: string;
            status: string;
            reason: string | null;
          }>;
        }
      >();

      if (execIds.length > 0) {
        const execs = await tx
          .select()
          .from(splitExecutions)
          .where(inArray(splitExecutions.id, execIds));
        const items = await tx
          .select()
          .from(splitExecutionItems)
          .where(inArray(splitExecutionItems.executionId, execIds));

        for (const e of execs) {
          execMap.set(e.id, {
            status: e.status,
            totalAllocatedMinor: e.totalAllocatedMinor.toString(),
            remainingMinor: e.remainingMinor.toString(),
            items: items
              .filter((it) => it.executionId === e.id)
              .sort((a, b) => a.priority - b.priority)
              .map((it) => ({
                id: it.id,
                ruleName: it.ruleNameSnapshot,
                destinationType: it.destinationType,
                destinationLabel: it.destinationLabelSnapshot,
                priority: it.priority,
                requestedMinor: it.requestedMinor.toString(),
                actualMinor: it.actualMinor.toString(),
                status: it.status,
                reason: it.reason,
              })),
          });
        }
      }

      return sims.map((s) => ({
        id: s.id,
        targetUserId: s.targetUserId,
        targetName: `${s.targetFirstName} ${s.targetLastName}`,
        targetEmail: s.targetEmail,
        amountMinor: s.amountMinor.toString(),
        currency: s.currency,
        reference: s.reference,
        purpose: s.purpose,
        authorizationUrl: s.paystackAuthorizationUrl,
        status: s.status,
        salaryCreditId: s.salaryCreditId,
        executionId: s.executionId,
        failureReason: s.failureReason,
        completedAt: s.completedAt,
        createdAt: s.createdAt,
        execution: s.executionId ? (execMap.get(s.executionId) ?? null) : null,
      }));
    });

    return jsonOk({ enabled: true, simulations: rows });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    assertSandboxSimulationEnabled();
    await assertCsrf(req);
    const admin = await requireAdmin();
    const body = await parseJsonBody(req, CreateSimulationSchema);

    let amountMinor: bigint;
    try {
      amountMinor = nairaToKobo(body.amountNaira);
      if (amountMinor <= 0n) throw new Error('Must be > 0');
    } catch {
      throw new AppError(400, 'validation_failed', 'Enter a valid positive NGN salary amount.');
    }

    const target = await withAdminTx(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, body.targetUserId)).limit(1);
      if (!u || u.role !== 'USER' || !u.emailVerifiedAt) {
        throw new AppError(400, 'ineligible_user', 'Customer must be a verified PaySplit user.');
      }
      const [kyc] = await tx
        .select()
        .from(kycProfiles)
        .where(and(eq(kycProfiles.userId, u.id), eq(kycProfiles.status, 'APPROVED')))
        .limit(1);
      if (!kyc) {
        throw new AppError(400, 'ineligible_user', 'Customer must have APPROVED KYC before salary simulation.');
      }
      const [sal] = await tx
        .select()
        .from(salaryAccounts)
        .where(and(eq(salaryAccounts.userId, u.id), eq(salaryAccounts.status, 'ACTIVE')))
        .limit(1);
      if (!sal) {
        throw new AppError(
          400,
          'ineligible_user',
          'Customer must have an ACTIVE salary collection account before salary simulation.',
        );
      }
      return { user: u, salaryAccount: sal };
    });

    const reference = `ps_salsim_${crypto.randomUUID().slice(0, 12)}`;

    // 1. Persist the server-created instruction BEFORE initializing Paystack checkout.
    const created = await withAdminTx(async (tx) => {
      const [row] = await tx
        .insert(paystackSalarySimulations)
        .values({
          adminUserId: admin.id,
          targetUserId: target.user.id,
          amountMinor,
          currency: 'NGN',
          reference,
          purpose: 'SANDBOX_SALARY_SIMULATION',
          status: 'PENDING',
        })
        .returning();
      return row!;
    });

    const appOrigin = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
    const callbackUrl = `${appOrigin}/admin/payin?simRef=${encodeURIComponent(reference)}`;

    let init: { authorizationUrl: string; accessCode: string; reference: string };
    try {
      init = await paystackProvider.initializeTransaction({
        email: target.user.email,
        amountMinor,
        reference,
        callbackUrl,
        metadata: {
          kind: 'sandbox_salary_simulation',
          simulationId: created.id,
          targetUserId: target.user.id,
          purpose: 'SANDBOX_SALARY_SIMULATION',
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Paystack initialization failed';
      await withAdminTx((tx) =>
        tx
          .update(paystackSalarySimulations)
          .set({ status: 'FAILED', failureReason: msg })
          .where(eq(paystackSalarySimulations.id, created.id)),
      );
      throw new AppError(502, 'paystack_init_failed', `Paystack checkout initialization failed: ${msg}`);
    }

    await withAdminTx((tx) =>
      tx
        .update(paystackSalarySimulations)
        .set({
          paystackAccessCode: init.accessCode,
          paystackAuthorizationUrl: init.authorizationUrl,
        })
        .where(eq(paystackSalarySimulations.id, created.id)),
    );

    await writeAuditLog({
      actorUserId: admin.id,
      action: 'SANDBOX_SALARY_SIMULATION_INITIALIZED',
      targetType: 'paystack_salary_simulation',
      targetId: created.id,
      metadata: {
        targetUserId: target.user.id,
        reference,
        amountMinor: amountMinor.toString(),
        currency: 'NGN',
      },
    });

    return jsonOk(
      {
        id: created.id,
        reference: init.reference,
        authorizationUrl: init.authorizationUrl,
        accessCode: init.accessCode,
        amountMinor: amountMinor.toString(),
        currency: 'NGN',
        status: 'PENDING',
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
