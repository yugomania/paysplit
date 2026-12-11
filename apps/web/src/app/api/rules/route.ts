import { z } from 'zod';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { nairaToKobo, percentToBasisPoints } from '@paysplit/core';
import { beneficiaries, goalWallets, splitRules, withTenantTx } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

const CreateRuleSchema = z.object({
  name: z.string().trim().min(1, 'Rule name is required').max(80),
  destinationType: z.enum(['WALLET', 'BENEFICIARY']),
  destinationId: z.string().uuid('Valid destination ID is required'),
  method: z.enum(['FIXED', 'PERCENTAGE']),
  allocationValue: z.string().trim().min(1, 'Allocation value is required'),
  priority: z.number().int().min(1).max(10),
});

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const rows = await withTenantTx(user.id, (tx) =>
      tx
        .select()
        .from(splitRules)
        .where(and(eq(splitRules.userId, user.id), ne(splitRules.status, 'DELETED')))
        .orderBy(asc(splitRules.priority), asc(splitRules.createdAt)),
    );
    return jsonOk(
      rows.map((r) => ({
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
    );
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const body = await parseJsonBody(req, CreateRuleSchema);

    let value: bigint;
    try {
      value =
        body.method === 'FIXED'
          ? nairaToKobo(body.allocationValue)
          : BigInt(percentToBasisPoints(body.allocationValue));
      if (value <= 0n) throw new Error('Must be > 0');
    } catch {
      throw new AppError(400, 'validation_failed', 'Invalid allocation value.');
    }

    const created = await withTenantTx(user.id, async (tx) => {
      if (body.destinationType === 'WALLET') {
        const [w] = await tx
          .select({ id: goalWallets.id })
          .from(goalWallets)
          .where(and(eq(goalWallets.id, body.destinationId), eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt)))
          .limit(1);
        if (!w) throw new AppError(404, 'not_found', 'Wallet not found.');
      } else {
        const [b] = await tx
          .select({ id: beneficiaries.id })
          .from(beneficiaries)
          .where(and(eq(beneficiaries.id, body.destinationId), eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)))
          .limit(1);
        if (!b) throw new AppError(404, 'not_found', 'Beneficiary not found.');
      }

      const [existing] = await tx
        .select({ id: splitRules.id })
        .from(splitRules)
        .where(
          and(
            eq(splitRules.destinationType, body.destinationType),
            eq(splitRules.destinationId, body.destinationId),
            ne(splitRules.status, 'DELETED'),
          ),
        )
        .limit(1);

      if (existing) {
        throw new AppError(409, 'rule_already_exists', 'This destination already has a split rule.');
      }

      const [r] = await tx
        .insert(splitRules)
        .values({
          userId: user.id,
          name: body.name,
          destinationType: body.destinationType,
          destinationId: body.destinationId,
          method: body.method,
          value,
          priority: body.priority,
          status: 'DRAFT',
        })
        .returning();
      return r!;
    });

    await writeAuditLog({ actorUserId: user.id, action: 'SPLIT_RULE_DRAFTED', targetType: 'split_rule', targetId: created.id });

    return jsonOk(
      {
        id: created.id,
        name: created.name,
        status: created.status,
        value: created.value.toString(),
        priority: created.priority,
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
