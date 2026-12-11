import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { db, emailTokens, kycProfiles, rateLimits, sessions, users, withTenantTx } from '../src/server/db';
import { sha256Hex } from '../src/server/crypto';

// Lightweight mock for next/headers in Vitest while exercising real Route Handlers & Neon DB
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

// Mock email transport so tests don't send real SMTP emails during automated runs
vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({
      sendMail: vi.fn(async () => ({ messageId: 'test-msg' })),
    }),
  },
}));

import { POST as registerPost } from '../src/app/api/auth/register/route';
import { POST as verifyEmailPost } from '../src/app/api/auth/verify-email/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { POST as logoutPost } from '../src/app/api/auth/logout/route';
import { POST as forgotPost } from '../src/app/api/auth/forgot-password/route';
import { POST as resetPost } from '../src/app/api/auth/reset-password/route';
import { PATCH as profilePatch } from '../src/app/api/me/profile/route';
import { GET as meGet } from '../src/app/api/me/route';
import { POST as passwordChangePost } from '../src/app/api/me/password/route';
import { GET as kycStatusGet } from '../src/app/api/kyc/status/route';
import { POST as kycIdPost } from '../src/app/api/kyc/identity/route';
import { POST as kycLivePost } from '../src/app/api/kyc/liveness/route';
import { POST as walletPost } from '../src/app/api/wallets/route';
import { POST as rulePost } from '../src/app/api/rules/route';
import { POST as activateRulePost } from '../src/app/api/rules/[id]/activate/route';
import { POST as salaryAcctPost } from '../src/app/api/salary-account/route';
import { POST as runNowPost } from '../src/app/api/splits/run-now/route';
import { POST as moveSalaryPost } from '../src/app/api/wallets/[id]/move-to-salary/route';
import { GET as adminOverviewGet } from '../src/app/api/admin/overview/route';
import { SESSION_COOKIE } from '../src/server/auth';

const ORIGIN = 'http://localhost:3000';
const hasDb = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.includes('paysplit_runtime'));

