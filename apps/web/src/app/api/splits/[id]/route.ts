import { and, asc, eq } from 'drizzle-orm';
import { splitExecutionItems, splitExecutions, withTenantTx } from '@/server/db';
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
        .orderBy(asc(splitExecutionItems.priority));

      return {
        execution: {
          id: exec.id,
          trigger: exec.trigger,
          salaryAmountMinor: exec.salaryAmountMinor.toString(),
          totalAllocatedMinor: exec.totalAllocatedMinor.toString(),
          remainingMinor: exec.remainingMinor.toString(),
          status: exec.status,
          createdAt: exec.createdAt,
        },
        items: items.map((i) => ({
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
        })),
      };
    });

    if (!data) throw new AppError(404, 'not_found', 'Split execution not found.');
    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}
