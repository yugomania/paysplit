import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { eq } from 'drizzle-orm';
import {
  beneficiaries,
  db,
  emailOutbox,
  goalWallets,
  kycProfiles,
  salaryAccounts,
  transfers,
  users,
  withAdminTx,
} from '@/server/db';
import { hashPassword } from '@/server/crypto';
import { enqueueOptionalEmail } from '@/server/providers/email';
import { escapeCsvCell } from '@/server/reporting-service';
import { confirmSalaryCredit } from '@/server/split-service';
import { hepaidProvider } from '@/server/providers/hepaid';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as dashboardGet } from '@/app/api/dashboard/route';
import { GET as transactionsGet } from '@/app/api/transactions/route';
import { GET as transactionDetailGet } from '@/app/api/transactions/[id]/route';
import { GET as receiptGet } from '@/app/api/transactions/[id]/receipt/route';
import { GET as statementsGet } from '@/app/api/statements/route';
import { GET as notificationsGet, PATCH as notificationsPatch } from '@/app/api/notifications/route';
import { GET as notifPrefsGet, PATCH as notifPrefsPatch } from '@/app/api/me/notifications/route';
import { PATCH as profilePatch } from '@/app/api/me/profile/route';
import { POST as walletsPost } from '@/app/api/wallets/route';
import { POST as moveToSalaryPost } from '@/app/api/wallets/[id]/move-to-salary/route';
import { GET as adminOverviewGet } from '@/app/api/admin/overview/route';
import { GET as adminUsersGet } from '@/app/api/admin/users/route';
import { GET as adminUserDetailGet } from '@/app/api/admin/users/[id]/route';
import { GET as adminTxnsGet } from '@/app/api/admin/transactions/route';
import { GET as adminTxnDetailGet } from '@/app/api/admin/transactions/[id]/route';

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
const userEmail = `ps06.user.${runId}@example.com`;
const otherEmail = `ps06.other.${runId}@example.com`;
const unverifiedEmail = `ps06.unver.${runId}@example.com`;
const adminEmail = `ps06.admin.${runId}@example.com`;
const password = 'StrongPassword!1234';

let userId = '';
let otherUserId = '';
let unverifiedUserId = '';
let adminUserId = '';
let userCookie = '';
let otherCookie = '';
let adminCookie = '';
let salaryCreditId = '';
let walletId = '';
let pendingTransferId = '';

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

