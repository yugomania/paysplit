import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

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

import { and, eq, inArray } from 'drizzle-orm';
import {
  db,
  emailOutbox,
  emailTokens,
  kycProfiles,
  kycSecrets,
  salaryAccounts,
  sessions,
  users,
  withAdminTx,
} from '../src/server/db';
import { encryptSecret, hashPassword, sha256Hex } from '../src/server/crypto';
import {
  EMAIL_VERIFICATION_EXPIRY_MINUTES,
  EMAIL_VERIFICATION_EXPIRY_MS,
  PASSWORD_RESET_EXPIRY_MINUTES,
  PASSWORD_RESET_EXPIRY_MS,
} from '../src/server/auth-tokens';
import { drainEmailOutbox, emailProvider } from '../src/server/providers/email';
import { getPaymentProvider } from '../src/server/providers/payment';
import { POST as registerPost } from '../src/app/api/auth/register/route';
import { POST as resendPost } from '../src/app/api/auth/resend-verification/route';
import { POST as verifyPost } from '../src/app/api/auth/verify-email/route';
import { POST as forgotPost } from '../src/app/api/auth/forgot-password/route';
import { POST as resetPost } from '../src/app/api/auth/reset-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { POST as salaryAccountPost } from '../src/app/api/salary-account/route';
import { SALARY_ACCOUNT_COPY, getSalaryAccountStatusMessage } from '../src/lib/salary-account-status';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
const runId = crypto.randomUUID().slice(0, 8);

