import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { notificationPreferences, withTenantTx } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { jsonError, jsonOk, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

const PrefsSchema = z.object({
  salaryReceived: z.boolean().optional(),
  disbursementReceipt: z.boolean().optional(),
  failedTransfer: z.boolean().optional(),
  monthlySummary: z.boolean().optional(),
});

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const [prefs] = await withTenantTx(user.id, (tx) =>
      tx.select().from(notificationPreferences).where(eq(notificationPreferences.userId, user.id)).limit(1),
    );

    return jsonOk({
      salaryReceived: prefs ? prefs.salaryReceived === 1 : true,
      disbursementReceipt: prefs ? prefs.disbursementReceipt === 1 : true,
      failedTransfer: prefs ? prefs.failedTransfer === 1 : true,
      monthlySummary: prefs ? prefs.monthlySummary === 1 : true,
      mandatoryNotices: ['VERIFY_EMAIL', 'RESET_PASSWORD', 'SECURITY_ALERT', 'KYC_STATUS'],
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const body = await parseJsonBody(req, PrefsSchema);

    const saved = await withTenantTx(user.id, async (tx) => {
      const [existing] = await tx
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, user.id))
        .limit(1);

      const next = {
        salaryReceived: body.salaryReceived !== undefined ? (body.salaryReceived ? 1 : 0) : (existing?.salaryReceived ?? 1),
        disbursementReceipt:
          body.disbursementReceipt !== undefined ? (body.disbursementReceipt ? 1 : 0) : (existing?.disbursementReceipt ?? 1),
        failedTransfer: body.failedTransfer !== undefined ? (body.failedTransfer ? 1 : 0) : (existing?.failedTransfer ?? 1),
        monthlySummary: body.monthlySummary !== undefined ? (body.monthlySummary ? 1 : 0) : (existing?.monthlySummary ?? 1),
        updatedAt: new Date(),
      };

      const [row] = await tx
        .insert(notificationPreferences)
        .values({ userId: user.id, ...next })
        .onConflictDoUpdate({
          target: notificationPreferences.userId,
          set: next,
        })
        .returning();
      return row!;
    });

    await writeAuditLog({
      actorUserId: user.id,
      action: 'NOTIFICATION_PREFS_UPDATED',
      targetType: 'notification_preferences',
      targetId: user.id,
    });

    return jsonOk({
      salaryReceived: saved.salaryReceived === 1,
      disbursementReceipt: saved.disbursementReceipt === 1,
      failedTransfer: saved.failedTransfer === 1,
      monthlySummary: saved.monthlySummary === 1,
      mandatoryNotices: ['VERIFY_EMAIL', 'RESET_PASSWORD', 'SECURITY_ALERT', 'KYC_STATUS'],
    });
  } catch (err) {
    return jsonError(err);
  }
}
