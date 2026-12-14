import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mockCookieJar = new Map<string, string>();
let mockHeaders = new Headers();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const v = mockCookieJar.get(name);
      return v !== undefined ? { name, value: v } : undefined;
    },
    set: (name: string, value: string) => {
      mockCookieJar.set(name, value);
    },
    delete: (name: string) => {
      mockCookieJar.delete(name);
    },
  }),
  headers: async () => mockHeaders,
}));

import { and, eq } from 'drizzle-orm';
import { db, emailOutbox, emailTokens, notifications, sessions, users, withAdminTx } from '../src/server/db';
import { hashPassword, randomToken, sha256Hex } from '../src/server/crypto';
import { POST as forgotPost } from '../src/app/api/auth/forgot-password/route';
import { emailProvider } from '../src/server/providers/email';
import { POST as resetPost } from '../src/app/api/auth/reset-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { POST as changePasswordPost } from '../src/app/api/me/password/route';
import { GET as adminOverviewGet } from '../src/app/api/admin/overview/route';
import { GET as adminUsersGet } from '../src/app/api/admin/users/route';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
const runId = crypto.randomUUID().slice(0, 8);

const custEmail = `pwrec_cust_${runId}@example.com`;
const adminEmail = `pwrec_adm_${runId}@example.com`;
const initialPass = 'TestPass123!';
const resetPass = 'ResetPass456!';
const changedPass = 'ChangedPass789!';

let custId = '';
let adminId = '';

