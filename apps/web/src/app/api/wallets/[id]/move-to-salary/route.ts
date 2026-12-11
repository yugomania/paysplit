import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { formatNaira, nairaToKobo, postings } from '@paysplit/core';
import { goalWallets, withTenantTx } from '@/server/db';
import { assertCsrf, requireKycApprovedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getUserBalances, lockUserSalaryAccount, postLedgerTransaction } from '@/server/ledger-service';

export const runtime = 'nodejs';

const MoveSchema = z.object({
  amountNaira: z.string().trim().min(1, 'Amount is required'),
  idempotencyKey: z.string().trim().min(6).max(120).optional(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertCsrf(req);
    const user = await requireKycApprovedUser();
    const { id } = await ctx.params;
    const body = await parseJsonBody(req, MoveSchema);

    let amountMinor: bigint;
    try {
      amountMinor = nairaToKobo(body.amountNaira);
      if (amountMinor <= 0n) throw new Error('Must be > 0');
    } catch {
      throw new AppError(400, 'validation_failed', 'Enter a valid positive amount.');
    }

    const ref = body.idempotencyKey ? `wts_${user.id}_${body.idempotencyKey}` : `wts_${crypto.randomUUID()}`;

    const result = await withTenantTx(user.id, async (tx) => {
      await lockUserSalaryAccount(tx, user.id);

      const [wallet] = await tx
        .select()
        .from(goalWallets)
        .where(and(eq(goalWallets.id, id), eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt)))
        .limit(1);
      if (!wallet) throw new AppError(404, 'not_found', 'Wallet not found.');

      const balances = await getUserBalances(tx, user.id);
      const walletBal = balances.walletBalances[wallet.id] ?? 0n;
      if (amountMinor > walletBal) {
        throw new AppError(
          400,
          'insufficient_wallet_balance',
          `Amount exceeds available wallet balance (${formatNaira(walletBal)}).`,
        );
      }

      const txId = await postLedgerTransaction(
        tx,
        postings.walletToSalary(ref, user.id, wallet.id, amountMinor),
        {
          userId: user.id,
          description: `Moved from ${wallet.name} to Salary Account`,
          metadata: { walletId: wallet.id },
        },
      );

      return { transactionId: txId, reference: ref, amountMinor: amountMinor.toString() };
    });

    await writeAuditLog({
      actorUserId: user.id,
      action: 'WALLET_MOVED_TO_SALARY',
      targetType: 'wallet',
      targetId: id,
      metadata: { amountMinor: result.amountMinor, reference: result.reference },
    });

    return jsonOk(result);
  } catch (err) {
    return jsonError(err);
  }
}
