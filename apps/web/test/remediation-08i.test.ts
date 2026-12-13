import crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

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

import { eq } from 'drizzle-orm';
import { db, emailTokens, kycProfiles, kycSecrets, salaryAccounts, users, withAdminTx } from '../src/server/db';
import { encryptSecret, hashPassword, randomToken, sha256Hex } from '../src/server/crypto';
import {
  assertPaystackSimulationEnabled,
  getAppEnv,
  isSandboxSimulationEnabled,
} from '../src/server/sandbox-config';
import { getPublicEnv } from '../src/lib/public-env';
import { GET as tickGet } from '../src/app/api/internal/tick/route';
import { POST as salaryPost } from '../src/app/api/salary-account/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { hepaidProvider } from '../src/server/providers/hepaid';
import { runScheduledTick } from '../src/server/reconciliation-service';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
const runId = crypto.randomUUID().slice(0, 8);

const userEmail = `rem08i_${runId}@example.com`;
const userPass = 'RemTest123!';
let userId = '';

const savedEnv = { ...process.env };

function restoreEnv() {
  for (const key of ['NODE_ENV', 'APP_ENV', 'SANDBOX_SIMULATION_ENABLED', 'HEPAID_SECRET_KEY', 'PAYSTACK_SECRET_KEY', 'PAYSTACK_PUBLIC_KEY', 'NEXT_PUBLIC_APP_URL', 'VERCEL_PROJECT_PRODUCTION_URL']) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

describe('Prompt 08I Phase B: Assessment Sandbox Configuration Matrix', () => {
  afterEach(() => {
    restoreEnv();
  });

  it('enables simulation in local development with test credentials', () => {
    (process.env as Record<string, string>).NODE_ENV = 'development';
    delete process.env.APP_ENV;
    delete process.env.SANDBOX_SIMULATION_ENABLED;
    process.env.HEPAID_SECRET_KEY = 'hp_test_sk_local';
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_local';
    process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_local';

    expect(getAppEnv()).toBe('local');
    expect(isSandboxSimulationEnabled()).toBe(true);
    expect(() => assertPaystackSimulationEnabled()).not.toThrow();
  });

  it('enables simulation in assessment production build only when explicitly enabled with test keys', () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    process.env.APP_ENV = 'assessment';
    process.env.SANDBOX_SIMULATION_ENABLED = 'true';
    process.env.HEPAID_SECRET_KEY = 'hp_test_sk_assess';
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_assess';
    process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_assess';

    expect(getAppEnv()).toBe('assessment');
    expect(isSandboxSimulationEnabled()).toBe(true);
    expect(() => assertPaystackSimulationEnabled()).not.toThrow();
  });

  it('disables simulation in assessment production build when SANDBOX_SIMULATION_ENABLED is false or unset', () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    process.env.APP_ENV = 'assessment';
    delete process.env.SANDBOX_SIMULATION_ENABLED;

    expect(isSandboxSimulationEnabled()).toBe(false);
    expect(() => assertPaystackSimulationEnabled()).toThrow(/Not found/);
  });

  it('disables simulation by default in production build with missing APP_ENV and rejects SANDBOX_SIMULATION_ENABLED=true in APP_ENV=production', () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    delete process.env.APP_ENV;
    delete process.env.SANDBOX_SIMULATION_ENABLED;
    expect(getAppEnv()).toBe('production');
    expect(isSandboxSimulationEnabled()).toBe(false);

    process.env.APP_ENV = 'production';
    process.env.SANDBOX_SIMULATION_ENABLED = 'true';
    expect(() => isSandboxSimulationEnabled()).toThrow(/cannot be enabled when APP_ENV=production/);
  });

  it('rejects live payment credentials in assessment mode or when simulation flag is true', () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    process.env.APP_ENV = 'assessment';
    process.env.SANDBOX_SIMULATION_ENABLED = 'true';
    process.env.PAYSTACK_SECRET_KEY = 'sk_live_forbidden';
    process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_ok';

    expect(() => isSandboxSimulationEnabled()).toThrow(/Live payment credentials are prohibited/);

    process.env.PAYSTACK_SECRET_KEY = 'sk_test_ok';
    process.env.HEPAID_SECRET_KEY = 'hp_live_forbidden';
    expect(() => isSandboxSimulationEnabled()).toThrow(/Live payment credentials are prohibited/);
  });

  it('derives public origin from VERCEL_PROJECT_PRODUCTION_URL when NEXT_PUBLIC_APP_URL is unset and preserves localhost locally', () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    expect(getPublicEnv().NEXT_PUBLIC_APP_URL).toBe('http://localhost:3000');

    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'paysplit-sandbox.vercel.app';
    expect(getPublicEnv().NEXT_PUBLIC_APP_URL).toBe('https://paysplit-sandbox.vercel.app');

    process.env.NEXT_PUBLIC_APP_URL = 'https://custom.paysplit.test';
    expect(getPublicEnv().NEXT_PUBLIC_APP_URL).toBe('https://custom.paysplit.test');
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  });
});