function jsonReq(url: string, body: unknown) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
    },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!HAS_DB)('Prompt 08G: Password Recovery, Account Security & Role Preservation', () => {
  beforeAll(async () => {
    const hash = await hashPassword(initialPass);
    const created = await withAdminTx(async (tx) => {
      const [c] = await tx
        .insert(users)
        .values({
          role: 'USER',
          email: custEmail,
          passwordHash: hash,
          firstName: 'Reset',
          lastName: 'Customer',
          emailVerifiedAt: new Date(),
        })
        .returning();
      const [a] = await tx
        .insert(users)
        .values({
          role: 'ADMIN',
          email: adminEmail,
          passwordHash: hash,
          firstName: 'Reset',
          lastName: 'Admin',
          emailVerifiedAt: new Date(),
        })
        .returning();
      return { cId: c!.id, aId: a!.id };
    });
    custId = created.cId;
    adminId = created.aId;
  }, 60_000);

  afterAll(async () => {
    await withAdminTx(async (tx) => {
      await tx.delete(emailOutbox).where(eq(emailOutbox.toEmail, custEmail));
      await tx.delete(emailOutbox).where(eq(emailOutbox.toEmail, adminEmail));
      if (custId) await tx.delete(users).where(eq(users.id, custId));
      if (adminId) await tx.delete(users).where(eq(users.id, adminId));
    }).catch(() => {});
    await db.$client.end();
  });

  it('completes customer forgot/reset password, revokes prior sessions, rejects old password & token reuse, and preserves USER role', async () => {
    mockCookieJar.clear();
    mockHeaders = new Headers({ origin: ORIGIN });

    const loginRes = await loginPost(jsonReq(`${ORIGIN}/api/auth/login`, { email: custEmail, password: initialPass }));
    expect(loginRes.status).toBe(200);
    expect(mockCookieJar.size).toBeGreaterThan(0);

    let capturedText = '';
    const sendSpy = vi.spyOn(emailProvider, 'send').mockImplementation(async (msg) => {
      if (msg.to === custEmail && msg.text.includes('/reset-password')) {
        capturedText = msg.text;
      }
    });
    const forgotRes = await forgotPost(jsonReq(`${ORIGIN}/api/auth/forgot-password`, { email: custEmail }));
    expect(forgotRes.status).toBe(200);
    sendSpy.mockRestore();

    const [outboxRow] = await withAdminTx((tx) =>
      tx
        .select()
        .from(emailOutbox)
        .where(and(eq(emailOutbox.toEmail, custEmail), eq(emailOutbox.template, 'PASSWORD_RESET')))
        .limit(1),
    );
    expect(outboxRow).toBeTruthy();
    // Sensitive payload must be redacted after delivery
    expect((outboxRow!.payload as { redacted?: boolean }).redacted).toBe(true);
    expect(capturedText).toContain('/reset-password?token=');
    expect(capturedText).not.toContain('/admin/reset-password');
    const tokenMatch = capturedText.match(/token=([^\s&]+)/);
    const rawToken = decodeURIComponent(tokenMatch![1]!);

    const resetRes = await resetPost(
      jsonReq(`${ORIGIN}/api/auth/reset-password`, {
        token: rawToken,
        password: resetPass,
        confirmPassword: resetPass,
      }),
    );
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as { data: { reset: boolean; role: string } };
    expect(resetJson.data.reset).toBe(true);
    expect(resetJson.data.role).toBe('USER');

    const reuseRes = await resetPost(
      jsonReq(`${ORIGIN}/api/auth/reset-password`, {
        token: rawToken,
        password: changedPass,
        confirmPassword: changedPass,
      }),
    );
    expect(reuseRes.status).toBe(400);

    const activeSessions = await withAdminTx((tx) => tx.select().from(sessions).where(eq(sessions.userId, custId)));
    expect(activeSessions.length).toBe(0);

    const oldLogin = await loginPost(jsonReq(`${ORIGIN}/api/auth/login`, { email: custEmail, password: initialPass }));
    expect(oldLogin.status).toBe(401);

    const newLogin = await loginPost(jsonReq(`${ORIGIN}/api/auth/login`, { email: custEmail, password: resetPass }));
    expect(newLogin.status).toBe(200);

    // Customer remains blocked from admin routes
    const deniedOverview = await adminOverviewGet();
    expect(deniedOverview.status).toBe(403);

    // Customer can change password via /api/me/password with current password reauthentication
    const chgRes = await changePasswordPost(
      jsonReq(`${ORIGIN}/api/me/password`, {
        currentPassword: resetPass,
        newPassword: changedPass,
        confirmPassword: changedPass,
      }),
    );
    expect(chgRes.status).toBe(200);

    const notifs = await withAdminTx((tx) =>
      tx
        .select()
        .from(notifications)
        .where(and(eq(notifications.userId, custId), eq(notifications.kind, 'SECURITY_ALERT'))),
    );
    expect(notifs.length).toBeGreaterThanOrEqual(2);

    const [uAfter] = await withAdminTx((tx) => tx.select().from(users).where(eq(users.id, custId)).limit(1));
    expect(uAfter?.role).toBe('USER');

    const expiredRaw = randomToken(24);
    await withAdminTx((tx) =>
      tx.insert(emailTokens).values({
        userId: custId,
        purpose: 'RESET_PASSWORD',
        tokenHash: sha256Hex(expiredRaw),
        expiresAt: new Date(Date.now() - 60_000),
      }),
    );
    const expiredRes = await resetPost(
      jsonReq(`${ORIGIN}/api/auth/reset-password`, {
        token: expiredRaw,
        password: changedPass,
        confirmPassword: changedPass,
      }),
    );
    expect(expiredRes.status).toBe(400);
  }, 120_000);

  it('routes administrator forgot-password to /admin/reset-password and preserves ADMIN role', async () => {
    mockCookieJar.clear();
    mockHeaders = new Headers({ origin: ORIGIN });

    let capturedAdminText = '';
    const sendSpy = vi.spyOn(emailProvider, 'send').mockImplementation(async (msg) => {
      if (msg.to === adminEmail && msg.text.includes('/admin/reset-password')) {
        capturedAdminText = msg.text;
      }
    });
    const forgotRes = await forgotPost(jsonReq(`${ORIGIN}/api/auth/forgot-password`, { email: adminEmail }));
    expect(forgotRes.status).toBe(200);
    sendSpy.mockRestore();

    const [outboxRow] = await withAdminTx((tx) =>
      tx.select().from(emailOutbox).where(eq(emailOutbox.toEmail, adminEmail)).limit(1),
    );
    expect((outboxRow!.payload as { redacted?: boolean }).redacted).toBe(true);
    expect(capturedAdminText).toContain('/admin/reset-password?token=');
    const tokenMatch = capturedAdminText.match(/token=([^\s&]+)/);
    const rawToken = decodeURIComponent(tokenMatch![1]!);

    const resetRes = await resetPost(
      jsonReq(`${ORIGIN}/api/auth/reset-password`, {
        token: rawToken,
        password: resetPass,
        confirmPassword: resetPass,
      }),
    );
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as { data: { reset: boolean; role: string } };
    expect(resetJson.data.reset).toBe(true);
    expect(resetJson.data.role).toBe('ADMIN');

    const oldLogin = await loginPost(jsonReq(`${ORIGIN}/api/auth/login`, { email: adminEmail, password: initialPass }));
    expect(oldLogin.status).toBe(401);

    const newLogin = await loginPost(jsonReq(`${ORIGIN}/api/auth/login`, { email: adminEmail, password: resetPass }));
    expect(newLogin.status).toBe(200);
    const loginJson = (await newLogin.json()) as { data: { role: string } };
    expect(loginJson.data.role).toBe('ADMIN');

    const overviewRes = await adminOverviewGet();
    expect(overviewRes.status).toBe(200);
  });

  it('rejects anonymous access to admin overview and users endpoints', async () => {
    mockCookieJar.clear();
    const r1 = await adminOverviewGet();
    expect(r1.status).toBe(401);
    const r2 = await adminUsersGet(new Request(`${ORIGIN}/api/admin/users`));
    expect(r2.status).toBe(401);
  });
});
