import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { db, emailTokens, users } from '@/server/db';
import { randomToken, sha256Hex } from '@/server/crypto';
import { checkRateLimit, writeAuditLog } from '@/server/auth';
import { jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getPublicEnv } from '@/lib/public-env';
import { drainEmailOutbox, enqueueEmail } from '@/server/providers/email';
import { EMAIL_VERIFICATION_EXPIRY_MINUTES, getEmailVerificationExpiresAt } from '@/server/auth-tokens';

export const runtime = 'nodejs';

const ResendSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

export async function POST(req: Request) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    await checkRateLimit(`resend:${ip}`, 5, 300);

    const { email } = await parseJsonBody(req, ResendSchema);
    await checkRateLimit(`resend_email:${email}`, 3, 300);

    const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (u && !u.emailVerifiedAt) {
      const rawToken = randomToken(24);
      await db.transaction(async (tx) => {
        await tx
          .update(emailTokens)
          .set({ usedAt: new Date() })
          .where(and(eq(emailTokens.userId, u.id), eq(emailTokens.purpose, 'VERIFY_EMAIL'), isNull(emailTokens.usedAt)));
        await tx.insert(emailTokens).values({
          userId: u.id,
          purpose: 'VERIFY_EMAIL',
          tokenHash: sha256Hex(rawToken),
          expiresAt: getEmailVerificationExpiresAt(),
        });
      });

      const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, '');
      const verifyUrl = `${appUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;

      await enqueueEmail({
        dedupeKey: `verify_resend:${u.id}:${sha256Hex(rawToken).slice(0, 12)}`,
        toEmail: u.email,
        template: 'VERIFY_EMAIL',
        subject: 'Verify your PaySplit email',
        html: `<p>Hi ${u.firstName},</p><p>Here is your new email verification link:</p><p><a href="${verifyUrl}">Verify Email</a></p><p>This verification link expires in ${EMAIL_VERIFICATION_EXPIRY_MINUTES} minutes. If it expires, you can request a new link.</p>`,
        text: `Hi ${u.firstName}, verify your email: ${verifyUrl}\n\nThis verification link expires in ${EMAIL_VERIFICATION_EXPIRY_MINUTES} minutes. If it expires, you can request a new link.`,
      });
      await drainEmailOutbox(3).catch(() => null);
      await writeAuditLog({ actorUserId: u.id, action: 'VERIFICATION_RESENT', targetType: 'user', targetId: u.id });
    }

    return jsonOk({ message: 'If the account is pending verification, a new link has been sent.' });
  } catch (err) {
    return jsonError(err);
  }
}
