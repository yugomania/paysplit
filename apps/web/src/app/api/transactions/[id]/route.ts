import { requireVerifiedUser } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { getUserTransactionById } from '@/server/reporting-service';

export const runtime = 'nodejs';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;
    const tx = await getUserTransactionById(user.id, id);
    if (!tx) throw new AppError(404, 'not_found', 'Transaction not found.');
    return jsonOk(tx);
  } catch (err) {
    return jsonError(err);
  }
}
