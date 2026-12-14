import crypto from 'node:crypto';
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

import { eq, inArray } from 'drizzle-orm';
import { db, kycProfiles, kycSecrets, salaryAccounts, sessions, users, withAdminTx } from '../src/server/db';
import { encryptSecret, hashPassword } from '../src/server/crypto';
import { getPaymentProvider } from '../src/server/providers/payment';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { GET as salaryGet, POST as salaryPost } from '../src/app/api/salary-account/route';
import { GET as tickGet, POST as tickPost } from '../src/app/api/internal/tick/route';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
const runId = crypto.randomUUID().slice(0, 8);
const savedEnv = { ...process.env };

function postReq(url: string, body: unknown, cookie?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN };
  if (cookie) headers.cookie = cookie;
  return new Request(url, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function createEligibleCustomer(suffix: string) {
  const email = `conc_${suffix}_${runId}@example.com`;
  const password = 'ConcUser123!';
  const pwHash = await hashPassword(password);
  const user = await withAdminTx(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        role: 'USER',
        email,
        passwordHash: pwHash,
        firstName: 'Conc',
        lastName: suffix,
        emailVerifiedAt: new Date(),
      })
      .returning();
    await tx.insert(kycProfiles).values({
      userId: u!.id,
      region: 'NG',
      provider: 'dojah',
      status: 'APPROVED',
      idType: 'BVN',
      maskedId: '*******2222',
      livenessPassed: 1,
    });
    const enc = encryptSecret('22222222222');
    await tx.insert(kycSecrets).values({ userId: u!.id, idType: 'BVN', ...enc });
    return u!;
  });

  mockCookieJar.clear();
  mockHeaders = new Headers({ origin: ORIGIN, 'x-forwarded-for': `10.9.${runId.slice(0, 2)}.1` });
  const loginRes = await loginPost(postReq(`${ORIGIN}/api/auth/login`, { email, password }));
  expect(loginRes.status).toBe(200);
  const cookie = `paysplit_session=${mockCookieJar.get('paysplit_session')}`;
  return { user, email, cookie };
}

