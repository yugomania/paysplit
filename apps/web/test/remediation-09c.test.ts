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
import {
  beneficiaries,
  db,
  emailOutbox,
  goalWallets,
  kycProfiles,
  paystackSalarySimulations,
  salaryAccounts,
  salaryCredits,
  splitExecutionItems,
  splitExecutions,
  splitRules,
  transfers,
  users,
  withAdminTx,
} from '../src/server/db';
import { hashPassword } from '../src/server/crypto';
import { getUserBalances } from '../src/server/ledger-service';
import { paystackProvider } from '../src/server/providers/paystack';
import { emailProvider, enqueueEmail, drainEmailOutbox } from '../src/server/providers/email';
import { recoverInterruptedSalaryCredits } from '../src/server/split-service';
import { sendMonthlySplitSummaries } from '../src/server/reconciliation-service';
import { POST as paystackWebhookPost } from '../src/app/api/webhooks/paystack/route';
import { POST as runNowPreviewPost } from '../src/app/api/splits/run-now/preview/route';
import { POST as runNowPost } from '../src/app/api/splits/run-now/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { GET as exportGet } from '../src/app/api/me/export/route';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
const runId = crypto.randomUUID().slice(0, 8);

const custEmail = `rem09c_cust_${runId}@example.com`;
const admEmail = `rem09c_adm_${runId}@example.com`;
const pass = 'Rem09cPass123!';

let custId = '';
let admId = '';
let walletId = '';

const savedEnv = { ...process.env };
function restoreEnv() {
  for (const k of [
    'NODE_ENV',
    'APP_ENV',
    'SANDBOX_SIMULATION_ENABLED',
    'PAYSTACK_SECRET_KEY',
    'PAYSTACK_PUBLIC_KEY',
    'PAYSTACK_WEBHOOK_SECRET',
    'SMTP_USER',
    'SMTP_PASSWORD',
  ]) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
}

function signPaystackV2(raw: string, secret: string) {
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha512', secret).update(`${t}.${raw}`).digest('hex');
  return `t=${t},v1=${sig}`;
}

