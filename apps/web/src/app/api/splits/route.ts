import { desc, eq } from 'drizzle-orm';
import { splitExecutions, withTenantTx } from '@/server/db';
import { requireVerifiedUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const rows = await withTenantTx(user.id, (tx) =>
      tx
        .select()
        .from(splitExecutions)
        .where(eq(splitExecutions.userId, user.id))
        .orderBy(desc(splitExecutions.createdAt))
        .limit(50),
    );
    return jsonOk(
      rows.map((e) => ({
        id: e.id,
        trigger: e.trigger,
        salaryAmountMinor: e.salaryAmountMinor.toString(),
        totalAllocatedMinor: e.totalAllocatedMinor.toString(),
        remainingMinor: e.remainingMinor.toString(),
        status: e.status,
        createdAt: e.createdAt,
      })),
    );
  } catch (err) {
    return jsonError(err);
  }
}
