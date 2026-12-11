import { and, eq, ne } from 'drizzle-orm';
import { splitRules, withTenantTx } from '@/server/db';
import { assertCsrf, requireKycApprovedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertCsrf(req);
    const user = await requireKycApprovedUser();
    const { id } = await ctx.params;

    const updated = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .update(splitRules)
        .set({ status: 'ACTIVE', updatedAt: new Date() })
        .where(and(eq(splitRules.id, id), eq(splitRules.userId, user.id), ne(splitRules.status, 'DELETED')))
        .returning({ id: splitRules.id, status: splitRules.status });
      return row ?? null;
    });

    if (!updated) throw new AppError(404, 'not_found', 'Split rule not found.');

    await writeAuditLog({ actorUserId: user.id, action: 'SPLIT_RULE_ACTIVATED', targetType: 'split_rule', targetId: updated.id });
    return jsonOk(updated);
  } catch (err) {
    return jsonError(err);
  }
}