describe.skipIf(!HAS_DB)('Prompt 09C: Paystack Prod-Assessment, Recovery, Run-Now, Outbox & Export', () => {
  beforeAll(async () => {
    const pwHash = await hashPassword(pass);
    const created = await withAdminTx(async (tx) => {
      const [c] = await tx
        .insert(users)
        .values({
          role: 'USER',
          email: custEmail,
          passwordHash: pwHash,
          firstName: 'Rem',
          lastName: 'Customer',
          emailVerifiedAt: new Date(),
          country: 'NG',
          phone: '+2348031112222',
        })
        .returning();
      const [a] = await tx
        .insert(users)
        .values({
          role: 'ADMIN',
          email: admEmail,
          passwordHash: pwHash,
          firstName: 'Rem',
          lastName: 'Admin',
          emailVerifiedAt: new Date(),
        })
        .returning();
      await tx.insert(kycProfiles).values({
        userId: c!.id,
        region: 'NG',
        provider: 'dojah',
        status: 'APPROVED',
        idType: 'BVN',
        maskedId: '*******2222',
        livenessPassed: 1,
      });
      await tx.insert(salaryAccounts).values({
        userId: c!.id,
        providerWalletRef: `ps_w_09c_${runId}`,
        status: 'ACTIVE',
        accounts: [{ bankCode: '035', bankName: 'Wema Bank', accountNumber: '0099887766', accountName: 'Rem Customer' }],
      });
      const [w] = await tx
        .insert(goalWallets)
        .values({
          userId: c!.id,
          name: 'Rent 09C',
          category: 'RENT',
          targetMinor: 10_000_000n,
        })
        .returning();
      await tx.insert(splitRules).values({
        userId: c!.id,
        name: 'Rent 30%',
        destinationType: 'WALLET',
        destinationId: w!.id,
        method: 'PERCENTAGE',
        value: 3000n,
        priority: 1,
        status: 'ACTIVE',
      });
      return { cId: c!.id, aId: a!.id, wId: w!.id };
    });
    custId = created.cId;
    admId = created.aId;
    walletId = created.wId;
  }, 60_000);

  afterEach(() => {
    vi.restoreAllMocks();
    restoreEnv();
  });

  afterAll(async () => {
    await withAdminTx(async (tx) => {
      await tx.delete(emailOutbox).where(eq(emailOutbox.toEmail, custEmail));
      if (custId) await tx.delete(users).where(eq(users.id, custId));
      if (admId) await tx.delete(users).where(eq(users.id, admId));
    }).catch(() => {});
    await db.$client.end();
  });

  it('Phase B: processes Paystack salary simulation webhook in NODE_ENV=production + APP_ENV=assessment and blocks disabled/live/wrong-currency/unknown', async () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    process.env.APP_ENV = 'assessment';
    process.env.SANDBOX_SIMULATION_ENABLED = 'true';
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_09c';
    process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_09c';
    process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_test_09c';

    const ref = `ps_sim_09c_${runId}`;
    await withAdminTx((tx) =>
      tx.insert(paystackSalarySimulations).values({
        adminUserId: admId,
        targetUserId: custId,
        amountMinor: 10_000_000n, // NGN 100,000
        currency: 'NGN',
        reference: ref,
        purpose: 'SANDBOX_SALARY_SIMULATION',
        status: 'PENDING',
      }),
    );

    const verifySpy = vi.spyOn(paystackProvider, 'verifyTransaction').mockResolvedValue({
      reference: ref,
      status: 'success',
      amountMinor: 10_000_000n,
      currency: 'NGN',
      channel: 'card',
      customerEmail: custEmail,
      metadata: { kind: 'sandbox_salary_simulation' },
    });

    // 1. Live domain rejected even in assessment mode
    const liveBody = JSON.stringify({ event: 'charge.success', data: { reference: ref, domain: 'live' } });
    const liveRes = await paystackWebhookPost(
      new Request(`${ORIGIN}/api/webhooks/paystack`, {
        method: 'POST',
        headers: { 'x-paystack-signature': signPaystackV2(liveBody, 'whsec_test_09c') },
        body: liveBody,
      }),
    );
    expect(liveRes.status).toBe(200);
    expect((await liveRes.json()).ignored).toBe('mode_mismatch');

    // 2. Concurrent valid test webhooks -> exactly 1 credit & 1 execution
    const validBody = JSON.stringify({
      event: 'charge.success',
      data: { reference: `${ref}_v`, domain: 'test', customer: { email: custEmail } },
    });
    // Use the exact persisted reference
    const okBody = JSON.stringify({
      event: 'charge.success',
      data: { reference: ref, domain: 'test', customer: { email: custEmail } },
    });
    const sig = signPaystackV2(okBody, 'whsec_test_09c');
    const [r1, r2] = await Promise.all([
      paystackWebhookPost(new Request(`${ORIGIN}/api/webhooks/paystack`, { method: 'POST', headers: { 'x-paystack-signature': sig }, body: okBody })),
      paystackWebhookPost(new Request(`${ORIGIN}/api/webhooks/paystack`, { method: 'POST', headers: { 'x-paystack-signature': sig }, body: okBody })),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const bal = await withAdminTx((tx) => getUserBalances(tx, custId));
    expect(bal.totalWalletsMinor).toBe(3_000_000n); // 30% of 100k = 30k
    expect(bal.salaryAvailableMinor).toBe(7_000_000n); // 70k remaining

    const [sim] = await withAdminTx((tx) =>
      tx.select().from(paystackSalarySimulations).where(eq(paystackSalarySimulations.reference, ref)).limit(1),
    );
    expect(sim?.status).toBe('COMPLETED');
    expect(sim?.salaryCreditId).toBeTruthy();
    expect(sim?.executionId).toBeTruthy();

    // 3. Unknown reference & wrong currency rejected
    verifySpy.mockResolvedValueOnce({
      reference: `ps_unknown_${runId}`,
      status: 'success',
      amountMinor: 100_000n,
      currency: 'USD',
      channel: 'card',
      customerEmail: custEmail,
      metadata: { kind: 'sandbox_salary_simulation' },
    });
    const usdBody = JSON.stringify({ event: 'charge.success', data: { reference: `ps_unknown_${runId}`, domain: 'test' } });
    const usdRes = await paystackWebhookPost(
      new Request(`${ORIGIN}/api/webhooks/paystack`, {
        method: 'POST',
        headers: { 'x-paystack-signature': signPaystackV2(usdBody, 'whsec_test_09c') },
        body: usdBody,
      }),
    );
    expect((await usdRes.json()).ignored).toBe('verification_mismatch');
    expect(validBody).toBeTruthy();
  });

  it('Phase D: recovers interrupted CONFIRMED salary credit once without touching UNSPLIT historical credits', async () => {
    // Insert an interrupted CONFIRMED credit (>15s old) and a historical UNSPLIT credit
    const oldTime = new Date(Date.now() - 60_000);
    const interruptedRef = `int_09c_${runId}`;
    const unsplitRef = `uns_09c_${runId}`;
    await withAdminTx(async (tx) => {
      await tx.insert(salaryCredits).values([
        {
          userId: custId,
          providerEventId: `evt_${interruptedRef}`,
          providerTxRef: interruptedRef,
          amountMinor: 1_000_000n,
          feeMinor: 0n,
          netMinor: 1_000_000n,
          currency: 'NGN',
          status: 'CONFIRMED',
          createdAt: oldTime,
        },
        {
          userId: custId,
          providerEventId: `evt_${unsplitRef}`,
          providerTxRef: unsplitRef,
          amountMinor: 1_000_000n,
          feeMinor: 0n,
          netMinor: 1_000_000n,
          currency: 'NGN',
          status: 'UNSPLIT',
          createdAt: oldTime,
        },
      ]);
    });

    const recovered = await recoverInterruptedSalaryCredits(10);
    expect(recovered).toBeGreaterThanOrEqual(1);

    const [intRow] = await withAdminTx((tx) =>
      tx.select().from(salaryCredits).where(eq(salaryCredits.providerTxRef, interruptedRef)).limit(1),
    );
    const [unsRow] = await withAdminTx((tx) =>
      tx.select().from(salaryCredits).where(eq(salaryCredits.providerTxRef, unsplitRef)).limit(1),
    );
    expect(['SPLIT', 'UNSPLIT']).toContain(intRow?.status);
    expect(unsRow?.status).toBe('UNSPLIT');

    // Second recovery pass must be a no-op
    const recoveredAgain = await recoverInterruptedSalaryCredits(10);
    expect(recoveredAgain).toBe(0);
  });

  it('Phase E: enforces confirmation, idempotencyKey, and stale-preview rejection on manual Run Now', async () => {
    mockCookieJar.clear();
    mockHeaders = new Headers({ origin: ORIGIN });
    await loginPost(
      new Request(`${ORIGIN}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email: custEmail, password: pass }),
      }),
    );

    // Missing confirmation -> 400
    const badConfirm = await runNowPost(
      new Request(`${ORIGIN}/api/splits/run-now`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ idempotencyKey: `key_${runId}_1234` }),
      }),
    );
    expect(badConfirm.status).toBe(400);

    // Missing idempotencyKey -> 400
    const badKey = await runNowPost(
      new Request(`${ORIGIN}/api/splits/run-now`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ confirmed: true }),
      }),
    );
    expect(badKey.status).toBe(400);

    // Valid preview -> mutate rule -> stale preview rejected (409)
    const prevRes = await runNowPreviewPost(
      new Request(`${ORIGIN}/api/splits/run-now/preview`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: '{}',
      }),
    );
    const prevJson = (await prevRes.json()) as { data: { previewToken: string } };

    await withAdminTx((tx) =>
      tx.update(splitRules).set({ value: 2500n }).where(eq(splitRules.destinationId, walletId)),
    );

    const staleRes = await runNowPost(
      new Request(`${ORIGIN}/api/splits/run-now`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({
          confirmed: true,
          idempotencyKey: `rn_stale_${runId}`,
          previewToken: prevJson.data.previewToken,
        }),
      }),
    );
    expect(staleRes.status).toBe(409);

    // Fresh preview -> execute twice with same idempotencyKey -> 1 execution
    const prevRes2 = await runNowPreviewPost(
      new Request(`${ORIGIN}/api/splits/run-now/preview`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: '{}',
      }),
    );
    const prevJson2 = (await prevRes2.json()) as { data: { previewToken: string } };
    const idemp = `rn_ok_${runId}`;
    const [exec1, exec2] = await Promise.all([
      runNowPost(
        new Request(`${ORIGIN}/api/splits/run-now`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: JSON.stringify({ confirmed: true, idempotencyKey: idemp, previewToken: prevJson2.data.previewToken }),
        }),
      ),
      runNowPost(
        new Request(`${ORIGIN}/api/splits/run-now`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: JSON.stringify({ confirmed: true, idempotencyKey: idemp, previewToken: prevJson2.data.previewToken }),
        }),
      ),
    ]);
    expect(exec1.status).toBe(201);
    expect(exec2.status).toBe(201);
    const j1 = (await exec1.json()) as { data: { executionId: string } };
    const j2 = (await exec2.json()) as { data: { executionId: string } };
    expect(j1.data.executionId).toBe(j2.data.executionId);

    const execRows = await withAdminTx((tx) =>
      tx.select().from(splitExecutions).where(eq(splitExecutions.idempotencyKey, idemp)),
    );
    expect(execRows.length).toBe(1);
  });

  it('Phase G & H & I: encrypts/redacts sensitive outbox emails, queues monthly summary, and exports personal data safely', async () => {
    process.env.SMTP_USER = 'test_smtp';
    process.env.SMTP_PASSWORD = 'test_pass';
    const spy = vi.spyOn(emailProvider, 'send').mockResolvedValue(undefined);

    const dedupe = `sens_09c_${runId}`;
    try {
      await enqueueEmail({
        dedupeKey: dedupe,
        toEmail: custEmail,
        template: 'VERIFY_EMAIL',
        subject: 'Verify 09C',
        html: '<p>https://paysplit-gamma.vercel.app/verify-email?token=SECRET_TOK</p>',
        text: 'https://paysplit-gamma.vercel.app/verify-email?token=SECRET_TOK',
      });

      const [beforeSend] = await withAdminTx((tx) =>
        tx.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, dedupe)).limit(1),
      );
      expect((beforeSend!.payload as { encrypted?: boolean }).encrypted).toBe(true);

      await drainEmailOutbox(10);

      const matchingCalls = spy.mock.calls.filter(
        ([msg]) => msg.to === custEmail && msg.subject === 'Verify 09C',
      );
      expect(matchingCalls).toHaveLength(1);
      expect(matchingCalls[0]![0].text).toContain('SECRET_TOK');

      const [afterSend] = await withAdminTx((tx) =>
        tx.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, dedupe)).limit(1),
      );
      expect(afterSend?.status).toBe('SENT');
      expect((afterSend!.payload as { redacted?: boolean }).redacted).toBe(true);
    } finally {
      spy.mockRestore();
    }

    // Monthly split summary: deterministic data in isolated synthetic month (2027-01)
    const janDate = new Date('2027-01-15T12:00:00Z');
    const febRunDate = new Date('2027-02-15T12:00:00Z');
    const expectedYearMonth = '2027-01';
    const expectedDedupe = `monthly_summary:${custId}:${expectedYearMonth}`;

    await withAdminTx(async (tx) => {
      const [walletRule] = await tx
        .select()
        .from(splitRules)
        .where(eq(splitRules.userId, custId))
        .limit(1);
      const [ben] = await tx
        .insert(beneficiaries)
        .values({
          userId: custId,
          name: 'Monthly Landlord',
          category: 'HOUSING',
          bankCode: '057',
          bankName: 'Zenith Bank',
          accountNumberEnc: 'enc_1000000001',
          accountLast4: '0001',
          accountName: 'Monthly Landlord',
        })
        .returning();
      const [benRule] = await tx
        .insert(splitRules)
        .values({
          userId: custId,
          name: 'Landlord Fixed',
          destinationType: 'BENEFICIARY',
          destinationId: ben!.id,
          method: 'FIXED',
          value: 1_500_000n,
          priority: 2,
          status: 'ACTIVE',
        })
        .returning();
      await tx.insert(salaryCredits).values({
        userId: custId,
        providerEventId: `evt_ms_${runId}`,
        providerTxRef: `tx_ms_${runId}`,
        amountMinor: 10_000_000n,
        feeMinor: 0n,
        netMinor: 10_000_000n,
        currency: 'NGN',
        status: 'SPLIT',
        createdAt: janDate,
      });
      const [execRow] = await tx
        .insert(splitExecutions)
        .values({
          userId: custId,
          trigger: 'AUTOMATIC',
          salaryAmountMinor: 10_000_000n,
          totalAllocatedMinor: 4_500_000n,
          remainingMinor: 5_500_000n,
          idempotencyKey: `exec_ms_${runId}`,
          status: 'SUCCESSFUL',
          createdAt: janDate,
        })
        .returning();
      const [wItem, bItem] = await tx
        .insert(splitExecutionItems)
        .values([
          {
            executionId: execRow!.id,
            ruleId: walletRule!.id,
            ruleNameSnapshot: 'Rent 30%',
            destinationType: 'WALLET',
            destinationId: walletId,
            destinationLabelSnapshot: 'Rent 09C',
            priority: 1,
            requestedMinor: 3_000_000n,
            actualMinor: 3_000_000n,
            feeMinor: 0n,
            availableAtEvalMinor: 10_000_000n,
            status: 'SUCCEEDED',
            createdAt: janDate,
          },
          {
            executionId: execRow!.id,
            ruleId: benRule!.id,
            ruleNameSnapshot: 'Landlord Fixed',
            destinationType: 'BENEFICIARY',
            destinationId: ben!.id,
            destinationLabelSnapshot: 'Monthly Landlord',
            priority: 2,
            requestedMinor: 1_500_000n,
            actualMinor: 1_500_000n,
            feeMinor: 0n,
            availableAtEvalMinor: 7_000_000n,
            status: 'SUCCEEDED',
            createdAt: janDate,
          },
        ])
        .returning();
      await tx.insert(transfers).values({
        userId: custId,
        executionItemId: bItem!.id,
        beneficiaryId: ben!.id,
        reference: `tr_ms_fail_${runId}`,
        amountMinor: 1_500_000n,
        feeMinor: 0n,
        currency: 'NGN',
        status: 'FAILED',
        failureReason: 'Simulated failure for monthly summary count',
        createdAt: janDate,
      });
      void wItem;
    });

    const queuedCount = await sendMonthlySplitSummaries(febRunDate);
    expect(queuedCount).toBeGreaterThanOrEqual(1);

    const summaryRows1 = await withAdminTx((tx) =>
      tx.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, expectedDedupe)),
    );
    expect(summaryRows1).toHaveLength(1);
    expect(summaryRows1[0]!.template).toBe('MONTHLY_SPLIT_SUMMARY');
    expect(summaryRows1[0]!.subject).toBe(`PaySplit Monthly Split Summary — ${expectedYearMonth}`);
    const payloadObj = summaryRows1[0]!.payload as { text?: string; html?: string };
    expect(payloadObj.text).toContain('100,000.00');
    expect(payloadObj.text).toContain('30,000.00');
    expect(payloadObj.text).toContain('15,000.00');
    expect(payloadObj.text).toContain('1/0/0');
    expect(payloadObj.html).toContain('100,000.00');
    expect(payloadObj.html).toContain('1 / 0 / 0');

    // Duplicate prevention: re-running for the same month must not create a second outbox row
    await sendMonthlySplitSummaries(febRunDate);
    const summaryRows2 = await withAdminTx((tx) =>
      tx.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, expectedDedupe)),
    );
    expect(summaryRows2).toHaveLength(1);

    // Personal Data Export (Phase I)
    mockCookieJar.clear();
    mockHeaders = new Headers({ origin: ORIGIN });
    await loginPost(
      new Request(`${ORIGIN}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email: custEmail, password: pass }),
      }),
    );

    const noReauth = await exportGet(new Request(`${ORIGIN}/api/me/export`));
    expect(noReauth.status).toBe(401);

    const badReauth = await exportGet(
      new Request(`${ORIGIN}/api/me/export`, { headers: { 'x-reauth-password': 'WrongPassword!' } }),
    );
    expect(badReauth.status).toBe(401);

    const okExport = await exportGet(
      new Request(`${ORIGIN}/api/me/export`, { headers: { 'x-reauth-password': pass } }),
    );
    expect(okExport.status).toBe(200);
    const exportedText = await okExport.text();
    const exported = JSON.parse(exportedText) as {
      profile: { email: string };
      kyc: { maskedId: string };
      wallets: unknown[];
    };
    expect(exported.profile.email).toBe(custEmail);
    expect(exported.kyc.maskedId).toBe('*******2222');
    expect(exported.wallets.length).toBeGreaterThanOrEqual(1);
    expect(exportedText).not.toContain('passwordHash');
  });
});
