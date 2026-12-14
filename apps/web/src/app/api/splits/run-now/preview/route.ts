import { assertCsrf, requireKycApprovedUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';
import { buildRunNowPreview } from '@/server/run-now-preview';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireKycApprovedUser();
    const preview = await buildRunNowPreview(user.id);
    return jsonOk({
      availableMinor: preview.availableMinor,
      totalPlannedMinor: preview.totalPlannedMinor,
      remainingMinor: preview.remainingMinor,
      previewToken: preview.previewToken,
      previewExpiresAt: preview.previewExpiresAt,
      items: preview.items,
    });
  } catch (err) {
    return jsonError(err);
  }
}
