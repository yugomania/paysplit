import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { nextExpectedDate } from '@paysplit/core';
import { salaryAccounts, withTenantTx } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

const ScheduleSchema = z.object({
  expectedDayOfMonth: z.number().int().min(1).max(31),
});

export async function PATCH(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const { expectedDayOfMonth } = await parseJsonBody(req, ScheduleSchema);

    const updated = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .update(salaryAccounts)
        .set({ expectedDayOfMonth, updatedAt: new Date() })
        .where(eq(salaryAccounts.userId, user.id))
        .returning();
      return row ?? null;
    });

    if (!updated) {
      throw new AppError(404, 'salary_account_not_found', 'Provision your salary account before setting an expected salary date.');
    }

    await writeAuditLog({
      actorUserId: user.id,
      action: 'EXPECTED_SALARY_DATE_UPDATED',
      targetType: 'salary_account',
      targetId: updated.id,
      metadata: { expectedDayOfMonth },
    });

    return jsonOk({
      expectedDayOfMonth,
      nextExpectedDate: nextExpectedDate(new Date(), expectedDayOfMonth).toISOString(),
    });
  } catch (err) {
    return jsonError(err);
  }
}
