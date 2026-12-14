import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { splitExecutionItems, splitExecutions, withTenantTx } from '@/server/db';
import { assertCsrf, checkRateLimit, requireKycApprovedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { assertFreshRunNowPreview } from '@/server/run-now-preview';
import { executeSplit } from '@/server/split-service';

export const runtime = 'nodejs';

const RunNowSchema = z.object({
  confirmed: z.literal(true, { message: 'Explicit confirmation is required to run split.' }),
  idempotencyKey: z.string().trim().min(8, 'Valid idempotencyKey is required').max(120),
  previewToken: z.string().min(10).optional(),
});

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireKycApprovedUser();
    await checkRateLimit(`run_now:${user.id}`, 5, 60);

    let rawBody: unknown = undefined;
    try {
      const text = await req.text();
      if (text.trim().length > 0) rawBody = JSON.parse(text);
    } catch {
      throw new AppError(400, 'invalid_json', 'Request body must be valid JSON.');
    }

    const parsed = RunNowSchema.safeParse(rawBody);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? 'Explicit confirmation and idempotencyKey are required.';
      throw new AppError(400, 'validation_failed', msg);
    }

    if (parsed.data.previewToken) {
      await assertFreshRunNowPreview(user.id, parsed.data.previewToken);
    }

    const result = await executeSplit({
      userId: user.id,
      salaryCreditId: null,
      trigger: 'MANUAL',
      idempotencyKey: parsed.data.idempotencyKey,
    });

    if (!result) {
      throw new AppError(
        400,
        'nothing_to_split',
        'No eligible unallocated salary funds or active split rules available.',
      );
    }

    const summary = await withTenantTx(user.id, async (tx) => {
      const [exec] = await tx
        .select()
        .from(splitExecutions)
        .where(eq(splitExecutions.id, result.executionId))
        .limit(1);
      const items = await tx
        .select()
        .from(splitExecutionItems)
        .where(eq(splitExecutionItems.executionId, result.executionId));
      return { exec, items };
    });

    await writeAuditLog({
      actorUserId: user.id,
      action: 'MANUAL_SPLIT_EXECUTED',
      targetType: 'split_execution',
      targetId: result.executionId,
    });

    return jsonOk(
      {
        executionId: result.executionId,
        executionReference: result.executionId,
        status: summary.exec?.status ?? 'PENDING',
        salaryAmountMinor: summary.exec?.salaryAmountMinor.toString() ?? '0',
        totalAllocatedMinor: summary.exec?.totalAllocatedMinor.toString() ?? '0',
        remainingMinor: summary.exec?.remainingMinor.toString() ?? '0',
        itemCount: summary.items.length,
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
