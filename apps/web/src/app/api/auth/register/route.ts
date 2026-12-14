import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, emailTokens, kycProfiles, notificationPreferences, users, withTenantTx } from '@/server/db';
import { hashPassword, randomToken, sha256Hex } from '@/server/crypto';
import { checkRateLimit, writeAuditLog } from '@/server/auth';
import { jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getPublicEnv } from '@/lib/public-env';
import { drainEmailOutbox, enqueueEmail } from '@/server/providers/email';
import { EMAIL_VERIFICATION_EXPIRY_MINUTES, getEmailVerificationExpiresAt } from '@/server/auth-tokens';

export const runtime = 'nodejs';

const RegisterSchema = z
  .object({
    firstName: z.string().trim().min(1, 'First name is required').max(80),
    lastName: z.string().trim().min(1, 'Last name is required').max(80),
    email: z.string().trim().email('Valid email is required').toLowerCase(),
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
    await checkRateLimit(`register:${ip}`, 10, 300);

    const { firstName, lastName, email, password } = await parseJsonBody(req, RegisterSchema);

    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing) {
      // Safe generic response to prevent account enumeration while handling duplicates safely.
      await writeAuditLog({ action: 'USER_REGISTER_DUPLICATE', targetType: 'email', metadata: { emailDomain: email.split('@')[1] } });
      return jsonOk({
        message: 'If this email is eligible, a verification link has been sent.',
      }, 201);
    }

    const passwordHash = await hashPassword(password);
    const [created] = await db
      .insert(users)
      .values({
        firstName,
        lastName,
        email,
        passwordHash,
        role: 'USER',
      })
      .returning({ id: users.id, email: users.email });

    if (!created) throw new Error('Failed to create user');

    await withTenantTx(created.id, async (tx) => {
      await tx.insert(kycProfiles).values({ userId: created.id, region: 'NG', provider: 'dojah', status: 'NOT_STARTED' });
      await tx.insert(notificationPreferences).values({ userId: created.id });
    });

    const rawToken = randomToken(24);
    await db.insert(emailTokens).values({
      userId: created.id,
      purpose: 'VERIFY_EMAIL',
      tokenHash: sha256Hex(rawToken),
      expiresAt: getEmailVerificationExpiresAt(),
    });

    const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, '');
    const verifyUrl = `${appUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;

    await enqueueEmail({
      dedupeKey: `verify_email:${created.id}:${sha256Hex(rawToken).slice(0, 12)}`,
      toEmail: email,
      template: 'VERIFY_EMAIL',
      subject: 'Welcome to PaySplit — Verify your email',
      html: `<p>Hi ${firstName},</p><p>Welcome to PaySplit! Please verify your email address:</p><p><a href="${verifyUrl}">Verify Email</a></p><p>This verification link expires in ${EMAIL_VERIFICATION_EXPIRY_MINUTES} minutes. If it expires, you can request a new link.</p>`,
      text: `Hi ${firstName}, verify your PaySplit email: ${verifyUrl}\n\nThis verification link expires in ${EMAIL_VERIFICATION_EXPIRY_MINUTES} minutes. If it expires, you can request a new link.`,
    });

    await drainEmailOutbox(5).catch(() => null);
    await writeAuditLog({ actorUserId: created.id, action: 'USER_REGISTERED', targetType: 'user', targetId: created.id });

    return jsonOk(
      {
        message: 'If this email is eligible, a verification link has been sent.',
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
