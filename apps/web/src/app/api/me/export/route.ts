import { asc, desc, eq } from 'drizzle-orm';
import {
  beneficiaries,
  db,
  goalWallets,
  kycProfiles,
  notificationPreferences,
  salaryAccounts,
  salaryCredits,
  splitExecutions,
  splitRules,
  transfers,
  users,
  withTenantTx,
} from '@/server/db';
import { verifyPassword } from '@/server/crypto';
import { checkRateLimit, requireUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const authUser = await requireUser();
    await checkRateLimit(`data_export:${authUser.id}`, 5, 300);

    const reauthPassword = req.headers.get('x-reauth-password') ?? '';
    if (!reauthPassword) {
      throw new AppError(401, 'reauth_required', 'Current password is required in x-reauth-password header to export personal data.');
    }

    const [uRow] = await db.select().from(users).where(eq(users.id, authUser.id)).limit(1);
    if (!uRow || !(await verifyPassword(reauthPassword, uRow.passwordHash))) {
      throw new AppError(401, 'invalid_credentials', 'Current password is incorrect.');
    }

    const exported = await withTenantTx(authUser.id, async (tx) => {
      const [kyc] = await tx.select().from(kycProfiles).where(eq(kycProfiles.userId, authUser.id)).limit(1);
      const [sal] = await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, authUser.id)).limit(1);
      const wallets = await tx
        .select()
        .from(goalWallets)
        .where(andFilter(authUser.id))
        .orderBy(asc(goalWallets.createdAt));
      const bens = await tx
        .select()
        .from(beneficiaries)
        .where(eq(beneficiaries.userId, authUser.id))
        .orderBy(asc(beneficiaries.createdAt));
      const rules = await tx
        .select()
        .from(splitRules)
        .where(eq(splitRules.userId, authUser.id))
        .orderBy(asc(splitRules.priority));
      const credits = await tx
        .select()
        .from(salaryCredits)
        .where(eq(salaryCredits.userId, authUser.id))
        .orderBy(desc(salaryCredits.createdAt))
        .limit(100);
      const execs = await tx
        .select()
        .from(splitExecutions)
        .where(eq(splitExecutions.userId, authUser.id))
        .orderBy(desc(splitExecutions.createdAt))
        .limit(100);
      const trs = await tx
        .select()
        .from(transfers)
        .where(eq(transfers.userId, authUser.id))
        .orderBy(desc(transfers.createdAt))
        .limit(100);
      const [prefs] = await tx
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, authUser.id))
        .limit(1);

      return {
        exportedAt: new Date().toISOString(),
        profile: {
          id: uRow.id,
          role: uRow.role,
          email: uRow.email,
          firstName: uRow.firstName,
          lastName: uRow.lastName,
          country: uRow.country,
          phone: uRow.phone,
          emailVerifiedAt: uRow.emailVerifiedAt,
          createdAt: uRow.createdAt,
        },
        kyc: kyc
          ? {
              status: kyc.status,
              provider: kyc.provider,
              idType: kyc.idType,
              maskedId: kyc.maskedId,
              livenessPassed: kyc.livenessPassed === 1,
              updatedAt: kyc.updatedAt,
            }
          : null,
        salaryAccount: sal
          ? {
              status: sal.status,
              currency: sal.currency,
              expectedDayOfMonth: sal.expectedDayOfMonth,
              accounts: sal.accounts,
              createdAt: sal.createdAt,
            }
          : null,
        wallets: wallets
          .filter((w) => w.deletedAt === null)
          .map((w) => ({
            id: w.id,
            name: w.name,
            category: w.category,
            targetMinor: w.targetMinor?.toString() ?? null,
            description: w.description,
            createdAt: w.createdAt,
          })),
        beneficiaries: bens
          .filter((b) => b.deletedAt === null)
          .map((b) => ({
            id: b.id,
            name: b.name,
            category: b.category,
            bankCode: b.bankCode,
            bankName: b.bankName,
            maskedAccountNumber: `******${b.accountLast4}`,
            accountName: b.accountName,
            createdAt: b.createdAt,
          })),
        splitRules: rules
          .filter((r) => r.status !== 'DELETED')
          .map((r) => ({
            id: r.id,
            name: r.name,
            destinationType: r.destinationType,
            destinationId: r.destinationId,
            method: r.method,
            value: r.value.toString(),
            priority: r.priority,
            status: r.status,
            createdAt: r.createdAt,
          })),
        salaryCredits: credits.map((c) => ({
          id: c.id,
          providerTxRef: c.providerTxRef,
          amountMinor: c.amountMinor.toString(),
          feeMinor: c.feeMinor.toString(),
          netMinor: c.netMinor.toString(),
          currency: c.currency,
          status: c.status,
          createdAt: c.createdAt,
        })),
        splitExecutions: execs.map((e) => ({
          id: e.id,
          trigger: e.trigger,
          salaryAmountMinor: e.salaryAmountMinor.toString(),
          totalAllocatedMinor: e.totalAllocatedMinor.toString(),
          remainingMinor: e.remainingMinor.toString(),
          status: e.status,
          createdAt: e.createdAt,
        })),
        transfers: trs.map((t) => ({
          id: t.id,
          reference: t.reference,
          amountMinor: t.amountMinor.toString(),
          feeMinor: t.feeMinor.toString(),
          currency: t.currency,
          status: t.status,
          createdAt: t.createdAt,
        })),
        notificationPreferences: prefs
          ? {
              salaryReceived: prefs.salaryReceived === 1,
              disbursementReceipt: prefs.disbursementReceipt === 1,
              failedTransfer: prefs.failedTransfer === 1,
              monthlySummary: prefs.monthlySummary === 1,
            }
          : null,
      };
    });

    await writeAuditLog({
      actorUserId: authUser.id,
      action: 'PERSONAL_DATA_EXPORTED',
      targetType: 'user',
      targetId: authUser.id,
    });

    return new Response(JSON.stringify(exported, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="paysplit-personal-data.json"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}

function andFilter(userId: string) {
  return eq(goalWallets.userId, userId);
}
