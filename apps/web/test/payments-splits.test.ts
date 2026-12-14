import crypto from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { eq } from 'drizzle-orm';
import { nextExpectedDate } from '@paysplit/core';
import {
  adminPayinRuns,
  db,
  emailOutbox,
  kycProfiles,
  kycSecrets,
  salaryAccounts,
  transfers,
  users,
  withAdminTx,
} from '@/server/db';
import { encryptSecret, hashPassword } from '@/server/crypto';
import { hepaidProvider, HePaidError } from '@/server/providers/hepaid';
import { runReconciliation } from '@/server/reconciliation-service';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as salaryGet, POST as salaryPost } from '@/app/api/salary-account/route';
import { PATCH as schedulePatch } from '@/app/api/salary-account/schedule/route';
import { GET as walletsGet, POST as walletsPost } from '@/app/api/wallets/route';
import { DELETE as walletDelete, GET as walletGet } from '@/app/api/wallets/[id]/route';
import { POST as moveToSalaryPost } from '@/app/api/wallets/[id]/move-to-salary/route';
import { GET as bensGet, POST as bensPost } from '@/app/api/beneficiaries/route';
import { PATCH as benPatch } from '@/app/api/beneficiaries/[id]/route';
import { POST as rulesPost } from '@/app/api/rules/route';
import { POST as ruleActivatePost } from '@/app/api/rules/[id]/activate/route';
import { GET as splitsGet } from '@/app/api/splits/route';
import { GET as splitDetailGet } from '@/app/api/splits/[id]/route';
import { POST as runNowPreviewPost } from '@/app/api/splits/run-now/preview/route';
import { POST as runNowPost } from '@/app/api/splits/run-now/route';
import { POST as hepaidWebhookPost } from '@/app/api/webhooks/hepaid/route';
import { GET as adminPayinGet, POST as adminPayinPost } from '@/app/api/admin/payin/route';

let cookieJar: Record<string, string> = {};
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar[name] ? { name, value: cookieJar[name] } : undefined),
    set: (name: string, value: string) => {
      cookieJar[name] = value;
    },
    delete: (name: string) => {
      delete cookieJar[name];
    },
  }),
  headers: async () => new Headers(),
}));

const ORIGIN = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
const runId = crypto.randomUUID().slice(0, 8);
const userEmail = `ps05.user.${runId}@example.com`;
const otherEmail = `ps05.other.${runId}@example.com`;
const adminEmail = `ps05.admin.${runId}@example.com`;
const password = 'StrongPassword!1234';

let userId = '';
let otherUserId = '';
let adminUserId = '';
let userCookie = '';
let otherCookie = '';
let adminCookie = '';

function csrfReq(path: string, method: string, body?: unknown, cookie?: string) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: {
      origin: ORIGIN,
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function signHePaidWebhook(rawBody: string, secret: string): string {
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest('hex');
  return `t=${t},v1=${v1}`;
}

async function loginAs(email: string): Promise<string> {
  cookieJar = {};
  const res = await loginPost(csrfReq('/api/auth/login', 'POST', { email, password }));
  expect(res.status).toBe(200);
  return `paysplit_session=${cookieJar.paysplit_session}`;
}

function useSession(cookie: string) {
  cookieJar = { paysplit_session: cookie.replace(/^paysplit_session=/, '') };
}

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.SESSION_SECRET && process.env.KYC_ENCRYPTION_KEY);