function req(url: string, method: string, body?: unknown, origin: string | null = ORIGIN, ip = '10.0.0.1') {
  const hdrs = new Headers({ 'content-type': 'application/json', 'x-forwarded-for': ip });
  if (origin !== null) hdrs.set('origin', origin);
  mockHeaders = hdrs;
  return new Request(url, {
    method,
    headers: hdrs,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe.skipIf(!hasDb)('Phase D–H: Authentication, KYC & Eligibility Enforcement', () => {
  const testEmails: string[] = [];

  beforeEach(async () => {
    mockCookieJar.clear();
    await db.delete(rateLimits);
  });

  afterAll(async () => {
    // Immutable audit_logs reference test users by design; leave test records intact.
  });

  async function registerAndVerify(email: string, ip = '10.0.0.2') {
    testEmails.push(email);
    const res = await registerPost(
      req('http://localhost:3000/api/auth/register', 'POST', {
        firstName: 'Ada',
        lastName: 'Obi',
        email,
        password: 'Password1!',
        confirmPassword: 'Password1!',
      }, ORIGIN, ip),
    );
    expect(res.status).toBe(201);

    const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    expect(u).toBeDefined();

    // Generate a known verify token directly in DB to simulate clicking the emailed link
    const rawVerifyToken = `verify_${Date.now()}_${Math.random()}`;
    await db.insert(emailTokens).values({
      userId: u!.id,
      purpose: 'VERIFY_EMAIL',
      tokenHash: sha256Hex(rawVerifyToken),
      expiresAt: new Date(Date.now() + 60_000),
    });

    const vRes = await verifyEmailPost(
      req('http://localhost:3000/api/auth/verify-email', 'POST', { token: rawVerifyToken }, ORIGIN, ip),
    );
    expect(vRes.status).toBe(200);
    return { user: u!, rawVerifyToken };
  }

  it('handles registration, duplicate registration, invalid/expired/replayed verification tokens', async () => {
    const email = `auth1_${Date.now()}@test.local`;
    const { user, rawVerifyToken } = await registerAndVerify(email);

    // Duplicate registration returns safe 201 without creating a 2nd user
    const dupRes = await registerPost(
      req('http://localhost:3000/api/auth/register', 'POST', {
        firstName: 'Ada',
        lastName: 'Obi',
        email,
        password: 'Password1!',
        confirmPassword: 'Password1!',
      }),
    );
    expect(dupRes.status).toBe(201);

    // Replay of already-used verification token fails
    const replayRes = await verifyEmailPost(
      req('http://localhost:3000/api/auth/verify-email', 'POST', { token: rawVerifyToken }),
    );
    expect(replayRes.status).toBe(400);

    // Expired verification token fails
    const expiredTok = `exp_${Date.now()}_tok`;
    await db.insert(emailTokens).values({
      userId: user.id,
      purpose: 'VERIFY_EMAIL',
      tokenHash: sha256Hex(expiredTok),
      expiresAt: new Date(Date.now() - 10_000),
    });
    const expRes = await verifyEmailPost(
      req('http://localhost:3000/api/auth/verify-email', 'POST', { token: expiredTok }),
    );
    expect(expRes.status).toBe(400);

    // Invalid token fails
    const badRes = await verifyEmailPost(
      req('http://localhost:3000/api/auth/verify-email', 'POST', { token: 'nonexistent_token_123' }),
    );
    expect(badRes.status).toBe(400);
  });

  it('enforces incorrect credentials generic error, rate limiting, session expiry, logout revocation, and password reset replay', async () => {
    const email = `auth2_${Date.now()}@test.local`;
    const { user } = await registerAndVerify(email, '10.0.0.9');

    // Wrong password -> generic 401
    const badLogin = await loginPost(
      req('http://localhost:3000/api/auth/login', 'POST', { email, password: 'WrongPassword1!' }, ORIGIN, '10.0.0.9'),
    );
    expect(badLogin.status).toBe(401);

    // Valid login rotates session (token changes and old token is revoked)
    const tokenAfterVerify = mockCookieJar.get(SESSION_COOKIE)!;
    const okLogin = await loginPost(
      req('http://localhost:3000/api/auth/login', 'POST', { email, password: 'Password1!' }, ORIGIN, '10.0.0.9'),
    );
    expect(okLogin.status).toBe(200);
    const activeToken = mockCookieJar.get(SESSION_COOKIE)!;
    expect(activeToken).toBeTruthy();
    expect(activeToken).not.toBe(tokenAfterVerify);

    // Password change requires currentPassword reauthentication and rotates session
    const badPwChange = await passwordChangePost(
      req('http://localhost:3000/api/me/password', 'POST', {
        currentPassword: 'WrongPassword1!',
        newPassword: 'UpdatedPassword1!',
        confirmPassword: 'UpdatedPassword1!',
      }),
    );
    expect(badPwChange.status).toBe(401);

    const okPwChange = await passwordChangePost(
      req('http://localhost:3000/api/me/password', 'POST', {
        currentPassword: 'Password1!',
        newPassword: 'UpdatedPassword1!',
        confirmPassword: 'UpdatedPassword1!',
      }),
    );
    expect(okPwChange.status).toBe(200);
    const tokenAfterPwChange = mockCookieJar.get(SESSION_COOKIE)!;
    expect(tokenAfterPwChange).not.toBe(activeToken);

    // Logout revokes session
    const outRes = await logoutPost(req('http://localhost:3000/api/auth/logout', 'POST'));
    expect(outRes.status).toBe(200);
    mockCookieJar.set(SESSION_COOKIE, tokenAfterPwChange); // simulate replaying revoked cookie
    const afterLogout = await walletPost(
      req('http://localhost:3000/api/wallets', 'POST', { name: 'W', category: 'Savings' }),
    );
    expect(afterLogout.status).toBe(401);

    // Unauthorized profile access without session returns 401
    mockCookieJar.clear();
    expect((await meGet()).status).toBe(401);
    expect(
      (await profilePatch(req('http://localhost:3000/api/me/profile', 'PATCH', { country: 'NG', phone: '08031234567' }))).status,
    ).toBe(401);

    // Expired session rejected
    const expSess = `expired_sess_${Date.now()}`;
    await db.insert(sessions).values({
      userId: user.id,
      tokenHash: sha256Hex(expSess),
      expiresAt: new Date(Date.now() - 10_000),
    });
    mockCookieJar.set(SESSION_COOKIE, expSess);
    const expRes = await walletPost(
      req('http://localhost:3000/api/wallets', 'POST', { name: 'W', category: 'Savings' }),
    );
    expect(expRes.status).toBe(401);

    // Password reset + token replay check
    await forgotPost(req('http://localhost:3000/api/auth/forgot-password', 'POST', { email }));
    const resetTok = `reset_${Date.now()}_${Math.random()}`;
    await db.insert(emailTokens).values({
      userId: user.id,
      purpose: 'RESET_PASSWORD',
      tokenHash: sha256Hex(resetTok),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const resetOk = await resetPost(
      req('http://localhost:3000/api/auth/reset-password', 'POST', {
        token: resetTok,
        password: 'NewPassword2!',
        confirmPassword: 'NewPassword2!',
      }),
    );
    expect(resetOk.status).toBe(200);
    const resetReplay = await resetPost(
      req('http://localhost:3000/api/auth/reset-password', 'POST', {
        token: resetTok,
        password: 'NewPassword3!',
        confirmPassword: 'NewPassword3!',
      }),
    );
    expect(resetReplay.status).toBe(400);

    // Rate limiting on login (exceed 10 per email)
    await db.delete(rateLimits);
    let lastStatus = 200;
    for (let i = 0; i < 11; i++) {
      const r = await loginPost(
        req('http://localhost:3000/api/auth/login', 'POST', { email, password: 'Wrong' }, ORIGIN, `10.0.1.${i}`),
      );
      lastStatus = r.status;
    }
    expect(lastStatus).toBe(429);
  });

  it('prevents privilege escalation on registration and enforces admin role separation + CSRF', async () => {
    // Attempted privilege escalation via role='ADMIN' in registration payload is ignored
    const escEmail = `esc_${Date.now()}@test.local`;
    testEmails.push(escEmail);
    await registerPost(
      req('http://localhost:3000/api/auth/register', 'POST', {
        firstName: 'Attacker',
        lastName: 'User',
        email: escEmail,
        password: 'Password1!',
        confirmPassword: 'Password1!',
        role: 'ADMIN',
      }),
    );
    const [escUser] = await db.select().from(users).where(eq(users.email, escEmail)).limit(1);
    expect(escUser?.role).toBe('USER');

    const emailA = `usera_${Date.now()}@test.local`;
    const emailB = `userb_${Date.now()}@test.local`;
    await registerAndVerify(emailA, '10.0.2.1');

    // CSRF rejection on mismatched Origin
    const csrfBad = await walletPost(
      req('http://localhost:3000/api/wallets', 'POST', { name: 'Test', category: 'Savings' }, 'https://evil.example'),
    );
    expect(csrfBad.status).toBe(403);

    // Customer rejected from admin route
    const adminRes = await adminOverviewGet();
    expect(adminRes.status).toBe(403);

    // Pre-KYC: allowed to create Goal Wallet & Draft Split Rule
    const wRes = await walletPost(
      req('http://localhost:3000/api/wallets', 'POST', { name: 'Emergency', category: 'Emergency' }),
    );
    expect(wRes.status).toBe(201);
    const walletId = (await wRes.json()).data.id as string;

    const rRes = await rulePost(
      req('http://localhost:3000/api/rules', 'POST', {
        name: 'Save 10%',
        destinationType: 'WALLET',
        destinationId: walletId,
        method: 'PERCENTAGE',
        allocationValue: '10',
        priority: 1,
      }),
    );
    expect(rRes.status).toBe(201);
    const ruleId = (await rRes.json()).data.id as string;

    // Pre-KYC: ALL restricted financial actions must return 403 kyc_required
    expect((await salaryAcctPost(req('http://localhost:3000/api/salary-account', 'POST'))).status).toBe(403);
    expect(
      (await activateRulePost(req(`http://localhost:3000/api/rules/${ruleId}/activate`, 'POST'), { params: Promise.resolve({ id: ruleId }) })).status,
    ).toBe(403);
    expect((await runNowPost(req('http://localhost:3000/api/splits/run-now', 'POST'))).status).toBe(403);
    expect(
      (await moveSalaryPost(req(`http://localhost:3000/api/wallets/${walletId}/move-to-salary`, 'POST', { amountNaira: '100' }), { params: Promise.resolve({ id: walletId }) })).status,
    ).toBe(403);

    // User B cannot access/use User A's wallet to create a rule
    await registerAndVerify(emailB, '10.0.2.2');
    const crossUserRes = await rulePost(
      req('http://localhost:3000/api/rules', 'POST', {
        name: 'Steal',
        destinationType: 'WALLET',
        destinationId: walletId,
        method: 'FIXED',
        allocationValue: '100',
        priority: 1,
      }),
    );
    expect(crossUserRes.status).toBe(404);
  });

  it('handles pending/rejected KYC and liveness failure without approving KYC', async () => {
    const email = `kyc_${Date.now()}@test.local`;
    const { user } = await registerAndVerify(email, '10.0.3.1');

    // Set NG profile
    const profRes = await profilePatch(
      req('http://localhost:3000/api/me/profile', 'PATCH', { country: 'NG', phone: '08031234567' }),
    );
    expect(profRes.status).toBe(200);

    // Mock Dojah fetch responses: identity succeeds (IN_PROGRESS), liveness fails (REJECTED)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/kyc/bvn')) {
        return new Response(JSON.stringify({ entity: { first_name: 'Ada', last_name: 'Obi' } }), { status: 200 });
      }
      if (url.includes('/api/v1/ml/liveness')) {
        return new Response(JSON.stringify({ entity: { liveness: { liveness_check: false } } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    process.env.DOJAH_APP_ID = 'test_app_id';
    process.env.DOJAH_SECRET_KEY = 'test_secret';

    const idRes = await kycIdPost(
      req('http://localhost:3000/api/kyc/identity', 'POST', { idType: 'BVN', idNumber: '22222222222' }),
    );
    expect(idRes.status).toBe(200);
    expect((await idRes.json()).data.status).toBe('IN_PROGRESS');

    const liveRes = await kycLivePost(
      req('http://localhost:3000/api/kyc/liveness', 'POST', { selfieBase64: 'data:image/jpeg;base64,AAAA12345678901234567890' }),
    );
    expect(liveRes.status).toBe(200);
    const liveJson = await liveRes.json();
    expect(liveJson.data.status).toBe('REJECTED');
    expect(liveJson.data.livenessPassed).toBe(false);

    const [kycRow] = await withTenantTx(user.id, (tx) =>
      tx.select().from(kycProfiles).where(eq(kycProfiles.userId, user.id)).limit(1),
    );
    expect(kycRow?.status).toBe('REJECTED');
    expect(kycRow?.livenessPassed).toBe(0);

    fetchSpy.mockRestore();
  });

  it('supports deterministic demonstration KYC (approved, pending, rejected, expired) and blocks demo under live payment keys', async () => {
    const prevMode = process.env.KYC_PROVIDER_MODE;
    const prevHp = process.env.HEPAID_SECRET_KEY;
    process.env.KYC_PROVIDER_MODE = 'demo';
    process.env.HEPAID_SECRET_KEY = 'hp_test_sk_demo';

    try {
      const email = `demokyc_${Date.now()}@test.local`;
      await registerAndVerify(email, '10.0.4.1');
      await profilePatch(
        req('http://localhost:3000/api/me/profile', 'PATCH', { country: 'NG', phone: '08031234567' }),
      );

      // Pending review
      const pendRes = await kycIdPost(
        req('http://localhost:3000/api/kyc/identity', 'POST', { idType: 'BVN', idNumber: '11111111111' }),
      );
      expect((await pendRes.json()).data.status).toBe('PENDING_REVIEW');

      // Expired / Action required
      const expRes = await kycIdPost(
        req('http://localhost:3000/api/kyc/identity', 'POST', { idType: 'BVN', idNumber: '99999999999' }),
      );
      expect((await expRes.json()).data.status).toBe('ACTION_REQUIRED');

      // Rejected
      const rejRes = await kycIdPost(
        req('http://localhost:3000/api/kyc/identity', 'POST', { idType: 'BVN', idNumber: '00000000000' }),
      );
      expect((await rejRes.json()).data.status).toBe('REJECTED');

      // Approved flow (synthetic test BVN + demo:pass: liveness)
      const okId = await kycIdPost(
        req('http://localhost:3000/api/kyc/identity', 'POST', { idType: 'BVN', idNumber: '22222222222' }),
      );
      expect((await okId.json()).data.status).toBe('IN_PROGRESS');

      const okLive = await kycLivePost(
        req('http://localhost:3000/api/kyc/liveness', 'POST', { selfieBase64: 'demo:pass:synthetic_liveness_ok' }),
      );
      expect((await okLive.json()).data.status).toBe('APPROVED');

      const stJson = await (await kycStatusGet()).json();
      expect(stJson.data.isSimulated).toBe(true);
      expect(stJson.data.status).toBe('APPROVED');

      // Live payment key must block demo KYC
      process.env.HEPAID_SECRET_KEY = 'hp_live_sk_forbidden';
      const blockedRes = await kycIdPost(
        req('http://localhost:3000/api/kyc/identity', 'POST', { idType: 'BVN', idNumber: '22222222222' }),
      );
      expect(blockedRes.status).toBe(500);
    } finally {
      process.env.KYC_PROVIDER_MODE = prevMode;
      process.env.HEPAID_SECRET_KEY = prevHp;
    }
  });
});
