import { assertCsrf, checkRateLimit, requireKycApprovedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { executeSplit } from '@/server/split-service';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireKycApprovedUser();
    await checkRateLimit(`run_now:${user.id}`, 5, 60);

    const result = await executeSplit({
      userId: user.id,
      salaryCreditId: null,
      trigger: 'MANUAL',
    });

    if (!result) {
      throw new AppError(
        400,
        'nothing_to_split',
        'No eligible unallocated salary funds or active split rules available.',
      );
    }

    await writeAuditLog({
      actorUserId: user.id,
      action: 'MANUAL_SPLIT_EXECUTED',
      targetType: 'split_execution',
      targetId: result.executionId,
    });

    return jsonOk(result, 201);
  } catch (err) {
    return jsonError(err);
  }
}
