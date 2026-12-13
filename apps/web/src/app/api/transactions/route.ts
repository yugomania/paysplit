import { requireVerifiedUser } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { listUserTransactions } from '@/server/reporting-service';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const user = await requireVerifiedUser();
    const url = new URL(req.url);

    const fromStr = url.searchParams.get('from');
    const toStr = url.searchParams.get('to');
    const from = fromStr ? new Date(fromStr) : undefined;
    const to = toStr ? new Date(toStr) : undefined;

    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      throw new AppError(400, 'invalid_date', 'Invalid date filter.');
    }

    const page = Number(url.searchParams.get('page') ?? '1');
    const limit = Number(url.searchParams.get('limit') ?? '20');

    const res = await listUserTransactions(user.id, {
      type: url.searchParams.get('type') ?? undefined,
      status: url.searchParams.get('status') ?? undefined,
      walletId: url.searchParams.get('walletId') ?? undefined,
      beneficiaryId: url.searchParams.get('beneficiaryId') ?? undefined,
      from,
      to,
      q: url.searchParams.get('q') ?? undefined,
      page: Number.isFinite(page) ? page : 1,
      limit: Number.isFinite(limit) ? limit : 20,
    });

    return jsonOk(res);
  } catch (err) {
    return jsonError(err);
  }
}
