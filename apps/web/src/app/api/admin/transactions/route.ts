import { desc, eq } from 'drizzle-orm';
import { salaryCredits, splitExecutions, users, withAdminTx } from '@/server/db';
import { requireAdmin } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const statusFilter = url.searchParams.get('status');
    const fromStr = url.searchParams.get('from');
    const toStr = url.searchParams.get('to');
    const from = fromStr ? new Date(fromStr) : undefined;
    const to = toStr ? new Date(toStr) : undefined;

    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      throw new AppError(400, 'invalid_date', 'Invalid date filter.');
    }

    const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? '20') || 20));

    const rows = await withAdminTx((tx) =>
      tx
        .select({
          creditId: salaryCredits.id,
          userId: salaryCredits.userId,
          userEmail: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          providerEventId: salaryCredits.providerEventId,
          providerTxRef: salaryCredits.providerTxRef,
          amountMinor: salaryCredits.amountMinor,
          feeMinor: salaryCredits.feeMinor,
          netMinor: salaryCredits.netMinor,
          currency: salaryCredits.currency,
          creditStatus: salaryCredits.status,
          createdAt: salaryCredits.createdAt,
          executionId: splitExecutions.id,
          executionStatus: splitExecutions.status,
          totalAllocatedMinor: splitExecutions.totalAllocatedMinor,
          remainingMinor: splitExecutions.remainingMinor,
        })
        .from(salaryCredits)
        .innerJoin(users, eq(salaryCredits.userId, users.id))
        .leftJoin(splitExecutions, eq(splitExecutions.salaryCreditId, salaryCredits.id))
        .orderBy(desc(salaryCredits.createdAt)),
    );

    const filtered = rows.filter((r) => {
      if (statusFilter && r.executionStatus !== statusFilter && r.creditStatus !== statusFilter) return false;
      const ts = r.createdAt.getTime();
      if (from && ts < from.getTime()) return false;
      if (to && ts > to.getTime()) return false;
      if (q) {
        const hay = `${r.userEmail} ${r.firstName} ${r.lastName} ${r.providerTxRef} ${r.creditId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const start = (page - 1) * limit;

    return jsonOk({
      items: filtered.slice(start, start + limit).map((r) => ({
        id: r.creditId,
        userId: r.userId,
        userEmail: r.userEmail,
        userName: `${r.firstName} ${r.lastName}`,
        providerTxRef: r.providerTxRef,
        providerEventId: r.providerEventId,
        amountMinor: r.amountMinor.toString(),
        feeMinor: r.feeMinor.toString(),
        netMinor: r.netMinor.toString(),
        currency: r.currency,
        creditStatus: r.creditStatus,
        executionId: r.executionId,
        executionStatus: r.executionStatus,
        totalAllocatedMinor: r.totalAllocatedMinor?.toString() ?? '0',
        remainingMinor: r.remainingMinor?.toString() ?? r.netMinor.toString(),
        createdAt: r.createdAt,
      })),
      total,
      page,
      limit,
    });
  } catch (err) {
    return jsonError(err);
  }
}
