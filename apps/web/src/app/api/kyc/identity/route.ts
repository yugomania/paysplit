import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { kycProfiles, kycSecrets, withTenantTx } from '@/server/db';
import { encryptSecret, hmacFingerprint, maskId } from '@/server/crypto';
import { assertCsrf, checkRateLimit, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getVerificationProvider } from '@/server/providers/dojah';

export const runtime = 'nodejs';

const IdentitySchema = z.object({
  idType: z.enum(['BVN', 'NIN']),
  idNumber: z
    .string()
    .trim()
    .regex(/^\d{11}$/, 'BVN or NIN must be exactly 11 digits'),
});

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    await checkRateLimit(`kyc_id:${user.id}`, 10, 600);

    if (!user.country || !user.phone) {
      throw new AppError(400, 'profile_incomplete', 'Please set your country and phone number first.');
    }

    const { idType, idNumber } = await parseJsonBody(req, IdentitySchema);
    const provider = getVerificationProvider(user.country);

    const result = await provider.verifyIdentity({
      idType,
      idNumber,
      firstName: user.firstName,
      lastName: user.lastName,
    });

    const masked = maskId(idNumber);
    const fingerprint = hmacFingerprint(`${idType}:${idNumber}`);

    const isSimulated = Boolean(provider.isSimulated);
    const providerName = isSimulated ? 'demo' : 'dojah';

    await withTenantTx(user.id, async (tx) => {
      await tx
        .update(kycProfiles)
        .set({
          provider: providerName,
          status: result.status,
          idType,
          maskedId: masked,
          idFingerprint: fingerprint,
          providerRef: result.providerRef ?? null,
          failureReason: result.reason ?? null,
          livenessPassed: 0,
          updatedAt: new Date(),
        })
        .where(eq(kycProfiles.userId, user.id));

      if (result.status === 'IN_PROGRESS') {
        const enc = encryptSecret(idNumber);
        await tx
          .insert(kycSecrets)
          .values({ userId: user.id, idType, ciphertext: enc.ciphertext, iv: enc.iv, tag: enc.tag })
          .onConflictDoUpdate({
            target: kycSecrets.userId,
            set: { idType, ciphertext: enc.ciphertext, iv: enc.iv, tag: enc.tag, createdAt: new Date() },
          });
      } else {
        await tx.delete(kycSecrets).where(eq(kycSecrets.userId, user.id));
      }
    });

    await writeAuditLog({
      actorUserId: user.id,
      action: 'KYC_IDENTITY_SUBMITTED',
      targetType: 'kyc_profile',
      targetId: user.id,
      metadata: { idType, status: result.status },
    });

    return jsonOk({
      status: result.status,
      idType,
      maskedId: masked,
      reason: result.reason ?? null,
    });
  } catch (err) {
    return jsonError(err);
  }
}
