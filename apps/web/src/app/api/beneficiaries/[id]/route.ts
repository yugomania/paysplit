import { z } from 'zod';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { beneficiaries, splitRules, transfers, withTenantTx } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

const UpdateBeneficiarySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  category: z.enum(['Family', 'Personal', 'Rent', 'Utilities', 'Education', 'Bills', 'Other']).optional(),
  narration: z.string().trim().max(120).nullable().optional(),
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

    const updated = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .update(beneficiaries)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.category !== undefined ? { category: body.category } : {}),
          ...(body.narration !== undefined ? { narration: body.narration } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(beneficiaries.id, id), eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)))
        .returning();
      return row ?? null;
    });

    if (!updated) throw new AppError(404, 'not_found', 'Beneficiary not found.');
    await writeAuditLog({ actorUserId: user.id, action: 'BENEFICIARY_UPDATED', targetType: 'beneficiary', targetId: id });
    return jsonOk({ id: updated.id, name: updated.name, category: updated.category });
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
