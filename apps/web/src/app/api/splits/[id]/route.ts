import { and, asc, eq, inArray } from 'drizzle-orm';
import { splitExecutionItems, splitExecutions, transfers, withTenantTx } from '@/server/db';
import { requireVerifiedUser } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;

    const data = await withTenantTx(user.id, async (tx) => {
      const [exec] = await tx
        .select()
        .from(splitExecutions)
        .where(and(eq(splitExecutions.id, id), eq(splitExecutions.userId, user.id)))
        .limit(1);
      if (!exec) return null;

      const items = await tx
        .select()
        .from(splitExecutionItems)
        .where(eq(splitExecutionItems.executionId, exec.id))
        .orderBy(asc(splitExecutionItems.priority), asc(splitExecutionItems.createdAt));

      const itemIds = items.map((i) => i.id);
      const transferRows =
        itemIds.length > 0
          ? await tx.select().from(transfers).where(inArray(transfers.executionItemId, itemIds))
          : [];
      const transferByItem = new Map(transferRows.map((t) => [t.executionItemId, t]));

      const walletAllocatedMinor = items
        .filter((i) => i.destinationType === 'WALLET' && i.status === 'SUCCEEDED')
        .reduce((acc, i) => acc + i.actualMinor, 0n);
      const beneficiaryTransferredMinor = items
        .filter((i) => i.destinationType === 'BENEFICIARY' && i.status === 'SUCCEEDED')
        .reduce((acc, i) => acc + i.actualMinor, 0n);
      const pendingMinor = items
        .filter((i) => i.status === 'PENDING' || i.status === 'PLANNED')
        .reduce((acc, i) => acc + i.actualMinor, 0n);

      return {
        execution: {
          id: exec.id,
          executionReference: exec.id,
          salaryCreditId: exec.salaryCreditId,
          trigger: exec.trigger,
          salaryAmountMinor: exec.salaryAmountMinor.toString(),
          totalAllocatedMinor: exec.totalAllocatedMinor.toString(),
          walletAllocatedMinor: walletAllocatedMinor.toString(),
          beneficiaryTransferredMinor: beneficiaryTransferredMinor.toString(),
          pendingMinor: pendingMinor.toString(),
          remainingMinor: exec.remainingMinor.toString(),
          status: exec.status,
          createdAt: exec.createdAt,
        },
        items: items.map((i) => {
          const tr = transferByItem.get(i.id);
          return {
            id: i.id,
            ruleId: i.ruleId,
            ruleName: i.ruleNameSnapshot,
            destinationType: i.destinationType,
            destinationId: i.destinationId,
            destinationLabel: i.destinationLabelSnapshot,
            priority: i.priority,
            requestedMinor: i.requestedMinor.toString(),
            actualMinor: i.actualMinor.toString(),
            feeMinor: i.feeMinor.toString(),
            availableAtEvalMinor: i.availableAtEvalMinor.toString(),
            status: i.status,
            reason: i.reason,
            ledgerTxReference: i.destinationType === 'WALLET' && i.status === 'SUCCEEDED' ? `alloc_${i.id}` : null,
            transferReference: tr?.reference ?? null,
            providerTransferId: tr?.providerTransferId ?? null,
            transferStatus: tr?.status ?? null,
          };
        }),
      };
    });

    if (!data) throw new AppError(404, 'not_found', 'Split execution not found.');
    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}
