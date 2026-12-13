import 'server-only';
import { cookies, headers } from 'next/headers';
import { and, eq, gt, sql } from 'drizzle-orm';
import { db, auditLogs, kycProfiles, rateLimits, sessions, users, withTenantTx } from './db';
import { randomToken, sha256Hex } from './crypto';
import { getPublicEnv } from '@/lib/public-env';
import { AppError } from './http';
import type { KycStatus } from '@paysplit/core';

export const SESSION_COOKIE = 'paysplit_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthUser {
  id: string;
  role: 'USER' | 'ADMIN';
  email: string;
  firstName: string;
  lastName: string;
  country: string | null;
  phone: string | null;
  emailVerified: boolean;
  kycStatus: KycStatus;
}

/**
 * Verifies Origin/Referer on cookie-authenticated state-changing requests (CSRF protection).
 */
export async function assertCsrf(req: Request): Promise<void> {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;

  const expectedOrigin = new URL(getPublicEnv().NEXT_PUBLIC_APP_URL).origin;
  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');

  if (origin) {
    if (origin !== expectedOrigin) {
      throw new AppError(403, 'csrf_rejected', 'Cross-site request rejected.');
    }
    return;
  }
  if (referer) {
    try {
      if (new URL(referer).origin === expectedOrigin) return;
    } catch {
      // fall through
    }
  }
  throw new AppError(403, 'csrf_rejected', 'Missing or invalid request origin.');
}

export async function createSession(userId: string): Promise<string> {
  const token = randomToken(32);
  const tokenHash = sha256Hex(token);
  const hdrs = await headers();
  const ip = hdrs.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
  const userAgent = hdrs.get('user-agent') ?? null;

  await db.insert(sessions).values({
    userId,
    tokenHash,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    ip,
    userAgent,
  });

  const isHttps = getPublicEnv().NEXT_PUBLIC_APP_URL.startsWith('https://');
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' && isHttps,
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  });

  return token;
}

/** Revokes the current session (if any) and issues a fresh session token. */
export async function rotateSession(userId: string): Promise<string> {
  await destroySession();
  return createSession(userId);
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE)?.value;
  if (raw) {
    await db.delete(sessions).where(eq(sessions.tokenHash, sha256Hex(raw)));
  }
  cookieStore.delete(SESSION_COOKIE);
}

export async function getSessionUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE)?.value;
  if (!raw) return null;

  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, sha256Hex(raw)), gt(sessions.expiresAt, new Date())))
    .limit(1);

  if (!row) return null;

  const [kycRow] = await withTenantTx(row.user.id, (tx) =>
    tx
      .select({ status: kycProfiles.status })
      .from(kycProfiles)
      .where(eq(kycProfiles.userId, row.user.id))
      .limit(1),
  );

  return {
    id: row.user.id,
    role: row.user.role,
    email: row.user.email,
    firstName: row.user.firstName,
    lastName: row.user.lastName,
    country: row.user.country,
    phone: row.user.phone,
    emailVerified: Boolean(row.user.emailVerifiedAt),
    kycStatus: (kycRow?.status ?? 'NOT_STARTED') as KycStatus,
  };
}

export async function requireUser(): Promise<AuthUser> {
  const u = await getSessionUser();
  if (!u) throw new AppError(401, 'unauthorized', 'Authentication required.');
  return u;
}

export async function requireVerifiedUser(): Promise<AuthUser> {
  const u = await requireUser();
  if (!u.emailVerified) {
    throw new AppError(403, 'email_not_verified', 'Please verify your email address first.');
  }
  return u;
}

export async function requireKycApprovedUser(): Promise<AuthUser> {
  const u = await requireVerifiedUser();
  if (u.kycStatus !== 'APPROVED') {
    throw new AppError(
      403,
      'kyc_required',
      'Identity verification (KYC) must be approved before performing financial actions.',
    );
  }
  return u;
}

export async function requireAdmin(): Promise<AuthUser> {
  const u = await requireUser();
  if (u.role !== 'ADMIN') {
    throw new AppError(403, 'admin_required', 'Administrator privileges required.');
  }
  return u;
}

export async function checkRateLimit(key: string, maxRequests: number, windowSeconds: number): Promise<void> {
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowSeconds * 1000);

  const [existing] = await db.select().from(rateLimits).where(eq(rateLimits.key, key)).limit(1);
  if (!existing || existing.resetAt <= now) {
    await db
      .insert(rateLimits)
      .values({ key, count: 1, resetAt })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: { count: 1, resetAt },
      });
    return;
  }

  if (existing.count >= maxRequests) {
    throw new AppError(429, 'rate_limited', 'Too many requests. Please wait a moment and try again.');
  }

  await db
    .update(rateLimits)
    .set({ count: sql`${rateLimits.count} + 1` })
    .where(eq(rateLimits.key, key));
}

export async function writeAuditLog(input: {
  actorUserId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const hdrs = await headers().catch(() => null);
  const ip = hdrs?.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
  await db.insert(auditLogs).values({
    actorUserId: input.actorUserId ?? null,
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    metadata: input.metadata ?? null,
    ip,
  });
}

export { AppError as HttpError, jsonError } from './http';
