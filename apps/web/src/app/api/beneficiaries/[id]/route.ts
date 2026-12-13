import { z } from 'zod';
import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { beneficiaries, splitRules, transfers, withTenantTx } from '@/server/db';
import { decryptString, encryptString } from '@/server/crypto';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { resolveSyntheticBeneficiaryFixture } from '@/server/providers/dev-beneficiary-simulator';
import { getPaymentProvider } from '@/server/providers/payment';

export const runtime = 'nodejs';

const UpdateBeneficiarySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  category: z.enum(['Family', 'Personal', 'Rent', 'Utilities', 'Education', 'Bills', 'Other']).optional(),
  narration: z.string().trim().max(120).nullable().optional(),
  bankCode: z.string().trim().min(1).optional(),
  bankName: z.string().trim().min(1).optional(),
  accountNumber: z.string().trim().regex(/^\d{10}$/, 'Account number must be 10 digits').optional(),
});

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;

    const data = await withTenantTx(user.id, async (tx) => {
      const [ben] = await tx
        .select()
        .from(beneficiaries)
        .where(and(eq(beneficiaries.id, id), eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)))
        .limit(1);
      if (!ben) return null;

      const [linkedRule] = await tx
        .select()
        .from(splitRules)
        .where(
          and(
            eq(splitRules.destinationType, 'BENEFICIARY'),
            eq(splitRules.destinationId, ben.id),
            ne(splitRules.status, 'DELETED'),
          ),
        )
        .limit(1);

      const recentTransfers = await tx
        .select()
        .from(transfers)
        .where(and(eq(transfers.userId, user.id), eq(transfers.beneficiaryId, ben.id)))
        .orderBy(desc(transfers.createdAt))
        .limit(20);

      return {
        beneficiary: {
          id: ben.id,
          name: ben.name,
          category: ben.category,
          bankCode: ben.bankCode,
          bankName: ben.bankName,
          maskedAccountNumber: `******${ben.accountLast4}`,
          accountName: ben.accountName,
          narration: ben.narration,
          createdAt: ben.createdAt,
        },
        linkedRule: linkedRule
          ? {
              id: linkedRule.id,
              name: linkedRule.name,
              method: linkedRule.method,
              value: linkedRule.value.toString(),
              priority: linkedRule.priority,
              status: linkedRule.status,
            }
          : null,
        transfers: recentTransfers.map((t) => ({
          id: t.id,
          reference: t.reference,
          amountMinor: t.amountMinor.toString(),
          feeMinor: t.feeMinor.toString(),
          status: t.status,
          failureReason: t.failureReason,
          createdAt: t.createdAt,
        })),
      };
    });

    if (!data) throw new AppError(404, 'not_found', 'Beneficiary not found.');
    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;
    const body = await parseJsonBody(req, UpdateBeneficiarySchema);

    const existing = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .select()
        .from(beneficiaries)
        .where(and(eq(beneficiaries.id, id), eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)))
        .limit(1);
      return row ?? null;
    });
    if (!existing) throw new AppError(404, 'not_found', 'Beneficiary not found.');

    const nextBankCode = body.bankCode ?? existing.bankCode;
    const nextBankName = body.bankName ?? existing.bankName;
    const nextAccountNumber = body.accountNumber ?? decryptString(existing.accountNumberEnc);
    const bankChanged =
      (body.bankCode !== undefined && body.bankCode !== existing.bankCode) ||
      (body.accountNumber !== undefined && body.accountNumber !== nextAccountNumber) ||
      body.accountNumber !== undefined;

    let resolvedName = existing.accountName;
    if (bankChanged) {
      try {
        const res = await getPaymentProvider().resolveBankAccount(nextBankCode, nextAccountNumber);
        resolvedName = res.accountName;
      } catch {
        const fixture = resolveSyntheticBeneficiaryFixture(nextBankCode, nextAccountNumber);
        if (fixture) {
          resolvedName = fixture.accountName;
        } else {
          throw new AppError(400, 'invalid_bank_account', 'Could not verify updated bank account details with provider.');
        }
      }
    }

    const updated = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .update(beneficiaries)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.category !== undefined ? { category: body.category } : {}),
          ...(body.narration !== undefined ? { narration: body.narration } : {}),
          ...(bankChanged
            ? {
                bankCode: nextBankCode,
                bankName: nextBankName,
                accountNumberEnc: encryptString(nextAccountNumber),
                accountLast4: nextAccountNumber.slice(-4),
                accountName: resolvedName,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(beneficiaries.id, existing.id))
        .returning();
      return row ?? null;
    });

    if (!updated) throw new AppError(404, 'not_found', 'Beneficiary not found.');
    await writeAuditLog({
      actorUserId: user.id,
      action: 'BENEFICIARY_UPDATED',
      targetType: 'beneficiary',
      targetId: id,
      metadata: { bankRevalidated: bankChanged },
    });
    return jsonOk({
      id: updated.id,
      name: updated.name,
      category: updated.category,
      bankCode: updated.bankCode,
      bankName: updated.bankName,
      maskedAccountNumber: `******${updated.accountLast4}`,
      accountName: updated.accountName,
      narration: updated.narration,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;

    await withTenantTx(user.id, async (tx) => {
      const [ben] = await tx
        .select({ id: beneficiaries.id })
        .from(beneficiaries)
        .where(and(eq(beneficiaries.id, id), eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)))
        .limit(1);
      if (!ben) throw new AppError(404, 'not_found', 'Beneficiary not found.');

      const [inFlight] = await tx
        .select({ id: transfers.id })
        .from(transfers)
        .where(
          and(
            eq(transfers.beneficiaryId, id),
            inArray(transfers.status, ['QUEUED', 'UNCERTAIN', 'PENDING', 'PROCESSING']),
          ),
        )
        .limit(1);
      if (inFlight) {
        throw new AppError(409, 'beneficiary_pending_transfer', 'Cannot remove a beneficiary with an in-flight transfer.');
      }

      await tx.update(beneficiaries).set({ deletedAt: new Date() }).where(eq(beneficiaries.id, id));
      await tx
        .update(splitRules)
        .set({ status: 'DELETED', updatedAt: new Date() })
        .where(and(eq(splitRules.destinationType, 'BENEFICIARY'), eq(splitRules.destinationId, id)));
    });

    await writeAuditLog({ actorUserId: user.id, action: 'BENEFICIARY_DELETED', targetType: 'beneficiary', targetId: id });
    return jsonOk({ deleted: true });
  } catch (err) {
    return jsonError(err);
  }
}
