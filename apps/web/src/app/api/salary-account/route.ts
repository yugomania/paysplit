import { and, desc, eq, ne } from 'drizzle-orm';
import { nextExpectedDate } from '@paysplit/core';
import { kycProfiles, kycSecrets, salaryAccounts, salaryCredits, withTenantTx } from '@/server/db';
import { decryptSecret } from '@/server/crypto';
import { assertCsrf, requireKycApprovedUser, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { getUserBalances } from '@/server/ledger-service';
import { getPaymentProvider } from '@/server/providers/payment';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    let [acct] = await withTenantTx(user.id, (tx) =>
      tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)).limit(1),
    );

    if (!acct) {
      return jsonOk(null);
    }

    if (acct.status === 'PENDING') {
      try {
        const snap = await getPaymentProvider().getWallet(acct.providerWalletRef);
        if (snap.status !== acct.status || snap.accounts.length > 0) {
          const [updated] = await withTenantTx(user.id, async (tx) => {
            const rows = await tx
              .update(salaryAccounts)
              .set({
                status: snap.status,
                accounts: snap.accounts,
                providerWalletId: snap.providerWalletId,
                updatedAt: new Date(),
              })
              .where(and(eq(salaryAccounts.id, acct!.id), ne(salaryAccounts.status, 'ACTIVE')))
              .returning();
            if (snap.status === 'ACTIVE') {
              await tx.delete(kycSecrets).where(eq(kycSecrets.userId, user.id));
            }
            return rows;
          });
          if (updated) acct = updated;
        }
      } catch {
        // Keep stored PENDING state if provider poll fails transiently
      }
    }

    const { balances, lastCredit } = await withTenantTx(user.id, async (tx) => {
      const b = await getUserBalances(tx, user.id);
      const [c] = await tx
        .select()
        .from(salaryCredits)
        .where(eq(salaryCredits.userId, user.id))
        .orderBy(desc(salaryCredits.createdAt))
        .limit(1);
      return { balances: b, lastCredit: c ?? null };
    });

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
      salaryAvailableMinor: balances.salaryAvailableMinor.toString(),
      inFlightMinor: balances.inFlightMinor.toString(),
      lastConfirmedSalary: lastCredit
        ? {
            id: lastCredit.id,
            amountMinor: lastCredit.amountMinor.toString(),
            netMinor: lastCredit.netMinor.toString(),
            status: lastCredit.status,
            receivedAt: lastCredit.createdAt,
          }
        : null,
      failureReason: acct.failureReason,
      createdAt: acct.createdAt,
    });
  } catch (err) {
    return jsonError(err);
  }
}

