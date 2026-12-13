import crypto from 'node:crypto';
import { z } from 'zod';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { nairaToKobo } from '@paysplit/core';
import {
  adminPayinRuns,
  beneficiaries,
  goalWallets,
  kycProfiles,
  salaryAccounts,
  splitExecutionItems,
  splitExecutions,
  splitRules,
  users,
  withAdminTx,
} from '@/server/db';
import { assertCsrf, requireAdmin, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getPaymentProvider } from '@/server/providers/payment';
import { confirmSalaryCredit } from '@/server/split-service';

export const runtime = 'nodejs';

const AdminPayinSchema = z.object({
  targetUserId: z.string().uuid('Valid target user ID is required'),
  amountNaira: z.string().trim().min(1, 'Amount is required'),
  reference: z.string().trim().min(4).max(100).optional(),
});

export async function GET() {
  try {
    await requireAdmin();

    const data = await withAdminTx(async (tx) => {
      const eligibleRows = await tx
        .select({
          userId: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          providerWalletRef: salaryAccounts.providerWalletRef,
          salaryAccountStatus: salaryAccounts.status,
          accounts: salaryAccounts.accounts,
        })
        .from(users)
        .innerJoin(kycProfiles, eq(kycProfiles.userId, users.id))
        .innerJoin(salaryAccounts, eq(salaryAccounts.userId, users.id))
        .where(
          and(
            eq(users.role, 'USER'),
            eq(kycProfiles.status, 'APPROVED'),
            eq(salaryAccounts.status, 'ACTIVE'),
          ),
        );

      const activeRules = await tx
        .select()
        .from(splitRules)
        .where(eq(splitRules.status, 'ACTIVE'))
        .orderBy(asc(splitRules.priority), asc(splitRules.createdAt));

      const allWallets = await tx.select().from(goalWallets).where(isNull(goalWallets.deletedAt));
      const allBens = await tx.select().from(beneficiaries).where(isNull(beneficiaries.deletedAt));

      const wMap = new Map(allWallets.map((w) => [w.id, w.name]));
      const bMap = new Map(allBens.map((b) => [b.id, b.name]));

      const rulesByUser = new Map<string, typeof activeRules>();
      for (const r of activeRules) {
        const list = rulesByUser.get(r.userId) ?? [];
        list.push(r);
        rulesByUser.set(r.userId, list);
      }

      const runs = await tx
        .select()
        .from(adminPayinRuns)
        .orderBy(desc(adminPayinRuns.createdAt))
        .limit(50);

      return {
        eligibleUsers: eligibleRows.map((u) => ({
          userId: u.userId,
          email: u.email,
          name: `${u.firstName} ${u.lastName}`,
          providerWalletRef: u.providerWalletRef,
          accounts: u.accounts,
          activeRules: (rulesByUser.get(u.userId) ?? []).map((r) => ({
            id: r.id,
            name: r.name,
            destinationType: r.destinationType,
            destinationId: r.destinationId,
            destinationLabel:
              r.destinationType === 'WALLET'
                ? (wMap.get(r.destinationId) ?? 'Wallet')
                : (bMap.get(r.destinationId) ?? 'Beneficiary'),
            method: r.method,
            value: r.value.toString(),
            priority: r.priority,
          })),
        })),
        runs: runs.map((r) => ({
          id: r.id,
          adminUserId: r.adminUserId,
          targetUserId: r.targetUserId,
          amountMinor: r.amountMinor.toString(),
          reference: r.reference,
          salaryCreditId: r.salaryCreditId,
          executionId: r.executionId,
          status: r.status,
          errorMessage: r.errorMessage,
          createdAt: r.createdAt,
        })),
      };
    });

    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const admin = await requireAdmin();
    const body = await parseJsonBody(req, AdminPayinSchema);

    let amountMinor: bigint;
    try {
      amountMinor = nairaToKobo(body.amountNaira);
      if (amountMinor < 100n) throw new Error('Minimum 1 NGN');
    } catch {
      throw new AppError(400, 'validation_failed', 'Enter a valid salary amount (minimum ₦1.00).');
    }

    const reference = body.reference ?? `ps_payin_${crypto.randomUUID().replace(/-/g, '')}`;

    const target = await withAdminTx(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, body.targetUserId)).limit(1);
      if (!u) throw new AppError(404, 'user_not_found', 'Target user not found.');
      if (!u.emailVerifiedAt) {
        throw new AppError(403, 'email_not_verified', 'Target user email is not verified.');
      }

      const [kyc] = await tx.select().from(kycProfiles).where(eq(kycProfiles.userId, u.id)).limit(1);
      if (kyc?.status !== 'APPROVED') {
        throw new AppError(403, 'kyc_not_approved', 'Target user KYC is not approved.');
      }

      const [sal] = await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, u.id)).limit(1);
      if (!sal || sal.status !== 'ACTIVE') {
        throw new AppError(400, 'salary_account_not_active', 'Target user does not have an active salary account.');
      }

      const [existingRun] = await tx
        .select({ id: adminPayinRuns.id })
        .from(adminPayinRuns)
        .where(eq(adminPayinRuns.reference, reference))
        .limit(1);
      if (existingRun) {
        throw new AppError(409, 'duplicate_reference', 'A pay-in run with this reference already exists.');
      }

      return { user: u, salaryAccount: sal };
    });

    let providerRes: { providerTxId: string; reference: string };
    try {
      providerRes = await getPaymentProvider().creditWallet({
        walletRef: target.salaryAccount.providerWalletRef,
        reference,
        amountMinor,
        narration: `PaySplit Sandbox Salary Pay-In (${reference})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Provider credit failed';
      await withAdminTx((tx) =>
        tx.insert(adminPayinRuns).values({
          adminUserId: admin.id,
          targetUserId: target.user.id,
          amountMinor,
          reference,
          status: 'FAILED',
          errorMessage: msg,
        }),
      );
      throw new AppError(502, 'provider_payin_failed', `Provider sandbox pay-in failed: ${msg}`);
    }

    const creditRes = await confirmSalaryCredit({
      userId: target.user.id,
      providerEventId: providerRes.providerTxId,
      providerTxRef: providerRes.reference,
      amountMinor,
      feeMinor: 0n,
      sender: { type: 'ADMIN_SANDBOX_PAYIN', adminUserId: admin.id },
    });

    const outcome = await withAdminTx(async (tx) => {
      const [exec] = creditRes.executionId
        ? await tx.select().from(splitExecutions).where(eq(splitExecutions.id, creditRes.executionId)).limit(1)
        : [];
      const items = creditRes.executionId
        ? await tx
            .select()
            .from(splitExecutionItems)
            .where(eq(splitExecutionItems.executionId, creditRes.executionId))
            .orderBy(asc(splitExecutionItems.priority))
        : [];

      const [run] = await tx
        .insert(adminPayinRuns)
        .values({
          adminUserId: admin.id,
          targetUserId: target.user.id,
          amountMinor,
          reference: providerRes.reference,
          salaryCreditId: creditRes.creditId,
          executionId: creditRes.executionId,
          status: exec ? exec.status : 'CONFIRMED_NO_SPLIT',
        })
        .returning();

      return { run: run!, exec: exec ?? null, items };
    });

    await writeAuditLog({
      actorUserId: admin.id,
      action: 'ADMIN_SANDBOX_PAYIN',
      targetType: 'admin_payin_run',
      targetId: outcome.run.id,
      metadata: {
        targetUserId: target.user.id,
        amountMinor: amountMinor.toString(),
        reference: providerRes.reference,
        executionId: creditRes.executionId,
      },
    });

    return jsonOk(
      {
        runId: outcome.run.id,
        reference: providerRes.reference,
        providerTxId: providerRes.providerTxId,
        targetUserId: target.user.id,
        amountMinor: amountMinor.toString(),
        salaryCreditId: creditRes.creditId,
        executionId: creditRes.executionId,
        status: outcome.run.status,
        execution: outcome.exec
          ? {
              status: outcome.exec.status,
              totalAllocatedMinor: outcome.exec.totalAllocatedMinor.toString(),
              remainingMinor: outcome.exec.remainingMinor.toString(),
              items: outcome.items.map((i) => ({
                id: i.id,
                ruleName: i.ruleNameSnapshot,
                destinationType: i.destinationType,
                destinationLabel: i.destinationLabelSnapshot,
                priority: i.priority,
                requestedMinor: i.requestedMinor.toString(),
                actualMinor: i.actualMinor.toString(),
                status: i.status,
                reason: i.reason,
              })),
            }
          : null,
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
