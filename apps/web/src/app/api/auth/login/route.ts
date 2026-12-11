import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, users } from '@/server/db';
import { verifyPassword } from '@/server/crypto';
import { checkRateLimit, rotateSession, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { drainEmailOutbox, enqueueEmail } from '@/server/providers/email';

export const runtime = 'nodejs';

const LoginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
  adminOnly: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    await checkRateLimit(`login:${ip}`, 15, 300);

    const { email, password, adminOnly } = await parseJsonBody(req, LoginSchema);
    await checkRateLimit(`login_email:${email}`, 10, 300);

    const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const valid = u ? await verifyPassword(password, u.passwordHash) : false;

    if (!u || !valid) {
      throw new AppError(401, 'invalid_credentials', 'Invalid email or password.');
    }

    if (adminOnly && u.role !== 'ADMIN') {
      throw new AppError(403, 'admin_required', 'Administrator access is required.');
    }

    if (!u.emailVerifiedAt && u.role !== 'ADMIN') {
      throw new AppError(403, 'email_not_verified', 'Please verify your email address before signing in.');
    }

    await rotateSession(u.id);
    await writeAuditLog({
      actorUserId: u.id,
      action: u.role === 'ADMIN' ? 'ADMIN_LOGIN' : 'USER_LOGIN',
      targetType: 'user',
      targetId: u.id,
    });

    await enqueueEmail({
      dedupeKey: `login_alert:${u.id}:${Math.floor(Date.now() / 60_000)}`,
      toEmail: u.email,
      template: 'SECURITY_ALERT',
      subject: 'New sign-in to your PaySplit account',
      html: `<p>Hi ${u.firstName},</p><p>A new sign-in to your PaySplit account was detected. If this was not you, reset your password immediately.</p>`,
      text: `Hi ${u.firstName}, a new sign-in to your PaySplit account was detected. If this was not you, reset your password immediately.`,
    });
    await drainEmailOutbox(3).catch(() => null);

    return jsonOk({
      id: u.id,
      role: u.role,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      emailVerified: Boolean(u.emailVerifiedAt),
    });
  } catch (err) {
    return jsonError(err);
  }
}
