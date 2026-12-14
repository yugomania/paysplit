import { POST as recoverSalary } from '@/app/api/admin/salary-simulation/verify/route';
import * as auth from '@/server/auth';
import { POST as simulate } from '@/app/api/admin/transfers/[id]/simulate/route';
import { POST as verify } from '@/app/api/admin/transfers/[id]/verify/route';
import { refreshZenithTransfer } from '@/server/split-service';
import { dispatchZenithTransfer, zenithPurpose } from '@/server/providers/zenith-test';
import { PaystackError } from '@/server/providers/paystack';
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
import { eq } from 'drizzle-orm';
import { encryptString, hashPassword } from '@/server/crypto';
import {
  beneficiaries,
  salaryCredits,
  transfers,
  kycProfiles,
  ledgerTransactions,
  paystackSalarySimulations,
  salaryAccounts,
  splitExecutions,
  splitRules,
  users,
  goalWallets,
  webhookEvents,
  withAdminTx,
} from '@/server/db';
import { getUserBalances } from '@/server/ledger-service';
import { getActivePaymentProviderName, getPaymentProvider } from '@/server/providers/payment';
import { PaystackPaymentProvider, paystackProvider } from '@/server/providers/paystack';
import { POST as paystackWebhookPost } from '@/app/api/webhooks/paystack/route';

function signPaystackV2(rawBody: string, secret: string, tsSec = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha512', secret).update(`${tsSec}.`).update(rawBody).digest('hex');
  return `t=${tsSec},v1=whk_test_local:${sig}`;
}