describe.skipIf(!HAS_DB)('Prompt 08I Phase C & D: Scheduler Auth, Token/Secret Purge & KYC Retention', () => {
  beforeAll(async () => {
    const hash = await hashPassword(userPass);
    const created = await withAdminTx(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({
          role: 'USER',
          email: userEmail,
          passwordHash: hash,
          firstName: 'Kyc',
          lastName: 'Retention',
          emailVerifiedAt: new Date(),
        })
        .returning();
      await tx.insert(kycProfiles).values({
        userId: u!.id,
        region: 'NG',
        provider: 'demo',
        status: 'APPROVED',
        idType: 'BVN',
        livenessPassed: 1,
      });
      const enc = encryptSecret('22222222222');
      await tx.insert(kycSecrets).values({
        userId: u!.id,
        idType: 'BVN',
        ...enc,
      });
      return u!.id;
    });
    userId = created;
  }, 60_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await withAdminTx(async (tx) => {
      if (userId) await tx.delete(users).where(eq(users.id, userId));
    }).catch(() => {});
    await db.$client.end();
  });

  it('rejects unauthorized tick requests and purges expired tokens & stale >24h kyc_secrets on authorized tick', async () => {
    const unauthRes = await tickGet(new Request(`${ORIGIN}/api/internal/tick`));
    expect(unauthRes.status).toBe(401);

    const oldToken = randomToken(16);
    await withAdminTx((tx) =>
      tx.insert(emailTokens).values({
        userId,
        purpose: 'VERIFY_EMAIL',
        tokenHash: sha256Hex(oldToken),
        expiresAt: new Date(Date.now() - 60_000),
      }),
    );

    const tickSecret = process.env.TICK_SECRET || process.env.CRON_SECRET;
    const authRes = await tickGet(
      new Request(`${ORIGIN}/api/internal/tick`, {
        headers: { authorization: `Bearer ${tickSecret}` },
      }),
    );
    expect(authRes.status).toBe(200);
    const body = (await authRes.json()) as { data: { purgedTokens: number } };
    expect(body.data.purgedTokens).toBeGreaterThanOrEqual(1);
  });

  it('preserves kyc_secrets on provider failure, deletes immediately upon ACTIVE salary account provisioning, and purges >24h abandoned secrets', async () => {
    mockCookieJar.clear();
    mockHeaders = new Headers({ origin: ORIGIN });
    const loginRes = await loginPost(
      new Request(`${ORIGIN}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email: userEmail, password: userPass }),
      }),
    );
    expect(loginRes.status).toBe(200);

    // 1. Provider failure preserves kyc_secrets for retry
    const failSpy = vi.spyOn(hepaidProvider, 'createSalaryWallet').mockRejectedValueOnce(new Error('Transient upstream error'));
    const failRes = await salaryPost(
      new Request(`${ORIGIN}/api/salary-account`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
      }),
    );
    expect(failRes.status).toBe(500);
    failSpy.mockRestore();

    const secretsAfterFail = await withAdminTx((tx) => tx.select().from(kycSecrets).where(eq(kycSecrets.userId, userId)));
    expect(secretsAfterFail.length).toBe(1);

    // 2. Successful provisioning (ACTIVE) deletes kyc_secrets immediately
    const okSpy = vi.spyOn(hepaidProvider, 'createSalaryWallet').mockResolvedValueOnce({
      providerWalletId: `hp_wal_08i_${runId}`,
      reference: `ps_w_${userId.replace(/-/g, '')}`,
      status: 'ACTIVE',
      availableMinor: 0n,
      inTransitMinor: 0n,
      accounts: [{ bankCode: '035', bankName: 'Wema Bank', accountNumber: '0012345678', accountName: 'Kyc Retention' }],
    });
    const okRes = await salaryPost(
      new Request(`${ORIGIN}/api/salary-account`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
      }),
    );
    expect(okRes.status).toBe(201);
    okSpy.mockRestore();

    const secretsAfterOk = await withAdminTx((tx) => tx.select().from(kycSecrets).where(eq(kycSecrets.userId, userId)));
    expect(secretsAfterOk.length).toBe(0);

    const [acct] = await withAdminTx((tx) => tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, userId)).limit(1));
    expect(acct?.status).toBe('ACTIVE');

    // 3. Abandoned >24h kyc_secrets are purged by runScheduledTick()
    const enc2 = encryptSecret('11111111111');
    await withAdminTx((tx) =>
      tx.insert(kycSecrets).values({
        userId,
        idType: 'NIN',
        ...enc2,
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 25),
      }),
    );
    const tickSummary = await runScheduledTick();
    expect(tickSummary.purgedSecrets).toBeGreaterThanOrEqual(1);
    const secretsAfterTick = await withAdminTx((tx) => tx.select().from(kycSecrets).where(eq(kycSecrets.userId, userId)));
    expect(secretsAfterTick.length).toBe(0);
  });
});