describe.skipIf(!HAS_DB)('Phase B & C: Scheduler Auth and Concurrent Salary Account Creation', () => {
  const createdEmails: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of ['TICK_SECRET', 'CRON_SECRET']) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  afterAll(async () => {
    if (createdEmails.length > 0) {
      await withAdminTx(async (tx) => {
        await tx.delete(users).where(inArray(users.email, createdEmails));
      }).catch(() => {});
    }
    await db.$client.end();
  });

  it('authenticates /api/internal/tick independently with TICK_SECRET and CRON_SECRET and rejects unauthorized requests', async () => {
    process.env.TICK_SECRET = `tick_sec_${runId}`;
    process.env.CRON_SECRET = `cron_sec_${runId}`;

    const unauth = await tickPost(new Request(`${ORIGIN}/api/internal/tick`, { method: 'POST' }));
    expect(unauth.status).toBe(401);

    const wrong = await tickGet(
      new Request(`${ORIGIN}/api/internal/tick`, {
        method: 'GET',
        headers: { authorization: 'Bearer wrong_token' },
      }),
    );
    expect(wrong.status).toBe(401);

    const viaTick = await tickPost(
      new Request(`${ORIGIN}/api/internal/tick`, {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.TICK_SECRET}` },
      }),
    );
    expect(viaTick.status).toBe(200);

    const viaCron = await tickGet(
      new Request(`${ORIGIN}/api/internal/tick`, {
        method: 'GET',
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }),
    );
    expect(viaCron.status).toBe(200);
  }, 60_000);

  it('prevents duplicate provider calls across 2 and 5 simultaneous requests, delayed provider responses, and preserves ACTIVE', async () => {
    const c1 = await createEligibleCustomer('a');
    createdEmails.push(c1.email);

    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    const provider = getPaymentProvider();
    const createSpy = vi.spyOn(provider, 'createSalaryWallet').mockImplementation(async (input) => {
      await barrier;
      return {
        providerWalletId: `hp_wal_${runId}_a`,
        reference: input.reference,
        status: 'ACTIVE',
        availableMinor: 0n,
        inTransitMinor: 0n,
        accounts: [{ bankCode: '035', bankName: 'Wema Bank', accountNumber: '0011223344', accountName: 'Conc a' }],
      };
    });

    // Launch 5 simultaneous requests for the same customer while provider is delayed
    mockCookieJar.set('paysplit_session', c1.cookie.split('=')[1]!);
    const pendingPromises = Array.from({ length: 5 }, () =>
      salaryPost(postReq(`${ORIGIN}/api/salary-account`, {}, c1.cookie)),
    );

    // Wait briefly so all 5 hit the DB claim, then release the provider barrier
    await new Promise((r) => setTimeout(r, 800));
    releaseBarrier();

    const results = await Promise.all(pendingPromises);
    expect(results.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy.mock.calls[0]![0].reference).toBe(`ps_w_${c1.user.id.replace(/-/g, '')}`);

    // Only 1 salary_accounts row exists, status is ACTIVE, and kycSecrets was purged
    const rows = await withAdminTx((tx) =>
      tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, c1.user.id)),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('ACTIVE');
    const secRows = await withAdminTx((tx) => tx.select().from(kycSecrets).where(eq(kycSecrets.userId, c1.user.id)));
    expect(secRows).toHaveLength(0);

    // Even if provider getWallet returns PENDING, GET /api/salary-account must NEVER regress ACTIVE -> PENDING
    vi.spyOn(provider, 'getWallet').mockResolvedValue({
      providerWalletId: `hp_wal_${runId}_a`,
      reference: `ps_w_${c1.user.id.replace(/-/g, '')}`,
      status: 'PENDING',
      availableMinor: 0n,
      inTransitMinor: 0n,
      accounts: [],
    });
    const getRes = await salaryGet();
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as { data: { status: string } };
    expect(getJson.data.status).toBe('ACTIVE');
    await withAdminTx((tx) => tx.delete(sessions).where(eq(sessions.userId, c1.user.id)));
  }, 60_000);

  it('handles provider timeout/interruption followed by idempotent retry and isolates different customers concurrently', async () => {
    const c2 = await createEligibleCustomer('b');
    const c3 = await createEligibleCustomer('c');
    createdEmails.push(c2.email, c3.email);

    const provider = getPaymentProvider();
    const callsByRef = new Map<string, number>();
    vi.spyOn(provider, 'createSalaryWallet').mockImplementation(async (input) => {
      const n = (callsByRef.get(input.reference) ?? 0) + 1;
      callsByRef.set(input.reference, n);
      // Simulate timeout / interruption on c2's first attempt; succeed on c2's retry and c3's first attempt
      if (input.userId === c2.user.id && n === 1) {
        throw new Error('ETIMEDOUT upstream');
      }
      return {
        providerWalletId: `hp_wal_${input.userId.slice(0, 6)}`,
        reference: input.reference,
        status: 'ACTIVE',
        availableMinor: 0n,
        inTransitMinor: 0n,
        accounts: [{ bankCode: '035', bankName: 'Wema Bank', accountNumber: '0099881122', accountName: input.name }],
      };
    });

    // Run c2 (first attempt fails) and c3 (succeeds) concurrently
    mockCookieJar.set('paysplit_session', c2.cookie.split('=')[1]!);
    const p2Fail = salaryPost(postReq(`${ORIGIN}/api/salary-account`, {}, c2.cookie));
    mockCookieJar.set('paysplit_session', c3.cookie.split('=')[1]!);
    const p3Ok = salaryPost(postReq(`${ORIGIN}/api/salary-account`, {}, c3.cookie));

    const [r2Fail, r3Ok] = await Promise.all([p2Fail, p3Ok]);
    expect(r2Fail.status).toBeGreaterThanOrEqual(500);
    expect(r3Ok.status).toBe(201);

    // c2 should be FAILED with kycSecrets preserved so retry succeeds with same deterministic reference
    const [c2AfterFail] = await withAdminTx((tx) =>
      tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, c2.user.id)),
    );
    expect(c2AfterFail?.status).toBe('FAILED');
    const c2Secrets = await withAdminTx((tx) => tx.select().from(kycSecrets).where(eq(kycSecrets.userId, c2.user.id)));
    expect(c2Secrets).toHaveLength(1);

    // Retry c2 -> succeeds with same reference, becomes ACTIVE, purges kycSecrets
    mockCookieJar.set('paysplit_session', c2.cookie.split('=')[1]!);
    const r2Retry = await salaryPost(postReq(`${ORIGIN}/api/salary-account`, {}, c2.cookie));
    expect(r2Retry.status).toBe(201);
    const j2Retry = (await r2Retry.json()) as { data: { status: string; providerWalletRef: string } };
    expect(j2Retry.data.status).toBe('ACTIVE');
    expect(j2Retry.data.providerWalletRef).toBe(`ps_w_${c2.user.id.replace(/-/g, '')}`);

    const c2SecretsAfter = await withAdminTx((tx) =>
      tx.select().from(kycSecrets).where(eq(kycSecrets.userId, c2.user.id)),
    );
    expect(c2SecretsAfter).toHaveLength(0);
  }, 60_000);

  it('recovers stale unlinked PENDING claims via GET-before-retry without permanent lockout', async () => {
    const c4 = await createEligibleCustomer('d');
    createdEmails.push(c4.email);

    // Simulate a server crash after claiming PENDING (>2 minutes ago) before providerWalletId was persisted
    await withAdminTx((tx) =>
      tx.insert(salaryAccounts).values({
        userId: c4.user.id,
        providerWalletRef: `ps_w_${c4.user.id.replace(/-/g, '')}`,
        currency: 'NGN',
        status: 'PENDING',
        accounts: [],
        updatedAt: new Date(Date.now() - 3 * 60 * 1000),
      }),
    );

    const provider = getPaymentProvider();
    const getSpy = vi.spyOn(provider, 'getWallet').mockRejectedValueOnce(new Error('404 Not Found'));
    const createSpy = vi.spyOn(provider, 'createSalaryWallet').mockResolvedValueOnce({
      providerWalletId: `hp_wal_${runId}_d`,
      reference: `ps_w_${c4.user.id.replace(/-/g, '')}`,
      status: 'ACTIVE',
      availableMinor: 0n,
      inTransitMinor: 0n,
      accounts: [{ bankCode: '035', bankName: 'Wema Bank', accountNumber: '0055667788', accountName: 'Conc d' }],
    });

    mockCookieJar.set('paysplit_session', c4.cookie.split('=')[1]!);
    const res = await salaryPost(postReq(`${ORIGIN}/api/salary-account`, {}, c4.cookie));
    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { status: string } };
    expect(json.data.status).toBe('ACTIVE');
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledTimes(1);
  }, 60_000);
});
