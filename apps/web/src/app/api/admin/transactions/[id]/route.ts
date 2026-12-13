import { asc, eq, inArray } from 'drizzle-orm';
import {
  beneficiaries,
  goalWallets,
  salaryCredits,
  splitExecutionItems,
  splitExecutions,
  splitRules,
  transfers,
  users,
  withAdminTx,
} from '@/server/db';
import { requireAdmin } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const { id } = await ctx.params;

    const data = await withAdminTx(async (tx) => {
      const [credit] = await tx.select().from(salaryCredits).where(eq(salaryCredits.id, id)).limit(1);
      if (!credit) return null;

      const [u] = await tx.select().from(users).where(eq(users.id, credit.userId)).limit(1);
      const [exec] = await tx
        .select()
        .from(splitExecutions)
        .where(eq(splitExecutions.salaryCreditId, credit.id))
        .limit(1);

      const items = exec
        ? await tx
            .select()
            .from(splitExecutionItems)
            .where(eq(splitExecutionItems.executionId, exec.id))
            .orderBy(asc(splitExecutionItems.priority), asc(splitExecutionItems.createdAt))
        : [];

      const itemIds = items.map((i) => i.id);
      const trRows =
        itemIds.length > 0
          ? await tx.select().from(transfers).where(inArray(transfers.executionItemId, itemIds))
          : [];
      const trByItem = new Map(trRows.map((t) => [t.executionItemId, t]));

      const wallets = await tx.select().from(goalWallets).where(eq(goalWallets.userId, credit.userId));
      const bens = await tx.select().from(beneficiaries).where(eq(beneficiaries.userId, credit.userId));
      const rules = await tx.select().from(splitRules).where(eq(splitRules.userId, credit.userId));

      const wMap = new Map(wallets.map((w) => [w.id, w]));
      const bMap = new Map(bens.map((b) => [b.id, b]));
      const rMap = new Map(rules.map((r) => [r.id, r]));

      return {
        transaction: {
          id: credit.id,
          providerEventId: credit.providerEventId,
          providerTxRef: credit.providerTxRef,
          amountMinor: credit.amountMinor.toString(),
          feeMinor: credit.feeMinor.toString(),
          netMinor: credit.netMinor.toString(),
          currency: credit.currency,
          status: credit.status,
          createdAt: credit.createdAt,
        },
        user: u
          ? {
              id: u.id,
              email: u.email,
              name: `${u.firstName} ${u.lastName}`,
            }
          : null,
        execution: exec
          ? {
              id: exec.id,
              trigger: exec.trigger,
              salaryAmountMinor: exec.salaryAmountMinor.toString(),
              totalAllocatedMinor: exec.totalAllocatedMinor.toString(),
              remainingMinor: exec.remainingMinor.toString(),
              status: exec.status,
              createdAt: exec.createdAt,
            }
          : null,
        items: items.map((i) => {
          const tr = trByItem.get(i.id);
          const rule = rMap.get(i.ruleId);
          const ben = i.destinationType === 'BENEFICIARY' ? bMap.get(i.destinationId) : undefined;
          const wal = i.destinationType === 'WALLET' ? wMap.get(i.destinationId) : undefined;
          return {
            id: i.id,
            ruleId: i.ruleId,
            ruleName: i.ruleNameSnapshot,
            ruleMethod: rule?.method ?? null,
            ruleValue: rule ? rule.value.toString() : null,
            ruleStatus: rule?.status ?? null,
            destinationType: i.destinationType,
            destinationId: i.destinationId,
            destinationLabel: i.destinationLabelSnapshot,
            destinationMaskedDetail: ben
              ? `${ben.bankName} ******${ben.accountLast4}`
              : wal
                ? `Wallet (${wal.category})`
                : null,
            priority: i.priority,
            requestedMinor: i.requestedMinor.toString(),
            actualMinor: i.actualMinor.toString(),
            feeMinor: i.feeMinor.toString(),
            status: i.status,
            reason: i.reason,
            transfer: tr
              ? {
                  reference: tr.reference,
                  providerTransferId: tr.providerTransferId,
                  status: tr.status,
                  failureReason: tr.failureReason,
                }
              : null,
          };
        }),
      };
    });

    if (!data) throw new AppError(404, 'not_found', 'Admin transaction not found.');
    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}