describe.skipIf(!HAS_DB)('Prompt 05: Payments, Wallets, Beneficiaries, Split Engine, Webhooks & Admin Pay-In', () => {
  beforeAll(async () => {
    process.env.HEPAID_WEBHOOK_SECRET = process.env.HEPAID_WEBHOOK_SECRET || 'whsec_test_secret_05';
    const pwHash = await hashPassword(password);

    const created = await withAdminTx(async (tx) => {
      const [u1] = await tx
        .insert(users)
        .values({
          role: 'USER',
          email: userEmail,
          passwordHash: pwHash,
          firstName: 'Ada',
          lastName: 'Okafor',
          emailVerifiedAt: new Date(),
        })
        .returning();
      const [u2] = await tx
        .insert(users)
        .values({
          role: 'USER',
          email: otherEmail,
          passwordHash: pwHash,
          firstName: 'Tunde',
          lastName: 'Bello',
          emailVerifiedAt: new Date(),
        })
        .returning();
      const [adm] = await tx
        .insert(users)
        .values({
          role: 'ADMIN',
          email: adminEmail,
          passwordHash: pwHash,
          firstName: 'Admin',
          lastName: 'User',
          emailVerifiedAt: new Date(),
        })
        .returning();

      await tx.insert(kycProfiles).values([
        { userId: u1!.id, region: 'NG', provider: 'demo', status: 'APPROVED', idType: 'BVN', livenessPassed: 1 },
        { userId: u2!.id, region: 'NG', provider: 'demo', status: 'NOT_STARTED', livenessPassed: 0 },
      ]);
      const enc = encryptSecret('22222222222');
      await tx.insert(kycSecrets).values({ userId: u1!.id, idType: 'BVN', ...enc });

      return { u1: u1!.id, u2: u2!.id, adm: adm!.id };
    });

    userId = created.u1;
    otherUserId = created.u2;
    adminUserId = created.adm;

    userCookie = await loginAs(userEmail);
    otherCookie = await loginAs(otherEmail);
    adminCookie = await loginAs(adminEmail);
  }, 180_000);

  afterAll(async () => {
    await withAdminTx(async (tx) => {
      await tx.delete(emailOutbox).where(eq(emailOutbox.toEmail, userEmail));
    }).catch(() => {});
    await db.$client.end();
  });

  it('calculates expected salary dates accurately including short months (e.g. Feb 28/29 for day 31)', () => {
    const jan31 = new Date('2026-02-01T10:00:00Z');
    const feb = nextExpectedDate(jan31, 31);
    expect(feb.getUTCMonth()).toBe(1); // Feb
    expect(feb.getUTCDate()).toBe(28); // 2026 is not a leap year

    const leapFeb = nextExpectedDate(new Date('2024-02-05T10:00:00Z'), 31);
    expect(leapFeb.getUTCMonth()).toBe(1);
    expect(leapFeb.getUTCDate()).toBe(29);
  });

  it('provisions one dedicated salary account, prevents duplicates, and updates expected salary date', async () => {
    const createSpy = vi.spyOn(hepaidProvider, 'createSalaryWallet').mockResolvedValue({
      providerWalletId: `hp_wal_${runId}`,
      reference: `ps_w_${userId.replace(/-/g, '')}`,
      status: 'ACTIVE',
      availableMinor: 0n,
      inTransitMinor: 0n,
      accounts: [{ bankCode: '035', bankName: 'Wema bank', accountNumber: '0012345678', accountName: 'Ada Okafor' }],
    });

    useSession(userCookie);
    const res1 = await salaryPost(csrfReq('/api/salary-account', 'POST', {}, userCookie));
    expect(res1.status).toBe(201);
    const j1 = (await res1.json()) as { data: { status: string; accounts: unknown[] } };
    expect(j1.data.status).toBe('ACTIVE');
    expect(j1.data.accounts.length).toBe(1);

    // Second POST must return existing ACTIVE account without re-calling provider
    const res2 = await salaryPost(csrfReq('/api/salary-account', 'POST', {}, userCookie));
    expect(res2.status).toBe(200);
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Update expected salary day
    const sched = await schedulePatch(csrfReq('/api/salary-account/schedule', 'PATCH', { expectedDayOfMonth: 31 }, userCookie));
    expect(sched.status).toBe(200);

    const getRes = await salaryGet();
    expect(getRes.status).toBe(200);
    const gJson = (await getRes.json()) as { data: { expectedDayOfMonth: number; nextExpectedDate: string; lastConfirmedSalary: unknown } };
    expect(gJson.data.expectedDayOfMonth).toBe(31);
    expect(gJson.data.nextExpectedDate).toBeTruthy();
    expect(gJson.data.lastConfirmedSalary).toBeNull();

    createSpy.mockRestore();
  });

  it('manages wallets and beneficiaries, enforces one-rule-per-destination, and revalidates bank changes', async () => {
    const resolveSpy = vi.spyOn(hepaidProvider, 'resolveBankAccount').mockResolvedValue({ accountName: 'Mama Okafor' });

    useSession(userCookie);
    // Save Wallet + Create Split Rule (Percentage 20% = 2000 bps, priority 1)
    const w1Res = await walletsPost(
      csrfReq(
        '/api/wallets',
        'POST',
        {
          name: 'Rent Fund',
          category: 'Rent',
          targetNaira: '500000',
          rule: { name: 'Rent 20%', method: 'PERCENTAGE', allocationValue: '20', priority: 1, activate: true },
        },
        userCookie,
      ),
    );
    expect(w1Res.status).toBe(201);
    const w1 = ((await w1Res.json()) as { data: { id: string } }).data;

    // Duplicate rule on same wallet must fail with 409
    const dupRule = await rulesPost(
      csrfReq(
        '/api/rules',
        'POST',
        { name: 'Extra Rent', destinationType: 'WALLET', destinationId: w1.id, method: 'FIXED', allocationValue: '5000', priority: 2 },
        userCookie,
      ),
    );
    expect(dupRule.status).toBe(409);

    // Create Beneficiary + Rule (Fixed 50,000 NGN, priority 2)
    const b1Res = await bensPost(
      csrfReq(
        '/api/beneficiaries',
        'POST',
        {
          name: 'Mom Allowance',
          category: 'Family',
          bankCode: '058',
          bankName: 'GTBank',
          accountNumber: '0123457890',
          rule: { name: 'Mom Monthly', method: 'FIXED', allocationValue: '50000', priority: 2, activate: true },
        },
        userCookie,
      ),
    );
    expect(b1Res.status).toBe(201);
    const b1 = ((await b1Res.json()) as { data: { id: string; maskedAccountNumber: string } }).data;
    expect(b1.maskedAccountNumber).toBe('******7890');

    // Update bank details must trigger provider revalidation
    resolveSpy.mockResolvedValueOnce({ accountName: 'Mama Okafor Updated' });
    const bPatch = await benPatch(
      csrfReq(`/api/beneficiaries/${b1.id}`, 'PATCH', { bankCode: '044', bankName: 'Access Bank', accountNumber: '0987654321' }, userCookie),
      { params: Promise.resolve({ id: b1.id }) },
    );
    expect(bPatch.status).toBe(200);
    const bpJson = (await bPatch.json()) as { data: { accountName: string; maskedAccountNumber: string } };
    expect(bpJson.data.accountName).toBe('Mama Okafor Updated');
    expect(bpJson.data.maskedAccountNumber).toBe('******4321');
    expect(resolveSpy).toHaveBeenCalledTimes(2);

    // Cross-tenant isolation: other user cannot read user1's wallet
    useSession(otherCookie);
    const crossWallet = await walletGet(csrfReq(`/api/wallets/${w1.id}`, 'GET', undefined, otherCookie), {
      params: Promise.resolve({ id: w1.id }),
    });
    expect(crossWallet.status).toBe(404);

    resolveSpy.mockRestore();
  });

  it('executes automatic split via signed webhook, skips unaffordable rule, preserves remainder, and rejects duplicate/invalid webhooks', async () => {
    const transferSpy = vi.spyOn(hepaidProvider, 'createTransfer').mockImplementation(async (input) => ({
      providerTransferId: `hp_tr_${crypto.randomUUID().slice(0, 8)}`,
      reference: input.reference,
      status: 'SUCCEEDED',
      amountMinor: input.amountMinor,
      feeMinor: 0n,
      failureReason: null,
    }));

    useSession(userCookie);
    // Add 2 more rules to demonstrate insufficient-funds skip + continuing to smaller rule:
    // Priority 3: Fixed 200,000 NGN wallet (will be SKIPPED on 200,000 NGN salary after 40,000 + 50,000 = 90,000 used -> 110,000 left)
    const wBigRes = await walletsPost(
      csrfReq(
        '/api/wallets',
        'POST',
        {
          name: 'Car Goal',
          category: 'Savings',
          rule: { name: 'Car Big', method: 'FIXED', allocationValue: '200000', priority: 3, activate: true },
        },
        userCookie,
      ),
    );
    expect(wBigRes.status).toBe(201);

    // Priority 4: Percentage 15% of ORIGINAL 200,000 salary = 30,000 NGN (fits in 110,000 -> leaves 80,000 remainder)
    const wSmallRes = await walletsPost(
      csrfReq(
        '/api/wallets',
        'POST',
        {
          name: 'Emergency Fund',
          category: 'Emergency',
          rule: { name: 'Emergency 15%', method: 'PERCENTAGE', allocationValue: '15', priority: 4, activate: true },
        },
        userCookie,
      ),
    );
    expect(wSmallRes.status).toBe(201);
    const wSmall = ((await wSmallRes.json()) as { data: { id: string } }).data;

    const walletRef = `ps_w_${userId.replace(/-/g, '')}`;
    const eventPayload = JSON.stringify({
      id: `evt_sal_${runId}`,
      type: 'wallet.credited',
      mode: 'Test',
      data: {
        transaction: {
          id: `tx_sal_${runId}`,
          reference: `va_sal_${runId}`,
          status: 'Succeeded',
          currency: 'NGN',
          amountPaid: 20_000_000, // NGN 200,000.00
          fee: 0,
          feePaidBy: 'Organization',
          sender: { accountName: 'ACME PAYROLL' },
        },
        wallet: { reference: walletRef },
      },
    });

    // Invalid signature -> 400
    const badWh = await hepaidWebhookPost(
      new Request(`${ORIGIN}/api/webhooks/hepaid`, {
        method: 'POST',
        headers: { 'hepaid-signature': 't=100,v1=deadbeef' },
        body: eventPayload,
      }),
    );
    expect(badWh.status).toBe(400);

    // Valid signature -> 200 and executes split
    const sig = signHePaidWebhook(eventPayload, process.env.HEPAID_WEBHOOK_SECRET!);
    const okWh = await hepaidWebhookPost(
      new Request(`${ORIGIN}/api/webhooks/hepaid`, {
        method: 'POST',
        headers: { 'hepaid-signature': sig, 'content-type': 'application/json' },
        body: eventPayload,
      }),
    );
    expect(okWh.status).toBe(200);

    // Duplicate webhook -> { duplicate: true }, no second credit
    const dupWh = await hepaidWebhookPost(
      new Request(`${ORIGIN}/api/webhooks/hepaid`, {
        method: 'POST',
        headers: { 'hepaid-signature': sig, 'content-type': 'application/json' },
        body: eventPayload,
      }),
    );
    const dupJson = (await dupWh.json()) as { duplicate?: boolean };
    expect(dupJson.duplicate).toBe(true);

    // Verify split execution breakdown
    const splitsRes = await splitsGet();
    const splitsJson = (await splitsRes.json()) as {
      data: Array<{
        id: string;
        trigger: string;
        salaryAmountMinor: string;
        totalAllocatedMinor: string;
        walletAllocatedMinor: string;
        beneficiaryTransferredMinor: string;
        remainingMinor: string;
        status: string;
      }>;
    };
    expect(splitsJson.data.length).toBe(1);
    const exec = splitsJson.data[0]!;
    expect(exec.trigger).toBe('AUTOMATIC');
    expect(exec.salaryAmountMinor).toBe('20000000'); // 200k
    expect(exec.totalAllocatedMinor).toBe('12000000'); // 40k + 50k + 30k = 120k
    expect(exec.walletAllocatedMinor).toBe('7000000'); // 40k + 30k
    expect(exec.beneficiaryTransferredMinor).toBe('5000000'); // 50k
    expect(exec.remainingMinor).toBe('8000000'); // 80k remainder
    expect(exec.status).toBe('PARTIALLY_COMPLETED');

    const detailRes = await splitDetailGet(csrfReq(`/api/splits/${exec.id}`, 'GET', undefined, userCookie), {
      params: Promise.resolve({ id: exec.id }),
    });
    const detailJson = (await detailRes.json()) as {
      data: { items: Array<{ ruleName: string; status: string; actualMinor: string; transferReference: string | null }> };
    };
    const skipped = detailJson.data.items.find((i) => i.ruleName === 'Car Big');
    expect(skipped?.status).toBe('SKIPPED_INSUFFICIENT_FUNDS');
    const emg = detailJson.data.items.find((i) => i.ruleName === 'Emergency 15%');
    expect(emg?.status).toBe('SUCCEEDED');
    expect(emg?.actualMinor).toBe('3000000'); // 15% of ORIGINAL 200k = 30k

    // Wallet move back to salary account & non-zero delete guard
    const delFail = await walletDelete(csrfReq(`/api/wallets/${wSmall.id}`, 'DELETE', undefined, userCookie), {
      params: Promise.resolve({ id: wSmall.id }),
    });
    expect(delFail.status).toBe(409);

    const moveRes = await moveToSalaryPost(
      csrfReq(`/api/wallets/${wSmall.id}/move-to-salary`, 'POST', { amountNaira: '10000', idempotencyKey: `mv_${runId}` }, userCookie),
      { params: Promise.resolve({ id: wSmall.id }) },
    );
    expect(moveRes.status).toBe(200);

    const wListRes = await walletsGet();
    const wListJson = (await wListRes.json()) as {
      data: Array<{ id: string; availableMinor: string; totalAllocatedMinor: string; totalMovedToSalaryMinor: string }>;
    };
    const emgWallet = wListJson.data.find((w) => w.id === wSmall.id)!;
    expect(emgWallet.totalAllocatedMinor).toBe('3000000');
    expect(emgWallet.totalMovedToSalaryMinor).toBe('1000000');
    expect(emgWallet.availableMinor).toBe('2000000');

    // Out-of-order stale transfer.failed webhook must NOT regress finalized SUCCEEDED transfer
    const benItem = detailJson.data.items.find((i) => i.transferReference !== null)!;
    const stalePayload = JSON.stringify({
      id: `evt_stale_${runId}`,
      type: 'transfer.failed',
      mode: 'Test',
      data: { reference: benItem.transferReference, failureReason: 'Late stale webhook' },
    });
    await hepaidWebhookPost(
      new Request(`${ORIGIN}/api/webhooks/hepaid`, {
        method: 'POST',
        headers: { 'hepaid-signature': signHePaidWebhook(stalePayload, process.env.HEPAID_WEBHOOK_SECRET!) },
        body: stalePayload,
      }),
    );
    const [trAfter] = await withAdminTx((tx) =>
      tx.select().from(transfers).where(eq(transfers.reference, benItem.transferReference!)).limit(1),
    );
    expect(trAfter?.status).toBe('SUCCEEDED');

    transferSpy.mockRestore();
  });

  it('supports manual Run Now preview & idempotent execution, uncertain transfer reconciliation, and admin sandbox pay-in', async () => {
    useSession(userCookie);
    // Preview remaining 90,000 NGN (80k remainder + 10k moved from wallet)
    const prevRes = await runNowPreviewPost(csrfReq('/api/splits/run-now/preview', 'POST', {}, userCookie));
    expect(prevRes.status).toBe(200);
    const prevJson = (await prevRes.json()) as { data: { availableMinor: string } };
    expect(prevJson.data.availableMinor).toBe('9000000');

    // Simulate uncertain timeout on createTransfer during manual Run Now
    const transferSpy = vi
      .spyOn(hepaidProvider, 'createTransfer')
      .mockRejectedValueOnce(new Error('ETIMEDOUT upstream'));

    const runKey = `manual_${runId}`;
    const rn1 = await runNowPost(csrfReq('/api/splits/run-now', 'POST', { confirmed: true, idempotencyKey: runKey }, userCookie));
    expect(rn1.status).toBe(201);
    const rn1Json = (await rn1.json()) as { data: { executionId: string } };

    // Repeating manual Run Now with same idempotencyKey returns identical executionId
    const rn2 = await runNowPost(csrfReq('/api/splits/run-now', 'POST', { confirmed: true, idempotencyKey: runKey }, userCookie));
    expect(rn2.status).toBe(201);
    const rn2Json = (await rn2.json()) as { data: { executionId: string } };
    expect(rn2Json.data.executionId).toBe(rn1Json.data.executionId);

    // Customer cannot access admin pay-in
    const custPayin = await adminPayinPost(
      csrfReq('/api/admin/payin', 'POST', { targetUserId: userId, amountNaira: '50000' }, userCookie),
    );
    expect(custPayin.status).toBe(403);

    // Admin cannot pay into non-KYC user
    useSession(adminCookie);
    const nonKycPayin = await adminPayinPost(
      csrfReq('/api/admin/payin', 'POST', { targetUserId: otherUserId, amountNaira: '50000' }, adminCookie),
    );
    expect(nonKycPayin.status).toBe(403);

    // Admin sandbox pay-in for verified KYC user
    const creditSpy = vi.spyOn(hepaidProvider, 'creditWallet').mockResolvedValue({
      providerTxId: `hp_cred_${runId}`,
      reference: `ps_payin_${runId}`,
    });
    transferSpy.mockResolvedValue({
      providerTransferId: `hp_tr_adm_${runId}`,
      reference: 'ok',
      status: 'SUCCEEDED',
      amountMinor: 5_000_000n,
      feeMinor: 0n,
      failureReason: null,
    });

    const admRes = await adminPayinPost(
      csrfReq('/api/admin/payin', 'POST', { targetUserId: userId, amountNaira: '100000', reference: `ps_payin_${runId}` }, adminCookie),
    );
    expect(admRes.status).toBe(201);
    const admJson = (await admRes.json()) as { data: { reference: string; salaryCreditId: string } };
    expect(admJson.data.reference).toBe(`ps_payin_${runId}`);
    expect(admJson.data.salaryCreditId).toBeTruthy();

    const admList = await adminPayinGet();
    expect(admList.status).toBe(200);
    const admListJson = (await admList.json()) as { data: { eligibleUsers: unknown[]; runs: unknown[] } };
    expect(admListJson.data.eligibleUsers.length).toBeGreaterThanOrEqual(1);
    expect(admListJson.data.runs.length).toBeGreaterThanOrEqual(1);

    // Reconcile uncertain transfer returning 404 (not created at provider) -> released cleanly
    const getTrSpy = vi.spyOn(hepaidProvider, 'getTransfer').mockRejectedValue(new HePaidError('not_found', 'Not found', 404));
    const getWalSpy = vi.spyOn(hepaidProvider, 'getWallet').mockResolvedValue({
      providerWalletId: `hp_wal_${runId}`,
      reference: `ps_w_${userId.replace(/-/g, '')}`,
      status: 'ACTIVE',
      availableMinor: 0n,
      inTransitMinor: 0n,
      accounts: [],
    });
    // Backdate uncertain transfer > 2 minutes so reconciliation picks it up
    await withAdminTx((tx) =>
      tx
        .update(transfers)
        .set({ createdAt: new Date(Date.now() - 180_000) })
        .where(eq(transfers.status, 'UNCERTAIN')),
    );
    const rec = await runReconciliation();
    expect(rec.checkedTransfers).toBeGreaterThanOrEqual(1);

    transferSpy.mockRestore();
    creditSpy.mockRestore();
    getTrSpy.mockRestore();
    getWalSpy.mockRestore();
  }, 120_000);
});
