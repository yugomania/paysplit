import { desc, eq, inArray } from 'drizzle-orm';
import { splitExecutionItems, splitExecutions, withTenantTx } from '@/server/db';
import { requireVerifiedUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const { rows, items } = await withTenantTx(user.id, async (tx) => {
      const execRows = await tx
        .select()
        .from(splitExecutions)
        .where(eq(splitExecutions.userId, user.id))
        .orderBy(desc(splitExecutions.createdAt))
        .limit(50);

      if (execRows.length === 0) return { rows: execRows, items: [] };

      const itemRows = await tx
        .select()
        .from(splitExecutionItems)
        .where(
          inArray(
            splitExecutionItems.executionId,
            execRows.map((e) => e.id),
          ),
        );
      return { rows: execRows, items: itemRows };
    });

    const itemsByExec = new Map<string, typeof items>();
    for (const item of items) {
      const list = itemsByExec.get(item.executionId) ?? [];
      list.push(item);
      itemsByExec.set(item.executionId, list);
    }

    return jsonOk(
      rows.map((e) => {
        const execItems = itemsByExec.get(e.id) ?? [];
        const walletAllocatedMinor = execItems
          .filter((i) => i.destinationType === 'WALLET' && i.status === 'SUCCEEDED')
          .reduce((acc, i) => acc + i.actualMinor, 0n);
        const beneficiaryTransferredMinor = execItems
          .filter((i) => i.destinationType === 'BENEFICIARY' && i.status === 'SUCCEEDED')
          .reduce((acc, i) => acc + i.actualMinor, 0n);
        const pendingMinor = execItems
          .filter((i) => i.status === 'PENDING' || i.status === 'PLANNED')
          .reduce((acc, i) => acc + i.actualMinor, 0n);

        return {
          id: e.id,
          executionReference: e.id,
          salaryCreditId: e.salaryCreditId,
          trigger: e.trigger,
          salaryAmountMinor: e.salaryAmountMinor.toString(),
          totalAllocatedMinor: e.totalAllocatedMinor.toString(),
          walletAllocatedMinor: walletAllocatedMinor.toString(),
          beneficiaryTransferredMinor: beneficiaryTransferredMinor.toString(),
          pendingMinor: pendingMinor.toString(),
          remainingMinor: e.remainingMinor.toString(),
          status: e.status,
          createdAt: e.createdAt,
        };
      }),
    );
  } catch (err) {
    return jsonError(err);
  }
}
