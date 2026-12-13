import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, users } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

const ProfileSchema = z.object({
  country: z.string().trim().toUpperCase().optional(),
  phone: z
    .string()
    .trim()
    .regex(/^(\+234|0)[789][01]\d{8}$/, 'Enter a valid Nigerian phone number (e.g. +2348012345678 or 08012345678)')
    .optional(),
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
});

export async function PATCH(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const body = await parseJsonBody(req, ProfileSchema);

    if (body.country && body.country !== 'NG' && body.country !== 'NIGERIA') {
      throw new AppError(422, 'unsupported_jurisdiction', 'PaySplit v1 currently supports Nigeria (NG) only.');
    }

    const effectiveCountry = body.country ? 'NG' : (user.country ?? 'NG');
    const normalizedPhone = body.phone
      ? body.phone.startsWith('0')
        ? `+234${body.phone.slice(1)}`
        : body.phone
      : undefined;

    if (!normalizedPhone && !user.phone && !body.firstName && !body.lastName) {
      throw new AppError(400, 'validation_failed', 'Provide profile fields to update.');
    }

    await db
      .update(users)
      .set({
        country: effectiveCountry,
        ...(normalizedPhone !== undefined ? { phone: normalizedPhone } : {}),
        ...(body.firstName ? { firstName: body.firstName } : {}),
        ...(body.lastName ? { lastName: body.lastName } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    await writeAuditLog({
      actorUserId: user.id,
      action: 'PROFILE_UPDATED',
      targetType: 'user',
      targetId: user.id,
      metadata: { country: effectiveCountry },
    });

    return jsonOk({
      country: effectiveCountry,
      phone: normalizedPhone ?? user.phone,
      firstName: body.firstName ?? user.firstName,
      lastName: body.lastName ?? user.lastName,
    });
  } catch (err) {
    return jsonError(err);
  }
}
