import { z } from 'zod';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { nairaToKobo, percentToBasisPoints } from '@paysplit/core';
import { goalWallets, splitRules, withTenantTx } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { getWalletStats } from '@/server/ledger-service';

export const runtime = 'nodejs';

const OptionalRuleSchema = z.object({
  name: z.string().trim().min(1, 'Rule name is required').max(80),
  method: z.enum(['FIXED', 'PERCENTAGE']),
  allocationValue: z.string().trim().min(1, 'Allocation value is required'),
  priority: z.number().int().min(1).max(10),
  activate: z.boolean().optional(),
});

const CreateWalletSchema = z.object({
  name: z.string().trim().min(1, 'Wallet name is required').max(80),
  category: z.enum(['Savings', 'Emergency', 'Rent', 'Bills', 'Education', 'Travel', 'Investment', 'Other']),
  targetNaira: z.string().trim().optional(),
  description: z.string().trim().max(250).optional(),
  rule: OptionalRuleSchema.optional(),
});

function computeProgressPercent(availableMinor: bigint, targetMinor: bigint | null): number | null {
  if (!targetMinor || targetMinor <= 0n) return null;
  const bps = (availableMinor * 10000n) / targetMinor;
  const pct = Number(bps) / 100;
  return Math.max(0, Math.min(100, pct));
}

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const { rows, stats, rules } = await withTenantTx(user.id, async (tx) => {
      const wRows = await tx
        .select()
        .from(goalWallets)
        .where(and(eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt)));
      const wStats = await getWalletStats(tx, user.id);
      const rRows = await tx
        .select()
        .from(splitRules)
        .where(
          and(
            eq(splitRules.userId, user.id),
            eq(splitRules.destinationType, 'WALLET'),
            ne(splitRules.status, 'DELETED'),
          ),
        );
      return { rows: wRows, stats: wStats, rules: rRows };
    });

    const ruleByWallet = new Map(rules.map((r) => [r.destinationId, r]));

    return jsonOk(
      rows.map((w) => {
        const s = stats[w.id] ?? { totalAllocatedMinor: 0n, totalMovedToSalaryMinor: 0n, availableMinor: 0n };
        const linked = ruleByWallet.get(w.id);
        return {
          id: w.id,
          name: w.name,
          category: w.category,
          targetMinor: w.targetMinor?.toString() ?? null,
          description: w.description,
          currency: w.currency,
          availableMinor: s.availableMinor.toString(),
          pendingMinor: '0',
          totalAllocatedMinor: s.totalAllocatedMinor.toString(),
          totalMovedToSalaryMinor: s.totalMovedToSalaryMinor.toString(),
          targetProgressPercent: computeProgressPercent(s.availableMinor, w.targetMinor),
          linkedRule: linked
            ? {
                id: linked.id,
                name: linked.name,
                method: linked.method,
                value: linked.value.toString(),
                priority: linked.priority,
                status: linked.status,
              }
            : null,
          createdAt: w.createdAt,
        };
      }),
    );
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const body = await parseJsonBody(req, CreateWalletSchema);

    let targetMinor: bigint | null = null;
    if (body.targetNaira && body.targetNaira.length > 0) {
      try {
        targetMinor = nairaToKobo(body.targetNaira);
        if (targetMinor <= 0n) throw new Error('Target must be positive');
      } catch {
        throw new AppError(400, 'validation_failed', 'Target amount must be a valid positive amount.');
      }
    }

    let ruleValue: bigint | null = null;
    if (body.rule) {
      if (body.rule.activate && user.kycStatus !== 'APPROVED') {
        throw new AppError(403, 'kyc_required', 'KYC must be approved before activating a split rule.');
      }
      try {
        ruleValue =
          body.rule.method === 'FIXED'
            ? nairaToKobo(body.rule.allocationValue)
            : BigInt(percentToBasisPoints(body.rule.allocationValue));
        if (ruleValue <= 0n) throw new Error('Must be > 0');
      } catch {
        throw new AppError(400, 'validation_failed', 'Invalid split rule allocation value.');
      }
    }

    const { created, createdRule } = await withTenantTx(user.id, async (tx) => {
      const [w] = await tx
        .insert(goalWallets)
        .values({
          userId: user.id,
          name: body.name,
          category: body.category,
          targetMinor,
          description: body.description ?? null,
          currency: 'NGN',
        })
        .returning();

      let r = null;
      if (body.rule && ruleValue !== null) {
        const [insertedRule] = await tx
          .insert(splitRules)
          .values({
            userId: user.id,
            name: body.rule.name,
            destinationType: 'WALLET',
            destinationId: w!.id,
            method: body.rule.method,
            value: ruleValue,
            priority: body.rule.priority,
            status: body.rule.activate ? 'ACTIVE' : 'DRAFT',
          })
          .returning();
        r = insertedRule ?? null;
      }
      return { created: w!, createdRule: r };
    });

    await writeAuditLog({ actorUserId: user.id, action: 'WALLET_CREATED', targetType: 'wallet', targetId: created.id });
    if (createdRule) {
      await writeAuditLog({
        actorUserId: user.id,
        action: createdRule.status === 'ACTIVE' ? 'SPLIT_RULE_ACTIVATED' : 'SPLIT_RULE_DRAFTED',
        targetType: 'split_rule',
        targetId: createdRule.id,
      });
    }

    return jsonOk(
      {
        id: created.id,
        name: created.name,
        category: created.category,
        targetMinor: created.targetMinor?.toString() ?? null,
        availableMinor: '0',
        pendingMinor: '0',
        linkedRule: createdRule
          ? {
              id: createdRule.id,
              name: createdRule.name,
              method: createdRule.method,
              value: createdRule.value.toString(),
              priority: createdRule.priority,
              status: createdRule.status,
            }
          : null,
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
