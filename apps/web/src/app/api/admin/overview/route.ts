import { desc, eq, sql } from 'drizzle-orm';
import { kycProfiles, reconciliationRuns, salaryAccounts, salaryCredits, users, withAdminTx } from '@/server/db';
import { requireAdmin } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await requireAdmin();
    const overview = await withAdminTx(async (tx) => {
      const [userCounts] = await tx
        .select({
          totalRegistered: sql<number>`count(*)::int`,
          totalVerified: sql<number>`count(*) FILTER (WHERE ${users.emailVerifiedAt} IS NOT NULL)::int`,
          totalUnverified: sql<number>`count(*) FILTER (WHERE ${users.emailVerifiedAt} IS NULL)::int`,
        })
        .from(users)
        .where(eq(users.role, 'USER'));

      const [kycCounts] = await tx
        .select({
          totalKycApproved: sql<number>`count(*) FILTER (WHERE ${kycProfiles.status} = 'APPROVED')::int`,
        })
        .from(kycProfiles);

      const [acctCounts] = await tx
        .select({
          totalActiveSalaryAccounts: sql<number>`count(*) FILTER (WHERE ${salaryAccounts.status} = 'ACTIVE')::int`,
        })
        .from(salaryAccounts);

      const [salaryTotals] = await tx
        .select({
          totalConfirmedSalaryMinor: sql<string>`COALESCE(SUM(${salaryCredits.netMinor}), 0)::text`,
          totalSalaryReceipts: sql<number>`count(*)::int`,
        })
        .from(salaryCredits);

      const [latestReconciliation] = await tx
        .select()
        .from(reconciliationRuns)
        .orderBy(desc(reconciliationRuns.createdAt))
        .limit(1);

      return {
        totalUsers: userCounts?.totalRegistered ?? 0,
        totalVerifiedUsers: userCounts?.totalVerified ?? 0,
        totalUnverifiedUsers: userCounts?.totalUnverified ?? 0,
        totalKycApprovedUsers: kycCounts?.totalKycApproved ?? 0,
        totalActiveSalaryAccounts: acctCounts?.totalActiveSalaryAccounts ?? 0,
        totalConfirmedSalaryMinor: salaryTotals?.totalConfirmedSalaryMinor ?? '0',
        totalSalaryReceipts: salaryTotals?.totalSalaryReceipts ?? 0,
        latestReconciliation: latestReconciliation ?? null,
      };
    });

    return jsonOk(overview);
  } catch (err) {
    return jsonError(err);
  }
}