describe.skipIf(!HAS_DB)('Prompt 06: Reporting, Statements, Receipts, Notifications & Admin Backend', () => {
  beforeAll(async () => {
    const pwHash = await hashPassword(password);
    const created = await withAdminTx(async (tx) => {
      const [u1] = await tx
        .insert(users)
        .values({
          role: 'USER',
          email: userEmail,
          passwordHash: pwHash,
          firstName: 'Chidi',
          lastName: 'Eze',
          country: 'NG',
          phone: '+2348011112222',
          emailVerifiedAt: new Date(),
        })
        .returning();
      const [u2] = await tx
        .insert(users)
        .values({
          role: 'USER',
          email: otherEmail,
          passwordHash: pwHash,
          firstName: 'Kemi',
          lastName: 'Ade',
          emailVerifiedAt: new Date(),
        })
        .returning();
      const [u3] = await tx
        .insert(users)
        .values({
          role: 'USER',
          email: unverifiedEmail,
          passwordHash: pwHash,
          firstName: 'Unver',
          lastName: 'User',
          emailVerifiedAt: null,
        })
        .returning();
      const [adm] = await tx
        .insert(users)
        .values({
          role: 'ADMIN',
          email: adminEmail,
          passwordHash: pwHash,
          firstName: 'Ops',
          lastName: 'Admin',
          emailVerifiedAt: new Date(),
        })
        .returning();

      await tx.insert(kycProfiles).values([
        { userId: u1!.id, region: 'NG', provider: 'demo', status: 'APPROVED', idType: 'BVN', maskedId: '*******2222', livenessPassed: 1 },
        { userId: u2!.id, region: 'NG', provider: 'demo', status: 'NOT_STARTED', livenessPassed: 0 },
        { userId: u3!.id, region: 'NG', provider: 'demo', status: 'NOT_STARTED', livenessPassed: 0 },
      ]);
      await tx.insert(salaryAccounts).values({
        userId: u1!.id,
        providerWalletRef: `ps_w_${u1!.id.replace(/-/g, '')}`,
        providerWalletId: `hp_wal_${runId}`,
        status: 'ACTIVE',
        expectedDayOfMonth: 25,
        accounts: [{ bankCode: '035', bankName: 'Wema bank', accountNumber: '0012345678', accountName: 'Chidi Eze' }],
      });

      const [ben] = await tx
        .insert(beneficiaries)
        .values({
          userId: u1!.id,
          name: 'Landlord',
          category: 'Rent',
          bankCode: '058',
          bankName: 'GTBank',
          accountNumberEnc: 'enc_placeholder',
          accountLast4: '9988',
          accountName: 'John Landlord',
        })
        .returning();

      return { u1: u1!.id, u2: u2!.id, u3: u3!.id, adm: adm!.id, benId: ben!.id };
    });

    userId = created.u1;
    otherUserId = created.u2;
    unverifiedUserId = created.u3;
    adminUserId = created.adm;

    userCookie = await loginAs(userEmail);
    otherCookie = await loginAs(otherEmail);
    adminCookie = await loginAs(adminEmail);

    // Create a wallet + active rule (Fixed 40,000 NGN) and confirm 200,000 NGN salary
    useSession(userCookie);
    const wRes = await walletsPost(
      csrfReq(
        '/api/wallets',
        'POST',
        {
          name: 'Target Rent',
          category: 'Rent',
          targetNaira: '100000',
          rule: { name: 'Rent 40k', method: 'FIXED', allocationValue: '40000', priority: 1, activate: true },
        },
        userCookie,
      ),
    );
    expect(wRes.status).toBe(201);
    walletId = ((await wRes.json()) as { data: { id: string } }).data.id;

    const sal = await confirmSalaryCredit({
      userId,
      providerEventId: `evt_06_${runId}`,
      providerTxRef: `tx_06_${runId}`,
      amountMinor: 20_000_000n, // 200,000 NGN
      feeMinor: 0n,
    });
    salaryCreditId = sal.creditId;

    // Move 10,000 NGN from wallet back to salary (must NOT double-count as salaryReceived!)
    const mv = await moveToSalaryPost(
      csrfReq(`/api/wallets/${walletId}/move-to-salary`, 'POST', { amountNaira: '10000', idempotencyKey: `mv06_${runId}` }, userCookie),
      { params: Promise.resolve({ id: walletId }) },
    );
    expect(mv.status).toBe(200);

    // Insert a PENDING transfer record to verify receipt rejection & statement distinction
    const [pendingTr] = await withAdminTx((tx) =>
      tx
        .insert(transfers)
        .values({
          userId,
          beneficiaryId: created.benId,
          reference: `ps_pend_${runId}`,
          amountMinor: 500_000n,
          feeMinor: 0n,
          currency: 'NGN',
          status: 'PENDING',
        })
        .returning({ id: transfers.id }),
    );
    pendingTransferId = pendingTr!.id;
  }, 180_000);

  afterAll(async () => {
    await withAdminTx((tx) => tx.delete(emailOutbox).where(eq(emailOutbox.toEmail, userEmail))).catch(() => {});
    await db.$client.end();
  });

  it('prevents CSV formula injection across dangerous prefixes', () => {
    expect(escapeCsvCell('=SUM(A1)')).toBe('"\'=SUM(A1)"');
    expect(escapeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(escapeCsvCell('-cmd')).toBe('"\'-cmd"');
    expect(escapeCsvCell('@SUM(1,2)')).toBe('"\'@SUM(1,2)"');
    expect(escapeCsvCell('  =1+1')).toBe('"\'  =1+1"');
    expect(escapeCsvCell('Normal "Text"')).toBe('"Normal ""Text"""');
  });

  it('computes accurate dashboard balances without double-counting internal allocations', async () => {
    useSession(userCookie);
    const res = await dashboardGet(csrfReq('/api/dashboard', 'GET', undefined, userCookie));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: {
        balances: { salaryAvailableMinor: string; totalWalletsMinor: string };
        periodMetrics: { salaryReceivedMinor: string; totalAllocatedMinor: string };
        runNowEligible: boolean;
      };
    };
    // 200k received, 40k allocated to wallet, 10k moved back -> salary 170k, wallet 30k
    expect(json.data.periodMetrics.salaryReceivedMinor).toBe('20000000');
    expect(json.data.periodMetrics.totalAllocatedMinor).toBe('4000000');
    expect(json.data.balances.salaryAvailableMinor).toBe('17000000');
    expect(json.data.balances.totalWalletsMinor).toBe('3000000');
    expect(json.data.runNowEligible).toBe(true);
  });

  it('supports transaction filtering, pagination, ownership, and PDF receipt eligibility', async () => {
    useSession(userCookie);
    const listRes = await transactionsGet(csrfReq(`/api/transactions?walletId=${walletId}&page=1&limit=10`, 'GET', undefined, userCookie));
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { data: { items: Array<{ id: string; type: string }> } };
    expect(listJson.data.items.length).toBeGreaterThanOrEqual(2);

    // Eligible SUCCEEDED transaction -> PDF receipt
    const okReceipt = await receiptGet(csrfReq(`/api/transactions/${salaryCreditId}/receipt`, 'GET', undefined, userCookie), {
      params: Promise.resolve({ id: salaryCreditId }),
    });
    expect(okReceipt.status).toBe(200);
    expect(okReceipt.headers.get('content-type')).toBe('application/pdf');
    const buf = Buffer.from(await okReceipt.arrayBuffer());
    expect(buf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // Non-SUCCEEDED (PENDING) transaction -> 409 receipt unavailable
    const badReceipt = await receiptGet(csrfReq(`/api/transactions/${pendingTransferId}/receipt`, 'GET', undefined, userCookie), {
      params: Promise.resolve({ id: pendingTransferId }),
    });
    expect(badReceipt.status).toBe(409);

    // Cross-tenant access -> 404
    useSession(otherCookie);
    const crossTx = await transactionDetailGet(csrfReq(`/api/transactions/${salaryCreditId}`, 'GET', undefined, otherCookie), {
      params: Promise.resolve({ id: salaryCreditId }),
    });
    expect(crossTx.status).toBe(404);
    const crossPdf = await receiptGet(csrfReq(`/api/transactions/${salaryCreditId}/receipt`, 'GET', undefined, otherCookie), {
      params: Promise.resolve({ id: salaryCreditId }),
    });
    expect(crossPdf.status).toBe(404);
  });

  it('generates reconciled JSON, CSV, and PDF account statements', async () => {
    useSession(userCookie);
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 60_000).toISOString();

    const jsonRes = await statementsGet(csrfReq(`/api/statements?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&format=json`, 'GET', undefined, userCookie));
    expect(jsonRes.status).toBe(200);
    const stmt = (await jsonRes.json()) as {
      data: {
        openingBalanceMinor: string;
        totalCreditsMinor: string;
        totalDebitsMinor: string;
        closingBalanceMinor: string;
        pendingOrFailedTransfers: Array<{ status: string }>;
      };
    };
    const open = BigInt(stmt.data.openingBalanceMinor);
    const cred = BigInt(stmt.data.totalCreditsMinor);
    const deb = BigInt(stmt.data.totalDebitsMinor);
    const close = BigInt(stmt.data.closingBalanceMinor);
    expect(open + cred - deb).toBe(close);
    expect(close).toBe(20_000_000n);
    expect(stmt.data.pendingOrFailedTransfers.some((p) => p.status === 'PENDING')).toBe(true);

    const csvRes = await statementsGet(csrfReq(`/api/statements?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&format=csv`, 'GET', undefined, userCookie));
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await csvRes.text();
    expect(csvText).toContain('OPENING_BALANCE');
    expect(csvText).toContain('CLOSING_BALANCE');

    const pdfRes = await statementsGet(csrfReq(`/api/statements?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&format=pdf`, 'GET', undefined, userCookie));
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toBe('application/pdf');
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('handles in-app notifications mark-read and optional email preferences', async () => {
    useSession(userCookie);
    const nList = await notificationsGet();
    expect(nList.status).toBe(200);
    const nJson = (await nList.json()) as { data: { unreadCount: number; items: unknown[] } };
    expect(nJson.data.unreadCount).toBeGreaterThanOrEqual(1);

    const markAll = await notificationsPatch(csrfReq('/api/notifications', 'PATCH', { markAllRead: true }, userCookie));
    expect(markAll.status).toBe(200);

    const nAfter = await notificationsGet();
    const nAfterJson = (await nAfter.json()) as { data: { unreadCount: number } };
    expect(nAfterJson.data.unreadCount).toBe(0);

    // Disable optional DISBURSEMENT_RECEIPT email
    const prefUpd = await notifPrefsPatch(csrfReq('/api/me/notifications', 'PATCH', { disbursementReceipt: false }, userCookie));
    expect(prefUpd.status).toBe(200);
    const prefGet = await notifPrefsGet();
    const prefJson = (await prefGet.json()) as { data: { disbursementReceipt: boolean } };
    expect(prefJson.data.disbursementReceipt).toBe(false);

    const sentOptional = await enqueueOptionalEmail(userId, {
      dedupeKey: `opt_skip_${runId}`,
      toEmail: userEmail,
      template: 'DISBURSEMENT_RECEIPT',
      subject: 'Should be skipped',
      html: '<p>skip</p>',
      text: 'skip',
    });
    expect(sentOptional).toBe(false);
  });

  it('enforces admin authorization, user search, transaction inspection, masking, and admin profile updates', async () => {
    // Customer denied on admin endpoints
    useSession(userCookie);
    expect((await adminOverviewGet()).status).toBe(403);
    expect((await adminUsersGet(csrfReq('/api/admin/users', 'GET', undefined, userCookie))).status).toBe(403);
    expect((await adminTxnsGet(csrfReq('/api/admin/transactions', 'GET', undefined, userCookie))).status).toBe(403);

    // Admin access succeeds
    useSession(adminCookie);
    const ov = await adminOverviewGet();
    expect(ov.status).toBe(200);
    const ovJson = (await ov.json()) as { data: { totalUsers: number; totalConfirmedSalaryMinor: string } };
    expect(ovJson.data.totalUsers).toBeGreaterThanOrEqual(2);
    expect(BigInt(ovJson.data.totalConfirmedSalaryMinor)).toBeGreaterThanOrEqual(20_000_000n);

    const uSearch = await adminUsersGet(csrfReq(`/api/admin/users?q=${encodeURIComponent(userEmail)}`, 'GET', undefined, adminCookie));
    expect(uSearch.status).toBe(200);
    const uJson = (await uSearch.json()) as {
      data: { items: Array<{ id: string; payinEligible: boolean; phone: string }> };
    };
    expect(uJson.data.items.length).toBe(1);
    expect(uJson.data.items[0]!.payinEligible).toBe(true);
    expect(uJson.data.items[0]!.phone).toBe('***2222');

    const uDetail = await adminUserDetailGet(csrfReq(`/api/admin/users/${unverifiedUserId}`, 'GET', undefined, adminCookie), {
      params: Promise.resolve({ id: unverifiedUserId }),
    });
    expect(uDetail.status).toBe(200);
    const udJson = (await uDetail.json()) as { data: { payinEligible: boolean; ineligibilityReason: string } };
    expect(udJson.data.payinEligible).toBe(false);
    expect(udJson.data.ineligibilityReason).toBe('Email not verified');

    const txList = await adminTxnsGet(csrfReq(`/api/admin/transactions?q=${encodeURIComponent(userEmail)}`, 'GET', undefined, adminCookie));
    expect(txList.status).toBe(200);
    const txDetail = await adminTxnDetailGet(csrfReq(`/api/admin/transactions/${salaryCreditId}`, 'GET', undefined, adminCookie), {
      params: Promise.resolve({ id: salaryCreditId }),
    });
    expect(txDetail.status).toBe(200);
    const tdJson = (await txDetail.json()) as { data: { items: Array<{ actualMinor: string }> } };
    expect(tdJson.data.items.length).toBe(1);

    // Admin profile update (FR-33)
    const profRes = await profilePatch(
      csrfReq('/api/me/profile', 'PATCH', { firstName: 'OpsUpdated', lastName: 'Admin', phone: '08099998888' }, adminCookie),
    );
    expect(profRes.status).toBe(200);
    const profJson = (await profRes.json()) as { data: { firstName: string; phone: string } };
    expect(profJson.data.firstName).toBe('OpsUpdated');
    expect(profJson.data.phone).toBe('+2348099998888');
  });
});
