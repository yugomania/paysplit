import { z } from 'zod';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { nairaToKobo } from '@paysplit/core';
import { goalWallets, ledgerTransactions, splitRules, withTenantTx } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getUserBalances } from '@/server/ledger-service';

export const runtime = 'nodejs';

const UpdateWalletSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  category: z.enum(['Savings', 'Emergency', 'Rent', 'Bills', 'Education', 'Travel', 'Investment', 'Other']).optional(),
  targetNaira: z.string().trim().nullable().optional(),
  description: z.string().trim().max(250).nullable().optional(),
});

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;

    const data = await withTenantTx(user.id, async (tx) => {
      const [wallet] = await tx
        .select()
        .from(goalWallets)
        .where(and(eq(goalWallets.id, id), eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt)))
        .limit(1);
      if (!wallet) return null;

      const balances = await getUserBalances(tx, user.id);
      const balanceMinor = balances.walletBalances[wallet.id] ?? 0n;

      const [linkedRule] = await tx
        .select()
        .from(splitRules)
        .where(
          and(
            eq(splitRules.destinationType, 'WALLET'),
            eq(splitRules.destinationId, wallet.id),
            ne(splitRules.status, 'DELETED'),
          ),
        )
        .limit(1);

      const recentTxns = await tx
        .select()
        .from(ledgerTransactions)
        .where(eq(ledgerTransactions.userId, user.id))
        .orderBy(desc(ledgerTransactions.createdAt))
        .limit(20);

      const walletTxns = recentTxns.filter((t) => {
        const meta = (t.metadata ?? {}) as { walletId?: string };
        return meta.walletId === wallet.id;
      });

      return {
        wallet: {
          id: wallet.id,
          name: wallet.name,
          category: wallet.category,
          targetMinor: wallet.targetMinor?.toString() ?? null,
          description: wallet.description,
          currency: wallet.currency,
          balanceMinor: balanceMinor.toString(),
          createdAt: wallet.createdAt,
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
        recentActivity: walletTxns.slice(0, 10),
      };
    });

    if (!data) throw new AppError(404, 'not_found', 'Wallet not found.');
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
    const body = await parseJsonBody(req, UpdateWalletSchema);

    let targetMinor: bigint | null | undefined = undefined;
    if (body.targetNaira !== undefined) {
      if (body.targetNaira === null || body.targetNaira === '') {
        targetMinor = null;
      } else {
        try {
          targetMinor = nairaToKobo(body.targetNaira);
          if (targetMinor <= 0n) throw new Error('Must be > 0');
        } catch {
          throw new AppError(400, 'validation_failed', 'Target amount must be positive.');
        }
      }
    }

    const updated = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .update(goalWallets)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.category !== undefined ? { category: body.category } : {}),
          ...(targetMinor !== undefined ? { targetMinor } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(goalWallets.id, id), eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt)))
        .returning();
      return row ?? null;
    });

    if (!updated) throw new AppError(404, 'not_found', 'Wallet not found.');
    await writeAuditLog({ actorUserId: user.id, action: 'WALLET_UPDATED', targetType: 'wallet', targetId: id });
    return jsonOk({
      id: updated.id,
      name: updated.name,
      category: updated.category,
      targetMinor: updated.targetMinor?.toString() ?? null,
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
      const [wallet] = await tx
        .select()
        .from(goalWallets)
        .where(and(eq(goalWallets.id, id), eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt)))
        .limit(1);
      if (!wallet) throw new AppError(404, 'not_found', 'Wallet not found.');

      const balances = await getUserBalances(tx, user.id);
      const bal = balances.walletBalances[wallet.id] ?? 0n;
      if (bal > 0n) {
        throw new AppError(409, 'wallet_non_zero_balance', 'Move funds back to your salary account before deleting this wallet.');
      }

      await tx.update(goalWallets).set({ deletedAt: new Date() }).where(eq(goalWallets.id, id));
      await tx
        .update(splitRules)
        .set({ status: 'DELETED', updatedAt: new Date() })
        .where(and(eq(splitRules.destinationType, 'WALLET'), eq(splitRules.destinationId, id)));
    });

    await writeAuditLog({ actorUserId: user.id, action: 'WALLET_DELETED', targetType: 'wallet', targetId: id });
    return jsonOk({ deleted: true });
  } catch (err) {
    return jsonError(err);
  }
}
