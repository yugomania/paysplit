import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { db, emailTokens, users } from '@/server/db';
import { randomToken, sha256Hex } from '@/server/crypto';
import { checkRateLimit, writeAuditLog } from '@/server/auth';
import { jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getPublicEnv } from '@/lib/public-env';
import { drainEmailOutbox, enqueueEmail } from '@/server/providers/email';
import { PASSWORD_RESET_EXPIRY_MINUTES, getPasswordResetExpiresAt } from '@/server/auth-tokens';

export const runtime = 'nodejs';

const ForgotSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

export async function POST(req: Request) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    await checkRateLimit(`forgot:${ip}`, 5, 300);

    const { email } = await parseJsonBody(req, ForgotSchema);
    await checkRateLimit(`forgot_email:${email}`, 3, 300);

    const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (u) {
      const rawToken = randomToken(24);
      await db.transaction(async (tx) => {
        await tx
          .update(emailTokens)
          .set({ usedAt: new Date() })
          .where(and(eq(emailTokens.userId, u.id), eq(emailTokens.purpose, 'RESET_PASSWORD'), isNull(emailTokens.usedAt)));
        await tx.insert(emailTokens).values({
          userId: u.id,
          purpose: 'RESET_PASSWORD',
          tokenHash: sha256Hex(rawToken),
          expiresAt: getPasswordResetExpiresAt(),
        });
      });

      const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, '');
      const resetPath = u.role === 'ADMIN' ? '/admin/reset-password' : '/reset-password';
      const resetUrl = `${appUrl}${resetPath}?token=${encodeURIComponent(rawToken)}`;

      await enqueueEmail({
        dedupeKey: `pw_reset:${u.id}:${sha256Hex(rawToken).slice(0, 12)}`,
        toEmail: u.email,
        template: 'PASSWORD_RESET',
        subject: 'Reset your PaySplit password',
        html: `<p>Hi ${u.firstName},</p><p>Click below to reset your password:</p><p><a href="${resetUrl}">Reset Password</a></p><p>This password reset link expires in ${PASSWORD_RESET_EXPIRY_MINUTES} minutes. If you did not request a password reset, you can safely ignore this email.</p>`,
        text: `Hi ${u.firstName}, reset your PaySplit password: ${resetUrl}\n\nThis password reset link expires in ${PASSWORD_RESET_EXPIRY_MINUTES} minutes. If you did not request a password reset, you can safely ignore this email.`,
      });
      await drainEmailOutbox(3).catch(() => null);
      await writeAuditLog({ actorUserId: u.id, action: 'PASSWORD_RESET_REQUESTED', targetType: 'user', targetId: u.id });
    }

    return jsonOk({ message: 'If an account exists for that email, a reset link has been sent.' });
  } catch (err) {
    return jsonError(err);
  }
}
