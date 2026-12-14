import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { kycProfiles, kycSecrets, notifications, withTenantTx } from '@/server/db';
import { decryptSecret } from '@/server/crypto';
import { assertCsrf, checkRateLimit, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getVerificationProvider } from '@/server/providers/dojah';
import { drainEmailOutbox, enqueueEmail } from '@/server/providers/email';

export const runtime = 'nodejs';

const LivenessSchema = z.object({
  selfieBase64: z.string().min(20, 'Selfie image payload is required').max(6_000_000),
});

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    await checkRateLimit(`kyc_liveness:${user.id}`, 10, 600);

    const [profile] = await withTenantTx(user.id, (tx) =>
      tx.select().from(kycProfiles).where(eq(kycProfiles.userId, user.id)).limit(1),
    );
    if (!profile || !profile.idType || (profile.status !== 'IN_PROGRESS' && profile.status !== 'ACTION_REQUIRED')) {
      throw new AppError(400, 'kyc_step_invalid', 'Complete identity verification before liveness check.');
    }

    const [secretRow] = await withTenantTx(user.id, (tx) =>
      tx.select().from(kycSecrets).where(eq(kycSecrets.userId, user.id)).limit(1),
    );
    if (!secretRow) {
      throw new AppError(400, 'kyc_secret_expired', 'Identity session expired. Please re-submit your BVN or NIN.');
    }

    const { selfieBase64 } = await parseJsonBody(req, LivenessSchema);
    const idNumber = decryptSecret(secretRow);
    const provider = getVerificationProvider(user.country ?? 'NG');

    // Never persist selfieBase64; only forward in-memory to provider.
    const result = await provider.verifyLiveness({
      idType: profile.idType as 'BVN' | 'NIN',
      idNumber,
      selfieBase64,
    });

    const approved = result.status === 'APPROVED';

    await withTenantTx(user.id, async (tx) => {
      await tx
        .update(kycProfiles)
        .set({
          status: result.status,
          livenessPassed: approved ? 1 : 0,
          providerRef: result.providerRef ?? profile.providerRef,
          failureReason: result.reason ?? null,
          updatedAt: new Date(),
        })
        .where(eq(kycProfiles.userId, user.id));

      if (!approved && result.status === 'REJECTED') {
        await tx.delete(kycSecrets).where(eq(kycSecrets.userId, user.id));
      }

      await tx.insert(notifications).values({
        userId: user.id,
        kind: approved ? 'KYC_APPROVED' : result.status === 'REJECTED' ? 'KYC_REJECTED' : 'KYC_UPDATE',
        title: approved ? 'Identity Verification Successful' : 'Identity Verification Update',
        body: approved
          ? 'Your identity has been verified. You can now create your dedicated salary account and set up your salary splits.'
          : `Your verification status is ${result.status}. ${result.reason ?? ''}`.trim(),
      });
    });

    await enqueueEmail({
      dedupeKey: `kyc_result:${user.id}:${result.status}:${Date.now()}`,
      toEmail: user.email,
      template: 'KYC_RESULT',
      subject: approved ? 'PaySplit KYC Approved' : 'PaySplit KYC Update',
      html: approved
        ? `<p>Hi ${user.firstName},</p><p>Your identity and liveness verification is <strong>approved</strong>.</p>`
        : `<p>Hi ${user.firstName},</p><p>Your verification status is <strong>${result.status}</strong>. ${result.reason ?? ''}</p>`,
      text: approved
        ? `Hi ${user.firstName}, your KYC is approved.`
        : `Hi ${user.firstName}, your KYC status is ${result.status}. ${result.reason ?? ''}`,
    });
    await drainEmailOutbox(3).catch(() => null);

    await writeAuditLog({
      actorUserId: user.id,
      action: 'KYC_LIVENESS_CHECKED',
      targetType: 'kyc_profile',
      targetId: user.id,
      metadata: { status: result.status, livenessPassed: approved },
    });

    return jsonOk({
      status: result.status,
      livenessPassed: approved,
      reason: result.reason ?? null,
    });
  } catch (err) {
    return jsonError(err);
  }
}
