import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { nairaToKobo } from '@paysplit/core';
import { goalWallets, withTenantTx } from '@/server/db';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

const CreateWalletSchema = z.object({
  name: z.string().trim().min(1, 'Wallet name is required').max(80),
  category: z.enum(['Savings', 'Emergency', 'Rent', 'Bills', 'Education', 'Travel', 'Investment', 'Other']),
  targetNaira: z.string().trim().optional(),
  description: z.string().trim().max(250).optional(),
});

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const rows = await withTenantTx(user.id, (tx) =>
      tx
        .select()
        .from(goalWallets)
        .where(and(eq(goalWallets.userId, user.id), isNull(goalWallets.deletedAt))),
    );
    return jsonOk(
      rows.map((w) => ({
        id: w.id,
        name: w.name,
        category: w.category,
        targetMinor: w.targetMinor?.toString() ?? null,
        description: w.description,
        currency: w.currency,
        createdAt: w.createdAt,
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

    const created = await withTenantTx(user.id, async (tx) => {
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
      return w!;
    });

    await writeAuditLog({ actorUserId: user.id, action: 'WALLET_CREATED', targetType: 'wallet', targetId: created.id });

    return jsonOk(
      {
        id: created.id,
        name: created.name,
        category: created.category,
        targetMinor: created.targetMinor?.toString() ?? null,
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
