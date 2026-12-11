import { eq } from 'drizzle-orm';
import { nextExpectedDate } from '@paysplit/core';
import { kycProfiles, kycSecrets, salaryAccounts, withTenantTx } from '@/server/db';
import { decryptSecret } from '@/server/crypto';
import { assertCsrf, requireKycApprovedUser, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { hepaidProvider } from '@/server/providers/hepaid';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const [acct] = await withTenantTx(user.id, (tx) =>
      tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)).limit(1),
    );

    if (!acct) {
      return jsonOk(null);
    }

    return jsonOk({
      id: acct.id,
      providerWalletRef: acct.providerWalletRef,
      currency: acct.currency,
      status: acct.status,
      accounts: acct.accounts,
      expectedDayOfMonth: acct.expectedDayOfMonth,
      nextExpectedDate: acct.expectedDayOfMonth
        ? nextExpectedDate(new Date(), acct.expectedDayOfMonth).toISOString()
        : null,
      failureReason: acct.failureReason,
      createdAt: acct.createdAt,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireKycApprovedUser();

    const existing = await withTenantTx(user.id, async (tx) => {
      const [acct] = await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)).limit(1);
      return acct ?? null;
    });

    if (existing && existing.status === 'ACTIVE') {
      return jsonOk({
        id: existing.id,
        providerWalletRef: existing.providerWalletRef,
        status: existing.status,
        accounts: existing.accounts,
        expectedDayOfMonth: existing.expectedDayOfMonth,
      });
    }

    const secretRow = await withTenantTx(user.id, async (tx) => {
      const [s] = await tx.select().from(kycSecrets).where(eq(kycSecrets.userId, user.id)).limit(1);
      return s ?? null;
    });

    if (!secretRow) {
      const [kyc] = await withTenantTx(user.id, (tx) =>
        tx.select().from(kycProfiles).where(eq(kycProfiles.userId, user.id)).limit(1),
      );
      if (!kyc?.idType) {
        throw new AppError(400, 'kyc_secret_missing', 'Please complete identity verification to provision a salary account.');
      }
      throw new AppError(400, 'kyc_secret_expired', 'Verification credential expired; please re-submit BVN or NIN.');
    }

    const idNumber = decryptSecret(secretRow);
    const walletRef = `ps_w_${user.id.replace(/-/g, '')}`;

    const snapshot = await hepaidProvider.createSalaryWallet({
      reference: walletRef,
      userId: user.id,
      email: user.email,
      name: `${user.firstName} ${user.lastName}`,
      idType: secretRow.idType as 'BVN' | 'NIN',
      idNumber,
    });

    const saved = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .insert(salaryAccounts)
        .values({
          userId: user.id,
          providerWalletRef: snapshot.reference,
          providerWalletId: snapshot.providerWalletId,
          currency: 'NGN',
          status: snapshot.status,
          accounts: snapshot.accounts,
        })
        .onConflictDoUpdate({
          target: salaryAccounts.userId,
          set: {
            providerWalletId: snapshot.providerWalletId,
            status: snapshot.status,
            accounts: snapshot.accounts,
            updatedAt: new Date(),
          },
        })
        .returning();

      // Immediately purge raw encrypted BVN/NIN once the wallet is provisioned.
      if (snapshot.status === 'ACTIVE') {
        await tx.delete(kycSecrets).where(eq(kycSecrets.userId, user.id));
      }
      return row!;
    });

    await writeAuditLog({
      actorUserId: user.id,
      action: 'SALARY_ACCOUNT_PROVISIONED',
      targetType: 'salary_account',
      targetId: saved.id,
      metadata: { status: saved.status },
    });

    return jsonOk(
      {
        id: saved.id,
        providerWalletRef: saved.providerWalletRef,
        status: saved.status,
        accounts: saved.accounts,
        expectedDayOfMonth: saved.expectedDayOfMonth,
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
