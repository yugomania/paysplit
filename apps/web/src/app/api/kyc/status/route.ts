import { eq } from 'drizzle-orm';
import { kycProfiles, withTenantTx } from '@/server/db';
import { requireVerifiedUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const [profile] = await withTenantTx(user.id, (tx) =>
      tx
        .select()
        .from(kycProfiles)
        .where(eq(kycProfiles.userId, user.id))
        .limit(1),
    );

    return jsonOk({
      status: profile?.status ?? 'NOT_STARTED',
      region: profile?.region ?? user.country ?? 'NG',
      provider: profile?.provider ?? 'dojah',
      isSimulated: profile?.provider === 'demo',
      idType: profile?.idType ?? null,
      maskedId: profile?.maskedId ?? null,
      livenessPassed: Boolean(profile?.livenessPassed),
      failureReason: profile?.failureReason ?? null,
      profileComplete: Boolean(user.country && user.phone),
    });
  } catch (err) {
    return jsonError(err);
  }
}
