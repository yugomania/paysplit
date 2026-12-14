import { z } from 'zod';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { db, emailTokens, users } from '@/server/db';
import { checkRateLimit, rotateSession, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { sha256Hex } from '@/server/crypto';

export const runtime = 'nodejs';

const VerifySchema = z.object({
  token: z.string().min(10, 'Invalid verification token'),
});

export async function POST(req: Request) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    await checkRateLimit(`verify_email:${ip}`, 20, 300);

    const { token } = await parseJsonBody(req, VerifySchema);
    const tokenHash = sha256Hex(token);

    const [row] = await db
      .select()
      .from(emailTokens)
      .where(
        and(
          eq(emailTokens.tokenHash, tokenHash),
          eq(emailTokens.purpose, 'VERIFY_EMAIL'),
          isNull(emailTokens.usedAt),
          gt(emailTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);

    if (!row) {
      throw new AppError(
        400,
        'invalid_token',
        'This verification link has expired or is no longer valid. Request a new verification email to continue.',
      );
    }

    await db.transaction(async (tx) => {
      const updated = await tx
        .update(emailTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(emailTokens.id, row.id), isNull(emailTokens.usedAt)))
        .returning({ id: emailTokens.id });

      if (updated.length === 0) {
        throw new AppError(400, 'invalid_token', 'Verification link has already been used.');
      }

      await tx
        .update(users)
        .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, row.userId));
    });

    await rotateSession(row.userId);
    await writeAuditLog({ actorUserId: row.userId, action: 'EMAIL_VERIFIED', targetType: 'user', targetId: row.userId });

    return jsonOk({ verified: true });
  } catch (err) {
    return jsonError(err);
  }
}
