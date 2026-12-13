import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, notifications, users, withAdminTx } from '@/server/db';
import { hashPassword, verifyPassword } from '@/server/crypto';
import { assertCsrf, requireUser, revokeAllUserSessions, rotateSession, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { drainEmailOutbox, enqueueEmail } from '@/server/providers/email';

export const runtime = 'nodejs';

const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters')
      .regex(/[A-Z]/, 'New password must include an uppercase letter')
      .regex(/[a-z]/, 'New password must include a lowercase letter')
      .regex(/[0-9]/, 'New password must include a number'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const authUser = await requireUser();
    const { currentPassword, newPassword } = await parseJsonBody(req, ChangePasswordSchema);

    const [u] = await db.select().from(users).where(eq(users.id, authUser.id)).limit(1);
    if (!u || !(await verifyPassword(currentPassword, u.passwordHash))) {
      throw new AppError(401, 'invalid_credentials', 'Current password is incorrect.');
    }

    const nextHash = await hashPassword(newPassword);
    await db.update(users).set({ passwordHash: nextHash, updatedAt: new Date() }).where(eq(users.id, u.id));
    await revokeAllUserSessions(u.id);
    await rotateSession(u.id);

    await withAdminTx((tx) =>
      tx.insert(notifications).values({
        userId: u.id,
        kind: 'SECURITY_ALERT',
        title: 'Password changed',
        body: 'Your PaySplit password was changed and other active sessions were signed out.',
      }),
    );

    await enqueueEmail({
      dedupeKey: `pw_change:${u.id}:${Math.floor(Date.now() / 1000)}`,
      toEmail: u.email,
      template: 'SECURITY_ALERT',
      subject: 'Your PaySplit password was changed',
      html: `<p>Hi ${u.firstName},</p><p>Your PaySplit password was changed and other sessions were signed out.</p>`,
      text: `Hi ${u.firstName}, your PaySplit password was changed and other sessions were signed out.`,
    });
    await drainEmailOutbox(3).catch(() => null);

    await writeAuditLog({ actorUserId: u.id, action: 'PASSWORD_CHANGED', targetType: 'user', targetId: u.id });
    return jsonOk({ changed: true });
  } catch (err) {
    return jsonError(err);
  }
}
