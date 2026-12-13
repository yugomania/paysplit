import { asc, desc, eq } from 'drizzle-orm';
import {
  beneficiaries,
  goalWallets,
  kycProfiles,
  salaryAccounts,
  salaryCredits,
  splitExecutions,
  splitRules,
  users,
  withAdminTx,
} from '@/server/db';
import { requireAdmin } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { getUserBalances } from '@/server/ledger-service';

export const runtime = 'nodejs';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const { id } = await ctx.params;

    const data = await withAdminTx(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, id)).limit(1);
      if (!u) return null;

      const [kyc] = await tx.select().from(kycProfiles).where(eq(kycProfiles.userId, u.id)).limit(1);
      const [sal] = await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, u.id)).limit(1);
      const balances = await getUserBalances(tx, u.id);
      const credits = await tx
        .select()
        .from(salaryCredits)
        .where(eq(salaryCredits.userId, u.id))
        .orderBy(desc(salaryCredits.createdAt))
        .limit(20);
      const wallets = await tx
        .select()
        .from(goalWallets)
        .where(eq(goalWallets.userId, u.id));
      const bens = await tx
        .select()
        .from(beneficiaries)
        .where(eq(beneficiaries.userId, u.id));
      const rules = await tx
        .select()
        .from(splitRules)
        .where(eq(splitRules.userId, u.id))
        .orderBy(asc(splitRules.priority), asc(splitRules.createdAt));
      const executions = await tx
        .select()
        .from(splitExecutions)
        .where(eq(splitExecutions.userId, u.id))
        .orderBy(desc(splitExecutions.createdAt))
        .limit(20);

      let ineligibilityReason: string | null = null;
      if (!u.emailVerifiedAt) ineligibilityReason = 'Email not verified';
      else if (kyc?.status !== 'APPROVED') ineligibilityReason = `KYC status is ${kyc?.status ?? 'NOT_STARTED'}`;
      else if (sal?.status !== 'ACTIVE') ineligibilityReason = `Salary account is ${sal?.status ?? 'NOT_PROVISIONED'}`;

      return {
        user: {
          id: u.id,
          role: u.role,
          email: u.email,
          firstName: u.firstName,
          lastName: u.lastName,
          country: u.country,
          phone: u.phone ? `***${u.phone.slice(-4)}` : null,
          emailVerifiedAt: u.emailVerifiedAt,
          createdAt: u.createdAt,
        },
        kyc: kyc
          ? {
              status: kyc.status,
              provider: kyc.provider,
              idType: kyc.idType,
              maskedId: kyc.maskedId,
              livenessPassed: kyc.livenessPassed === 1,
            }
          : null,
        salaryAccount: sal
          ? {
              id: sal.id,
              providerWalletRef: sal.providerWalletRef,
              status: sal.status,
              accounts: sal.accounts,
              expectedDayOfMonth: sal.expectedDayOfMonth,
            }
          : null,
        payinEligible: ineligibilityReason === null,
        ineligibilityReason,
        balances: {
          salaryAvailableMinor: balances.salaryAvailableMinor.toString(),
          inFlightMinor: balances.inFlightMinor.toString(),
          totalWalletsMinor: balances.totalWalletsMinor.toString(),
        },
        salaryCredits: credits.map((c) => ({
          id: c.id,
          providerTxRef: c.providerTxRef,
          amountMinor: c.amountMinor.toString(),
          netMinor: c.netMinor.toString(),
          status: c.status,
          createdAt: c.createdAt,
        })),
        wallets: wallets
          .filter((w) => w.deletedAt === null)
          .map((w) => ({
            id: w.id,
            name: w.name,
            category: w.category,
            availableMinor: (balances.walletBalances[w.id] ?? 0n).toString(),
            targetMinor: w.targetMinor?.toString() ?? null,
          })),
        beneficiaries: bens
          .filter((b) => b.deletedAt === null)
          .map((b) => ({
            id: b.id,
            name: b.name,
            category: b.category,
            bankName: b.bankName,
            maskedAccountNumber: `******${b.accountLast4}`,
            accountName: b.accountName,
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
          })),
        splitExecutions: executions.map((e) => ({
          id: e.id,
          trigger: e.trigger,
          salaryAmountMinor: e.salaryAmountMinor.toString(),
          totalAllocatedMinor: e.totalAllocatedMinor.toString(),
          remainingMinor: e.remainingMinor.toString(),
          status: e.status,
          createdAt: e.createdAt,
        })),
      };
    });

    if (!data) throw new AppError(404, 'not_found', 'User not found.');
    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}
