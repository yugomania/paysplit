import { and, desc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';
import { nextExpectedDate } from '@paysplit/core';
import {
  goalWallets,
  kycProfiles,
  salaryAccounts,
  salaryCredits,
  splitExecutionItems,
  splitExecutions,
  splitRules,
  withTenantTx,
} from '@/server/db';
import { requireVerifiedUser } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { getUserBalances, getWalletStats } from '@/server/ledger-service';
import { listUserTransactions } from '@/server/reporting-service';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const user = await requireVerifiedUser();
    const url = new URL(req.url);
    const now = new Date();
    const defaultFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
    const fromParam = url.searchParams.get('from');
    const toParam = url.searchParams.get('to');
    const from = fromParam ? new Date(fromParam) : defaultFrom;
    const to = toParam ? new Date(toParam) : now;

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new AppError(400, 'invalid_period', 'Provide a valid dashboard date range.');
    }

    const data = await withTenantTx(user.id, async (tx) => {
      const [kyc] = await tx.select().from(kycProfiles).where(eq(kycProfiles.userId, user.id)).limit(1);
      const [salAcct] = await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)).limit(1);
      const balances = await getUserBalances(tx, user.id);
      const wStats = await getWalletStats(tx, user.id);

      const wallets = await tx
        .select()
        .from(goalWallets)
        .where(and(eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt)));

      const activeRules = await tx
        .select({ id: splitRules.id, status: splitRules.status })
        .from(splitRules)
        .where(and(eq(splitRules.userId, user.id), ne(splitRules.status, 'DELETED')));

      const creditsInPeriod = await tx
        .select()
        .from(salaryCredits)
        .where(and(eq(salaryCredits.userId, user.id), gte(salaryCredits.createdAt, from), lte(salaryCredits.createdAt, to)));

      const execsInPeriod = await tx
        .select()
        .from(splitExecutions)
        .where(and(eq(splitExecutions.userId, user.id), gte(splitExecutions.createdAt, from), lte(splitExecutions.createdAt, to)))
        .orderBy(desc(splitExecutions.createdAt));

      const recentExecs = await tx
        .select()
        .from(splitExecutions)
        .where(eq(splitExecutions.userId, user.id))
        .orderBy(desc(splitExecutions.createdAt))
        .limit(5);

      // Sum only SUCCEEDED items (never pending/failed/skipped)
      let periodAllocatedMinor = 0n;
      if (execsInPeriod.length > 0) {
        const items = await tx
          .select({ actualMinor: splitExecutionItems.actualMinor, status: splitExecutionItems.status })
          .from(splitExecutionItems)
          .where(
            and(
              inArray(
                splitExecutionItems.executionId,
                execsInPeriod.map((e) => e.id),
              ),
              eq(splitExecutionItems.status, 'SUCCEEDED'),
              gte(splitExecutionItems.createdAt, from),
              lte(splitExecutionItems.createdAt, to),
            ),
          );
        periodAllocatedMinor = items.reduce((acc, i) => acc + i.actualMinor, 0n);
      }

      const salaryReceivedPeriodMinor = creditsInPeriod.reduce((acc, c) => acc + c.netMinor, 0n);

      return {
        kyc,
        salAcct: salAcct ?? null,
        balances,
        wStats,
        wallets,
        activeRuleCount: activeRules.filter((r) => r.status === 'ACTIVE').length,
        salaryReceivedPeriodMinor,
        periodAllocatedMinor,
        recentExecs,
      };
    });

    const recentTx = await listUserTransactions(user.id, { page: 1, limit: 10 });
    const expectedDate = data.salAcct?.expectedDayOfMonth
      ? nextExpectedDate(now, data.salAcct.expectedDayOfMonth).toISOString()
      : null;

    const kycApproved = user.kycStatus === 'APPROVED';
    const hasActiveSalaryAcct = data.salAcct?.status === 'ACTIVE';
    const runNowEligible =
      user.emailVerified &&
      kycApproved &&
      data.balances.salaryAvailableMinor > 0n &&
      data.activeRuleCount > 0;

    return jsonOk({
      onboarding: {
        emailVerified: user.emailVerified,
        profileCompleted: Boolean(user.country && user.phone),
        kycStatus: user.kycStatus,
        isSimulatedKyc: data.kyc?.provider === 'demo',
        salaryAccountStatus: data.salAcct?.status ?? 'NOT_PROVISIONED',
        hasWallet: data.wallets.length > 0,
        hasActiveRule: data.activeRuleCount > 0,
      },
      salaryAccount: data.salAcct
        ? {
            id: data.salAcct.id,
            status: data.salAcct.status,
            currency: data.salAcct.currency,
            accounts: data.salAcct.accounts,
            expectedDayOfMonth: data.salAcct.expectedDayOfMonth,
            nextExpectedSalaryDate: expectedDate,
            nextExpectedSplitDate: expectedDate,
          }
        : null,
      balances: {
        salaryAvailableMinor: data.balances.salaryAvailableMinor.toString(),
        salaryRemainingMinor: data.balances.salaryAvailableMinor.toString(),
        inFlightMinor: data.balances.inFlightMinor.toString(),
        totalWalletsMinor: data.balances.totalWalletsMinor.toString(),
      },
      periodMetrics: {
        from: from.toISOString(),
        to: to.toISOString(),
        salaryReceivedMinor: data.salaryReceivedPeriodMinor.toString(),
        totalAllocatedMinor: data.periodAllocatedMinor.toString(),
      },
      wallets: data.wallets.map((w) => {
        const s = data.wStats[w.id] ?? { availableMinor: 0n };
        const pct =
          w.targetMinor && w.targetMinor > 0n
            ? Math.max(0, Math.min(100, Number((s.availableMinor * 10000n) / w.targetMinor) / 100))
            : null;
        return {
          id: w.id,
          name: w.name,
          category: w.category,
          availableMinor: s.availableMinor.toString(),
          targetMinor: w.targetMinor?.toString() ?? null,
          targetProgressPercent: pct,
        };
      }),
      recentExecutions: data.recentExecs.map((e) => ({
        id: e.id,
        trigger: e.trigger,
        salaryAmountMinor: e.salaryAmountMinor.toString(),
        totalAllocatedMinor: e.totalAllocatedMinor.toString(),
        remainingMinor: e.remainingMinor.toString(),
        status: e.status,
        createdAt: e.createdAt,
      })),
      recentTransactions: recentTx.items,
      runNowEligible: runNowEligible && hasActiveSalaryAcct,
    });
  } catch (err) {
    return jsonError(err);
  }
}
