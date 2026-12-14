import { z } from 'zod';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { db, emailTokens, notifications, sessions, users, withAdminTx } from '@/server/db';
import { hashPassword, sha256Hex } from '@/server/crypto';
import { checkRateLimit, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { drainEmailOutbox, enqueueEmail } from '@/server/providers/email';

export const runtime = 'nodejs';

const ResetSchema = z
  .object({
    token: z.string().min(10, 'Invalid reset token'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Password must include an uppercase letter')
      .regex(/[a-z]/, 'Password must include a lowercase letter')
      .regex(/[0-9]/, 'Password must include a number'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export async function POST(req: Request) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    await checkRateLimit(`reset:${ip}`, 10, 300);

    const { token, password } = await parseJsonBody(req, ResetSchema);
    const tokenHash = sha256Hex(token);

    const [row] = await db
      .select()
      .from(emailTokens)
      .where(
        and(
          eq(emailTokens.tokenHash, tokenHash),
          eq(emailTokens.purpose, 'RESET_PASSWORD'),
          isNull(emailTokens.usedAt),
          gt(emailTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);

    if (!row) {
      throw new AppError(
        400,
        'invalid_token',
        'This password reset link has expired or is no longer valid. Request a new link to continue.',
      );
    }

    const newHash = await hashPassword(password);
    await db.transaction(async (tx) => {
      const updated = await tx
        .update(emailTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(emailTokens.id, row.id), isNull(emailTokens.usedAt)))
        .returning({ id: emailTokens.id });

      if (updated.length === 0) {
        throw new AppError(
          400,
          'invalid_token',
          'This password reset link has expired or is no longer valid. Request a new link to continue.',
        );
      }

      await tx.update(users).set({ passwordHash: newHash, updatedAt: new Date() }).where(eq(users.id, row.userId));
      // Revoke all active sessions on password reset
      await tx.delete(sessions).where(eq(sessions.userId, row.userId));
    });

    const [u] = await db.select().from(users).where(eq(users.id, row.userId)).limit(1);
    if (u) {
      await withAdminTx((tx) =>
        tx.insert(notifications).values({
          userId: u.id,
          kind: 'SECURITY_ALERT',
          title: 'Password reset completed',
          body: 'Your PaySplit password was reset and all previous sessions were signed out.',
        }),
      );
      await enqueueEmail({
        dedupeKey: `pw_changed:${u.id}:${row.id}`,
        toEmail: u.email,
        template: 'SECURITY_ALERT',
        subject: 'Your PaySplit password was reset',
        html: `<p>Hi ${u.firstName},</p><p>Your PaySplit password was successfully reset and all previous sessions have been signed out.</p>`,
        text: `Hi ${u.firstName}, your PaySplit password was reset and all previous sessions were signed out.`,
      });
      await drainEmailOutbox(3).catch(() => null);
    }

    await writeAuditLog({ actorUserId: row.userId, action: 'PASSWORD_RESET_COMPLETED', targetType: 'user', targetId: row.userId });
    return jsonOk({ reset: true, role: u?.role ?? 'USER' });
  } catch (err) {
    return jsonError(err);
  }
}