const STALE_PENDING_CLAIM_MS = 2 * 60 * 1000;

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

    let staleReclaimed = false;
    if (existing && existing.status === 'PENDING') {
      const isStaleUnlinked =
        !existing.providerWalletId && Date.now() - existing.updatedAt.getTime() > STALE_PENDING_CLAIM_MS;
      if (!isStaleUnlinked) {
        return jsonOk({
          id: existing.id,
          providerWalletRef: existing.providerWalletRef,
          status: existing.status,
          accounts: existing.accounts,
          expectedDayOfMonth: existing.expectedDayOfMonth,
        });
      }

      // GET-before-retry for stale unlinked PENDING claims (e.g. prior process crash before persistence)
      try {
        const snap = await getPaymentProvider().getWallet(existing.providerWalletRef);
        const recovered = await withTenantTx(user.id, async (tx) => {
          const updated = await tx
            .update(salaryAccounts)
            .set({
              providerWalletId: snap.providerWalletId,
              status: snap.status,
              accounts: snap.accounts,
              failureReason: null,
              updatedAt: new Date(),
            })
            .where(and(eq(salaryAccounts.userId, user.id), ne(salaryAccounts.status, 'ACTIVE')))
            .returning();
          const row =
            updated[0] ??
            (await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)).limit(1))[0]!;
          if (row.status === 'ACTIVE') {
            await tx.delete(kycSecrets).where(eq(kycSecrets.userId, user.id));
          }
          return row;
        });
        return jsonOk({
          id: recovered.id,
          providerWalletRef: recovered.providerWalletRef,
          status: recovered.status,
          accounts: recovered.accounts,
          expectedDayOfMonth: recovered.expectedDayOfMonth,
        });
      } catch {
        // Provider has no record for this reference; allow atomic stale-PENDING reclaim below.
        staleReclaimed = true;
      }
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
        throw new AppError(400, 'kyc_secret_missing', 'Please complete identity verification before creating your salary account.');
      }
      throw new AppError(400, 'kyc_secret_expired', 'Verification credential expired; please re-submit BVN or NIN.');
    }

    const idNumber = decryptSecret(secretRow);
    const walletRef = `ps_w_${user.id.replace(/-/g, '')}`;

    // Atomically claim a single in-flight PENDING slot per user before calling the external provider,
    // without holding a DB transaction open across the network request.
    const claim = await withTenantTx(user.id, async (tx) => {
      if (!existing) {
        const inserted = await tx
          .insert(salaryAccounts)
          .values({
            userId: user.id,
            providerWalletRef: walletRef,
            currency: 'NGN',
            status: 'PENDING',
            accounts: [],
          })
          .onConflictDoNothing({ target: salaryAccounts.userId })
          .returning();
        if (inserted[0]) return { claimed: true as const, row: inserted[0] };
      } else if (existing.status === 'FAILED') {
        const updated = await tx
          .update(salaryAccounts)
          .set({ status: 'PENDING', failureReason: null, updatedAt: new Date() })
          .where(and(eq(salaryAccounts.userId, user.id), eq(salaryAccounts.status, 'FAILED')))
          .returning();
        if (updated[0]) return { claimed: true as const, row: updated[0] };
      } else if (staleReclaimed && existing.status === 'PENDING') {
        const updated = await tx
          .update(salaryAccounts)
          .set({ failureReason: null, updatedAt: new Date() })
          .where(
            and(
              eq(salaryAccounts.userId, user.id),
              eq(salaryAccounts.status, 'PENDING'),
              eq(salaryAccounts.updatedAt, existing.updatedAt),
            ),
          )
          .returning();
        if (updated[0]) return { claimed: true as const, row: updated[0] };
      }

      const [winner] = await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)).limit(1);
      return { claimed: false as const, row: winner! };
    });

    if (!claim.claimed) {
      return jsonOk({
        id: claim.row.id,
        providerWalletRef: claim.row.providerWalletRef,
        status: claim.row.status,
        accounts: claim.row.accounts,
        expectedDayOfMonth: claim.row.expectedDayOfMonth,
      });
    }

    let snapshot;
    try {
      snapshot = await getPaymentProvider().createSalaryWallet({
        reference: walletRef,
        userId: user.id,
        email: user.email,
        name: `${user.firstName} ${user.lastName}`,
        idType: secretRow.idType as 'BVN' | 'NIN',
        idNumber,
      });
    } catch (providerErr) {
      const msg = providerErr instanceof Error ? providerErr.message : 'Account creation failed';
      await withTenantTx(user.id, (tx) =>
        tx
          .update(salaryAccounts)
          .set({ status: 'FAILED', failureReason: msg, updatedAt: new Date() })
          .where(and(eq(salaryAccounts.userId, user.id), eq(salaryAccounts.status, 'PENDING'))),
      ).catch(() => {});
      throw providerErr;
    }

    const saved = await withTenantTx(user.id, async (tx) => {
      const updated = await tx
        .update(salaryAccounts)
        .set({
          providerWalletId: snapshot.providerWalletId,
          status: snapshot.status,
          accounts: snapshot.accounts,
          failureReason: null,
          updatedAt: new Date(),
        })
        .where(and(eq(salaryAccounts.userId, user.id), ne(salaryAccounts.status, 'ACTIVE')))
        .returning();

      const row =
        updated[0] ??
        (await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)).limit(1))[0]!;

      // Immediately purge raw encrypted BVN/NIN once the wallet is ACTIVE.
      if (row.status === 'ACTIVE') {
        await tx.delete(kycSecrets).where(eq(kycSecrets.userId, user.id));
      }
      return row;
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