describe('Prompt 08B: Paystack Provider, Webhook Security & Split Simulation', () => {
  const originalProvider = process.env.PAYMENT_PROVIDER;
  const originalWebhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  const originalSecretKey = process.env.PAYSTACK_SECRET_KEY;

  const testSecret = 'whsec_test_local_signing_secret_00000000000000000000000000000000';
  let userId = '';
  let rentWalletId = '';
  let savingsWalletId = '';
  let benId = '';
  const customerCode = `CUS_ps_${crypto.randomUUID().slice(0, 8)}`;
  const walletRef = `ps_pk_${customerCode}`;
  const createdEventIds: string[] = [];

  beforeAll(async () => {
    process.env.PAYSTACK_WEBHOOK_SECRET = testSecret;
    const pwHash = await hashPassword('PaystackTest!1234');
    const email = `paystack.test.${crypto.randomUUID().slice(0, 8)}@example.com`;

    await withAdminTx(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({
          email,
          passwordHash: pwHash,
          firstName: 'Ada',
          lastName: 'Paystack',
          role: 'USER',
          emailVerifiedAt: new Date(),
          country: 'NG',
          phone: '+2348031234567',
        })
        .returning({ id: users.id });
      userId = u!.id;

      await tx.insert(kycProfiles).values({
        userId,
        region: 'NG',
        provider: 'demo',
        status: 'APPROVED',
        idType: 'BVN',
        maskedId: '*******2222',
        livenessPassed: 1,
      });

      await tx.insert(salaryAccounts).values({
        userId,
        providerWalletRef: walletRef,
        providerWalletId: '999001',
        currency: 'NGN',
        status: 'ACTIVE',
        accounts: [
          {
            bankCode: 'test-bank',
            bankName: 'Paystack Test Bank',
            accountNumber: '0001112223',
            accountName: 'Ada Paystack',
          },
        ],
      });

      const [rw] = await tx
        .insert(goalWallets)
        .values({ userId, name: 'Rent Wallet', category: 'RENT' })
        .returning({ id: goalWallets.id });
      rentWalletId = rw!.id;

      const [sw] = await tx
        .insert(goalWallets)
        .values({ userId, name: 'Savings Wallet', category: 'SAVINGS' })
        .returning({ id: goalWallets.id });
      savingsWalletId = sw!.id;

      const [ben] = await tx
        .insert(beneficiaries)
        .values({
          userId,
          name: 'Test Beneficiary',
          category: 'FAMILY',
          bankCode: '001',
          bankName: 'Test Bank',
          accountNumberEnc: encryptString('0000000000'),
          accountLast4: '0000',
          accountName: 'TEST ACCOUNT',
        })
        .returning({ id: beneficiaries.id });
      benId = ben!.id;

      await tx.insert(splitRules).values([
        {
          userId,
          name: 'Rent 30%',
          destinationType: 'WALLET',
          destinationId: rentWalletId,
          method: 'PERCENTAGE',
          value: 3000n,
          priority: 1,
          status: 'ACTIVE',
        },
        {
          userId,
          name: 'Savings 20%',
          destinationType: 'WALLET',
          destinationId: savingsWalletId,
          method: 'PERCENTAGE',
          value: 2000n,
          priority: 2,
          status: 'ACTIVE',
        },
        {
          userId,
          name: 'Beneficiary 10k',
          destinationType: 'BENEFICIARY',
          destinationId: benId,
          method: 'FIXED',
          value: 1_000_000n,
          priority: 3,
          status: 'ACTIVE',
        },
      ]);
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    process.env.PAYMENT_PROVIDER = originalProvider;
    process.env.PAYSTACK_WEBHOOK_SECRET = originalWebhookSecret;
    process.env.PAYSTACK_SECRET_KEY = originalSecretKey;
    await withAdminTx(async (tx) => {
      for (const eid of createdEventIds) {
        await tx.delete(webhookEvents).where(eq(webhookEvents.eventId, eid));
      }
      if (userId) {
        await tx.delete(users).where(eq(users.id, userId));
      }
    }).catch(() => {});
  });

  it('switches payment provider cleanly and blocks live sk_live_ keys in non-production', () => {
    process.env.PAYMENT_PROVIDER = 'paystack';
    expect(getActivePaymentProviderName()).toBe('paystack');
    expect(getPaymentProvider()).toBe(paystackProvider);

    process.env.PAYMENT_PROVIDER = 'hepaid';
    expect(getActivePaymentProviderName()).toBe('hepaid');

    process.env.PAYSTACK_SECRET_KEY = 'sk_live_forbidden_in_test';
    const p = new PaystackPaymentProvider();
    expect(() => p.getPublicKey()).not.toThrow(); // public key check separate
    return expect(p.listBanks()).rejects.toThrow(/blocked outside production/i);
  });

  it('verifies Paystack-Signature (v2) with timestamp check and rejects invalid/missing/expired signatures', () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_dummy';
    const body = Buffer.from('{"event":"charge.success","data":{}}');
    const valid = signPaystackV2(body.toString('utf8'), testSecret);
    expect(paystackProvider.verifyWebhookSignature(body, valid)).toBe(true);
    expect(paystackProvider.verifyWebhookSignature(body, '')).toBe(false);
    expect(paystackProvider.verifyWebhookSignature(body, `${valid.slice(0, -4)}0000`)).toBe(false);

    const expired = signPaystackV2(body.toString('utf8'), testSecret, Math.floor(Date.now() / 1000) - 600);
    expect(paystackProvider.verifyWebhookSignature(body, expired)).toBe(false);
  });

  it('rejects unauthenticated webhooks (401) and prevents dev checkout payments from crediting salary', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_dummy';
    const badRes = await paystackWebhookPost(
      new Request('http://localhost:3000/api/webhooks/paystack', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'paystack-signature': 't=1,v1=bad' },
        body: '{}',
      }),
    );
    expect(badRes.status).toBe(401);

    const ref = `ps_devchk_${crypto.randomUUID().slice(0, 8)}`;
    createdEventIds.push(`ps_charge.success_${ref}`);
    vi.spyOn(paystackProvider, 'verifyTransaction').mockResolvedValueOnce({
      reference: ref,
      status: 'success',
      amountMinor: 100_000n,
      currency: 'NGN',
      customerEmail: 'ada@example.com',
      metadata: { kind: 'dev_checkout_test' },
      channel: 'card',
    });

    const raw = JSON.stringify({ event: 'charge.success', data: { reference: ref, domain: 'test' } });
    const res = await paystackWebhookPost(
      new Request('http://localhost:3000/api/webhooks/paystack', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'paystack-signature': signPaystackV2(raw, testSecret) },
        body: raw,
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { verifiedCheckout?: boolean; salaryCredited?: boolean };
    expect(json.verifiedCheckout).toBe(true);
    expect(json.salaryCredited).toBe(false);
  });

  it('executes Phase I NGN 100,000 salary split (30k Rent, 20k Savings, 10k Beneficiary, 40k Remaining) and dedupes retries', async () => {
    process.env.PAYMENT_PROVIDER = 'paystack';
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_dummy';
    const ref = `ps_sal_${crypto.randomUUID().slice(0, 8)}`;
    createdEventIds.push(`ps_charge.success_${ref}`);

    vi.spyOn(paystackProvider, 'verifyTransaction').mockResolvedValueOnce({
      reference: ref,
      status: 'success',
      amountMinor: 10_000_000n, // NGN 100,000
      currency: 'NGN',
      customerEmail: 'ada@example.com',
      metadata: { kind: 'salary_deposit', salaryUserId: userId },
      channel: 'dedicated_nuban',
    });

    vi.spyOn(paystackProvider, 'createTransfer').mockResolvedValueOnce({
      providerTransferId: `TRF_${crypto.randomUUID().slice(0, 8)}`,
      reference: 'ps_tr_mock',
      status: 'SUCCEEDED',
      amountMinor: 1_000_000n,
      feeMinor: 0n,
      failureReason: null,
    });

    const raw = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: ref,
        domain: 'test',
        customer: { customer_code: customerCode },
      },
    });
    const sig = signPaystackV2(raw, testSecret);

    const first = await paystackWebhookPost(
      new Request('http://localhost:3000/api/webhooks/paystack', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'paystack-signature': sig },
        body: raw,
      }),
    );
    expect(first.status).toBe(200);

    // Duplicate delivery must be ignored idempotently
    const dup = await paystackWebhookPost(
      new Request('http://localhost:3000/api/webhooks/paystack', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'paystack-signature': sig },
        body: raw,
      }),
    );
    const dupJson = (await dup.json()) as { duplicate?: boolean };
    expect(dupJson.duplicate).toBe(true);

    const balances = await withAdminTx((tx) => getUserBalances(tx, userId));
    expect(balances.salaryAvailableMinor).toBe(4_000_000n); // NGN 40,000 remaining
    expect(balances.totalWalletsMinor).toBe(5_000_000n); // NGN 30,000 + NGN 20,000

    const [exec] = await withAdminTx((tx) =>
      tx.select().from(splitExecutions).where(eq(splitExecutions.userId, userId)).limit(1),
    );
    expect(exec?.status).toBe('SUCCESSFUL');
    expect(exec?.totalAllocatedMinor).toBe(6_000_000n);
    expect(exec?.remainingMinor).toBe(4_000_000n);

    // Verify ledger transactions were recorded for this user
    const txns = await withAdminTx((tx) =>
      tx.select().from(ledgerTransactions).where(eq(ledgerTransactions.userId, userId)),
    );
    expect(txns.length).toBeGreaterThanOrEqual(4);
  });

  it('processes persisted Sandbox Salary Simulation instruction via signed webhook, rejects amount mismatch, and dedupes retries', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_dummy';

    // 1. Tampered amount mismatch must NOT complete the simulation or credit salary
    const mismatchRef = `ps_salsim_${crypto.randomUUID().slice(0, 8)}`;
    createdEventIds.push(`ps_charge.success_${mismatchRef}`);
    await withAdminTx((tx) =>
      tx.insert(paystackSalarySimulations).values({
        adminUserId: userId,
        targetUserId: userId,
        amountMinor: 5_000_000n, // NGN 50,000 instruction
        currency: 'NGN',
        reference: mismatchRef,
        purpose: 'SANDBOX_SALARY_SIMULATION',
        status: 'PENDING',
      }),
    );

    vi.spyOn(paystackProvider, 'verifyTransaction').mockResolvedValueOnce({
      reference: mismatchRef,
      status: 'success',
      amountMinor: 100_000n, // Mismatch: NGN 1,000 paid vs NGN 50,000 instruction
      currency: 'NGN',
      customerEmail: 'ada@example.com',
      metadata: { kind: 'sandbox_salary_simulation' },
      channel: 'card',
    });

    const mismatchRaw = JSON.stringify({
      event: 'charge.success',
      data: { reference: mismatchRef, domain: 'test' },
    });
    const mismatchRes = await paystackWebhookPost(
      new Request('http://localhost:3000/api/webhooks/paystack', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'paystack-signature': signPaystackV2(mismatchRaw, testSecret),
        },
        body: mismatchRaw,
      }),
    );
    const mismatchJson = (await mismatchRes.json()) as { duplicateOrMismatch?: boolean };
    expect(mismatchJson.duplicateOrMismatch).toBe(true);

    // 2. Valid Sandbox Salary Simulation (NGN 100,000) -> credits ledger, executes splits, updates simulation to COMPLETED
    const simRef = `ps_salsim_${crypto.randomUUID().slice(0, 8)}`;
    createdEventIds.push(`ps_charge.success_${simRef}`);
    await withAdminTx((tx) =>
      tx.insert(paystackSalarySimulations).values({
        adminUserId: userId,
        targetUserId: userId,
        amountMinor: 10_000_000n, // NGN 100,000
        currency: 'NGN',
        reference: simRef,
        purpose: 'SANDBOX_SALARY_SIMULATION',
        status: 'PENDING',
      }),
    );

    vi.spyOn(paystackProvider, 'verifyTransaction').mockResolvedValueOnce({
      reference: simRef,
      status: 'success',
      amountMinor: 10_000_000n,
      currency: 'NGN',
      customerEmail: 'ada@example.com',
      metadata: { kind: 'sandbox_salary_simulation' },
      channel: 'card',
    });

    const simRaw = JSON.stringify({
      event: 'charge.success',
      data: { reference: simRef, domain: 'test', customer: { customer_code: customerCode } },
    });
    const simSig = signPaystackV2(simRaw, testSecret);

    const simRes = await paystackWebhookPost(
      new Request('http://localhost:3000/api/webhooks/paystack', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'paystack-signature': simSig },
        body: simRaw,
      }),
    );
    expect(simRes.status).toBe(200);
    const simJson = (await simRes.json()) as {
      salarySimulationCompleted?: boolean;
      salaryCreditId?: string;
      executionId?: string;
    };
    expect(simJson.salarySimulationCompleted).toBe(true);
    expect(simJson.salaryCreditId).toBeTruthy();
    expect(simJson.executionId).toBeTruthy();

    // 3. Duplicate webhook delivery must be deduped and never double-credit
    const dupRes = await paystackWebhookPost(
      new Request('http://localhost:3000/api/webhooks/paystack', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'paystack-signature': simSig },
        body: simRaw,
      }),
    );
    const dupJson = (await dupRes.json()) as { duplicate?: boolean };
    expect(dupJson.duplicate).toBe(true);

    const [simRow] = await withAdminTx((tx) =>
      tx.select().from(paystackSalarySimulations).where(eq(paystackSalarySimulations.reference, simRef)).limit(1),
    );
    expect(simRow?.status).toBe('COMPLETED');
    expect(simRow?.salaryCreditId).toBe(simJson.salaryCreditId);
    expect(simRow?.executionId).toBe(simJson.executionId);
  });
  it('routes only the opted-in Zenith fixture to Paystack, holds OTP and verifies before settlement', async () => {
    vi.stubEnv('PAYSTACK_BASE_URL', 'https://api.paystack.co');
    vi.stubEnv('PAYSTACK_PUBLIC_KEY', 'pk_test_dummy');
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_dummy');
    vi.stubEnv('APP_ENV', 'assessment');
    vi.stubEnv('SANDBOX_SIMULATION_ENABLED', 'true');
    const simRef = 'ps_salsim_' + crypto.randomUUID();
    createdEventIds.push('ps_charge.success_' + simRef);
    const admin = vi.spyOn(auth, 'requireAdmin').mockResolvedValue({
      id:userId, email:'admin@example.com', role:'ADMIN', firstName:'Test', lastName:'Admin',
      country:'NG', phone:null, emailVerified:true, kycStatus:'APPROVED',
    });
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    const request = vi.spyOn(paystackProvider, 'testTransferRequest');
    const checkout = vi.spyOn(paystackProvider, 'verifyTransaction');
    try {
      await withAdminTx(async tx => {
        await tx.update(beneficiaries).set({ bankCode: '057', accountNumberEnc: encryptString('1000000001'),
          accountLast4: '0001' }).where(eq(beneficiaries.id, benId));
        await tx.insert(paystackSalarySimulations).values({
          adminUserId: userId, targetUserId: userId, amountMinor: 10_000_000n, currency: 'NGN',
          reference: simRef, purpose: zenithPurpose, status: 'PENDING',
        });
      });
      checkout.mockResolvedValueOnce({ reference: simRef, status: 'success', amountMinor: 10_000_000n,
        currency: 'NGN', customerEmail: 'ada@example.com', metadata: {kind:'sandbox_salary_simulation'}, channel:'card' });
      let ref = '';
      let status = 'otp';
      let amount = 1_000_000;
      request.mockImplementation(async (_method, path, body) => {
        if (path.startsWith('/bank/resolve')) return {account_name:'QA TEST', account_number:'1000000001'};
        if (path === '/transferrecipient') return {recipient_code:'RCP_test'};
        if (path === '/transfer') {
          ref = (body as {reference:string}).reference;
          return {status:'otp'};
        }
        if (path === '/transfer/finalize_transfer') {
          status = 'success';
          return { status:'pending' };
        }
        if (path !== '/transfer/verify/' + ref) throw new Error('Unexpected request');
        return { reference:ref, amount, status, domain:'test', currency:'NGN', transfer_code:'TRF_test',
          recipient: {details:{bank_code:'057', account_number:'1000000001'}} };
      });
      const raw = JSON.stringify({event:'charge.success',data:{reference:simRef,domain:'test'}});
      const send = () => paystackWebhookPost(new Request('http://localhost:3000/api/webhooks/paystack', {
        method:'POST', headers:{'content-type':'application/json','paystack-signature':signPaystackV2(raw,testSecret)},body:raw,
      }));
      expect((await send()).status).toBe(200);
      expect((await send()).status).toBe(200);
      expect(ref).toMatch(/^pszen_/);
      const row = async () => (await withAdminTx(tx => tx.select().from(transfers).where(eq(transfers.reference,ref))))[0];
      expect(await row()).toMatchObject({status:'PENDING',providerTransferId:'TRF_test'});
      expect((await refreshZenithTransfer(ref))?.otpRequired).toBe(true);
      status = 'success';
      amount++;
      await expect(refreshZenithTransfer(ref)).rejects.toThrow('mismatch');
      expect((await row())?.status).toBe('PENDING');
      amount--;
      status = 'otp';
      const post = (body: object) => new Request('http://localhost:3000/api/admin/transfers/' + ref + '/verify', {
        method:'POST', headers:{'content-type':'application/json',origin:'http://localhost:3000'},body:JSON.stringify(body),
      });
      const ctx = {params:Promise.resolve({id:ref})};
      expect((await simulate(post({outcome:'SUCCEEDED'}),ctx)).status).toBe(403);
      expect((await row())?.status).toBe('PENDING');
      expect((await verify(post({otp:'123456'}),ctx)).status).toBe(200);
      expect((await verify(post({otp:'123456'}),ctx)).status).toBe(200);
      expect(request.mock.calls.filter(c => c[1] === '/transfer/finalize_transfer')).toHaveLength(1);
      await refreshZenithTransfer(ref);
      await refreshZenithTransfer(ref);
      expect((await row())?.status).toBe('SUCCEEDED');
      expect(request.mock.calls.filter(c => c[1] === '/transfer')).toHaveLength(1);
      status = 'reversed';
      await refreshZenithTransfer(ref);
      expect((await row())?.status).toBe('REVERSED');
    } finally {
      admin.mockRestore();
      request.mockRestore();
      checkout.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('blocks live credentials and never simulates success on insufficient Paystack balance', async () => {
    const spy = vi.spyOn(paystackProvider, 'testTransferRequest');
    const input = {reference:'pszen_' + 'a'.repeat(32), amountMinor:100000n};
    try {
      vi.stubEnv('PAYSTACK_BASE_URL', 'https://api.paystack.co');
      vi.stubEnv('PAYSTACK_PUBLIC_KEY', 'pk_test_dummy');
      vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_live_forbidden');
      await expect(dispatchZenithTransfer(input)).rejects.toThrow();
      expect(spy).not.toHaveBeenCalled();
      vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_dummy');
      spy.mockResolvedValueOnce({account_name:'QA TEST',account_number:'1000000001'})
        .mockResolvedValueOnce({recipient_code:'RCP_test'})
        .mockRejectedValueOnce(new PaystackError('balance','Insufficient balance',400));
      expect(await dispatchZenithTransfer(input)).toMatchObject({incomingStatus:'FAILED'});
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
      vi.unstubAllEnvs();
    }
  });
  it('recovers a missed salary webhook once on a customer without rules and rejects mismatched verification', async () => {
    vi.stubEnv('APP_ENV', 'assessment');
    vi.stubEnv('SANDBOX_SIMULATION_ENABLED', 'true');
    vi.stubEnv('PAYSTACK_PUBLIC_KEY', 'pk_test_dummy');
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_dummy');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    const admin = vi.spyOn(auth, 'requireAdmin').mockResolvedValue({
      id:userId, email:'admin@example.com', role:'ADMIN', firstName:'Test', lastName:'Admin',
      country:'NG', phone:null, emailVerified:true, kycStatus:'APPROVED',
    });
    const verifyCharge = vi.spyOn(paystackProvider, 'verifyTransaction');
    try {
      const reference = 'ps_salsim_' + crypto.randomUUID();
      createdEventIds.push('ps_charge.success_' + reference);
      const [sim] = await withAdminTx(async tx => {
        await tx.update(splitRules).set({status:'PAUSED'}).where(eq(splitRules.userId,userId));
        return tx.insert(paystackSalarySimulations).values({
          adminUserId:userId, targetUserId:userId, amountMinor:10_000_000n, reference,
        }).returning();
      });
      const call = (origin = 'http://localhost:3000') => recoverSalary(new Request('http://localhost:3000/api/admin/salary-simulation/verify', {
        method:'POST', headers:{origin,'content-type':'application/json'}, body:JSON.stringify({id:sim!.id}),
      }));
      const balance = async () => (await withAdminTx(tx => getUserBalances(tx,userId))).salaryAvailableMinor;
      const before = await balance();
      const charge = { reference, domain:'test', status:'success', currency:'NGN', amountMinor:10_000_000n,
        customerEmail:'test@example.com', channel:'card', metadata:{kind:'sandbox_salary_simulation',
          simulationId:sim!.id,targetUserId:userId,purpose:sim!.purpose} };
      expect((await call('https://wrong.example')).status).toBe(403);
      for (const mismatch of [{domain:'live'}, {status:'pending'}, {amountMinor:1n}, {reference:'different'},
        {metadata:{...charge.metadata,targetUserId:crypto.randomUUID()}}]) {
        verifyCharge.mockResolvedValueOnce({...charge,...mismatch});
        expect((await call()).status).toBe(409);
      }
      expect(await balance()).toBe(before);
      verifyCharge.mockResolvedValue(charge);
      const replies = await Promise.all([call(),call()]);
      expect(replies.map(r=>r.status)).toEqual([200,200]);
      expect((await (await call()).json()).data.status).toBe('COMPLETED');
      const raw = JSON.stringify({event:'charge.success',data:{reference,domain:'test'}});
      const late = await paystackWebhookPost(new Request('http://localhost:3000/api/webhooks/paystack', {
        method:'POST', headers:{'paystack-signature':signPaystackV2(raw,testSecret)},body:raw,
      }));
      expect(late.status).toBe(200);
      expect(await balance()).toBe(before + charge.amountMinor);
      const credits = await withAdminTx(tx => tx.select().from(salaryCredits).where(eq(salaryCredits.providerTxRef,reference)));
      expect(credits).toHaveLength(1);
      expect(credits[0]?.userId).toBe(userId);
    } finally {
      admin.mockRestore();
      verifyCharge.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
