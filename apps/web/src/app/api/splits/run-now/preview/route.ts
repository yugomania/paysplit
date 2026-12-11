import { and, eq, isNull } from 'drizzle-orm';
import { planSplit, type SplitRule as CoreRule } from '@paysplit/core';
import { beneficiaries, goalWallets, splitRules, withTenantTx } from '@/server/db';
import { assertCsrf, requireKycApprovedUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';
import { getUserBalances } from '@/server/ledger-service';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireKycApprovedUser();

    const preview = await withTenantTx(user.id, async (tx) => {
      const { salaryAvailableMinor } = await getUserBalances(tx, user.id);
      const activeRules = await tx
        .select()
        .from(splitRules)
        .where(and(eq(splitRules.userId, user.id), eq(splitRules.status, 'ACTIVE')));

      const wallets = await tx
        .select()
        .from(goalWallets)
        .where(and(eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt)));
      const bens = await tx
        .select()
        .from(beneficiaries)
        .where(and(eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)));

      const wMap = new Map(wallets.map((w) => [w.id, w.name]));
      const bMap = new Map(bens.map((b) => [b.id, b.name]));
      const rMap = new Map(activeRules.map((r) => [r.id, r.name]));

      const coreRules: CoreRule[] = activeRules.map((r) => ({
        id: r.id,
        name: r.name,
        destinationType: r.destinationType,
        destinationId: r.destinationId,
        method: r.method,
        value: r.value,
        priority: r.priority,
        createdAt: r.createdAt,
      }));

      const plan = planSplit({
        salary: salaryAvailableMinor,
        available: salaryAvailableMinor,
        rules: coreRules,
      });

      return {
        availableMinor: salaryAvailableMinor.toString(),
        totalPlannedMinor: plan.totalPlanned.toString(),
        remainingMinor: plan.remaining.toString(),
        items: plan.items.map((i) => ({
          ruleId: i.ruleId,
          ruleName: rMap.get(i.ruleId) ?? 'Rule',
          destinationType: i.destinationType,
          destinationLabel:
            i.destinationType === 'WALLET' ? (wMap.get(i.destinationId) ?? 'Wallet') : (bMap.get(i.destinationId) ?? 'Beneficiary'),
          priority: i.priority,
          requestedMinor: i.requested.toString(),
          status: i.status,
        })),
      };
    });

    return jsonOk(preview);
  } catch (err) {
    return jsonError(err);
  }
}
