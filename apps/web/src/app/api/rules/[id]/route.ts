import { z } from 'zod';
import { and, desc, eq, ne } from 'drizzle-orm';
import { nairaToKobo, percentToBasisPoints } from '@paysplit/core';
import { splitExecutionItems, splitExecutions, splitRules, withTenantTx } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

const UpdateRuleSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  method: z.enum(['FIXED', 'PERCENTAGE']).optional(),
  allocationValue: z.string().trim().min(1).optional(),
  priority: z.number().int().min(1).max(10).optional(),
  status: z.enum(['ACTIVE', 'PAUSED', 'DRAFT']).optional(),
});

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;

    const data = await withTenantTx(user.id, async (tx) => {
      const [rule] = await tx
        .select()
        .from(splitRules)
        .where(and(eq(splitRules.id, id), eq(splitRules.userId, user.id), ne(splitRules.status, 'DELETED')))
        .limit(1);
      if (!rule) return null;

      const history = await tx
        .select({
          id: splitExecutionItems.id,
          executionId: splitExecutionItems.executionId,
          trigger: splitExecutions.trigger,
          requestedMinor: splitExecutionItems.requestedMinor,
          actualMinor: splitExecutionItems.actualMinor,
          status: splitExecutionItems.status,
          reason: splitExecutionItems.reason,
          createdAt: splitExecutionItems.createdAt,
        })
        .from(splitExecutionItems)
        .innerJoin(splitExecutions, eq(splitExecutionItems.executionId, splitExecutions.id))
        .where(eq(splitExecutionItems.ruleId, rule.id))
        .orderBy(desc(splitExecutionItems.createdAt))
        .limit(20);

      return { rule, history };
    });
    if (!data) throw new AppError(404, 'not_found', 'Split rule not found.');
    const { rule, history } = data;

    return jsonOk({
      id: rule.id,
      name: rule.name,
      destinationType: rule.destinationType,
      destinationId: rule.destinationId,
      method: rule.method,
      value: rule.value.toString(),
      priority: rule.priority,
      status: rule.status,
      createdAt: rule.createdAt,
      executionHistory: history.map((h) => ({
        id: h.id,
        executionId: h.executionId,
        trigger: h.trigger,
        requestedMinor: h.requestedMinor.toString(),
        actualMinor: h.actualMinor.toString(),
        status: h.status,
        reason: h.reason,
        createdAt: h.createdAt,
      })),
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;
    const body = await parseJsonBody(req, UpdateRuleSchema);

    if (body.status === 'ACTIVE' && user.kycStatus !== 'APPROVED') {
      throw new AppError(403, 'kyc_required', 'KYC must be approved before activating a split rule.');
    }

    const updated = await withTenantTx(user.id, async (tx) => {
      const [existing] = await tx
        .select()
        .from(splitRules)
        .where(and(eq(splitRules.id, id), eq(splitRules.userId, user.id), ne(splitRules.status, 'DELETED')))
        .limit(1);
      if (!existing) return null;

      let value = existing.value;
      const method = body.method ?? existing.method;
      if (body.allocationValue !== undefined) {
        try {
          value =
            method === 'FIXED'
              ? nairaToKobo(body.allocationValue)
              : BigInt(percentToBasisPoints(body.allocationValue));
          if (value <= 0n) throw new Error('Must be > 0');
        } catch {
          throw new AppError(400, 'validation_failed', 'Invalid allocation value.');
        }
      }

      const [row] = await tx
        .update(splitRules)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.method !== undefined ? { method: body.method } : {}),
          value,
          ...(body.priority !== undefined ? { priority: body.priority } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          updatedAt: new Date(),
        })
        .where(eq(splitRules.id, existing.id))
        .returning();
      return row ?? null;
    });

    if (!updated) throw new AppError(404, 'not_found', 'Split rule not found.');
    await writeAuditLog({
      actorUserId: user.id,
      action: 'SPLIT_RULE_UPDATED',
      targetType: 'split_rule',
      targetId: id,
      metadata: { status: updated.status, priority: updated.priority },
    });

    return jsonOk({
      id: updated.id,
      name: updated.name,
      method: updated.method,
      value: updated.value.toString(),
      priority: updated.priority,
      status: updated.status,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;

    const deleted = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .update(splitRules)
        .set({ status: 'DELETED', updatedAt: new Date() })
        .where(and(eq(splitRules.id, id), eq(splitRules.userId, user.id), ne(splitRules.status, 'DELETED')))
        .returning({ id: splitRules.id });
      return row ?? null;
    });

    if (!deleted) throw new AppError(404, 'not_found', 'Split rule not found.');
    await writeAuditLog({ actorUserId: user.id, action: 'SPLIT_RULE_DELETED', targetType: 'split_rule', targetId: id });
    return jsonOk({ deleted: true });
  } catch (err) {
    return jsonError(err);
  }
}
