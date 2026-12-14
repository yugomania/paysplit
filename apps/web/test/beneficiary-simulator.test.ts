import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { eq } from 'drizzle-orm';
import { encryptString, hashPassword } from '@/server/crypto';
import {
  auditLogs,
  beneficiaries,
  goalWallets,
  kycProfiles,
  salaryAccounts,
  splitExecutions,
  splitRules,
  transfers,
  users,
  withAdminTx,
} from '@/server/db';
import { getUserBalances } from '@/server/ledger-service';
import {
  isDevBeneficiarySimulatorEnabled,
  resolveSyntheticBeneficiaryFixture,
} from '@/server/providers/dev-beneficiary-simulator';
import { applyTransferOutcome, confirmSalaryCredit } from '@/server/split-service';

describe('Prompt 08F: Beneficiary Transfer Simulator, Phase F Split & Phase G Reliability', () => {
  const originalEnv = process.env.NODE_ENV;
  let userId = '';
  let rentWalletId = '';
  let savingsWalletId = '';
  let benAId = '';
  let benBId = '';
  let benPendingId = '';
  let benFailId = '';
  let benRevId = '';

  beforeAll(async () => {
    const pwHash = await hashPassword('BenTest!123456');
    const email = `ben.08f.${crypto.randomUUID().slice(0, 8)}@example.com`;

    await withAdminTx(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({
          email,
          passwordHash: pwHash,
          firstName: 'Ada',
          lastName: 'Beneficiary',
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
        provider: 'dojah',
        status: 'APPROVED',
        idType: 'BVN',
        maskedId: '*******2222',
        livenessPassed: 1,
      });

      await tx.insert(salaryAccounts).values({
        userId,
        providerWalletRef: `ps_w_08f_${userId.slice(0, 8)}`,
        providerWalletId: 'w_08f',
        currency: 'NGN',
        status: 'ACTIVE',
        accounts: [],
      });

      const [rw] = await tx
        .insert(goalWallets)
        .values({ userId, name: 'House Rent Wallet', category: 'RENT' })
        .returning({ id: goalWallets.id });
      rentWalletId = rw!.id;

      const [sw] = await tx
        .insert(goalWallets)
        .values({ userId, name: 'Savings Wallet', category: 'SAVINGS' })
        .returning({ id: goalWallets.id });
      savingsWalletId = sw!.id;

      const makeBen = async (name: string, bankCode: string, bankName: string, acct: string, acctName: string) => {
        const [b] = await tx
          .insert(beneficiaries)
          .values({
            userId,
            name,
            category: 'FAMILY',
            bankCode,
            bankName,
            accountNumberEnc: encryptString(acct),
            accountLast4: acct.slice(-4),
            accountName: acctName,
          })
          .returning({ id: beneficiaries.id });
        return b!.id;
      };

      benAId = await makeBen('Test Beneficiary A', '058', 'Guaranty Trust Bank', '1000000002', 'TEST BENEFICIARY A (Sandbox)');
      benBId = await makeBen('Test Beneficiary B', '044', 'Access Bank', '1000000003', 'TEST BENEFICIARY B (Sandbox)');
      benPendingId = await makeBen('Pending Ben', '011', 'First Bank', '1000000004', 'TEST PENDING RECIPIENT (Sandbox)');
      benFailId = await makeBen('Fail Ben', '033', 'UBA', '1000000005', 'TEST FAIL RECIPIENT (Sandbox)');
      benRevId = await makeBen('Rev Ben', '232', 'Sterling Bank', '1000000006', 'TEST REVERSAL RECIPIENT (Sandbox)');

      await tx.insert(splitRules).values([
        {
          userId,
          name: 'House Rent 30%',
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
          name: 'Beneficiary A 15%',
          destinationType: 'BENEFICIARY',
          destinationId: benAId,
          method: 'PERCENTAGE',
          value: 1500n,
          priority: 3,
          status: 'ACTIVE',
        },
        {
          userId,
          name: 'Beneficiary B 10k',
          destinationType: 'BENEFICIARY',
          destinationId: benBId,
          method: 'FIXED',
          value: 1_000_000n,
          priority: 4,
          status: 'ACTIVE',
        },
      ]);
    });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (userId) {
      await withAdminTx((tx) => tx.delete(users).where(eq(users.id, userId))).catch(() => {});
    }
  });

  it('resolves synthetic fixtures only in allowed sandbox environments and rejects invalid or live-key configs', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('APP_ENV', 'local');
    vi.stubEnv('SANDBOX_SIMULATION_ENABLED', '');
    vi.stubEnv('HEPAID_SECRET_KEY', 'hp_test_sk_ci');
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_ci');
    vi.stubEnv('PAYSTACK_PUBLIC_KEY', 'pk_test_ci');

    expect(isDevBeneficiarySimulatorEnabled()).toBe(true);
    expect(resolveSyntheticBeneficiaryFixture('057', '1000000001')?.accountName).toContain('QA TEST');
    expect(resolveSyntheticBeneficiaryFixture('058', '1000000002')?.simulatedOutcome).toBe('SUCCEEDED');
    expect(resolveSyntheticBeneficiaryFixture('057', '9999999999')).toBeNull();

    // Production build with assessment mode explicitly enabled + test keys -> allowed
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_ENV', 'assessment');
    vi.stubEnv('SANDBOX_SIMULATION_ENABLED', 'true');
    expect(isDevBeneficiarySimulatorEnabled()).toBe(true);
    expect(resolveSyntheticBeneficiaryFixture('057', '1000000001')?.accountName).toContain('QA TEST');

    // Production build with simulation disabled or APP_ENV unset -> disabled
    vi.stubEnv('SANDBOX_SIMULATION_ENABLED', 'false');
    expect(isDevBeneficiarySimulatorEnabled()).toBe(false);
    expect(resolveSyntheticBeneficiaryFixture('057', '1000000001')).toBeNull();

    vi.stubEnv('APP_ENV', '');
    vi.stubEnv('SANDBOX_SIMULATION_ENABLED', '');
    expect(isDevBeneficiarySimulatorEnabled()).toBe(false);
    expect(resolveSyntheticBeneficiaryFixture('057', '1000000001')).toBeNull();

    // Live credentials in assessment mode -> rejected safely
    vi.stubEnv('APP_ENV', 'assessment');
    vi.stubEnv('SANDBOX_SIMULATION_ENABLED', 'true');
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_live_ci');
    expect(() => isDevBeneficiarySimulatorEnabled()).toThrow(/prohibited/i);

    vi.unstubAllEnvs();
    if (originalEnv) vi.stubEnv('NODE_ENV', originalEnv);
  });

  it('executes Phase F NGN 100,000 combined split (30k Rent, 20k Savings, 15k Ben A, 10k Ben B, 25k Remaining)', async () => {
    const out = await confirmSalaryCredit({
      userId,
      providerEventId: `evt_08f_f_${crypto.randomUUID().slice(0, 8)}`,
      providerTxRef: `ref_08f_f_${crypto.randomUUID().slice(0, 8)}`,
      amountMinor: 10_000_000n, // NGN 100,000
      feeMinor: 0n,
      payCycleKeyOverride: `cycle_08f_f_${crypto.randomUUID().slice(0, 8)}`,
    });

    expect(out.executionId).toBeTruthy();

    const balances = await withAdminTx((tx) => getUserBalances(tx, userId));
    expect(balances.salaryAvailableMinor).toBe(2_500_000n); // NGN 25,000 remaining
    expect(balances.totalWalletsMinor).toBe(5_000_000n); // 30k + 20k
    expect(balances.inFlightMinor).toBe(0n);

    const [exec] = await withAdminTx((tx) =>
      tx.select().from(splitExecutions).where(eq(splitExecutions.id, out.executionId!)).limit(1),
    );
    expect(exec?.status).toBe('SUCCESSFUL');
    expect(exec?.totalAllocatedMinor).toBe(7_500_000n);
    expect(exec?.remainingMinor).toBe(2_500_000n);

    const trRows = await withAdminTx((tx) => tx.select().from(transfers).where(eq(transfers.userId, userId)));
    expect(trRows.length).toBe(2);
    expect(trRows.every((t) => t.status === 'SUCCEEDED' && t.providerTransferId?.startsWith('sim_trf_'))).toBe(true);

    const aud = await withAdminTx((tx) =>
      tx.select().from(auditLogs).where(eq(auditLogs.actorUserId, userId)),
    );
    expect(aud.some((a) => a.action === 'SANDBOX_TRANSFER_SIMULATED')).toBe(true);
  });

  it('handles Phase G pending, failed, and reversed Beneficiary transfers with exact ledger refunds', async () => {
    // Pause previous rules and activate Pending, Fail, and Reversal rules
    await withAdminTx(async (tx) => {
      await tx.update(splitRules).set({ status: 'PAUSED' }).where(eq(splitRules.userId, userId));
      await tx.insert(splitRules).values([
        {
          userId,
          name: 'Pending 10k',
          destinationType: 'BENEFICIARY',
          destinationId: benPendingId,
          method: 'FIXED',
          value: 1_000_000n,
          priority: 1,
          status: 'ACTIVE',
        },
        {
          userId,
          name: 'Fail 10k',
          destinationType: 'BENEFICIARY',
          destinationId: benFailId,
          method: 'FIXED',
          value: 1_000_000n,
          priority: 2,
          status: 'ACTIVE',
        },
        {
          userId,
          name: 'Reverse 10k',
          destinationType: 'BENEFICIARY',
          destinationId: benRevId,
          method: 'FIXED',
          value: 1_000_000n,
          priority: 3,
          status: 'ACTIVE',
        },
      ]);
    });

    const beforeBal = await withAdminTx((tx) => getUserBalances(tx, userId));

    const out = await confirmSalaryCredit({
      userId,
      providerEventId: `evt_08f_g_${crypto.randomUUID().slice(0, 8)}`,
      providerTxRef: `ref_08f_g_${crypto.randomUUID().slice(0, 8)}`,
      amountMinor: 5_000_000n, // NGN 50,000
      feeMinor: 0n,
      payCycleKeyOverride: `cycle_08f_g_${crypto.randomUUID().slice(0, 8)}`,
    });

    const midBal = await withAdminTx((tx) => getUserBalances(tx, userId));
    // 50k credited: 10k Pending (inFlight), 10k Failed (immediately refunded!), 10k Succeeded (paid out) -> 30k available + beforeBal
    expect(midBal.inFlightMinor).toBe(1_000_000n);
    expect(midBal.salaryAvailableMinor).toBe(beforeBal.salaryAvailableMinor + 3_000_000n);

    const execTransfers = await withAdminTx((tx) =>
      tx.select().from(transfers).where(eq(transfers.userId, userId)),
    );
    const pendingTr = execTransfers.find((t) => t.beneficiaryId === benPendingId)!;
    const revTr = execTransfers.find((t) => t.beneficiaryId === benRevId)!;

    // Simulate Pending -> FAILED and Succeeded -> REVERSED
    await applyTransferOutcome({ reference: pendingTr.reference, incomingStatus: 'FAILED', failureReason: 'Sim fail' });
    await applyTransferOutcome({ reference: revTr.reference, incomingStatus: 'REVERSED', failureReason: 'Sim reverse' });

    const finalBal = await withAdminTx((tx) => getUserBalances(tx, userId));
    expect(finalBal.inFlightMinor).toBe(0n);
    expect(finalBal.salaryAvailableMinor).toBe(beforeBal.salaryAvailableMinor + 5_000_000n);
  });
});