function jsonReq(url: string, body: unknown, cookie?: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    origin: ORIGIN,
  };
  if (cookie) headers.cookie = cookie;
  return new Request(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

function extractToken(text: string): string {
  const match = text.match(/token=([^\s&<>"']+)/);
  if (!match?.[1]) throw new Error(`No token found in email text: ${text}`);
  return decodeURIComponent(match[1]);
}

describe('Customer-facing Salary Account Copy & Status Mapping', () => {
  it('uses approved non-technical customer wording across salary account and KYC UI', () => {
    expect(SALARY_ACCOUNT_COPY.heading).toBe('Create Your Salary Account');
    expect(SALARY_ACCOUNT_COPY.createButton).toBe('Create Salary Account');
    expect(SALARY_ACCOUNT_COPY.creatingLabel).toBe('Creating your account...');
    expect(getSalaryAccountStatusMessage('NOT_CREATED')).toBe('Create your salary account.');
    expect(getSalaryAccountStatusMessage('LOADING')).toBe('Creating your salary account...');
    expect(getSalaryAccountStatusMessage('PENDING')).toBe(
      "Your salary account is being created. We'll update you once it's ready.",
    );
    expect(getSalaryAccountStatusMessage('ACTIVE')).toBe('Your salary account is ready!');
    expect(getSalaryAccountStatusMessage('FAILED')).toBe(
      "We couldn't create your salary account. Please try again.",
    );

    const kycSource = fs.readFileSync(path.resolve(process.cwd(), 'src/app/onboarding/kyc/page.tsx'), 'utf8');
    expect(kycSource).toContain('Identity Verification Successful');
    expect(kycSource).toContain('Set Up Salary Account');
    expect(kycSource).not.toContain('Provision Salary Account');
  });
});

describe.skipIf(!HAS_DB)('Auth Token Expiration Policy, Outbox Guard & Salary Account Duplicate Prevention', () => {
  const createdEmails: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (createdEmails.length > 0) {
      await withAdminTx(async (tx) => {
        await tx.delete(emailOutbox).where(inArray(emailOutbox.toEmail, createdEmails));
        await tx.delete(users).where(inArray(users.email, createdEmails));
      }).catch(() => {});
    }
    await db.$client.end();
  });

  it('enforces 30-minute registration/resend verification, invalidates prior token, and verifies HTML/text copy', async () => {
    process.env.SMTP_USER = 'test_smtp';
    process.env.SMTP_PASSWORD = 'test_pass';
    const email = `tok_ver_${runId}@example.com`;
    createdEmails.push(email);
    mockCookieJar.clear();
    mockHeaders = new Headers({ origin: ORIGIN, 'x-forwarded-for': `10.1.${runId.slice(0, 2)}.1` });

    const spy = vi.spyOn(emailProvider, 'send').mockResolvedValue(undefined);
    let regToken = '';
    try {
      const regRes = await registerPost(
        jsonReq(`${ORIGIN}/api/auth/register`, {
          firstName: 'Ada',
          lastName: 'Verify',
          email,
          password: 'TestPassword123!',
          confirmPassword: 'TestPassword123!',
        }),
      );
      expect(regRes.status).toBe(201);

      const regCalls = spy.mock.calls.filter(([m]) => m.to === email && m.subject.includes('Verify'));
      expect(regCalls).toHaveLength(1);
      const regMsg = regCalls[0]![0];
      expect(regMsg.html).toContain(`expires in ${EMAIL_VERIFICATION_EXPIRY_MINUTES} minutes`);
      expect(regMsg.text).toContain(`expires in ${EMAIL_VERIFICATION_EXPIRY_MINUTES} minutes`);
      regToken = extractToken(regMsg.text);
    } finally {
      spy.mockRestore();
    }

    // Confirm DB expiresAt is ~30 minutes (not 24 hours)
    const [regTokRow] = await withAdminTx((tx) =>
      tx.select().from(emailTokens).where(eq(emailTokens.tokenHash, sha256Hex(regToken))).limit(1),
    );
    expect(regTokRow).toBeTruthy();
    const regDeltaMs = regTokRow!.expiresAt.getTime() - regTokRow!.createdAt.getTime();
    expect(regDeltaMs).toBeGreaterThanOrEqual(EMAIL_VERIFICATION_EXPIRY_MS - 5000);
    expect(regDeltaMs).toBeLessThanOrEqual(EMAIL_VERIFICATION_EXPIRY_MS + 5000);

    // Resend invalidates previous token and issues a fresh 30-minute token
    const spy2 = vi.spyOn(emailProvider, 'send').mockResolvedValue(undefined);
    let resendToken = '';
    try {
      const resRes = await resendPost(jsonReq(`${ORIGIN}/api/auth/resend-verification`, { email }));
      expect(resRes.status).toBe(200);
      const resCalls = spy2.mock.calls.filter(([m]) => m.to === email && m.subject.includes('Verify'));
      expect(resCalls).toHaveLength(1);
      const resMsg = resCalls[0]![0];
      expect(resMsg.html).toContain('expires in 30 minutes');
      expect(resMsg.text).toContain('expires in 30 minutes');
      resendToken = extractToken(resMsg.text);
    } finally {
      spy2.mockRestore();
    }

    // Previous token must be rejected after resend
    const oldVerRes = await verifyPost(jsonReq(`${ORIGIN}/api/auth/verify-email`, { token: regToken }));
    expect(oldVerRes.status).toBe(400);

    // Force resend token to exact expiry boundary (now) -> rejected at/after 30 minutes
    await withAdminTx((tx) =>
      tx.update(emailTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(emailTokens.tokenHash, sha256Hex(resendToken))),
    );
    const expiredVerRes = await verifyPost(jsonReq(`${ORIGIN}/api/auth/verify-email`, { token: resendToken }));
    expect(expiredVerRes.status).toBe(400);
    const expiredBody = (await expiredVerRes.json()) as { error?: { message?: string } };
    expect(expiredBody.error?.message).toContain('expired or is no longer valid');

    // Restore expiresAt to +29 minutes (valid before 30 minutes) -> succeeds once, then consumed
    await withAdminTx((tx) =>
      tx
        .update(emailTokens)
        .set({ expiresAt: new Date(Date.now() + 29 * 60 * 1000) })
        .where(eq(emailTokens.tokenHash, sha256Hex(resendToken))),
    );
    const okVerRes = await verifyPost(jsonReq(`${ORIGIN}/api/auth/verify-email`, { token: resendToken }));
    expect(okVerRes.status).toBe(200);

    // Consumed token must be rejected
    const replayVerRes = await verifyPost(jsonReq(`${ORIGIN}/api/auth/verify-email`, { token: resendToken }));
    expect(replayVerRes.status).toBe(400);
  }, 60_000);

  it('enforces 15-minute customer and admin password reset expiration and blocks expired outbox delivery', async () => {
    process.env.SMTP_USER = 'test_smtp';
    process.env.SMTP_PASSWORD = 'test_pass';
    const custEmail = `tok_pw_c_${runId}@example.com`;
    const admEmail = `tok_pw_a_${runId}@example.com`;
    createdEmails.push(custEmail, admEmail);
    const pwHash = await hashPassword('StartPass123!');

    await withAdminTx((tx) =>
      tx.insert(users).values([
        { role: 'USER', email: custEmail, passwordHash: pwHash, firstName: 'Cust', lastName: 'Reset', emailVerifiedAt: new Date() },
        { role: 'ADMIN', email: admEmail, passwordHash: pwHash, firstName: 'Adm', lastName: 'Reset', emailVerifiedAt: new Date() },
      ]),
    );

    mockHeaders = new Headers({ origin: ORIGIN, 'x-forwarded-for': `10.2.${runId.slice(0, 2)}.2` });
    const spy = vi.spyOn(emailProvider, 'send').mockResolvedValue(undefined);
    let custToken = '';
    let admToken = '';
    try {
      await forgotPost(jsonReq(`${ORIGIN}/api/auth/forgot-password`, { email: custEmail }));
      await forgotPost(jsonReq(`${ORIGIN}/api/auth/forgot-password`, { email: admEmail }));

      const custCall = spy.mock.calls.find(([m]) => m.to === custEmail && m.subject.includes('Reset'));
      const admCall = spy.mock.calls.find(([m]) => m.to === admEmail && m.subject.includes('Reset'));
      expect(custCall).toBeTruthy();
      expect(admCall).toBeTruthy();

      expect(custCall![0].html).toContain(`expires in ${PASSWORD_RESET_EXPIRY_MINUTES} minutes`);
      expect(custCall![0].text).toContain(`expires in ${PASSWORD_RESET_EXPIRY_MINUTES} minutes`);
      expect(admCall![0].html).toContain(`expires in ${PASSWORD_RESET_EXPIRY_MINUTES} minutes`);
      expect(admCall![0].text).toContain(`expires in ${PASSWORD_RESET_EXPIRY_MINUTES} minutes`);

      custToken = extractToken(custCall![0].text);
      admToken = extractToken(admCall![0].text);
    } finally {
      spy.mockRestore();
    }

    // Check 15-minute DB delta
    const [custTokRow] = await withAdminTx((tx) =>
      tx.select().from(emailTokens).where(eq(emailTokens.tokenHash, sha256Hex(custToken))).limit(1),
    );
    const pwDeltaMs = custTokRow!.expiresAt.getTime() - custTokRow!.createdAt.getTime();
    expect(pwDeltaMs).toBeGreaterThanOrEqual(PASSWORD_RESET_EXPIRY_MS - 5000);
    expect(pwDeltaMs).toBeLessThanOrEqual(PASSWORD_RESET_EXPIRY_MS + 5000);

    // Expire admin token at/after 15 minutes -> rejected
    await withAdminTx((tx) =>
      tx.update(emailTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(emailTokens.tokenHash, sha256Hex(admToken))),
    );
    const admExpRes = await resetPost(
      jsonReq(`${ORIGIN}/api/auth/reset-password`, {
        token: admToken,
        password: 'NewAdminPass123!',
        confirmPassword: 'NewAdminPass123!',
      }),
    );
    expect(admExpRes.status).toBe(400);

    // Expire customer token at/after 15 minutes -> rejected, then restore < 15m -> succeeds
    await withAdminTx((tx) =>
      tx.update(emailTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(emailTokens.tokenHash, sha256Hex(custToken))),
    );
    const custExpRes = await resetPost(
      jsonReq(`${ORIGIN}/api/auth/reset-password`, {
        token: custToken,
        password: 'NewCustPass123!',
        confirmPassword: 'NewCustPass123!',
      }),
    );
    expect(custExpRes.status).toBe(400);

    await withAdminTx((tx) =>
      tx
        .update(emailTokens)
        .set({ expiresAt: new Date(Date.now() + 14 * 60 * 1000) })
        .where(eq(emailTokens.tokenHash, sha256Hex(custToken))),
    );
    const custOkRes = await resetPost(
      jsonReq(`${ORIGIN}/api/auth/reset-password`, {
        token: custToken,
        password: 'NewCustPass123!',
        confirmPassword: 'NewCustPass123!',
      }),
    );
    expect(custOkRes.status).toBe(200);

    // Outbox must NOT deliver an already-expired auth link
    const expToken = `expired_tok_${runId}_123456`;
    const expDedupe = `exp_outbox_${runId}`;
    const [custUser] = await withAdminTx((tx) => tx.select().from(users).where(eq(users.email, custEmail)).limit(1));
    await withAdminTx(async (tx) => {
      await tx.insert(emailTokens).values({
        userId: custUser!.id,
        purpose: 'RESET_PASSWORD',
        tokenHash: sha256Hex(expToken),
        expiresAt: new Date(Date.now() - 60_000),
      });
      await tx.insert(emailOutbox).values({
        dedupeKey: expDedupe,
        toEmail: custEmail,
        template: 'PASSWORD_RESET',
        subject: 'Expired Reset Check',
        payload: { html: `<a href="${ORIGIN}/reset-password?token=${expToken}">Reset</a>`, text: `${ORIGIN}/reset-password?token=${expToken}` },
        status: 'PENDING',
      });
    });

    const outSpy = vi.spyOn(emailProvider, 'send').mockResolvedValue(undefined);
    try {
      await drainEmailOutbox(10);
      const sentExpired = outSpy.mock.calls.filter(([m]) => m.to === custEmail && m.subject === 'Expired Reset Check');
      expect(sentExpired).toHaveLength(0);
    } finally {
      outSpy.mockRestore();
    }
    const [blockedRow] = await withAdminTx((tx) =>
      tx.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, expDedupe)).limit(1),
    );
    expect(blockedRow?.status).toBe('FAILED');
    expect((blockedRow?.payload as { redacted?: boolean }).redacted).toBe(true);
  }, 60_000);

  it('prevents duplicate virtual salary account creation when status is PENDING or ACTIVE', async () => {
    const email = `sal_dup_${runId}@example.com`;
    createdEmails.push(email);
    const pwHash = await hashPassword('SalPass123!');
    const [u] = await withAdminTx(async (tx) => {
      const [usr] = await tx
        .insert(users)
        .values({ role: 'USER', email, passwordHash: pwHash, firstName: 'Sal', lastName: 'User', emailVerifiedAt: new Date() })
        .returning();
      await tx.insert(kycProfiles).values({
        userId: usr!.id,
        region: 'NG',
        provider: 'dojah',
        status: 'APPROVED',
        idType: 'BVN',
        maskedId: '*******2222',
        livenessPassed: 1,
      });
      const enc = encryptSecret('22222222222');
      await tx.insert(kycSecrets).values({ userId: usr!.id, idType: 'BVN', ...enc });
      return [usr!];
    });

    mockCookieJar.clear();
    mockHeaders = new Headers({ origin: ORIGIN, 'x-forwarded-for': `10.3.${runId.slice(0, 2)}.3` });
    const loginRes = await loginPost(jsonReq(`${ORIGIN}/api/auth/login`, { email, password: 'SalPass123!' }));
    expect(loginRes.status).toBe(200);

    const provider = getPaymentProvider();
    const createSpy = vi.spyOn(provider, 'createSalaryWallet').mockResolvedValueOnce({
      providerWalletId: `hp_pend_${runId}`,
      reference: `ps_w_${u!.id.replace(/-/g, '')}`,
      status: 'PENDING',
      availableMinor: 0n,
      inTransitMinor: 0n,
      accounts: [],
    });

    // First call returns PENDING
    const res1 = await salaryAccountPost(jsonReq(`${ORIGIN}/api/salary-account`, {}));
    expect(res1.status).toBe(201);
    const j1 = (await res1.json()) as { data: { status: string } };
    expect(j1.data.status).toBe('PENDING');

    // Second call while PENDING must NOT call provider.createSalaryWallet again
    const res2 = await salaryAccountPost(jsonReq(`${ORIGIN}/api/salary-account`, {}));
    expect(res2.status).toBe(200);
    const j2 = (await res2.json()) as { data: { status: string } };
    expect(j2.data.status).toBe('PENDING');
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Mark ACTIVE and call again -> still does not call provider
    await withAdminTx((tx) => tx.update(salaryAccounts).set({ status: 'ACTIVE' }).where(eq(salaryAccounts.userId, u!.id)));
    const res3 = await salaryAccountPost(jsonReq(`${ORIGIN}/api/salary-account`, {}));
    expect(res3.status).toBe(200);
    const j3 = (await res3.json()) as { data: { status: string } };
    expect(j3.data.status).toBe('ACTIVE');
    expect(createSpy).toHaveBeenCalledTimes(1);

    await withAdminTx((tx) => tx.delete(sessions).where(eq(sessions.userId, u!.id)));
  }, 60_000);
});
